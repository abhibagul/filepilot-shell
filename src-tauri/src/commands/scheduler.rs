use crate::state::AppState;
use crate::scheduler::SyncJob;
use tauri::State;
use uuid::Uuid;
use std::str::FromStr;

#[tauri::command]
pub async fn list_sync_jobs(
    state: State<'_, AppState>,
) -> Result<Vec<SyncJob>, String> {
    let pool = state.get_db().await?;
    let jobs = sqlx::query_as::<_, SyncJob>("SELECT * FROM sync_jobs ORDER BY created_at DESC")
        .fetch_all(&pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(jobs)
}

fn normalize_cron(schedule: &str) -> String {
    let trimmed = schedule.trim();
    if trimmed.split_whitespace().count() == 5 {
        format!("0 {}", trimmed)
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub async fn create_sync_job(
    state: State<'_, AppState>,
    name: String,
    source_profile: Option<String>,
    source_path: String,
    dest_profile: Option<String>,
    dest_path: String,
    direction: String,
    schedule: String,
) -> Result<String, String> {
    let pool = state.get_db().await?;
    let id = Uuid::new_v4().to_string();
    
    // Validate cron expression
    let normalized = normalize_cron(&schedule);
    cron::Schedule::from_str(&normalized)
        .map_err(|e| format!("Invalid cron expression: {}", e))?;

    sqlx::query(
        r#"
        INSERT INTO sync_jobs (id, name, source_profile, source_path, dest_profile, dest_path, direction, schedule, enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
        "#,
    )
    .bind(&id)
    .bind(&name)
    .bind(&source_profile)
    .bind(&source_path)
    .bind(&dest_profile)
    .bind(&dest_path)
    .bind(&direction)
    .bind(&schedule)
    .execute(&pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(id)
}

#[tauri::command]
pub async fn delete_sync_job(
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let pool = state.get_db().await?;
    sqlx::query("DELETE FROM sync_jobs WHERE id = ?")
        .bind(&id)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn toggle_sync_job(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<(), String> {
    let pool = state.get_db().await?;
    sqlx::query("UPDATE sync_jobs SET enabled = ? WHERE id = ?")
        .bind(if enabled { 1 } else { 0 })
        .bind(&id)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}
