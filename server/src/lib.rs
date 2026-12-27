pub mod admin;
pub mod api;
pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod limiter;
pub mod link;
pub mod maintenance;
pub mod pages;
pub mod session;
pub mod sharing;
pub mod sync;
pub mod web;

use std::{
    net::SocketAddr,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    Router,
    extract::{DefaultBodyLimit, Request},
    http::{HeaderValue, header},
    middleware::{self, Next},
    response::Response,
    routing::{delete, get, post, put},
};
use rusqlite::Connection;
use sha2::{Digest, Sha256};

use crate::{config::Config, limiter::Limiter};

const SYNC_LIMIT: usize = 10 * 1024 * 1024;
/// Enough for a visitor, who only sends the changes of one board.
const GUEST_LIMIT: usize = 1024 * 1024;
const BODY_LIMIT: usize = 16 * 1024;

pub struct AppState {
    pub config: Config,
    pub limiter: Limiter,
    pub http: openidconnect::reqwest::Client,
    db: Mutex<Connection>,
}

impl AppState {
    pub fn open(config: Config) -> Result<Self, String> {
        let db = db::open(&db::path_in(&config.data_dir))
            .map_err(|error| format!("Cannot open the database in DATA_DIR: {error}"))?;
        let http = openidconnect::reqwest::ClientBuilder::new()
            // Following redirects would let the SSO address reach internal services
            .redirect(openidconnect::reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|error| error.to_string())?;
        Ok(Self { config, limiter: Limiter::default(), http, db: Mutex::new(db) })
    }

    /// Never keep it across an await.
    pub fn db(&self) -> MutexGuard<'_, Connection> {
        // A panic rolls its transaction back: the connection stays usable
        self.db.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Administrators, and the people they allowed.
    pub fn is_allowed(&self, email: &str) -> rusqlite::Result<bool> {
        if self.config.is_admin(email) {
            return Ok(true);
        }
        self.db().query_row(
            "SELECT EXISTS (SELECT 1 FROM allowed_emails WHERE email = ?1)",
            [email.trim().to_lowercase()],
            |row| row.get(0),
        )
    }
}

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(async || "ok"))
        .route("/auth/login", get(auth::login))
        .route("/auth/callback", get(auth::callback))
        .route("/auth/logout", post(auth::logout))
        .route("/link", get(link::page).post(link::confirm))
        .route("/api/link", post(link::create))
        .route("/api/link/token", post(link::token))
        .route("/api/me", get(api::me))
        .route("/api/devices", get(api::devices))
        .route("/api/devices/{id}", delete(api::revoke))
        .route("/api/shares", get(sharing::list))
        .route("/api/boards/{uid}/members", put(sharing::set_member))
        .route("/api/boards/{uid}/link", put(sharing::set_link).delete(sharing::remove_link))
        .route("/api/shared", post(sharing::open))
        .route("/api/shared/join", post(sharing::join))
        .route("/admin", get(admin::home))
        .route("/admin/allow", post(admin::allow))
        .route("/admin/disallow", post(admin::disallow))
        .route("/admin/compact", post(admin::compact))
        .route("/admin/backup", post(admin::backup))
        .route("/admin/accounts/{id}", get(admin::account))
        .route("/admin/accounts/{id}/revoke", post(admin::revoke))
        .route("/admin/accounts/{id}/delete", post(admin::delete))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .route("/api/sync", post(api::sync).layer(DefaultBodyLimit::max(SYNC_LIMIT)))
        .route("/api/shared/sync", post(sharing::sync).layer(DefaultBodyLimit::max(GUEST_LIMIT)))
        .fallback(web::file)
        .layer(middleware::from_fn(security_headers))
        .with_state(state)
}

async fn security_headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    for (name, value) in [
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; \
             style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; \
             connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; \
             base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        ),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        // Not "no-referrer": browsers would send "Origin: null" with our own forms
        (header::REFERRER_POLICY, "same-origin"),
    ] {
        response.headers_mut().insert(name, HeaderValue::from_static(value));
    }
    response.headers_mut().entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    response
}

pub async fn serve(listener: tokio::net::TcpListener, state: Arc<AppState>) -> std::io::Result<()> {
    let service = router(state).into_make_service_with_connect_info::<SocketAddr>();
    axum::serve(listener, service).with_graceful_shutdown(shutdown()).await
}

/// Docker stops a container with SIGTERM.
async fn shutdown() {
    use tokio::signal::unix::{SignalKind, signal};
    match signal(SignalKind::terminate()) {
        Ok(mut terminate) => {
            tokio::select! {
                _ = terminate.recv() => {}
                _ = tokio::signal::ctrl_c() => {}
            }
        }
        Err(_) => std::future::pending().await,
    }
}

/// 256 random bits, as text.
pub fn random_token() -> String {
    hex::encode(rand::random::<[u8; 32]>())
}

pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

/// Milliseconds since 1970, like JavaScript's Date.now().
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}
