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

/* The DatabaseService class provides methods for interacting with a database, including
creating, updating, and retrieving data related to boards, collections, and tasks. */
export class DatabaseService {
  private db: Database | undefined;

  constructor() {
    // Initialization must be called manually after construction
    // or use DatabaseService.create() static method below
  }

  static async create(): Promise<DatabaseService> {
    const instance = new DatabaseService();
    await instance.init();
    return instance;
  }

  async init() {
    const dbPath = "sqlite:" + await getDbPath();
    this.db = await Database.load(dbPath)
    const migrations = new Migrations(this.db)
    await this.db?.execute("PRAGMA foreign_keys = ON;");
    // await this.db?.execute("PRAGMA locking_mode = EXCLUSIVE")
    await migrations.runMigrations()
    if ((await this.getAllBoards()).length === 0) {
      await this.createDbBase()
    }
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
    const boardId = await this.createBoard({ id: 0, name: "Premier Onglet", color: null });
    await this.createBoard({ id: 0, name: "Deuxieme Onglet", color: null });
    const collectionId = await this.createCollection({ id: 0, board_id: boardId, names: "Premiere Liste", color: null })
    await this.createCollection({ id: 0, board_id: boardId, names: "Deuxieme Liste", color: null })
    await this.createTask({ id: 0, collection_id: collectionId, names: "Premiere Tache", due_date: new Date(), status: "pending", task_order: 0, descriptions: "Ceci est la premiere tache" })
    await this.createTask({ id: 0, collection_id: collectionId, names: "Deuxieme Tache", due_date: new Date(), status: "pending", task_order: 1, descriptions: "Ceci est la deuxieme tache" })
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
  /** Runs an INSERT and returns the id of the new row. */
  private async insert(query: string, values: unknown[]): Promise<number> {
    const id = (await this.db!.execute(query, values)).lastInsertId;
    if (id === undefined) throw new Error("INSERT returned no id");
    return id;
  }

  async createBoard(board: Board): Promise<number> {
    return await this.insert("INSERT INTO boards (name, color) VALUES (?, ?);", [board.name, board.color]);
  }

  async updateBoard(board: Board): Promise<void> {
    await this.db?.execute("UPDATE boards SET name = ?, color = ? WHERE id = ?;", [board.name, board.color, board.id]);
  }

  async removeBoard(id: number): Promise<void> {
    await this.db?.execute("DELETE FROM boards WHERE id = ?;", [id]);
  }

  async getBoardById(id: number): Promise<Board | null> {
    const result: Board[] = (await this.db?.select("SELECT * FROM boards WHERE id = ?;", [id])) ?? [];
    return result.length > 0 ? result[0] : null;
  }

  async getAllBoards(): Promise<Board[]> {
    return (await this.db?.select("SELECT * FROM boards;")) ?? [];
  }

  /* ==================== COLLECTIONS ==================== */
  async createCollection(collection: Collection): Promise<number> {
    return await this.insert("INSERT INTO collections (board_id, names, color) VALUES (?, ?, ?);", [collection.board_id, collection.names, collection.color ?? null]);
  }

  async updateCollection(collection: Collection): Promise<void> {
    await this.db?.execute("UPDATE collections SET names = ?, color = ? WHERE id = ?;", [collection.names, collection.color ?? null, collection.id]);
  }

  async removeCollection(id: number): Promise<void> {
    await this.db?.execute("DELETE FROM collections WHERE id = ?;", [id]);
  }

  async getCollectionById(id: number): Promise<Collection | null> {
    const result: Collection[] = (await this.db?.select("SELECT * FROM collections WHERE id = ?;", [id])) ?? [];
    return result.length > 0 ? result[0] : null;
  }

  async getAllCollections(): Promise<Collection[]> {
    return (await this.db?.select("SELECT * FROM collections;")) ?? [];
  }

  async getCollectionsByBoard(boardId: number): Promise<Collection[]> {
    return (await this.db?.select("SELECT * FROM collections WHERE board_id = ?;", [boardId])) ?? [];
  }

  /* ==================== TASKS ==================== */
  async createTask(task: Task): Promise<void> {
    await this.db?.execute(
      "INSERT INTO tasks (collection_id, task_order, names, descriptions, due_date, status) VALUES (?, ?, ?, ?, ?, ?);",
      [task.collection_id, task.task_order, task.names ?? null, task.descriptions ?? null, task.due_date ?? null, "pending"]
    );
  }

  async updateTask(task: Task): Promise<void> {
    await this.db?.execute(
      "UPDATE tasks SET names = ?, descriptions = ?, due_date = ?, status = ? WHERE id = ?;",
      [task.names ?? null, task.descriptions ?? null, task.due_date ?? null, task.status ?? null, task.id]
    );
  }

  async setTaskStatus(id: number, status: Task["status"]): Promise<void> {
    await this.db?.execute("UPDATE tasks SET status = ? WHERE id = ?;", [status, id]);
  }

  /** Moves the tasks to the collection and gives them their new position, in a single query. */
  async updateTasksOrder(collectionId: number, tasks: { id: number; task_order: number }[]): Promise<void> {
    if (tasks.length === 0) return;
    const cases = tasks.map(() => "WHEN ? THEN ?").join(" ");
    const ids = tasks.map(() => "?").join(", ");
    await this.db?.execute(
      `UPDATE tasks SET collection_id = ?, task_order = CASE id ${cases} END WHERE id IN (${ids});`,
      [collectionId, ...tasks.flatMap((task) => [task.id, task.task_order]), ...tasks.map((task) => task.id)]
    );
  }

  async removeTask(id: number): Promise<void> {
    await this.db?.execute("DELETE FROM tasks WHERE id = ?;", [id]);
  }

  async getTaskById(id: number): Promise<Task | null> {
    const result: Task[] = (await this.db?.select("SELECT * FROM tasks WHERE id = ?;", [id])) ?? [];
    return result.length > 0 ? result[0] : null;
  }

  async getAllTasks(): Promise<Task[]> {
    return (await this.db?.select("SELECT * FROM tasks ORDER BY task_order, id;")) ?? [];
  }

  async getTasksByCollection(collectionId: number): Promise<Task[]> {
    return (await this.db?.select("SELECT * FROM tasks WHERE collection_id = ? ORDER BY task_order, id;", [collectionId])) ?? [];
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
    return (await this.db?.select("SELECT * FROM tasks WHERE collection_id IN (SELECT id FROM collections WHERE board_id = ?) ORDER BY task_order, id;", [boardId])) ?? [];
  }
}