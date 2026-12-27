//! Links an app: the user logs in with a browser, which then gives the hand back to the app with a
//! proof ("grant"). Only the app on the same machine can receive it: someone who sends their own
//! link to a user gets nothing. Apps before 1.0.9 show a code to compare instead.

use std::sync::Arc;

use axum::{
    Form, Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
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
    /// "app" for the address that opens the mobile app, or the port where the computer listens.
    /// Missing in old apps.
    return_to: Option<String>,
}

/// Where the browser goes at the end. Never a free address: it receives the grant.
fn return_url(return_to: &str, id: &str, grant: &str) -> Option<String> {
    let query = format!("id={id}&grant={grant}");
    if return_to == "app" {
        return Some(format!("yfokon://login?{query}"));
    }
    let port: u16 = return_to.parse().ok().filter(|port| *port >= 1024)?;
    Some(format!("http://127.0.0.1:{port}/?{query}"))
}

pub async fn create(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    Json(new): Json<NewLink>,
) -> Result<Response, ApiError> {
    if !state.limiter.allow(ip, "link", 20) {
        return Err(ApiError::TOO_MANY);
    }
    if new.return_to.as_ref().is_some_and(|to| return_url(to, "", "").is_none()) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid"));
    }
    let name: String = new.device_name.trim().chars().take(60).collect();
    let (id, secret, now) = (random_token(), random_token(), now_ms());
    let code = format!("{:06}", rand::random_range(0..1_000_000));
    let db = state.db();
    db.execute("DELETE FROM links WHERE expires_at <= ?1", [now])?;
    db.execute(
        "INSERT INTO links (id, secret_hash, code, device_name, expires_at, return_to)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, hash_token(&secret), code, name, now + LINK_LIFE, new.return_to],
    )?;
    let url = format!("{}/link?id={id}", state.config.public_url);
    let mut answer = json!({ "id": id, "secret": secret, "url": url });
    if new.return_to.is_none() {
        answer["code"] = json!(code);
    }
    Ok(Json(answer).into_response())
}

#[derive(Deserialize)]
pub struct LinkSecret {
    id: String,
    secret: String,
    /// Missing in old apps.
    grant: Option<String>,
}

/// Old apps call it every few seconds. The token is only given once.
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
    let (name, account, needs_grant): (String, Option<String>, bool) = tx
        .query_row(
            "SELECT device_name, account_id,
               return_to IS NOT NULL AND (grant_hash IS NULL OR grant_hash IS NOT ?4) FROM links
             WHERE id = ?1 AND secret_hash = ?2 AND expires_at > ?3",
            params![
                link.id,
                hash_token(&link.secret),
                now_ms(),
                link.grant.as_deref().map(hash_token)
            ],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or(ApiError::NOT_FOUND)?;
    let Some(account) = account else {
        return Ok((StatusCode::ACCEPTED, Json(json!({ "status": "pending" }))).into_response());
    };
    if needs_grant {
        return Err(ApiError::NOT_FOUND);
    }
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
    let grant = random_token();
    let returned: Option<Option<String>> = state
        .db()
        .query_row(
            "UPDATE links SET account_id = ?1, grant_hash = ?2
             WHERE id = ?3 AND return_to IS NOT NULL AND expires_at > ?4 RETURNING return_to",
            params![credential.account_id, hash_token(&grant), link.id, now_ms()],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(return_to) = returned.flatten() {
        let url = return_url(&return_to, &link.id, &grant).ok_or(ApiError::NOT_FOUND)?;
        return Ok(back_to_app(&headers, &url, &credential.email, return_to != "app"));
    }
    let found: Option<(String, String)> = state
        .db()
        .query_row(
            "SELECT device_name, code FROM links
             WHERE id = ?1 AND account_id IS NULL AND return_to IS NULL AND expires_at > ?2",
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

/// Computers go back to the app at once. Mobile browsers only open an app when the user taps.
fn back_to_app(headers: &HeaderMap, url: &str, email: &str, at_once: bool) -> Response {
    let connected = Text { fr: "Vous êtes connecté :", en: "You are logged in as:" };
    let open = Text { fr: "Ouvrir Yfokon", en: "Open Yfokon" };
    let mut response = pages::page(
        StatusCode::OK,
        &format!(
            r#"<p>{connected}<br><strong>{email}</strong></p>
<p><a class="button" href="{url}">{open}</a></p>"#,
            connected = escape_text(&connected, headers),
            open = escape_text(&open, headers),
            email = pages::escape(email),
            url = pages::escape(url),
        ),
    );
    if at_once && let Ok(refresh) = format!("0;url={url}").parse() {
        // A page rather than a redirect: the SSO may forbid its form to end on another address
        response.headers_mut().insert(header::REFRESH, refresh);
    }
    response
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
        "UPDATE links SET account_id = ?1 WHERE id = ?2 AND account_id IS NULL AND return_to IS NULL
           AND expires_at > ?3",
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
