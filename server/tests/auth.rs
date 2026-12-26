mod common;

use common::*;
use reqwest::{StatusCode, header};
use serde_json::{Value, json};

#[tokio::test]
async fn health_answers_without_login() {
    let server = TestServer::start().await;
    assert_eq!(server.get("/health", "").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn an_allowed_user_gets_a_session() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let me: Value = server.get("/api/me", &cookie).await.json().await.unwrap();
    assert_eq!(me["email"], EMAIL);
    assert_eq!((&me["empty"], &me["rev"]), (&json!(true), &json!(0)));
}

#[tokio::test]
async fn the_api_refuses_unknown_visitors() {
    let server = TestServer::start().await;
    for cookie in ["", "yfokon_session=faux"] {
        for path in ["/api/me", "/api/devices"] {
            assert_eq!(server.get(path, cookie).await.status(), StatusCode::UNAUTHORIZED);
        }
    }
    assert_eq!(server.sync("faux", json!({})).await.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn cookies_are_protected() {
    let server = TestServer::start().await;
    let answer = server.login_answer("/auth/login", User::new(EMAIL)).await;
    let session = answer.headers().get_all(header::SET_COOKIE).iter()
        .map(|c| c.to_str().unwrap()).find(|c| c.starts_with("yfokon_session=")).unwrap();
    assert!(session.contains("HttpOnly") && session.contains("SameSite=Lax"), "{session}");
}

#[tokio::test]
async fn an_email_outside_the_list_is_refused() {
    let server = TestServer::start().await;
    let answer = server.login_answer("/auth/login", User::new("intrus@exemple.fr")).await;
    assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    assert_eq!(cookies(&answer), "");
}

#[tokio::test]
async fn email_verified_is_required_unless_trusted() {
    let missing = User { verified: None, ..User::new(EMAIL) };
    let denied = User { verified: Some(json!(false)), ..User::new(EMAIL) };
    let text = User { verified: Some(json!("true")), ..User::new(EMAIL) };

    let strict = TestServer::start().await;
    let answer = strict.login_answer("/auth/login", missing.clone()).await;
    assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    assert!(answer.text().await.unwrap().contains("OIDC_TRUST_EMAIL"));
    let answer = strict.login_answer("/auth/login", denied.clone()).await;
    assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    let answer = strict.login_answer("/auth/login", text).await;
    assert_eq!(answer.status(), StatusCode::SEE_OTHER);

    let trusting = TestServer::start_with(&[("OIDC_TRUST_EMAIL", "true")]).await;
    let answer = trusting.login_answer("/auth/login", missing).await;
    assert_eq!(answer.status(), StatusCode::SEE_OTHER);
    let answer = trusting.login_answer("/auth/login", denied).await;
    assert_eq!(answer.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn the_email_can_come_from_userinfo() {
    let server = TestServer::start().await;
    let user = User { only_userinfo: true, ..User::new(EMAIL) };
    let answer = server.login_answer("/auth/login", user).await;
    assert_eq!(answer.status(), StatusCode::SEE_OTHER);
}

#[tokio::test]
async fn the_account_follows_the_sub_not_the_email() {
    let server = TestServer::start().await;
    let first = server.login(EMAIL).await;
    let id = |me: Value| me["account_id"].as_str().unwrap().to_string();
    let before = id(server.get("/api/me", &first).await.json().await.unwrap());

    let renamed = User { sub: format!("sub-{EMAIL}"), ..User::new("autre@exemple.fr") };
    let answer = server.login_answer("/auth/login", renamed).await;
    let after: Value = server.get("/api/me", &cookies(&answer)).await.json().await.unwrap();
    assert_eq!(after["email"], "autre@exemple.fr");
    assert_eq!(id(after), before);

    let other = User { sub: "nouveau".into(), ..User::new(EMAIL) };
    let answer = server.login_answer("/auth/login", other).await;
    let other: Value = server.get("/api/me", &cookies(&answer)).await.json().await.unwrap();
    assert_ne!(id(other), before);
}

#[tokio::test]
async fn a_login_started_in_another_browser_is_refused() {
    let server = TestServer::start().await;
    let start = server.get("/auth/login", "").await;
    let state = &query(&location(&start))["state"];
    let answer = server.get(&format!("/auth/callback?code=code&state={state}"), "").await;
    assert_eq!(answer.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn changes_from_another_site_are_refused() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let post = |origin: Option<String>| {
        let mut request = server.client.post(format!("{}/auth/logout", server.url))
            .header(header::COOKIE, &cookie);
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        async move { request.send().await.unwrap().status() }
    };
    assert_eq!(post(Some("https://evil.fr".into())).await, StatusCode::FORBIDDEN);
    assert_eq!(post(None).await, StatusCode::FORBIDDEN);
    assert_eq!(server.get("/api/me", &cookie).await.status(), StatusCode::OK);
    assert_eq!(post(Some(server.url.clone())).await, StatusCode::NO_CONTENT);
    assert_eq!(server.get("/api/me", &cookie).await.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_expired_session_is_refused() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    server.state.db().execute("UPDATE credentials SET expires_at = 1", []).unwrap();
    assert_eq!(server.get("/api/me", &cookie).await.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn removing_an_email_from_the_list_closes_the_access() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let token = server.link(EMAIL, "PC").await;
    // As if the server had restarted with another list
    server.state.db().execute("UPDATE accounts SET email = 'retire@exemple.fr'", []).unwrap();
    assert_eq!(server.get("/api/me", &cookie).await.status(), StatusCode::FORBIDDEN);
    assert_eq!(server.sync(&token, json!({})).await.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn too_many_logins_are_slowed_down() {
    let server = TestServer::start().await;
    let mut last = StatusCode::OK;
    for _ in 0..40 {
        last = server.get("/auth/login", "").await.status();
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
}
