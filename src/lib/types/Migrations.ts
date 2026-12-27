import { type SqlDb } from "../db/sql";

export type Migration = {
  from: string;
  to: string;
  migrate: (db: SqlDb) => Promise<void>;
};