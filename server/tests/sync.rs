use rusqlite::Connection;
use serde_json::{Value, json};
use yfokon_server::{
    db,
    sync::{SyncError, SyncRequest, SyncResponse, merge},
};

const NOW: i64 = 1_000_000;

struct Server(Connection);

impl Server {
    fn new() -> Self {
        let conn = db::open_in_memory().unwrap();
        for id in ["a", "b"] {
            conn.execute(
                "INSERT INTO accounts (id, issuer, sub, email) VALUES (?1, 'sso', ?1, '')",
                [id],
            )
            .unwrap();
        }
        Server(conn)
    }

    fn send_as(&mut self, account: &str, body: Value) -> Result<SyncResponse, SyncError> {
        self.send_at(NOW, account, body)
    }

    fn send_at(
        &mut self,
        now: i64,
        account: &str,
        body: Value,
    ) -> Result<SyncResponse, SyncError> {
        let mut full = json!({ "protocol": 1, "epoch": "", "cursor": 0,
            "boards": [], "collections": [], "tasks": [], "deletions": [] });
        for (key, value) in body.as_object().unwrap() {
            full[key] = value.clone();
        }
        let request: SyncRequest = serde_json::from_value(full).unwrap();
        merge(&mut self.0, account, request, now)
    }

    fn send(&mut self, body: Value) -> SyncResponse {
        self.send_as("a", body).unwrap()
    }

    /// Everything the account holds, as a new device receives it.
    fn all(&mut self) -> SyncResponse {
        self.send(json!({}))
    }

    /// Board b, lists l1 and l2, task t in l1. Every date is 100.
    fn filled() -> Self {
        let mut server = Self::new();
        server.send(json!({
            "boards": [board("b", "Maison", 100)],
            "collections": [list("l1", "b", 100), list("l2", "b", 100)],
            "tasks": [task("t", "l1", json!({}))],
        }));
        server
    }
}

fn board(uid: &str, name: &str, at: i64) -> Value {
    json!({ "uid": uid, "name": name, "color": null, "created_at": 1, "content_at": at })
}

fn list(uid: &str, board: &str, at: i64) -> Value {
    json!({ "uid": uid, "board_uid": board, "names": uid, "color": null,
            "created_at": 1, "content_at": at })
}

fn task(uid: &str, list: &str, changes: Value) -> Value {
    let mut task = json!({ "uid": uid, "collection_uid": list, "task_order": 0, "names": "Pain",
        "descriptions": null, "due_date": null, "status": "pending",
        "created_at": 1, "content_at": 100, "status_at": 100, "position_at": 100 });
    for (key, value) in changes.as_object().unwrap() {
        task[key] = value.clone();
    }
    task
}

#[test]
fn a_new_device_receives_everything() {
    let all = Server::filled().all();
    assert_eq!((all.boards.len(), all.collections.len(), all.tasks.len()), (1, 2, 1));
    assert_eq!(all.tasks[0].names.as_deref(), Some("Pain"));
    assert!(all.cursor > 0 && !all.epoch.is_empty() && !all.reset);
}

#[test]
fn only_changes_since_the_cursor_come_back() {
    let mut server = Server::filled();
    let cursor = server.all().cursor;
    let nothing = server.send(json!({ "cursor": cursor }));
    assert!(nothing.boards.is_empty() && nothing.collections.is_empty() && nothing.tasks.is_empty());
    assert_eq!(nothing.cursor, cursor);

    server.send(json!({ "boards": [board("b", "Travail", 200)] }));
    let after = server.send(json!({ "cursor": cursor }));
    assert_eq!(after.boards[0].name, "Travail");
    assert!(after.tasks.is_empty());
}

#[test]
fn a_new_title_and_a_check_are_both_kept() {
    let mut server = Server::filled();
    server.send(json!({ "tasks": [task("t", "l1", json!({ "names": "Pain complet", "content_at": 200 }))] }));
    server.send(json!({ "tasks": [task("t", "l1", json!({ "status": "done", "status_at": 150 }))] }));
    let task = &server.all().tasks[0];
    assert_eq!(task.names.as_deref(), Some("Pain complet"));
    assert_eq!(task.status, "done");
}

