//! Login through the SSO (OpenID Connect).

use std::sync::Arc;

use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{AppendHeaders, IntoResponse, Redirect, Response},
};
use openidconnect::{
    AccessTokenHash, AuthorizationCode, ClientId, ClientSecret, CsrfToken, IssuerUrl, Nonce,
    OAuth2TokenResponse, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
    core::{
        CoreAuthenticationFlow, CoreClient, CoreJwsSigningAlgorithm as Alg, CoreProviderMetadata,
        CoreUserInfoClaims,
    },
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;

use crate::{
    AppState,
    error::ApiError,
    hash_token,
    limiter::ClientIp,
    now_ms,
    pages::{self, Text},
    random_token, sharing,
    session::{self, Credential},
};

const LOGIN_LIFE: i64 = 10 * 60 * 1000;

/// Signatures that only the SSO can make: neither "none" nor those using a shared secret.
const SIGNATURES: [Alg; 10] = [
    Alg::RsaSsaPkcs1V15Sha256,
    Alg::RsaSsaPkcs1V15Sha384,
    Alg::RsaSsaPkcs1V15Sha512,
    Alg::RsaSsaPssSha256,
    Alg::RsaSsaPssSha384,
    Alg::RsaSsaPssSha512,
    Alg::EcdsaP256Sha256,
    Alg::EcdsaP384Sha384,
    Alg::EcdsaP521Sha512,
    Alg::EdDsa,
];

/// Why a login failed. Details go to the log.
enum LoginError {
    TooMany,
    /// Expired, already used, or started in another browser.
    Expired,
    Sso(String),
    Unverified,
    MissingVerified,
    NotAllowed,
    Internal,
}

impl From<rusqlite::Error> for LoginError {
    fn from(error: rusqlite::Error) -> Self {
        tracing::error!("Database error: {error}");
        Self::Internal
    }
}

impl LoginError {
    fn page(self, headers: &HeaderMap) -> Response {
        let (status, text) = match self {
            Self::TooMany => (
                StatusCode::TOO_MANY_REQUESTS,
                Text {
                    fr: "Trop de tentatives. Réessayez dans une minute.",
                    en: "Too many attempts. Try again in a minute.",
                },
            ),
            Self::Expired => (
                StatusCode::BAD_REQUEST,
                Text {
                    fr: "Cette connexion a expiré. Recommencez depuis Yfokon.",
                    en: "This login has expired. Start again from Yfokon.",
                },
            ),
            Self::Sso(details) => {
                tracing::error!("SSO error: {details}");
                (
                    StatusCode::BAD_GATEWAY,
                    Text {
                        fr: "Le service de connexion (SSO) n'a pas répondu correctement. Les détails sont dans le journal du serveur.",
                        en: "The login service (SSO) did not answer properly. See the server log for details.",
                    },
                )
            }
            Self::Unverified => (
                StatusCode::FORBIDDEN,
                Text {
                    fr: "Votre adresse e-mail n'est pas vérifiée dans le SSO.",
                    en: "Your email address is not verified in the SSO.",
                },
            ),
            Self::MissingVerified => {
                tracing::error!(
                    "The SSO does not send \"email_verified\". If you trust the emails it gives, \
                     set OIDC_TRUST_EMAIL=true."
                );
                (
                    StatusCode::FORBIDDEN,
                    Text {
                        fr: "Le SSO n'indique pas si votre adresse e-mail est vérifiée. L'administrateur peut l'accepter avec OIDC_TRUST_EMAIL=true.",
                        en: "The SSO does not say whether your email address is verified. The administrator can accept it with OIDC_TRUST_EMAIL=true.",
                    },
                )
            }
            Self::NotAllowed => (
                StatusCode::FORBIDDEN,
                Text {
                    fr: "Ce compte n'a pas accès à ce serveur Yfokon.",
                    en: "This account has no access to this Yfokon server.",
                },
            ),
            Self::Internal => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Text { fr: "Erreur interne du serveur.", en: "Internal server error." },
            ),
        };
        pages::message(status, headers, text)
    }
}

