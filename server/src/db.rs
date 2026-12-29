use std::path::Path;

use rusqlite::{Connection, OptionalExtension};

use crate::random_token;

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

const ALLOWED_EMAILS: &str = "
CREATE TABLE allowed_emails (email TEXT PRIMARY KEY, added_at INTEGER NOT NULL);
";

const SHARING: &str = "
CREATE TABLE shares (
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  board_uid TEXT NOT NULL,
  email TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('read', 'edit')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, board_uid, email)
);
CREATE INDEX shares_account ON shares (account_id);
CREATE TABLE share_links (
  token TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  board_uid TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('public', 'account')),
  role TEXT NOT NULL CHECK (role IN ('read', 'edit')),
  UNIQUE (owner_id, board_uid)
);
-- Where the browser gives the hand back to the app, and the proof that it did.
ALTER TABLE links ADD COLUMN return_to TEXT;
ALTER TABLE links ADD COLUMN grant_hash TEXT;
";

const LINKS: &str = "
CREATE TABLE share_links_new (
  token TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  board_uid TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('public', 'account')),
  role TEXT NOT NULL CHECK (role IN ('read', 'edit')),
  created_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO share_links_new (token, owner_id, board_uid, access, role)
  SELECT token, owner_id, board_uid, access, role FROM share_links;
DROP TABLE share_links;
ALTER TABLE share_links_new RENAME TO share_links;
CREATE INDEX share_links_board ON share_links (owner_id, board_uid);
";

const VERSION: i64 = 4;

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    prepare(Connection::open(path)?)
}

pub fn open_in_memory() -> rusqlite::Result<Connection> {
    prepare(Connection::open_in_memory()?)
}

fn prepare(mut conn: Connection) -> rusqlite::Result<Connection> {
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut conn)?;
    Ok(conn)
}

pub fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version >= VERSION {
        return Ok(());
    }
    let tx = conn.transaction()?;
    if version < 1 {
        tx.execute_batch(SCHEMA)?;
        renew_epoch(&tx)?;
    }
    if version < 2 {
        tx.execute_batch(ALLOWED_EMAILS)?;
    }
    if version < 3 {
        tx.execute_batch(SHARING)?;
    }
    tx.execute_batch(LINKS)?;
    tx.pragma_update(None, "user_version", VERSION)?;
    tx.commit()
}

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

pub fn is_ours(conn: &Connection) -> bool {
    let version = conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0));
    version.is_ok_and(|version| (1..=VERSION).contains(&version))
        && epoch(conn).is_ok_and(|epoch| !epoch.is_empty())
}
