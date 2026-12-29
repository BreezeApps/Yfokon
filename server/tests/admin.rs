mod common;

use common::*;
use reqwest::{Response, StatusCode, header};
use rusqlite::Connection;
use serde_json::{Value, json};
use yfokon_server::{db, maintenance, now_ms};

const FRIEND: &str = "ami@exemple.fr";

async fn start() -> (TestServer, String) {
    let server = TestServer::start().await;
    let cookie = server.login(ADMIN).await;
    (server, cookie)
}

async fn send(server: &TestServer, cookie: &str, path: &str, form: &[(&str, &str)]) -> Response {
    server.client.post(format!("{}{path}", server.url)).header(header::COOKIE, cookie)
        .header(header::ORIGIN, &server.url).form(form).send().await.unwrap()
}

async fn html(server: &TestServer, cookie: &str, path: &str) -> String {
    let page = server.get(path, cookie).await;
    assert_eq!(page.status(), StatusCode::OK);
    page.text().await.unwrap()
}

fn account_id(server: &TestServer, email: &str) -> String {
    server.state.db()
        .query_row("SELECT id FROM accounts WHERE email = ?1", [email], |row| row.get(0)).unwrap()
}

fn count(server: &TestServer, table: &str) -> i64 {
    server.state.db()
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| row.get(0)).unwrap()
}

fn content(tasks: &[(&str, &str, i64, i64)]) -> Value {
    let tasks: Vec<Value> = tasks.iter().enumerate().map(|(i, (name, status, created, at))| {
        json!({ "uid": format!("t{i}"), "collection_uid": "l", "task_order": i, "names": name,
            "descriptions": null, "due_date": null, "status": status, "created_at": created,
            "content_at": 1, "status_at": at, "position_at": 1 })
    }).collect();
    json!({
        "boards": [{ "uid": "b", "name": "B", "color": null, "created_at": 1, "content_at": 1 }],
        "collections": [{ "uid": "l", "board_uid": "b", "names": "L", "color": null,
            "created_at": 1, "content_at": 1 }],
        "tasks": tasks,
    })
}

#[tokio::test]
async fn an_administrator_comes_back_to_the_page_after_the_login() {
    let (server, _) = start().await;
    let page = server.get("/admin", "").await;
    let answer = server.login_answer(&location(&page), User::new(ADMIN)).await;
    assert_eq!(location(&answer), "/admin");
    assert!(html(&server, &cookies(&answer), "/admin").await.contains(ADMIN));
}

#[tokio::test]
async fn the_page_is_in_french_whatever_the_browser_asks() {
    let (server, admin) = start().await;
    for (cookie, expected) in
        [(admin, "Statistiques inutiles"), (server.login(EMAIL).await, "réservée à l'administrateur")]
    {
        let page = server.client.get(format!("{}/admin", server.url)).header(header::COOKIE, cookie)
            .header(header::ACCEPT_LANGUAGE, "en-US,en").send().await.unwrap().text().await.unwrap();
        assert!(page.contains(expected), "{page}");
    }
}

#[tokio::test]
async fn others_are_refused_everywhere() {
    let (server, admin) = start().await;
    let user = server.login(EMAIL).await;
    let device = server.link(ADMIN, "PC").await;
    let id = account_id(&server, ADMIN);
    let account = format!("/admin/accounts/{id}");
    for path in ["/admin", account.as_str()] {
        assert_eq!(server.get(path, &user).await.status(), StatusCode::FORBIDDEN, "{path}");
        assert_eq!(server.api(&device, path).await.status(), StatusCode::FORBIDDEN, "{path}");
    }
    let (delete, revoke) = (format!("{account}/delete"), format!("{account}/revoke"));
    let form = [("email", FRIEND), ("confirm", "yes"), ("id", "x")];
    for path in ["/admin/allow", "/admin/disallow", "/admin/compact", "/admin/backup",
                 delete.as_str(), revoke.as_str()] {
        assert_eq!(send(&server, &user, path, &form).await.status(), StatusCode::FORBIDDEN, "{path}");
        let foreign = server.client.post(format!("{}{path}", server.url))
            .header(header::COOKIE, &admin).header(header::ORIGIN, "https://evil.fr")
            .form(&form).send().await.unwrap();
        assert_eq!(foreign.status(), StatusCode::FORBIDDEN, "{path}");
    }
    assert_eq!((count(&server, "accounts"), count(&server, "allowed_emails")), (2, 2));
}