/// Read again at each login: the SSO may have changed its keys.
async fn discover(state: &AppState) -> Result<CoreProviderMetadata, LoginError> {
    let issuer = IssuerUrl::new(state.config.oidc_issuer.clone())
        .map_err(|error| LoginError::Sso(format!("OIDC_ISSUER: {error}")))?;
    CoreProviderMetadata::discover_async(issuer, &state.http)
        .await
        .map_err(|error| LoginError::Sso(format!("discovery: {}", chain(&error))))
}

/// The error with its causes: the first level alone rarely says anything useful.
fn chain(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        text = format!("{text}: {cause}");
        source = cause.source();
    }
    text
}

macro_rules! client {
    ($state:expr, $metadata:expr) => {
        CoreClient::from_provider_metadata(
            $metadata,
            ClientId::new($state.config.oidc_client_id.clone()),
            Some(ClientSecret::new($state.config.oidc_client_secret.clone())),
        )
        .set_redirect_uri(
            RedirectUrl::new(format!("{}/auth/callback", $state.config.public_url))
                .map_err(|error| LoginError::Sso(error.to_string()))?,
        )
    };
}

#[derive(Deserialize)]
pub struct LoginParams {
    /// Device link to confirm after the login.
    link: Option<String>,
    /// Present to come back to the administration page.
    admin: Option<String>,
}

pub async fn login(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    Query(params): Query<LoginParams>,
) -> Response {
    let start = async {
        if !state.limiter.allow(ip, "login", 20) {
            return Err(LoginError::TooMany);
        }
        // Never a free address: it could send the user to another site
        let return_to = match params.link {
            Some(id) if id.chars().all(|c| c.is_ascii_hexdigit()) => format!("/link?id={id}"),
            _ if params.admin.is_some() => "/admin".to_string(),
            _ => "/".to_string(),
        };
        let client = client!(state, discover(&state).await?);
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, csrf, nonce) = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                || CsrfToken::new(random_token()),
                Nonce::new_random,
            )
            .add_scope(Scope::new("email".into()))
            .set_pkce_challenge(challenge)
            .url();
        let now = now_ms();
        let db = state.db();
        db.execute("DELETE FROM logins WHERE expires_at <= ?1", [now])?;
        db.execute(
            "INSERT INTO logins (state_hash, nonce, pkce_verifier, return_to, expires_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                hash_token(csrf.secret()),
                nonce.secret(),
                verifier.secret(),
                return_to,
                now + LOGIN_LIFE
            ],
        )?;
        let cookie =
            session::write_cookie(&state.config, "login", csrf.secret(), LOGIN_LIFE / 1000);
        Ok(([(header::SET_COOKIE, cookie)], Redirect::to(url.as_str())).into_response())
    };
    start.await.unwrap_or_else(|error: LoginError| error.page(&headers))
}

