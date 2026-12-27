//! Commands of the administrator. They work while the server runs.

use std::{path::Path, time::Duration};

use rusqlite::{Connection, OpenFlags, backup::Backup, params};

use crate::{db, sharing};

pub fn backup(data_dir: &Path, file: &Path) -> Result<(), String> {
    if file.exists() {
        return Err(format!("{} already exists", file.display()));
    }
    let source = open_existing(&db::path_in(data_dir))?;
    let mut target = Connection::open(file).map_err(|error| error.to_string())?;
    copy(&source, &mut target)
}

/// Replaces the data of the server. Devices then send again what they have.
pub fn restore(data_dir: &Path, file: &Path) -> Result<(), String> {
    let source = open_existing(file)?;
    let mut target =
        db::open(&db::path_in(data_dir)).map_err(|error| format!("DATA_DIR: {error}"))?;
    let text = |error: rusqlite::Error| error.to_string();

    // Devices revoked and people removed since the backup must not come back
    let known: Vec<String> = target
        .prepare("SELECT token_hash FROM credentials")
        .and_then(|mut statement| statement.query_map([], |row| row.get(0))?.collect())
        .map_err(text)?;
    let allowed: Vec<(String, i64)> = target
        .prepare("SELECT email, added_at FROM allowed_emails")
        .and_then(|mut statement| {
            statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?.collect()
        })
        .map_err(text)?;
    let sharing = sharing::Kept::read(&target).map_err(text)?;
    let was_used: bool = target
        .query_row("SELECT EXISTS (SELECT 1 FROM accounts)", [], |row| row.get(0))
        .map_err(text)?;

    copy(&source, &mut target)?;
    db::migrate(&mut target).map_err(text)?;
    let tx = target.transaction().map_err(text)?;
    if was_used {
        tx.execute(
            "DELETE FROM credentials WHERE token_hash NOT IN (SELECT value FROM json_each(?1))",
            [serde_json::Value::from(known).to_string()],
        )
        .map_err(text)?;
        tx.execute("DELETE FROM allowed_emails", []).map_err(text)?;
        for (email, added_at) in allowed {
            tx.execute("INSERT INTO allowed_emails VALUES (?1, ?2)", params![email, added_at])
                .map_err(text)?;
        }
    }
    if was_used {
        sharing.apply(&tx).map_err(|error| format!("{error:?}"))?;
    }
    tx.execute_batch("DELETE FROM logins; DELETE FROM links;").map_err(text)?;
    db::renew_epoch(&tx).map_err(text)?;
    tx.commit().map_err(text)
}

fn open_existing(file: &Path) -> Result<Connection, String> {
    let conn = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|error| format!("{}: {error}", file.display()))?;
    if db::is_ours(&conn) {
        Ok(conn)
    } else {
        Err(format!("{} is not a database of this version of yfokon-server", file.display()))
    }
}

fn copy(source: &Connection, target: &mut Connection) -> Result<(), String> {
    Backup::new(source, target)
        .and_then(|backup| backup.run_to_completion(1000, Duration::from_millis(5), None))
        .map_err(|error| error.to_string())
}
