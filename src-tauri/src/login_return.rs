//! At the end of a login, the browser comes back to the app through an address of this computer.
//! Nobody else can receive what it brings.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

use tauri::{Manager, State, WebviewWindow};

/// The request expires on the server at the same time.
const LIFE: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub struct LoginReturn {
    listener: Mutex<Option<TcpListener>>,
    /// Changes to stop the current wait.
    turn: Arc<AtomicU64>,
}

/// Returns the port that the browser must come back to.
#[tauri::command]
pub fn listen_for_login(state: State<LoginReturn>) -> Result<u16, String> {
    let open = || {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        Ok((listener.local_addr()?.port(), listener))
    };
    let (port, listener) = open().map_err(|e: std::io::Error| e.to_string())?;
    state.turn.fetch_add(1, Ordering::SeqCst);
    *state.listener.lock().unwrap() = Some(listener);
    Ok(port)
}

/// Waits for the browser, and returns the grant it brings for this login.
#[tauri::command]
pub async fn wait_for_login(window: WebviewWindow, id: String) -> Result<String, String> {
    let state = window.state::<LoginReturn>();
    let listener = state.listener.lock().unwrap().take().ok_or("not listening")?;
    let turn = state.turn.clone();
    let mine = turn.load(Ordering::SeqCst);
    let grant = tauri::async_runtime::spawn_blocking(move || {
        wait(&listener, &id, LIFE, || turn.load(Ordering::SeqCst) != mine)
    })
    .await
    .map_err(|e| e.to_string())?
    .ok_or("stopped")?;
    let _ = window.set_focus();
    Ok(grant)
}

#[tauri::command]
pub fn stop_waiting_for_login(state: State<LoginReturn>) {
    state.turn.fetch_add(1, Ordering::SeqCst);
    state.listener.lock().unwrap().take();
}

fn wait(
    listener: &TcpListener,
    id: &str,
    life: Duration,
    is_stopped: impl Fn() -> bool,
) -> Option<String> {
    let start = Instant::now();
    while start.elapsed() < life && !is_stopped() {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(grant) = answer(stream, id) {
                    return Some(grant);
                }
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
    None
}

/// Browsers also ask for other things, such as an icon: only the right request ends the wait.
fn answer(mut stream: TcpStream, id: &str) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut lines = BufReader::new(stream.try_clone().ok()?.take(16 * 1024)).lines();
    let request = lines.next()?.ok()?;
    let mut is_french = false;
    // Closing before reading everything would make some browsers show an error
    for line in lines.map_while(Result::ok).take_while(|line| !line.is_empty()) {
        is_french |= line.to_lowercase().starts_with("accept-language: fr");
    }
    let grant = read_grant(&request, id);
    let (status, text) = match (&grant, is_french) {
        (Some(_), true) => ("200 OK", "Vous êtes connecté. Vous pouvez fermer cette page."),
        (Some(_), false) => ("200 OK", "You are logged in. You can close this page."),
        (None, _) => ("404 Not Found", ""),
    };
    let body = format!(
        "<!DOCTYPE html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\
         <title>Yfokon</title><style>:root{{color-scheme:light dark}}body{{font:1.1rem/1.5 system-ui,\
         sans-serif;max-width:28rem;margin:12vh auto;padding:0 1.25rem}}</style><h1>Yfokon</h1><p>{text}</p>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    grant
}

/// From "GET /?id=...&grant=... HTTP/1.1".
fn read_grant(request: &str, id: &str) -> Option<String> {
    let query = request.strip_prefix("GET /?")?.split(' ').next()?;
    let get = |name: &str| {
        query.split('&').filter_map(|pair| pair.split_once('=')).find(|(key, _)| *key == name)
    };
    let grant = get("grant")?.1;
    let is_valid = !grant.is_empty() && grant.bytes().all(|byte| byte.is_ascii_hexdigit());
    (get("id")?.1 == id && is_valid).then(|| grant.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: x\r\nAccept-Language: fr-FR\r\n\r\n").unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        answer
    }

    #[test]
    fn only_the_right_login_ends_the_wait() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let waiting = std::thread::spawn(move || {
            wait(&listener, "a1", Duration::from_secs(20), || false)
        });
        for other in ["/favicon.ico", "/?id=b2&grant=ff", "/?id=a1&grant=", "/?id=a1&grant=<b>"] {
            assert!(ask(port, other).starts_with("HTTP/1.1 404"), "{other}");
        }
        assert!(ask(port, "/?id=a1&grant=c0ffee").contains("Vous êtes connecté"));
        assert_eq!(waiting.join().unwrap().as_deref(), Some("c0ffee"));
    }

    #[test]
    fn the_wait_can_be_stopped() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        assert_eq!(wait(&listener, "a1", LIFE, || true), None);
        assert_eq!(wait(&listener, "a1", Duration::ZERO, || false), None);
    }
}