#[derive(Deserialize)]
pub struct CallbackParams {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub async fn callback(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    Query(params): Query<CallbackParams>,
) -> Response {
    let finish = async {
        if !state.limiter.allow(ip, "callback", 20) {
            return Err(LoginError::TooMany);
        }
        let csrf = params.state.ok_or(LoginError::Expired)?;
        // Without this, someone could log you into their account by sending you a link
        let cookie = session::read_cookie(&headers, &session::cookie_name(&state.config, "login"));
        if cookie.as_ref() != Some(&csrf) {
            return Err(LoginError::Expired);
        }
        let (nonce, verifier, return_to): (String, String, String) = state
            .db()
            .query_row(
                "DELETE FROM logins WHERE state_hash = ?1 AND expires_at > ?2
                 RETURNING nonce, pkce_verifier, return_to",
                params![hash_token(&csrf), now_ms()],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or(LoginError::Expired)?;
        if let Some(error) = params.error {
            return Err(LoginError::Sso(error));
        }
        let code = params.code.ok_or(LoginError::Expired)?;
        let user = identify(&state, code, Nonce::new(nonce), PkceCodeVerifier::new(verifier)).await?;
        let email = check_email(&state, &user)?;

        let mut db = state.db();
        let account = find_or_create_account(&db, &state.config.oidc_issuer, &user.sub, &email)?;
        sharing::claim(&mut db, &account, &email)?;
        let token = session::create(&db, &account, "session", "")?;
        let cookies = AppendHeaders([
            (header::SET_COOKIE, session::session_cookie(&state.config, &token)),
            (header::SET_COOKIE, session::write_cookie(&state.config, "login", "", 0)),
        ]);
        Ok((cookies, Redirect::to(&return_to)).into_response())
    };
    finish.await.unwrap_or_else(|error: LoginError| error.page(&headers))
}

struct SsoUser {
    sub: String,
    email: Option<String>,
    email_verified: Option<bool>,
}

async fn identify(
    state: &AppState,
    code: String,
    nonce: Nonce,
    verifier: PkceCodeVerifier,
) -> Result<SsoUser, LoginError> {
    let sso = |step: &str, error: &dyn std::error::Error| {
        LoginError::Sso(format!("{step}: {}", chain(error)))
    };
    let client = client!(state, discover(state).await?);
    let tokens = client
        .exchange_code(AuthorizationCode::new(code))
        .map_err(|error| sso("token", &error))?
        .set_pkce_verifier(verifier)
        .request_async(&state.http)
        .await
        .map_err(|error| sso("token", &error))?;
    let id_token = tokens.id_token().ok_or(LoginError::Sso("no id_token".into()))?;
    let id_verifier = client.id_token_verifier().set_allowed_algs(SIGNATURES);
    let claims =
        id_token.claims(&id_verifier, &nonce).map_err(|error| sso("id_token", &error))?;
    if let Some(expected) = claims.access_token_hash() {
        let actual = AccessTokenHash::from_token(
            tokens.access_token(),
            id_token.signing_alg().map_err(|error| sso("id_token", &error))?,
            id_token.signing_key(&id_verifier).map_err(|error| sso("id_token", &error))?,
        )
        .map_err(|error| sso("id_token", &error))?;
        if actual != *expected {
            return Err(LoginError::Sso("at_hash does not match".into()));
        }
    }
    let mut user = SsoUser {
        sub: claims.subject().to_string(),
        email: claims.email().map(|email| email.to_string()),
        email_verified: claims.email_verified(),
    };
    // Some providers only give the email there
    if (user.email.is_none() || user.email_verified.is_none())
        && client.user_info_url().is_some()
    {
        let info: CoreUserInfoClaims = client
            .user_info(tokens.access_token().clone(), Some(claims.subject().clone()))
            .map_err(|error| sso("userinfo", &error))?
            .request_async(&state.http)
            .await
            .map_err(|error| sso("userinfo", &error))?;
        let info_email = info.email().map(|email| email.to_string());
        // "Verified" only counts for the address it comes with
        if user.email.is_none() || user.email == info_email {
            user.email = info_email;
            user.email_verified = user.email_verified.or(info.email_verified());
        }
    }
    Ok(user)
}

fn check_email(state: &AppState, user: &SsoUser) -> Result<String, LoginError> {
    let email =
        user.email.clone().ok_or_else(|| LoginError::Sso("the SSO gave no email".into()))?;
    match user.email_verified {
        Some(true) => {}
        Some(false) => return Err(LoginError::Unverified),
        None if state.config.trust_email => {}
        None => return Err(LoginError::MissingVerified),
    }
    if state.is_allowed(&email)? { Ok(email) } else { Err(LoginError::NotAllowed) }
}

/// The account belongs to the user of the SSO: the email may change, or be given to someone else.
fn find_or_create_account(
    db: &Connection,
    issuer: &str,
    sub: &str,
    email: &str,
) -> rusqlite::Result<String> {
    db.query_row(
        "INSERT INTO accounts (id, issuer, sub, email) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (issuer, sub) DO UPDATE SET email = excluded.email RETURNING id",
        params![random_token(), issuer, sub, email],
        |row| row.get(0),
    )
}

pub async fn logout(
    State(state): State<Arc<AppState>>,
    credential: Credential,
) -> Result<Response, ApiError> {
    state.db().execute("DELETE FROM credentials WHERE id = ?1", [&credential.id])?;
    let cookie = session::write_cookie(&state.config, "session", "", 0);
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response())
}
