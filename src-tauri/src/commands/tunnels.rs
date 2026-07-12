use crate::state::{AppState, SshPtySession};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, AtomicU64};
use std::sync::OnceLock;
use std::sync::RwLock;
use std::collections::HashMap;
use serde::Serialize;
use std::io::{Read, Write};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Serialize, Clone)]
pub struct TunnelInfo {
    pub id: String,
    pub tab_id: String,
    pub tunnel_type: String, // "local" | "dynamic"
    pub local_port: u16,
    pub remote_host: Option<String>,
    pub remote_port: Option<u16>,
    pub bytes_sent: u64,
    pub bytes_received: u64,
    pub active_connections: u32,
}

pub struct TunnelHandle {
    pub id: String,
    pub tab_id: String,
    pub tunnel_type: String,
    pub local_port: u16,
    pub remote_host: Option<String>,
    pub remote_port: Option<u16>,
    pub bytes_sent: Arc<AtomicU64>,
    pub bytes_received: Arc<AtomicU64>,
    pub active_connections: Arc<AtomicU32>,
    pub cancel_tx: Option<tokio::sync::oneshot::Sender<()>>,
}

static ACTIVE_TUNNELS: OnceLock<RwLock<HashMap<String, TunnelHandle>>> = OnceLock::new();

fn get_active_tunnels() -> &'static RwLock<HashMap<String, TunnelHandle>> {
    ACTIVE_TUNNELS.get_or_init(|| RwLock::new(HashMap::new()))
}

