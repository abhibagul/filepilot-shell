use crate::state::AppState;
use filepilot_core::db::connection_profiles::{self, ConnectionProfile};
use filepilot_core::provider::registry::ProviderRegistry;
use filepilot_core::provider::ConnectionConfig;
use filepilot_core::transfer::{TransferEngine, TransferController, TransferProgress};
use filepilot_core::provider::local::LocalProvider;
use chrono::Utc;
use cron::Schedule;
use std::str::FromStr;
use tracing::{info, error};
use serde::{Serialize, Deserialize};
use tauri::Emitter;

#[derive(Debug, sqlx::FromRow, Serialize, Deserialize, Clone)]
pub struct SyncJob {
    pub id: String,
    pub name: String,
    pub source_profile: Option<String>,
    pub source_path: String,
    pub dest_profile: Option<String>,
    pub dest_path: String,
    pub direction: String,
    pub schedule: String,
    pub enabled: i64,
    pub last_run: Option<String>,
    pub created_at: String,
}

pub fn start_scheduler(state: AppState, app_handle: tauri::AppHandle) {
    tokio::spawn(async move {
        info!("Starting background sync scheduler loop...");
        loop {
            tokio::time::sleep(tokio::time::Duration::from_secs(15)).await;
            if let Err(e) = tick_scheduler(&state, &app_handle).await {
                error!("Scheduler tick error: {}", e);
            }
        }
    });
}

async fn tick_scheduler(state: &AppState, app_handle: &tauri::AppHandle) -> Result<(), String> {
    let pool = state.get_db().await?;
    
    let jobs: Vec<SyncJob> = sqlx::query_as("SELECT * FROM sync_jobs WHERE enabled = 1")
        .fetch_all(&pool)
        .await
        .map_err(|e| e.to_string())?;
        
    let now = Utc::now();

    for job in jobs {
        let normalized = if job.schedule.trim().split_whitespace().count() == 5 {
            format!("0 {}", job.schedule.trim())
        } else {
            job.schedule.clone()
        };
        let sched = match Schedule::from_str(&normalized) {
            Ok(s) => s,
            Err(e) => {
                error!("Invalid cron expression '{}' (normalized to '{}') for job {}: {}", job.schedule, normalized, job.id, e);
                continue;
            }
        };

        let is_due = match &job.last_run {
            Some(last_run_str) => {
                if let Ok(last_run_dt) = chrono::DateTime::parse_from_rfc3339(last_run_str) {
                    let last_run_utc = last_run_dt.with_timezone(&Utc);
                    if let Some(next_run) = sched.after(&last_run_utc).next() {
                        next_run <= now
                    } else {
                        false
                    }
                } else {
                    true
                }
            }
            None => true,
        };

        if is_due {
            info!("Scheduled job '{}' ({}) is due. Executing...", job.name, job.id);
            
            let now_str = now.to_rfc3339();
            let _ = sqlx::query("UPDATE sync_jobs SET last_run = ? WHERE id = ?")
                .bind(&now_str)
                .bind(&job.id)
                .execute(&pool)
                .await;

            let state_clone = state.clone();
            let app_handle_clone = app_handle.clone();
            tokio::spawn(async move {
                if let Err(e) = execute_sync_job(job, state_clone, app_handle_clone).await {
                    error!("Scheduled job execution failed: {}", e);
                }
            });
        }
    }
    
    Ok(())
}

async fn has_master_password(pool: &sqlx::SqlitePool) -> bool {
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(pool)
        .await;
    matches!(row, Ok(Some(_)))
}

