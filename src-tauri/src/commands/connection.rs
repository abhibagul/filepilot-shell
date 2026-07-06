use crate::state::{ActiveConnection, AppState};
use filepilot_core::provider::{ConnectionConfig, Protocol, registry::ProviderRegistry};
use filepilot_core::credentials::crypto;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::State;
use tokio::sync::RwLock;

fn log_to_file(msg: &str) {
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open("C:\\Users\\abbyb\\.gemini\\antigravity-ide\\brain\\19adb536-ab0e-4a96-a70a-f46e63c7fc5a\\scratch\\tauri_connect.log")
    {
        use std::io::Write;
        let _ = writeln!(file, "[{}] {}", chrono::Utc::now().to_rfc3339(), msg);
    }
}

async fn has_master_password(pool: &sqlx::SqlitePool) -> bool {
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(pool)
        .await;
    matches!(row, Ok(Some(_)))
}



#[derive(Debug, Deserialize)]
pub struct ConnectRequest {
    pub protocol: Protocol,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub password: Option<String>,
    #[serde(default)]
    pub options: std::collections::HashMap<String, String>,
    pub profile_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ConnectionInfo {
    pub connection_id: String,
    pub protocol: String,
    pub host: String,
    pub connected: bool,
}

/// Connect to a remote server.
#[tauri::command]
pub async fn connect_to_server(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    request: ConnectRequest,
) -> Result<ConnectionInfo, String> {
    use crate::logger::{emit_log, LogLevel};

    let protocol_str = request.protocol.to_string();
    emit_log(
        &app_handle,
        LogLevel::Status,
        &format!("Connecting to {} via {}...", request.host, protocol_str),
    );
    emit_log(
        &app_handle,
        LogLevel::Command,
        &format!(
            "connect protocol={} host={} user={}",
            protocol_str.to_lowercase(),
            request.host,
            request.username.as_deref().unwrap_or("anonymous")
        ),
    );

    let pool = state.get_db().await?;

    log_to_file(&format!("Connect request received: profile_id={:?}, host={}", request.profile_id, request.host));

    // Check if the profile is suspended by vault admin
    if let Some(ref pid) = request.profile_id {
        log_to_file(&format!("Profile ID Some: {}", pid));
        let tags_opt: Option<(String,)> = sqlx::query_as("SELECT tags FROM connection_profiles WHERE id = ?")
            .bind(pid)
            .fetch_optional(&pool)
            .await
            .unwrap_or(None);
            
        log_to_file(&format!("Profile tags from database: {:?}", tags_opt));
        if let Some((tags_json,)) = tags_opt {
            if let Ok(tags_list) = serde_json::from_str::<Vec<String>>(&tags_json) {
                // Find vault tag and do active validation if online
                for tag in &tags_list {
                    if tag.starts_with("vault:") {
                        let vault_id = &tag[6..];
                        
                        let vaults_str_opt: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'corporate_vaults'")
                            .fetch_optional(&pool)
                            .await
                            .unwrap_or(None);
                            
                        if let Some((vaults_json,)) = vaults_str_opt {
                            if let Ok(mut vaults_list) = serde_json::from_str::<Vec<serde_json::Value>>(&vaults_json) {
                                let mut vault_found = None;
                                for v in &vaults_list {
                                    if v.get("id").and_then(|id| id.as_str()) == Some(vault_id) {
                                        vault_found = Some(v.clone());
                                        break;
                                    }
                                }
                                
                                if let Some(vault) = vault_found {
                                    let url = vault.get("url").and_then(|u| u.as_str()).unwrap_or("").to_string();
                                    let token = vault.get("token").and_then(|t| t.as_str()).unwrap_or("").to_string();
                                    
                                    log_to_file(&format!("Vault found in settings: id={}, url={}, token={}", vault_id, url, token));
                                    if !url.is_empty() {
                                        let client = reqwest::Client::builder()
                                            .timeout(std::time::Duration::from_secs(2))
                                            .build();
                                            
                                        if let Ok(client) = client {
                                            let mut req = client.get(&url);
                                            if !token.is_empty() {
                                                req = req.header("X-Vault-Token", &token);
                                            }
                                            
                                            log_to_file("Sending real-time vault token status request...");
                                            if let Ok(res) = req.send().await {
                                                let status = res.status();
                                                log_to_file(&format!("Real-time vault response status: {}", status));
                                                if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
                                                    log_to_file(&format!("Vault is suspended or blocked. Status: {}", status));
                                                    let mut changed = false;
                                                    for v in &mut vaults_list {
                                                        if v.get("id").and_then(|id| id.as_str()) == Some(vault_id) {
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
                                                    
                                                    if status == reqwest::StatusCode::UNAUTHORIZED {
                                                        let delete_tag = format!("%vault:{}%", vault_id);
                                                        let _ = sqlx::query("DELETE FROM connection_profiles WHERE tags LIKE ?")
                                                            .bind(&delete_tag)
                                                            .execute(&pool)
                                                            .await;
                                                        return Err("Security Block: Access revoked. This corporate vault is blocked or unauthorized.".to_string());
                                                    }
                                                    
                                                    return Err("Security Block: Profile is suspended by Administrator".to_string());
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if let Err(sus_err) = crate::scheduler::is_profile_suspended_or_frozen(&pool, &tags_list, false).await {
                    emit_log(&app_handle, LogLevel::Error, &sus_err);
                    return Err(format!("Security Block: {}", sus_err));
                }
            }
        }
    }

    // Check IP allowlist before connecting
    let ip_allowlist_opt: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'ip_allowlist'")
        .fetch_optional(&pool)
        .await
        .unwrap_or(None);
        
    if let Some((list_str,)) = ip_allowlist_opt {
        if !list_str.trim().is_empty() {
            let local_ip = get_local_ip();
            match local_ip {
                Some(ip) => {
                    let ip_str = ip.to_string();
                    let is_allowed = is_ip_allowed(&ip_str, &list_str);
                    if !is_allowed {
                        let err_msg = format!("Security Block: Client IP '{}' is not on the IP Allowlist.", ip_str);
                        emit_log(&app_handle, LogLevel::Error, &err_msg);
                        return Err(err_msg);
                    }
                }
                None => {
                    let err_msg = "Security Block: Could not determine local client IP for allowlist validation.".to_string();
                    emit_log(&app_handle, LogLevel::Error, &err_msg);
                    return Err(err_msg);
                }
            }
        }
    }

    let resolved_password = if let Some(ref pw_or_id) = request.password {
        if filepilot_core::credentials::credential_exists(pw_or_id) {
            let raw = filepilot_core::credentials::get_credential(pw_or_id)
                .map_err(|e| format!("Failed to read credential from keyring: {}", e))?;
            let is_locked = has_master_password(&pool).await;
            if is_locked {
                let mp = state.master_password.read().await;
                if let Some(ref key) = *mp {
                    let decrypted = crypto::decrypt(&raw, key)
                        .map_err(|e| format!("Failed to decrypt credential: {}", e))?;
                    Some(decrypted)
                } else {
                    return Err("Master password locked. Unlock credentials first.".to_string());
                }
            } else {
                Some(raw)
            }
        } else {
            Some(pw_or_id.clone())
        }
    } else {
        None
    };

    let config = ConnectionConfig {
        protocol: request.protocol,
        host: request.host.clone(),
        port: request.port,
        username: request.username.clone(),
        credential_id: resolved_password,
        options: request.options.clone(),
    };

    let mut provider = ProviderRegistry::create(request.protocol).map_err(|e| {
        let err_msg = format!("Failed to create provider: {}", e);
        emit_log(&app_handle, LogLevel::Error, &err_msg);
        err_msg
    })?;

    if let Err(e) = provider.connect(&config).await {
        let err_msg = format!("Connection failed: {}", e);
        emit_log(&app_handle, LogLevel::Error, &err_msg);
        return Err(err_msg);
    }

    emit_log(
        &app_handle,
        LogLevel::Response,
        "Connection established successfully.",
    );

    let connection_id = uuid::Uuid::new_v4().to_string();
    let info = ConnectionInfo {
        connection_id: connection_id.clone(),
        protocol: request.protocol.to_string(),
        host: request.host.clone(),
        connected: true,
    };

    let active_conn = ActiveConnection {
        provider: Arc::new(RwLock::new(provider)),
        protocol: request.protocol.to_string(),
        host: request.host,
        profile_id: request.profile_id,
    };

    let mut connections = state.connections.write().await;
    connections.insert(connection_id, active_conn);

    Ok(info)
}

/// Test a remote server connection without persisting it.
#[tauri::command]
pub async fn test_connection(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    request: ConnectRequest,
) -> Result<(), String> {
    use crate::logger::{emit_log, LogLevel};

    let protocol_str = request.protocol.to_string();
    emit_log(
        &app_handle,
        LogLevel::Status,
        &format!("Testing connection to {} via {}...", request.host, protocol_str),
    );

    let pool = state.get_db().await?;

    // Check IP allowlist before connecting
    let ip_allowlist_opt: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = 'ip_allowlist'")
        .fetch_optional(&pool)
        .await
        .unwrap_or(None);
        
    if let Some((list_str,)) = ip_allowlist_opt {
        if !list_str.trim().is_empty() {
            let local_ip = get_local_ip();
            match local_ip {
                Some(ip) => {
                    let ip_str = ip.to_string();
                    let is_allowed = is_ip_allowed(&ip_str, &list_str);
                    if !is_allowed {
                        let err_msg = format!("Security Block: Client IP '{}' is not on the IP Allowlist.", ip_str);
                        emit_log(&app_handle, LogLevel::Error, &err_msg);
                        return Err(err_msg);
                    }
                }
                None => {
                    let err_msg = "Security Block: Could not determine local client IP for allowlist validation.".to_string();
                    emit_log(&app_handle, LogLevel::Error, &err_msg);
                    return Err(err_msg);
                }
            }
        }
    }

    let resolved_password = if let Some(ref pw_or_id) = request.password {
        if filepilot_core::credentials::credential_exists(pw_or_id) {
            let raw = filepilot_core::credentials::get_credential(pw_or_id)
                .map_err(|e| format!("Failed to read credential from keyring: {}", e))?;
            let is_locked = has_master_password(&pool).await;
            if is_locked {
                let mp = state.master_password.read().await;
                if let Some(ref key) = *mp {
                    let decrypted = crypto::decrypt(&raw, key)
                        .map_err(|e| format!("Failed to decrypt credential: {}", e))?;
                    Some(decrypted)
                } else {
                    return Err("Master password locked. Unlock credentials first.".to_string());
                }
            } else {
                Some(raw)
            }
        } else {
            Some(pw_or_id.clone())
        }
    } else {
        None
    };

    let config = ConnectionConfig {
        protocol: request.protocol,
        host: request.host.clone(),
        port: request.port,
        username: request.username.clone(),
        credential_id: resolved_password,
        options: request.options.clone(),
    };

    let mut provider = ProviderRegistry::create(request.protocol).map_err(|e| {
        let err_msg = format!("Failed to create provider: {}", e);
        emit_log(&app_handle, LogLevel::Error, &err_msg);
        err_msg
    })?;

    if let Err(e) = provider.connect(&config).await {
        let err_msg = format!("Connection test failed: {}", e);
        emit_log(&app_handle, LogLevel::Error, &err_msg);
        return Err(err_msg);
    }

    emit_log(
        &app_handle,
        LogLevel::Response,
        "Connection test successful.",
    );

    Ok(())
}

/// Disconnect from a remote server.
#[tauri::command]
pub async fn disconnect_from_server(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<(), String> {
    use crate::logger::{emit_log, LogLevel};

    let mut connections = state.connections.write().await;
    if let Some(active_conn) = connections.remove(&connection_id) {
        emit_log(
            &app_handle,
            LogLevel::Status,
            &format!("Disconnecting from {}...", active_conn.host),
        );
        let mut provider = active_conn.provider.write().await;
        if let Err(e) = provider.disconnect().await {
            let err_msg = format!("Disconnect error: {}", e);
            emit_log(&app_handle, LogLevel::Error, &err_msg);
            return Err(err_msg);
        }
        emit_log(&app_handle, LogLevel::Response, "Disconnected successfully.");
    }
    Ok(())
}

/// Get status of all active connections.
#[tauri::command]
pub async fn get_connection_status(
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionInfo>, String> {
    let connections = state.connections.read().await;
    let mut infos = Vec::new();

    for (id, active_conn) in connections.iter() {
        let provider = active_conn.provider.read().await;
        infos.push(ConnectionInfo {
            connection_id: id.clone(),
            protocol: active_conn.protocol.clone(),
            host: active_conn.host.clone(),
            connected: provider.is_connected().await,
        });
    }

    Ok(infos)
}

fn get_local_ip() -> Option<std::net::IpAddr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    socket.local_addr().ok().map(|addr| addr.ip())
}

fn is_ip_allowed(ip: &str, allowlist: &str) -> bool {
    let list: Vec<&str> = allowlist.split(',').map(|s| s.trim()).collect();
    for pattern in list {
        if pattern == "*" || pattern == "0.0.0.0" {
            return true;
        }
        if pattern == ip {
            return true;
        }
        // Wildcard prefix check, e.g. "192.168.1.*" matches "192.168.1.15"
        if pattern.ends_with('*') {
            let prefix = &pattern[..pattern.len() - 1];
            if ip.starts_with(prefix) {
                return true;
            }
        }
    }
    false
}

#[tauri::command]
pub fn log_frontend_msg(msg: String) {
    log_to_file(&format!("[Frontend] {}", msg));
}
