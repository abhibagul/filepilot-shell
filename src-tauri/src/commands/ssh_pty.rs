use crate::AppState;
use crate::commands::ssh::{has_master_password, SshCredentials};
use crate::state::SshPtySession;
use tauri::{AppHandle, State, Emitter};
use std::sync::Arc;
use std::net::TcpStream;
use ssh2::Session;
use tokio::sync::{mpsc, Mutex};
use tracing::{info, error};

#[tauri::command]
pub async fn start_ssh_pty_session(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    tab_id: String,
    credentials: SshCredentials,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    info!("Starting SSH PTY session for tab {} targeting {}", tab_id, credentials.host);

    let cols = if cols == 0 { 80 } else { cols };
    let rows = if rows == 0 { 24 } else { rows };

    // Establish a private, dedicated TCP socket and SSH session for this tab to prevent thread collision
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

    // Perform authentication
    let mut authenticated = false;
    let username = credentials.username.as_deref().unwrap_or("root");
    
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

    sess.set_keepalive(false, 10);

    // Open channel session
    let mut channel = sess.channel_session().map_err(|e| format!("Failed to open channel: {}", e))?;

    // Request PTY
    channel.request_pty("xterm-256color", None, Some((cols, rows, 0, 0)))
        .map_err(|e| format!("Failed to request PTY: {}", e))?;

    // Start shell
    channel.shell().map_err(|e| format!("Failed to start shell: {}", e))?;

    // Set underlying session to non-blocking mode to support single-threaded PTY loop
    sess.set_blocking(false);

    let (input_tx, mut input_rx) = mpsc::channel::<Vec<u8>>(1024);
    let (cancel_tx, mut cancel_rx) = mpsc::channel::<()>(1);

    // Spawn unified non-blocking reader/writer task
    let app_handle_clone = app_handle.clone();
    let tab_id_clone = tab_id.clone();
    let mut channel_reader = channel.clone();
    let mut channel_writer = channel.clone();
    
    tokio::task::spawn_blocking(move || {
        use std::io::{Read, Write};
        let mut buf = [0u8; 8192];
        loop {
            let mut active = false;

            // 1. Read from PTY channel
            match channel_reader.read(&mut buf) {
                Ok(0) => {
                    info!("SSH PTY reader EOF for tab {}", tab_id_clone);
                    break;
                }
                Ok(n) => {
                    let packet = buf[..n].to_vec();
                    let _ = app_handle_clone.emit(&format!("ssh-stdout:{}", tab_id_clone), packet);
                    active = true;
                }
                Err(e) => {
                    if e.kind() != std::io::ErrorKind::WouldBlock && e.kind() != std::io::ErrorKind::TimedOut {
                        error!("SSH PTY reader error for tab {}: {}", tab_id_clone, e);
                        break;
                    }
                }
            }

            // 2. Read from inputs and write to channel
            while let Ok(data) = input_rx.try_recv() {
                active = true;
                let mut written = 0;
                while written < data.len() {
                    match channel_writer.write(&data[written..]) {
                        Ok(n) => {
                            written += n;
                        }
                        Err(e) => {
                            if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut {
                                std::thread::sleep(std::time::Duration::from_millis(5));
                                continue;
                            }
                            error!("SSH PTY writer error for tab {}: {}", tab_id_clone, e);
                            break;
                        }
                    }
                }
                let _ = channel_writer.flush();
            }

            // 3. Check cancellation
            match cancel_rx.try_recv() {
                Ok(_) | Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => {
                    info!("SSH PTY loop exit for tab {}", tab_id_clone);
                    break;
                }
                Err(tokio::sync::mpsc::error::TryRecvError::Empty) => {}
            }

            // 4. Sleep if inactive to prevent CPU spinning
            if !active {
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
        }
        
        let _ = channel_reader.close();
        let _ = channel_reader.wait_close();
        let _ = app_handle_clone.emit(&format!("ssh-closed:{}", tab_id_clone), ());
    });

    let pty_session = SshPtySession {
        session: sess,
        tcp,
        channel,
        input_tx,
        cancel_tx: Some(cancel_tx),
    };

    let mut pty_sessions = state.ssh_pty_sessions.write().await;
    pty_sessions.insert(tab_id, Arc::new(Mutex::new(pty_session)));

    Ok(())
}

#[tauri::command]
pub async fn write_ssh_input(
    state: State<'_, AppState>,
    tab_id: String,
    data: Vec<u8>,
) -> Result<(), String> {
    let pty_sessions = state.ssh_pty_sessions.read().await;
    if let Some(sess_arc) = pty_sessions.get(&tab_id) {
        let lock = sess_arc.lock().await;
        lock.input_tx.send(data).await
            .map_err(|e| format!("Failed to send data to PTY writer loop: {}", e))?;
        Ok(())
    } else {
        Err(format!("PTY session for tab {} not found", tab_id))
    }
}

#[tauri::command]
pub async fn resize_ssh_pty(
    state: State<'_, AppState>,
    tab_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    let pty_sessions = state.ssh_pty_sessions.read().await;
    if let Some(sess_arc) = pty_sessions.get(&tab_id) {
        let lock = sess_arc.lock().await;
        let mut ch = lock.channel.clone();
        tokio::task::spawn_blocking(move || {
            ch.request_pty_size(cols, rows, None, None)
                .map_err(|e| format!("Failed to resize PTY: {}", e))
        }).await
          .map_err(|e| format!("Blocking task failed: {}", e))?
    } else {
        Err(format!("PTY session for tab {} not found", tab_id))
    }
}

#[tauri::command]
pub async fn close_ssh_pty(
    state: State<'_, AppState>,
    tab_id: String,
) -> Result<(), String> {
    info!("Closing SSH PTY session for tab {}", tab_id);
    let mut pty_sessions = state.ssh_pty_sessions.write().await;
    if let Some(sess_arc) = pty_sessions.remove(&tab_id) {
        let mut lock = sess_arc.lock().await;
        if let Some(cancel) = lock.cancel_tx.take() {
            let _ = cancel.try_send(());
        }
        Ok(())
    } else {
        Ok(())
    }
}
