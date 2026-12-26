import { beforeEach, describe, expect, test, vi } from "vitest";
import { TestDb } from "@/test/sqlite";
import { Migrations } from "./migrations";

/** A database as version 1.0.0 of the app leaves it. */
function fill080(db: TestDb) {
  db.raw.exec(`
    CREATE TABLE options (id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
    CREATE TABLE boards (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT);
    CREATE TABLE collections (id INTEGER PRIMARY KEY, board_id INTEGER, names TEXT NOT NULL, color TEXT,
      FOREIGN KEY (board_id) REFERENCES boards(id) ON UPDATE CASCADE ON DELETE CASCADE);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, collection_id INTEGER, task_order INTEGER NOT NULL,
      names TEXT, descriptions TEXT, due_date TEXT, status TEXT,
      FOREIGN KEY (collection_id) REFERENCES collections(id) ON UPDATE CASCADE ON DELETE CASCADE);
    INSERT INTO options (key, value) VALUES
      ('version', '0.8.0'), ('syncActive', 'false'), ('syncUrl', ''), ('firstStart', 'false');
    INSERT INTO boards VALUES (2, 'Maison', '#ff0000'), (5, 'Travail', NULL), (9, 'Divers', NULL);
    INSERT INTO collections VALUES (3, 2, 'Courses', NULL), (4, 2, 'Menage', '#00ff00');
    INSERT INTO tasks VALUES
      (7, 3, 0, 'Pain', 'Complet', '2026-01-02T10:00:00.000Z', 'pending'),
      (8, 3, 1, 'Lait', NULL, NULL, 'done');
  `);
}

const OLD_COLUMNS = {
  boards: "id, name, color",
  collections: "id, board_id, names, color",
  tasks: "id, collection_id, task_order, names, descriptions, due_date, status",
};

async function oldData(db: TestDb) {
  const data: Record<string, unknown> = {};
  for (const [table, columns] of Object.entries(OLD_COLUMNS)) {
    data[table] = await db.select(`SELECT ${columns} FROM ${table} ORDER BY id`);
  }
  return data;
}

describe("migration to 1.1.0", () => {
  let db: TestDb;
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    db = new TestDb();
  });

  test("keeps every existing row", async () => {
    fill080(db);
    const before = await oldData(db);
    await new Migrations(db).runMigrations();
    expect(await oldData(db)).toEqual(before);
    expect(await new Migrations(db).getCurrentDbVersion()).toBe("1.1.0");
  });

  test("gives each row its own uid and non-zero dates", async () => {
    fill080(db);
    await new Migrations(db).runMigrations();
    const rows = await db.select<{ uid: string; at: number }[]>(
      `SELECT uid, content_at AS at FROM boards UNION ALL
       SELECT uid, content_at FROM collections UNION ALL
       SELECT uid, MIN(content_at, status_at, position_at) FROM tasks`,
    );
    expect(rows.length).toBe(7);
    expect(new Set(rows.map((row) => row.uid)).size).toBe(7);
    for (const row of rows) {
      expect(row.uid).toMatch(/^[0-9a-f]{32}$/);
      expect(row.at).toBeGreaterThan(0);
    }
  });

  test("created_at keeps the current order", async () => {
    fill080(db);
    await new Migrations(db).runMigrations();
    expect(
      await db.select("SELECT id FROM boards ORDER BY created_at, uid"),
    ).toEqual([{ id: 2 }, { id: 5 }, { id: 9 }]);
  });

  test("removes the unused sync options", async () => {
    fill080(db);
    await new Migrations(db).runMigrations();
    expect(
      await db.select("SELECT key FROM options WHERE key LIKE 'sync%'"),
    ).toEqual([]);
  });

  test("can be interrupted at any write, then run again", async () => {
    for (let stopAt = 1; ; stopAt++) {
      db = new TestDb();
      fill080(db);
      const before = await oldData(db);
      let writes = 0;
      db.beforeExecute = () => {
        if (++writes === stopAt) throw new Error("crash");
      };
      const crashed = await new Migrations(db).runMigrations().then(
        () => false,
        () => true,
      );
      db.beforeExecute = null;
      await new Migrations(db).runMigrations();
      expect(await oldData(db)).toEqual(before);
      expect(
        await db.select("SELECT id FROM tasks WHERE uid IS NULL OR content_at = 0"),
      ).toEqual([]);
      if (!crashed && writes < stopAt) break;
    }
  });

  test("a new database gets the same tables", async () => {
    await new Migrations(db).runMigrations();
    expect(await db.select("SELECT * FROM sync_state")).toEqual([]);
    expect(await db.select("SELECT * FROM sync_deletions")).toEqual([]);
  });

  test("gives a uid to rows added since by an older version of the app", async () => {
    fill080(db);
    await new Migrations(db).runMigrations();
    db.raw.exec("INSERT INTO boards (id, name) VALUES (10, 'Ancien')");
    await new Migrations(db).runMigrations();
    const [row] = await db.select<any[]>("SELECT * FROM boards WHERE id = 10");
    expect(row.uid).toMatch(/^[0-9a-f]{32}$/);
    expect(row.content_at).toBeGreaterThan(0);
    expect(row.dirty).toBe(1);
  });
});
