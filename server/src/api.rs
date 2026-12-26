use std::sync::Arc;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use rusqlite::params;
use serde_json::{Value, json};

use crate::{
    AppState,
    error::ApiError,
    now_ms,
    session::Credential,
    sync::{SyncRequest, SyncResponse, merge},
};

pub async fn me(
    State(state): State<Arc<AppState>>,
    credential: Credential,
) -> Result<Json<Value>, ApiError> {
    let (rev, empty): (i64, bool) = state.db().query_row(
        "SELECT rev, NOT EXISTS (SELECT 1 FROM boards WHERE account_id = ?1 AND deleted = 0)
         FROM accounts WHERE id = ?1",
        [&credential.account_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(Json(json!({
        "account_id": credential.account_id,
        "email": credential.email,
        "rev": rev,
        "empty": empty,
    })))
}

pub async fn sync(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    Json(request): Json<SyncRequest>,
) -> Result<Json<SyncResponse>, ApiError> {
    Ok(Json(merge(&mut state.db(), &credential.account_id, request, now_ms())?))
}

pub async fn devices(
    State(state): State<Arc<AppState>>,
    credential: Credential,
) -> Result<Json<Value>, ApiError> {
    let db = state.db();
    let mut statement = db.prepare(
        "SELECT id, name, created_at, last_used_at FROM credentials
         WHERE account_id = ?1 AND kind = 'device' ORDER BY created_at, id",
    )?;
    let devices = statement
        .query_map([&credential.account_id], |row| {
            let id: String = row.get(0)?;
            Ok(json!({
                "current": id == credential.id,
                "id": id,
                "name": row.get::<_, String>(1)?,
                "created_at": row.get::<_, i64>(2)?,
                "last_used_at": row.get::<_, i64>(3)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(devices.into()))
}

pub async fn revoke(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let deleted = state.db().execute(
        "DELETE FROM credentials WHERE id = ?1 AND account_id = ?2 AND kind = 'device'",
        params![id, credential.account_id],
    )?;
    if deleted == 0 { Err(ApiError::NOT_FOUND) } else { Ok(StatusCode::NO_CONTENT) }
}
