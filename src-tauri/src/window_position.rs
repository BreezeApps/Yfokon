use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, Runtime, WebviewWindow, WindowEvent};

const FILE: &str = "window-position.json";
const WINDOW: &str = "main";

const SETTLED: Duration = Duration::from_millis(500);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Position {
    x: i32,
    y: i32,
}

#[derive(Default)]
struct Tracker {
    kept: Option<Position>,
    latest: Option<(Position, Instant)>,
}

impl Tracker {
    fn moved(&mut self, position: Position, now: Instant) {
        match self.latest {
            Some((latest, _)) if latest == position => return,
            Some((latest, since)) if now.duration_since(since) >= SETTLED => self.kept = Some(latest),
            _ => {}
        }
        self.latest = Some((position, now));
    }

    fn discard_latest(&mut self) {
        self.latest = None;
    }

    fn position(&self) -> Option<Position> {
        self.latest.map(|(position, _)| position).or(self.kept)
    }
}

fn reachable(window: Position, width: u32, screen: Position, size: PhysicalSize<u32>) -> bool {
    const MARGIN: i32 = 50;
    let right = window.x + width as i32;
    right.min(screen.x + size.width as i32) - window.x.max(screen.x) >= MARGIN
        && window.y >= screen.y
        && window.y + MARGIN <= screen.y + size.height as i32
}

fn is_normal<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    !window.is_maximized().unwrap_or(false)
        && !window.is_minimized().unwrap_or(false)
        && !window.is_fullscreen().unwrap_or(false)
}

fn load<R: Runtime>(app: &AppHandle<R>) -> Option<Position> {
    let file = app.path().app_config_dir().ok()?.join(FILE);
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

fn save<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    let Some(position) = app.state::<Mutex<Tracker>>().lock().unwrap().position() else {
        return Ok(());
    };
    let folder = app.path().app_config_dir()?;
    std::fs::create_dir_all(&folder)?;
    std::fs::write(folder.join(FILE), serde_json::to_vec(&position)?)?;
    Ok(())
}

pub fn restore_and_show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(WINDOW) else {
        return Ok(());
    };
    if let Some(position) = load(app) {
        let width = window.inner_size()?.width;
        let on_a_screen = window.available_monitors()?.iter().any(|screen| {
            let corner = Position { x: screen.position().x, y: screen.position().y };
            reachable(position, width, corner, *screen.size())
        });
        if on_a_screen {
            window.set_position(PhysicalPosition::new(position.x, position.y))?;
            app.state::<Mutex<Tracker>>().lock().unwrap().kept = Some(position);
        }
    }
    window.show()?;
    window.set_focus()
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("window-position")
        .setup(|app, _| {
            app.manage(Mutex::new(Tracker::default()));
            Ok(())
        })
        .on_event(|app, event| match event {
            RunEvent::WindowEvent { label, event, .. } if label == WINDOW => {
                let Some(window) = app.get_webview_window(WINDOW) else {
                    return;
                };
                let tracker = app.state::<Mutex<Tracker>>();
                match event {
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. }
                        if !is_normal(&window) =>
                    {
                        tracker.lock().unwrap().discard_latest()
                    }
                    WindowEvent::Moved(position) if window.is_visible().unwrap_or(false) => tracker
                        .lock()
                        .unwrap()
                        .moved(Position { x: position.x, y: position.y }, Instant::now()),
                    _ => {}
                }
            }
            RunEvent::Exit => {
                if let Err(e) = save(app) {
                    eprintln!("Failed to save the window position: {e}");
                }
            }
            _ => {}
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: Position = Position { x: 300, y: 200 };
    const B: Position = Position { x: 900, y: 50 };
    const CORNER: Position = Position { x: 0, y: 0 };

    fn after(start: Instant, ms: u64) -> Instant {
        start + Duration::from_millis(ms)
    }

    #[test]
    fn keeps_the_last_position() {
        let (mut tracker, start) = (Tracker::default(), Instant::now());
        assert_eq!(tracker.position(), None);
        tracker.moved(A, start);
        tracker.moved(B, after(start, 10));
        assert_eq!(tracker.position(), Some(B));
    }

    #[test]
    fn maximizing_does_not_replace_the_position() {
        let (mut tracker, start) = (Tracker::default(), Instant::now());
        tracker.moved(A, start);
        tracker.moved(CORNER, after(start, 2000));
        tracker.moved(CORNER, after(start, 2010));
        tracker.discard_latest();
        assert_eq!(tracker.position(), Some(A));
    }

    #[test]
    fn a_window_closed_maximized_twice_keeps_its_position() {
        let mut tracker = Tracker { kept: Some(A), latest: None };
        tracker.moved(CORNER, Instant::now());
        tracker.discard_latest();
        assert_eq!(tracker.position(), Some(A));
    }

    #[test]
    fn a_window_must_stay_reachable() {
        let size = PhysicalSize::new(1920, 1080);
        let second = Position { x: 1920, y: 0 };
        assert!(reachable(A, 800, CORNER, size));
        assert!(reachable(Position { x: -700, y: 0 }, 800, CORNER, size));
        assert!(reachable(Position { x: 2480, y: 201 }, 800, second, size));
        assert!(!reachable(Position { x: 2480, y: 201 }, 800, CORNER, size));
        assert!(!reachable(Position { x: 100, y: 1070 }, 800, CORNER, size));
        assert!(!reachable(Position { x: 100, y: -40 }, 800, CORNER, size));
    }
}
