use rusqlite::{Connection, OptionalExtension, Row, Transaction, named_params, params};
use serde::{Deserialize, Serialize};

use crate::{db, sharing};

pub const PROTOCOL: u32 = 1;

#[derive(Debug, Deserialize)]
pub struct SyncRequest {
    pub protocol: u32,
    pub epoch: String,
    pub cursor: i64,
    pub boards: Vec<Board>,
    pub collections: Vec<Collection>,
    pub tasks: Vec<Task>,
    pub deletions: Vec<Deletion>,
}

#[derive(Debug, Serialize)]
pub struct SyncResponse {
    pub protocol: u32,
    pub epoch: String,
    pub cursor: i64,
    /// The device must start again from cursor 0 and send everything it has.
    pub reset: bool,
    pub boards: Vec<Board>,
    pub collections: Vec<Collection>,
    pub tasks: Vec<Task>,
    pub deletions: Vec<Deletion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Board {
    pub uid: String,
    pub name: String,
    pub color: Option<String>,
    pub created_at: i64,
    pub content_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub uid: String,
    pub board_uid: String,
    pub names: String,
    pub color: Option<String>,
    pub created_at: i64,
    pub content_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub uid: String,
    pub collection_uid: String,
    pub task_order: i64,
    pub names: Option<String>,
    pub descriptions: Option<String>,
    pub due_date: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub content_at: i64,
    pub status_at: i64,
    pub position_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Deletion {
    pub kind: String,
    pub uid: String,
}

#[derive(Debug)]
pub enum SyncError {
    /// The app and the server do not speak the same version.
    Protocol,
    Invalid(String),
    Database(rusqlite::Error),
}

impl From<rusqlite::Error> for SyncError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

/// What a parent (the board of a list, the list of a task) looks like on the server.
enum Parent {
    Live,
    Deleted,
    Unknown,
}

/// Merges the changes of a device, then returns what changed since its last sync.
///
/// The most recent change wins, separately for each group of columns that has its own date. A
/// deletion always wins. On error, or when the answer is a reset, nothing is saved.
///
/// Dates in the future are brought back to `now`, but never below the date they replace: when the
/// clock of the server is late, a new edit must still win.
pub fn merge(
    conn: &mut Connection,
    account: &str,
    request: SyncRequest,
    now: i64,
) -> Result<SyncResponse, SyncError> {
    if request.protocol != PROTOCOL {
        return Err(SyncError::Protocol);
    }
    check(&request)?;

    let tx = conn.transaction()?;
    let epoch = db::epoch(&tx)?;
    if must_reset(&tx, account, &request, &epoch)? {
        return Ok(reset(epoch));
    }

    let mut merger = Merger::new(&tx, account, now)?;
    let mut parents_known = true;
    for board in &request.boards {
        merger.board(board)?;
    }
    for collection in &request.collections {
        parents_known &= merger.collection(collection)?;
    }
    for task in &request.tasks {
        parents_known &= merger.task(task)?;
    }
    if !parents_known {
        // The device believes that the server has the parent: ask for everything, but only once
        return if request.cursor > 0 {
            Ok(reset(epoch))
        } else {
            Err(SyncError::Invalid("unknown parent".into()))
        };
    }
    // After the changes: a task moved out of a list deleted in the same request must survive
    for deletion in &request.deletions {
        merger.delete(&deletion.kind, &deletion.uid)?;
    }

    let merged = merger.save()?;
    sharing::spread(&tx, account, &request, now)?;
    let latest = rev_of(&tx, account)?;
    let mut answer = changes_since(&tx, account, &request, None, epoch, latest)?;
    if !request.deletions.is_empty() {
        // What a reader deleted has just been restored. The device ignores it as long as it
        // remembers its deletion: it must hear about it again next time
        answer.cursor = merged;
    }
    tx.commit()?;
    Ok(answer)
}

/// The same exchange for a visitor, who only sees one board of the account.
pub fn merge_board(
    conn: &mut Connection,
    owner: &str,
    board: &str,
    can_edit: bool,
    request: SyncRequest,
    now: i64,
) -> Result<SyncResponse, SyncError> {
    if request.protocol != PROTOCOL {
        return Err(SyncError::Protocol);
    }
    check(&request)?;
    let tx = conn.transaction()?;
    let epoch = db::epoch(&tx)?;
    if must_reset(&tx, owner, &request, &epoch)? {
        return Ok(reset(epoch));
    }
    if can_edit {
        sharing::apply(&tx, owner, board, &request, now)?;
        sharing::copy_to_members(&tx, owner, board)?;
    }
    let cursor = rev_of(&tx, owner)?;
    let answer = changes_since(&tx, owner, &request, Some(board), epoch, cursor)?;
    tx.commit()?;
    Ok(answer)
}

fn rev_of(tx: &Transaction, account: &str) -> rusqlite::Result<i64> {
    tx.query_row("SELECT rev FROM accounts WHERE id = ?1", [account], |row| row.get(0))
}

fn must_reset(
    tx: &Transaction,
    account: &str,
    request: &SyncRequest,
    epoch: &str,
) -> rusqlite::Result<bool> {
    let same_history = request.epoch.is_empty() || request.epoch == epoch;
    Ok(!same_history || request.cursor > rev_of(tx, account)?)
}

fn reset(epoch: String) -> SyncResponse {
    SyncResponse {
        protocol: PROTOCOL,
        epoch,
        cursor: 0,
        reset: true,
        boards: vec![],
        collections: vec![],
        tasks: vec![],
        deletions: vec![],
    }
}

fn check(request: &SyncRequest) -> Result<(), SyncError> {
    let invalid = |what: &str| Err(SyncError::Invalid(what.into()));
    let uids = (request.boards.iter().map(|b| &b.uid))
        .chain(request.collections.iter().flat_map(|c| [&c.uid, &c.board_uid]))
        .chain(request.tasks.iter().flat_map(|t| [&t.uid, &t.collection_uid]))
        .chain(request.deletions.iter().map(|d| &d.uid));
    for uid in uids {
        if uid.is_empty() || uid.len() > 64 {
            return invalid("uid");
        }
    }
    if request.tasks.iter().any(|t| !["pending", "done"].contains(&t.status.as_str())) {
        return invalid("status");
    }
    if request.deletions.iter().any(|d| table_of(&d.kind).is_none()) {
        return invalid("kind");
    }
    if request.cursor < 0 {
        return invalid("cursor");
    }
    Ok(())
}

fn table_of(kind: &str) -> Option<&'static str> {
    match kind {
        "board" => Some("boards"),
        "collection" => Some("collections"),
        "task" => Some("tasks"),
        _ => None,
    }
}

pub(crate) struct Merger<'a> {
    tx: &'a Transaction<'a>,
    account: &'a str,
    /// Revision given to every row changed by this request.
    rev: i64,
    now: i64,
    changed: bool,
}

