use crate::state::{AppState, SshPtySession, CollabHost};
use tauri::{AppHandle, State, Emitter};
use std::sync::Arc;
use tokio::sync::Mutex;
use tokio::io::{AsyncWriteExt, AsyncBufReadExt, BufReader};
use tracing::{info, error};

#[tauri::command]
pub async fn start_collab_host(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    host_tab_id: String,
    password: Option<String>,
) -> Result<String, String> {
    info!("Starting Collaboration Host for tab {} with password {:?}", host_tab_id, password);

    let listener = tokio::net::TcpListener::bind("0.0.0.0:0")
        .await
        .map_err(|e| format!("Failed to bind TCP listener: {}", e))?;
    let port = listener.local_addr()
        .map_err(|e| format!("Failed to get bound address: {}", e))?
        .port();

    let ip = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|socket| {
            socket.connect("8.8.8.8:80")?;
            socket.local_addr()
        })
        .map(|addr| addr.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string());

    let sharing_address = format!("{}:{}", ip, port);

    let input_tx = {
        let pty_sessions = state.ssh_pty_sessions.read().await;
        if let Some(session_arc) = pty_sessions.get(&host_tab_id) {
            let lock = session_arc.lock().await;
            lock.input_tx.clone()
        } else {
            let local_sessions = state.local_pty_sessions.read().await;
            let session_arc = local_sessions.get(&host_tab_id)
                .ok_or_else(|| format!("Active PTY session not found for tab {}", host_tab_id))?
                .clone();
            let lock = session_arc.lock().await;
            lock.input_tx.clone()
        }
    };

    let (guests_mutex, stdout_cache) = {
        let pty_sessions = state.ssh_pty_sessions.read().await;
        if let Some(session_arc) = pty_sessions.get(&host_tab_id) {
            let lock = session_arc.lock().await;
            (
                lock.guests.clone().ok_or_else(|| "Host session has no guests list allocated".to_string())?,
                lock.stdout_cache.clone(),
            )
        } else {
            let local_sessions = state.local_pty_sessions.read().await;
            let session_arc = local_sessions.get(&host_tab_id)
                .ok_or_else(|| format!("Active PTY session not found for tab {}", host_tab_id))?
                .clone();
            let lock = session_arc.lock().await;
            (
                Arc::new(Mutex::new(Vec::new())),
                lock.stdout_cache.clone(),
            )
        }
    };

    // Register globally in AppState collab_hosts
    let collab_host = Arc::new(CollabHost {
        host_tab_id: host_tab_id.clone(),
        port,
        password: password.clone(),
        guests: guests_mutex.clone(),
        stdout_cache: stdout_cache.clone(),
    });
    {
        let mut hosts = state.collab_hosts.write().await;
        hosts.insert(host_tab_id.clone(), collab_host);
    }

    let guests_clone = guests_mutex.clone();
    let host_tab_id_clone = host_tab_id.clone();
    let password_clone = password.clone();
    let state_clone = state.inner().clone();
    let stdout_cache_host_clone = stdout_cache.clone();
    
    tokio::task::spawn(async move {
        loop {
            let (stream, guest_peer_addr) = match listener.accept().await {
                Ok(s) => s,
                Err(e) => {
                    error!("Error accepting collaboration connection: {}", e);
                    continue;
                }
            };

            let (reader, mut writer) = stream.into_split();
            let mut buf_reader = BufReader::new(reader);

            let mut auth_line = String::new();
            if buf_reader.read_line(&mut auth_line).await.is_err() {
                continue;
            }

            let auth_msg: serde_json::Value = match serde_json::from_str(&auth_line) {
                Ok(v) => v,
                Err(_) => continue,
            };

            let mut authorized = false;
            if let Some(host_auth) = password_clone.as_ref() {
                if let Some(guest_pwd) = auth_msg.get("password").and_then(|p| p.as_str()) {
                    if guest_pwd == host_auth {
                        authorized = true;
                    }
                }
            } else {
                authorized = true;
            }

            if !authorized {
                let err_res = serde_json::json!({
                    "type": "auth_err",
                    "message": "Invalid passcode for collaboration session"
                });
                let mut err_bytes = serde_json::to_vec(&err_res).unwrap_or_default();
                err_bytes.push(b'\n');
                let _ = writer.write_all(&err_bytes).await;
                let _ = writer.flush().await;
                continue;
            }

            // Authentication succeeded! Send auth_ok and host_tab_id
            let ok_res = serde_json::json!({
                "type": "auth_ok",
                "host_tab_id": host_tab_id_clone
            });
            let mut ok_bytes = serde_json::to_vec(&ok_res).unwrap_or_default();
            ok_bytes.push(b'\n');
            if writer.write_all(&ok_bytes).await.is_err() || writer.flush().await.is_err() {
                continue;
            }

            // Send stdout history cache immediately to the new Guest!
            {
                let cache = stdout_cache_host_clone.lock().await;
                if !cache.is_empty() {
                    let history_msg = serde_json::json!({
                        "type": "stdout",
                        "pane_id": host_tab_id_clone,
                        "data": *cache
                    });
                    let mut history_bytes = serde_json::to_vec(&history_msg).unwrap_or_default();
                    history_bytes.push(b'\n');
                    let _ = writer.write_all(&history_bytes).await;
                    let _ = writer.flush().await;
                }
            }

            {
                let mut guests = guests_clone.lock().await;
                guests.push(writer);
                info!("New guest connected & authorized. Active peer count: {}", guests.len());
            }

            let input_tx_inner = input_tx.clone();
            let guests_inner = guests_clone.clone();
            let app_handle_inner = app_handle.clone();
            let host_tab_id_inner = host_tab_id_clone.clone();
            let state_inner = state_clone.clone();

            tokio::task::spawn(async move {
                let mut lines = buf_reader.lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let msg: serde_json::Value = match serde_json::from_str(&line) {
                        Ok(v) => v,
                        Err(_) => continue,
                    };

                    if let Some(msg_type) = msg.get("type").and_then(|t| t.as_str()) {
                        if msg_type == "stdin" {
                            let target_pane_id = msg.get("pane_id")
                                .and_then(|p| p.as_str())
                                .unwrap_or(&host_tab_id_inner);

                            if let Some(data_arr) = msg.get("data").and_then(|d| d.as_array()) {
                                let bytes: Vec<u8> = data_arr.iter()
                                    .filter_map(|v| v.as_u64().map(|b| b as u8))
                                    .collect();
                                
                                // Route input directly to target split PTY session!
                                let sessions = state_inner.ssh_pty_sessions.read().await;
                                if let Some(session_arc) = sessions.get(target_pane_id) {
                                    let lock = session_arc.lock().await;
                                    let _ = lock.input_tx.send(bytes).await;
                                } else {
                                    // Check local sessions
                                    let local_sessions = state_inner.local_pty_sessions.read().await;
                                    if let Some(session_arc) = local_sessions.get(target_pane_id) {
                                        let lock = session_arc.lock().await;
                                        let _ = lock.input_tx.send(bytes).await;
                                    } else {
                                        // Fallback to parent input_tx
                                        let _ = input_tx_inner.send(bytes).await;
                                    }
                                }
                            }
                        } else {
                            // Unified message broker: Emit event to Host frontend
                            let _ = app_handle_inner.emit(&format!("collab-msg:{}", host_tab_id_inner), msg.clone());

                            // Broadcast message to all OTHER connected guests
                            let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                            msg_bytes.push(b'\n');

                            let mut guests = guests_inner.lock().await;
                            for guest in guests.iter_mut() {
                                let is_self = guest.peer_addr().ok()
                                    .map(|addr| addr == guest_peer_addr)
                                    .unwrap_or(false);
                                if !is_self {
                                    let _ = guest.write_all(&msg_bytes).await;
                                    let _ = guest.flush().await;
                                }
                            }
                        }
                    }
                }

                info!("Guest connection closed");
            });
        }
    });

    Ok(sharing_address)
}

