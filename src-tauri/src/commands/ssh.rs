use serde::Deserialize;
use std::net::TcpStream;
use ssh2::Session;
use crate::AppState;
use tauri::State;
use std::sync::Arc;
use tokio::sync::Mutex;

#[derive(Debug, Deserialize, Clone)]
pub struct SshCredentials {
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub options: Option<std::collections::HashMap<String, String>>,
}

#[derive(Debug, serde::Serialize)]
pub struct SshTerminalResult {
    pub output: String,
    pub new_dir: String,
}

pub(crate) async fn has_master_password(pool: &sqlx::SqlitePool) -> bool {
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = 'master_password_verify'")
        .fetch_optional(pool)
        .await;
    matches!(row, Ok(Some(_)))
}

pub(crate) async fn get_or_create_ssh_session(
    state: &State<'_, AppState>,
    credentials: &SshCredentials,
) -> Result<Arc<Mutex<crate::state::SshSessionState>>, String> {
    let username = credentials.username.as_deref().unwrap_or("root");
    let key = format!("{}@{}", username, credentials.host);

    // Check if session is already cached
    let existing_sess = {
        let sessions = state.ssh_sessions.read().await;
        sessions.get(&key).cloned()
    };

    if let Some(s) = existing_sess {
        let lock = s.lock().await;
        let is_alive = lock.session.authenticated() && lock.session.keepalive_send().is_ok();
        if is_alive {
            drop(lock);
            return Ok(s);
        } else {
            // Remove the dead session from cache
            drop(lock);
            let mut sessions = state.ssh_sessions.write().await;
            sessions.remove(&key);
        }
    }

    // Create new session
    let port = credentials.port.unwrap_or(22);
    let host_addr = format!("{}:{}", credentials.host, port);
    
    use std::net::ToSocketAddrs;
    let socket_addr = host_addr.to_socket_addrs()
        .map_err(|e| format!("Failed to resolve host address {}: {}", host_addr, e))?
        .next()
        .ok_or_else(|| format!("Could not resolve host {}", host_addr))?;
        
    let tcp = TcpStream::connect_timeout(&socket_addr, std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to connect to host {}: {}", host_addr, e))?;
        
    let mut sess = Session::new().unwrap();
    sess.set_tcp_stream(tcp.try_clone().unwrap());
    sess.handshake().map_err(|e| format!("SSH Handshake failed: {}", e))?;
    sess.set_keepalive(false, 10);

        let mut authenticated = false;
        
        if let Some(ref options) = credentials.options {
            if let Some(key_content) = options.get("private_key") {
                let temp_dir = std::env::temp_dir();
                let temp_key_path = temp_dir.join(format!("filepilot_temp_ssh_key_{}.pem", uuid::Uuid::new_v4()));
                if let Ok(_) = std::fs::write(&temp_key_path, key_content) {
                    let passphrase = options.get("private_key_passphrase").map(|s| s.as_str());
                    let res = sess.userauth_pubkey_file(username, None, &temp_key_path, passphrase);
                    let _ = std::fs::remove_file(&temp_key_path);
                    res.map_err(|e| format!("SSH private key authentication failed: {}", e))?;
                    authenticated = true;
                } else {
                    return Err("Failed to write temporary private key for authentication".to_string());
                }
            } else if let Some(key_path) = options.get("private_key_path") {
                let passphrase = options.get("private_key_passphrase").map(|s| s.as_str());
                let path = std::path::Path::new(key_path);
                sess.userauth_pubkey_file(username, None, path, passphrase)
                    .map_err(|e| format!("SSH private key file authentication failed: {}", e))?;
                authenticated = true;
            }
        }

        if !authenticated {
            let resolved_password = if let Some(ref pw_or_id) = credentials.password {
                if let Ok(pool) = state.get_db().await {
                    if filepilot_core::credentials::credential_exists(pw_or_id) {
                        if let Ok(raw) = filepilot_core::credentials::get_credential(pw_or_id) {
                            let is_locked = has_master_password(&pool).await;
                            if is_locked {
                                let mp = state.master_password.read().await;
                                if let Some(ref key) = *mp {
                                    filepilot_core::credentials::crypto::decrypt(&raw, key).ok()
                                } else {
                                    None
                                }
                            } else {
                                Some(raw)
                            }
                        } else {
                            None
                        }
                    } else {
                        Some(pw_or_id.clone())
                    }
                } else {
                    Some(pw_or_id.clone())
                }
            } else {
                None
            };

            if let Some(ref pass) = resolved_password {
                sess.userauth_password(username, pass)
                    .map_err(|e| format!("SSH password authentication failed: {}", e))?;
            } else {
                let _ = sess.userauth_agent(username);
            }
        }

        let new_sess = Arc::new(Mutex::new(crate::state::SshSessionState {
            session: sess,
            tcp,
            history: Vec::new(),
        }));

        let mut sessions = state.ssh_sessions.write().await;
        sessions.insert(key.clone(), new_sess.clone());
        Ok(new_sess)
}

#[tauri::command]
pub async fn execute_ssh_command(
    state: State<'_, AppState>,
    credentials: SshCredentials,
    command: String,
) -> Result<String, String> {
    let username = credentials.username.as_deref().unwrap_or("root");
    let key = format!("{}@{}", username, credentials.host);

    let sess_arc = get_or_create_ssh_session(&state, &credentials).await?;
    let mut lock = sess_arc.lock().await;
    lock.session.set_blocking(true);

    // Run command on the session
    let run_cmd = |session: &Session| -> Result<String, String> {
        let mut channel = session.channel_session().map_err(|e| format!("Failed to open SSH channel: {}", e))?;
        channel.exec(&command).map_err(|e| format!("Failed to execute command: {}", e))?;

        use std::io::Read;
        let mut output = String::new();
        let _ = channel.read_to_string(&mut output);
        
        let mut err_output = String::new();
        let _ = channel.stderr().read_to_string(&mut err_output);

        let _ = channel.wait_close();
        let exit_status = channel.exit_status().unwrap_or(0);

        if exit_status != 0 {
            // For grep, exit status 1 means no matches, which is not a failure.
            if command.contains("grep") && exit_status == 1 {
                return Ok(String::new());
            }
            let err_msg = if !err_output.is_empty() {
                err_output.clone()
            } else if !output.is_empty() {
                output.clone()
            } else {
                format!("Command exited with status {}", exit_status)
            };
            return Err(format!("Command failed: {}", err_msg.trim()));
        }

        let combined = if err_output.is_empty() {
            output
        } else {
            format!("{}{}\n", output, err_output)
        };

        Ok(combined)
    };

    match run_cmd(&lock.session) {
        Ok(output) => {
            // Append prompt, command, and output to log history
            let prompt_line = format!("ssh:{}@{}:{}$ {}", username, credentials.host, credentials.port.unwrap_or(22), command);
            lock.history.push(prompt_line);
            lock.history.push(output.clone());
            Ok(output)
        }
        Err(err) => {
            // If the command failed because the connection died, remove from cache
            if err.contains("session") || err.contains("channel") || err.contains("Socket") || err.contains("Handshake") {
                let mut sessions = state.ssh_sessions.write().await;
                sessions.remove(&key);
            }
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn execute_ssh_terminal_command(
    state: State<'_, AppState>,
    credentials: SshCredentials,
    command: String,
    current_dir: String,
) -> Result<SshTerminalResult, String> {
    let username = credentials.username.as_deref().unwrap_or("root");
    let key = format!("{}@{}", username, credentials.host);

    let sess_arc = get_or_create_ssh_session(&state, &credentials).await?;
    let mut lock = sess_arc.lock().await;
    lock.session.set_blocking(true);

    // Run command on the session
    let run_cmd = |session: &Session| -> Result<SshTerminalResult, String> {
        let mut channel = session.channel_session().map_err(|e| format!("Failed to open SSH channel: {}", e))?;
        
        // Append remote working directory tracking payload to clean command
        let full_command = if current_dir.trim().is_empty() || current_dir == "~" {
            format!("{} ; echo \"===FP_DIR===\" ; pwd", command)
        } else {
            format!("cd \"{}\" && {} ; echo \"===FP_DIR===\" ; pwd", current_dir, command)
        };

        channel.exec(&full_command).map_err(|e| format!("Failed to execute command: {}", e))?;

        use std::io::Read;
        let mut output = String::new();
        let _ = channel.read_to_string(&mut output);
        
        let mut err_output = String::new();
        let _ = channel.stderr().read_to_string(&mut err_output);

        let _ = channel.wait_close();

        // Split tracking directory from standard stdout
        let parts: Vec<&str> = output.split("===FP_DIR===").collect();
        let user_stdout = parts[0].to_string();
        let new_dir = parts.get(1)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| current_dir.clone());

        let combined_output = if err_output.is_empty() {
            user_stdout
        } else {
            format!("{}{}", user_stdout, err_output)
        };

        Ok(SshTerminalResult {
            output: combined_output,
            new_dir,
        })
    };

    match run_cmd(&lock.session) {
        Ok(res) => {
            // Append prompt, clean command, and combined output to log history
            let prompt_line = format!("ssh:{}@{}:{}$ {}", username, credentials.host, credentials.port.unwrap_or(22), command);
            lock.history.push(prompt_line);
            lock.history.push(res.output.clone());
            Ok(res)
        }
        Err(err) => {
            // If connection died, remove from cache
            if err.contains("session") || err.contains("channel") || err.contains("Socket") || err.contains("Handshake") {
                let mut sessions = state.ssh_sessions.write().await;
                sessions.remove(&key);
            }
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn get_ssh_history(
    state: State<'_, AppState>,
    host: String,
    username: Option<String>,
) -> Result<Vec<String>, String> {
    let key = format!("{}@{}", username.as_deref().unwrap_or("root"), host);
    let sessions = state.ssh_sessions.read().await;
    if let Some(sess_arc) = sessions.get(&key) {
        let lock = sess_arc.lock().await;
        Ok(lock.history.clone())
    } else {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn clear_ssh_history(
    state: State<'_, AppState>,
    host: String,
    username: Option<String>,
) -> Result<(), String> {
    let key = format!("{}@{}", username.as_deref().unwrap_or("root"), host);
    let sessions = state.ssh_sessions.read().await;
    if let Some(sess_arc) = sessions.get(&key) {
        let mut lock = sess_arc.lock().await;
        lock.history.clear();
    }
    Ok(())
}