async fn handle_socks5_handshake(
    mut socket: tokio::net::TcpStream,
    session_arc: Arc<tokio::sync::Mutex<SshPtySession>>,
    bytes_sent: Arc<AtomicU64>,
    bytes_received: Arc<AtomicU64>,
) -> Result<(), String> {
    // 1. Read greeting
    let mut greeting = [0u8; 2];
    socket.read_exact(&mut greeting).await.map_err(|e| e.to_string())?;
    if greeting[0] != 0x05 {
        return Err("Unsupported SOCKS version".to_string());
    }
    let nmethods = greeting[1] as usize;
    let mut methods = vec![0u8; nmethods];
    socket.read_exact(&mut methods).await.map_err(|e| e.to_string())?;

    // We only support method 0x00 (No authentication)
    if !methods.contains(&0x00) {
        socket.write_all(&[0x05, 0xff]).await.map_err(|e| e.to_string())?;
        return Err("No supported SOCKS5 authentication method".to_string());
    }

    // Write handshake success response
    socket.write_all(&[0x05, 0x00]).await.map_err(|e| e.to_string())?;

    // 2. Read connection request header
    let mut req_header = [0u8; 4];
    socket.read_exact(&mut req_header).await.map_err(|e| e.to_string())?;
    if req_header[0] != 0x05 {
        return Err("Invalid SOCKS request version".to_string());
    }
    if req_header[1] != 0x01 {
        // We only support CONNECT command
        let _ = socket.write_all(&[0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await;
        return Err("Unsupported SOCKS command".to_string());
    }

    // Read address
    let dest_host = match req_header[3] {
        0x01 => {
            // IPv4: 4 bytes
            let mut ip = [0u8; 4];
            socket.read_exact(&mut ip).await.map_err(|e| e.to_string())?;
            format!("{}.{}.{}.{}", ip[0], ip[1], ip[2], ip[3])
        }
        0x03 => {
            // Domain name: 1 byte length followed by bytes
            let len = socket.read_u8().await.map_err(|e| e.to_string())? as usize;
            let mut domain = vec![0u8; len];
            socket.read_exact(&mut domain).await.map_err(|e| e.to_string())?;
            String::from_utf8(domain).map_err(|e| e.to_string())?
        }
        0x04 => {
            // IPv6: 16 bytes
            let mut ip = [0u8; 16];
            socket.read_exact(&mut ip).await.map_err(|e| e.to_string())?;
            let parts: Vec<String> = ip.chunks(2).map(|c| format!("{:02x}{:02x}", c[0], c[1])).collect();
            parts.join(":")
        }
        _ => {
            let _ = socket.write_all(&[0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await;
            return Err("Unsupported address type".to_string());
        }
    };

    // Read port
    let dest_port = socket.read_u16().await.map_err(|e| e.to_string())?;

    // 3. Open target SSH channel
    let mut channel = {
        let lock = session_arc.lock().await;
        let ssh_sess = lock.session.as_ref().ok_or_else(|| "Local/guest session does not support tunneling".to_string())?;
        ssh_sess.set_blocking(true);
        let res = ssh_sess.channel_direct_tcpip(&dest_host, dest_port, None);
        ssh_sess.set_blocking(false);
        res.map_err(|e| {
            let _ = socket.write_all(&[0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]);
            format!("Failed to establish SSH direct channel to {}:{}: {}", dest_host, dest_port, e)
        })?
    };

    // 4. Send success response to SOCKS client
    socket.write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await.map_err(|e| e.to_string())?;

    // 5. Proxy traffic bidirectionally!
    let (mut tcp_read, mut tcp_write) = socket.into_split();
    let mut channel_clone = channel.clone();
    
    let bytes_sent_clone = bytes_sent.clone();
    let write_task = tokio::task::spawn_blocking(move || {
        let mut buf = [0u8; 16384];
        let rt = tokio::runtime::Handle::current();
        loop {
            match rt.block_on(tcp_read.read(&mut buf)) {
                Ok(0) => break,
                Ok(n) => {
                    let mut written = 0;
                    while written < n {
                        match channel_clone.write(&buf[written..n]) {
                            Ok(bytes) => {
                                written += bytes;
                                bytes_sent_clone.fetch_add(bytes as u64, std::sync::atomic::Ordering::Relaxed);
                            }
                            Err(e) => {
                                if e.kind() == std::io::ErrorKind::WouldBlock {
                                    std::thread::sleep(std::time::Duration::from_millis(5));
                                    continue;
                                }
                                break;
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let _ = channel_clone.close();
    });

    let bytes_received_clone = bytes_received.clone();
    let read_task = tokio::task::spawn_blocking(move || {
        let mut buf = [0u8; 16384];
        let rt = tokio::runtime::Handle::current();
        loop {
            match channel.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if let Err(_) = rt.block_on(tcp_write.write_all(&buf[..n])) {
                        break;
                    }
                    bytes_received_clone.fetch_add(n as u64, std::sync::atomic::Ordering::Relaxed);
                }
                Err(e) => {
                    if e.kind() == std::io::ErrorKind::WouldBlock {
                        std::thread::sleep(std::time::Duration::from_millis(5));
                        continue;
                    }
                    break;
                }
            }
        }
    });

    let _ = tokio::join!(write_task, read_task);
    Ok(())
}

async fn handle_local_forward_connection(
    socket: tokio::net::TcpStream,
    session_arc: Arc<tokio::sync::Mutex<SshPtySession>>,
    remote_host: String,
    remote_port: u16,
    bytes_sent: Arc<AtomicU64>,
    bytes_received: Arc<AtomicU64>,
) -> Result<(), String> {
    // Open target SSH channel
    let mut channel = {
        let lock = session_arc.lock().await;
        let ssh_sess = lock.session.as_ref().ok_or_else(|| "Local/guest session does not support tunneling".to_string())?;
        ssh_sess.set_blocking(true);
        let res = ssh_sess.channel_direct_tcpip(&remote_host, remote_port, None);
        ssh_sess.set_blocking(false);
        res.map_err(|e| format!("Failed to establish SSH direct channel to {}:{}: {}", remote_host, remote_port, e))?
    };

    let (mut tcp_read, mut tcp_write) = socket.into_split();
    let mut channel_clone = channel.clone();
    
    let bytes_sent_clone = bytes_sent.clone();
    let write_task = tokio::task::spawn_blocking(move || {
        let mut buf = [0u8; 16384];
        let rt = tokio::runtime::Handle::current();
        loop {
            match rt.block_on(tcp_read.read(&mut buf)) {
                Ok(0) => break,
                Ok(n) => {
                    let mut written = 0;
                    while written < n {
                        match channel_clone.write(&buf[written..n]) {
                            Ok(bytes) => {
                                written += bytes;
                                bytes_sent_clone.fetch_add(bytes as u64, std::sync::atomic::Ordering::Relaxed);
                            }
                            Err(e) => {
                                if e.kind() == std::io::ErrorKind::WouldBlock {
                                    std::thread::sleep(std::time::Duration::from_millis(5));
                                    continue;
                                }
                                break;
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let _ = channel_clone.close();
    });

    let bytes_received_clone = bytes_received.clone();
    let read_task = tokio::task::spawn_blocking(move || {
        let mut buf = [0u8; 16384];
        let rt = tokio::runtime::Handle::current();
        loop {
            match channel.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if let Err(_) = rt.block_on(tcp_write.write_all(&buf[..n])) {
                        break;
                    }
                    bytes_received_clone.fetch_add(n as u64, std::sync::atomic::Ordering::Relaxed);
                }
                Err(e) => {
                    if e.kind() == std::io::ErrorKind::WouldBlock {
                        std::thread::sleep(std::time::Duration::from_millis(5));
                        continue;
                    }
                    break;
                }
            }
        }
    });

    let _ = tokio::join!(write_task, read_task);
    Ok(())
}

#[tauri::command]
pub async fn start_tunnel(
    state: tauri::State<'_, AppState>,
    tab_id: String,
    tunnel_type: String,
    local_port: u16,
    remote_host: Option<String>,
    remote_port: Option<u16>,
) -> Result<String, String> {
    // 1. Get the PTY session to ensure it exists and we can access its ssh2::Session
    let pty_session_arc = {
        let pty_sessions = state.ssh_pty_sessions.read().await;
        pty_sessions.get(&tab_id).ok_or_else(|| "SSH PTY session not found for this tab".to_string())?.clone()
    };

    // 2. Validate parameters
    if tunnel_type == "local" {
        if remote_host.is_none() || remote_port.is_none() {
            return Err("Local port forwarding requires a remote host and remote port".to_string());
        }
    } else if tunnel_type != "dynamic" {
        return Err("Unsupported tunnel type. Supported: local, dynamic".to_string());
    }

    // 3. Bind TCP listener locally
    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{}", local_port))
        .await
        .map_err(|e| format!("Failed to bind to local port {}: {}", local_port, e))?;

    let tunnel_id = uuid::Uuid::new_v4().to_string();
    let bytes_sent = Arc::new(AtomicU64::new(0));
    let bytes_received = Arc::new(AtomicU64::new(0));
    let active_connections = Arc::new(AtomicU32::new(0));

    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();

    let info_clone = TunnelHandle {
        id: tunnel_id.clone(),
        tab_id: tab_id.clone(),
        tunnel_type: tunnel_type.clone(),
        local_port,
        remote_host: remote_host.clone(),
        remote_port,
        bytes_sent: bytes_sent.clone(),
        bytes_received: bytes_received.clone(),
        active_connections: active_connections.clone(),
        cancel_tx: Some(cancel_tx),
    };

    // Store in global active tunnels map
    {
        let mut map = get_active_tunnels().write().unwrap();
        map.insert(tunnel_id.clone(), info_clone);
    }

    // Spawn listener loop task
    let tunnel_id_loop = tunnel_id.clone();
    let tunnel_type_loop = tunnel_type.clone();
    let remote_host_loop = remote_host.clone();
    let remote_port_loop = remote_port.clone();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut cancel_rx => {
                    break;
                }
                accept_res = listener.accept() => {
                    match accept_res {
                        Ok((socket, _)) => {
                            let pty_session_arc_clone = pty_session_arc.clone();
                            let bytes_sent_conn = bytes_sent.clone();
                            let bytes_received_conn = bytes_received.clone();
                            let active_connections_conn = active_connections.clone();

                            let remote_host_conn = remote_host_loop.clone();
                            let remote_port_conn = remote_port_loop;
                            let tunnel_type_conn = tunnel_type_loop.clone();

                            active_connections_conn.fetch_add(1, std::sync::atomic::Ordering::Relaxed);

                            tokio::spawn(async move {
                                let res = if tunnel_type_conn == "dynamic" {
                                    handle_socks5_handshake(
                                        socket,
                                        pty_session_arc_clone,
                                        bytes_sent_conn,
                                        bytes_received_conn,
                                    ).await
                                } else {
                                    handle_local_forward_connection(
                                        socket,
                                        pty_session_arc_clone,
                                        remote_host_conn.unwrap(),
                                        remote_port_conn.unwrap(),
                                        bytes_sent_conn,
                                        bytes_received_conn,
                                    ).await
                                };

                                if let Err(e) = res {
                                    tracing::error!("Tunnel connection error: {}", e);
                                }
                                active_connections_conn.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
                            });
                        }
                        Err(e) => {
                            tracing::error!("Failed to accept incoming connection: {}", e);
                            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                        }
                    }
                }
            }
        }

        // Clean up from map when loop exits
        let mut map = get_active_tunnels().write().unwrap();
        map.remove(&tunnel_id_loop);
    });

    Ok(tunnel_id)
}

#[tauri::command]
pub async fn stop_tunnel(tunnel_id: String) -> Result<(), String> {
    let handle = {
        let mut map = get_active_tunnels().write().unwrap();
        map.remove(&tunnel_id)
    };

    if let Some(mut handle) = handle {
        if let Some(cancel_tx) = handle.cancel_tx.take() {
            let _ = cancel_tx.send(());
        }
        Ok(())
    } else {
        Err("Tunnel not found".to_string())
    }
}

#[tauri::command]
pub async fn list_tunnels() -> Result<Vec<TunnelInfo>, String> {
    let map = get_active_tunnels().read().unwrap();
    let list = map.values().map(|t| TunnelInfo {
        id: t.id.clone(),
        tab_id: t.tab_id.clone(),
        tunnel_type: t.tunnel_type.clone(),
        local_port: t.local_port,
        remote_host: t.remote_host.clone(),
        remote_port: t.remote_port,
        bytes_sent: t.bytes_sent.load(std::sync::atomic::Ordering::Relaxed),
        bytes_received: t.bytes_received.load(std::sync::atomic::Ordering::Relaxed),
        active_connections: t.active_connections.load(std::sync::atomic::Ordering::Relaxed),
    }).collect();
    Ok(list)
}
