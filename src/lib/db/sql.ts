export interface SqlDb {
  execute(
    query: string,
    values?: unknown[],
  ): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  select<T>(query: string, values?: unknown[]): Promise<T>;
  close(): Promise<boolean>;
}