#[test]
fn reordering_later_does_not_uncheck() {
    let mut server = Server::filled();
    server.send(json!({ "tasks": [task("t", "l1", json!({ "status": "done", "status_at": 150 }))] }));
    server.send(json!({ "tasks": [task("t", "l1", json!({ "task_order": 4, "position_at": 300 }))] }));
    let task = &server.all().tasks[0];
    assert_eq!((task.status.as_str(), task.task_order), ("done", 4));
}

#[test]
fn the_most_recent_change_wins_whatever_the_order() {
    let mut server = Server::filled();
    server.send(json!({ "boards": [board("b", "Recent", 300)] }));
    server.send(json!({ "boards": [board("b", "Ancien", 200)] }));
    assert_eq!(server.all().boards[0].name, "Recent");
}

#[test]
fn on_equal_dates_the_server_value_stays_and_is_sent_back() {
    let mut server = Server::filled();
    let cursor = server.all().cursor;
    let answer = server.send(json!({ "cursor": cursor, "boards": [board("b", "Autre", 100)] }));
    assert_eq!(answer.boards[0].name, "Maison");
}

#[test]
fn a_deletion_wins_over_a_later_change() {
    let mut server = Server::filled();
    let cursor = server.all().cursor;
    server.send(json!({ "deletions": [{ "kind": "task", "uid": "t" }] }));
    let answer = server.send(json!({ "cursor": cursor,
        "tasks": [task("t", "l1", json!({ "names": "Encore", "content_at": 900 }))] }));
    assert!(answer.tasks.is_empty());
    assert_eq!(answer.deletions.len(), 1);
    assert_eq!((answer.deletions[0].kind.as_str(), answer.deletions[0].uid.as_str()), ("task", "t"));
    assert!(server.all().tasks.is_empty());
}

