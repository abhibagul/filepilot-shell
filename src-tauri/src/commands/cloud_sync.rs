use crate::AppState;
use filepilot_core::db::connection_profiles::{self, ConnectionProfile};
use filepilot_core::credentials::crypto;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize, Deserialize)]
pub struct SyncExportProfile {
    pub name: String,
    pub protocol: filepilot_core::provider::Protocol,
    pub host: String,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub options: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct VaultSyncData {
    profiles: Vec<SyncExportProfile>,
    macros: serde_json::Value,
}

async fn has_master_password(pool: &sqlx::SqlitePool) -> bool {
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(pool)
        .await;
    matches!(row, Ok(Some(_)))
}

async fn decrypt_profile_password(
    pool: &sqlx::SqlitePool,
    master_password: &str,
    profile: &ConnectionProfile,
) -> Result<Option<String>, String> {
    if let Some(credential_id) = &profile.credential_id {
        if filepilot_core::credentials::credential_exists(credential_id) {
            let raw = filepilot_core::credentials::get_credential(credential_id)
                .map_err(|e| format!("Get credential: {}", e))?;
            
            let is_locked = has_master_password(pool).await;
            if is_locked {
                crypto::decrypt(&raw, master_password)
                    .map_err(|e| format!("Decrypt credential: {}", e))
                    .map(Some)
            } else {
                Ok(Some(raw))
            }
        } else {
            Ok(Some(credential_id.clone()))
        }
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn upload_vault_sync(
    state: State<'_, AppState>,
    url: String,
    token: String,
    macros: String,
) -> Result<(), String> {
    let pool = state.get_db().await?;

    // 1. Get and verify master password
    let mp_guard = state.master_password.read().await;
    let master_password = match &*mp_guard {
        Some(pw) => pw.clone(),
        None => return Err("Credentials locked. Please unlock them first.".to_string()),
    };
    drop(mp_guard);

    // 2. Fetch profiles (non-enterprise only)
    let profiles = connection_profiles::list_profiles(&pool)
        .await
        .map_err(|e| format!("List profiles: {}", e))?;

    let mut export_items = Vec::new();
    for p in profiles {
        if p.tags.contains(&"enterprise".to_string()) {
            continue;
        }
        let raw_pass = decrypt_profile_password(&pool, &master_password, &p).await?;
        export_items.push(SyncExportProfile {
            name: p.name,
            protocol: p.protocol,
            host: p.host,
            port: p.port,
            username: p.username,
            password: raw_pass,
            options: p.options,
            folder: p.folder,
            tags: p.tags,
        });
    }

    // Parse macros JSON from string
    let macros_val: serde_json::Value = serde_json::from_str(&macros)
        .map_err(|e| format!("Invalid macros JSON: {}", e))?;

    let sync_data = VaultSyncData {
        profiles: export_items,
        macros: macros_val,
    };

    // 3. Serialize and Encrypt
    let json_str = serde_json::to_string(&sync_data)
        .map_err(|e| format!("Serialize sync data: {}", e))?;
        
    let ciphertext = crypto::encrypt(&json_str, &master_password)
        .map_err(|e| format!("Encrypt sync data: {}", e))?;

    // 4. POST to vault
    let client = reqwest::Client::new();
    let mut req = client.post(&url);
    if !token.is_empty() {
        req = req.header("X-Vault-Token", &token);
    }

    let mut nested_data = std::collections::HashMap::new();
    nested_data.insert("sync_data".to_string(), ciphertext.clone());

    let mut payload = serde_json::Map::new();
    payload.insert("sync_data".to_string(), serde_json::Value::String(ciphertext));
    payload.insert("data".to_string(), serde_json::to_value(&nested_data).unwrap());

    let res = req.json(&payload)
        .send()
        .await
        .map_err(|e| format!("Upload request failed: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("Sync Upload failed with status: {}", res.status()));
    }

    Ok(())
}

#[tauri::command]
pub async fn download_vault_sync(
    state: State<'_, AppState>,
    url: String,
    token: String,
) -> Result<String, String> {
    let client = reqwest::Client::new();
    let mut req = client.get(&url);
    if !token.is_empty() {
        req = req.header("X-Vault-Token", &token);
    }
    
    let res = req.send()
        .await
        .map_err(|e| format!("Download request failed: {}", e))?;
        
    if !res.status().is_success() {
        return Err(format!("Sync Download failed with status: {}", res.status()));
    }
    
    let body_val = res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse vault sync response: {}", e))?;
        
    // Extract sync_data (flat or nested)
    let ciphertext = body_val.get("sync_data")
        .and_then(|v| v.as_str())
        .or_else(|| {
            body_val.get("data")
                .and_then(|d| d.get("sync_data"))
                .and_then(|v| v.as_str())
        })
        .or_else(|| {
            body_val.get("data")
                .and_then(|d| d.get("data"))
                .and_then(|dd| dd.get("sync_data"))
                .and_then(|v| v.as_str())
        })
        .ok_or_else(|| "Could not find sync_data in vault response".to_string())?;

    // Get master password
    let mp_guard = state.master_password.read().await;
    let master_password = match &*mp_guard {
        Some(pw) => pw.clone(),
        None => return Err("Credentials locked. Please unlock them first.".to_string()),
    };
    drop(mp_guard);
    
    // Decrypt
    let decrypted = crypto::decrypt(ciphertext, &master_password)?;
    Ok(decrypted)
}
