import Database from "@tauri-apps/plugin-sql";
import * as path from '@tauri-apps/api/path';
import { save, open } from "@tauri-apps/plugin-dialog";
import { copyFile, exists, readFile, remove, writeFile } from '@tauri-apps/plugin-fs';

import { Board } from "../types/Board";
import { Collection } from "../types/Collection";
import { Task } from "../types/Task";
import { setupOptions } from "./setupOptions";
import { getDbPath } from "./dbManager";
import { isMobile } from "../platform";
import { getDownloadPath } from "../downloadPath";
import { Migrations } from "./migrations";
import { type DataStore } from "./dataStore";
import { type SqlDb } from "./sql";
import { LocalSync } from "../sync/localSync";

const NEW_UID = "lower(hex(randomblob(16)))";

/** Creation date of a new row: always after the existing ones, since it gives their order. */
function newCreatedAt(table: string) {
  return `MAX(?1, (SELECT COALESCE(MAX(created_at), 0) + 1 FROM ${table}))`;
}

/** An ISO date, the same whether the task comes from the database (a text) or from the form. */
function toIsoDate(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  const time = new Date(date).getTime();
  // Never lose a date saved in an unknown format
  return Number.isNaN(time) ? String(date) : new Date(time).toISOString();
}

/* The DatabaseService class provides methods for interacting with a database, including
creating, updating, and retrieving data related to boards, collections, and tasks. */
export class DatabaseService implements DataStore {
  private db: SqlDb | undefined;
  private listeners = new Set<() => void>();

  constructor() {
    // Initialization must be called manually after construction
    // or use DatabaseService.create() static method below
  }

  static async create(): Promise<DatabaseService> {
    return await DatabaseService.open(await Database.load("sqlite:" + await getDbPath()));
  }

  /** Opens the service on a database that is already loaded. */
  static async open(db: SqlDb): Promise<DatabaseService> {
    const instance = new DatabaseService();
    await instance.init(db);
    return instance;
  }

  private async init(db: SqlDb) {
    this.db = db;
    const migrations = new Migrations(this.db)
    await this.db?.execute("PRAGMA foreign_keys = ON;");
    // await this.db?.execute("PRAGMA locking_mode = EXCLUSIVE")
    await migrations.runMigrations()
    if ((await this.getAllBoards()).length === 0 && !(await this.isLinked())) {
      await this.createDbBase()
    }
  }

  /** Whether the database is linked to an account on a server. */
  private async isLinked(): Promise<boolean> {
    return (await this.db!.select<unknown[]>("SELECT id FROM sync_state;")).length > 0;
  }

  /** The sync side of the same database. */
  get sync(): LocalSync {
    return new LocalSync(this.db!);
  }

  /** Calls `listener` after each change made through this service. Returns how to stop. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Runs a query that changes boards, collections or tasks. */
  private async write(query: string, values: unknown[]) {
    const result = await this.db!.execute(query, values);
    for (const listener of this.listeners) listener();
    return result;
  }

  async close() {
    await this.db?.close()
  }

  /** Copies the open database to `filePath`, overwriting any file already there. */
  async copyTo(filePath: string): Promise<void> {
    if (filePath === await getDbPath()) {
      throw new Error("Cannot overwrite the database currently in use");
    }
    // VACUUM INTO only accepts a missing or empty file
    if (await exists(filePath)) await writeFile(filePath, new Uint8Array());
    await this.db!.execute("VACUUM INTO ?;", [filePath]);
  }

