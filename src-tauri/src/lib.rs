mod commands;
mod state;
pub mod logger;
mod scheduler;

use state::AppState;
use tauri::{Emitter, Manager};
use tracing_subscriber::EnvFilter;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Initialize logging
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            // Connection commands
            commands::connection::connect_to_server,
            commands::connection::test_connection,
            commands::connection::disconnect_from_server,
            commands::connection::get_connection_status,
            commands::connection::log_frontend_msg,
            // File operation commands
            commands::file_ops::list_directory,
            commands::file_ops::list_local_directory,
            commands::file_ops::create_directory,
            commands::file_ops::delete_entry,
            commands::file_ops::rename_entry,
            commands::file_ops::get_system_drives,
            commands::file_ops::set_permissions,
            commands::file_ops::read_file_content,
            commands::file_ops::read_file_binary,
            commands::file_ops::write_file_content,
            commands::file_ops::get_file_metadata,
            commands::file_ops::backup_revert_file,
            commands::file_ops::search_files,
            commands::file_ops::copy_local_files,
            commands::file_ops::download_url_to_path,
            // Transfer commands
            commands::transfer::upload_file,
            commands::transfer::download_file,
            commands::transfer::migrate_folders,
            commands::transfer::pause_transfer,
            commands::transfer::resume_transfer,
            commands::transfer::cancel_transfer,
            commands::transfer::set_transfer_speed_limit,
            commands::transfer::set_global_speed_limit,
            commands::transfer::export_transfer_audit_log,
            // Profile commands
            commands::profiles::save_profile,
            commands::profiles::list_profiles,
            commands::profiles::delete_profile,
            commands::profiles::update_profile,
            commands::profiles::duplicate_profile,
            commands::profiles::import_ssh_config,
            // Security commands
            commands::security::is_master_password_set,
            commands::security::setup_master_password,
            commands::security::unlock_credentials,
            commands::security::lock_credentials,
            commands::security::is_credentials_unlocked,
            // Settings commands
            commands::settings::get_app_info,
            commands::settings::save_setting,
            commands::settings::test_webhook_notification,
            commands::settings::get_setting,
            commands::settings::fetch_vault_profiles,
            commands::settings::toggle_devtools,
            // Queue XML commands
            commands::queue::export_queue_to_xml,
            commands::queue::import_queue_from_xml,
            // Scheduler commands
            commands::scheduler::list_sync_jobs,
            commands::scheduler::create_sync_job,
            commands::scheduler::delete_sync_job,
            commands::scheduler::toggle_sync_job,
            // Security sync commands
            commands::security_sync::export_encrypted_profiles,
            commands::security_sync::import_encrypted_profiles,
            commands::cloud_sync::upload_vault_sync,
            commands::cloud_sync::download_vault_sync,
            commands::ssh::execute_ssh_command,
            commands::ssh::execute_ssh_terminal_command,
            commands::ssh::get_ssh_history,
            commands::ssh::clear_ssh_history,
            commands::ssh::save_host_key,
            commands::ssh_pty::start_ssh_pty_session,
            commands::ssh_pty::start_local_pty_session,
            commands::ssh_pty::write_ssh_input,
            commands::ssh_pty::write_ssh_input_str,
            commands::ssh_pty::resize_ssh_pty,
            commands::ssh_pty::close_ssh_pty,
            commands::ssh_pty::execute_command_on_pty_session,
            commands::ssh_pty::upload_file_via_pty_session,
            commands::ssh_pty::append_to_transcript,
            commands::ssh_pty::list_serial_ports,
            commands::ssh_pty::select_log_file,
            commands::ssh_pty::get_pty_session_history,
            commands::tunnels::start_tunnel,
            commands::tunnels::stop_tunnel,
            commands::tunnels::list_tunnels,
            commands::collab::start_collab_host,
            commands::collab::join_collab_session,
            commands::collab::register_guest_split_pane,
            commands::collab::get_system_name,
            commands::collab::send_collab_msg,
            commands::git::get_git_status,
            commands::crypto::encrypt_file,
            commands::crypto::decrypt_file,
            commands::sync::compare_directories,
            commands::sync::get_unresolved_conflicts,
            commands::sync::resolve_conflict,
            commands::archive::compress_local,
            commands::archive::decompress_local,
            commands::archive::compress_remote,
            commands::archive::decompress_remote,
            commands::file_ops::search_file_contents,
            // Plugin commands
            commands::plugin::list_plugins,
            commands::plugin::load_plugin_script,
            commands::plugin::install_plugin,
            commands::plugin::delete_plugin,
            commands::plugin::toggle_plugin,
            commands::plugin::respond_plugin_request,
            commands::plugin::plugin_push_chunk,
            commands::plugin::plugin_close_stream,
            commands::plugin::select_and_install_plugin,
            close_splashscreen,
            get_cli_args,
            create_secondary_window,
        ])
        .setup(|app| {
            let app_handle = app.handle().clone();

            // Set up Plugin Bridge
            let bridge = std::sync::Arc::new(commands::plugin::TauriPluginBridge::new(app_handle.clone()));
            filepilot_core::provider::plugin::set_plugin_bridge(bridge);

            // Initialize database in background
            tauri::async_runtime::spawn(async move {
                emit_splash_status(&app_handle, 10, "Initializing native configuration...");

                let app_dir = app_handle
                    .path()
                    .app_data_dir()
                    .expect("Failed to get app data dir");
                let db_path = app_dir.join("filepilot.db");

                emit_splash_status(&app_handle, 30, "Connecting to database...");
                match filepilot_core::db::init_db(&db_path).await {
                    Ok(pool) => {
                        emit_splash_status(&app_handle, 60, "Running database migrations...");
                        let state = app_handle.state::<AppState>();
                        state.set_db(pool).await;
                        tracing::info!("Database initialized at {:?}", db_path);
                        
                        emit_splash_status(&app_handle, 80, "Starting background scheduler...");
                        let state_clone = state.inner().clone();
                        let handle_clone = app_handle.clone();
                        crate::scheduler::start_scheduler(state_clone, handle_clone);

                        emit_splash_status(&app_handle, 100, "Ready");
                    }
                    Err(e) => {
                        tracing::error!("Failed to initialize database: {}", e);
                        emit_splash_status(&app_handle, 100, "Database initialization failed!");
                    }
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn emit_splash_status(app_handle: &tauri::AppHandle, percent: u32, text: &str) {
    if let Some(splashscreen) = app_handle.get_webview_window("splashscreen") {
        let _ = splashscreen.emit("splash-status", serde_json::json!({
            "percent": percent,
            "text": text
        }));
    }
}

#[tauri::command]
async fn close_splashscreen(app_handle: tauri::AppHandle) {
    if let Some(splashscreen) = app_handle.get_webview_window("splashscreen") {
        let _ = splashscreen.close();
    }
    if let Some(main) = app_handle.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[tauri::command]
fn get_cli_args() -> Vec<String> {
    std::env::args().collect()
}

#[tauri::command]
async fn create_secondary_window(app_handle: tauri::AppHandle, label: String, tab_id: String) -> Result<(), String> {
    let url = format!("index.html?tabId={}", tab_id);
    let _window = tauri::WebviewWindowBuilder::new(
        &app_handle,
        &label,
        tauri::WebviewUrl::App(url.into())
    )
    .title("FilePilot Shell - Secondary Window")
    .inner_size(800.0, 600.0)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}