impl<'a> Merger<'a> {
    pub(crate) fn new(
        tx: &'a Transaction<'a>,
        account: &'a str,
        now: i64,
    ) -> rusqlite::Result<Self> {
        Ok(Self { tx, account, rev: rev_of(tx, account)? + 1, now, changed: false })
    }

    /// Returns the revision of the account after the changes.
    pub(crate) fn save(self) -> rusqlite::Result<i64> {
        if !self.changed {
            return Ok(self.rev - 1);
        }
        self.tx.execute(
            "UPDATE accounts SET rev = ?1 WHERE id = ?2",
            params![self.rev, self.account],
        )?;
        Ok(self.rev)
    }

    pub(crate) fn board(&mut self, board: &Board) -> Result<(), SyncError> {
        self.changed |= self.tx.prepare_cached(
            "INSERT INTO boards (account_id, uid, rev, name, color, created_at, content_at)
             VALUES (:account, :uid, :rev, :name, :color, min(:created_at, :now),
               min(:content_at, :now))
             ON CONFLICT DO UPDATE SET rev = excluded.rev, name = excluded.name,
               color = excluded.color,
               content_at = min(:content_at, max(:now, content_at + 1))
             WHERE deleted = 0 AND :content_at > content_at",
        )?
        .execute(named_params! {
            ":account": self.account, ":now": self.now, ":uid": board.uid, ":rev": self.rev,
            ":name": board.name, ":color": board.color,
            ":created_at": board.created_at,
            ":content_at": board.content_at,
        })? > 0;
        Ok(())
    }

