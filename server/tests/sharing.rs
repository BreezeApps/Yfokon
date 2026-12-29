mod common;

use common::*;
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use yfokon_server::{maintenance, now_ms};

const OTHER: &str = "autre@exemple.fr";

struct Device<'a> {
    server: &'a TestServer,
    token: String,
    cursor: i64,
}

impl<'a> Device<'a> {
    async fn new(server: &'a TestServer, email: &str) -> Self {
        Self { server, token: server.link(email, "PC").await, cursor: 0 }
    }

    async fn sync(&mut self, mut changes: Value) -> Value {
        changes["cursor"] = json!(self.cursor);
        let answer = self.server.sync(&self.token, changes).await;
        assert_eq!(answer.status(), StatusCode::OK);
        let answer: Value = answer.json().await.unwrap();
        self.cursor = answer["cursor"].as_i64().unwrap();
        answer
    }

    async fn all(&self) -> Value {
        self.server.sync(&self.token, json!({})).await.json().await.unwrap()
    }

    async fn ask(&self, method: Method, path: &str, body: Value) -> (StatusCode, Value) {
        let answer = self.server.client.request(method, format!("{}{path}", self.server.url))
            .bearer_auth(&self.token).json(&body).send().await.unwrap();
        (answer.status(), answer.json().await.unwrap_or_default())
    }

    async fn share(&self, email: &str, role: Value) -> (StatusCode, Value) {
        let body = json!({ "email": email, "role": role });
        self.ask(Method::PUT, "/api/boards/b/members", body).await
    }

    async fn link(&self, access: &str, role: &str) -> String {
        let body = json!({ "access": access, "role": role });
        let (status, answer) = self.ask(Method::PUT, "/api/boards/b/link", body).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        let url = answer["link"]["url"].as_str().unwrap();
        url.strip_prefix(&format!("{}/#share=", self.server.url)).unwrap().to_string()
    }
}

fn board(uid: &str, name: &str, at: i64) -> Value {
    json!({ "uid": uid, "name": name, "color": null, "created_at": 1, "content_at": at })
}

fn list(uid: &str, board: &str) -> Value {
    json!({ "uid": uid, "board_uid": board, "names": uid, "color": null,
            "created_at": 1, "content_at": 100 })
}

fn task(uid: &str, list: &str, name: &str, at: i64) -> Value {
    json!({ "uid": uid, "collection_uid": list, "task_order": 0, "names": name,
            "descriptions": null, "due_date": null, "status": "pending", "created_at": 1,
            "content_at": at, "status_at": at, "position_at": at })
}

fn names(answer: &Value, kind: &str, field: &str) -> Vec<String> {
    let mut names: Vec<String> = answer[kind].as_array().unwrap().iter()
        .map(|row| row[field].as_str().unwrap().to_string()).collect();
    names.sort();
    names
}

fn tasks(answer: &Value) -> Vec<String> {
    names(answer, "tasks", "names")
}

async fn owner(server: &TestServer) -> Device<'_> {
    let mut owner = Device::new(server, EMAIL).await;
    owner.sync(json!({
        "boards": [board("b", "Maison", 100), board("p", "Privé", 100)],
        "collections": [list("l", "b"), list("lp", "p")],
        "tasks": [task("t", "l", "Pain", 100), task("secret", "lp", "Secret", 100)],
    })).await;
    owner
}

