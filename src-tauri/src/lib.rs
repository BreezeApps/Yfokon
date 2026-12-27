// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
//
// Set WEBKIT_DISABLE_DMABUF_RENDERER on Linux; provide a no-op on other platforms.
#[cfg(target_os = "linux")]
fn set_webkit_env() {
    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
}

#[cfg(desktop)]
mod window_position;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    set_webkit_env();

    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        use tauri_plugin_window_state::StateFlags;

        // The window is created hidden: window_position places it, then shows it
        let flags = StateFlags::all() - StateFlags::POSITION - StateFlags::VISIBLE;
        builder = builder
            .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(flags).build())
            .plugin(window_position::plugin())
            .setup(|app| Ok(window_position::restore_and_show(app.handle())?));
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .run(tauri::generate_context!())
        .expect("error while running Tauri application");
}
