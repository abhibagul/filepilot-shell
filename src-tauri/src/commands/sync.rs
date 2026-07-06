use crate::AppState;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::State;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SyncDifference {
    pub name: String,
    pub path: String,       // Relative path from root
    pub local_path: String,  // Full local path
    pub remote_path: String, // Full remote path
    pub size: Option<u64>,
    pub action: String,     // "upload", "download", "delete_local", "delete_remote", "in_sync"
    pub reason: String,     // "missing_remote", "missing_local", "newer_local", "newer_remote", "size_mismatch", "identical"
}

#[derive(Debug, Deserialize)]
pub struct SyncOptions {
    pub local_dir: String,
    pub remote_dir: String,
    pub connection_id: String,
    pub direction: String, // "upload", "download", "two-way"
    pub ignore_patterns: Vec<String>,
    pub job_id: Option<String>,
}

fn collect_local_recursive(
    dir: &Path,
    base_dir: &Path,
    ignore_patterns: &[String],
    entries: &mut Vec<(String, PathBuf, u64, DateTime<Utc>)>,
) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();

            if ignore_patterns.iter().any(|pat| name.contains(pat)) {
                continue;
            }

            if path.is_dir() {
                collect_local_recursive(&path, base_dir, ignore_patterns, entries);
            } else if path.is_file() {
                if let Ok(meta) = entry.metadata() {
                    let rel_path = path.strip_prefix(base_dir)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .to_string()
                        .replace('\\', "/");
                    let modified = meta.modified()
                        .ok()
                        .map(DateTime::<Utc>::from)
                        .unwrap_or_else(Utc::now);
                    entries.push((rel_path, path, meta.len(), modified));
                }
            }
        }
    }
}

use std::pin::Pin;
use std::future::Future;

