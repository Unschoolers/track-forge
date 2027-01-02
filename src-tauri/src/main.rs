#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod lan;
mod desktop_update;
mod desktop_auth;
mod desktop_steam;

fn main() {
    tauri::Builder::default()
        .manage(desktop_steam::SteamRuntime::initialize())
        .manage(lan::LanManager::default())
        .invoke_handler(tauri::generate_handler![
            lan::lan_host,
            lan::lan_scan,
            lan::lan_connect,
            lan::lan_connect_direct,
            lan::lan_respond,
            lan::lan_lock,
            lan::lan_send,
            lan::lan_stop,
            lan::lan_diagnostics,
            desktop_update::desktop_download_update,
            desktop_steam::desktop_distribution,
            desktop_steam::desktop_steam_ready,
            desktop_steam::desktop_steam_ticket,
            desktop_steam::desktop_steam_release_ticket,
            desktop_steam::desktop_steam_authorization,
            desktop_auth::desktop_google_sign_in,
            desktop_auth::desktop_session_read,
            desktop_auth::desktop_session_write,
            desktop_auth::desktop_session_clear,
        ])
        .run(tauri::generate_context!())
        .expect("Wheeligans desktop application failed to start");
}
