use crate::state::AppState;
use serde::Serialize;
use tauri::State;
use crate::commands::security_sync::SyncExportProfile;
use filepilot_core::db::connection_profiles::{self, ConnectionProfile};
use filepilot_core::credentials::crypto;

#[derive(Debug, Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub supported_protocols: Vec<String>,
}

/// Get basic app info.
#[tauri::command]
pub async fn get_app_info() -> Result<AppInfo, String> {
    Ok(AppInfo {
        name: "FilePilot".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        supported_protocols: filepilot_core::provider::registry::ProviderRegistry::supported_protocols()
            .into_iter()
            .map(|p| p.to_string())
            .collect(),
    })
}

#[tauri::command]
pub async fn save_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let pool = state.get_db().await?;
    sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)")
        .bind(&key)
        .bind(&value)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_setting(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<String>, String> {
    let pool = state.get_db().await?;
    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = ?")
        .bind(&key)
        .fetch_optional(&pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(row.map(|r| r.0))
}

#[derive(serde::Deserialize)]
pub struct VaultResponse {
    pub vault_name: String,
    pub profiles: Vec<SyncExportProfile>,
}

#[derive(Debug, Serialize)]
pub struct VaultSyncResult {
    pub vault_name: String,
    pub count: usize,
}

#[tauri::command]
pub async fn fetch_vault_profiles(
    state: State<'_, AppState>,
    vault_id: String,
    url: String,
    token: String,
) -> Result<VaultSyncResult, String> {
    let pool = state.get_db().await?;

    let client = reqwest::Client::new();
    let mut req = client.get(&url);
    
    if !token.is_empty() {
        req = req.header("X-Vault-Token", &token);
    }
        
    let res = req.send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;
        
    if res.status() == reqwest::StatusCode::UNAUTHORIZED || res.status() == reqwest::StatusCode::FORBIDDEN {
        let mut is_suspended = false;
        if let Ok(err_body) = res.json::<serde_json::Value>().await {
            if let Some(errors) = err_body.get("errors").and_then(|e| e.as_array()) {
                for err_val in errors {
                    if let Some(err_str) = err_val.as_str() {
                        if err_str.contains("Access Key has been blocked") {
                            is_suspended = true;
                        }
                    }
                }
            }
        }

        if is_suspended {
            let vaults_str_opt: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'corporate_vaults'")
                .fetch_optional(&pool)
                .await
                .unwrap_or_default();
            if let Some((vaults_json,)) = vaults_str_opt {
                if let Ok(mut vaults_list) = serde_json::from_str::<Vec<serde_json::Value>>(&vaults_json) {
                    let mut changed = false;
                    for v in &mut vaults_list {
                        if v.get("id").and_then(|id| id.as_str()) == Some(&vault_id) {
                            v.as_object_mut().map(|obj| obj.insert("suspended".to_string(), serde_json::Value::Bool(true)));
                            changed = true;
                        }
                    }
                    if changed {
                        if let Ok(new_json) = serde_json::to_string(&vaults_list) {
                            let _ = sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('corporate_vaults', ?)")
                                .bind(&new_json)
                                .execute(&pool)
                                .await;
                        }
                    }
                }
            }
            return Err("Access suspended: This corporate vault is suspended by Admin.".to_string());
        }

        // Hygienically delete all existing profiles tagged as 'vault:{vault_id}'
        let delete_tag = format!("%vault:{}%", vault_id);
        match sqlx::query("DELETE FROM connection_profiles WHERE tags LIKE ?")
            .bind(&delete_tag)
            .execute(&pool)
            .await
        {
            Ok(res) => {
                tracing::info!("Access revoked: deleted {} cached profiles", res.rows_affected());
            }
            Err(e) => {
                tracing::error!("Failed to delete profiles on revocation: {}", e);
            }
        }
        return Err("Access revoked: This corporate vault is blocked or unauthorized. All credentials have been removed.".to_string());
    }
        
    let vault_resp = res.json::<VaultResponse>()
        .await
        .map_err(|e| format!("Failed to parse vault profiles: {}", e))?;

    let vault_name = vault_resp.vault_name;
    let mut profiles = vault_resp.profiles;

    // Get master password if unlocked
    let mp_guard = state.master_password.read().await;
    let master_password = mp_guard.clone();
    drop(mp_guard);

    // Hygienically delete all existing profiles tagged as 'vault:{vault_id}'
    let delete_tag = format!("%vault:{}%", vault_id);
    match sqlx::query("DELETE FROM connection_profiles WHERE tags LIKE ?")
        .bind(&delete_tag)
        .execute(&pool)
        .await
    {
        Ok(res) => {
            tracing::info!("Pre-sync cleanup: deleted {} profiles", res.rows_affected());
        }
        Err(e) => {
            tracing::error!("Failed to clean up profiles before sync: {}", e);
        }
    }

    let count = profiles.len();

    // Save newly fetched enterprise profiles
    for item in &mut profiles {
        // Derive a stable UUID based on the name and vault_id so it is consistent
        let profile_id = format!("ent_{}", uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_DNS, format!("{}_{}", vault_id, item.name).as_bytes()));
        
        // Write dynamic SSH private key to local file if provisioned by the vault
        if let Some(private_key_content) = item.options.get("private_key").cloned() {
            let keys_dir = std::env::current_dir().unwrap_or_default().join(".keys");
            let _ = std::fs::create_dir_all(&keys_dir);
            let key_path = keys_dir.join(format!("{}.pem", profile_id));
            if let Ok(_) = std::fs::write(&key_path, private_key_content) {
                item.options.insert("private_key_path".to_string(), key_path.to_string_lossy().to_string());
                item.options.remove("private_key");
            }
        }

        if let Some(ref pass) = item.password {
            // Encrypt and store if we have a master password
            if let Some(ref mp) = master_password {
                if let Ok(encrypted) = crypto::encrypt(pass, mp) {
                    let _ = filepilot_core::credentials::store_credential(&profile_id, &encrypted);
                }
            } else {
                // Store plaintext if keyring is unlocked and master password is not set
                let _ = filepilot_core::credentials::store_credential(&profile_id, pass);
            }
        }

        // Force tags to include "enterprise" and "vault:{vault_id}"
        if !item.tags.contains(&"enterprise".to_string()) {
            item.tags.push("enterprise".to_string());
        }
        let vault_tag = format!("vault:{}", vault_id);
        if !item.tags.contains(&vault_tag) {
            item.tags.push(vault_tag);
        }

        let new_profile = ConnectionProfile {
            id: profile_id.clone(),
            name: item.name.clone(),
            protocol: item.protocol,
            host: item.host.clone(),
            port: item.port,
            username: item.username.clone(),
            credential_id: item.password.as_ref().map(|_| profile_id.clone()),
            options: item.options.clone(),
            folder: item.folder.clone(),
            tags: item.tags.clone(),
            created_at: None,
            updated_at: None,
        };

        let _ = connection_profiles::create_profile(&pool, &new_profile).await;
    }

    // Since sync succeeded, clear suspended status if it was set
    let vaults_str_opt: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'corporate_vaults'")
        .fetch_optional(&pool)
        .await
        .unwrap_or_default();
    if let Some((vaults_json,)) = vaults_str_opt {
        if let Ok(mut vaults_list) = serde_json::from_str::<Vec<serde_json::Value>>(&vaults_json) {
            let mut changed = false;
            for v in &mut vaults_list {
                if v.get("id").and_then(|id| id.as_str()) == Some(&vault_id) {
                    if v.get("suspended").and_then(|s| s.as_bool()) == Some(true) {
                        v.as_object_mut().map(|obj| obj.insert("suspended".to_string(), serde_json::Value::Bool(false)));
                        changed = true;
                    }
                }
            }
            if changed {
                if let Ok(new_json) = serde_json::to_string(&vaults_list) {
                    let _ = sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('corporate_vaults', ?)")
                        .bind(&new_json)
                        .execute(&pool)
                        .await;
                }
            }
        }
    }
        
    Ok(VaultSyncResult {
        vault_name,
        count,
    })
}

pub async fn send_webhook_notification(pool: &sqlx::SqlitePool, message: &str) {
    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'webhook_url'")
        .fetch_optional(pool)
        .await
        .unwrap_or(None);
        
    if let Some((url,)) = row {
        if !url.is_empty() {
            let client = reqwest::Client::new();
            let mut payload = std::collections::HashMap::new();
            payload.insert("text", message.to_string());
            let _ = client.post(&url).json(&payload).send().await;
        }
    }
}

#[tauri::command]
pub async fn test_webhook_notification(state: State<'_, AppState>) -> Result<(), String> {
    let pool = state.get_db().await.map_err(|e| e.to_string())?;
    send_webhook_notification(&pool, "🔔 FilePilot Test Notification: Webhook integration is working successfully!").await;
    Ok(())
}

#[tauri::command]
pub fn toggle_devtools(window: tauri::WebviewWindow) {
    if window.is_devtools_open() {
        window.close_devtools();
    } else {
        window.open_devtools();
    }
}