#[tokio::test]
async fn access_is_given_and_removed_at_once() {
    let (server, admin) = start().await;
    let refused = server.login_answer("/auth/login", User::new(FRIEND)).await;
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);

    let done = send(&server, &admin, "/admin/allow", &[("email", " Ami@Exemple.fr ")]).await;
    assert_eq!((done.status(), location(&done)), (StatusCode::SEE_OTHER, "/admin".into()));
    assert!(html(&server, &admin, "/admin").await.contains(FRIEND));
    let phone = server.link(FRIEND, "Téléphone").await;
    assert_eq!(server.api(&phone, "/api/me").await.status(), StatusCode::OK);

    send(&server, &admin, "/admin/disallow", &[("email", FRIEND)]).await;
    assert_eq!(server.api(&phone, "/api/me").await.status(), StatusCode::FORBIDDEN);
    assert!(html(&server, &admin, "/admin").await.contains(FRIEND));
}

#[tokio::test]
async fn an_administrator_cannot_be_removed() {
    let (server, admin) = start().await;
    send(&server, &admin, "/admin/allow", &[("email", ADMIN)]).await;
    assert_eq!(count(&server, "allowed_emails"), 2);
    send(&server, &admin, "/admin/disallow", &[("email", ADMIN)]).await;
    server.login(ADMIN).await;
}