  /** Returns `null` when the user cancels. */
  async createBackup(): Promise<boolean | null> {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "_");
    const filePath = await save({
      defaultPath: await getDownloadPath(`Yfokon_backup_${date}.yfdb`),
    });
    if (!filePath) return null;
    try {
      if (isMobile) {
        // Mobile systems return a URI, which SQLite cannot open: go through a private file
        const tempPath = await path.join(await path.appConfigDir(), "backup.tmp.yfdb");
        try {
          await this.copyTo(tempPath);
          await writeFile(filePath, await readFile(tempPath));
        } finally {
          await remove(tempPath);
        }
      } else {
        await this.copyTo(filePath);
      }
    } catch (error) {
      console.error("Error creating backup:", error);
      return false;
    }
    return true;
  }

  async importBackup(): Promise<boolean> {
    const file = await open({
      multiple: false,
      directory: false,
      filters: [
        {
          name: "Yfokon DataBase",
          extensions: ["yfdb"],
        },
      ],
    });
    if (!file) return false;

    try {
      copyFile(file === null ? "" : file, await path.join(await path.appConfigDir(), "backup.db"));
    } catch (error) {
      console.error("Error importing backup:", error);
      return false;
    }
    try {
      await this.db?.execute(`ATTACH DATABASE '${await path.join(await path.appConfigDir(), "backup.db")}' AS 'backup';`);
      // await this.db?.execute("INSERT OR REPLACE INTO boards SELECT * FROM backup.boards;");
      // await this.db?.execute("INSERT OR REPLACE INTO collections SELECT * FROM backup.collcetions;");
      // await this.db?.execute("INSERT OR REPLACE INTO tasks SELECT * FROM backup.tasks;");
      console.log(await this.db?.execute("SELECT * FROM backup.boards;"));
      await this.db?.execute("DETACH DATABASE backup;");
      // await this.db?.execute("VACUUM;");
    } catch (error) {
      console.error("Error importing backup:", error);
      return false;
    }
    return true
  }

  async createDbBase(): Promise<void> {
    await setupOptions(this.db!)
    // Dates at 0 mark the examples: they give way to the data of an account without asking
    const examples = 0;
    const boardId = await this.createBoard({ id: 0, name: "Premier Onglet", color: null }, examples);
    await this.createBoard({ id: 0, name: "Deuxieme Onglet", color: null }, examples);
    const collectionId = await this.createCollection({ id: 0, board_id: boardId, names: "Premiere Liste", color: null }, examples)
    await this.createCollection({ id: 0, board_id: boardId, names: "Deuxieme Liste", color: null }, examples)
    await this.createTask({ id: 0, collection_id: collectionId, names: "Premiere Tache", due_date: new Date(), status: "pending", task_order: 0, descriptions: "Ceci est la premiere tache" }, examples)
    await this.createTask({ id: 0, collection_id: collectionId, names: "Deuxieme Tache", due_date: new Date(), status: "pending", task_order: 1, descriptions: "Ceci est la deuxieme tache" }, examples)
  }

  /* ==================== OPTIONS ==================== */
  async createOption(key: string, value: string): Promise<void> {
    await this.db?.execute("INSERT INTO options (key, value) VALUES (?, ?);", [key, value]);
  }

  async updateOption(key: string, newValue: string): Promise<void> {
    await this.db?.execute("UPDATE options SET value = ? WHERE key = ?;", [newValue, key]);
  }

  async removeOption(key: string): Promise<void> {
    await this.db?.execute("DELETE FROM options WHERE key = ?;", [key]);
  }

  async getOptionByKey(key: string): Promise<string | null> {
    const result: { value: string }[] = (await this.db?.select("SELECT value FROM options WHERE key = ?;", [key])) ?? [];
    return result.length > 0 ? result[0].value : null;
  }

  async getAllOptions(): Promise<{ key: string; value: string }[]> {
    return (await this.db?.select("SELECT * FROM options;")) ?? [];
  }

  /* ==================== BOARDS ==================== */
  /** When linked, remembers the deletion for the server, which deletes the contents itself. */
  private async remove(table: string, kind: string, id: number): Promise<void> {
    await this.write(
      `INSERT OR IGNORE INTO sync_deletions (uid, kind)
       SELECT uid, ?1 FROM ${table} WHERE id = ?2 AND EXISTS (SELECT 1 FROM sync_state);`,
      [kind, id]
    );
    await this.write(`DELETE FROM ${table} WHERE id = ?;`, [id]);
  }

  /** Runs an INSERT and returns the id of the new row. */
  private async insert(query: string, values: unknown[]): Promise<number> {
    const id = (await this.write(query, values)).lastInsertId;
    if (id === undefined) throw new Error("INSERT returned no id");
    return id;
  }

  async createBoard(board: Board, changedAt = Date.now()): Promise<number> {
    return await this.insert(
      `INSERT INTO boards (uid, created_at, content_at, dirty, name, color)
       VALUES (${NEW_UID}, ${newCreatedAt("boards")}, ?2, 1, ?3, ?4);`,
      [Date.now(), changedAt, board.name, board.color]
    );
  }

  async updateBoard(board: Board): Promise<void> {
    await this.write(
      `UPDATE boards SET name = ?1, color = ?2, content_at = MAX(?3, content_at + 1), dirty = dirty + 1
       WHERE id = ?4 AND (name IS NOT ?1 OR color IS NOT ?2);`,
      [board.name, board.color, Date.now(), board.id]
    );
  }

  async removeBoard(id: number): Promise<void> {
    await this.remove("boards", "board", id);
  }

  async getBoardById(id: number): Promise<Board | null> {
    const result: Board[] = (await this.db?.select("SELECT * FROM boards WHERE id = ?;", [id])) ?? [];
    return result.length > 0 ? result[0] : null;
  }

  async getAllBoards(): Promise<Board[]> {
    return (await this.db?.select("SELECT * FROM boards ORDER BY created_at, uid;")) ?? [];
  }

  /* ==================== COLLECTIONS ==================== */
  async createCollection(collection: Collection, changedAt = Date.now()): Promise<number> {
    return await this.insert(
      `INSERT INTO collections (uid, created_at, content_at, dirty, board_id, names, color)
       VALUES (${NEW_UID}, ${newCreatedAt("collections")}, ?2, 1, ?3, ?4, ?5);`,
      [Date.now(), changedAt, collection.board_id, collection.names, collection.color ?? null]
    );
  }

  async updateCollection(collection: Collection): Promise<void> {
    await this.write(
      `UPDATE collections SET names = ?1, color = ?2, content_at = MAX(?3, content_at + 1), dirty = dirty + 1
       WHERE id = ?4 AND (names IS NOT ?1 OR color IS NOT ?2);`,
      [collection.names, collection.color ?? null, Date.now(), collection.id]
    );
  }

  async removeCollection(id: number): Promise<void> {
    await this.remove("collections", "collection", id);
  }

  async getCollectionById(id: number): Promise<Collection | null> {
    const result: Collection[] = (await this.db?.select("SELECT * FROM collections WHERE id = ?;", [id])) ?? [];
    return result.length > 0 ? result[0] : null;
  }

  async getAllCollections(): Promise<Collection[]> {
    return (await this.db?.select("SELECT * FROM collections ORDER BY created_at, uid;")) ?? [];
  }

  async getCollectionsByBoard(boardId: number): Promise<Collection[]> {
    return (await this.db?.select("SELECT * FROM collections WHERE board_id = ? ORDER BY created_at, uid;", [boardId])) ?? [];
  }

  /* ==================== TASKS ==================== */
  async createTask(task: Task, changedAt = Date.now()): Promise<void> {
    await this.write(
      `INSERT INTO tasks (uid, created_at, content_at, status_at, position_at, dirty,
         collection_id, task_order, names, descriptions, due_date, status)
       VALUES (${NEW_UID}, ${newCreatedAt("tasks")}, ?2, ?2, ?2, 1, ?3, ?4, ?5, ?6, ?7, 'pending');`,
      [Date.now(), changedAt, task.collection_id, task.task_order, task.names ?? null, task.descriptions ?? null, toIsoDate(task.due_date)]
    );
  }

  /** Only the date of what really changed moves: the others may be newer on another device. */
  async updateTask(task: Task): Promise<void> {
    const contentChanged = "(names IS NOT ?1 OR descriptions IS NOT ?2 OR due_date IS NOT ?3)";
    await this.write(
      `UPDATE tasks SET names = ?1, descriptions = ?2, due_date = ?3, status = ?4,
         content_at = CASE WHEN ${contentChanged} THEN MAX(?5, content_at + 1) ELSE content_at END,
         status_at = CASE WHEN status IS NOT ?4 THEN MAX(?5, status_at + 1) ELSE status_at END,
         dirty = dirty + 1
       WHERE id = ?6 AND (${contentChanged} OR status IS NOT ?4);`,
      [task.names ?? null, task.descriptions ?? null, toIsoDate(task.due_date), task.status ?? null, Date.now(), task.id]
    );
  }

  async setTaskStatus(id: number, status: Task["status"]): Promise<void> {
    await this.write(
      `UPDATE tasks SET status = ?1, status_at = MAX(?2, status_at + 1), dirty = dirty + 1
       WHERE id = ?3 AND status IS NOT ?1;`,
      [status, Date.now(), id]
    );
  }

  /** Moves the tasks to the collection and gives them their new position, in a single query. */
  async updateTasksOrder(collectionId: number, tasks: { id: number; task_order: number }[]): Promise<void> {
    if (tasks.length === 0) return;
    const moves = tasks.map(({ id, task_order }) => ({ id, task_order }));
    await this.write(
      `WITH moves AS (
         SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.task_order') AS task_order
         FROM json_each(?1)
       )
       UPDATE tasks SET
         collection_id = ?2,
         task_order = (SELECT moves.task_order FROM moves WHERE moves.id = tasks.id),
         position_at = MAX(?3, position_at + 1),
         dirty = dirty + 1
       WHERE EXISTS (
         SELECT 1 FROM moves WHERE moves.id = tasks.id
           AND (tasks.collection_id IS NOT ?2 OR tasks.task_order IS NOT moves.task_order)
       );`,
      [JSON.stringify(moves), collectionId, Date.now()]
    );
  }

  async removeTask(id: number): Promise<void> {
    await this.remove("tasks", "task", id);
  }

  async getTaskById(id: number): Promise<Task | null> {
    const result: Task[] = (await this.db?.select("SELECT * FROM tasks WHERE id = ?;", [id])) ?? [];
    return result.length > 0 ? result[0] : null;
  }

  async getAllTasks(): Promise<Task[]> {
    return (await this.db?.select("SELECT * FROM tasks ORDER BY task_order, uid;")) ?? [];
  }

  async getTasksByCollection(collectionId: number): Promise<Task[]> {
    return (await this.db?.select("SELECT * FROM tasks WHERE collection_id = ? ORDER BY task_order, uid;", [collectionId])) ?? [];
  }

  /** Unfinished tasks due after `from`, up to `to` when given, the soonest first. */
  async getTasksDue(from: Date, to: Date | null, limit = -1): Promise<Task[]> {
    // Dates are stored in ISO format, so comparing the texts compares the dates
    return (await this.db?.select(
      "SELECT * FROM tasks WHERE status IS NOT 'done' AND due_date > ? AND (? IS NULL OR due_date <= ?) ORDER BY due_date LIMIT ?;",
      [from.toISOString(), to?.toISOString() ?? null, to?.toISOString() ?? null, limit]
    )) ?? [];
  }

  async getTasksByBoard(boardId: number): Promise<Task[]> {
    return (await this.db?.select("SELECT * FROM tasks WHERE collection_id IN (SELECT id FROM collections WHERE board_id = ?) ORDER BY task_order, uid;", [boardId])) ?? [];
  }
}