#[tauri::command]
pub async fn join_collab_session(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    address: String,
    tab_id: String,
    password: Option<String>,
) -> Result<String, String> {
    info!("Joining Collaboration Session: {} for tab {} with password {:?}", address, tab_id, password);

    let stream = tokio::net::TcpStream::connect(&address)
        .await
        .map_err(|e| format!("Failed to connect to collaboration host at {}: {}", address, e))?;

    let (reader, mut writer) = stream.into_split();

    // Perform handshake auth request
    let auth_req = serde_json::json!({
        "type": "auth",
        "password": password
    });
    let mut auth_bytes = serde_json::to_vec(&auth_req).unwrap_or_default();
    auth_bytes.push(b'\n');
    writer.write_all(&auth_bytes).await
        .map_err(|e| format!("Handshake write failed: {}", e))?;
    writer.flush().await
        .map_err(|e| format!("Handshake flush failed: {}", e))?;

    // Read handshake response using BufReader on reader stream
    let mut buf_reader = BufReader::new(reader);
    let mut handshake_res = String::new();
    buf_reader.read_line(&mut handshake_res).await
        .map_err(|e| format!("Handshake response read failed: {}", e))?;

    let res_msg: serde_json::Value = serde_json::from_str(&handshake_res)
        .map_err(|e| format!("Handshake parse failed: {}", e))?;

    if let Some(msg_type) = res_msg.get("type").and_then(|t| t.as_str()) {
        if msg_type == "auth_err" {
            let err_msg = res_msg.get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("Access denied");
            return Err(err_msg.to_string());
        }
    } else {
        return Err("Invalid connection handshake response".to_string());
    }

    let host_tab_id = res_msg.get("host_tab_id")
        .and_then(|h| h.as_str())
        .ok_or_else(|| "Missing host_tab_id in handshake response".to_string())?
        .to_string();

    let (input_tx, mut input_rx) = tokio::sync::mpsc::channel::<Vec<u8>>(1024);
    let (cancel_tx, mut cancel_rx) = tokio::sync::mpsc::channel::<()>(1);

    let guest_socket = Arc::new(Mutex::new(writer));

    let pty_session = SshPtySession {
        session: None,
        tcp: None,
        channel: None,
        serial: None,
        input_tx,
        cancel_tx: Some(cancel_tx),
        is_collab_guest: true,
        guests: None,
        guest_socket: Some(guest_socket.clone()),
        parent_tab_id: None,
        stdout_cache: std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new())),
    };

    let session_arc = Arc::new(Mutex::new(pty_session));

    // Spawn background reader task to receive terminal stdout and general collab messages from host
    let app_handle_clone = app_handle.clone();
    let tab_id_clone = host_tab_id.clone();

    tokio::task::spawn(async move {
        let mut lines = buf_reader.lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let msg: serde_json::Value = match serde_json::from_str(&line) {
                Ok(v) => v,
                Err(_) => continue,
            };

            if let Some(msg_type) = msg.get("type").and_then(|t| t.as_str()) {
                if msg_type == "stdout" {
                    if let Some(data_arr) = msg.get("data").and_then(|d| d.as_array()) {
                        let bytes: Vec<u8> = data_arr.iter()
                            .filter_map(|v| v.as_u64().map(|b| b as u8))
                            .collect();
                        let target_pane_id = msg.get("pane_id")
                            .and_then(|p| p.as_str())
                            .unwrap_or(&tab_id_clone);
                        let _ = app_handle_clone.emit(&format!("ssh-stdout:{}", target_pane_id), bytes);
                    }
                } else {
                    // Unified message broker: Emit event to Guest frontend
                    let _ = app_handle_clone.emit(&format!("collab-msg:{}", tab_id_clone), msg);
                }
            }
        }

        info!("Connection to collaboration host terminated");
        let _ = app_handle_clone.emit(&format!("ssh-closed:{}", tab_id_clone), ());
    });

    // Spawn background writer task to redirect input channel writes to Host TCP socket
    let socket_writer_clone = guest_socket.clone();
    let tab_id_clone_writer = host_tab_id.clone();
    tokio::task::spawn(async move {
        loop {
            tokio::select! {
                data_opt = input_rx.recv() => {
                    if let Some(data) = data_opt {
                        let msg = serde_json::json!({
                            "type": "stdin",
                            "pane_id": tab_id_clone_writer,
                            "data": data
                        });
                        let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                        msg_bytes.push(b'\n');

                        let mut sock = socket_writer_clone.lock().await;
                        if sock.write_all(&msg_bytes).await.is_err() || sock.flush().await.is_err() {
                            break; // Disconnected
                        }
                    } else {
                        break;
                    }
                }
                _ = cancel_rx.recv() => {
                    break;
                }
            }
        }
    });

    let mut pty_sessions = state.ssh_pty_sessions.write().await;
    pty_sessions.insert(host_tab_id.clone(), session_arc);

    Ok(host_tab_id)
}