#[tokio::test]
async fn an_editor_sees_the_board_and_changes_it() {
    let server = TestServer::start().await;
    let mut owner = owner(&server).await;
    let mut other = Device::new(&server, OTHER).await;
    other.sync(json!({ "boards": [board("mine", "A moi", 100)] })).await;
    assert_eq!(owner.share(" Autre@exemple.fr", json!("edit")).await.0, StatusCode::OK);

    let news = other.sync(json!({})).await;
    assert_eq!(names(&news, "boards", "name"), ["Maison"]);
    assert_eq!(tasks(&news), ["Pain"]);

    let now = now_ms();
    other.sync(json!({
        "tasks": [task("t", "l", "Pain complet", now), task("new", "l", "Lait", now)],
    })).await;
    assert_eq!(tasks(&owner.sync(json!({})).await), ["Lait", "Pain complet"]);
    owner.sync(json!({ "deletions": [{ "kind": "task", "uid": "new" }] })).await;
    let news = other.sync(json!({})).await;
    assert_eq!(news["deletions"], json!([{ "kind": "task", "uid": "new" }]));
    other.sync(json!({ "deletions": [{ "kind": "collection", "uid": "l" }] })).await;
    assert_eq!(names(&owner.all().await, "collections", "names"), ["lp"]);
    assert_eq!(tasks(&owner.all().await), ["Secret"]);
    assert_eq!(names(&other.all().await, "boards", "name"), ["A moi", "Maison"]);
}

#[tokio::test]
async fn syncing_without_changes_stays_quiet() {
    let server = TestServer::start().await;
    let mut owner = owner(&server).await;
    let mut other = Device::new(&server, OTHER).await;
    owner.share(OTHER, json!("edit")).await;
    other.sync(json!({})).await;
    let cursor = other.cursor;
    let all = other.all().await;
    other.sync(json!({ "boards": all["boards"], "collections": all["collections"], "tasks": all["tasks"] })).await;
    owner.sync(json!({})).await;
    other.sync(json!({})).await;
    assert_eq!(other.cursor, cursor);
}

#[tokio::test]
async fn what_a_reader_changes_is_put_back() {
    let server = TestServer::start().await;
    let mut owner = owner(&server).await;
    let mut other = Device::new(&server, OTHER).await;
    owner.share(OTHER, json!("read")).await;
    other.sync(json!({})).await;

    let now = now_ms();
    let answer = other.sync(json!({
        "tasks": [task("t", "l", "Pirate", now), task("new", "l", "Ajout", now)],
    })).await;
    assert_eq!(tasks(&answer), ["Pain"]);
    assert_eq!(answer["deletions"], json!([{ "kind": "task", "uid": "new" }]));

    other.sync(json!({ "deletions": [{ "kind": "collection", "uid": "l" }] })).await;
    let next = other.sync(json!({})).await;
    assert_eq!(names(&next, "collections", "names"), ["l"]);
    assert_eq!(tasks(&next), ["Pain"]);
    assert_eq!(tasks(&owner.sync(json!({})).await), Vec::<String>::new());

    owner.share(OTHER, json!("edit")).await;
    other.sync(json!({ "tasks": [task("t", "l", "Brioche", now_ms())] })).await;
    assert_eq!(tasks(&owner.sync(json!({})).await), ["Brioche"]);
}

#[tokio::test]
async fn a_member_cannot_reach_the_other_boards_of_the_owner() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let mut other = Device::new(&server, OTHER).await;
    owner.share(OTHER, json!("edit")).await;
    let now = now_ms();
    other.sync(json!({
        "boards": [board("p", "Volé", now)],
        "collections": [list("lp", "p")],
        "tasks": [task("secret", "l", "Volé", now)],
        "deletions": [{ "kind": "collection", "uid": "lp" }, { "kind": "board", "uid": "p" }],
    })).await;
    let all = owner.all().await;
    assert_eq!(tasks(&all), ["Pain", "Secret"]);
    assert_eq!(names(&all, "boards", "name"), ["Maison", "Privé"]);
    other.sync(json!({ "boards": [board("x", "X", 100)], "collections": [list("lx", "x")],
        "tasks": [task("tx", "lx", "A moi", 100)] })).await;
    let mut again = Device::new(&server, EMAIL).await;
    again.sync(json!({ "tasks": [task("tx", "l", "Imposé", now)] })).await;
    let all = other.all().await;
    let mine = all["tasks"].as_array().unwrap().iter().find(|t| t["uid"] == "tx").unwrap();
    assert_eq!(mine["names"], "A moi");
}

