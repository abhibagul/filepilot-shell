use std::fs;
use std::path::{Path, PathBuf};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, Emitter};
use async_trait::async_trait;

use crate::state::AppState;
use filepilot_core::provider::plugin::{PluginBridge, push_stream_chunk, close_stream};

// ── Tauri Plugin Bridge ────────────────────────────────────────────────

pub struct TauriPluginBridge {
    app_handle: AppHandle,
}

impl TauriPluginBridge {
    pub fn new(app_handle: AppHandle) -> Self {
        Self { app_handle }
    }
}

#[async_trait]
impl PluginBridge for TauriPluginBridge {
    async fn send_request(
        &self,
        plugin_id: &str,
        method: &str,
        params: Value,
    ) -> Result<Value, String> {
        let request_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();

        // Register the pending response channel
        let state = self.app_handle.state::<AppState>();
        {
            let mut reqs = state.plugin_requests.lock().await;
            reqs.insert(request_id.clone(), tx);
        }

        // Emit IPC request event to frontend
        #[derive(serde::Serialize, Clone)]
        struct PluginRequestPayload {
            request_id: String,
            plugin_id: String,
            method: String,
            params: Value,
        }

        self.app_handle
            .emit(
                "plugin_request",
                PluginRequestPayload {
                    request_id: request_id.clone(),
                    plugin_id: plugin_id.to_string(),
                    method: method.to_string(),
                    params,
                },
            )
            .map_err(|e| format!("Failed to emit Tauri event: {}", e))?;

        // Await the response from the frontend
        match rx.await {
            Ok(Ok(val)) => Ok(val),
            Ok(Err(err)) => Err(err),
            Err(_) => Err("Request timed out or was cancelled".to_string()),
        }
    }
}

// ── Helper: Get Plugins Directory ──────────────────────────────────────

fn get_plugins_dir(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get App Data dir: {}", e))?;
    let plugins_dir = app_dir.join("plugins");
    if !plugins_dir.exists() {
        fs::create_dir_all(&plugins_dir)
            .map_err(|e| format!("Failed to create plugins dir: {}", e))?;
    }
    Ok(plugins_dir)
}

// ── Helper: Recursive Directory Copy ────────────────────────────────────

fn copy_dir_all(src: impl AsRef<Path>, dst: impl AsRef<Path>) -> std::io::Result<()> {
    fs::create_dir_all(&dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_all(entry.path(), dst.as_ref().join(entry.file_name()))?;
        } else {
            fs::copy(entry.path(), dst.as_ref().join(entry.file_name()))?;
        }
    }
    Ok(())
}

// ── Tauri Commands ─────────────────────────────────────────────────────

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct PluginDetails {
    pub manifest: Value,
    pub enabled: bool,
}

