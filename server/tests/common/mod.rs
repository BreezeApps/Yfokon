#![allow(dead_code)]
//! A Yfokon server and a fake SSO, both listening on real ports.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{Form, Json, Router, extract::State, http::HeaderMap, routing::{get, post}};
use base64::prelude::*;
use openidconnect::{
    Audience, IssuerUrl, JsonWebKeyId, PrivateSigningKey, core::*,
};
use reqwest::{Client, Response, StatusCode, header, redirect};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tempfile::TempDir;
use yfokon_server::{AppState, config::Config, serve};

pub const ADMIN: &str = "chef@exemple.fr";
/// Allowed by the administrator, like autre@exemple.fr.
pub const EMAIL: &str = "moi@exemple.fr";

/// What the SSO says about the user.
#[derive(Clone)]
pub struct User {
    pub sub: String,
    pub email: Option<String>,
    pub verified: Option<Value>,
    /// Some providers only give the email in the "userinfo" answer.
    pub only_userinfo: bool,
}

impl User {
    pub fn new(email: &str) -> Self {
        Self {
            sub: format!("sub-{email}"),
            email: Some(email.into()),
            verified: Some(json!(true)),
            only_userinfo: false,
        }
    }

    fn claims(&self) -> Value {
        let mut claims = json!({ "sub": self.sub });
        if let Some(email) = &self.email {
            claims["email"] = json!(email);
        }
        if let Some(verified) = &self.verified {
            claims["email_verified"] = verified.clone();
        }
        claims
    }
}

struct Sso {
    url: String,
    seed: [u8; 32],
    /// By code: the user, the nonce and the PKCE challenge.
    codes: Mutex<HashMap<String, (User, String, String)>>,
    last_user: Mutex<Option<User>>,
}

impl Sso {
    fn key(&self) -> CoreEdDsaPrivateSigningKey {
        let mut der = hex::decode("302e020100300506032b657004220420").unwrap();
        der.extend(self.seed);
        let pem = format!(
            "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
            BASE64_STANDARD.encode(der)
        );
        CoreEdDsaPrivateSigningKey::from_ed25519_pem(&pem, Some(JsonWebKeyId::new("k".into())))
            .unwrap()
    }

    fn id_token(&self, user: &User, nonce: &str) -> String {
        let now = yfokon_server::now_ms() / 1000;
        let mut claims = if user.only_userinfo { json!({ "sub": user.sub }) } else { user.claims() };
        claims["iss"] = json!(IssuerUrl::new(self.url.clone()).unwrap());
        claims["aud"] = json!([Audience::new("yfokon".into())]);
        claims["iat"] = json!(now);
        claims["exp"] = json!(now + 60);
        claims["nonce"] = json!(nonce);
        let part = |value: &Value| BASE64_URL_SAFE_NO_PAD.encode(value.to_string());
        let signed = format!("{}.{}", part(&json!({ "alg": "EdDSA", "kid": "k" })), part(&claims));
        let signature =
            self.key().sign(&CoreJwsSigningAlgorithm::EdDsa, signed.as_bytes()).unwrap();
        format!("{signed}.{}", BASE64_URL_SAFE_NO_PAD.encode(signature))
    }
}

async fn start_sso() -> Arc<Sso> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let sso = Arc::new(Sso {
        url: format!("http://{}", listener.local_addr().unwrap()),
        seed: rand::random(),
        codes: Mutex::default(),
        last_user: Mutex::default(),
    });
    let router = Router::new()
        .route("/.well-known/openid-configuration", get(async |State(sso): State<Arc<Sso>>| {
            Json(json!({
                "issuer": sso.url,
                "authorization_endpoint": format!("{}/authorize", sso.url),
                "token_endpoint": format!("{}/token", sso.url),
                "userinfo_endpoint": format!("{}/userinfo", sso.url),
                "jwks_uri": format!("{}/jwks", sso.url),
                "response_types_supported": ["code"],
                "subject_types_supported": ["public"],
                "id_token_signing_alg_values_supported": ["EdDSA"],
            }))
        }))
        .route("/jwks", get(async |State(sso): State<Arc<Sso>>| {
            Json(json!({ "keys": [sso.key().as_verification_key()] }))
        }))
        .route("/token", post(async |State(sso): State<Arc<Sso>>, headers: HeaderMap,
                                     Form(form): Form<HashMap<String, String>>| {
            assert!(headers.contains_key(header::AUTHORIZATION), "client secret not sent");
            let (user, nonce, challenge) = sso.codes.lock().unwrap().remove(&form["code"]).unwrap();
            let verifier = Sha256::digest(form["code_verifier"].as_bytes());
            assert_eq!(BASE64_URL_SAFE_NO_PAD.encode(verifier), challenge);
            let id_token = sso.id_token(&user, &nonce);
            *sso.last_user.lock().unwrap() = Some(user);
            Json(json!({ "access_token": "x", "token_type": "Bearer", "id_token": id_token }))
        }))
        .route("/userinfo", get(async |State(sso): State<Arc<Sso>>| {
            Json(sso.last_user.lock().unwrap().as_ref().unwrap().claims())
        }))
        .with_state(sso.clone());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    sso
}

