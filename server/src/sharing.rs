//! Shared boards. The copy of the owner is the reference: the changes of the others are applied to
//! it, then every member gets the result in their own account. Devices sync as if nothing happened.

use std::sync::Arc;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use rusqlite::{Connection, OptionalExtension, Transaction, named_params, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    AppState,
    error::ApiError,
    limiter::ClientIp,
    now_ms, random_token,
    session::Credential,
    sync::{Merger, SyncError, SyncRequest, SyncResponse, merge_board},
};

const MAX_MEMBERS: i64 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Read,
    Edit,
}

impl Role {
    fn name(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Edit => "edit",
        }
    }

    fn from_name(name: &str) -> Self {
        if name == "edit" { Self::Edit } else { Self::Read }
    }
}

/// Who may open a link: anyone, or only the people with an account on this server.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Public,
    Account,
}

/* ==================== COPIES ==================== */

/// Applies to the owner's board what the request changes in it, and ignores everything else.
pub(crate) fn apply(
    tx: &Transaction,
    owner: &str,
    board: &str,
    request: &SyncRequest,
    now: i64,
) -> Result<(), SyncError> {
    if !is_live(tx, owner, board)? {
        return Ok(());
    }
    let mut merger = Merger::new(tx, owner, now)?;
    for changed in request.boards.iter().filter(|changed| changed.uid == board) {
        merger.board(changed)?;
    }
    for list in request.collections.iter().filter(|list| list.board_uid == board) {
        // Never touch the other boards of the owner, whatever the uids sent
        if board_of(tx, "collection", owner, &list.uid)?.is_none_or(|found| found == board) {
            merger.collection(list)?;
        }
    }
    for task in &request.tasks {
        let list = board_of(tx, "collection", owner, &task.collection_uid)?;
        if list.is_some_and(|found| found == board)
            && board_of(tx, "task", owner, &task.uid)?.is_none_or(|found| found == board)
        {
            merger.task(task)?;
        }
    }
    for deletion in request.deletions.iter().filter(|deletion| deletion.kind != "board") {
        if board_of(tx, &deletion.kind, owner, &deletion.uid)?.is_some_and(|found| found == board) {
            merger.delete(&deletion.kind, &deletion.uid)?;
        }
    }
    merger.save()?;
    Ok(())
}

fn is_live(db: &Connection, account: &str, board: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS (SELECT 1 FROM boards WHERE account_id = ?1 AND uid = ?2 AND deleted = 0)",
        [account, board],
        |row| row.get(0),
    )
}

/// The board of a list or a task, even deleted. `None` when the item is unknown.
fn board_of(
    tx: &Transaction,
    kind: &str,
    account: &str,
    uid: &str,
) -> rusqlite::Result<Option<String>> {
    let query = if kind == "collection" {
        "SELECT board_uid FROM collections WHERE account_id = ?1 AND uid = ?2"
    } else {
        "SELECT board_uid FROM tasks JOIN collections
           ON collections.account_id = tasks.account_id AND collections.uid = collection_uid
         WHERE tasks.account_id = ?1 AND tasks.uid = ?2"
    };
    tx.prepare_cached(query)?.query_row([account, uid], |row| row.get(0)).optional()
}

