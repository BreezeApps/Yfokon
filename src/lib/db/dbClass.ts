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

function newCreatedAt(table: string) {
  return `MAX(?1, (SELECT COALESCE(MAX(created_at), 0) + 1 FROM ${table}))`;
}

function toIsoDate(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  const time = new Date(date).getTime();
  return Number.isNaN(time) ? String(date) : new Date(time).toISOString();
}

export class DatabaseService implements DataStore {
  private db: SqlDb | undefined;
  private listeners = new Set<() => void>();

  constructor() {
  }

  static async create(): Promise<DatabaseService> {
    return await DatabaseService.open(await Database.load("sqlite:" + await getDbPath()));
  }

  static async open(db: SqlDb): Promise<DatabaseService> {
    const instance = new DatabaseService();
    await instance.init(db);
    return instance;
  }

  private async init(db: SqlDb) {
    this.db = db;
    const migrations = new Migrations(this.db)
    await this.db?.execute("PRAGMA foreign_keys = ON;");
    await migrations.runMigrations()
    if ((await this.getAllBoards()).length === 0 && !(await this.isLinked())) {
      await this.createDbBase()
    }
  }

  private async isLinked(): Promise<boolean> {
    return (await this.db!.select<unknown[]>("SELECT id FROM sync_state;")).length > 0;
  }

  get sync(): LocalSync {
    return new LocalSync(this.db!);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async write(query: string, values: unknown[]) {
    const result = await this.db!.execute(query, values);
    for (const listener of this.listeners) listener();
    return result;
  }

  async close() {
    await this.db?.close()
  }

  async copyTo(filePath: string): Promise<void> {
    if (filePath === await getDbPath()) {
      throw new Error("Cannot overwrite the database currently in use");
    }
    if (await exists(filePath)) await writeFile(filePath, new Uint8Array());
    await this.db!.execute("VACUUM INTO ?;", [filePath]);
  }

  async createBackup(): Promise<boolean | null> {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "_");
    const filePath = await save({
      defaultPath: await getDownloadPath(`Yfokon_backup_${date}.yfdb`),
    });
    if (!filePath) return null;
    try {
      if (isMobile) {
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
      console.log(await this.db?.execute("SELECT * FROM backup.boards;"));
      await this.db?.execute("DETACH DATABASE backup;");
    } catch (error) {
      console.error("Error importing backup:", error);
      return false;
    }
    return true
  }

  async createDbBase(): Promise<void> {
    await setupOptions(this.db!)
    const examples = 0;
    const boardId = await this.createBoard({ id: 0, name: "Premier Onglet", color: null }, examples);
    await this.createBoard({ id: 0, name: "Deuxieme Onglet", color: null }, examples);
    const collectionId = await this.createCollection({ id: 0, board_id: boardId, names: "Premiere Liste", color: null }, examples)
    await this.createCollection({ id: 0, board_id: boardId, names: "Deuxieme Liste", color: null }, examples)
    await this.createTask({ id: 0, collection_id: collectionId, names: "Premiere Tache", due_date: new Date(), status: "pending", task_order: 0, descriptions: "Ceci est la premiere tache" }, examples)
    await this.createTask({ id: 0, collection_id: collectionId, names: "Deuxieme Tache", due_date: new Date(), status: "pending", task_order: 1, descriptions: "Ceci est la deuxieme tache" }, examples)
  }

  async createOption(key: string, value: string): Promise<void> {
    await this.db?.execute("INSERT INTO options (key, value) VALUES (?, ?);", [key, value]);
  }

  async updateOption(key: string, newValue: string): Promise<void> {
    await this.db?.execute(
      "INSERT INTO options (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2;",
      [key, newValue]
    );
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

  private async remove(table: string, kind: string, id: number): Promise<void> {
    await this.write(
      `INSERT OR IGNORE INTO sync_deletions (uid, kind)
       SELECT uid, ?1 FROM ${table} WHERE id = ?2 AND EXISTS (SELECT 1 FROM sync_state);`,
      [kind, id]
    );
    await this.write(`DELETE FROM ${table} WHERE id = ?;`, [id]);
  }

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

  async createTask(task: Task, changedAt = Date.now()): Promise<void> {
    await this.write(
      `INSERT INTO tasks (uid, created_at, content_at, status_at, position_at, dirty,
         collection_id, task_order, names, descriptions, due_date, status)
       VALUES (${NEW_UID}, ${newCreatedAt("tasks")}, ?2, ?2, ?2, 1, ?3, ?4, ?5, ?6, ?7, 'pending');`,
      [Date.now(), changedAt, task.collection_id, task.task_order, task.names ?? null, task.descriptions ?? null, toIsoDate(task.due_date)]
    );
  }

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

  async getTasksDue(from: Date, to: Date | null, limit = -1, excluded: string[] = []): Promise<Task[]> {
    return (await this.db?.select(
      `SELECT * FROM tasks WHERE status IS NOT 'done' AND due_date > ?1 AND (?2 IS NULL OR due_date <= ?2)
         AND collection_id NOT IN (
           SELECT collections.id FROM collections JOIN boards ON boards.id = collections.board_id
           WHERE collections.uid IN (SELECT value FROM json_each(?4))
             OR boards.uid IN (SELECT value FROM json_each(?4))
         )
       ORDER BY due_date LIMIT ?3;`,
      [from.toISOString(), to?.toISOString() ?? null, limit, JSON.stringify(excluded)]
    )) ?? [];
  }

  async getTasksByBoard(boardId: number): Promise<Task[]> {
    return (await this.db?.select("SELECT * FROM tasks WHERE collection_id IN (SELECT id FROM collections WHERE board_id = ?) ORDER BY task_order, uid;", [boardId])) ?? [];
  }
}