fn collect_remote_recursive<'a>(
    provider: &'a dyn filepilot_core::provider::TransferProvider,
    dir: String,
    base_dir: &'a str,
    ignore_patterns: &'a [String],
    entries: &'a mut Vec<(String, String, u64, DateTime<Utc>)>,
) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
    Box::pin(async move {
        if let Ok(remote_entries) = provider.list_dir(&dir).await {
            for entry in remote_entries {
                let name = &entry.name;
                if name == ".." || name == "." {
                    continue;
                }

                if ignore_patterns.iter().any(|pat| name.contains(pat)) {
                    continue;
                }

                if entry.entry_type == filepilot_core::provider::EntryType::Directory {
                    if entry.path != dir && !entry.path.is_empty() {
                        collect_remote_recursive(provider, entry.path.clone(), base_dir, ignore_patterns, entries).await?;
                    }
                } else if entry.entry_type == filepilot_core::provider::EntryType::File {
                    let mut rel_path = if entry.path.starts_with(base_dir) {
                        let mut r = entry.path[base_dir.len()..].to_string();
                        if r.starts_with('/') || r.starts_with('\\') {
                            r = r[1..].to_string();
                        }
                        r
                    } else {
                        entry.name.clone()
                    };
                    rel_path = rel_path.replace('\\', "/");

                    let size = entry.size.unwrap_or(0);
                    let modified = entry.modified.map(|dt| DateTime::<Utc>::from(dt)).unwrap_or_else(Utc::now);
                    entries.push((rel_path, entry.path.clone(), size, modified));
                }
            }
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn compare_directories(
    state: State<'_, AppState>,
    options: SyncOptions,
) -> Result<Vec<SyncDifference>, String> {
    let local_base = Path::new(&options.local_dir);
    let mut local_items = Vec::new();
    collect_local_recursive(local_base, local_base, &options.ignore_patterns, &mut local_items);

    let mut remote_items = Vec::new();
    if options.connection_id != "local" {
        let connections = state.connections.read().await;
        let active = connections.get(&options.connection_id)
            .ok_or_else(|| "Connection not found".to_string())?;
        let provider = active.provider.read().await;
        collect_remote_recursive(&**provider, options.remote_dir.clone(), &options.remote_dir, &options.ignore_patterns, &mut remote_items).await?;
    }

    let mut local_map = HashMap::new();
    for (rel, path, size, modified) in local_items {
        local_map.insert(rel, (path, size, modified));
    }

    let mut remote_map = HashMap::new();
    for (rel, path, size, modified) in remote_items {
        remote_map.insert(rel, (path, size, modified));
    }

    // Determine job_id and fetch last synced states
    use sha2::Digest;
    let job_id = options.job_id.clone().unwrap_or_else(|| {
        let combo = format!("adhoc:{}|{}", options.local_dir, options.remote_dir);
        let mut hasher = sha2::Sha256::new();
        hasher.update(combo.as_bytes());
        format!("{:x}", hasher.finalize())
    });

    let pool = state.get_db().await.map_err(|e| e.to_string())?;
    let states_list = sqlx::query_as::<_, (String, i64, String)>(
        "SELECT file_path, last_sync_size, last_sync_mtime FROM sync_file_states WHERE job_id = ?"
    )
    .bind(&job_id)
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    let mut state_map = HashMap::new();
    for (file_path, size, mtime) in states_list {
        state_map.insert(file_path, (size, mtime));
    }

    let mut differences = Vec::new();

    // 1. Process local items
    for (rel, (l_path, l_size, l_modified)) in &local_map {
        let l_full = l_path.to_string_lossy().to_string();
        let r_full = if options.remote_dir.ends_with('/') {
            format!("{}{}", options.remote_dir, rel)
        } else {
            format!("{}/{}", options.remote_dir, rel)
        };

        if let Some((r_path, r_size, r_modified)) = remote_map.get(rel) {
            // Exists on both sides. Check if there is a conflict.
            let mut is_conflict = false;
            if let Some((last_size, last_mtime_str)) = state_map.get(rel) {
                let last_mtime = chrono::DateTime::parse_from_rfc3339(last_mtime_str).ok();
                
                let dest_changed = *r_size as i64 != *last_size || 
                    last_mtime.map(|lm| (lm.timestamp() - r_modified.timestamp()).abs() > 2).unwrap_or(true);
                    
                let src_changed = *l_size as i64 != *last_size || 
                    last_mtime.map(|lm| (lm.timestamp() - l_modified.timestamp()).abs() > 2).unwrap_or(true);
                    
                if dest_changed && src_changed {
                    is_conflict = true;
                }
            }

            if is_conflict {
                differences.push(SyncDifference {
                    name: l_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                    path: rel.clone(),
                    local_path: l_full,
                    remote_path: r_path.clone(),
                    size: Some(*l_size),
                    action: "conflict".to_string(),
                    reason: "conflict".to_string(),
                });
            } else if l_size != r_size {
                let action = if options.direction == "upload" {
                    "upload".to_string()
                } else if options.direction == "download" {
                    "download".to_string()
                } else {
                    if l_modified > r_modified { "upload".to_string() } else { "download".to_string() }
                };
                differences.push(SyncDifference {
                    name: l_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                    path: rel.clone(),
                    local_path: l_full,
                    remote_path: r_path.clone(),
                    size: Some(*l_size),
                    action,
                    reason: "size_mismatch".to_string(),
                });
            } else if l_modified > r_modified {
                differences.push(SyncDifference {
                    name: l_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                    path: rel.clone(),
                    local_path: l_full,
                    remote_path: r_path.clone(),
                    size: Some(*l_size),
                    action: if options.direction == "download" { "in_sync".to_string() } else { "upload".to_string() },
                    reason: "newer_local".to_string(),
                });
            } else if r_modified > l_modified {
                differences.push(SyncDifference {
                    name: l_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                    path: rel.clone(),
                    local_path: l_full,
                    remote_path: r_path.clone(),
                    size: Some(*l_size),
                    action: if options.direction == "upload" { "in_sync".to_string() } else { "download".to_string() },
                    reason: "newer_remote".to_string(),
                });
            } else {
                differences.push(SyncDifference {
                    name: l_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                    path: rel.clone(),
                    local_path: l_full,
                    remote_path: r_path.clone(),
                    size: Some(*l_size),
                    action: "in_sync".to_string(),
                    reason: "identical".to_string(),
                });
            }
        } else {
            // Missing on remote
            let action = if options.direction == "download" {
                "in_sync".to_string()
            } else {
                "upload".to_string()
            };
            differences.push(SyncDifference {
                name: l_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                path: rel.clone(),
                local_path: l_full,
                remote_path: r_full,
                size: Some(*l_size),
                action,
                reason: "missing_remote".to_string(),
            });
        }
    }

    // 2. Process remote items missing from local
    for (rel, (r_path, r_size, _r_modified)) in &remote_map {
        if !local_map.contains_key(rel) {
            let l_full = local_base.join(rel.replace('/', "\\")).to_string_lossy().to_string();
            let action = if options.direction == "upload" {
                "in_sync".to_string()
            } else {
                "download".to_string()
            };
            differences.push(SyncDifference {
                name: r_path.split(|c| c == '/' || c == '\\').last().unwrap_or_default().to_string(),
                path: rel.clone(),
                local_path: l_full,
                remote_path: r_path.clone(),
                size: Some(*r_size),
                action,
                reason: "missing_local".to_string(),
            });
        }
    }

    Ok(differences)
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SyncConflict {
    pub id: String,
    pub job_id: String,
    pub file_path: String,
    pub local_path: String,
    pub remote_path: String,
    pub local_size: Option<i64>,
    pub local_mtime: Option<String>,
    pub remote_size: Option<i64>,
    pub remote_mtime: Option<String>,
}

#[tauri::command]
pub async fn get_unresolved_conflicts(
    state: State<'_, AppState>,
) -> Result<Vec<SyncConflict>, String> {
    let pool = state.get_db().await.map_err(|e| e.to_string())?;
    let conflicts = sqlx::query_as::<_, (String, String, String, String, String, Option<i64>, Option<String>, Option<i64>, Option<String>)>(
        "SELECT id, job_id, file_path, local_path, remote_path, local_size, local_mtime, remote_size, remote_mtime FROM sync_conflicts WHERE resolved = 0"
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| e.to_string())?;

    let list = conflicts.into_iter().map(|c| SyncConflict {
        id: c.0,
        job_id: c.1,
        file_path: c.2,
        local_path: c.3,
        remote_path: c.4,
        local_size: c.5,
        local_mtime: c.6,
        remote_size: c.7,
        remote_mtime: c.8,
    }).collect();

    Ok(list)
}

#[tauri::command]
pub async fn resolve_conflict(
    state: State<'_, AppState>,
    conflict_id: String,
    resolution: String, // "keep_local", "keep_remote", "keep_both", "skip"
) -> Result<(), String> {
    let pool = state.get_db().await.map_err(|e| e.to_string())?;
    
    let conflict = sqlx::query_as::<_, (String, String, String, String, String, Option<i64>, Option<String>, Option<i64>, Option<String>)>(
        "SELECT id, job_id, file_path, local_path, remote_path, local_size, local_mtime, remote_size, remote_mtime FROM sync_conflicts WHERE id = ?"
    )
    .bind(&conflict_id)
    .fetch_one(&pool)
    .await
    .map_err(|e| format!("Conflict not found: {}", e))?;

    let job_id = conflict.1;
    let file_path = conflict.2;

    match resolution.as_str() {
        "keep_local" => {
            sqlx::query("UPDATE sync_conflicts SET resolved = 1 WHERE id = ?")
                .bind(&conflict_id)
                .execute(&pool)
                .await
                .map_err(|e| e.to_string())?;
        }
        "keep_remote" => {
            sqlx::query("UPDATE sync_conflicts SET resolved = 1 WHERE id = ?")
                .bind(&conflict_id)
                .execute(&pool)
                .await
                .map_err(|e| e.to_string())?;
                
            let size = conflict.7.unwrap_or(0);
            let mtime = conflict.8.unwrap_or_default();
            sqlx::query("INSERT OR REPLACE INTO sync_file_states (job_id, file_path, last_sync_size, last_sync_mtime) VALUES (?, ?, ?, ?)")
                .bind(&job_id)
                .bind(&file_path)
                .bind(size)
                .bind(&mtime)
                .execute(&pool)
                .await
                .map_err(|e| e.to_string())?;
        }
        "keep_both" => {
            sqlx::query("UPDATE sync_conflicts SET resolved = 1 WHERE id = ?")
                .bind(&conflict_id)
                .execute(&pool)
                .await
                .map_err(|e| e.to_string())?;
        }
        "skip" => {
            sqlx::query("UPDATE sync_conflicts SET resolved = 1 WHERE id = ?")
                .bind(&conflict_id)
                .execute(&pool)
                .await
                .map_err(|e| e.to_string())?;
                
            let size = conflict.7.unwrap_or(0);
            let mtime = conflict.8.unwrap_or_default();
            sqlx::query("INSERT OR REPLACE INTO sync_file_states (job_id, file_path, last_sync_size, last_sync_mtime) VALUES (?, ?, ?, ?)")
                .bind(&job_id)
                .bind(&file_path)
                .bind(size)
                .bind(&mtime)
                .execute(&pool)
                .await
                .map_err(|e| e.to_string())?;
        }
        _ => return Err("Invalid resolution".to_string()),
    }

    Ok(())
}