#[tokio::test]
async fn only_administrators_are_allowed_by_the_configuration() {
    let server = TestServer::start_with(&[("ALLOWED_EMAILS", FRIEND)]).await;
    server.login(ADMIN).await;
    let refused = server.login_answer("/auth/login", User::new(FRIEND)).await;
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn unreadable_addresses_are_refused() {
    let (server, admin) = start().await;
    for email in ["", "ami", "a@b, c@d", "a b@c.fr", "@", "a@b@c"] {
        let answer = send(&server, &admin, "/admin/allow", &[("email", email)]).await;
        assert_eq!(answer.status(), StatusCode::BAD_REQUEST, "{email}");
    }
    assert_eq!(count(&server, "allowed_emails"), 2);
}

#[tokio::test]
async fn devices_of_a_person_are_shown_and_revoked() {
    let (server, admin) = start().await;
    let pc = server.link(EMAIL, "PC <b>").await;
    server.sync(&pc, content(&[("Mon secret", "pending", 1, 1)])).await;
    let path = format!("/admin/accounts/{}", account_id(&server, EMAIL));
    let page = html(&server, &admin, &path).await;
    assert!(page.contains("PC &lt;b&gt;") && !page.contains("PC <b>"), "{page}");
    assert!(!page.contains("Mon secret"));

    let device: String = server.state.db()
        .query_row("SELECT id FROM credentials WHERE kind = 'device'", [], |row| row.get(0)).unwrap();
    let elsewhere = format!("/admin/accounts/{}/revoke", account_id(&server, ADMIN));
    let answer = send(&server, &admin, &elsewhere, &[("id", &device)]).await;
    assert_eq!(answer.status(), StatusCode::NOT_FOUND);
    let answer = send(&server, &admin, &format!("{path}/revoke"), &[("id", &device)]).await;
    assert_eq!(location(&answer), path);
    assert_eq!(server.api(&pc, "/api/me").await.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(server.get("/admin/accounts/inconnu", &admin).await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn an_account_is_deleted_with_its_data_after_confirmation() {
    let (server, admin) = start().await;
    let gone = server.link(EMAIL, "PC").await;
    let kept = server.link("autre@exemple.fr", "PC").await;
    for token in [&gone, &kept] {
        server.sync(token, content(&[("Tâche", "pending", 1, 1)])).await;
    }
    let path = format!("/admin/accounts/{}/delete", account_id(&server, EMAIL));
    let answer = send(&server, &admin, &path, &[]).await;
    assert_eq!(answer.status(), StatusCode::BAD_REQUEST);
    assert_eq!(count(&server, "tasks"), 2);

    let answer = send(&server, &admin, &path, &[("confirm", "yes")]).await;
    assert_eq!(location(&answer), "/admin");
    for table in ["boards", "collections", "tasks"] {
        assert_eq!(count(&server, table), 1, "{table}");
    }
    assert_eq!(server.api(&gone, "/api/me").await.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(server.api(&kept, "/api/me").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn compacting_gives_the_free_space_back() {
    let (server, admin) = start().await;
    let pages = |name: &str| -> i64 {
        server.state.db().pragma_query_value(None, name, |row| row.get(0)).unwrap()
    };
    let pc = server.link(EMAIL, "PC").await;
    server.sync(&pc, content(&[(&"x".repeat(500_000), "pending", 1, 1)])).await;
    let id = account_id(&server, EMAIL);
    server.state.db().execute("DELETE FROM accounts WHERE id = ?1", [id]).unwrap();
    let before = pages("page_count");
    assert!(pages("freelist_count") > 100);
    assert_eq!(send(&server, &admin, "/admin/compact", &[]).await.status(), StatusCode::SEE_OTHER);
    assert_eq!(pages("freelist_count"), 0);
    assert!(pages("page_count") < before - 100);
}

#[tokio::test]
async fn the_downloaded_backup_can_be_restored() {
    let (server, admin) = start().await;
    let pc = server.link(EMAIL, "PC").await;
    server.sync(&pc, content(&[("Tâche", "pending", 1, 1)])).await;
    let answer = send(&server, &admin, "/admin/backup", &[]).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let name = answer.headers()[header::CONTENT_DISPOSITION].to_str().unwrap().to_string();
    assert!(name.starts_with("attachment; filename=\"yfokon-20") && name.ends_with(".db\""), "{name}");

    let other = tempfile::tempdir().unwrap();
    let file = other.path().join("copie.db");
    std::fs::write(&file, answer.bytes().await.unwrap()).unwrap();
    maintenance::restore(other.path(), &file).unwrap();
    let tasks: i64 = db::open(&db::path_in(other.path())).unwrap()
        .query_row("SELECT count(*) FROM tasks", [], |row| row.get(0)).unwrap();
    assert_eq!(tasks, 1);
    let left: Vec<_> = std::fs::read_dir(server.dir.path()).unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| !name.starts_with("yfokon-server.db")).collect();
    assert!(left.is_empty(), "{left:?}");
}

fn date(format: &str, at: i64) -> String {
    let output = std::process::Command::new("date")
        .args(["-d", &format!("@{}", at / 1000), format]).env("LC_ALL", "C").output().unwrap();
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

#[tokio::test]
async fn useless_statistics_are_exact() {
    let (server, admin) = start().await;
    let empty = html(&server, &admin, "/admin").await;
    assert!(empty.contains("Pas encore de tâche"), "{empty}");

    let day = 24 * 3600 * 1000;
    let peak = 1_700_000_000_000;
    let pc = server.link(EMAIL, "PC").await;
    server.sync(&pc, content(&[
        ("é".repeat(37).as_str(), "done", 1, peak),
        ("b", "done", 1, peak + 1000),
        ("c", "done", 1, peak + 3 * day + 5 * 3600 * 1000),
        ("d", "pending", now_ms() - 214 * day - 1000, 1),
    ])).await;
    let page = html(&server, &admin, "/admin").await;
    let hour: u32 = date("+%H", peak).parse().unwrap();
    let days = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
    let day_name = days[date("+%w", peak).parse::<usize>().unwrap()].to_string();
    for expected in ["3 (75 %)".to_string(), format!("<dd>{hour} h</dd>"), day_name,
                     "214 jours".into(), "37 caractères".into()] {
        assert!(page.contains(&expected), "{expected} is missing: {page}");
    }
}

fn downgrade(file: &std::path::Path) {
    Connection::open(file).unwrap()
        .execute_batch("DROP TABLE allowed_emails; DROP TABLE shares; DROP TABLE share_links;
             ALTER TABLE links DROP COLUMN return_to; ALTER TABLE links DROP COLUMN grant_hash;
             PRAGMA user_version = 1;").unwrap();
}

#[test]
fn a_database_of_the_first_version_keeps_its_data() {
    let dir = tempfile::tempdir().unwrap();
    let file = db::path_in(dir.path());
    db::open(&file).unwrap()
        .execute("INSERT INTO accounts (id, issuer, sub, email) VALUES ('a', 's', 'a', 'x')", []).unwrap();
    downgrade(&file);
    let backup = dir.path().join("ancienne.db");
    std::fs::copy(&file, &backup).unwrap();

    let check = |conn: Connection| {
        let found: (i64, i64) = conn.query_row(
            "SELECT (SELECT count(*) FROM accounts), (SELECT count(*) FROM allowed_emails)",
            [], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
        assert_eq!(found, (1, 0));
    };
    let epoch = db::epoch(&Connection::open(&file).unwrap()).unwrap();
    let conn = db::open(&file).unwrap();
    assert_eq!(db::epoch(&conn).unwrap(), epoch);
    check(conn);
    maintenance::restore(dir.path(), &backup).unwrap();
    check(Connection::open(&file).unwrap());
}

#[tokio::test]
async fn access_removed_after_the_backup_stays_removed() {
    let (server, admin) = start().await;
    send(&server, &admin, "/admin/allow", &[("email", FRIEND)]).await;
    let file = server.dir.path().join("copie.db");
    maintenance::backup(server.dir.path(), &file).unwrap();
    send(&server, &admin, "/admin/disallow", &[("email", FRIEND)]).await;
    maintenance::restore(server.dir.path(), &file).unwrap();
    let refused = server.login_answer("/auth/login", User::new(FRIEND)).await;
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
}

#[test]
fn a_database_of_the_third_version_keeps_its_link() {
    let dir = tempfile::tempdir().unwrap();
    let file = db::path_in(dir.path());
    let conn = db::open(&file).unwrap();
    conn.execute_batch(
        "INSERT INTO accounts (id, issuer, sub, email) VALUES ('a', 's', 'a', 'x');
         DROP TABLE share_links;
         CREATE TABLE share_links (
           token TEXT PRIMARY KEY,
           owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
           board_uid TEXT NOT NULL,
           access TEXT NOT NULL CHECK (access IN ('public', 'account')),
           role TEXT NOT NULL CHECK (role IN ('read', 'edit')),
           UNIQUE (owner_id, board_uid));
         INSERT INTO share_links VALUES ('jeton', 'a', 'b', 'public', 'edit');
         PRAGMA user_version = 3;").unwrap();
    drop(conn);

    let conn = db::open(&file).unwrap();
    assert!(db::is_ours(&conn));
    conn.execute("INSERT INTO share_links VALUES ('autre', 'a', 'b', 'account', 'read', 5)", []).unwrap();
    let found: Vec<(String, i64)> = conn
        .prepare("SELECT token, created_at FROM share_links ORDER BY created_at").unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?))).unwrap()
        .collect::<Result<_, _>>().unwrap();
    assert_eq!(found, [("jeton".to_string(), 0), ("autre".to_string(), 5)]);
}