    /// Returns false when the board is unknown.
    pub(crate) fn collection(&mut self, collection: &Collection) -> Result<bool, SyncError> {
        let parent = self.state("boards", &collection.board_uid)?;
        if matches!(parent, Parent::Unknown) {
            return Ok(false);
        }
        let is_new = matches!(self.state("collections", &collection.uid)?, Parent::Unknown);
        self.changed |= self.tx.prepare_cached(
            "INSERT INTO collections
               (account_id, uid, board_uid, rev, names, color, created_at, content_at)
             VALUES (:account, :uid, :board, :rev, :names, :color, min(:created_at, :now),
               min(:content_at, :now))
             ON CONFLICT DO UPDATE SET rev = excluded.rev, names = excluded.names,
               color = excluded.color,
               content_at = min(:content_at, max(:now, content_at + 1))
             WHERE deleted = 0 AND :content_at > content_at",
        )?
        .execute(named_params! {
            ":account": self.account, ":now": self.now, ":uid": collection.uid, ":board": collection.board_uid,
            ":rev": self.rev, ":names": collection.names, ":color": collection.color,
            ":created_at": collection.created_at,
            ":content_at": collection.content_at,
        })? > 0;
        if is_new && matches!(parent, Parent::Deleted) {
            self.delete("collection", &collection.uid)?;
        }
        Ok(true)
    }

    /// Returns false when the list is unknown.
    pub(crate) fn task(&mut self, task: &Task) -> Result<bool, SyncError> {
        let parent = self.state("collections", &task.collection_uid)?;
        if matches!(parent, Parent::Unknown) {
            return Ok(false);
        }
        self.changed |= self.tx.prepare_cached(
            "INSERT INTO tasks (account_id, uid, collection_uid, rev, task_order, names,
               descriptions, due_date, status, created_at, content_at, status_at, position_at)
             VALUES (:account, :uid, :list, :rev, :task_order, :names, :descriptions, :due_date,
               :status, min(:created_at, :now), min(:content_at, :now), min(:status_at, :now),
               min(:position_at, :now))
             ON CONFLICT DO UPDATE SET
               rev = excluded.rev,
               names = iif(:content_at > content_at, excluded.names, names),
               descriptions = iif(:content_at > content_at, excluded.descriptions, descriptions),
               due_date = iif(:content_at > content_at, excluded.due_date, due_date),
               status = iif(:status_at > status_at, excluded.status, status),
               collection_uid = iif(:position_at > position_at, excluded.collection_uid, collection_uid),
               task_order = iif(:position_at > position_at, excluded.task_order, task_order),
               content_at = iif(:content_at > content_at, min(:content_at, max(:now, content_at + 1)), content_at),
               status_at = iif(:status_at > status_at, min(:status_at, max(:now, status_at + 1)), status_at),
               position_at = iif(:position_at > position_at, min(:position_at, max(:now, position_at + 1)), position_at)
             WHERE deleted = 0 AND (:content_at > content_at
               OR :status_at > status_at OR :position_at > position_at)",
        )?
        .execute(named_params! {
            ":account": self.account, ":now": self.now, ":uid": task.uid, ":list": task.collection_uid,
            ":rev": self.rev, ":task_order": task.task_order, ":names": task.names,
            ":descriptions": task.descriptions, ":due_date": task.due_date, ":status": task.status,
            ":created_at": task.created_at,
            ":content_at": task.content_at,
            ":status_at": task.status_at,
            ":position_at": task.position_at,
        })? > 0;
        if matches!(parent, Parent::Deleted) {
            // Unless the server knows a more recent list, the task goes with its list
            let list: String = self.tx.query_row(
                "SELECT collection_uid FROM tasks WHERE account_id = ?1 AND uid = ?2",
                [self.account, &task.uid],
                |row| row.get(0),
            )?;
            if list == task.collection_uid {
                self.delete("task", &task.uid)?;
            }
        }
        Ok(true)
    }

    fn state(&self, table: &str, uid: &str) -> Result<Parent, SyncError> {
        let deleted: Option<bool> = self
            .tx
            .prepare_cached(&format!(
                "SELECT deleted FROM {table} WHERE account_id = ?1 AND uid = ?2"
            ))?
            .query_row([self.account, uid], |row| row.get(0))
            .optional()?;
        Ok(match deleted {
            None => Parent::Unknown,
            Some(false) => Parent::Live,
            Some(true) => Parent::Deleted,
        })
    }

    /// Deletes an item and what it contains now, keeping markers without content.
    pub(crate) fn delete(&mut self, kind: &str, uid: &str) -> Result<(), SyncError> {
        const BOARD: &str = "UPDATE boards SET deleted = 1, rev = ?3, name = '', color = NULL
             WHERE account_id = ?1 AND deleted = 0";
        const COLLECTION: &str = "UPDATE collections SET deleted = 1, rev = ?3, names = '', color = NULL
             WHERE account_id = ?1 AND deleted = 0";
        const TASK: &str = "UPDATE tasks SET deleted = 1, rev = ?3, names = NULL,
               descriptions = NULL, due_date = NULL
             WHERE account_id = ?1 AND deleted = 0";
        let queries = match kind {
            "board" => vec![
                format!(
                    "{TASK} AND collection_uid IN (SELECT uid FROM collections
                       WHERE account_id = ?1 AND board_uid = ?2)"
                ),
                format!("{COLLECTION} AND board_uid = ?2"),
                format!("{BOARD} AND uid = ?2"),
            ],
            "collection" => vec![
                format!("{TASK} AND collection_uid = ?2"),
                format!("{COLLECTION} AND uid = ?2"),
            ],
            _ => vec![format!("{TASK} AND uid = ?2")],
        };
        for query in queries {
            let count =
                self.tx.prepare_cached(&query)?.execute(params![self.account, uid, self.rev])?;
            self.changed |= count > 0;
        }
        Ok(())
    }
}