#[test]
fn a_deleted_item_keeps_no_content() {
    let mut server = Server::filled();
    server.send(json!({ "deletions": [{ "kind": "board", "uid": "b" }] }));
    let left: i64 = server.0.query_row(
        "SELECT (SELECT COUNT(*) FROM boards WHERE name <> '') +
                (SELECT COUNT(*) FROM collections WHERE names <> '') +
                (SELECT COUNT(*) FROM tasks WHERE names IS NOT NULL)", [], |row| row.get(0)).unwrap();
    assert_eq!(left, 0);
}

#[test]
fn deleting_a_board_deletes_its_lists_and_tasks_everywhere() {
    let mut server = Server::filled();
    let cursor = server.all().cursor;
    server.send(json!({ "deletions": [{ "kind": "board", "uid": "b" }] }));
    assert_eq!(server.send(json!({ "cursor": cursor })).deletions.len(), 4);
}

#[test]
fn a_task_already_moved_survives_the_deletion_of_its_old_list() {
    let mut server = Server::filled();
    server.send(json!({ "tasks": [task("t", "l2", json!({ "position_at": 200 }))] }));
    server.send(json!({ "deletions": [{ "kind": "collection", "uid": "l1" }] }));
    let all = server.all();
    assert_eq!((all.collections.len(), all.tasks.len()), (1, 1));
}

#[test]
fn a_task_moved_in_the_same_request_as_the_deletion_survives() {
    let mut server = Server::filled();
    server.send(json!({
        "tasks": [task("t", "l2", json!({ "position_at": 200 }))],
        "deletions": [{ "kind": "collection", "uid": "l1" }] }));
    assert_eq!(server.all().tasks[0].collection_uid, "l2");
}

#[test]
fn what_is_sent_into_a_deleted_parent_is_deleted() {
    let mut server = Server::filled();
    server.send(json!({ "deletions": [{ "kind": "collection", "uid": "l1" }] }));
    let answer = server.send(json!({ "tasks": [task("new", "l1", json!({}))] }));
    assert!(answer.tasks.is_empty());
    assert!(answer.deletions.iter().any(|d| d.uid == "new"));
}

#[test]
fn a_clock_in_the_future_is_brought_back_to_now() {
    let mut server = Server::filled();
    server.send(json!({ "boards": [board("b", "Futur", NOW * 5)] }));
    let all = server.all();
    assert_eq!((all.boards[0].name.as_str(), all.boards[0].content_at), ("Futur", NOW));
}

#[test]
fn sending_twice_changes_nothing() {
    let mut server = Server::filled();
    let request = json!({
        "tasks": [task("t", "l1", json!({ "status": "done", "status_at": 200 }))],
        "deletions": [{ "kind": "collection", "uid": "l2" }] });
    let first = server.send(request.clone());
    let second = server.send(request);
    assert_eq!(first.cursor, second.cursor);
}

#[test]
fn accounts_never_see_each_other() {
    let mut server = Server::filled();
    assert!(server.send_as("b", json!({})).unwrap().boards.is_empty());
    server.send_as("b", json!({ "deletions": [{ "kind": "board", "uid": "b" }] })).unwrap();
    server.send_as("b", json!({ "boards": [board("b", "A moi", 900)] })).unwrap();
    assert_eq!(server.all().boards[0].name, "Maison");
    // The list of another account is not a valid parent
    assert!(matches!(
        server.send_as("b", json!({ "tasks": [task("x", "l1", json!({}))] })),
        Err(SyncError::Invalid(_))
    ));
}

#[test]
fn another_history_asks_for_a_full_sync_and_changes_nothing() {
    let mut server = Server::filled();
    let all = server.all();
    for body in [
        json!({ "epoch": "autre", "cursor": 1, "boards": [board("b", "Non", 900)] }),
        json!({ "epoch": all.epoch, "cursor": all.cursor + 1, "boards": [board("b", "Non", 900)] }),
        // Its list is unknown here: the device believes that the server has it
        json!({ "epoch": all.epoch, "cursor": 1, "tasks": [task("x", "inconnue", json!({}))] }),
    ] {
        let answer = server.send(body);
        assert!(answer.reset);
        assert_eq!(answer.epoch, all.epoch);
    }
    assert_eq!(server.all().boards[0].name, "Maison");
}

#[test]
fn another_protocol_is_refused() {
    assert!(matches!(
        Server::new().send_as("a", json!({ "protocol": 2 })),
        Err(SyncError::Protocol)
    ));
}

#[test]
fn invalid_values_are_refused_and_nothing_is_saved() {
    let mut server = Server::new();
    for bad in [
        json!({ "boards": [board("ok", "Ok", 1), board("", "Vide", 1)] }),
        json!({ "boards": [board("ok", "Ok", 1), board(&"x".repeat(65), "Long", 1)] }),
        json!({ "boards": [board("b", "B", 1)], "collections": [list("l", "b", 1)],
                "tasks": [task("t", "l", json!({ "status": "peut-etre" }))] }),
        json!({ "deletions": [{ "kind": "compte", "uid": "a" }] }),
    ] {
        assert!(matches!(server.send_as("a", bad), Err(SyncError::Invalid(_))));
    }
    assert!(server.all().boards.is_empty());
}

#[test]
fn hundreds_of_tasks_can_be_sent_at_once() {
    let mut server = Server::filled();
    let tasks: Vec<Value> = (0..2000).map(|i| task(&format!("t{i}"), "l1", json!({}))).collect();
    server.send(json!({ "tasks": tasks }));
    assert_eq!(server.all().tasks.len(), 2001);
}

#[test]
fn edits_are_kept_when_the_clock_of_the_server_goes_back() {
    let mut server = Server::filled();
    let boot = 10;
    let edits = json!({
        "boards": [board("b", "Travail", 200)],
        "collections": [{ "uid": "l1", "board_uid": "b", "names": "Courses", "color": null,
                          "created_at": 1, "content_at": 200 }],
        "tasks": [task("t", "l2", json!({ "names": "Lait", "status": "done",
            "content_at": 200, "status_at": 200, "position_at": 200 }))],
    });
    let answer = server.send_at(boot, "a", edits).unwrap();
    assert_eq!(answer.boards[0].name, "Travail");
    assert_eq!(answer.collections[0].names, "Courses");
    let task_ = &answer.tasks[0];
    assert_eq!(
        (task_.names.as_deref(), task_.status.as_str(), task_.collection_uid.as_str()),
        (Some("Lait"), "done", "l2")
    );
    // An older edit still loses
    let old = json!({ "boards": [board("b", "Ancien", 50)] });
    assert_eq!(server.send_at(boot, "a", old).unwrap().boards[0].name, "Travail");
}
