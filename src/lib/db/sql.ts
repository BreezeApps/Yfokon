/** The part of Tauri's SQL plugin that Yfokon uses. */
export interface SqlDb {
  execute(
    query: string,
    values?: unknown[],
  ): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  select<T>(query: string, values?: unknown[]): Promise<T>;
  close(): Promise<boolean>;
}
