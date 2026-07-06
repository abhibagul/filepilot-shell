use crate::state::AppState;
use tauri::State;
use sqlx::Row;
use filepilot_core::credentials::crypto;

#[tauri::command]
pub async fn is_master_password_set(state: State<'_, AppState>) -> Result<bool, String> {
    let pool = state.get_db().await?;
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(&pool)
        .await
        .map_err(|e| e.to_string())?;
    
    Ok(row.is_some())
}

#[tauri::command]
pub async fn setup_master_password(state: State<'_, AppState>, password: String) -> Result<(), String> {
    let pool = state.get_db().await?;
    
    // Encrypt validation string
    let verify_str = "filepilot-master-password-test";
    let encrypted = crypto::encrypt(verify_str, &password)
        .map_err(|e| format!("Failed to encrypt validation: {}", e))?;

    sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('master_password_verify', ?)")
        .bind(&encrypted)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;

    // Cache in session
    let mut mp = state.master_password.write().await;
    *mp = Some(password);

    Ok(())
}

#[tauri::command]
pub async fn unlock_credentials(state: State<'_, AppState>, password: String) -> Result<bool, String> {
    let pool = state.get_db().await?;
    
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(&pool)
        .await
        .map_err(|e| e.to_string())?;

    if let Some(r) = row {
        let encrypted: String = r.get("value");
        let decrypted = crypto::decrypt(&encrypted, &password);
        match decrypted {
            Ok(ref val) if val == "filepilot-master-password-test" => {
                let mut mp = state.master_password.write().await;
                *mp = Some(password);
                Ok(true)
            }
            _ => Ok(false),
        }
    } else {
        // No master password set
        Ok(false)
    }
}

#[tauri::command]
pub async fn lock_credentials(state: State<'_, AppState>) -> Result<(), String> {
    let mut mp = state.master_password.write().await;
    *mp = None;
    Ok(())
}

#[tauri::command]
pub async fn is_credentials_unlocked(state: State<'_, AppState>) -> Result<bool, String> {
    let mp = state.master_password.read().await;
    Ok(mp.is_some())
}
