import { type DataStore } from "@/lib/db/dataStore";
import { ApiFailure, type Api, type FailureReason } from "@/lib/sync/api";
import {
  PROTOCOL,
  type Changes,
  type RemoteBoard,
  type RemoteCollection,
  type RemoteTask,
} from "@/lib/sync/protocol";
import type { Board } from "@/lib/types/Board";
import type { Collection } from "@/lib/types/Collection";
import type { Task } from "@/lib/types/Task";

const NOTHING: Changes = { boards: [], collections: [], tasks: [], deletions: [] };

type Dated = { uid: string; created_at: number };

function newUid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Always after the previous date, even if another device has a clock ahead of this one. */
const nextDate = (previous: number) => Math.max(Date.now(), previous + 1);

function sorted<T extends { uid: string }>(rows: Iterable<T>, key: (row: T) => number): T[] {
  return [...rows].sort((a, b) => key(a) - key(b) || (a.uid < b.uid ? -1 : 1));
}

const toIso = (date: Date | string | null) => (date ? new Date(date).toISOString() : null);

/**
 * The data of the account, in memory. A change first goes to the server, and only shows up here once
 * it is accepted: what the page displays is always saved.
 */
export class RemoteStore implements DataStore {
  private boards = new Map<string, RemoteBoard>();
  private collections = new Map<string, RemoteCollection>();
  private tasks = new Map<string, RemoteTask>();
  private epoch = "";
  private cursor = 0;
  /** The interface uses numbers: each uid gets its own for as long as the page is open. */
  private ids = new Map<string, number>();
  private uids = new Map<number, string>();
  /** One request at a time, so that the cursor only goes forward. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private api: Api,
    private onFailure: (reason: FailureReason) => void,
  ) {}

  /** Fetches what changed elsewhere. Returns whether there is something new to show. */
  refresh(): Promise<boolean> {
    return this.enqueue(() => this.exchange(NOTHING));
  }

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  private async exchange(changes: Changes): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await this.api.sync({
        protocol: PROTOCOL, epoch: this.epoch, cursor: this.cursor, ...changes,
      });
      if (!response.reset) {
        this.epoch = response.epoch;
        this.cursor = response.cursor;
        for (const row of response.boards) this.boards.set(row.uid, row);
        for (const row of response.collections) this.collections.set(row.uid, row);
        for (const row of response.tasks) this.tasks.set(row.uid, row);
        for (const { kind, uid } of response.deletions) this[`${kind}s`].delete(uid);
        return (["boards", "collections", "tasks", "deletions"] as const)
          .some((key) => response[key].length > 0);
      }
      // The server has another history: read everything again, then send the change
      this.boards.clear();
      this.collections.clear();
      this.tasks.clear();
      this.epoch = "";
      this.cursor = 0;
      if (changes !== NOTHING) await this.exchange(NOTHING);
    }
    throw new ApiFailure("server", "The server keeps asking to start again");
  }

  /** @param makeChanges - Called when its turn comes, to start from the latest data. */
  private async send(makeChanges: () => Partial<Changes> | null) {
    try {
      await this.enqueue(async () => {
        const changes = makeChanges();
        if (changes) await this.exchange({ ...NOTHING, ...changes });
      });
    } catch (e) {
      this.onFailure(e instanceof ApiFailure ? e.reason : "server");
      throw e;
    }
  }

  private idOf(uid: string): number {
    let id = this.ids.get(uid);
    if (id === undefined) {
      id = this.ids.size + 1;
      this.ids.set(uid, id);
      this.uids.set(id, uid);
    }
    return id;
  }

  /** The id is only valid while the page is open: this is what can be remembered. */
  uidOf(id: number): string | null {
    return this.uids.get(id) ?? null;
  }

  private row<T>(rows: Map<string, T>, id: number): T | undefined {
    return rows.get(this.uids.get(id) ?? "");
  }

  private newDates(rows: Map<string, Dated>) {
    const last = Math.max(0, ...Array.from(rows.values(), (row) => row.created_at));
    return { created_at: nextDate(last), now: Date.now() };
  }

  /* ==================== OPTIONS ==================== */
  async getOptionByKey(key: string): Promise<string | null> {
    return localStorage.getItem(`option.${key}`);
  }

  async updateOption(key: string, newValue: string): Promise<void> {
    localStorage.setItem(`option.${key}`, newValue);
  }

  /* ==================== BOARDS ==================== */
  private toBoard = (row: RemoteBoard): Board => ({
    id: this.idOf(row.uid), uid: row.uid, name: row.name, color: row.color,
  });

  async createBoard({ name, color }: Board): Promise<number> {
    const uid = newUid();
    await this.send(() => {
      const { created_at, now } = this.newDates(this.boards);
      return { boards: [{ uid, name, color, created_at, content_at: now }] };
    });
    return this.idOf(uid);
  }

  async updateBoard({ id, name, color }: Board): Promise<void> {
    await this.send(() => {
      const row = this.row(this.boards, id);
      if (!row || (row.name === name && row.color === color)) return null;
      return { boards: [{ ...row, name, color, content_at: nextDate(row.content_at) }] };
    });
  }

  async removeBoard(id: number): Promise<void> {
    await this.remove("board", id);
  }

  private async remove(kind: "board" | "collection" | "task", id: number) {
    const uid = this.uids.get(id);
    if (uid) await this.send(() => ({ deletions: [{ kind, uid }] }));
  }

  async getBoardById(id: number): Promise<Board | null> {
    const row = this.row(this.boards, id);
    return row ? this.toBoard(row) : null;
  }

  async getAllBoards(): Promise<Board[]> {
    return sorted(this.boards.values(), (row) => row.created_at).map(this.toBoard);
  }

  /* ==================== COLLECTIONS ==================== */
  private toCollection = (row: RemoteCollection): Collection => ({
    id: this.idOf(row.uid), board_id: this.idOf(row.board_uid), names: row.names, color: row.color,
  });

  async createCollection({ board_id, names, color }: Collection): Promise<number> {
    const uid = newUid();
    const board_uid = this.uids.get(board_id)!;
    await this.send(() => {
      const { created_at, now } = this.newDates(this.collections);
      return { collections: [{ uid, board_uid, names, color, created_at, content_at: now }] };
    });
    return this.idOf(uid);
  }

  async updateCollection({ id, names, color }: Collection): Promise<void> {
    await this.send(() => {
      const row = this.row(this.collections, id);
      if (!row || (row.names === names && row.color === color)) return null;
      return { collections: [{ ...row, names, color, content_at: nextDate(row.content_at) }] };
    });
  }

  async removeCollection(id: number): Promise<void> {
    await this.remove("collection", id);
  }

  async getCollectionById(id: number): Promise<Collection | null> {
    const row = this.row(this.collections, id);
    return row ? this.toCollection(row) : null;
  }

  async getCollectionsByBoard(boardId: number): Promise<Collection[]> {
    const boardUid = this.uids.get(boardId);
    return sorted(this.collections.values(), (row) => row.created_at)
      .filter((row) => row.board_uid === boardUid)
      .map(this.toCollection);
  }

  /* ==================== TASKS ==================== */
  // As in the local database, dates are ISO texts despite their declared type
  private toTask = (row: RemoteTask): Task => ({
    id: this.idOf(row.uid),
    collection_id: this.idOf(row.collection_uid),
    task_order: row.task_order,
    names: row.names,
    descriptions: row.descriptions,
    due_date: row.due_date as unknown as Date | null,
    status: row.status,
  });

  async createTask(task: Task): Promise<void> {
    const collection_uid = this.uids.get(task.collection_id)!;
    const uid = newUid();
    await this.send(() => {
      const { created_at, now } = this.newDates(this.tasks);
      return {
        tasks: [{
          uid, collection_uid, task_order: task.task_order, names: task.names,
          descriptions: task.descriptions, due_date: toIso(task.due_date), status: "pending",
          created_at, content_at: now, status_at: now, position_at: now,
        }],
      };
    });
  }

  async updateTask({ id, names, descriptions, due_date, status }: Task): Promise<void> {
    // What the user saw when they made the change
    const seen = this.row(this.tasks, id);
    const statusChanged = seen?.status !== status;
    await this.send(() => {
      const row = this.row(this.tasks, id);
      if (!row) return null;
      const content = { names, descriptions, due_date: toIso(due_date) };
      const contentChanged =
        row.names !== names || row.descriptions !== descriptions || row.due_date !== content.due_date;
      if (!contentChanged && !statusChanged) return null;
      return {
        tasks: [{
          ...row,
          ...(contentChanged && { ...content, content_at: nextDate(row.content_at) }),
          ...(statusChanged && { status, status_at: nextDate(row.status_at) }),
        }],
      };
    });
  }

  async setTaskStatus(id: number, status: Task["status"]): Promise<void> {
    await this.send(() => {
      const row = this.row(this.tasks, id);
      if (!row || row.status === status) return null;
      return { tasks: [{ ...row, status, status_at: nextDate(row.status_at) }] };
    });
  }

  async updateTasksOrder(
    collectionId: number,
    moves: { id: number; task_order: number }[],
  ): Promise<void> {
    const collection_uid = this.uids.get(collectionId)!;
    await this.send(() => {
      const tasks = moves.flatMap(({ id, task_order }) => {
        const row = this.row(this.tasks, id);
        if (!row || (row.collection_uid === collection_uid && row.task_order === task_order)) return [];
        return [{ ...row, collection_uid, task_order, position_at: nextDate(row.position_at) }];
      });
      return tasks.length > 0 ? { tasks } : null;
    });
  }

  async removeTask(id: number): Promise<void> {
    await this.remove("task", id);
  }

  async getTaskById(id: number): Promise<Task | null> {
    const row = this.row(this.tasks, id);
    return row ? this.toTask(row) : null;
  }

  private tasksWhere(keep: (row: RemoteTask) => boolean): Task[] {
    return sorted(this.tasks.values(), (row) => row.task_order).filter(keep).map(this.toTask);
  }

  async getTasksByCollection(collectionId: number): Promise<Task[]> {
    const uid = this.uids.get(collectionId);
    return this.tasksWhere((row) => row.collection_uid === uid);
  }

  async getTasksByBoard(boardId: number): Promise<Task[]> {
    const uid = this.uids.get(boardId);
    return this.tasksWhere((row) => this.collections.get(row.collection_uid)?.board_uid === uid);
  }
}
