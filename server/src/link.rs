//! Links an app: it shows a code, the user logs in with a browser and confirms the same code there,
//! while the app asks for its token.

use std::sync::Arc;

use axum::{
    Form, Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::json;

use crate::{
    AppState,
    error::ApiError,
    hash_token,
    limiter::ClientIp,
    now_ms,
    pages::{self, Text},
    random_token,
    session::{self, Credential},
};

const LINK_LIFE: i64 = 10 * 60 * 1000;

const EXPIRED: Text = Text {
    fr: "Cette demande a expiré. Recommencez depuis l'application.",
    en: "This request has expired. Start again from the app.",
};

#[derive(Deserialize)]
pub struct NewLink {
    device_name: String,
}

pub async fn create(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    Json(new): Json<NewLink>,
) -> Result<Response, ApiError> {
    if !state.limiter.allow(ip, "link", 20) {
        return Err(ApiError::TOO_MANY);
    }
    let name: String = new.device_name.trim().chars().take(60).collect();
    let (id, secret, now) = (random_token(), random_token(), now_ms());
    let code = format!("{:06}", rand::random_range(0..1_000_000));
    let db = state.db();
    db.execute("DELETE FROM links WHERE expires_at <= ?1", [now])?;
    db.execute(
        "INSERT INTO links (id, secret_hash, code, device_name, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, hash_token(&secret), code, name, now + LINK_LIFE],
    )?;
    let url = format!("{}/link?id={id}", state.config.public_url);
    Ok(Json(json!({ "id": id, "secret": secret, "code": code, "url": url })).into_response())
}

#[derive(Deserialize)]
pub struct LinkSecret {
    id: String,
    secret: String,
}

/// The app calls it every few seconds. The token is only given once.
pub async fn token(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    Json(link): Json<LinkSecret>,
) -> Result<Response, ApiError> {
    if !state.limiter.allow(ip, "token", 90) {
        return Err(ApiError::TOO_MANY);
    }
    let mut db = state.db();
    let tx = db.transaction()?;
    let (name, account): (String, Option<String>) = tx
        .query_row(
            "SELECT device_name, account_id FROM links
             WHERE id = ?1 AND secret_hash = ?2 AND expires_at > ?3",
            params![link.id, hash_token(&link.secret), now_ms()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or(ApiError::NOT_FOUND)?;
    let Some(account) = account else {
        return Ok((StatusCode::ACCEPTED, Json(json!({ "status": "pending" }))).into_response());
    };
    let token = session::create(&tx, &account, "device", &name)?;
    tx.execute("DELETE FROM links WHERE id = ?1", [&link.id])?;
    let email: String =
        tx.query_row("SELECT email FROM accounts WHERE id = ?1", [&account], |row| row.get(0))?;
    tx.commit()?;
    Ok(Json(json!({ "token": token, "email": email, "account_id": account })).into_response())
}

#[derive(Deserialize)]
pub struct LinkId {
    id: String,
}

pub async fn page(
    State(state): State<Arc<AppState>>,
    credential: Result<Credential, ApiError>,
    headers: HeaderMap,
    Query(link): Query<LinkId>,
) -> Result<Response, ApiError> {
    if !link.id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Ok(pages::message(StatusCode::NOT_FOUND, &headers, EXPIRED));
    }
    let credential = match credential {
        Ok(credential) => credential,
        Err(error) if error.0 == StatusCode::UNAUTHORIZED => {
            return Ok(Redirect::to(&format!("/auth/login?link={}", link.id)).into_response());
        }
        Err(error) => return Err(error),
    };
    let found: Option<(String, String)> = state
        .db()
        .query_row(
            "SELECT device_name, code FROM links
             WHERE id = ?1 AND account_id IS NULL AND expires_at > ?2",
            params![link.id, now_ms()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((name, code)) = found else {
        return Ok(pages::message(StatusCode::NOT_FOUND, &headers, EXPIRED));
    };
    let question = Text {
        fr: "Relier cet appareil à votre compte ?",
        en: "Link this device to your account?",
    };
    let check = Text {
        fr: "Vérifiez que l'application affiche ce code. Sinon, fermez cette page.",
        en: "Check that the app shows this code. If not, close this page.",
    };
    let confirm = Text { fr: "Relier l'appareil", en: "Link the device" };
    Ok(pages::page(
        StatusCode::OK,
        &format!(
            r#"<p>{question}</p>
<p><strong>{name}</strong><br>{email}</p>
<p>{check}</p>
<p class="code">{code}</p>
<form method="post" action="/link">
<input type="hidden" name="id" value="{id}">
<button>{confirm}</button>
</form>"#,
            question = escape_text(&question, &headers),
            check = escape_text(&check, &headers),
            confirm = escape_text(&confirm, &headers),
            name = pages::escape(&name),
            email = pages::escape(&credential.email),
            id = link.id,
        ),
    ))
}

fn escape_text(text: &Text, headers: &HeaderMap) -> String {
    pages::escape(text.pick(headers))
}

pub async fn confirm(
    State(state): State<Arc<AppState>>,
    credential: Credential,
    headers: HeaderMap,
    Form(link): Form<LinkId>,
) -> Result<Response, ApiError> {
    let confirmed = state.db().execute(
        "UPDATE links SET account_id = ?1 WHERE id = ?2 AND account_id IS NULL AND expires_at > ?3",
        params![credential.account_id, link.id, now_ms()],
    )?;
    if confirmed == 0 {
        return Ok(pages::message(StatusCode::NOT_FOUND, &headers, EXPIRED));
    }
    let done = Text {
        fr: "Appareil relié. Vous pouvez fermer cette page et revenir à l'application.",
        en: "Device linked. You can close this page and go back to the app.",
    };
    Ok(pages::message(StatusCode::OK, &headers, done))
}
