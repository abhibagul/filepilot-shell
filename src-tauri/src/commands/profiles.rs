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

#[tauri::command]
pub async fn import_ssh_config(
    state: State<'_, AppState>,
) -> Result<u32, String> {
    let home = match std::env::var_os("USERPROFILE")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            let home = std::env::var_os("HOMEDRIVE")?;
            let path = std::env::var_os("HOMEPATH")?;
            Some(std::path::PathBuf::from(home).join(path))
        })
        .or_else(|| std::env::var_os("HOME").map(std::path::PathBuf::from)) {
            Some(p) => p,
            None => return Err("Could not find user home directory".to_string()),
        };

    let ssh_config_path = home.join(".ssh").join("config");
    if !ssh_config_path.exists() {
        return Err(format!("SSH config file not found at {:?}", ssh_config_path));
    }

    let content = std::fs::read_to_string(&ssh_config_path)
        .map_err(|e| format!("Failed to read SSH config file: {}", e))?;

    let pool = state.get_db().await?;
    let existing_profiles = connection_profiles::list_profiles(&pool)
        .await
        .map_err(|e| format!("Failed to list profiles: {}", e))?;

    let expand_tilde = |path: &str, home_path: &std::path::Path| -> String {
        if path.starts_with("~/") {
            home_path.join(&path[2..]).to_string_lossy().to_string()
        } else if path.starts_with("~\\") {
            home_path.join(&path[2..]).to_string_lossy().to_string()
        } else {
            path.to_string()
        }
    };

    let mut imported_count = 0;
    struct SshConfigEntry {
        name: String,
        host: String,
        user: Option<String>,
        port: Option<u16>,
        identity_file: Option<String>,
    }

    let mut entry: Option<SshConfigEntry> = None;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        // Handle keys and values separated by whitespace or '='
        let parts: Vec<&str> = if trimmed.contains('=') {
            trimmed.splitn(2, '=').map(|s| s.trim()).collect()
        } else {
            trimmed.splitn(2, |c: char| c.is_whitespace()).map(|s| s.trim()).collect()
        };

        if parts.len() < 2 {
            continue;
        }

        let key = parts[0].to_lowercase();
        let val = parts[1].trim_matches('"').trim();

        if key == "host" {
            // Flush current entry
            if let Some(e) = entry.take() {
                if !e.host.is_empty() && e.name != "*" {
                    let is_duplicate = existing_profiles.iter().any(|p| {
                        p.host == e.host && p.name == e.name
                    });
                    if !is_duplicate {
                        let mut options = std::collections::HashMap::new();
                        if let Some(ref id_file) = e.identity_file {
                            options.insert("private_key_path".to_string(), id_file.clone());
                        }
                        let new_profile = ConnectionProfile {
                            id: uuid::Uuid::new_v4().to_string(),
                            name: e.name.clone(),
                            protocol: filepilot_core::provider::Protocol::Sftp,
                            host: e.host.clone(),
                            port: e.port,
                            username: e.user.clone(),
                            credential_id: None,
                            options,
                            folder: None,
                            tags: vec!["ssh-config-import".to_string()],
                            created_at: None,
                            updated_at: None,
                        };
                        let _ = connection_profiles::create_profile(&pool, &new_profile).await;
                        imported_count += 1;
                    }
                }
            }
            entry = Some(SshConfigEntry {
                name: val.to_string(),
                host: String::new(),
                user: None,
                port: None,
                identity_file: None,
            });
        } else if let Some(ref mut e) = entry {
            if key == "hostname" {
                e.host = val.to_string();
            } else if key == "user" {
                e.user = Some(val.to_string());
            } else if key == "port" {
                if let Ok(p) = val.parse::<u16>() {
                    e.port = Some(p);
                }
            } else if key == "identityfile" {
                e.identity_file = Some(expand_tilde(val, &home));
            }
        }
    }

    // Flush last entry
    if let Some(e) = entry.take() {
        if !e.host.is_empty() && e.name != "*" {
            let is_duplicate = existing_profiles.iter().any(|p| {
                p.host == e.host && p.name == e.name
            });
            if !is_duplicate {
                let mut options = std::collections::HashMap::new();
                if let Some(ref id_file) = e.identity_file {
                    options.insert("private_key_path".to_string(), id_file.clone());
                }
                let new_profile = ConnectionProfile {
                    id: uuid::Uuid::new_v4().to_string(),
                    name: e.name.clone(),
                    protocol: filepilot_core::provider::Protocol::Sftp,
                    host: e.host.clone(),
                    port: e.port,
                    username: e.user.clone(),
                    credential_id: None,
                    options,
                    folder: None,
                    tags: vec!["ssh-config-import".to_string()],
                    created_at: None,
                    updated_at: None,
                };
                let _ = connection_profiles::create_profile(&pool, &new_profile).await;
                imported_count += 1;
            }
        }
    }

    Ok(imported_count)
}