#[tokio::test]
async fn leaving_removing_and_deleting() {
    let server = TestServer::start().await;
    let mut owner = owner(&server).await;
    let mut other = Device::new(&server, OTHER).await;
    let gone = json!([{ "kind": "task", "uid": "t" }, { "kind": "collection", "uid": "l" },
        { "kind": "board", "uid": "b" }]);

    owner.share(OTHER, json!("edit")).await;
    other.sync(json!({})).await;
    other.sync(json!({ "deletions": [{ "kind": "board", "uid": "b" }] })).await;
    assert_eq!(tasks(&owner.all().await), ["Pain", "Secret"]);
    let (_, shares) = owner.ask(Method::GET, "/api/shares", json!(null)).await;
    assert_eq!(shares, json!([]));

    owner.share(OTHER, json!("read")).await;
    assert_eq!(tasks(&other.sync(json!({})).await), ["Pain"]);
    let (_, share) = owner.share(OTHER, json!(null)).await;
    assert_eq!(share["members"], json!([]));
    assert_eq!(other.sync(json!({})).await["deletions"], gone);

    owner.share(OTHER, json!("edit")).await;
    other.sync(json!({})).await;
    owner.sync(json!({ "deletions": [{ "kind": "board", "uid": "b" }] })).await;
    assert_eq!(other.sync(json!({})).await["deletions"], gone);
}

#[tokio::test]
async fn someone_who_never_logged_in_gets_the_board_at_their_first_login() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let (_, share) = owner.share(OTHER, json!("read")).await;
    assert_eq!(share["members"], json!([{ "email": OTHER, "role": "read", "pending": true }]));
    let other = Device::new(&server, OTHER).await;
    assert_eq!(tasks(&other.all().await), ["Pain"]);
    let (_, shares) = other.ask(Method::GET, "/api/shares", json!(null)).await;
    assert_eq!(shares, json!([{ "board_uid": "b", "role": "read", "owner": EMAIL,
        "members": [], "links": [], "link": null }]));
}

#[tokio::test]
async fn only_the_owner_shares_and_only_with_known_people() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let other = Device::new(&server, OTHER).await;
    let (status, error) = owner.share("inconnu@exemple.fr", json!("read")).await;
    assert_eq!((status, &error["error"]), (StatusCode::UNPROCESSABLE_ENTITY, &json!("unknown_person")));
    assert_eq!(owner.share(EMAIL, json!("read")).await.0, StatusCode::CONFLICT);
    assert_eq!(other.share(ADMIN, json!("read")).await.0, StatusCode::NOT_FOUND);
    owner.share(OTHER, json!("edit")).await;
    assert_eq!(other.share(ADMIN, json!("read")).await.0, StatusCode::FORBIDDEN);
    let link = json!({ "access": "public", "role": "edit" });
    assert_eq!(other.ask(Method::PUT, "/api/boards/b/link", link).await.0, StatusCode::FORBIDDEN);
}

async fn guest_sync(server: &TestServer, token: &str, changes: Value) -> (StatusCode, Value) {
    let mut body = json!({ "token": token, "protocol": 1, "epoch": "", "cursor": 0,
        "boards": [], "collections": [], "tasks": [], "deletions": [] });
    for (key, value) in changes.as_object().unwrap() {
        body[key] = value.clone();
    }
    let answer = server.post("/api/shared/sync", body).await;
    (answer.status(), answer.json().await.unwrap())
}

