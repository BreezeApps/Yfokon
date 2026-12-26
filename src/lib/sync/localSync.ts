import { type SqlDb } from "../db/sql";
import type {
  Changes,
  Deletion,
  RemoteBoard,
  RemoteCollection,
  RemoteTask,
  SyncResponse,
} from "./protocol";

export type SyncState = {
  server_url: string;
  account_id: string;
  epoch: string;
  cursor: number;
};

type Version = { uid: string; dirty: number };
type Versions = Record<"boards" | "collections" | "tasks", Version[]>;

/** Changes ready to be sent, with the version of each row to notice later changes. */
export type Collected = { changes: Changes; versions: Versions };

const TABLES = ["boards", "collections", "tasks"] as const;

function split<T>(rows: (T & Version)[]): [T[], Version[]] {
  return [
    rows.map(({ dirty: _, ...row }) => row as unknown as T),
    rows.map(({ uid, dirty }) => ({ uid, dirty })),
  ];
}

/** SQL list of the given fields of each JSON object in ?1. */
const fields = (names: string[]) =>
  names.map((name) => `json_extract(value, '$.${name}') AS ${name}`).join(", ");

/**
 * Takes the server's columns when the row has no local change, or when the server's date is newer.
 * Without local changes the server is right whatever the dates: it may have corrected a clock.
 */
const newest = (table: string, date: string, columns: string[]) =>
  [...columns, date]
    .map(
      (column) =>
        `${column} = CASE WHEN ${table}.dirty = 0 OR excluded.${date} > ${table}.${date}
          THEN excluded.${column} ELSE ${table}.${column} END`,
    )
    .join(", ");

/**
 * The sync side of the local database. Tauri's SQL plugin spreads the queries over several
 * connections, so there are no transactions here: each query is safe on its own, and the cursor
 * moves last. If the app stops halfway, the same exchange is simply done again.
 */
export class LocalSync {
  constructor(private db: SqlDb) {}

  /** `null` when the database is not linked to an account. */
  async getState(): Promise<SyncState | null> {
    const rows = await this.db.select<SyncState[]>(
      "SELECT server_url, account_id, epoch, cursor FROM sync_state;",
    );
    return rows[0] ?? null;
  }

  async collectChanges(): Promise<Collected> {
    // Children first: a parent created in the meantime is then always part of the changes
    const [tasks, taskVersions] = split(
      await this.db.select<(RemoteTask & Version)[]>(
        `SELECT tasks.uid, collections.uid AS collection_uid, task_order, tasks.names, descriptions,
           due_date, CASE WHEN status = 'done' THEN 'done' ELSE 'pending' END AS status,
           tasks.created_at, tasks.content_at, status_at, position_at, tasks.dirty
         FROM tasks
         JOIN collections ON collections.id = collection_id
         JOIN boards ON boards.id = board_id
         WHERE tasks.dirty > 0;`,
      ),
    );
    const [collections, collectionVersions] = split(
      await this.db.select<(RemoteCollection & Version)[]>(
        `SELECT collections.uid, boards.uid AS board_uid, names, collections.color,
           collections.created_at, collections.content_at, collections.dirty
         FROM collections JOIN boards ON boards.id = board_id
         WHERE collections.dirty > 0;`,
      ),
    );
    const [boards, boardVersions] = split(
      await this.db.select<(RemoteBoard & Version)[]>(
        "SELECT uid, name, color, created_at, content_at, dirty FROM boards WHERE dirty > 0;",
      ),
    );
    const deletions = await this.db.select<Deletion[]>(
      "SELECT kind, uid FROM sync_deletions;",
    );
    return {
      changes: { boards, collections, tasks, deletions },
      versions: {
        boards: boardVersions,
        collections: collectionVersions,
        tasks: taskVersions,
      },
    };
  }