/// After the changes of an account: updates the shared boards it takes part in.
pub(crate) fn spread(
    tx: &Transaction,
    account: &str,
    request: &SyncRequest,
    now: i64,
) -> Result<(), SyncError> {
    if request.boards.is_empty()
        && request.collections.is_empty()
        && request.tasks.is_empty()
        && request.deletions.is_empty()
    {
        return Ok(());
    }
    let joined: Vec<(String, String, String)> = tx
        .prepare_cached("SELECT owner_id, board_uid, role FROM shares WHERE account_id = ?1")?
        .query_map([account], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (owner, board, role) in joined {
        if !is_live(tx, account, &board)? {
            // Deleting a board shared by someone else only means leaving it
            tx.execute(
                "DELETE FROM shares WHERE owner_id = ?1 AND board_uid = ?2 AND account_id = ?3",
                [&owner, &board, account],
            )?;
        } else if Role::from_name(&role) == Role::Edit {
            apply(tx, &owner, &board, request, now)?;
            copy_to_members(tx, &owner, &board)?;
        } else {
            copy(tx, &owner, &board, account)?;
        }
    }
    let owned: Vec<String> = tx
        .prepare_cached(
            "SELECT board_uid FROM shares WHERE owner_id = ?1
             UNION SELECT board_uid FROM share_links WHERE owner_id = ?1",
        )?
        .query_map([account], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for board in owned {
        if is_live(tx, account, &board)? {
            copy_to_members(tx, account, &board)?;
        } else {
            stop(tx, account, &board)?;
        }
    }
    Ok(())
}

fn members(tx: &Transaction, owner: &str, board: &str) -> rusqlite::Result<Vec<String>> {
    tx.prepare_cached(
        "SELECT account_id FROM shares
         WHERE owner_id = ?1 AND board_uid = ?2 AND account_id IS NOT NULL",
    )?
    .query_map([owner, board], |row| row.get(0))?
    .collect()
}

pub(crate) fn copy_to_members(tx: &Transaction, owner: &str, board: &str) -> rusqlite::Result<()> {
    for member in members(tx, owner, board)? {
        copy(tx, owner, board, &member)?;
    }
    Ok(())
}

/// Makes the board of the member identical to the one of the owner. Only the rows that differ get a
/// new revision. An item of the member outside this board is never touched, even with the same uid.
fn copy(tx: &Transaction, owner: &str, board: &str, member: &str) -> rusqlite::Result<()> {
    const QUERIES: [&str; 5] = [
        "INSERT INTO boards (account_id, uid, rev, deleted, name, color, created_at, content_at)
         SELECT :member, uid, :rev, 0, name, color, created_at, content_at FROM boards
         WHERE account_id = :owner AND uid = :board AND deleted = 0
         ON CONFLICT DO UPDATE SET rev = excluded.rev, deleted = 0, name = excluded.name,
           color = excluded.color, created_at = excluded.created_at,
           content_at = excluded.content_at
         WHERE (deleted, name, color, content_at)
           IS NOT (0, excluded.name, excluded.color, excluded.content_at)",
        "INSERT INTO collections
           (account_id, uid, board_uid, rev, deleted, names, color, created_at, content_at)
         SELECT :member, uid, board_uid, :rev, 0, names, color, created_at, content_at
         FROM collections WHERE account_id = :owner AND board_uid = :board AND deleted = 0
         ON CONFLICT DO UPDATE SET rev = excluded.rev, deleted = 0, names = excluded.names,
           color = excluded.color, created_at = excluded.created_at,
           content_at = excluded.content_at
         WHERE board_uid = excluded.board_uid AND (deleted, names, color, content_at)
           IS NOT (0, excluded.names, excluded.color, excluded.content_at)",
        "INSERT INTO tasks (account_id, uid, collection_uid, rev, deleted, task_order, names,
           descriptions, due_date, status, created_at, content_at, status_at, position_at)
         SELECT :member, uid, collection_uid, :rev, 0, task_order, names, descriptions, due_date,
           status, created_at, content_at, status_at, position_at
         FROM tasks WHERE account_id = :owner AND deleted = 0
           AND collection_uid IN (SELECT uid FROM collections
             WHERE account_id = :owner AND board_uid = :board AND deleted = 0)
           AND collection_uid IN (SELECT uid FROM collections
             WHERE account_id = :member AND board_uid = :board)
         ON CONFLICT DO UPDATE SET rev = excluded.rev, deleted = 0,
           collection_uid = excluded.collection_uid, task_order = excluded.task_order,
           names = excluded.names, descriptions = excluded.descriptions,
           due_date = excluded.due_date, status = excluded.status,
           created_at = excluded.created_at, content_at = excluded.content_at,
           status_at = excluded.status_at, position_at = excluded.position_at
         WHERE collection_uid IN (SELECT uid FROM collections
             WHERE account_id = :member AND board_uid = :board)
           AND (deleted, collection_uid, task_order, names, descriptions, due_date, status,
             content_at, status_at, position_at)
           IS NOT (0, excluded.collection_uid, excluded.task_order, excluded.names,
             excluded.descriptions, excluded.due_date, excluded.status, excluded.content_at,
             excluded.status_at, excluded.position_at)",
        "UPDATE tasks SET deleted = 1, rev = :rev, names = NULL, descriptions = NULL,
           due_date = NULL
         WHERE account_id = :member AND deleted = 0
           AND collection_uid IN (SELECT uid FROM collections
             WHERE account_id = :member AND board_uid = :board)
           AND uid NOT IN (SELECT uid FROM tasks WHERE account_id = :owner AND deleted = 0
             AND collection_uid IN (SELECT uid FROM collections
               WHERE account_id = :owner AND board_uid = :board AND deleted = 0))",
        "UPDATE collections SET deleted = 1, rev = :rev, names = '', color = NULL
         WHERE account_id = :member AND board_uid = :board AND deleted = 0
           AND uid NOT IN (SELECT uid FROM collections
             WHERE account_id = :owner AND board_uid = :board AND deleted = 0)",
    ];
    let rev: i64 =
        tx.query_row("SELECT rev + 1 FROM accounts WHERE id = ?1", [member], |row| row.get(0))?;
    let mut changed = 0;
    for query in QUERIES {
        let mut statement = tx.prepare_cached(query)?;
        // SQLite refuses the names that a query does not use
        for (name, value) in named_params! {
            ":owner": owner, ":member": member, ":board": board, ":rev": rev,
        } {
            if let Some(index) = statement.parameter_index(name)? {
                statement.raw_bind_parameter(index, value)?;
            }
        }
        changed += statement.raw_execute()?;
    }
    if changed > 0 {
        tx.execute("UPDATE accounts SET rev = ?1 WHERE id = ?2", params![rev, member])?;
    }
    Ok(())
}

/// Deletes the copy of a member.
fn remove_copy(tx: &Transaction, member: &str, board: &str) -> Result<(), SyncError> {
    let mut merger = Merger::new(tx, member, now_ms())?;
    merger.delete("board", board)?;
    merger.save()?;
    Ok(())
}

/// Ends the sharing of a board: the members lose their copy.
fn stop(tx: &Transaction, owner: &str, board: &str) -> Result<(), SyncError> {
    for member in members(tx, owner, board)? {
        remove_copy(tx, &member, board)?;
    }
    for table in ["shares", "share_links"] {
        tx.execute(
            &format!("DELETE FROM {table} WHERE owner_id = ?1 AND board_uid = ?2"),
            [owner, board],
        )?;
    }
    Ok(())
}

/// Before an account is deleted: its boards go away from the other accounts too.
pub fn forget_owner(tx: &Transaction, owner: &str) -> Result<(), SyncError> {
    let boards: Vec<String> = tx
        .prepare("SELECT DISTINCT board_uid FROM shares WHERE owner_id = ?1")?
        .query_map([owner], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for board in boards {
        stop(tx, owner, &board)?;
    }
    Ok(())
}

/// The sharing in force before a restore: what was stopped since the backup must not come back.
pub struct Kept {
    links: String,
    shares: String,
}

impl Kept {
    pub fn read(db: &Connection) -> rusqlite::Result<Self> {
        let list = |query| db.query_row(query, [], |row| row.get(0));
        Ok(Self {
            links: list("SELECT json_group_array(token) FROM share_links")?,
            shares: list(
                "SELECT json_group_array(json_array(owner_id, board_uid, email)) FROM shares",
            )?,
        })
    }

    pub fn apply(&self, tx: &Transaction) -> Result<(), SyncError> {
        tx.execute(
            "DELETE FROM share_links WHERE token NOT IN (SELECT value FROM json_each(?1))",
            [&self.links],
        )?;
        let stopped: Vec<(String, Option<String>)> = tx
            .prepare(
                "DELETE FROM shares WHERE json_array(owner_id, board_uid, email)
                   NOT IN (SELECT value FROM json_each(?1))
                 RETURNING board_uid, account_id",
            )?
            .query_map([&self.shares], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?;
        for (board, account) in stopped {
            if let Some(account) = account {
                remove_copy(tx, &account, &board)?;
            }
        }
        Ok(())
    }
}

/// At login: gives the boards shared with this address before the account existed.
pub fn claim(db: &mut Connection, account: &str, email: &str) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    let waiting: Vec<(String, String, String)> = tx
        .prepare(
            "SELECT owner_id, board_uid, email FROM shares
             WHERE account_id IS NULL AND email = ?1 AND owner_id <> ?2",
        )?
        .query_map([normalize(email).as_str(), account], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?
        .collect::<Result<_, _>>()?;
    for (owner, board, email) in waiting {
        if !is_live(&tx, account, &board)? {
            attach(&tx, &owner, &board, &email, account)?;
        }
    }
    tx.commit()
}

fn attach(
    tx: &Transaction,
    owner: &str,
    board: &str,
    email: &str,
    account: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE shares SET account_id = ?4 WHERE owner_id = ?1 AND board_uid = ?2 AND email = ?3",
        [owner, board, email, account],
    )?;
    copy(tx, owner, board, account)
}

fn normalize(email: &str) -> String {
    email.trim().to_lowercase()
}

/* ==================== THE OWNER ==================== */

const NOT_SHAREABLE: ApiError = ApiError(StatusCode::NOT_FOUND, "not_found");
/// The person has no access to this server: only a public link can reach them.
const UNKNOWN_PERSON: ApiError = ApiError(StatusCode::UNPROCESSABLE_ENTITY, "unknown_person");
const OWN_BOARD: ApiError = ApiError(StatusCode::CONFLICT, "already_there");
const TOO_MANY_MEMBERS: ApiError = ApiError(StatusCode::CONFLICT, "too_many_members");

/// What the owner sees of the sharing of a board.
fn describe(db: &Connection, state: &AppState, owner: &str, board: &str) -> rusqlite::Result<Value> {
    let members = db
        .prepare_cached(
            "SELECT email, role, account_id IS NULL FROM shares
             WHERE owner_id = ?1 AND board_uid = ?2 ORDER BY created_at, email",
        )?
        .query_map([owner, board], |row| {
            Ok(json!({
                "email": row.get::<_, String>(0)?,
                "role": row.get::<_, String>(1)?,
                "pending": row.get::<_, bool>(2)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let link = db
        .prepare_cached(
            "SELECT token, access, role FROM share_links WHERE owner_id = ?1 AND board_uid = ?2",
        )?
        .query_row([owner, board], |row| {
            // After the #, browsers never send the token: it stays out of the logs of the proxy
            let url = format!("{}/#share={}", state.config.public_url, row.get::<_, String>(0)?);
            Ok(json!({
                "url": url,
                "access": row.get::<_, String>(1)?,
                "role": row.get::<_, String>(2)?,
            }))
        })
        .optional()?;
    Ok(json!({
        "board_uid": board, "role": "owner", "owner": null, "members": members, "link": link,
    }))
}

/// Every shared board of the account: those it shares, and those it received.
pub async fn list(
    State(state): State<Arc<AppState>>,
    credential: Credential,
) -> Result<Json<Value>, ApiError> {
    let db = state.db();
    let account = &credential.account_id;
    let owned = db
        .prepare(
            "SELECT board_uid FROM shares WHERE owner_id = ?1
             UNION SELECT board_uid FROM share_links WHERE owner_id = ?1",
        )?
        .query_map([account], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let mut shares = db
        .prepare(
            "SELECT board_uid, role, accounts.email FROM shares
             JOIN accounts ON accounts.id = owner_id WHERE account_id = ?1",
        )?
        .query_map([account], |row| {
            Ok(json!({
                "board_uid": row.get::<_, String>(0)?,
                "role": row.get::<_, String>(1)?,
                "owner": row.get::<_, String>(2)?,
                "members": [],
                "link": null,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for board in owned {
        shares.push(describe(&db, &state, account, &board)?);
    }
    Ok(Json(shares.into()))
}

/// The board must belong to the account: a member cannot share it further.
fn check_owner(db: &Connection, account: &str, board: &str) -> Result<(), ApiError> {
    let received: bool = db.query_row(
        "SELECT EXISTS (SELECT 1 FROM shares WHERE account_id = ?1 AND board_uid = ?2)",
        [account, board],
        |row| row.get(0),
    )?;
    if received {
        Err(ApiError::FORBIDDEN)
    } else if is_live(db, account, board)? {
        Ok(())
    } else {
        Err(NOT_SHAREABLE)
    }
}

#[derive(Deserialize)]
pub struct Member {
    email: String,
    /// `null` removes the person.
    role: Option<Role>,
}

pub async fn set_member(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    Path(board): Path<String>,
    Json(member): Json<Member>,
) -> Result<Json<Value>, ApiError> {
    let owner = &credential.account_id;
    let email = normalize(&member.email);
    if member.role.is_some() {
        if email == normalize(&credential.email) {
            return Err(OWN_BOARD);
        }
        if !state.is_allowed(&email)? {
            return Err(UNKNOWN_PERSON);
        }
    }
    let mut db = state.db();
    check_owner(&db, owner, &board)?;
    let tx = db.transaction()?;
    match member.role {
        Some(role) => {
            let account: Option<String> = tx
                .query_row(
                    "SELECT id FROM accounts WHERE lower(email) = ?1 AND issuer = ?2 AND id <> ?3",
                    [&email, &state.config.oidc_issuer, owner],
                    |row| row.get(0),
                )
                .optional()?;
            add(&tx, owner, &board, &email, account.as_deref(), role)?;
        }
        None => {
            let removed: Option<Option<String>> = tx
                .query_row(
                    "DELETE FROM shares WHERE owner_id = ?1 AND board_uid = ?2 AND email = ?3
                     RETURNING account_id",
                    [owner, &board, &email],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(Some(account)) = removed {
                remove_copy(&tx, &account, &board)?;
            }
        }
    }
    let answer = describe(&tx, &state, owner, &board)?;
    tx.commit()?;
    Ok(Json(answer))
}

/// Adds a member, or changes their role.
fn add(
    tx: &Transaction,
    owner: &str,
    board: &str,
    email: &str,
    account: Option<&str>,
    role: Role,
) -> Result<(), ApiError> {
    // Someone who joined with a link may have changed their address since
    if let Some(account) = account {
        let updated = tx.execute(
            "UPDATE shares SET role = ?4 WHERE owner_id = ?1 AND board_uid = ?2 AND account_id = ?3",
            params![owner, board, account, role.name()],
        )?;
        if updated > 0 {
            return Ok(());
        }
        // Their own board, from a copied database: replacing it could lose tasks
        if is_live(tx, account, board)? {
            return Err(OWN_BOARD);
        }
    }
    let count: i64 = tx.query_row(
        "SELECT count(*) FROM shares WHERE owner_id = ?1 AND board_uid = ?2",
        [owner, board],
        |row| row.get(0),
    )?;
    if count >= MAX_MEMBERS {
        return Err(TOO_MANY_MEMBERS);
    }
    tx.execute(
        "INSERT INTO shares (owner_id, board_uid, email, role, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO UPDATE SET role = excluded.role",
        params![owner, board, email, role.name(), now_ms()],
    )?;
    if let Some(account) = account {
        attach(tx, owner, board, email, account)?;
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct LinkOptions {
    access: Access,
    role: Role,
}

/// Creates the link of the board, or changes what it allows without changing its address.
pub async fn set_link(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    Path(board): Path<String>,
    Json(options): Json<LinkOptions>,
) -> Result<Json<Value>, ApiError> {
    let db = state.db();
    let owner = &credential.account_id;
    check_owner(&db, owner, &board)?;
    let access = if options.access == Access::Public { "public" } else { "account" };
    db.execute(
        "INSERT INTO share_links (token, owner_id, board_uid, access, role)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (owner_id, board_uid) DO UPDATE SET access = excluded.access,
           role = excluded.role",
        params![random_token(), owner, board, access, options.role.name()],
    )?;
    Ok(Json(describe(&db, &state, owner, &board)?))
}

pub async fn remove_link(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    Path(board): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let db = state.db();
    let owner = &credential.account_id;
    db.execute(
        "DELETE FROM share_links WHERE owner_id = ?1 AND board_uid = ?2",
        [owner, &board],
    )?;
    Ok(Json(describe(&db, &state, owner, &board)?))
}

/* ==================== THOSE WHO RECEIVE A LINK ==================== */

#[derive(Deserialize)]
pub struct LinkToken {
    token: String,
}

struct Link {
    owner: String,
    board: String,
    name: String,
    access: Access,
    role: Role,
}

fn find_link(state: &AppState, token: &str) -> Result<Link, ApiError> {
    let found = state
        .db()
        .query_row(
            "SELECT owner_id, board_uid, name, access, role, email FROM share_links
             JOIN boards ON boards.account_id = owner_id AND boards.uid = board_uid AND deleted = 0
             JOIN accounts ON accounts.id = owner_id
             WHERE token = ?1",
            [token],
            |row| {
                let public = row.get::<_, String>(3)? == "public";
                let link = Link {
                    owner: row.get(0)?,
                    board: row.get(1)?,
                    name: row.get(2)?,
                    access: if public { Access::Public } else { Access::Account },
                    role: Role::from_name(&row.get::<_, String>(4)?),
                };
                Ok((link, row.get::<_, String>(5)?))
            },
        )
        .optional()?;
    let (link, owner_email) = found.ok_or(ApiError::NOT_FOUND)?;
    // The links of someone who lost their access stop working with them
    if state.is_allowed(&owner_email)? { Ok(link) } else { Err(ApiError::NOT_FOUND) }
}

/// What a link gives access to.
pub async fn open(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    credential: Result<Credential, ApiError>,
    Json(LinkToken { token }): Json<LinkToken>,
) -> Result<Json<Value>, ApiError> {
    if !state.limiter.allow(ip, "shared", 60) {
        return Err(ApiError::TOO_MANY);
    }
    let link = find_link(&state, &token)?;
    let account = match credential {
        Ok(credential) => Some(credential.account_id),
        Err(_) if link.access == Access::Public => None,
        Err(error) => return Err(error),
    };
    let joined = match &account {
        Some(account) => is_live(&state.db(), account, &link.board)?,
        None => false,
    };
    Ok(Json(json!({
        "board_uid": link.board,
        "name": link.name,
        "access": link.access,
        "role": link.role,
        "logged_in": account.is_some(),
        "joined": joined,
    })))
}

/// Adds the board to those of the account.
pub async fn join(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    Json(LinkToken { token }): Json<LinkToken>,
) -> Result<Json<Value>, ApiError> {
    let link = find_link(&state, &token)?;
    let account = &credential.account_id;
    let mut db = state.db();
    if !is_live(&db, account, &link.board)? {
        let tx = db.transaction()?;
        add(&tx, &link.owner, &link.board, &normalize(&credential.email), Some(account), link.role)?;
        tx.commit()?;
    }
    Ok(Json(json!({ "board_uid": link.board })))
}

#[derive(Deserialize)]
pub struct GuestRequest {
    token: String,
    #[serde(flatten)]
    request: SyncRequest,
}

/// Syncs the board of a public link, without any account.
pub async fn sync(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    Json(GuestRequest { token, request }): Json<GuestRequest>,
) -> Result<Json<SyncResponse>, ApiError> {
    if !state.limiter.allow(ip, "guest", 240) {
        return Err(ApiError::TOO_MANY);
    }
    let link = find_link(&state, &token)?;
    if link.access != Access::Public {
        return Err(ApiError::UNAUTHORIZED);
    }
    let can_edit = link.role == Role::Edit;
    Ok(Json(merge_board(&mut state.db(), &link.owner, &link.board, can_edit, request, now_ms())?))
}
