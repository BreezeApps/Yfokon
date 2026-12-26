mod common;

use common::*;
use reqwest::StatusCode;
use serde_json::{Value, json};
use yfokon_server::maintenance;

fn board(name: &str, at: i64) -> Value {
    json!({ "uid": "b", "name": name, "color": null, "created_at": 1, "content_at": at })
}

#[tokio::test]
async fn two_devices_exchange_their_changes() {
    let server = TestServer::start().await;
    let pc = server.link(EMAIL, "PC").await;
    let phone = server.link(EMAIL, "Téléphone").await;
    assert_eq!(server.sync(&pc, json!({ "boards": [board("Maison", 1)] })).await.status(), StatusCode::OK);
    let seen: Value = server.sync(&phone, json!({})).await.json().await.unwrap();
    assert_eq!(seen["boards"][0]["name"], "Maison");
    let me: Value = server.api(&phone, "/api/me").await.json().await.unwrap();
    assert_eq!((&me["empty"], &me["rev"]), (&json!(false), &json!(1)));

    let other = server.link("autre@exemple.fr", "Autre").await;
    let seen: Value = server.sync(&other, json!({})).await.json().await.unwrap();
    assert_eq!(seen["boards"], json!([]));
}

#[tokio::test]
async fn errors_say_what_to_do() {
    let server = TestServer::start().await;
    let pc = server.link(EMAIL, "PC").await;
    let old = server.sync(&pc, json!({ "protocol": 9 })).await;
    assert_eq!(old.status(), StatusCode::UPGRADE_REQUIRED);
    assert_eq!(old.json::<Value>().await.unwrap()["error"], "protocol");
    let bad = server.sync(&pc, json!({ "deletions": [{ "kind": "x", "uid": "y" }] })).await;
    assert_eq!(bad.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn large_requests_pass_up_to_the_limit() {
    let server = TestServer::start().await;
    let pc = server.link(EMAIL, "PC").await;
    let ok = server.sync(&pc, json!({ "boards": [board(&"x".repeat(9_000_000), 1)] })).await;
    assert_eq!(ok.status(), StatusCode::OK);
    let refused = server.sync(&pc, json!({ "boards": [board(&"x".repeat(11_000_000), 2)] })).await;
    assert_eq!(refused.status(), StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn devices_recover_after_a_restore() {
    let server = TestServer::start().await;
    let pc = server.link(EMAIL, "PC").await;
    let first: Value =
        server.sync(&pc, json!({ "boards": [board("Avant", 1)] })).await.json().await.unwrap();
    let file = server.dir.path().join("copie.db");
    maintenance::backup(server.dir.path(), &file).unwrap();
    assert!(maintenance::backup(server.dir.path(), &file).is_err(), "must not overwrite");

    // Linked then revoked after the backup, or only revoked: must not come back
    let revoked = server.link(EMAIL, "Perdu").await;
    server.state.db().execute("DELETE FROM credentials WHERE name = 'Perdu'", []).unwrap();
    server.sync(&pc, json!({ "boards": [board("Apres", 2)] })).await;

    maintenance::restore(server.dir.path(), &file).unwrap();
    assert_eq!(server.api(&revoked, "/api/me").await.status(), StatusCode::UNAUTHORIZED);
    let answer: Value = server.sync(&pc, json!({ "epoch": first["epoch"], "cursor": 2 }))
        .await.json().await.unwrap();
    assert_eq!(answer["reset"], true);
    let healed: Value = server.sync(&pc, json!({ "epoch": answer["epoch"],
        "boards": [board("Apres", 2)] })).await.json().await.unwrap();
    assert_eq!(healed["boards"][0]["name"], "Apres");
}

#[tokio::test]
async fn a_device_revoked_after_the_backup_stays_revoked() {
    let server = TestServer::start().await;
    let lost = server.link(EMAIL, "Perdu").await;
    let file = server.dir.path().join("copie.db");
    maintenance::backup(server.dir.path(), &file).unwrap();
    server.state.db().execute("DELETE FROM credentials WHERE name = 'Perdu'", []).unwrap();
    maintenance::restore(server.dir.path(), &file).unwrap();
    assert_eq!(server.api(&lost, "/api/me").await.status(), StatusCode::UNAUTHORIZED);
}

#[test]
fn restoring_something_else_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("autre.db");
    rusqlite::Connection::open(&file).unwrap().execute_batch("CREATE TABLE x (y)").unwrap();
    assert!(maintenance::restore(dir.path(), &file).is_err());
    assert!(maintenance::restore(dir.path(), &dir.path().join("absent.db")).is_err());
    assert!(!dir.path().join("absent.db").exists());
}

#[tokio::test]
async fn unknown_addresses_are_not_found() {
    let server = TestServer::start().await;
    let api = server.get("/api/inconnu", "").await;
    assert_eq!(api.status(), StatusCode::NOT_FOUND);
    assert_eq!(api.json::<Value>().await.unwrap()["error"], "not_found");
    assert_eq!(server.get("/inconnu", "").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(server.get("/..%2f..%2fCargo.toml", "").await.status(), StatusCode::NOT_FOUND);
}
