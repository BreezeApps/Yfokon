//! Browser sessions and linked devices.

use std::sync::Arc;

use axum::{
    extract::FromRequestParts,
    http::{HeaderMap, header, request::Parts},
};
use rusqlite::{Connection, OptionalExtension, params};

use crate::{AppState, config::Config, error::ApiError, hash_token, now_ms, random_token};

const SESSION_LIFE: i64 = 30 * 24 * 3600 * 1000;

/// Who sends the request. Asking for it in a handler makes the login mandatory.
pub struct Credential {
    pub id: String,
    pub account_id: String,
    pub email: String,
    /// From a browser, and not from a linked device.
    pub is_session: bool,
}

impl FromRequestParts<Arc<AppState>> for Credential {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, ApiError> {
        let bearer = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok()?.strip_prefix("Bearer "));
        let (kind, token) = match bearer {
            Some(token) => ("device", token.to_string()),
            None => {
                let name = cookie_name(&state.config, "session");
                let token = read_cookie(&parts.headers, &name).ok_or(ApiError::UNAUTHORIZED)?;
                ("session", token)
            }
        };
        let credential = find(&state.db(), kind, &token)?.ok_or(ApiError::UNAUTHORIZED)?;
        if !state.is_allowed(&credential.email)? {
            return Err(ApiError::FORBIDDEN);
        }
        // Browsers send the cookie by themselves: another site must not be able to use it
        if kind == "session" && !parts.method.is_safe() {
            let origin = parts.headers.get(header::ORIGIN).and_then(|value| value.to_str().ok());
            if origin != Some(&state.config.public_url) {
                return Err(ApiError::FORBIDDEN);
            }
        }
        Ok(credential)
    }
}

fn find(db: &Connection, kind: &str, token: &str) -> rusqlite::Result<Option<Credential>> {
    let now = now_ms();
    let found = db
        .query_row(
            "SELECT credentials.id, account_id, email FROM credentials
             JOIN accounts ON accounts.id = account_id
             WHERE token_hash = ?1 AND kind = ?2 AND (expires_at IS NULL OR expires_at > ?3)",
            params![hash_token(token), kind, now],
            |row| {
                Ok(Credential {
                    id: row.get(0)?,
                    account_id: row.get(1)?,
                    email: row.get(2)?,
                    is_session: kind == "session",
                })
            },
        )
        .optional()?;
    if let Some(credential) = &found {
        // Once a minute is precise enough
        db.execute(
            "UPDATE credentials SET last_used_at = ?1 WHERE id = ?2 AND last_used_at < ?1 - 60000",
            params![now, credential.id],
        )?;
    }
    Ok(found)
}

/// Returns the token, which is not kept anywhere else.
pub fn create(
    db: &Connection,
    account_id: &str,
    kind: &str,
    name: &str,
) -> rusqlite::Result<String> {
    let (now, token) = (now_ms(), random_token());
    let expires_at = (kind == "session").then_some(now + SESSION_LIFE);
    db.execute("DELETE FROM credentials WHERE expires_at <= ?1", [now])?;
    db.execute(
        "INSERT INTO credentials
           (id, account_id, kind, token_hash, name, created_at, last_used_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)",
        params![random_token(), account_id, kind, hash_token(&token), name, now, expires_at],
    )?;
    Ok(token)
}

pub fn session_cookie(config: &Config, token: &str) -> String {
    write_cookie(config, "session", token, SESSION_LIFE / 1000)
}

/// Over HTTPS, the prefix makes browsers refuse a cookie set by a neighbouring subdomain.
pub fn cookie_name(config: &Config, name: &str) -> String {
    let prefix = if config.is_https() { "__Host-" } else { "" };
    format!("{prefix}yfokon_{name}")
}

/// An age of 0 deletes the cookie.
pub fn write_cookie(config: &Config, name: &str, value: &str, max_age: i64) -> String {
    let secure = if config.is_https() { "; Secure" } else { "" };
    let name = cookie_name(config, name);
    format!("{name}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}")
}

pub fn read_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.to_string())
}