pub struct TestServer {
    pub url: String,
    pub state: Arc<AppState>,
    pub client: Client,
    pub dir: TempDir,
    sso: Arc<Sso>,
}

pub fn query(url: &str) -> HashMap<String, String> {
    reqwest::Url::parse(url).unwrap().query_pairs().into_owned().collect()
}

pub fn location(response: &Response) -> String {
    response.headers()[header::LOCATION].to_str().unwrap().to_string()
}

/// The cookies set by an answer, ready to be sent back.
pub fn cookies(response: &Response) -> String {
    let all: Vec<&str> = response.headers().get_all(header::SET_COOKIE).iter()
        .map(|cookie| cookie.to_str().unwrap().split(';').next().unwrap())
        .filter(|cookie| !cookie.ends_with('='))
        .collect();
    all.join("; ")
}

impl TestServer {
    pub async fn start() -> Self {
        Self::start_with(&[]).await
    }

    pub async fn start_with(changes: &[(&str, &str)]) -> Self {
        let sso = start_sso().await;
        let dir = tempfile::tempdir().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let mut vars = HashMap::from([
            ("PUBLIC_URL", url.clone()),
            ("DATA_DIR", dir.path().to_str().unwrap().to_string()),
            ("OIDC_ISSUER", sso.url.clone()),
            ("OIDC_CLIENT_ID", "yfokon".to_string()),
            ("OIDC_CLIENT_SECRET", "secret".to_string()),
            ("ADMIN_EMAILS", " Chef@Exemple.fr ".to_string()),
        ]);
        for (key, value) in changes {
            vars.insert(key, value.to_string());
        }
        let config = Config::from_vars(|key| vars.get(key).cloned()).unwrap();
        let state = Arc::new(AppState::open(config).unwrap());
        for email in [EMAIL, "autre@exemple.fr"] {
            state.db().execute("INSERT INTO allowed_emails VALUES (?1, 0)", [email]).unwrap();
        }
        tokio::spawn(serve(listener, state.clone()));
        let client = Client::builder().redirect(redirect::Policy::none()).build().unwrap();
        Self { url, state, client, dir, sso }
    }

    pub async fn get(&self, path: &str, cookie: &str) -> Response {
        self.client.get(format!("{}{path}", self.url)).header(header::COOKIE, cookie)
            .send().await.unwrap()
    }

    /// Goes to the SSO and comes back. Returns the answer of the callback.
    pub async fn login_answer(&self, path: &str, user: User) -> Response {
        let start = self.get(path, "").await;
        assert_eq!(start.status(), StatusCode::SEE_OTHER);
        let cookie = cookies(&start);
        let params = query(&location(&start));
        assert_eq!(params["code_challenge_method"], "S256");
        self.sso.codes.lock().unwrap().insert(
            "code".into(),
            (user, params["nonce"].clone(), params["code_challenge"].clone()),
        );
        self.get(&format!("/auth/callback?code=code&state={}", params["state"]), &cookie).await
    }

    /// Returns the session cookie.
    pub async fn login(&self, email: &str) -> String {
        let answer = self.login_answer("/auth/login", User::new(email)).await;
        assert_eq!(answer.status(), StatusCode::SEE_OTHER, "{}", answer.text().await.unwrap());
        assert_eq!(location(&answer), "/");
        cookies(&answer)
    }

    pub async fn post(&self, path: &str, body: Value) -> Response {
        self.client.post(format!("{}{path}", self.url)).json(&body).send().await.unwrap()
    }

    pub async fn confirm(&self, cookie: &str, id: &str) -> Response {
        self.client.post(format!("{}/link", self.url)).header(header::COOKIE, cookie)
            .header(header::ORIGIN, &self.url).form(&[("id", id)]).send().await.unwrap()
    }

    /// Links a device and returns its token.
    pub async fn link(&self, email: &str, name: &str) -> String {
        let cookie = self.login(email).await;
        let link: Value =
            self.post("/api/link", json!({ "device_name": name })).await.json().await.unwrap();
        let id = link["id"].as_str().unwrap();
        assert_eq!(self.confirm(&cookie, id).await.status(), StatusCode::OK);
        let answer = self.post("/api/link/token", json!({ "id": id, "secret": link["secret"] })).await;
        let answer: Value = answer.json().await.unwrap();
        answer["token"].as_str().unwrap().to_string()
    }

    pub async fn api(&self, token: &str, path: &str) -> Response {
        self.client.get(format!("{}{path}", self.url)).bearer_auth(token).send().await.unwrap()
    }

    pub async fn sync(&self, token: &str, changes: Value) -> Response {
        let mut body = json!({ "protocol": 1, "epoch": "", "cursor": 0,
            "boards": [], "collections": [], "tasks": [], "deletions": [] });
        for (key, value) in changes.as_object().unwrap() {
            body[key] = value.clone();
        }
        self.client.post(format!("{}/api/sync", self.url)).bearer_auth(token)
            .json(&body).send().await.unwrap()
    }
}
