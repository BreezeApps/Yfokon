import { DatabaseSync } from "node:sqlite";
import type { SqlDb } from "@/lib/db/sql";

/** Real SQLite database in memory, with the same interface as Tauri's SQL plugin. */
export class TestDb implements SqlDb {
  readonly raw = new DatabaseSync(":memory:");
  /** Called before each write, to simulate a crash or a concurrent change. */
  beforeExecute: ((query: string) => void | Promise<void>) | null = null;

  /** Values reach the plugin as JSON: dates become ISO texts. */
  private params(query: string, values: unknown[]): any[] {
    const plain = JSON.parse(JSON.stringify(values)) as any[];
    return /\?\d/.test(query)
      ? [Object.fromEntries(plain.map((value, i) => [`?${i + 1}`, value]))]
      : plain;
  }

  async execute(query: string, values: unknown[] = []) {
    await this.beforeExecute?.(query);
    const result = this.raw.prepare(query).run(...this.params(query, values));
    return {
      rowsAffected: Number(result.changes),
      lastInsertId: Number(result.lastInsertRowid),
    };
  }

  async select<T>(query: string, values: unknown[] = []): Promise<T> {
    const rows = this.raw.prepare(query).all(...this.params(query, values));
    return rows.map((row) => ({ ...row })) as T;
  }

  async close() {
    this.raw.close();
    return true;
  }
}
