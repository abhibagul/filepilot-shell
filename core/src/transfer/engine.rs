use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;
use tracing::{info, warn};
use std::pin::Pin;
use std::future::Future;
use std::sync::atomic::Ordering;
use chrono::Timelike;
use sha2::Digest;

use super::progress::{TransferProgress, TransferStatus};
use super::controller::TransferController;
use crate::provider::TransferProvider;

/// The transfer engine orchestrates file transfers between providers.
///
/// It uses streaming I/O (read_file → write_file) with configurable
/// buffer sizes and emits progress events via a channel.
pub struct TransferEngine {
    /// Buffer size for chunked I/O (default 256KB).
    buffer_size: usize,
}

impl Default for TransferEngine {
    fn default() -> Self {
        Self {
            buffer_size: 256 * 1024, // 256KB chunks
        }
    }
}

impl TransferEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_buffer_size(mut self, size: usize) -> Self {
        self.buffer_size = size;
        self
    }

    /// Transfer a single file from source provider to destination provider.
    ///
    /// Streams bytes from `source.read_file()` into `dest.write_file()` in chunks,
    /// sending `TransferProgress` updates through the provided channel.
    pub async fn transfer_file(
        &self,
        source: &dyn TransferProvider,
        dest: &dyn TransferProvider,
        source_path: &str,
        dest_path: &str,
        transfer_id: &str,
        progress_tx: mpsc::UnboundedSender<TransferProgress>,
        controller: Option<&TransferController>,
    ) -> Result<(), crate::error::FilePilotError> {
        // Get source file metadata for total size
        let stat = source.stat(source_path).await?;
        let total_bytes = stat.size;
        let is_upload = source.protocol() == crate::provider::Protocol::Local;

        // DB / Sync flags setup
        let mut db_pool: Option<sqlx::SqlitePool> = None;
        let mut job_id: Option<String> = None;
        let mut is_sync = false;

        if let Some(ctrl) = controller {
            is_sync = ctrl.is_sync_operation.load(Ordering::Relaxed);
            if is_sync {
                db_pool = ctrl.sqlite_pool.lock().unwrap().clone();
                job_id = ctrl.job_id.lock().unwrap().clone();
            }
        }

        // Check destination file existence and handle sync conflicts
        let mut dest_exists = false;
        let mut dest_stat = None;
        if let Ok(st) = dest.stat(dest_path).await {
            dest_exists = true;
            dest_stat = Some(st);
        }

        let mut file_path = dest_path.to_string();
        if let Some(ctrl) = controller {
            if let Some(ref d_root) = *ctrl.dest_root.lock().unwrap() {
                if dest_path.starts_with(d_root) {
                    file_path = dest_path[d_root.len()..].trim_start_matches(['/', '\\']).to_string().replace('\\', "/");
                }
            }
        }

        if is_sync {
            if let (Some(ref pool), Some(ref jid)) = (&db_pool, &job_id) {
                if dest_exists {
                    // Fetch last synced state
                    let last_state = sqlx::query_as::<_, (i64, String)>(
                        "SELECT last_sync_size, last_sync_mtime FROM sync_file_states WHERE job_id = ? AND file_path = ?"
                    )
                    .bind(jid)
                    .bind(&file_path)
                    .fetch_optional(pool)
                    .await;

                    if let Ok(Some((last_size, last_mtime_str))) = last_state {
                        let dest_size = dest_stat.as_ref().unwrap().size.unwrap_or(0) as i64;
                        let dest_mtime = dest_stat.as_ref().unwrap().modified.clone();
                        
                        let last_mtime = chrono::DateTime::parse_from_rfc3339(&last_mtime_str).ok();

                        let mut dest_changed = dest_size != last_size;
                        if let (Some(lm), Some(dm)) = (last_mtime, dest_mtime) {
                            let diff = (lm.timestamp() - dm.timestamp()).abs();
                            if diff > 2 {
                                dest_changed = true;
                            }
                        }

                        let src_size = stat.size.unwrap_or(0) as i64;
                        let src_mtime = stat.modified.clone();

                        let mut src_changed = src_size != last_size;
                        if let (Some(lm), Some(sm)) = (last_mtime, src_mtime) {
                            let diff = (lm.timestamp() - sm.timestamp()).abs();
                            if diff > 2 {
                                src_changed = true;
                            }
                        }

                        if dest_changed && src_changed {
                            info!("Genuine conflict detected for: {}", dest_path);
                            let conflict_id = uuid::Uuid::new_v4().to_string();
                            let src_mtime_val = stat.modified.map(|dt| dt.to_rfc3339()).unwrap_or_default();
                            let dest_mtime_val = dest_stat.as_ref().unwrap().modified.map(|dt| dt.to_rfc3339()).unwrap_or_default();
                            let _ = sqlx::query(
                                "INSERT OR REPLACE INTO sync_conflicts (id, job_id, file_path, local_path, remote_path, local_size, local_mtime, remote_size, remote_mtime, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
                            )
                            .bind(&conflict_id)
                            .bind(jid)
                            .bind(&file_path)
                            .bind(source_path)
                            .bind(dest_path)
                            .bind(stat.size.unwrap_or(0) as i64)
                            .bind(&src_mtime_val)
                            .bind(dest_stat.as_ref().unwrap().size.unwrap_or(0) as i64)
                            .bind(&dest_mtime_val)
                            .execute(pool)
                            .await;

                            let _ = progress_tx.send(TransferProgress {
                                id: transfer_id.to_string(),
                                source_path: source_path.to_string(),
                                dest_path: dest_path.to_string(),
                                is_upload,
                                total_bytes,
                                transferred_bytes: 0,
                                speed_bps: 0,
                                eta_seconds: None,
                                status: TransferStatus::Failed,
                                error: Some("Sync Conflict: modified on both sides".to_string()),
                            });

                            return Ok(()); // Skip the conflicting file
                        }
                    }
                }
            }
        }

        // Resumable uploads temporary file
        let dest_partial_path = format!("{}.filepilot-partial", dest_path);
        let mut offset = 0u64;

        if let Ok(partial_stat) = dest.stat(&dest_partial_path).await {
            let partial_size = partial_stat.size.unwrap_or(0);
            if partial_size > 0 {
                let total_sz = total_bytes.unwrap_or(0);
                if total_sz > 0 && partial_size <= total_sz {
                    let mut integrity_ok = true;
                    if source.protocol() == crate::provider::Protocol::Local && dest.protocol() == crate::provider::Protocol::Local {
                        if let (Ok(src_partial_hash), Ok(dest_partial_hash)) = (
                            self.compute_provider_sha256_range(source, source_path, partial_size).await,
                            self.compute_provider_sha256_range(dest, &dest_partial_path, partial_size).await
                        ) {
                            if src_partial_hash != dest_partial_hash {
                                integrity_ok = false;
                                warn!("Partial file integrity mismatch. Discarding partial file.");
                            }
                        } else {
                            integrity_ok = false;
                        }
                    }
                    if integrity_ok {
                        offset = partial_size;
                        info!("Resuming upload from offset: {}", offset);
                    } else {
                        let _ = dest.delete_file(&dest_partial_path).await;
                    }
                } else {
                    let _ = dest.delete_file(&dest_partial_path).await;
                }
            }
        }

        // Open streams (use partial path for destination writing)
        let mut reader = source.read_file(source_path, offset).await?;
        let mut writer = dest.write_file(&dest_partial_path, offset, total_bytes).await?;

        let mut transferred: u64 = offset;
        let mut buffer = vec![0u8; self.buffer_size];
        let start_time = std::time::Instant::now();
        let mut last_tick = std::time::Instant::now();

        // Send initial progress
        let _ = progress_tx.send(TransferProgress {
            id: transfer_id.to_string(),
            source_path: source_path.to_string(),
            dest_path: dest_path.to_string(),
            is_upload,
            total_bytes,
            transferred_bytes: transferred,
            speed_bps: 0,
            eta_seconds: None,
            status: TransferStatus::InProgress,
            error: None,
        });

        loop {
            // Cancel check
            if let Some(ctrl) = controller {
                if ctrl.is_cancelled.load(Ordering::Relaxed) {
                    let _ = progress_tx.send(TransferProgress {
                        id: transfer_id.to_string(),
                        source_path: source_path.to_string(),
                        dest_path: dest_path.to_string(),
                        is_upload,
                        total_bytes,
                        transferred_bytes: transferred,
                        speed_bps: 0,
                        eta_seconds: None,
                        status: TransferStatus::Cancelled,
                        error: Some("Cancelled by user".to_string()),
                    });
                    return Err(crate::error::FilePilotError::Transfer("Cancelled by user".to_string()));
                }

                // Pause check
                while ctrl.is_paused.load(Ordering::Relaxed) {
                    if ctrl.is_cancelled.load(Ordering::Relaxed) {
                        return Err(crate::error::FilePilotError::Transfer("Cancelled by user".to_string()));
                    }
                    let _ = progress_tx.send(TransferProgress {
                        id: transfer_id.to_string(),
                        source_path: source_path.to_string(),
                        dest_path: dest_path.to_string(),
                        is_upload,
                        total_bytes,
                        transferred_bytes: transferred,
                        speed_bps: 0,
                        eta_seconds: None,
                        status: TransferStatus::Paused,
                        error: None,
                    });
                    tokio::time::sleep(tokio::time::Duration::from_millis(150)).await;
                }
            }

            let bytes_read = reader.read(&mut buffer).await.map_err(|e| {
                crate::error::FilePilotError::Transfer(format!("Read error: {}", e))
            })?;

            if bytes_read == 0 {
                break; // EOF
            }

            writer
                .write_all(&buffer[..bytes_read])
                .await
                .map_err(|e| {
                    crate::error::FilePilotError::Transfer(format!("Write error: {}", e))
                })?;

            transferred += bytes_read as u64;

            // Speed throttling
            let mut limit = 0u64;
            if let Some(ctrl) = controller {
                limit = ctrl.speed_limit_bps.load(Ordering::Relaxed);
                if ctrl.bandwidth_scheduling_active.load(Ordering::Relaxed) {
                    let hour = chrono::Local::now().time().hour();
                    let start = ctrl.bandwidth_scheduled_start_hour.load(Ordering::Relaxed);
                    let end = ctrl.bandwidth_scheduled_end_hour.load(Ordering::Relaxed);
                    let active_limit = ctrl.bandwidth_scheduled_limit.load(Ordering::Relaxed);
                    
                    let is_in_hours = if start <= end {
                        hour >= start && hour < end
                    } else {
                        hour >= start || hour < end
                    };
                    
                    if is_in_hours {
                        limit = active_limit;
                    }
                }
            }

            if limit > 0 {
                let target_duration = std::time::Duration::from_secs_f64(bytes_read as f64 / limit as f64);
                let elapsed = last_tick.elapsed();
                if elapsed < target_duration {
                    tokio::time::sleep(target_duration - elapsed).await;
                }
                last_tick = std::time::Instant::now();
            }

            let elapsed = start_time.elapsed().as_secs_f64();
            let speed_bps = if elapsed > 0.0 {
                ((transferred - offset) as f64 / elapsed) as u64
            } else {
                0
            };

            let eta_seconds = if speed_bps > 0 {
                total_bytes.map(|total| {
                    let remaining = total.saturating_sub(transferred);
                    remaining / speed_bps
                })
            } else {
                None
            };

            let _ = progress_tx.send(TransferProgress {
                id: transfer_id.to_string(),
                source_path: source_path.to_string(),
                dest_path: dest_path.to_string(),
                is_upload,
                total_bytes,
                transferred_bytes: transferred,
                speed_bps,
                eta_seconds,
                status: TransferStatus::InProgress,
                error: None,
            });
        }

        // Flush and shutdown writer to finalize transfer (especially important for cloud/S3 providers)
        writer.flush().await.map_err(|e| {
            crate::error::FilePilotError::Transfer(format!("Flush error: {}", e))
        })?;
        tokio::io::AsyncWriteExt::shutdown(&mut writer).await.map_err(|e| {
            crate::error::FilePilotError::Transfer(format!("Shutdown error: {}", e))
        })?;

        // Drop writer to release file lock before backup or rename
        drop(writer);

        // Integrity Checksum Verification
        if let Some(ctrl) = controller {
            if ctrl.integrity_check_active.load(Ordering::Relaxed) {
                let _ = progress_tx.send(TransferProgress {
                    id: transfer_id.to_string(),
                    source_path: source_path.to_string(),
                    dest_path: dest_path.to_string(),
                    is_upload,
                    total_bytes,
                    transferred_bytes: transferred,
                    speed_bps: 0,
                    eta_seconds: None,
                    status: TransferStatus::InProgress,
                    error: Some("Verifying checksum integrity (SHA-256)...".to_string()),
                });

                let src_hash = self.compute_provider_sha256(source, source_path).await?;
                let dest_hash = self.compute_provider_sha256(dest, &dest_partial_path).await?;
                if src_hash != dest_hash {
                    let _ = dest.delete_file(&dest_partial_path).await;
                    return Err(crate::error::FilePilotError::Transfer(format!(
                        "Integrity check failed: checksum mismatch"
                    )));
                }
                info!("Integrity check passed! Hash matches: {}", src_hash);
            }
        }

        // Overwrite safety: Create pre-overwrite backup
        if is_sync && dest_exists {
            info!("Creating pre-overwrite backup for: {}", dest_path);
            let backup_dir = format!(".filepilot-sync-backups/{}", job_id.as_deref().unwrap_or("default"));
            let _ = tokio::fs::create_dir_all(&backup_dir).await;
            
            let timestamp = chrono::Utc::now().timestamp();
            let sanitized_filename = dest_path.replace(['/', '\\', ':', '*'], "_");
            let backup_path = format!("{}/{}_{}.bak", backup_dir, sanitized_filename, timestamp);
            
            if let Ok(mut backup_reader) = dest.read_file(dest_path, 0).await {
                if let Ok(mut backup_file) = tokio::fs::File::create(&backup_path).await {
                    let mut b_buffer = vec![0u8; 64 * 1024];
                    loop {
                        if let Ok(bytes_read) = tokio::io::AsyncReadExt::read(&mut backup_reader, &mut b_buffer).await {
                            if bytes_read == 0 {
                                break;
                            }
                            if backup_file.write_all(&b_buffer[..bytes_read]).await.is_err() {
                                break;
                            }
                        } else {
                            break;
                        }
                    }
                    let _ = backup_file.flush().await;
                    info!("Successfully created backup: {}", backup_path);
                }
            }
            // Remove existing destination file before renaming partial
            let _ = dest.delete_file(dest_path).await;
        } else if dest_exists {
            // Remove existing destination file before renaming partial
            let _ = dest.delete_file(dest_path).await;
        }

        // Rename the partial file to final path
        dest.rename(&dest_partial_path, dest_path).await.map_err(|e| {
            crate::error::FilePilotError::Transfer(format!("Rename completed file failed: {}", e))
        })?;

        // Update sync history state
        if is_sync {
            if let (Some(ref pool), Some(ref jid)) = (&db_pool, &job_id) {
                let new_mtime = stat.modified.map(|dt| dt.to_rfc3339()).unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
                let new_size = stat.size.unwrap_or(0) as i64;
                let _ = sqlx::query(
                    "INSERT OR REPLACE INTO sync_file_states (job_id, file_path, last_sync_size, last_sync_mtime) VALUES (?, ?, ?, ?)"
                )
                .bind(jid)
                .bind(&file_path)
                .bind(new_size)
                .bind(&new_mtime)
                .execute(pool)
                .await;
                info!("Updated sync state for {}: size={}, mtime={}", dest_path, new_size, new_mtime);
            }
        }

        // Send completion
        let _elapsed = start_time.elapsed();
        let _ = progress_tx.send(TransferProgress {
            id: transfer_id.to_string(),
            source_path: source_path.to_string(),
            dest_path: dest_path.to_string(),
            is_upload,
            total_bytes,
            transferred_bytes: transferred,
            speed_bps: 0,
            eta_seconds: Some(0),
            status: TransferStatus::Completed,
            error: None,
        });

        Ok(())
    }

    /// Recursively transfer a directory from source provider to destination provider.
    pub fn transfer_dir<'a>(
        &'a self,
        source: &'a dyn TransferProvider,
        dest: &'a dyn TransferProvider,
        source_path: &'a str,
        dest_path: &'a str,
        transfer_id: &'a str,
        progress_tx: mpsc::UnboundedSender<TransferProgress>,
        controller: Option<&'a TransferController>,
    ) -> Pin<Box<dyn Future<Output = Result<(), crate::error::FilePilotError>> + Send + 'a>> {
        Box::pin(async move {
            // Create destination directory
            dest.mkdir(dest_path, true).await?;

            // List directory entries
            let entries = source.list_dir(source_path).await?;
            for entry in entries {
                let mut relative_name = entry.name.clone();
                if dest.protocol() == crate::provider::Protocol::Local && cfg!(target_os = "windows") {
                    relative_name = sanitize_filename_for_windows(&relative_name);
                }

                let next_source = format!("{}/{}", source_path.trim_end_matches('/'), entry.name);
                let next_dest = format!("{}/{}", dest_path.trim_end_matches('/'), relative_name);

                match entry.entry_type {
                    crate::provider::EntryType::Directory => {
                        self.transfer_dir(source, dest, &next_source, &next_dest, transfer_id, progress_tx.clone(), controller).await?;
                    }
                    _ => {
                        self.transfer_file(source, dest, &next_source, &next_dest, transfer_id, progress_tx.clone(), controller).await?;
                    }
                }
            }
            Ok(())
        })
    }

    async fn compute_provider_sha256(
        &self,
        provider: &dyn TransferProvider,
        path: &str,
    ) -> Result<String, crate::error::FilePilotError> {
        let mut reader = provider.read_file(path, 0).await
            .map_err(|e| crate::error::FilePilotError::Transfer(format!("Hash read failed: {}", e)))?;
        
        let mut hasher = sha2::Sha256::new();
        let mut buffer = vec![0u8; 64 * 1024];
        
        loop {
            let bytes_read = tokio::io::AsyncReadExt::read(&mut reader, &mut buffer).await
                .map_err(|e| crate::error::FilePilotError::Transfer(format!("Hash I/O error: {}", e)))?;
            if bytes_read == 0 {
                break;
            }
            hasher.update(&buffer[..bytes_read]);
        }
        
        Ok(format!("{:x}", hasher.finalize()))
    }

    async fn compute_provider_sha256_range(
        &self,
        provider: &dyn TransferProvider,
        path: &str,
        range_limit: u64,
    ) -> Result<String, crate::error::FilePilotError> {
        let mut reader = provider.read_file(path, 0).await
            .map_err(|e| crate::error::FilePilotError::Transfer(format!("Hash read failed: {}", e)))?;
        
        let mut hasher = sha2::Sha256::new();
        let mut buffer = vec![0u8; 64 * 1024];
        let mut remaining = range_limit;
        
        while remaining > 0 {
            let chunk_size = std::cmp::min(buffer.len() as u64, remaining) as usize;
            let bytes_read = tokio::io::AsyncReadExt::read(&mut reader, &mut buffer[..chunk_size]).await
                .map_err(|e| crate::error::FilePilotError::Transfer(format!("Hash I/O error: {}", e)))?;
            if bytes_read == 0 {
                break;
            }
            hasher.update(&buffer[..bytes_read]);
            remaining -= bytes_read as u64;
        }
        
        Ok(format!("{:x}", hasher.finalize()))
    }

    pub async fn transfer_file_parallel(
        &self,
        source: &dyn TransferProvider,
        dest: &dyn TransferProvider,
        source_path: &str,
        dest_path: &str,
        total_bytes: u64,
        num_chunks: u32,
        transfer_id: &str,
        progress_tx: mpsc::UnboundedSender<TransferProgress>,
        controller: Option<&TransferController>,
    ) -> Result<(), crate::error::FilePilotError> {
        // If a partial file exists, fallback to standard resumable transfer_file
        let dest_partial_path = format!("{}.filepilot-partial", dest_path);
        if dest.stat(&dest_partial_path).await.is_ok() {
            info!("Partial transfer file exists. Falling back to sequential resumable engine.");
            return self.transfer_file(source, dest, source_path, dest_path, transfer_id, progress_tx, controller).await;
        }

        let is_upload = source.protocol() == crate::provider::Protocol::Local;
        let num_chunks = if num_chunks == 0 { 4 } else { num_chunks as u64 };

        // Pre-create and pre-allocate if destination is local
        if dest.protocol() == crate::provider::Protocol::Local {
            if let Ok(file) = tokio::fs::File::create(dest_path).await {
                let _ = file.set_len(total_bytes).await;
            }
        }

        let chunk_size = total_bytes / num_chunks;
        let mut futures = futures::stream::FuturesUnordered::new();
        let shared_transferred = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));

        for i in 0..num_chunks {
            let start = i * chunk_size;
            let end = if i == num_chunks - 1 { total_bytes } else { (i + 1) * chunk_size };
            let chunk_len = end - start;

            let shared_transferred = shared_transferred.clone();
            let progress_tx = progress_tx.clone();
            let transfer_id = transfer_id.to_string();
            let source_path = source_path.to_string();
            let dest_path = dest_path.to_string();

            futures.push(async move {
                let mut reader = source.read_file(&source_path, start).await
                    .map_err(|e| crate::error::FilePilotError::Transfer(format!("Parallel read failed at chunk {}: {}", i, e)))?;
                let mut writer = dest.write_file(&dest_path, start, Some(total_bytes)).await
                    .map_err(|e| crate::error::FilePilotError::Transfer(format!("Parallel write failed at chunk {}: {}", i, e)))?;

                let mut chunk_transferred = 0u64;
                let mut buffer = vec![0u8; 64 * 1024];

                while chunk_transferred < chunk_len {
                    if let Some(ctrl) = controller {
                        if ctrl.is_cancelled.load(Ordering::Relaxed) {
                            return Err(crate::error::FilePilotError::Transfer("Cancelled by user".to_string()));
                        }
                        while ctrl.is_paused.load(Ordering::Relaxed) {
                            tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
                        }
                    }

                    let max_to_read = std::cmp::min(buffer.len() as u64, chunk_len - chunk_transferred) as usize;
                    let bytes_read = tokio::io::AsyncReadExt::read(&mut reader, &mut buffer[..max_to_read]).await
                        .map_err(|e| crate::error::FilePilotError::Transfer(format!("Parallel read chunk {} error: {}", i, e)))?;

                    if bytes_read == 0 {
                        break;
                    }

                    tokio::io::AsyncWriteExt::write_all(&mut writer, &buffer[..bytes_read]).await
                        .map_err(|e| crate::error::FilePilotError::Transfer(format!("Parallel write chunk {} error: {}", i, e)))?;

                    chunk_transferred += bytes_read as u64;
                    let total_now = shared_transferred.fetch_add(bytes_read as u64, Ordering::Relaxed) + bytes_read as u64;

                    if let Some(ctrl) = controller {
                        let mut limit = ctrl.speed_limit_bps.load(Ordering::Relaxed);
                        if ctrl.bandwidth_scheduling_active.load(Ordering::Relaxed) {
                            let hour = chrono::Local::now().time().hour();
                            let start_hour = ctrl.bandwidth_scheduled_start_hour.load(Ordering::Relaxed);
                            let end_hour = ctrl.bandwidth_scheduled_end_hour.load(Ordering::Relaxed);
                            let active_limit = ctrl.bandwidth_scheduled_limit.load(Ordering::Relaxed);

                            let is_in_hours = if start_hour <= end_hour {
                                hour >= start_hour && hour < end_hour
                            } else {
                                hour >= start_hour || hour < end_hour
                            };

                            if is_in_hours {
                                limit = active_limit;
                            }
                        }

                        if limit > 0 {
                            // Split limit equally across chunks
                            let chunk_limit = limit / num_chunks;
                            if chunk_limit > 0 {
                                let target_duration = std::time::Duration::from_secs_f64(bytes_read as f64 / chunk_limit as f64);
                                tokio::time::sleep(target_duration).await;
                            }
                        }
                    }

                    let _ = progress_tx.send(TransferProgress {
                        id: transfer_id.clone(),
                        source_path: source_path.clone(),
                        dest_path: dest_path.clone(),
                        is_upload,
                        total_bytes: Some(total_bytes),
                        transferred_bytes: total_now,
                        speed_bps: 0,
                        eta_seconds: None,
                        status: TransferStatus::InProgress,
                        error: None,
                    });
                }

                tokio::io::AsyncWriteExt::flush(&mut writer).await
                    .map_err(|e| crate::error::FilePilotError::Transfer(format!("Parallel flush chunk {} error: {}", i, e)))?;
                tokio::io::AsyncWriteExt::shutdown(&mut writer).await
                    .map_err(|e| crate::error::FilePilotError::Transfer(format!("Parallel shutdown chunk {} error: {}", i, e)))?;

                Ok::<(), crate::error::FilePilotError>(())
            });
        }

        use futures::StreamExt;
        while let Some(res) = futures.next().await {
            res?;
        }

        // Integrity Checksum Verification
        if let Some(ctrl) = controller {
            if ctrl.integrity_check_active.load(Ordering::Relaxed) {
                let _ = progress_tx.send(TransferProgress {
                    id: transfer_id.to_string(),
                    source_path: source_path.to_string(),
                    dest_path: dest_path.to_string(),
                    is_upload,
                    total_bytes: Some(total_bytes),
                    transferred_bytes: total_bytes,
                    speed_bps: 0,
                    eta_seconds: None,
                    status: TransferStatus::InProgress,
                    error: Some("Verifying checksum integrity (SHA-256)...".to_string()),
                });

                let src_hash = self.compute_provider_sha256(source, source_path).await?;
                let dest_hash = self.compute_provider_sha256(dest, dest_path).await?;
                if src_hash != dest_hash {
                    return Err(crate::error::FilePilotError::Transfer(format!(
                        "Integrity check failed: checksum mismatch (source: {}, dest: {})",
                        src_hash, dest_hash
                    )));
                }
                info!("Integrity check passed! Hash matches: {}", src_hash);
            }
        }

        Ok(())
    }
}