  async applyChanges({ changes, versions }: Collected, response: SyncResponse) {
    // First: from here on, a row still marked as changed was changed during the exchange
    for (const table of TABLES) {
      if (versions[table].length === 0) continue;
      await this.db.execute(
        `UPDATE ${table} SET dirty = 0 WHERE EXISTS (
           SELECT 1 FROM json_each(?1)
           WHERE json_extract(value, '$.uid') = ${table}.uid
             AND json_extract(value, '$.dirty') = ${table}.dirty
         );`,
        [JSON.stringify(versions[table])],
      );
    }
    await this.applyRows(response);
    for (const kind of ["task", "collection", "board"] as const) {
      const uids = response.deletions
        .filter((deletion) => deletion.kind === kind)
        .map(({ uid }) => uid);
      if (uids.length === 0) continue;
      await this.db.execute(
        `DELETE FROM ${kind}s WHERE uid IN (SELECT value FROM json_each(?1));`,
        [JSON.stringify(uids)],
      );
    }
    if (changes.deletions.length > 0) {
      await this.db.execute(
        "DELETE FROM sync_deletions WHERE uid IN (SELECT value FROM json_each(?1));",
        [JSON.stringify(changes.deletions.map(({ uid }) => uid))],
      );
    }
    await this.db.execute("UPDATE sync_state SET epoch = ?1, cursor = ?2;", [
      response.epoch,
      response.cursor,
    ]);
  }

  /** Rows deleted here and not yet on the server are left out, and so is what they contained. */
  private async applyRows({ boards, collections, tasks }: SyncResponse) {
    const notDeleted = "uid NOT IN (SELECT uid FROM sync_deletions)";
    if (boards.length > 0) {
      await this.db.execute(
        `INSERT INTO boards (uid, name, color, created_at, content_at)
         SELECT * FROM (SELECT ${fields(["uid", "name", "color", "created_at", "content_at"])}
           FROM json_each(?1))
         WHERE ${notDeleted}
         ON CONFLICT (uid) DO UPDATE SET created_at = excluded.created_at,
           ${newest("boards", "content_at", ["name", "color"])};`,
        [JSON.stringify(boards)],
      );
    }
    if (collections.length > 0) {
      await this.db.execute(
        `INSERT INTO collections (uid, board_id, names, color, created_at, content_at)
         SELECT new.uid, boards.id, new.names, new.color, new.created_at, new.content_at
         FROM (SELECT ${fields(["uid", "board_uid", "names", "color", "created_at", "content_at"])}
           FROM json_each(?1)) AS new
         JOIN boards ON boards.uid = new.board_uid
         WHERE new.${notDeleted}
         ON CONFLICT (uid) DO UPDATE SET created_at = excluded.created_at,
           ${newest("collections", "content_at", ["names", "color"])};`,
        [JSON.stringify(collections)],
      );
    }
    if (tasks.length > 0) {
      const columns = [
        "uid", "collection_uid", "task_order", "names", "descriptions", "due_date", "status",
        "created_at", "content_at", "status_at", "position_at",
      ];
      await this.db.execute(
        `INSERT INTO tasks (uid, collection_id, task_order, names, descriptions, due_date, status,
           created_at, content_at, status_at, position_at)
         SELECT new.uid, collections.id, new.task_order, new.names, new.descriptions, new.due_date,
           new.status, new.created_at, new.content_at, new.status_at, new.position_at
         FROM (SELECT ${fields(columns)} FROM json_each(?1)) AS new
         JOIN collections ON collections.uid = new.collection_uid
         WHERE new.${notDeleted}
         ON CONFLICT (uid) DO UPDATE SET created_at = excluded.created_at,
           ${newest("tasks", "content_at", ["names", "descriptions", "due_date"])},
           ${newest("tasks", "status_at", ["status"])},
           ${newest("tasks", "position_at", ["collection_id", "task_order"])};`,
        [JSON.stringify(tasks)],
      );
    }
  }

  /** The server has another history: everything here has to be sent again. */
  async startAgain(epoch: string) {
    await this.markAllChanged();
    await this.db.execute("UPDATE sync_state SET epoch = ?1, cursor = 0;", [epoch]);
  }

  private async markAllChanged() {
    for (const table of TABLES) {
      await this.db.execute(`UPDATE ${table} SET dirty = dirty + 1;`);
    }
  }
}
