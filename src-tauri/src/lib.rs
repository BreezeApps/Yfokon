// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
//
// Set WEBKIT_DISABLE_DMABUF_RENDERER on Linux; provide a no-op on other platforms.
#[cfg(target_os = "linux")]
fn set_webkit_env() {
    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
}

#[cfg(desktop)]
mod login_return;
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
            .manage(login_return::LoginReturn::default())
            .invoke_handler(tauri::generate_handler![
                login_return::listen_for_login,
                login_return::wait_for_login,
                login_return::stop_waiting_for_login,
            ])
            .setup(|app| Ok(window_position::restore_and_show(app.handle())?));
    }

    #[cfg(mobile)]
    {
        // yfokon:// brings the user back to the app after the login
        builder = builder.plugin(tauri_plugin_deep_link::init());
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
