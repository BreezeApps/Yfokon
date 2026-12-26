use std::path::Path;

use rusqlite::{Connection, OptionalExtension};

use crate::random_token;

/// Deleted rows stay as markers without any content, so that every device learns about the deletion.
const SCHEMA: &str = "
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  sub TEXT NOT NULL,
  email TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  UNIQUE (issuer, sub)
);
-- Browser sessions and linked devices. Only the hash of their token is kept.
CREATE TABLE credentials (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('session', 'device')),
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER
);
-- Logins waiting for the answer of the SSO.
CREATE TABLE logins (
  state_hash TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  pkce_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Devices waiting for the confirmation of the user.
CREATE TABLE links (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  code TEXT NOT NULL,
  device_name TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE boards (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  rev INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  color TEXT,
  created_at INTEGER NOT NULL,
  content_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, uid)
);
CREATE TABLE collections (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  board_uid TEXT NOT NULL,
  rev INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  names TEXT NOT NULL,
  color TEXT,
  created_at INTEGER NOT NULL,
  content_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, uid)
);
CREATE INDEX collections_board ON collections (account_id, board_uid);
CREATE TABLE tasks (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  collection_uid TEXT NOT NULL,
  rev INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  task_order INTEGER NOT NULL,
  names TEXT,
  descriptions TEXT,
  due_date TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  content_at INTEGER NOT NULL,
  status_at INTEGER NOT NULL,
  position_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, uid)
);
CREATE INDEX tasks_collection ON tasks (account_id, collection_uid);
";

const VERSION: i64 = 1;

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    prepare(Connection::open(path)?)
}

pub fn open_in_memory() -> rusqlite::Result<Connection> {
    prepare(Connection::open_in_memory()?)
}

fn prepare(mut conn: Connection) -> rusqlite::Result<Connection> {
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", true)?;
    let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version == 0 {
        let tx = conn.transaction()?;
        tx.execute_batch(SCHEMA)?;
        tx.pragma_update(None, "user_version", VERSION)?;
        renew_epoch(&tx)?;
        tx.commit()?;
    }
    Ok(conn)
}

/// The epoch names the history of this database: devices start again when it changes.
pub fn epoch(conn: &Connection) -> rusqlite::Result<String> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = 'epoch'", [], |row| row.get(0))
        .optional()?
        .unwrap_or_default())
}

pub fn renew_epoch(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES ('epoch', ?1)",
        [random_token()],
    )?;
    Ok(())
}

pub fn path_in(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("yfokon-server.db")
}

/// Whether the file is a database of this server, in a version it can read.
pub fn is_ours(conn: &Connection) -> bool {
    let version = conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0));
    version == Ok(VERSION) && epoch(conn).is_ok_and(|epoch| !epoch.is_empty())
}
