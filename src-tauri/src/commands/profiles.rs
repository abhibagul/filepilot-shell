use crate::state::AppState;
use filepilot_core::db::connection_profiles::{self, ConnectionProfile};
use filepilot_core::credentials::crypto;
use tauri::State;

async fn has_master_password(pool: &sqlx::SqlitePool) -> bool {
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(pool)
        .await;
    matches!(row, Ok(Some(_)))
}

/// Save a new connection profile.
#[tauri::command]
pub async fn save_profile(
    state: State<'_, AppState>,
    mut profile: ConnectionProfile,
    password: Option<String>,
) -> Result<(), String> {
    let pool = state.get_db().await?;

    if let Some(pass) = password {
        let is_locked = has_master_password(&pool).await;
        if is_locked {
            let mp = state.master_password.read().await;
            if let Some(ref key) = *mp {
                let encrypted = crypto::encrypt(&pass, key)
                    .map_err(|e| format!("Failed to encrypt credential: {}", e))?;
                filepilot_core::credentials::store_credential(&profile.id, &encrypted)
                    .map_err(|e| e.to_string())?;
            } else {
                return Err("Master password locked. Unlock credentials first.".to_string());
            }
        } else {
            filepilot_core::credentials::store_credential(&profile.id, &pass)
                .map_err(|e| e.to_string())?;
        }
        profile.credential_id = Some(profile.id.clone());
    }

    connection_profiles::create_profile(&pool, &profile)
        .await
        .map_err(|e| e.to_string())
}

/// List all saved connection profiles.
#[tauri::command]
pub async fn list_profiles(
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionProfile>, String> {
    let pool = state.get_db().await?;
    connection_profiles::list_profiles(&pool)
        .await
        .map_err(|e| e.to_string())
}

/// Delete a connection profile by ID.
#[tauri::command]
pub async fn delete_profile(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let pool = state.get_db().await?;
    connection_profiles::delete_profile(&pool, &id)
        .await
        .map_err(|e| e.to_string())?;

    // Hygienically delete credential from keyring
    let _ = filepilot_core::credentials::delete_credential(&id);
    Ok(())
}

/// Update an existing connection profile.
#[tauri::command]
pub async fn update_profile(
    state: State<'_, AppState>,
    mut profile: ConnectionProfile,
    password: Option<String>,
) -> Result<(), String> {
    let pool = state.get_db().await?;

    if let Some(pass) = password {
        let is_locked = has_master_password(&pool).await;
        if is_locked {
            let mp = state.master_password.read().await;
            if let Some(ref key) = *mp {
                let encrypted = crypto::encrypt(&pass, key)
                    .map_err(|e| format!("Failed to encrypt credential: {}", e))?;
                filepilot_core::credentials::store_credential(&profile.id, &encrypted)
                    .map_err(|e| e.to_string())?;
            } else {
                return Err("Master password locked. Unlock credentials first.".to_string());
            }
        } else {
            filepilot_core::credentials::store_credential(&profile.id, &pass)
                .map_err(|e| e.to_string())?;
        }
        profile.credential_id = Some(profile.id.clone());
    }

    connection_profiles::update_profile(&pool, &profile)
        .await
        .map_err(|e| e.to_string())
}

/// Duplicate a connection profile.
#[tauri::command]
pub async fn duplicate_profile(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let pool = state.get_db().await?;
    let original = connection_profiles::get_profile(&pool, &id)
        .await
        .map_err(|e| e.to_string())?;

    // Read password of the original profile if present
    let password = if original.credential_id.is_some() {
        if let Ok(cred) = filepilot_core::credentials::get_credential(&original.id) {
            let decrypted = if has_master_password(&pool).await {
                let mp = state.master_password.read().await;
                if let Some(ref key) = *mp {
                    crypto::decrypt(&cred, key).ok()
                } else {
                    None
                }
            } else {
                Some(cred)
            };
            decrypted
        } else {
            None
        }
    } else {
        None
    };

    let new_id = uuid::Uuid::new_v4().to_string();
    let mut duplicate = ConnectionProfile {
        id: new_id.clone(),
        name: format!("{} (Copy)", original.name),
        protocol: original.protocol,
        host: original.host.clone(),
        port: original.port,
        username: original.username.clone(),
        credential_id: None,
        options: original.options.clone(),
        folder: original.folder.clone(),
        tags: original.tags.clone(),
        created_at: None,
        updated_at: None,
    };

    if let Some(pass) = password {
        let is_locked = has_master_password(&pool).await;
        if is_locked {
            let mp = state.master_password.read().await;
            if let Some(ref key) = *mp {
                if let Ok(encrypted) = crypto::encrypt(&pass, key) {
                    let _ = filepilot_core::credentials::store_credential(&new_id, &encrypted);
                }
            }
        } else {
            let _ = filepilot_core::credentials::store_credential(&new_id, &pass);
        }
        duplicate.credential_id = Some(new_id.clone());
    }

    connection_profiles::create_profile(&pool, &duplicate)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}