fn sanitize_filename_for_windows(name: &str) -> String {
    // 1. Replace invalid characters with '_'
    let mut sanitized = name.chars().map(|c| {
        match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c
        }
    }).collect::<String>();

    // 2. Trim trailing spaces and periods
    while sanitized.ends_with(' ') || sanitized.ends_with('.') {
        sanitized.pop();
    }

    // 3. Fallback for empty strings
    if sanitized.is_empty() {
        sanitized = "unnamed_file".to_string();
    }

    // 4. Handle reserved device names
    let upper = sanitized.to_uppercase();
    let is_reserved = match upper.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        other => {
            if other.len() == 4 && (other.starts_with("COM") || other.starts_with("LPT")) {
                let last = other.chars().nth(3).unwrap();
                last.is_ascii_digit()
            } else if let Some(dot_idx) = other.find('.') {
                let base = &other[..dot_idx];
                match base {
                    "CON" | "PRN" | "AUX" | "NUL" => true,
                    b => {
                        if b.len() == 4 && (b.starts_with("COM") || b.starts_with("LPT")) {
                            let last = b.chars().nth(3).unwrap();
                            last.is_ascii_digit()
                        } else {
                            false
                        }
                    }
                }
            } else {
                false
            }
        }
    };

    if is_reserved {
        sanitized = format!("_{}", sanitized);
    }

    sanitized
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::local::LocalProvider;
    use tokio::sync::mpsc;

    #[tokio::test]
    async fn test_conflict_safety_and_resume() {
        let temp_dir = std::env::temp_dir().join(format!("filepilot_test_{}", uuid::Uuid::new_v4()));
        let db_path = temp_dir.join("test_sync.db");
        let pool = crate::db::init_db(&db_path).await.unwrap();

        let src_dir = temp_dir.join("src");
        let dst_dir = temp_dir.join("dst");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dst_dir).unwrap();

        let source = LocalProvider::new();
        let dest = LocalProvider::new();
        let engine = TransferEngine::default();

        let src_file = src_dir.join("file.txt");
        let dst_file = dst_dir.join("file.txt");
        let partial_file = dst_dir.join("file.txt.filepilot-partial");

        // 1. Test standard resumable transfer
        std::fs::write(&src_file, "Hello World! Detailed content for resume testing.").unwrap();
        std::fs::create_dir_all(&dst_dir).unwrap();
        std::fs::write(&partial_file, "Hello World!").unwrap();

        let (tx, mut rx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            while let Some(_) = rx.recv().await {}
        });

        // Run transfer_file
        engine.transfer_file(
            &source,
            &dest,
            src_file.to_str().unwrap(),
            dst_file.to_str().unwrap(),
            "test_transfer_1",
            tx.clone(),
            None
        ).await.unwrap();

        // Check that final file exists and partial is deleted/renamed
        assert!(dst_file.exists());
        assert!(!partial_file.exists());
        let final_content = std::fs::read_to_string(&dst_file).unwrap();
        assert_eq!(final_content, "Hello World! Detailed content for resume testing.");

        // 2. Test integrity check fail fallback
        std::fs::remove_file(&dst_file).unwrap();
        std::fs::write(&partial_file, "Corrupted content").unwrap();
        engine.transfer_file(
            &source,
            &dest,
            src_file.to_str().unwrap(),
            dst_file.to_str().unwrap(),
            "test_transfer_2",
            tx.clone(),
            None
        ).await.unwrap();
        assert!(dst_file.exists());
        assert_eq!(std::fs::read_to_string(&dst_file).unwrap(), "Hello World! Detailed content for resume testing.");

        // 3. Test Conflict Safety
        let controller = TransferController::default();
        controller.is_sync_operation.store(true, std::sync::atomic::Ordering::Relaxed);
        *controller.job_id.lock().unwrap() = Some("job_123".to_string());
        *controller.sqlite_pool.lock().unwrap() = Some(pool.clone());
        *controller.source_root.lock().unwrap() = Some(src_dir.to_str().unwrap().to_string());
        *controller.dest_root.lock().unwrap() = Some(dst_dir.to_str().unwrap().to_string());

        // First, record successful sync state
        let last_time = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            "INSERT INTO sync_file_states (job_id, file_path, last_sync_size, last_sync_mtime) VALUES ('job_123', 'file.txt', ?, ?)"
        )
        .bind(dst_file.metadata().unwrap().len() as i64)
        .bind(&last_time)
        .execute(&pool)
        .await
        .unwrap();

        // Modify both files so mtimes and sizes change, simulating a conflict
        std::fs::write(&src_file, "Conflict Source Content").unwrap();
        std::fs::write(&dst_file, "Conflict Destination Content").unwrap();

        // Run transfer_file
        engine.transfer_file(
            &source,
            &dest,
            src_file.to_str().unwrap(),
            dst_file.to_str().unwrap(),
            "test_transfer_3",
            tx.clone(),
            Some(&controller)
        ).await.unwrap();

        // Verify that the destination file was NOT overwritten (remains destination content)
        let content = std::fs::read_to_string(&dst_file).unwrap();
        assert_eq!(content, "Conflict Destination Content");

        // Verify that the conflict is recorded in the sync_conflicts database table
        let conflict_recorded: (String,) = sqlx::query_as("SELECT file_path FROM sync_conflicts WHERE job_id = 'job_123'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(conflict_recorded.0, "file.txt");

        // Cleanup
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
