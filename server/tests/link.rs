mod common;

use common::*;
use reqwest::{StatusCode, header};
use serde_json::{Value, json};

async fn new_link(server: &TestServer) -> Value {
    server.post("/api/link", json!({ "device_name": "Téléphone <b>" })).await.json().await.unwrap()
}

async fn ask_token(server: &TestServer, link: &Value) -> (StatusCode, Value) {
    let answer =
        server.post("/api/link/token", json!({ "id": link["id"], "secret": link["secret"] })).await;
    (answer.status(), answer.json().await.unwrap_or_default())
}

#[tokio::test]
async fn a_device_is_linked_after_confirmation_and_only_once() {
    let server = TestServer::start().await;
    let link = new_link(&server).await;
    let id = link["id"].as_str().unwrap();
    let code = link["code"].as_str().unwrap();
    assert_eq!(code.len(), 6);
    assert_eq!(link["url"], format!("{}/link?id={id}", server.url));
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::ACCEPTED);

    // Without a session, the page goes through the SSO and comes back
    let page = server.get(&format!("/link?id={id}"), "").await;
    let answer = server.login_answer(&location(&page), User::new(EMAIL)).await;
    assert_eq!(location(&answer), format!("/link?id={id}"));
    let cookie = cookies(&answer);
    let page = server.get(&location(&answer), &cookie).await;
    assert_eq!(page.headers()[header::X_FRAME_OPTIONS], "DENY");
    let html = page.text().await.unwrap();
    assert!(html.contains(code) && html.contains("Téléphone &lt;b&gt;"), "{html}");

    // Looking at the page is not confirming
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::ACCEPTED);
    assert_eq!(server.confirm(&cookie, id).await.status(), StatusCode::OK);

    let (status, answer) = ask_token(&server, &link).await;
    assert_eq!((status, &answer["email"]), (StatusCode::OK, &json!(EMAIL)));
    let me = server.api(answer["token"].as_str().unwrap(), "/api/me").await;
    assert_eq!(me.status(), StatusCode::OK);
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_wrong_secret_never_gets_the_token() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let link = new_link(&server).await;
    server.confirm(&cookie, link["id"].as_str().unwrap()).await;
    let wrong = json!({ "id": link["id"], "secret": "faux" });
    assert_eq!(ask_token(&server, &wrong).await.0, StatusCode::NOT_FOUND);
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::OK);
}

#[tokio::test]
async fn a_request_expires_after_ten_minutes() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let link = new_link(&server).await;
    let left: i64 = server.state.db()
        .query_row("SELECT expires_at FROM links", [], |row| row.get(0)).unwrap();
    let left = left - yfokon_server::now_ms();
    assert!((590_000..=600_000).contains(&left), "{left}");
    server.state.db().execute("UPDATE links SET expires_at = 1", []).unwrap();
    let id = link["id"].as_str().unwrap();
    assert_eq!(server.confirm(&cookie, id).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn confirming_needs_a_session_and_the_right_origin() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let link = new_link(&server).await;
    let id = link["id"].as_str().unwrap();
    assert_eq!(server.confirm("", id).await.status(), StatusCode::UNAUTHORIZED);
    let foreign = server.client.post(format!("{}/link", server.url))
        .header(header::COOKIE, &cookie).header(header::ORIGIN, "https://evil.fr")
        .form(&[("id", id)]).send().await.unwrap();
    assert_eq!(foreign.status(), StatusCode::FORBIDDEN);
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::ACCEPTED);
}

#[tokio::test]
async fn devices_are_listed_and_revoked_by_their_owner_only() {
    let server = TestServer::start().await;
    let mine = server.link(EMAIL, "PC").await;
    let phone = server.link(EMAIL, "Téléphone").await;
    let other = server.link("autre@exemple.fr", "Autre").await;

    let devices: Value = server.api(&mine, "/api/devices").await.json().await.unwrap();
    let devices = devices.as_array().unwrap();
    assert_eq!(devices.len(), 2);
    let find = |name: &str| devices.iter().find(|d| d["name"] == name).unwrap();
    assert_eq!(find("PC")["current"], json!(true));
    assert_eq!(find("Téléphone")["current"], json!(false));

    let url = format!("{}/api/devices/{}", server.url, find("Téléphone")["id"].as_str().unwrap());
    let refused = server.client.delete(&url).bearer_auth(&other).send().await.unwrap();
    assert_eq!(refused.status(), StatusCode::NOT_FOUND);
    assert_eq!(server.api(&phone, "/api/me").await.status(), StatusCode::OK);
    let done = server.client.delete(&url).bearer_auth(&mine).send().await.unwrap();
    assert_eq!(done.status(), StatusCode::NO_CONTENT);
    assert_eq!(server.api(&phone, "/api/me").await.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn tokens_are_never_stored_as_is() {
    let server = TestServer::start().await;
    let token = server.link(EMAIL, "PC").await;
    let stored: Vec<String> = server.state.db().prepare("SELECT token_hash FROM credentials")
        .unwrap().query_map([], |row| row.get(0)).unwrap().map(Result::unwrap).collect();
    assert_eq!(stored.len(), 2);
    assert!(!stored.contains(&token));
}

async fn returning_link(server: &TestServer, return_to: &str) -> Value {
    let body = json!({ "device_name": "PC", "return_to": return_to });
    server.post("/api/link", body).await.json().await.unwrap()
}

#[tokio::test]
async fn the_browser_gives_the_hand_back_to_the_app() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    for (return_to, start) in [("49152", "http://127.0.0.1:49152/?"), ("app", "yfokon://login?")] {
        let link = returning_link(&server, return_to).await;
        assert!(link["code"].is_null());
        let id = link["id"].as_str().unwrap();
        let page = server.get(&format!("/link?id={id}"), &cookie).await;
        // Mobile browsers need a tap
        assert_eq!(page.headers().contains_key(header::REFRESH), return_to != "app");
        let html = page.text().await.unwrap().replace("&amp;", "&");
        let url = html.split("href=\"").nth(1).unwrap().split('"').next().unwrap();
        assert!(url.starts_with(start), "{url}");
        let grant = &query(url)["grant"];

        // Whoever started the request gets nothing without what the browser received
        assert_eq!(ask_token(&server, &link).await.0, StatusCode::NOT_FOUND);
        let ask = |secret: &Value, grant: &str| {
            server.post("/api/link/token", json!({ "id": id, "secret": secret, "grant": grant }))
        };
        assert_eq!(ask(&link["secret"], "faux").await.status(), StatusCode::NOT_FOUND);
        assert_eq!(ask(&json!("faux"), grant).await.status(), StatusCode::NOT_FOUND);
        assert_eq!(ask(&link["secret"], grant).await.status(), StatusCode::OK);
        assert_eq!(ask(&link["secret"], grant).await.status(), StatusCode::NOT_FOUND);
    }
}

#[tokio::test]
async fn a_returning_link_cannot_be_confirmed_without_a_grant() {
    let server = TestServer::start().await;
    let cookie = server.login(EMAIL).await;
    let link = returning_link(&server, "49152").await;
    let id = link["id"].as_str().unwrap();
    assert_eq!(server.confirm(&cookie, id).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(ask_token(&server, &link).await.0, StatusCode::ACCEPTED);
}

#[tokio::test]
async fn the_grant_never_goes_to_another_address() {
    let server = TestServer::start().await;
    for bad in ["80", "99999", "https://evil.fr", "1234@evil.fr", ""] {
        let body = json!({ "device_name": "PC", "return_to": bad });
        assert_eq!(server.post("/api/link", body).await.status(), StatusCode::BAD_REQUEST, "{bad}");
    }
}