/// List all plugins in app data directory.
#[tauri::command]
pub async fn list_plugins(
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<PluginDetails>, String> {
    let plugins_dir = get_plugins_dir(&app_handle)?;
    let mut list = Vec::new();

    // Load disabled list from DB
    let pool = state.get_db().await?;
    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'disabled_plugins'")
        .fetch_optional(&pool)
        .await
        .map_err(|e| e.to_string())?;
        
    let disabled_ids: Vec<String> = if let Some((json_str,)) = row {
        serde_json::from_str(&json_str).unwrap_or_default()
    } else {
        Vec::new()
    };

    if let Ok(entries) = fs::read_dir(plugins_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let manifest_path = path.join("manifest.json");
                if manifest_path.exists() {
                    if let Ok(content) = fs::read_to_string(&manifest_path) {
                        if let Ok(manifest) = serde_json::from_str::<Value>(&content) {
                            if let Some(id) = manifest.get("id").and_then(|v| v.as_str()) {
                                let enabled = !disabled_ids.contains(&id.to_string());
                                list.push(PluginDetails {
                                    manifest,
                                    enabled,
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(list)
}

/// Load a plugin script content.
#[tauri::command]
pub async fn load_plugin_script(
    app_handle: AppHandle,
    plugin_id: String,
) -> Result<String, String> {
    let plugins_dir = get_plugins_dir(&app_handle)?;
    let plugin_dir = plugins_dir.join(&plugin_id);
    let manifest_path = plugin_dir.join("manifest.json");
    
    if !manifest_path.exists() {
        return Err(format!("Plugin manifest not found: {}", plugin_id));
    }

    let manifest_content = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read manifest: {}", e))?;
    let manifest: Value = serde_json::from_str(&manifest_content)
        .map_err(|e| format!("Failed to parse manifest JSON: {}", e))?;

    let entry_file = manifest
        .get("entry")
        .and_then(|v| v.as_str())
        .unwrap_or("index.js");

    let script_path = plugin_dir.join(entry_file);
    if !script_path.exists() {
        return Err(format!("Plugin entry file not found at {:?}", script_path));
    }

    fs::read_to_string(script_path).map_err(|e| format!("Failed to read plugin script: {}", e))
}

/// Install a plugin from a source directory.
#[tauri::command]
pub async fn install_plugin(
    app_handle: AppHandle,
    src_path: String,
) -> Result<(), String> {
    let src = Path::new(&src_path);
    if !src.exists() {
        return Err("Source path does not exist".to_string());
    }

    // Determine target plugin ID by reading source manifest.json
    let manifest_path = src.join("manifest.json");
    if !manifest_path.exists() {
        return Err("Source directory must contain manifest.json".to_string());
    }

    let manifest_content = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read manifest: {}", e))?;
    let manifest: Value = serde_json::from_str(&manifest_content)
        .map_err(|e| format!("Failed to parse manifest JSON: {}", e))?;

    let plugin_id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "manifest.json must contain 'id'".to_string())?;

    let plugins_dir = get_plugins_dir(&app_handle)?;
    let dest_dir = plugins_dir.join(plugin_id);

    // Clean up destination directory if it exists
    if dest_dir.exists() {
        let _ = fs::remove_dir_all(&dest_dir);
    }

    copy_dir_all(src, &dest_dir)
        .map_err(|e| format!("Failed to copy plugin files: {}", e))?;

    Ok(())
}

/// Delete a plugin.
#[tauri::command]
pub async fn delete_plugin(
    app_handle: AppHandle,
    plugin_id: String,
) -> Result<(), String> {
    let plugins_dir = get_plugins_dir(&app_handle)?;
    let plugin_dir = plugins_dir.join(&plugin_id);
    if plugin_dir.exists() {
        fs::remove_dir_all(plugin_dir)
            .map_err(|e| format!("Failed to delete plugin files: {}", e))?;
    }
    Ok(())
}

/// Enable or disable a plugin.
#[tauri::command]
pub async fn toggle_plugin(
    state: State<'_, AppState>,
    plugin_id: String,
    enabled: bool,
) -> Result<(), String> {
    let pool = state.get_db().await?;

    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'disabled_plugins'")
        .fetch_optional(&pool)
        .await
        .map_err(|e| e.to_string())?;
        
    let mut disabled_ids: Vec<String> = if let Some((json_str,)) = row {
        serde_json::from_str(&json_str).unwrap_or_default()
    } else {
        Vec::new()
    };

    if enabled {
        disabled_ids.retain(|id| id != &plugin_id);
    } else if !disabled_ids.contains(&plugin_id) {
        disabled_ids.push(plugin_id);
    }

    let serialized = serde_json::to_string(&disabled_ids).map_err(|e| e.to_string())?;
    
    sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('disabled_plugins', ?)")
        .bind(&serialized)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// Receive a response from the frontend for a plugin request.
#[tauri::command]
pub async fn respond_plugin_request(
    state: State<'_, AppState>,
    request_id: String,
    success: bool,
    value: Value,
) -> Result<(), String> {
    let mut reqs = state.plugin_requests.lock().await;
    if let Some(tx) = reqs.remove(&request_id) {
        if success {
            let _ = tx.send(Ok(value));
        } else {
            let err_msg = value.as_str().unwrap_or("Unknown error").to_string();
            let _ = tx.send(Err(err_msg));
        }
        Ok(())
    } else {
        Err(format!("Request ID '{}' not found in pending requests", request_id))
    }
}

/// Push a stream chunk (download stream).
#[tauri::command]
pub async fn plugin_push_chunk(
    stream_id: String,
    chunk_base64: String,
) -> Result<(), String> {
    use base64::Engine;
    let data = base64::prelude::BASE64_STANDARD
        .decode(&chunk_base64)
        .map_err(|e| format!("Failed to decode base64 chunk: {}", e))?;
        
    push_stream_chunk(&stream_id, data)
}

/// Close a download stream (EOF).
#[tauri::command]
pub async fn plugin_close_stream(
    stream_id: String,
) -> Result<(), String> {
    close_stream(&stream_id)
}

/// Pop a native file dialog to choose a folder and install it as a plugin.
#[tauri::command]
pub async fn select_and_install_plugin(
    app_handle: AppHandle,
) -> Result<(), String> {
    let folder_path = rfd::FileDialog::new()
        .set_title("Select Plugin Folder (must contain manifest.json)")
        .pick_folder();

    if let Some(path) = folder_path {
        let src_path = path.to_string_lossy().to_string();
        install_plugin(app_handle, src_path).await?;
        Ok(())
    } else {
        Err("No folder selected".to_string())
    }
}

