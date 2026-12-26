import { type SqlDb } from "./sql";
import { Migration } from "../types/Migrations";
import { setupOptions } from "./setupOptions";

/** The dates of last change of each table, one per group of columns that change together. */
const DATE_COLUMNS = {
  boards: ["content_at"],
  collections: ["content_at"],
  tasks: ["content_at", "status_at", "position_at"],
};

/* The `Migrations` class manages database migrations and versioning, including running
migrations and updating database options. */
export class Migrations {
  private db: SqlDb;

  constructor(db: SqlDb) {
    this.db = db;
  }

  /* ==================== MIGRATIONS ===================== */
  migrations: Migration[] = [
    {
      from: "0",
      to: "0.1.0",
      migrate: async () => {
        await this.execAll([
          `CREATE TABLE IF NOT EXISTS options (
            id INTEGER PRIMARY KEY,
            key TEXT UNIQUE NOT NULL,
            value TEXT NOT NULL
          );`,
          `CREATE TABLE IF NOT EXISTS boards (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL
          );`,
          `CREATE TABLE IF NOT EXISTS collections (
            id INTEGER PRIMARY KEY,
            board_id INTEGER,
            names TEXT NOT NULL,
            color TEXT,
            FOREIGN KEY (board_id) REFERENCES boards(id)
              ON UPDATE CASCADE ON DELETE CASCADE
          );`,
          `CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY,
            collection_id INTEGER,
            task_order INTEGER NOT NULL,
            names TEXT,
            descriptions TEXT,
            due_date TEXT,
            status TEXT,
            FOREIGN KEY (collection_id) REFERENCES collections(id)
              ON UPDATE CASCADE ON DELETE CASCADE
          );`,
        ]);
      },
    },
    {
      from: "0.1.0",
      to: "0.8.0",
      migrate: async (db) => {
        const columns: { name: string }[] = await db.select(
          "PRAGMA table_info(boards);"
        );

        const hasColor = columns.some((col) => col.name === "color");
        if (!hasColor) {
          await db.execute("ALTER TABLE boards ADD COLUMN color TEXT;");
        }
      },
    },
    {
      // Everything the sync needs. Each step can run twice, in case the app stops halfway.
      from: "0.8.0",
      to: "1.1.0",
      migrate: async () => {
        for (const [table, dates] of Object.entries(DATE_COLUMNS)) {
          await this.addColumn(table, "uid", "TEXT");
          for (const column of ["created_at", ...dates, "dirty"]) {
            await this.addColumn(table, column, "INTEGER NOT NULL DEFAULT 0");
          }
          await this.db.execute(
            `CREATE UNIQUE INDEX IF NOT EXISTS ${table}_uid ON ${table} (uid);`
          );
        }
        await this.execAll([
          `CREATE TABLE IF NOT EXISTS sync_deletions (
            uid TEXT PRIMARY KEY,
            kind TEXT NOT NULL
          );`,
          // One row when the database is linked to an account, none otherwise
          `CREATE TABLE IF NOT EXISTS sync_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            server_url TEXT NOT NULL,
            account_id TEXT NOT NULL,
            epoch TEXT NOT NULL DEFAULT '',
            cursor INTEGER NOT NULL DEFAULT 0
          );`,
          "DELETE FROM options WHERE key IN ('syncActive', 'syncUrl');",
        ]);
      },
    },
  ];

  /* ==================== MIGRATION RUNNER ===================== */
  async runMigrations() {
    let currentVersion = await this.getCurrentDbVersion();
    let migrated = false;

    while (true) {
      const migration = this.migrations.find((m) => m.from === currentVersion);
      if (!migration) break;

      console.log(`Migration de ${migration.from} vers ${migration.to}`);
      await migration.migrate(this.db);
      await this.setDbVersion(migration.to);
      currentVersion = migration.to;
      migrated = true;
    }

    if (migrated) {
      console.log("Toutes les migrations ont été appliquées avec succès !");
    } else {
      console.log("Base de données déjà à jour.");
    }

    await this.fillMissingUids();
    await setupOptions(this.db);
  }

  /**
   * Completes the rows that existed before the sync, or that an older version of the app added since.
   */
  private async fillMissingUids() {
    const now = Date.now();
    for (const [table, dates] of Object.entries(DATE_COLUMNS)) {
      // The ids give the order in which the rows were created
      await this.db.execute(
        `UPDATE ${table} SET
          uid = lower(hex(randomblob(16))),
          created_at = ?1 - (SELECT MAX(id) FROM ${table}) + id,
          ${dates.map((column) => `${column} = ?1`).join(", ")},
          dirty = dirty + 1
        WHERE uid IS NULL;`,
        [now]
      );
    }
  }

  /* ==================== OPTIONS UTILS ===================== */
  async getCurrentDbVersion(): Promise<string> {
    try {
      const result = await this.getOptionByKey("version");
      return result || "0";
    } catch {
      return "0";
    }
  }

  async setDbVersion(version: string) {
    await this.updateOption("version", version);
  }

  async updateOption(key: string, newValue: string): Promise<void> {
    await this.db.execute(
      `INSERT OR REPLACE INTO options (id, key, value)
       VALUES ((SELECT id FROM options WHERE key = ?), ?, ?);`,
      [key, key, newValue]
    );
  }

  async getOptionByKey(key: string): Promise<string | null> {
    const result = await this.db.select<{ value: string }[]>(
      "SELECT value FROM options WHERE key = ?;",
      [key]
    );
    return result?.[0]?.value ?? null;
  }

  /* ==================== SQL HELPERS ===================== */
  private async addColumn(table: string, column: string, type: string) {
    const columns = await this.db.select<{ name: string }[]>(
      `PRAGMA table_info(${table});`
    );
    if (columns.some(({ name }) => name === column)) return;
    await this.db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`);
  }

  private async execAll(queries: string[]) {
    for (const query of queries) {
      await this.db.execute(query);
    }
  }
}