#[tokio::test]
async fn a_public_link_shows_only_its_board_without_an_account() {
    let server = TestServer::start().await;
    let mut owner = owner(&server).await;
    let mut other = Device::new(&server, OTHER).await;
    owner.share(OTHER, json!("read")).await;
    let token = owner.link("public", "read").await;

    let opened = server.post("/api/shared", json!({ "token": token })).await;
    assert_eq!(opened.json::<Value>().await.unwrap(), json!({ "board_uid": "b", "name": "Maison",
        "access": "public", "role": "read", "logged_in": false, "joined": false }));
    let (_, seen) = guest_sync(&server, &token, json!({})).await;
    assert_eq!((tasks(&seen), names(&seen, "boards", "name")), (vec!["Pain".into()], vec!["Maison".into()]));

    let edit = json!({ "tasks": [task("t", "l", "Visiteur", now_ms()), task("secret", "l", "Volé", now_ms())],
        "deletions": [{ "kind": "board", "uid": "b" }, { "kind": "task", "uid": "secret" }] });
    guest_sync(&server, &token, edit.clone()).await;
    assert_eq!(tasks(&owner.all().await), ["Pain", "Secret"]);

    assert_eq!(owner.link("public", "edit").await, token);
    let (_, seen) = guest_sync(&server, &token, edit).await;
    assert_eq!(tasks(&seen), ["Visiteur"]);
    assert_eq!(tasks(&owner.all().await), ["Secret", "Visiteur"]);
    assert_eq!(tasks(&other.sync(json!({})).await), ["Visiteur"]);

    owner.link("account", "edit").await;
    assert_eq!(guest_sync(&server, &token, json!({})).await.0, StatusCode::UNAUTHORIZED);
    owner.ask(Method::DELETE, "/api/boards/b/link", json!(null)).await;
    assert_eq!(guest_sync(&server, &token, json!({})).await.0, StatusCode::NOT_FOUND);
    assert_ne!(owner.link("public", "read").await, token);
    owner.sync(json!({ "deletions": [{ "kind": "board", "uid": "b" }] })).await;
}

#[tokio::test]
async fn an_account_link_needs_a_login_then_adds_the_board() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let token = owner.link("account", "edit").await;
    let body = json!({ "token": token });
    assert_eq!(server.post("/api/shared", body.clone()).await.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(server.post("/api/shared/join", body.clone()).await.status(), StatusCode::UNAUTHORIZED);

    let mut other = Device::new(&server, OTHER).await;
    let (_, opened) = other.ask(Method::POST, "/api/shared", body.clone()).await;
    assert_eq!((&opened["logged_in"], &opened["joined"]), (&json!(true), &json!(false)));
    for _ in 0..2 {
        assert_eq!(other.ask(Method::POST, "/api/shared/join", body.clone()).await.0, StatusCode::OK);
    }
    assert_eq!(tasks(&other.sync(json!({})).await), ["Pain"]);
    owner.ask(Method::POST, "/api/shared/join", body).await;
    let (_, shares) = owner.ask(Method::GET, "/api/shares", json!(null)).await;
    assert_eq!(shares[0]["members"], json!([{ "email": OTHER, "role": "edit", "pending": false }]));
}

#[tokio::test]
async fn links_stop_when_their_owner_loses_access() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let token = owner.link("public", "read").await;
    server.state.db().execute("DELETE FROM allowed_emails WHERE email = ?1", [EMAIL]).unwrap();
    assert_eq!(guest_sync(&server, &token, json!({})).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_restore_does_not_bring_back_what_was_stopped() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let other = Device::new(&server, OTHER).await;
    owner.share(OTHER, json!("read")).await;
    let token = owner.link("public", "read").await;
    let file = server.dir.path().join("copie.db");
    maintenance::backup(server.dir.path(), &file).unwrap();
    owner.share(OTHER, json!(null)).await;
    owner.ask(Method::DELETE, "/api/boards/b/link", json!(null)).await;
    maintenance::restore(server.dir.path(), &file).unwrap();
    assert_eq!(guest_sync(&server, &token, json!({})).await.0, StatusCode::NOT_FOUND);
    assert_eq!(tasks(&other.all().await), Vec::<String>::new());
    assert_eq!(tasks(&owner.all().await), ["Pain", "Secret"]);
}

