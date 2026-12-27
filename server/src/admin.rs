//! The administration page: people, storage and useless statistics. It never shows what tasks say.
//! Only in French, whatever the browser asks for.

use std::sync::Arc;

use axum::{
    Form,
    extract::{FromRequestParts, Path, State},
    http::{HeaderMap, StatusCode, header, request::Parts},
    response::{IntoResponse, Redirect, Response},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;

use crate::{
    AppState,
    error::ApiError,
    maintenance, now_ms,
    pages::{self, escape},
    random_token,
    session::Credential,
    sharing,
};

const MINUTE: i64 = 60 * 1000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

/// Asking for it in a handler keeps everybody else out.
pub struct Admin;

impl FromRequestParts<Arc<AppState>> for Admin {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Response> {
        match Credential::from_request_parts(parts, state).await {
            // The token of a stolen device must not give the whole server
            Ok(credential)
                if credential.is_session && state.config.is_admin(&credential.email) =>
            {
                Ok(Self)
            }
            Err(error) if error.0 == StatusCode::UNAUTHORIZED => {
                Err(Redirect::to("/auth/login?admin=1").into_response())
            }
            Err(error) if error.0 != StatusCode::FORBIDDEN => Err(error.into_response()),
            _ => Err(pages::page(
                StatusCode::FORBIDDEN,
                "<p>Cette page est réservée à l'administrateur du serveur.</p>",
            )),
        }
    }
}

fn size(bytes: i64) -> String {
    let units = ["o", "Ko", "Mo", "Go"];
    let (mut value, mut unit) = (bytes as f64, 0);
    while value >= 1024.0 && unit < units.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    let digits = usize::from(unit > 0 && value < 10.0);
    format!("{} {}", format!("{value:.digits$}").replace('.', ","), units[unit])
}

fn ago(at: Option<i64>) -> String {
    let Some(at) = at else {
        return "aucun appareil connecté".into();
    };
    let elapsed = now_ms() - at;
    match elapsed {
        ..MINUTE => "à l'instant".into(),
        MINUTE..HOUR => format!("il y a {} min", elapsed / MINUTE),
        HOUR..DAY => format!("il y a {} h", elapsed / HOUR),
        _ => format!("il y a {} j", elapsed / DAY),
    }
}

fn count_tasks(count: i64) -> String {
    format!("{count} tâche{}", if count > 1 { "s" } else { "" })
}

fn problem(status: StatusCode, text: &str) -> Response {
    pages::page(status, &format!(r#"<p>{text}</p><p><a href="/admin">Retour</a></p>"#))
}

fn unknown() -> Response {
    problem(StatusCode::NOT_FOUND, "Introuvable : déjà supprimé ?")
}

struct Person {
    id: String,
    email: String,
    last_used_at: Option<i64>,
    tasks: i64,
    /// Bytes of text, without what the database adds around.
    size: i64,
}

const PEOPLE: &str = "SELECT id, email,
  (SELECT max(last_used_at) FROM credentials WHERE account_id = accounts.id),
  (SELECT count(*) FROM tasks WHERE account_id = accounts.id AND deleted = 0),
  (SELECT coalesce(sum(octet_length(name)), 0) FROM boards WHERE account_id = accounts.id)
  + (SELECT coalesce(sum(octet_length(names)), 0) FROM collections WHERE account_id = accounts.id)
  + (SELECT coalesce(sum(coalesce(octet_length(names), 0) + coalesce(octet_length(descriptions), 0)), 0)
     FROM tasks WHERE account_id = accounts.id)
  FROM accounts";

fn person(row: &rusqlite::Row) -> rusqlite::Result<Person> {
    Ok(Person {
        id: row.get(0)?,
        email: row.get(1)?,
        last_used_at: row.get(2)?,
        tasks: row.get(3)?,
        size: row.get(4)?,
    })
}

pub async fn home(_: Admin, State(state): State<Arc<AppState>>) -> Result<Response, ApiError> {
    let db = state.db();
    let body = format!(
        "<main class=\"wide\"><p>{}</p>{}{}{}</main>",
        "Administration du serveur",
        people(&db, &state)?,
        storage(&db)?,
        statistics(&db)?,
    );
    Ok(pages::page(StatusCode::OK, &body))
}

fn people(db: &Connection, state: &AppState) -> rusqlite::Result<String> {
    let people: Vec<Person> = db
        .prepare(&format!("{PEOPLE} ORDER BY email, id"))?
        .query_map([], person)?
        .collect::<Result<_, _>>()?;
    let allowed: Vec<String> = db
        .prepare("SELECT email FROM allowed_emails ORDER BY email")?
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;

    let mut items = String::new();
    for person in &people {
        let details =
            [ago(person.last_used_at), count_tasks(person.tasks), size(person.size)];
        let manage = format!(
            r#"<a href="/admin/accounts/{}">{}</a>"#,
            person.id,
            "Gérer"
        );
        items += &item(state, &allowed, &person.email, &details.join(" · "), &manage);
    }
    // Those who have never logged in
    let mut waiting: Vec<&String> = (state.config.admin_emails.iter())
        .chain(&allowed)
        .filter(|email| !people.iter().any(|person| person.email.to_lowercase() == **email))
        .collect();
    waiting.sort();
    waiting.dedup();
    for email in waiting {
        items += &item(state, &allowed, email, "jamais connecté", "");
    }
    Ok(format!(
        r#"<h2>{title}</h2><ul>{items}</ul>
<form method="post" action="/admin/allow" class="row">
<input type="email" name="email" required aria-label="{label}" placeholder="{label}">
<button>{allow}</button>
</form>"#,
        title = "Personnes",
        label = "Adresse e-mail",
        allow = "Autoriser",
    ))
}

fn item(
    state: &AppState,
    allowed: &[String],
    email: &str,
    details: &str,
    manage: &str,
) -> String {
    let button = |action: &str, class: &str, text: &str| {
        format!(
            r#"<form method="post" action="/admin/{action}"><input type="hidden" name="email" value="{}"><button class="{class}">{text}</button></form>"#,
            escape(email)
        )
    };
    let (note, button) = if state.config.is_admin(email) {
        (" (admin)", String::new())
    } else if allowed.contains(&email.to_lowercase()) {
        ("", button("disallow", "quiet", "Retirer l'accès"))
    } else {
        (
            " (accès retiré)",
            button("allow", "quiet", "Autoriser"),
        )
    };
    format!(
        "<li><div><strong>{}</strong><small>{note}<br>{details}</small></div>{manage}{button}</li>",
        escape(email)
    )
}

fn storage(db: &Connection) -> rusqlite::Result<String> {
    let pragma =
        |name: &str| db.pragma_query_value(None, name, |row| row.get::<_, i64>(0));
    let page = pragma("page_size")?;
    Ok(format!(
        r#"<h2>{title}</h2>
<dl><dt>{base}</dt><dd>{size}</dd><dt>{free}</dt><dd>{free_size}</dd></dl>
<div class="row">
<form method="post" action="/admin/compact"><button class="quiet">{compact}</button></form>
<form method="post" action="/admin/backup"><button class="quiet">{backup}</button></form>
</div>
<small>{warning}</small>"#,
        title = "Stockage",
        base = "Base de données",
        size = size(pragma("page_count")? * page),
        free = "Récupérable",
        free_size = size(pragma("freelist_count")? * page),
        compact = "Compacter",
        backup = "Télécharger une sauvegarde",
        warning = "La sauvegarde contient les tâches de tout le monde, sans chiffrement.",
    ))
}

fn statistics(db: &Connection) -> rusqlite::Result<String> {
    let title = "Statistiques inutiles";
    let (total, done, oldest, longest): (i64, i64, Option<i64>, Option<i64>) = db.query_row(
        "SELECT count(*), count(*) FILTER (WHERE status = 'done'),
           min(created_at) FILTER (WHERE status = 'pending' AND created_at > 0),
           max(length(names))
         FROM tasks WHERE deleted = 0",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )?;
    if total == 0 {
        let empty = "Pas encore de tâche.";
        return Ok(format!("<h2>{title}</h2><p>{empty}</p>"));
    }
    // When tasks are the most often done: the hour, or the day of the week
    let favorite = |format: &str| {
        db.query_row(
            "SELECT CAST(strftime(?1, status_at / 1000, 'unixepoch', 'localtime') AS INTEGER) AS time
             FROM tasks WHERE deleted = 0 AND status = 'done' AND status_at > 0
             GROUP BY time ORDER BY count(*) DESC, time LIMIT 1",
            [format],
            |row| row.get::<_, u8>(0),
        )
        .optional()
    };
    let percent = done * 100 / total;
    let mut lines = vec![(
        "Tâches terminées",
        format!("{done} ({percent} %)"),
    )];
    if let (Some(hour), Some(day)) = (favorite("%H")?, favorite("%w")?) {
        let days =
            ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
        lines.push(("Heure de pointe", format!("{hour} h")));
        lines.push(("Jour le plus productif", days[usize::from(day)].into()));
    }
    if let Some(oldest) = oldest {
        let days = (now_ms() - oldest).max(0) / DAY;
        let plural = if days == 1 { "" } else { "s" };
        lines.push((
            "Plus vieille tâche en attente",
            format!("{days} {}{plural}", "jour"),
        ));
    }
    lines.push((
        "Titre le plus long",
        format!("{} {}", longest.unwrap_or(0), "caractères"),
    ));
    let lines: String =
        lines.iter().map(|(name, value)| format!("<dt>{name}</dt><dd>{value}</dd>")).collect();
    Ok(format!("<h2>{title}</h2><dl>{lines}</dl>"))
}

#[derive(Deserialize)]
pub struct Email {
    email: String,
}

pub async fn allow(
    _: Admin,
    State(state): State<Arc<AppState>>,
    Form(form): Form<Email>,
) -> Result<Response, ApiError> {
    let email = form.email.trim().to_lowercase();
    let is_valid = email.len() <= 254
        && !email.contains(|c: char| c.is_whitespace() || c.is_control() || c == ',')
        && email.split_once('@').is_some_and(|(name, domain)| {
            !name.is_empty() && !domain.is_empty() && !domain.contains('@')
        });
    if !is_valid {
        return Ok(problem(StatusCode::BAD_REQUEST, "Cette adresse e-mail n'est pas valable."));
    }
    if !state.config.is_admin(&email) {
        state.db().execute(
            "INSERT OR IGNORE INTO allowed_emails (email, added_at) VALUES (?1, ?2)",
            params![email, now_ms()],
        )?;
    }
    Ok(Redirect::to("/admin").into_response())
}

pub async fn disallow(
    _: Admin,
    State(state): State<Arc<AppState>>,
    Form(form): Form<Email>,
) -> Result<Redirect, ApiError> {
    state
        .db()
        .execute("DELETE FROM allowed_emails WHERE email = ?1", [form.email.trim().to_lowercase()])?;
    Ok(Redirect::to("/admin"))
}

pub async fn account(
    _: Admin,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let db = state.db();
    let found = db.query_row(&format!("{PEOPLE} WHERE id = ?1"), [&id], person).optional()?;
    let Some(person) = found else {
        return Ok(unknown());
    };
    let devices: String = db
        .prepare(
            "SELECT id, kind, name, last_used_at FROM credentials
             WHERE account_id = ?1 AND (expires_at IS NULL OR expires_at > ?2)
             ORDER BY last_used_at DESC, id",
        )?
        .query_map(params![id, now_ms()], |row| {
            let kind: String = row.get(1)?;
            let name: String = row.get(2)?;
            let name = if kind == "session" { "Navigateur" } else { &name };
            Ok(format!(
                r#"<li><div><strong>{name}</strong><br><small>{used}</small></div>
<form method="post" action="/admin/accounts/{account}/revoke"><input type="hidden" name="id" value="{id}"><button class="quiet">{revoke}</button></form></li>"#,
                name = escape(name),
                used = ago(Some(row.get(3)?)),
                account = person.id,
                id = row.get::<_, String>(0)?,
                revoke = "Déconnecter",
            ))
        })?
        .collect::<Result<_, _>>()?;
    let devices = if devices.is_empty() {
        format!("<p>{}</p>", ago(None))
    } else {
        format!("<ul>{devices}</ul>")
    };
    let body = format!(
        r#"<main class="wide"><p><a href="/admin">{back}</a></p>
<p><strong>{email}</strong><br><small>{tasks} · {size}</small></p>
<h2>{devices_title}</h2>{devices}
<h2>{delete_title}</h2>
<p>{explanation}</p>
<form method="post" action="/admin/accounts/{id}/delete">
<p><label><input type="checkbox" name="confirm" value="yes" required> {confirm}</label></p>
<button class="danger">{delete}</button>
</form></main>"#,
        back = "← Administration",
        email = escape(&person.email),
        tasks = count_tasks(person.tasks),
        size = size(person.size),
        devices_title = "Appareils et navigateurs",
        delete_title = "Supprimer le compte",
        explanation = "Toutes ses tâches sont effacées du serveur et ses appareils sont déconnectés. Les tâches déjà présentes sur ses appareils y restent. Si son adresse est toujours autorisée, cette personne peut se reconnecter avec un compte vide.",
        id = person.id,
        confirm = "Je confirme, c'est définitif",
        delete = "Supprimer le compte",
    );
    Ok(pages::page(StatusCode::OK, &body))
}

#[derive(Deserialize)]
pub struct CredentialId {
    id: String,
}

pub async fn revoke(
    _: Admin,
    State(state): State<Arc<AppState>>,
    Path(account): Path<String>,
    Form(form): Form<CredentialId>,
) -> Result<Response, ApiError> {
    let deleted = state
        .db()
        .execute("DELETE FROM credentials WHERE id = ?1 AND account_id = ?2", [&form.id, &account])?;
    if deleted == 0 {
        return Ok(unknown());
    }
    Ok(Redirect::to(&format!("/admin/accounts/{account}")).into_response())
}

#[derive(Deserialize)]
pub struct Confirmation {
    confirm: Option<String>,
}

pub async fn delete(
    _: Admin,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Form(form): Form<Confirmation>,
) -> Result<Response, ApiError> {
    if form.confirm.as_deref() != Some("yes") {
        return Ok(problem(StatusCode::BAD_REQUEST, "Cochez la case pour confirmer la suppression."));
    }
    // Everything else goes with the account
    let mut db = state.db();
    let tx = db.transaction()?;
    sharing::forget_owner(&tx, &id)?;
    let deleted = tx.execute("DELETE FROM accounts WHERE id = ?1", [&id])?;
    tx.commit()?;
    if deleted == 0 {
        return Ok(unknown());
    }
    Ok(Redirect::to("/admin").into_response())
}

pub async fn compact(_: Admin, State(state): State<Arc<AppState>>) -> Result<Redirect, ApiError> {
    // In memory: the Docker image has no folder for temporary files
    blocking(move || {
        state
            .db()
            .execute_batch(
                "PRAGMA temp_store = MEMORY; VACUUM; PRAGMA wal_checkpoint(TRUNCATE);",
            )
            .map_err(|error| error.to_string())
    })
    .await?;
    Ok(Redirect::to("/admin"))
}

pub async fn backup(
    _: Admin,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let day: String =
        state.db().query_row("SELECT date('now', 'localtime')", [], |row| row.get(0))?;
    let content = blocking(move || {
        let dir = &state.config.data_dir;
        let file = dir.join(format!("download-{}.db", random_token()));
        let content = maintenance::backup(dir, &file)
            .and_then(|()| std::fs::read(&file).map_err(|error| error.to_string()));
        let _ = std::fs::remove_file(&file);
        content
    })
    .await?;
    let name = format!("attachment; filename=\"yfokon-{day}.db\"");
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "application/vnd.sqlite3".parse().expect("valid"));
    headers.insert(header::CONTENT_DISPOSITION, name.parse().expect("a date is valid"));
    Ok((headers, content))
}

/// Long work on the database, away from the threads that answer requests.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, ApiError> {
    let result = tokio::task::spawn_blocking(work).await.map_err(|error| error.to_string());
    result.flatten().map_err(|error| {
        tracing::error!("Administration: {error}");
        ApiError(StatusCode::INTERNAL_SERVER_ERROR, "internal")
    })
}