/// What changed after the cursor, plus the current state of everything the device has just sent: it
/// may have lost against the server. A new device does not need to hear about old deletions.
const SELECTED: &str = "account_id = ?1 AND (
    (rev > ?2 AND (deleted = 0 OR ?2 > 0)) OR uid IN (SELECT value FROM json_each(?3)))";

fn changes_since(
    tx: &Transaction,
    account: &str,
    request: &SyncRequest,
    only: Option<&str>,
    epoch: String,
    cursor: i64,
) -> Result<SyncResponse, SyncError> {
    let since = request.cursor;
    let boards = select(tx, "boards", account, since, only, request.boards.iter().map(|b| &b.uid), |row| {
        Ok(Board {
            uid: row.get("uid")?,
            name: row.get("name")?,
            color: row.get("color")?,
            created_at: row.get("created_at")?,
            content_at: row.get("content_at")?,
        })
    })?;
    let sent = request.collections.iter().map(|c| &c.uid);
    let collections = select(tx, "collections", account, since, only, sent, |row| {
        Ok(Collection {
            uid: row.get("uid")?,
            board_uid: row.get("board_uid")?,
            names: row.get("names")?,
            color: row.get("color")?,
            created_at: row.get("created_at")?,
            content_at: row.get("content_at")?,
        })
    })?;
    let tasks = select(tx, "tasks", account, since, only, request.tasks.iter().map(|t| &t.uid), |row| {
        Ok(Task {
            uid: row.get("uid")?,
            collection_uid: row.get("collection_uid")?,
            task_order: row.get("task_order")?,
            names: row.get("names")?,
            descriptions: row.get("descriptions")?,
            due_date: row.get("due_date")?,
            status: row.get("status")?,
            created_at: row.get("created_at")?,
            content_at: row.get("content_at")?,
            status_at: row.get("status_at")?,
            position_at: row.get("position_at")?,
        })
    })?;
    let mut deletions = vec![];
    for (kind, uids) in [("task", tasks.1), ("collection", collections.1), ("board", boards.1)] {
        deletions.extend(uids.into_iter().map(|uid| Deletion { kind: kind.into(), uid }));
    }
    Ok(SyncResponse {
        protocol: PROTOCOL,
        epoch,
        cursor,
        reset: false,
        boards: boards.0,
        collections: collections.0,
        tasks: tasks.0,
        deletions,
    })
}

/// Returns the live rows, and the uids of the deleted ones.
fn select<'a, T>(
    tx: &Transaction,
    table: &str,
    account: &str,
    since: i64,
    only: Option<&str>,
    sent: impl Iterator<Item = &'a String>,
    read: impl Fn(&Row) -> rusqlite::Result<T>,
) -> Result<(Vec<T>, Vec<String>), SyncError> {
    let in_board = match table {
        "boards" => "uid = ?4",
        "collections" => "board_uid = ?4",
        _ => {
            "collection_uid IN (SELECT uid FROM collections WHERE account_id = ?1 AND board_uid = ?4)"
        }
    };
    let sent = serde_json::Value::from(sent.cloned().collect::<Vec<_>>()).to_string();
    let mut statement = tx.prepare(&format!("SELECT * FROM {table} WHERE {SELECTED} AND (?4 IS NULL OR {in_board})"))?;
    let mut rows = statement.query(params![account, since, sent, only])?;
    let (mut live, mut deleted) = (vec![], vec![]);
    while let Some(row) = rows.next()? {
        if row.get("deleted")? {
            deleted.push(row.get("uid")?);
        } else {
            live.push(read(row)?);
        }
    }
    Ok((live, deleted))
}