#[tauri::command]
pub async fn send_collab_msg(
    state: State<'_, AppState>,
    tab_id: String,
    msg: serde_json::Value,
) -> Result<(), String> {
    let pty_sessions = state.ssh_pty_sessions.read().await;
    let session_arc = pty_sessions.get(&tab_id)
        .ok_or_else(|| format!("Active session not found for tab {}", tab_id))?
        .clone();

    let lock = session_arc.lock().await;

    let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
    msg_bytes.push(b'\n');

    if lock.is_collab_guest {
        if let Some(ref sock_mutex) = lock.guest_socket {
            let mut sock = sock_mutex.lock().await;
            let _ = sock.write_all(&msg_bytes).await;
            let _ = sock.flush().await;
        }
    } else {
        // If we are a Host, check global hosts map first
        let parent_id = if tab_id.contains("-pane") {
            tab_id.split("-pane").next().unwrap_or(&tab_id).to_string()
        } else {
            tab_id.clone()
        };
        let hosts = state.collab_hosts.read().await;
        if let Some(collab_host) = hosts.get(&parent_id) {
            let mut guests = collab_host.guests.lock().await;
            for guest in guests.iter_mut() {
                let _ = guest.write_all(&msg_bytes).await;
                let _ = guest.flush().await;
            }
        } else if let Some(ref guests_mutex) = lock.guests {
            let mut guests = guests_mutex.lock().await;
            for guest in guests.iter_mut() {
                let _ = guest.write_all(&msg_bytes).await;
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn register_guest_split_pane(
    state: State<'_, AppState>,
    main_tab_id: String,
    split_pane_id: String,
) -> Result<(), String> {
    let pty_sessions = state.ssh_pty_sessions.read().await;
    let main_session_arc = pty_sessions.get(&main_tab_id)
        .ok_or_else(|| format!("Main Guest session not found for tab {}", main_tab_id))?
        .clone();
    
    let lock = main_session_arc.lock().await;
    let guest_socket = lock.guest_socket.clone()
        .ok_or_else(|| "Main Guest session has no guest socket".to_string())?;

    let pty_session = SshPtySession {
        session: None,
        tcp: None,
        channel: None,
        serial: None,
        input_tx: lock.input_tx.clone(),
        cancel_tx: None,
        is_collab_guest: true,
        guests: None,
        guest_socket: Some(guest_socket),
        parent_tab_id: Some(main_tab_id),
        stdout_cache: std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new())),
    };

    drop(lock);
    drop(pty_sessions);

    let mut pty_sessions_write = state.ssh_pty_sessions.write().await;
    pty_sessions_write.insert(split_pane_id, Arc::new(tokio::sync::Mutex::new(pty_session)));
    Ok(())
}

#[tauri::command]
pub fn get_system_name() -> String {
    std::process::Command::new("hostname")
        .output()
        .ok()
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .map(|s| s.trim().to_string())
        .or_else(|| std::env::var("COMPUTERNAME").ok())
        .or_else(|| std::env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "Personal PC".to_string())
}