fn token_of(link: &Value) -> String {
    link["token"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn a_board_keeps_several_links_and_removes_one_at_a_time() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let (status, share) = owner.ask(Method::POST, "/api/boards/b/links",
        json!({ "access": "public", "role": "read" })).await;
    assert_eq!(status, StatusCode::OK, "{share}");
    let public = token_of(&share["links"][0]);
    let (_, share) = owner.ask(Method::POST, "/api/boards/b/links",
        json!({ "access": "account", "role": "edit" })).await;
    let links = share["links"].as_array().unwrap();
    assert_eq!(links.len(), 2);
    let account = token_of(&links[1]);
    assert_eq!((&links[1]["access"], &links[1]["role"]), (&json!("account"), &json!("edit")));
    assert_eq!(links[1]["url"], json!(format!("{}/#share={account}", server.url)));
    assert_eq!(token_of(&share["link"]), public);

    let path = format!("/api/boards/b/links/{public}");
    let (_, share) = owner.ask(Method::PUT, &path, json!({ "access": "public", "role": "edit" })).await;
    assert_eq!(share["links"][0]["role"], json!("edit"));
    assert_eq!(guest_sync(&server, &public, json!({})).await.0, StatusCode::OK);

    let (_, share) = owner.ask(Method::DELETE, &path, json!(null)).await;
    assert_eq!(share["links"].as_array().unwrap().len(), 1);
    assert_eq!(token_of(&share["links"][0]), account);
    assert_eq!(guest_sync(&server, &public, json!({})).await.0, StatusCode::NOT_FOUND);
    let (status, _) = owner.ask(Method::PUT, &path, json!({ "access": "public", "role": "read" })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let other = Device::new(&server, OTHER).await;
    let theirs = format!("/api/boards/b/links/{account}");
    assert_eq!(other.ask(Method::DELETE, &theirs, json!(null)).await.1["links"], json!([]));
    let (_, shares) = owner.ask(Method::GET, "/api/shares", json!(null)).await;
    assert_eq!(shares[0]["links"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn a_board_has_at_most_twenty_links() {
    let server = TestServer::start().await;
    let owner = owner(&server).await;
    let body = json!({ "access": "public", "role": "read" });
    for _ in 0..20 {
        assert_eq!(owner.ask(Method::POST, "/api/boards/b/links", body.clone()).await.0, StatusCode::OK);
    }
    let (status, error) = owner.ask(Method::POST, "/api/boards/b/links", body).await;
    assert_eq!((status, &error["error"]), (StatusCode::CONFLICT, &json!("too_many_links")));
}

#[tokio::test]
async fn the_search_finds_allowed_users_from_three_letters() {
    let server = TestServer::start().await;
    for email in ["autrui@exemple.fr", "au_tre@exemple.fr", "a1@exemple.fr", "a2@exemple.fr",
                  "a3@exemple.fr", "a4@exemple.fr", "a5@exemple.fr", "a6@exemple.fr"] {
        server.state.db().execute("INSERT INTO allowed_emails VALUES (?1, 0)", [email]).unwrap();
    }
    let owner = Device::new(&server, EMAIL).await;
    let search = async |typed: &str| {
        let path = format!("/api/users?q={}", typed.replace('%', "%25"));
        owner.ask(Method::GET, &path, json!(null)).await.1
    };
    assert_eq!(search("au").await, json!([]));
    assert_eq!(search(" AUT").await, json!(["autre@exemple.fr", "autrui@exemple.fr"]));
    assert_eq!(search("au_").await, json!(["au_tre@exemple.fr"]));
    assert_eq!(search("a%e").await, json!([]));
    assert_eq!(search("moi").await, json!([]));
    assert_eq!(search("che").await, json!([ADMIN]));
    assert_eq!(search("a@e").await, json!([]));
    assert_eq!(search("a1@").await, json!(["a1@exemple.fr"]));
    assert_eq!(search("exe").await, json!([]));
    let (status, _) = server.client.get(format!("{}/api/users?q=aut", server.url)).send().await
        .map(|answer| (answer.status(), ())).unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn the_search_gives_at_most_five_users() {
    let server = TestServer::start().await;
    for n in 0..8 {
        server.state.db().execute("INSERT INTO allowed_emails VALUES (?1, 0)", [format!("ami{n}@exemple.fr")]).unwrap();
    }
    let owner = Device::new(&server, EMAIL).await;
    let (_, found) = owner.ask(Method::GET, "/api/users?q=ami", json!(null)).await;
    assert_eq!(found.as_array().unwrap().len(), 5);
    assert_eq!(found[0], json!("ami0@exemple.fr"));
}
