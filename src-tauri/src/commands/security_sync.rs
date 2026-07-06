use crate::state::AppState;
use filepilot_core::db::connection_profiles::{self, ConnectionProfile};
use filepilot_core::credentials::crypto;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Write};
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
pub async fn export_encrypted_profiles(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let pool = state.get_db().await?;
    
    // 1. Get and verify master password
    let mp_guard = state.master_password.read().await;
    let master_password = match &*mp_guard {
        Some(pw) => pw.clone(),
        None => return Err("Credentials are locked. Please unlock them first.".to_string()),
    };
    drop(mp_guard);

    // 2. Fetch profiles
    let profiles = connection_profiles::list_profiles(&pool)
        .await
        .map_err(|e| format!("List profiles: {}", e))?;

    let mut export_items = Vec::new();
    for p in profiles {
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

    // 3. Serialize and Encrypt
    let json_str = serde_json::to_string(&export_items)
        .map_err(|e| format!("Serialize profiles: {}", e))?;
        
    let ciphertext = crypto::encrypt(&json_str, &master_password)
        .map_err(|e| format!("Encrypt profiles: {}", e))?;

    // 4. File picker
    let file_path = rfd::FileDialog::new()
        .add_filter("Encrypted Profile Backup", &["enc", "bin"])
        .set_file_name("connection_profiles.enc")
        .save_file();

    if let Some(path) = file_path {
        let mut file = File::create(&path)
            .map_err(|e| format!("Failed to create backup file: {}", e))?;
        
        file.write_all(ciphertext.as_bytes())
            .map_err(|e| format!("Failed to write backup data: {}", e))?;
        
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn import_encrypted_profiles(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let pool = state.get_db().await?;
    
    // 1. Get and verify master password
    let mp_guard = state.master_password.read().await;
    let master_password = match &*mp_guard {
        Some(pw) => pw.clone(),
        None => return Err("Credentials are locked. Please unlock them first.".to_string()),
    };
    drop(mp_guard);

    // 2. Open file picker
    let file_path = rfd::FileDialog::new()
        .add_filter("Encrypted Profile Backup", &["enc", "bin"])
        .pick_file();

    let path = match file_path {
        Some(p) => p,
        None => return Ok(false),
    };

    let mut file = File::open(&path)
        .map_err(|e| format!("Failed to open backup file: {}", e))?;
    
    let mut ciphertext = String::new();
    file.read_to_string(&mut ciphertext)
        .map_err(|e| format!("Failed to read backup file: {}", e))?;

    // 3. Decrypt and Deserialize
    let json_str = crypto::decrypt(&ciphertext, &master_password)
        .map_err(|_| "Failed to decrypt profiles. Check that your Master Password matches the backup key.".to_string())?;

    let imported_items: Vec<SyncExportProfile> = serde_json::from_str(&json_str)
        .map_err(|e| format!("Invalid backup file format: {}", e))?;

    // 4. Save profiles to DB & Keyring
    for item in imported_items {
        let profile_id = uuid::Uuid::new_v4().to_string();
        
        if let Some(ref pass) = item.password {
            // Save to keyring encrypted with master password
            let encrypted = crypto::encrypt(pass, &master_password)
                .map_err(|e| format!("Encrypt credential: {}", e))?;
            filepilot_core::credentials::store_credential(&profile_id, &encrypted)
                .map_err(|e| format!("Store credential: {}", e))?;
        }

        let new_profile = ConnectionProfile {
            id: profile_id.clone(),
            name: item.name,
            protocol: item.protocol,
            host: item.host,
            port: item.port,
            username: item.username,
            credential_id: item.password.as_ref().map(|_| profile_id.clone()),
            options: item.options,
            folder: item.folder,
            tags: item.tags,
            created_at: None,
            updated_at: None,
        };

        connection_profiles::create_profile(&pool, &new_profile)
            .await
            .map_err(|e| format!("Save profile: {}", e))?;
    }

    Ok(true)
}