async fn decrypt_profile_password(
    pool: &sqlx::SqlitePool,
    master_password: &Option<String>,
    profile: &ConnectionProfile,
) -> Result<Option<String>, String> {
    if let Some(credential_id) = &profile.credential_id {
        if filepilot_core::credentials::credential_exists(credential_id) {
            let raw = filepilot_core::credentials::get_credential(credential_id)
                .map_err(|e| format!("Get credential: {}", e))?;
            
            let is_locked = has_master_password(pool).await;
            if is_locked {
                if let Some(ref key) = master_password {
                    filepilot_core::credentials::crypto::decrypt(&raw, key)
                        .map_err(|e| format!("Decrypt: {}", e))
                        .map(Some)
                } else {
                    Err("Master password is locked".to_string())
                }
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

pub async fn is_profile_suspended_or_frozen(pool: &sqlx::SqlitePool, tags: &[String], check_freeze: bool) -> Result<(), String> {
    let vaults_str_opt: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'corporate_vaults'")
        .fetch_optional(pool)
        .await
        .unwrap_or_default();
    if let Some((vaults_json,)) = vaults_str_opt {
        if let Ok(vaults_list) = serde_json::from_str::<Vec<serde_json::Value>>(&vaults_json) {
            for t in tags {
                if t.starts_with("vault:") {
                    let vault_id = &t[6..];
                    for v in &vaults_list {
                        if v.get("id").and_then(|id| id.as_str()) == Some(vault_id) {
                            if v.get("suspended").and_then(|s| s.as_bool()) == Some(true) {
                                return Err("Profile is suspended by Administrator".to_string());
                            }
                            if check_freeze && (v.get("legal_hold_freeze_writes").and_then(|s| s.as_str()) == Some("true") ||
                                                v.get("legal_hold_freeze_writes").and_then(|s| s.as_bool()) == Some(true)) {
                                return Err("Profile is frozen under Legal Hold".to_string());
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

async fn execute_sync_job(job: SyncJob, state: AppState, app_handle: tauri::AppHandle) -> Result<(), String> {
    let pool = state.get_db().await?;
    let history_id = uuid::Uuid::new_v4().to_string();
    let started_at = Utc::now().to_rfc3339();

    // Insert initial transfer history record
    let _ = sqlx::query(
        r#"
        INSERT INTO transfer_history (id, profile_id, direction, local_path, remote_path, status, started_at)
        VALUES (?, ?, ?, ?, ?, 'inprogress', ?)
        "#,
    )
    .bind(&history_id)
    .bind(job.dest_profile.as_ref().or(job.source_profile.as_ref()))
    .bind(&job.direction)
    .bind(if job.direction == "upload" { &job.source_path } else { &job.dest_path })
    .bind(if job.direction == "upload" { &job.dest_path } else { &job.source_path })
    .bind(&started_at)
    .execute(&pool)
    .await;

    let result = async {
        // 1. Resolve source provider
        let source_prov = match &job.source_profile {
            Some(pid) => {
                let profile = connection_profiles::get_profile(&pool, pid)
                    .await
                    .map_err(|e| format!("Load source profile: {}", e))?;
                is_profile_suspended_or_frozen(&pool, &profile.tags, false).await
                    .map_err(|e| format!("Sync source error: {}", e))?;
                
                let mp = state.master_password.read().await;
                let pass = decrypt_profile_password(&pool, &*mp, &profile).await?;
                
                let config = ConnectionConfig {
                    protocol: profile.protocol,
                    host: profile.host,
                    port: profile.port,
                    username: profile.username,
                    credential_id: pass,
                    options: profile.options,
                };
                
                let mut prov = ProviderRegistry::create(config.protocol)
                    .map_err(|e| format!("Create source provider: {}", e))?;
                prov.connect(&config).await.map_err(|e| format!("Connect source: {}", e))?;
                Some(prov)
            }
            None => None,
        };

        // 2. Resolve dest provider
        let dest_prov = match &job.dest_profile {
            Some(pid) => {
                let profile = connection_profiles::get_profile(&pool, pid)
                    .await
                    .map_err(|e| format!("Load dest profile: {}", e))?;
                is_profile_suspended_or_frozen(&pool, &profile.tags, true).await
                    .map_err(|e| format!("Sync dest error: {}", e))?;
                
                let mp = state.master_password.read().await;
                let pass = decrypt_profile_password(&pool, &*mp, &profile).await?;
                
                let config = ConnectionConfig {
                    protocol: profile.protocol,
                    host: profile.host,
                    port: profile.port,
                    username: profile.username,
                    credential_id: pass,
                    options: profile.options,
                };
                
                let mut prov = ProviderRegistry::create(config.protocol)
                    .map_err(|e| format!("Create dest provider: {}", e))?;
                prov.connect(&config).await.map_err(|e| format!("Connect dest: {}", e))?;
                Some(prov)
            }
            None => None,
        };

        // 3. Perform transfer
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<TransferProgress>();
        let win = app_handle.clone();
        tokio::spawn(async move {
            while let Some(progress) = rx.recv().await {
                let _ = win.emit("transfer-progress", &progress);
            }
        });

        let local_prov = LocalProvider::new();
        let engine = TransferEngine::new();
        let controller = TransferController::new();

        controller.is_sync_operation.store(true, std::sync::atomic::Ordering::Relaxed);
        *controller.job_id.lock().unwrap() = Some(job.id.clone());
        *controller.sqlite_pool.lock().unwrap() = Some(pool.clone());
        *controller.source_root.lock().unwrap() = Some(job.source_path.clone());
        *controller.dest_root.lock().unwrap() = Some(job.dest_path.clone());

        let src_ref: &dyn filepilot_core::provider::TransferProvider = match &source_prov {
            Some(p) => &**p,
            None => &local_prov,
        };
        let dst_ref: &dyn filepilot_core::provider::TransferProvider = match &dest_prov {
            Some(p) => &**p,
            None => &local_prov,
        };

        engine
            .transfer_dir(
                src_ref,
                dst_ref,
                &job.source_path,
                &job.dest_path,
                &history_id,
                tx,
                Some(&controller),
            )
            .await
            .map_err(|e| format!("Transfer dir: {}", e))?;

        Ok::<(), String>(())
    }
    .await;

    let completed_at = Utc::now().to_rfc3339();
    match result {
        Ok(_) => {
            info!("Scheduled job '{}' completed successfully", job.name);
            let _ = crate::commands::settings::send_webhook_notification(
                &pool,
                &format!("✅ Backup Scheduler: Job '{}' completed successfully.", job.name)
            ).await;
            let _ = sqlx::query(
                "UPDATE transfer_history SET status = 'completed', completed_at = ? WHERE id = ?",
            )
            .bind(&completed_at)
            .bind(&history_id)
            .execute(&pool)
            .await;
        }
        Err(e) => {
            error!("Scheduled job '{}' failed: {}", job.name, e);
            let _ = crate::commands::settings::send_webhook_notification(
                &pool,
                &format!("❌ Backup Scheduler: Job '{}' failed: {}", job.name, e)
            ).await;
            let _ = sqlx::query(
                "UPDATE transfer_history SET status = 'failed', completed_at = ?, error_message = ? WHERE id = ?",
            )
            .bind(&completed_at)
            .bind(&e)
            .bind(&history_id)
            .execute(&pool)
            .await;
        }
    }

    Ok(())
}
