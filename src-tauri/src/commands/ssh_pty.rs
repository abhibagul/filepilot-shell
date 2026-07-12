use crate::AppState;
use crate::commands::ssh::{has_master_password, SshCredentials, perform_socks5_handshake_sync, perform_socks4_handshake_sync, perform_http_connect_handshake_sync, MfaPrompter};
use crate::state::SshPtySession;
use tauri::{AppHandle, State, Emitter};
use std::sync::Arc;
use std::net::TcpStream;
use ssh2::Session;
use tokio::sync::mpsc;
use tracing::{info, error};

extern "C" {
    pub fn libssh2_channel_x11_req_ex(
        channel: *mut std::ffi::c_void,
        single_connection: std::ffi::c_int,
        auth_proto: *const std::ffi::c_char,
        auth_cookie: *const std::ffi::c_char,
        screen_number: std::ffi::c_int,
    ) -> std::ffi::c_int;

    pub fn libssh2_channel_read_ex(
        channel: *mut std::ffi::c_void,
        stream_id: std::ffi::c_int,
        buf: *mut std::ffi::c_char,
        buflen: usize,
    ) -> isize;

    pub fn libssh2_channel_write_ex(
        channel: *mut std::ffi::c_void,
        stream_id: std::ffi::c_int,
        buf: *const std::ffi::c_char,
        buflen: usize,
    ) -> isize;

    pub fn libssh2_channel_close(channel: *mut std::ffi::c_void) -> std::ffi::c_int;
    pub fn libssh2_channel_free(channel: *mut std::ffi::c_void) -> std::ffi::c_int;

    pub fn libssh2_session_callback_set2(
        session: *mut std::ffi::c_void,
        cbtype: std::ffi::c_int,
        callback: *mut std::ffi::c_void,
    ) -> *mut std::ffi::c_void;
}

struct ChannelMirror {
    channel_inner: std::sync::Arc<ChannelInnerMirror>,
}
struct ChannelInnerMirror {
    raw: *mut std::ffi::c_void,
}

struct SendRaw(*mut std::ffi::c_void);
unsafe impl Send for SendRaw {}
unsafe impl Sync for SendRaw {}

unsafe extern "C" fn x11_callback(
    _session: *mut std::ffi::c_void,
    channel: *mut std::ffi::c_void,
    _shost: *mut std::ffi::c_char,
    _sport: std::ffi::c_int,
    _abstract: *mut *mut std::ffi::c_void,
) {
    let send_chan = SendRaw(channel);
    std::thread::spawn(move || {
        let send_chan = send_chan;
        use std::io::{Read, Write};
        let mut local_socket = match std::net::TcpStream::connect("127.0.0.1:6000") {
            Ok(s) => s,
            Err(_) => {
                unsafe {
                    let _ = libssh2_channel_close(send_chan.0);
                    let _ = libssh2_channel_free(send_chan.0);
                }
                return;
            }
        };

        let _ = local_socket.set_nonblocking(true);

        let mut buf_chan = [0u8; 16384];
        let mut buf_sock = [0u8; 16384];

        loop {
            let mut active = false;

            unsafe {
                let n = libssh2_channel_read_ex(send_chan.0, 0, buf_chan.as_mut_ptr() as *mut std::ffi::c_char, buf_chan.len());
                if n > 0 {
                    active = true;
                    if local_socket.write_all(&buf_chan[..n as usize]).is_err() {
                        break;
                    }
                } else if n == 0 {
                    break;
                } else if n != -37 {
                    break;
                }
            }

            match local_socket.read(&mut buf_sock) {
                Ok(0) => {
                    break;
                }
                Ok(n) => {
                    active = true;
                    let mut written = 0;
                    while written < n {
                        unsafe {
                            let res = libssh2_channel_write_ex(
                                send_chan.0,
                                0,
                                buf_sock[written..].as_ptr() as *const std::ffi::c_char,
                                n - written,
                            );
                            if res > 0 {
                                written += res as usize;
                            } else if res == 0 {
                                break;
                            } else if res != -37 {
                                break;
                            } else {
                                std::thread::sleep(std::time::Duration::from_millis(5));
                            }
                        }
                    }
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(_) => {
                    break;
                }
            }

            if !active {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }

        unsafe {
            let _ = libssh2_channel_close(send_chan.0);
            let _ = libssh2_channel_free(send_chan.0);
        }
    });
}

#[tauri::command]
pub async fn start_ssh_pty_session(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    tab_id: String,
    credentials: SshCredentials,
    cols: u32,
    rows: u32,
    parent_tab_id: Option<String>,
) -> Result<(), String> {
    info!("Starting SSH PTY session for tab {} targeting {}", tab_id, credentials.host);

    let cols = if cols == 0 { 80 } else { cols };
    let rows = if rows == 0 { 24 } else { rows };

    let protocol = credentials.options.as_ref()
        .and_then(|o| o.get("protocol"))
        .map(|s| s.as_str())
        .unwrap_or("ssh");

    if protocol == "serial" {
        let (input_tx, mut input_rx) = mpsc::channel::<Vec<u8>>(1024);
        let stdout_cache = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        
        let port_name = &credentials.host;
        let baud_rate = credentials.port.unwrap_or(9600) as u32;
        let port_builder = serialport::new(port_name, baud_rate)
            .timeout(std::time::Duration::from_millis(10));
        let serial_port = port_builder.open()
            .map_err(|e| format!("Failed to open serial port {}: {}", port_name, e))?;

        let pty_session = SshPtySession {
            session: None,
            tcp: None,
            channel: None,
            serial: Some(serial_port),
            input_tx,
            cancel_tx: None,
            is_collab_guest: false,
            guests: Some(Arc::new(tokio::sync::Mutex::new(Vec::new()))),
            guest_socket: None,
            parent_tab_id: parent_tab_id.clone(),
            stdout_cache: stdout_cache.clone(),
        };

        let session_arc = Arc::new(tokio::sync::Mutex::new(pty_session));

        let session_logging_enabled = credentials.options.as_ref()
            .and_then(|o| o.get("session_logging").map(|v| v == "true"))
            .unwrap_or(false);
        let session_log_path = credentials.options.as_ref()
            .and_then(|o| o.get("session_log_path").cloned());
        let session_log_strip_ansi = credentials.options.as_ref()
            .and_then(|o| o.get("session_log_mode").map(|v| v == "printable"))
            .unwrap_or(false);

        // Spawn reader/writer task for Serial session
        let app_handle_clone = app_handle.clone();
        let tab_id_clone = tab_id.clone();
        let session_arc_clone = session_arc.clone();
        let state_clone = state.inner().clone();
        let stdout_cache_clone = stdout_cache.clone();

        tokio::task::spawn_blocking(move || {
            use std::io::{Read, Write};
            let mut buf = [0u8; 8192];
            let rt = tokio::runtime::Handle::current();
            loop {
                let mut active = false;

                // 1. Read from Serial
                let read_res = {
                    let mut lock = rt.block_on(session_arc_clone.lock());
                    if let Some(ref mut ser_port) = lock.serial {
                        ser_port.read(&mut buf)
                    } else {
                        Err(std::io::Error::new(std::io::ErrorKind::Other, "Serial closed"))
                    }
                };

                match read_res {
                    Ok(0) => {
                        info!("Serial reader EOF for tab {}", tab_id_clone);
                        break;
                    }
                    Ok(n) => {
                        let packet = buf[..n].to_vec();
                        let _ = app_handle_clone.emit(&format!("ssh-stdout:{}", tab_id_clone), packet.clone());
                        active = true;

                        if session_logging_enabled {
                            if let Some(ref path) = session_log_path {
                                write_session_log(path, &packet, session_log_strip_ansi);
                            }
                        }

                        // Append stdout to cache
                        {
                            let mut cache = rt.block_on(stdout_cache_clone.lock());
                            cache.extend_from_slice(&packet);
                            if cache.len() > 65536 {
                                let drain_size = cache.len() - 65536;
                                cache.drain(0..drain_size);
                            }
                        }

                        // Broadcast to collab guests
                        let guests_opt = {
                            let lock = rt.block_on(session_arc_clone.lock());
                            if let Some(ref parent_id) = lock.parent_tab_id {
                                let hosts = rt.block_on(state_clone.collab_hosts.read());
                                hosts.get(parent_id).map(|h| h.guests.clone())
                            } else {
                                let hosts = rt.block_on(state_clone.collab_hosts.read());
                                if let Some(h) = hosts.get(&tab_id_clone) {
                                    Some(h.guests.clone())
                                } else {
                                    lock.guests.clone()
                                }
                            }
                        };

                        if let Some(guests_mutex) = guests_opt {
                            let mut guests = rt.block_on(guests_mutex.lock());
                            let mut closed_indices = Vec::new();
                            for (idx, guest) in guests.iter_mut().enumerate() {
                                use tokio::io::AsyncWriteExt;
                                let msg = serde_json::json!({
                                    "type": "stdout",
                                    "pane_id": tab_id_clone,
                                    "data": packet
                                });
                                let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                                msg_bytes.push(b'\n');
                                if rt.block_on(guest.write_all(&msg_bytes)).is_err() {
                                    closed_indices.push(idx);
                                }
                            }
                            for idx in closed_indices.into_iter().rev() {
                                guests.remove(idx);
                            }
                        }
                    }
                    Err(e) => {
                        if e.kind() != std::io::ErrorKind::WouldBlock && e.kind() != std::io::ErrorKind::TimedOut {
                            error!("Serial reader error for tab {}: {}", tab_id_clone, e);
                            break;
                        }
                    }
                }

                // 2. Read from inputs and write to Serial
                while let Ok(data) = input_rx.try_recv() {
                    active = true;
                    let mut written = 0;
                    while written < data.len() {
                        let write_res = {
                            let mut lock = rt.block_on(session_arc_clone.lock());
                            if let Some(ref mut ser_port) = lock.serial {
                                ser_port.write(&data[written..])
                            } else {
                                Err(std::io::Error::new(std::io::ErrorKind::Other, "Serial closed"))
                            }
                        };
                        match write_res {
                            Ok(n) => {
                                written += n;
                            }
                            Err(e) => {
                                if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut {
                                    std::thread::sleep(std::time::Duration::from_millis(5));
                                    continue;
                                }
                                error!("Serial writer error for tab {}: {}", tab_id_clone, e);
                                break;
                            }
                        }
                    }
                }

                if !active {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
            }

            // Cleanup session on exit
            let _ = app_handle_clone.emit(&format!("ssh-status:{}", tab_id_clone), "disconnected");
            let mut sessions = rt.block_on(state_clone.ssh_pty_sessions.write());
            sessions.remove(&tab_id_clone);
        });

        let mut sessions = state.ssh_pty_sessions.write().await;
        sessions.insert(tab_id, session_arc);
        return Ok(());
    }

    // Proxy configuration variables
    let proxy_type = credentials.options.as_ref().and_then(|o| o.get("proxy_type")).cloned();
    let proxy_host = credentials.options.as_ref().and_then(|o| o.get("proxy_host")).cloned();
    let proxy_port = credentials.options.as_ref().and_then(|o| o.get("proxy_port"))
        .and_then(|p| p.parse::<u16>().ok());

    let connect_tcp_stream = |target_host: &str, target_port: u16| -> Result<TcpStream, String> {
        let resolve_addr = if let Some(ref ph) = proxy_host {
            let pp = proxy_port.ok_or_else(|| "Proxy port is required".to_string())?;
            format!("{}:{}", ph, pp)
        } else {
            format!("{}:{}", target_host, target_port)
        };

        use std::net::ToSocketAddrs;
        let socket_addr = resolve_addr.to_socket_addrs()
            .map_err(|e| format!("Failed to resolve address {}: {}", resolve_addr, e))?
            .next()
            .ok_or_else(|| format!("Could not resolve address {}", resolve_addr))?;

        let mut tcp = TcpStream::connect_timeout(&socket_addr, std::time::Duration::from_secs(5))
            .map_err(|e| format!("Failed to connect to address {}: {}", resolve_addr, e))?;

        if proxy_host.is_some() {
            if let Some(ref p_type) = proxy_type {
                if p_type == "socks5" {
                    perform_socks5_handshake_sync(&mut tcp, target_host, target_port)?;
                } else if p_type == "socks4" {
                    perform_socks4_handshake_sync(&mut tcp, target_host, target_port)?;
                } else if p_type == "http" {
                    perform_http_connect_handshake_sync(&mut tcp, target_host, target_port)?;
                }
            }
        }
        Ok(tcp)
    };

    // ProxyJump / Bastion configuration variables
    let bastion_host = credentials.options.as_ref().and_then(|o| o.get("bastion_host")).cloned();
    let bastion_port = credentials.options.as_ref().and_then(|o| o.get("bastion_port"))
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(22);
    let bastion_user = credentials.options.as_ref().and_then(|o| o.get("bastion_user")).cloned();
    let bastion_pass = credentials.options.as_ref().and_then(|o| o.get("bastion_pass")).cloned();
    let bastion_key_path = credentials.options.as_ref().and_then(|o| o.get("bastion_private_key_path")).cloned();
    let bastion_key_content = credentials.options.as_ref().and_then(|o| o.get("bastion_private_key")).cloned();

    let mut tcp = if let Some(ref bh) = bastion_host {
        // Connect to Bastion Host first
        let bastion_tcp = connect_tcp_stream(bh, bastion_port)?;
        let mut bastion_sess = Session::new().unwrap();
        bastion_sess.set_tcp_stream(bastion_tcp.try_clone().unwrap());
        bastion_sess.handshake().map_err(|e| format!("Bastion SSH Handshake failed: {}", e))?;

        let b_user = bastion_user.as_deref().unwrap_or("root");
        let mut b_authenticated = false;

        #[cfg(target_os = "windows")]
        {
            if let Some(ref key) = bastion_key_content {
                let temp_dir = std::env::temp_dir();
                let temp_key_path = temp_dir.join(format!("filepilot_temp_bastion_key_{}.pem", uuid::Uuid::new_v4()));
                if std::fs::write(&temp_key_path, key).is_ok() {
                    let res = bastion_sess.userauth_pubkey_file(b_user, None, &temp_key_path, None);
                    let _ = std::fs::remove_file(&temp_key_path);
                    res.map_err(|e| format!("Bastion private key authentication failed: {}", e))?;
                    b_authenticated = true;
                }
            } else if let Some(ref path) = bastion_key_path {
                bastion_sess.userauth_pubkey_file(b_user, None, std::path::Path::new(path), None)
                    .map_err(|e| format!("Bastion private key path authentication failed: {}", e))?;
                b_authenticated = true;
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            if let Some(ref key) = bastion_key_content {
                bastion_sess.userauth_pubkey_memory(b_user, None, key, None)
                    .map_err(|e| format!("Bastion private key authentication failed: {}", e))?;
                b_authenticated = true;
            } else if let Some(ref path) = bastion_key_path {
                let key = std::fs::read_to_string(path)
                    .map_err(|e| format!("Failed to read Bastion private key file: {}", e))?;
                bastion_sess.userauth_pubkey_memory(b_user, None, &key, None)
                    .map_err(|e| format!("Bastion private key path authentication failed: {}", e))?;
                b_authenticated = true;
            }
        }

        if !b_authenticated {
            if let Some(ref pass) = bastion_pass {
                bastion_sess.userauth_password(b_user, pass)
                    .map_err(|e| format!("Bastion password authentication failed: {}", e))?;
            } else {
                let _ = bastion_sess.userauth_agent(b_user);
            }
        }

        if !bastion_sess.authenticated() {
            return Err("Bastion authentication failed".to_string());
        }

        // Open TCP/IP channel to final destination via Bastion
        let final_port = credentials.port.unwrap_or(22);
        bastion_sess.set_blocking(true);
        let mut bastion_channel = bastion_sess.channel_direct_tcpip(&credentials.host, final_port, None)
            .map_err(|e| format!("Failed to open Bastion direct TCP channel to destination {}:{}: {}", credentials.host, final_port, e))?;
        bastion_sess.set_blocking(false);

        // Bind local temporary port and proxy traffic bidirectionally
        let local_listener = std::net::TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Failed to bind local tunnel port for Bastion ProxyJump: {}", e))?;
        let local_addr = local_listener.local_addr().map_err(|e| e.to_string())?;
        let local_port = local_addr.port();

        std::thread::spawn(move || {
            use std::io::{Read, Write};
            if let Ok((mut client_socket, _)) = local_listener.accept() {
                let mut client_clone = client_socket.try_clone().unwrap();
                let mut channel_clone = bastion_channel.clone();
                
                let t1 = std::thread::spawn(move || {
                    let mut buf = [0u8; 16384];
                    while let Ok(n) = client_clone.read(&mut buf) {
                        if n == 0 { break; }
                        if channel_clone.write_all(&buf[..n]).is_err() { break; }
                    }
                    let _ = channel_clone.close();
                });

                let mut buf = [0u8; 16384];
                while let Ok(n) = bastion_channel.read(&mut buf) {
                    if n == 0 { break; }
                    if client_socket.write_all(&mut buf[..n]).is_err() { break; }
                }
                let _ = t1.join();
            }
        });

        TcpStream::connect(format!("127.0.0.1:{}", local_port))
            .map_err(|e| format!("Failed to connect to local Bastion ProxyJump tunnel: {}", e))?
    } else {
        // Direct Connection (possibly via SOCKS5/HTTP proxy)
        let final_port = credentials.port.unwrap_or(22);
        connect_tcp_stream(&credentials.host, final_port)?
    };

    let protocol = credentials.options.as_ref()
        .and_then(|o| o.get("protocol"))
        .map(|s| s.as_str())
        .unwrap_or("ssh");

    if protocol == "telnet" || protocol == "raw" || protocol == "rlogin" {
        if protocol == "rlogin" {
            use std::io::{Read, Write};
            let client_user = std::env::var("USER")
                .or_else(|_| std::env::var("USERNAME"))
                .unwrap_or_else(|_| credentials.username.clone().unwrap_or_else(|| "operator".to_string()));
            let server_user = credentials.username.clone().unwrap_or_else(|| "root".to_string());
            let term_type = "xterm/9600";
            
            let mut handshake = Vec::new();
            handshake.push(0u8);
            handshake.extend_from_slice(client_user.as_bytes());
            handshake.push(0u8);
            handshake.extend_from_slice(server_user.as_bytes());
            handshake.push(0u8);
            handshake.extend_from_slice(term_type.as_bytes());
            handshake.push(0u8);
            
            tcp.write_all(&handshake)
                .map_err(|e| format!("Rlogin handshake write failed: {}", e))?;
            tcp.flush().map_err(|e| format!("Rlogin handshake flush failed: {}", e))?;
            
            let mut response = [0u8; 1];
            tcp.read_exact(&mut response)
                .map_err(|e| format!("Rlogin handshake read failed: {}", e))?;
                
            if response[0] != 0 {
                return Err(format!("Rlogin server rejected connection with code: {}", response[0]));
            }
        }

        // Set TCP stream non-blocking so the polling loop works seamlessly
        let _ = tcp.set_nonblocking(true);

        let (input_tx, mut input_rx) = mpsc::channel::<Vec<u8>>(1024);
        
        let stdout_cache = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let pty_session = SshPtySession {
            session: None,
            tcp: Some(tcp.try_clone().unwrap()),
            channel: None,
            serial: None,
            input_tx,
            cancel_tx: None,
            is_collab_guest: false,
            guests: Some(Arc::new(tokio::sync::Mutex::new(Vec::new()))),
            guest_socket: None,
            parent_tab_id: parent_tab_id.clone(),
            stdout_cache: stdout_cache.clone(),
        };

        let session_arc = Arc::new(tokio::sync::Mutex::new(pty_session));

        let session_logging_enabled = credentials.options.as_ref()
            .and_then(|o| o.get("session_logging").map(|v| v == "true"))
            .unwrap_or(false);
        let session_log_path = credentials.options.as_ref()
            .and_then(|o| o.get("session_log_path").cloned());
        let session_log_strip_ansi = credentials.options.as_ref()
            .and_then(|o| o.get("session_log_mode").map(|v| v == "printable"))
            .unwrap_or(false);

        // Spawn reader/writer task for Telnet/Raw session
        let app_handle_clone = app_handle.clone();
        let tab_id_clone = tab_id.clone();
        let session_arc_clone = session_arc.clone();
        let state_clone = state.inner().clone();
        let stdout_cache_clone = stdout_cache.clone();
        let protocol_str = protocol.to_string();

        tokio::task::spawn_blocking(move || {
            use std::io::{Read, Write};
            let mut buf = [0u8; 8192];
            let rt = tokio::runtime::Handle::current();
            loop {
                let mut active = false;

                // 1. Read from TCP Stream
                let read_res = {
                    let mut lock = rt.block_on(session_arc_clone.lock());
                    if let Some(ref mut tcp_stream) = lock.tcp {
                        tcp_stream.read(&mut buf)
                    } else {
                        Err(std::io::Error::new(std::io::ErrorKind::Other, "TCP closed"))
                    }
                };

                match read_res {
                    Ok(0) => {
                        info!("TCP reader EOF for tab {}", tab_id_clone);
                        break;
                    }
                    Ok(n) => {
                        let packet = if protocol_str == "telnet" {
                            let mut reply = Vec::new();
                            let clean = parse_telnet_input(&buf[..n], &mut reply);
                            if !reply.is_empty() {
                                let mut lock = rt.block_on(session_arc_clone.lock());
                                if let Some(ref mut tcp_stream) = lock.tcp {
                                    let _ = tcp_stream.write_all(&reply);
                                    let _ = tcp_stream.flush();
                                }
                            }
                            clean
                        } else {
                            buf[..n].to_vec()
                        };

                        let _ = app_handle_clone.emit(&format!("ssh-stdout:{}", tab_id_clone), packet.clone());
                        active = true;

                        if session_logging_enabled {
                            if let Some(ref path) = session_log_path {
                                write_session_log(path, &packet, session_log_strip_ansi);
                            }
                        }

                        // Append stdout to cache
                        {
                            let mut cache = rt.block_on(stdout_cache_clone.lock());
                            cache.extend_from_slice(&packet);
                            if cache.len() > 65536 {
                                let drain_size = cache.len() - 65536;
                                cache.drain(0..drain_size);
                            }
                        }

                        // Broadcast to collab guests
                        let guests_opt = {
                            let lock = rt.block_on(session_arc_clone.lock());
                            if let Some(ref parent_id) = lock.parent_tab_id {
                                let hosts = rt.block_on(state_clone.collab_hosts.read());
                                hosts.get(parent_id).map(|h| h.guests.clone())
                            } else {
                                let hosts = rt.block_on(state_clone.collab_hosts.read());
                                if let Some(h) = hosts.get(&tab_id_clone) {
                                    Some(h.guests.clone())
                                } else {
                                    lock.guests.clone()
                                }
                            }
                        };

                        if let Some(guests_mutex) = guests_opt {
                            let mut guests = rt.block_on(guests_mutex.lock());
                            let mut closed_indices = Vec::new();
                            for (idx, guest) in guests.iter_mut().enumerate() {
                                use tokio::io::AsyncWriteExt;
                                let msg = serde_json::json!({
                                    "type": "stdout",
                                    "pane_id": tab_id_clone,
                                    "data": packet
                                });
                                let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                                msg_bytes.push(b'\n');
                                if rt.block_on(guest.write_all(&msg_bytes)).is_err() {
                                    closed_indices.push(idx);
                                }
                            }
                            for idx in closed_indices.into_iter().rev() {
                                guests.remove(idx);
                            }
                        }
                    }
                    Err(e) => {
                        if e.kind() != std::io::ErrorKind::WouldBlock && e.kind() != std::io::ErrorKind::TimedOut {
                            error!("TCP reader error for tab {}: {}", tab_id_clone, e);
                            break;
                        }
                    }
                }

                // 2. Read from inputs and write to TCP Stream
                while let Ok(data) = input_rx.try_recv() {
                    active = true;
                    let mut written = 0;
                    while written < data.len() {
                        let write_res = {
                            let mut lock = rt.block_on(session_arc_clone.lock());
                            if let Some(ref mut tcp_stream) = lock.tcp {
                                tcp_stream.write(&data[written..])
                            } else {
                                Err(std::io::Error::new(std::io::ErrorKind::Other, "TCP closed"))
                            }
                        };
                        match write_res {
                            Ok(n) => {
                                written += n;
                            }
                            Err(e) => {
                                if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut {
                                    std::thread::sleep(std::time::Duration::from_millis(5));
                                    continue;
                                }
                                error!("TCP writer error for tab {}: {}", tab_id_clone, e);
                                break;
                            }
                        }
                    }
                }

                if !active {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
            }

            // Cleanup session on exit
            let _ = app_handle_clone.emit(&format!("ssh-status:{}", tab_id_clone), "disconnected");
            let mut sessions = rt.block_on(state_clone.ssh_pty_sessions.write());
            sessions.remove(&tab_id_clone);
        });

        let mut sessions = state.ssh_pty_sessions.write().await;
        sessions.insert(tab_id, session_arc);
        return Ok(());
    }

    let mut sess = Session::new().unwrap();
    if let Some(ref options) = credentials.options {
        if let Some(kex) = options.get("pref_kex") {
            if !kex.is_empty() {
                let _ = sess.method_pref(ssh2::MethodType::Kex, kex);
            }
        }
        if let Some(hk) = options.get("pref_hostkey") {
            if !hk.is_empty() {
                let _ = sess.method_pref(ssh2::MethodType::HostKey, hk);
            }
        }
        if let Some(crypt) = options.get("pref_crypt_cs") {
            if !crypt.is_empty() {
                let _ = sess.method_pref(ssh2::MethodType::CryptCs, crypt);
            }
        }
        if let Some(crypt) = options.get("pref_crypt_sc") {
            if !crypt.is_empty() {
                let _ = sess.method_pref(ssh2::MethodType::CryptSc, crypt);
            }
        }
        if let Some(mac) = options.get("pref_mac_cs") {
            if !mac.is_empty() {
                let _ = sess.method_pref(ssh2::MethodType::MacCs, mac);
            }
        }
        if let Some(mac) = options.get("pref_mac_sc") {
            if !mac.is_empty() {
                let _ = sess.method_pref(ssh2::MethodType::MacSc, mac);
            }
        }

        if options.get("strong_ciphers_only").map(|v| v == "true").unwrap_or(false) {
            if options.get("pref_crypt_cs").map(|s| s.is_empty()).unwrap_or(true) {
                let _ = sess.method_pref(ssh2::MethodType::CryptCs, "aes256-gcm@openssh.com,aes128-gcm@openssh.com,aes256-ctr,aes192-ctr,aes128-ctr");
            }
            if options.get("pref_crypt_sc").map(|s| s.is_empty()).unwrap_or(true) {
                let _ = sess.method_pref(ssh2::MethodType::CryptSc, "aes256-gcm@openssh.com,aes128-gcm@openssh.com,aes256-ctr,aes192-ctr,aes128-ctr");
            }
            if options.get("pref_kex").map(|s| s.is_empty()).unwrap_or(true) {
                let _ = sess.method_pref(ssh2::MethodType::Kex, "ecdh-sha2-nistp256,ecdh-sha2-nistp384,ecdh-sha2-nistp521,diffie-hellman-group-exchange-sha256");
            }
            if options.get("pref_mac_cs").map(|s| s.is_empty()).unwrap_or(true) {
                let _ = sess.method_pref(ssh2::MethodType::MacCs, "hmac-sha2-256-etm@openssh.com,hmac-sha2-512-etm@openssh.com,hmac-sha2-256,hmac-sha2-512");
            }
            if options.get("pref_mac_sc").map(|s| s.is_empty()).unwrap_or(true) {
                let _ = sess.method_pref(ssh2::MethodType::MacSc, "hmac-sha2-256-etm@openssh.com,hmac-sha2-512-etm@openssh.com,hmac-sha2-256,hmac-sha2-512");
            }
        }
    }
    sess.set_tcp_stream(tcp.try_clone().unwrap());
    sess.handshake().map_err(|e| format!("SSH Handshake failed: {}", e))?;
    sess.set_keepalive(false, 10);

    // Host Key Verification & TOFU checks
    let skip_host_key = credentials.options.as_ref()
        .and_then(|o| o.get("skip_host_key_verification"))
        .map(|v| v == "true")
        .unwrap_or(false);

    if !skip_host_key {
        let fingerprint = if let Some(hash) = sess.host_key_hash(ssh2::HashType::Sha256) {
            use base64::{prelude::BASE64_STANDARD, Engine};
            let b64 = BASE64_STANDARD.encode(hash);
            format!("SHA256:{}", b64.trim_end_matches('='))
        } else {
            return Err("Failed to calculate host key SHA256 fingerprint".to_string());
        };

        if let Ok(pool) = state.get_db().await {
            use sqlx::Row;
            let host_key_setting_key = format!("ssh_fingerprint:{}", credentials.host);
            let stored_fingerprint = sqlx::query("SELECT value FROM app_settings WHERE key = ?")
                .bind(&host_key_setting_key)
                .fetch_optional(&pool)
                .await
                .map(|r| r.map(|row| row.get::<String, _>("value")))
                .unwrap_or(None);

            if let Some(stored) = stored_fingerprint {
                if stored != fingerprint {
                    return Err(format!(
                        "HOST_KEY_MISMATCH: The host key fingerprint presented by the server does not match the stored key! Server presented: {}, Stored: {}. This could indicate a Man-in-the-Middle attack.",
                        fingerprint, stored
                    ));
                }
            } else {
                // Host Key Verification Required (TOFU)
                return Err(format!(
                    "HOST_KEY_VERIFICATION_REQUIRED:{}|{}",
                    credentials.host, fingerprint
                ));
            }
        }
    }

    let mut authenticated = false;
    let username = credentials.username.as_deref().unwrap_or("root");
    
    if let Some(ref options) = credentials.options {
        let pubkey_content = options.get("public_key").map(|s| s.as_str());
        let pubkey_path_str = options.get("public_key_path").map(|s| s.as_str());
        let private_key_content = options.get("private_key").map(|s| s.as_str());
        let private_key_path_str = options.get("private_key_path").map(|s| s.as_str());
        let passphrase = options.get("private_key_passphrase").map(|s| s.as_str());

        if private_key_content.is_some() || private_key_path_str.is_some() {
            authenticate_pubkey(
                &sess,
                username,
                pubkey_content,
                pubkey_path_str,
                private_key_content,
                private_key_path_str,
                passphrase,
            )?;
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

        // Try Keyboard-Interactive (MFA) Authentication
        let mfa_response = credentials.options.as_ref().and_then(|o| o.get("mfa_response")).cloned();
        
        let mut prompter = MfaPrompter {
            password: resolved_password.clone(),
            mfa_response: mfa_response.clone(),
            prompts_collected: Vec::new(),
        };
        
        let ki_res = sess.userauth_keyboard_interactive(username, &mut prompter);
        let prompts_collected = prompter.prompts_collected;

        if ki_res.is_ok() && sess.authenticated() {
            authenticated = true;
        } else if !prompts_collected.is_empty() && mfa_response.is_none() {
            // Prompt details exist but no MFA input was sent by user yet
            return Err(format!(
                "MFA_REQUIRED:{}|{}",
                credentials.host,
                prompts_collected.join(";;")
            ));
        }

        if !authenticated {
            if let Some(ref pass) = resolved_password {
                sess.userauth_password(username, pass)
                    .map_err(|e| format!("SSH password authentication failed: {}", e))?;
            } else {
                let _ = sess.userauth_agent(username);
            }
        }
    }

    if !sess.authenticated() {
        return Err("SSH Session authentication failed: Username or credentials rejected by host".to_string());
    }

    sess.set_keepalive(false, 10);

    // Open channel session
    let mut channel = sess.channel_session().map_err(|e| format!("Failed to open channel: {}", e))?;

    // Request agent forwarding if configured
    let forward_agent = credentials.options.as_ref()
        .and_then(|o| o.get("forward_agent"))
        .map(|v| v == "true")
        .unwrap_or(false);

    if forward_agent {
        let _ = channel.request_auth_agent_forwarding();
    }

    // Request X11 forwarding if configured
    let enable_x11 = credentials.options.as_ref()
        .and_then(|o| o.get("enable_x11"))
        .map(|v| v == "true")
        .unwrap_or(false);

    if enable_x11 {
        let raw_session = {
            let mut raw_guard = sess.raw();
            &mut *raw_guard as *mut _ as *mut std::ffi::c_void
        };
        let channel_clone = channel.clone();
        let mirror: ChannelMirror = unsafe { std::mem::transmute(channel_clone) };
        let raw_channel = mirror.channel_inner.raw;

        unsafe {
            let _ = libssh2_session_callback_set2(raw_session, 4, x11_callback as *mut std::ffi::c_void);
            let _ = libssh2_channel_x11_req_ex(raw_channel, 0, std::ptr::null(), std::ptr::null(), 0);
        }
    }

    // Request PTY
    channel.request_pty("xterm-256color", None, Some((cols, rows, 0, 0)))
        .map_err(|e| format!("Failed to request PTY: {}", e))?;

    // Start shell
    channel.shell().map_err(|e| format!("Failed to start shell: {}", e))?;

    // Set underlying session to non-blocking mode to support single-threaded PTY loop
    sess.set_blocking(false);

    let (input_tx, mut input_rx) = mpsc::channel::<Vec<u8>>(1024);
    let (cancel_tx, mut cancel_rx) = mpsc::channel::<()>(1);

    let stdout_cache = std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new()));
    let stdout_cache_clone = stdout_cache.clone();

    let pty_session = SshPtySession {
        session: Some(sess),
        tcp: Some(tcp),
        channel: Some(channel),
        serial: None,
        input_tx: input_tx.clone(),
        cancel_tx: Some(cancel_tx),
        is_collab_guest: false,
        guests: Some(std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new()))),
        guest_socket: None,
        parent_tab_id,
        stdout_cache: stdout_cache.clone(),
    };

    let session_arc = Arc::new(tokio::sync::Mutex::new(pty_session));

    let session_logging_enabled = credentials.options.as_ref()
        .and_then(|o| o.get("session_logging").map(|v| v == "true"))
        .unwrap_or(false);
    let session_log_path = credentials.options.as_ref()
        .and_then(|o| o.get("session_log_path").cloned());
    let session_log_strip_ansi = credentials.options.as_ref()
        .and_then(|o| o.get("session_log_mode").map(|v| v == "printable"))
        .unwrap_or(false);

    // Spawn unified non-blocking reader/writer task
    let app_handle_clone = app_handle.clone();
    let tab_id_clone = tab_id.clone();
    let session_arc_clone = session_arc.clone();
    let state_clone = state.inner().clone();
    
    tokio::task::spawn_blocking(move || {
        use std::io::{Read, Write};
        let mut buf = [0u8; 8192];
        let rt = tokio::runtime::Handle::current();
        loop {
            let mut active = false;

            // 1. Read from PTY channel
            let read_res = {
                let mut lock = rt.block_on(session_arc_clone.lock());
                if let Some(ref mut ch) = lock.channel {
                    ch.read(&mut buf)
                } else {
                    Err(std::io::Error::new(std::io::ErrorKind::Other, "Channel closed"))
                }
            };
            match read_res {
                Ok(0) => {
                    info!("SSH PTY reader EOF for tab {}", tab_id_clone);
                    break;
                }
                Ok(n) => {
                    let packet = buf[..n].to_vec();
                    let _ = app_handle_clone.emit(&format!("ssh-stdout:{}", tab_id_clone), packet.clone());
                    active = true;

                    if session_logging_enabled {
                        if let Some(ref path) = session_log_path {
                            write_session_log(path, &packet, session_log_strip_ansi);
                        }
                    }

                    // Append stdout to cache
                    {
                        let mut cache = rt.block_on(stdout_cache_clone.lock());
                        cache.extend_from_slice(&packet);
                        if cache.len() > 65536 {
                            let drain_size = cache.len() - 65536;
                            cache.drain(0..drain_size);
                        }
                    }

                    // Broadcast to connected guest peers if any
                    let guests_opt = {
                        let lock = rt.block_on(session_arc_clone.lock());
                        if let Some(ref parent_id) = lock.parent_tab_id {
                            let hosts = rt.block_on(state_clone.collab_hosts.read());
                            hosts.get(parent_id).map(|h| h.guests.clone())
                        } else {
                            let hosts = rt.block_on(state_clone.collab_hosts.read());
                            if let Some(h) = hosts.get(&tab_id_clone) {
                                Some(h.guests.clone())
                            } else {
                                lock.guests.clone()
                            }
                        }
                    };
                    if let Some(guests_mutex) = guests_opt {
                        let mut guests = rt.block_on(guests_mutex.lock());
                        let mut closed_indices = Vec::new();
                        for (idx, guest) in guests.iter_mut().enumerate() {
                            let msg = serde_json::json!({
                                "type": "stdout",
                                "pane_id": tab_id_clone,
                                "data": packet
                            });
                            let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                            msg_bytes.push(b'\n');

                            let write_res = rt.block_on(async {
                                use tokio::io::AsyncWriteExt;
                                guest.write_all(&msg_bytes).await?;
                                guest.flush().await
                            });
                            if write_res.is_err() {
                                closed_indices.push(idx);
                            }
                        }
                        for idx in closed_indices.into_iter().rev() {
                            guests.remove(idx);
                        }
                    }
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
                    let write_res = {
                        let mut lock = rt.block_on(session_arc_clone.lock());
                        if let Some(ref mut ch) = lock.channel {
                            ch.write(&data[written..])
                        } else {
                            Err(std::io::Error::new(std::io::ErrorKind::Other, "Channel closed"))
                        }
                    };
                    match write_res {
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
                let _ = {
                    let mut lock = rt.block_on(session_arc_clone.lock());
                    if let Some(ref mut ch) = lock.channel {
                        let _ = ch.flush();
                    }
                };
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
        
        let _ = {
            let mut lock = rt.block_on(session_arc_clone.lock());
            if let Some(ref mut ch) = lock.channel {
                let _ = ch.close();
                ch.wait_close()
            } else {
                Ok(())
            }
        };
        let _ = app_handle_clone.emit(&format!("ssh-closed:{}", tab_id_clone), ());
    });

    let mut pty_sessions = state.ssh_pty_sessions.write().await;
    pty_sessions.insert(tab_id, session_arc);

    Ok(())
}

#[tauri::command]
pub async fn start_local_pty_session(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    tab_id: String,
    cols: u32,
    rows: u32,
    parent_tab_id: Option<String>,
) -> Result<(), String> {
    info!("Starting Local PTY session for tab {} with size {}x{}", tab_id, cols, rows);

    let cols = if cols == 0 { 80 } else { cols };
    let rows = if rows == 0 { 24 } else { rows };

    use portable_pty::PtySystem;
    let pty_system = portable_pty::NativePtySystem::default();
    let pair = pty_system
        .openpty(portable_pty::PtySize {
            rows: rows as u16,
            cols: cols as u16,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY pair: {}", e))?;

    #[cfg(target_os = "windows")]
    let shell_cmd = "powershell.exe";
    #[cfg(not(target_os = "windows"))]
    let shell_cmd = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string());

    let cmd = portable_pty::CommandBuilder::new(&shell_cmd);
    let child = pair.slave.spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn local PTY shell (cmd: {}): {}", shell_cmd, e))?;

    let mut reader = pair.master.try_clone_reader()
        .map_err(|e| format!("Failed to clone master PTY reader: {}", e))?;
    let mut writer = pair.master.take_writer()
        .map_err(|e| format!("Failed to take master PTY writer: {}", e))?;

    let (input_tx, mut input_rx) = mpsc::channel::<Vec<u8>>(1024);
    let (cancel_tx, mut cancel_rx) = mpsc::channel::<()>(1);

    let stdout_cache = std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new()));

    // Reader thread
    let app_handle_clone = app_handle.clone();
    let tab_id_clone = tab_id.clone();
    let state_clone = state.inner().clone();
    let parent_id_clone = parent_tab_id.clone();
    let stdout_cache_clone_r = stdout_cache.clone();

    std::thread::spawn(move || {
        use std::io::Read;
        let mut buf = [0u8; 8192];
        let rt = tokio::runtime::Handle::current();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => {
                    info!("Local PTY stdout EOF for tab {}", tab_id_clone);
                    break;
                }
                Ok(n) => {
                    let packet = buf[..n].to_vec();
                    let _ = app_handle_clone.emit(&format!("local-stdout:{}", tab_id_clone), packet.clone());

                    // Append stdout to cache
                    {
                        let mut cache = rt.block_on(stdout_cache_clone_r.lock());
                        cache.extend_from_slice(&packet);
                        if cache.len() > 65536 {
                            let drain_size = cache.len() - 65536;
                            cache.drain(0..drain_size);
                        }
                    }

                    // Broadcast to connected guest peers if any
                    let guests_opt = {
                        let hosts = rt.block_on(state_clone.collab_hosts.read());
                        if let Some(ref parent_id) = parent_id_clone {
                            hosts.get(parent_id).map(|h| h.guests.clone())
                        } else {
                            hosts.get(&tab_id_clone).map(|h| h.guests.clone())
                        }
                    };
                    if let Some(guests_mutex) = guests_opt {
                        let mut guests = rt.block_on(guests_mutex.lock());
                        let msg = serde_json::json!({
                            "type": "stdout",
                            "pane_id": tab_id_clone,
                            "data": packet
                        });
                        let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                        msg_bytes.push(b'\n');

                        let mut closed_indices = Vec::new();
                        for (idx, guest) in guests.iter_mut().enumerate() {
                            use tokio::io::AsyncWriteExt;
                            if rt.block_on(guest.write_all(&msg_bytes)).is_err() || rt.block_on(guest.flush()).is_err() {
                                closed_indices.push(idx);
                            }
                        }
                        for idx in closed_indices.into_iter().rev() {
                            guests.remove(idx);
                        }
                    }
                }
                Err(e) => {
                    error!("Local PTY stdout read error for tab {}: {}", tab_id_clone, e);
                    break;
                }
            }
        }
        let _ = app_handle_clone.emit(&format!("local-closed:{}", tab_id_clone), ());
    });

    // Writer thread
    let tab_id_clone_w = tab_id.clone();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Handle::current();
        use std::io::Write;
        loop {
            let data_opt = rt.block_on(async {
                tokio::select! {
                    data = input_rx.recv() => data,
                    _ = cancel_rx.recv() => None,
                }
            });

            if let Some(data) = data_opt {
                if writer.write_all(&data).is_err() || writer.flush().is_err() {
                    break;
                }
            } else {
                break;
            }
        }
        info!("Local PTY writer thread exited for tab {}", tab_id_clone_w);
    });

    let pty_session = crate::state::LocalPtySession {
        master: pair.master,
        child,
        input_tx,
        cancel_tx: Some(cancel_tx),
        parent_tab_id: parent_tab_id.clone(),
        stdout_cache: stdout_cache.clone(),
    };

    let mut pty_sessions = state.local_pty_sessions.write().await;
    pty_sessions.insert(tab_id, Arc::new(tokio::sync::Mutex::new(pty_session)));

    Ok(())
}

#[tauri::command]
pub async fn write_ssh_input(
    state: State<'_, AppState>,
    tab_id: String,
    data: Vec<u8>,
) -> Result<(), String> {
    // Check if local session exists first
    {
        let local_sessions = state.local_pty_sessions.read().await;
        if let Some(sess_arc) = local_sessions.get(&tab_id) {
            let lock = sess_arc.lock().await;
            lock.input_tx.send(data).await
                .map_err(|e| format!("Failed to send data to local PTY writer: {}", e))?;
            return Ok(());
        }
    }

    let pty_sessions = state.ssh_pty_sessions.read().await;
    if let Some(sess_arc) = pty_sessions.get(&tab_id) {
        let lock = sess_arc.lock().await;
        if lock.is_collab_guest {
            if let Some(ref sock_mutex) = lock.guest_socket {
                let msg = serde_json::json!({
                    "type": "stdin",
                    "pane_id": tab_id,
                    "data": data
                });
                let mut msg_bytes = serde_json::to_vec(&msg).unwrap_or_default();
                msg_bytes.push(b'\n');
                let mut sock = sock_mutex.lock().await;
                use tokio::io::AsyncWriteExt;
                let _ = sock.write_all(&msg_bytes).await;
                let _ = sock.flush().await;
                return Ok(());
            }
        }
        lock.input_tx.send(data).await
            .map_err(|e| format!("Failed to send data to PTY writer loop: {}", e))?;
        Ok(())
    } else {
        Err(format!("PTY session for tab {} not found", tab_id))
    }
}

#[tauri::command]
pub async fn write_ssh_input_str(
    state: State<'_, AppState>,
    tab_id: String,
    text: String,
    encoding: String,
) -> Result<(), String> {
    let encoding_label = encoding.as_bytes();
    let enc = encoding_rs::Encoding::for_label(encoding_label)
        .ok_or_else(|| format!("Unsupported encoding: {}", encoding))?;
    
    let (bytes, _, _) = enc.encode(&text);
    let bytes_vec = bytes.into_owned();

    write_ssh_input(state, tab_id, bytes_vec).await
}

#[tauri::command]
pub async fn resize_ssh_pty(
    state: State<'_, AppState>,
    tab_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    // Check if local session exists first
    {
        let local_sessions = state.local_pty_sessions.read().await;
        if let Some(sess_arc) = local_sessions.get(&tab_id) {
            let lock = sess_arc.lock().await;
            lock.master.resize(portable_pty::PtySize {
                rows: rows as u16,
                cols: cols as u16,
                pixel_width: 0,
                pixel_height: 0,
            }).map_err(|e| format!("Failed to resize local PTY: {}", e))?;
            return Ok(());
        }
    }

    let pty_sessions = state.ssh_pty_sessions.read().await;
    if let Some(sess_arc) = pty_sessions.get(&tab_id) {
        let lock = sess_arc.lock().await;
        if let Some(ref ch_orig) = lock.channel {
            let mut ch = ch_orig.clone();
            tokio::task::spawn_blocking(move || {
                ch.request_pty_size(cols, rows, None, None)
                    .map_err(|e| format!("Failed to resize PTY: {}", e))
            }).await
              .map_err(|e| format!("Blocking task failed: {}", e))??;
        }
        Ok(())
    } else {
        Err(format!("PTY session for tab {} not found", tab_id))
    }
}

#[tauri::command]
pub async fn close_ssh_pty(
    state: State<'_, AppState>,
    tab_id: String,
) -> Result<(), String> {
    info!("Closing PTY session for tab {}", tab_id);
    
    // Check if local session exists first
    {
        let mut local_sessions = state.local_pty_sessions.write().await;
        if let Some(sess_arc) = local_sessions.remove(&tab_id) {
            let mut lock = sess_arc.lock().await;
            if let Some(cancel) = lock.cancel_tx.take() {
                let _ = cancel.try_send(());
            }
            let _ = lock.child.kill();
            return Ok(());
        }
    }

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

async fn run_nb<F, T>(mut f: F) -> Result<T, ssh2::Error>
where
    F: FnMut() -> Result<T, ssh2::Error>,
{
    loop {
        match f() {
            Ok(val) => return Ok(val),
            Err(e) => {
                if e.code() == ssh2::ErrorCode::Session(-37) { // LIBSSH2_ERROR_EAGAIN
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                    continue;
                }
                return Err(e);
            }
        }
    }
}

#[tauri::command]
pub async fn execute_command_on_pty_session(
    state: State<'_, AppState>,
    tab_id: String,
    command: String,
) -> Result<String, String> {
    let log_path = "d:\\personalproj\\filepilot-shell\\suggestions_debug.log";
    let pty_sessions = state.ssh_pty_sessions.read().await;
    let sess_arc = match pty_sessions.get(&tab_id) {
        Some(s) => s,
        None => {
            let err = format!("Active PTY session not found for tab {}", tab_id);
            let _ = std::fs::OpenOptions::new().create(true).append(true).open(log_path).and_then(|mut f| {
                use std::io::Write;
                writeln!(f, "[{:?}] ERROR: {}", std::time::SystemTime::now(), err)
            });
            return Err(err);
        }
    };

    let lock = sess_arc.lock().await;
    
    let ssh_sess = match &lock.session {
        Some(s) => s,
        None => return Err("Local or guest session does not support background command execution".to_string()),
    };

    let mut channel = match run_nb(|| ssh_sess.channel_session()).await {
        Ok(c) => c,
        Err(e) => {
            let err = format!("Failed to open SSH channel on PTY session: {}", e);
            let _ = std::fs::OpenOptions::new().create(true).append(true).open(log_path).and_then(|mut f| {
                use std::io::Write;
                writeln!(f, "[{:?}] ERROR: {}", std::time::SystemTime::now(), err)
            });
            return Err(err);
        }
    };
        
    if let Err(e) = run_nb(|| channel.exec(&command)).await {
        let err = format!("Failed to execute command on PTY session: {}", e);
        let _ = std::fs::OpenOptions::new().create(true).append(true).open(log_path).and_then(|mut f| {
            use std::io::Write;
            writeln!(f, "[{:?}] ERROR: {}", std::time::SystemTime::now(), err)
        });
        return Err(err);
    }

    use std::io::Read;
    let mut output = String::new();
    let mut buf = [0u8; 4096];
    loop {
        match channel.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                output.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            Err(e) => {
                if e.kind() == std::io::ErrorKind::WouldBlock {
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                    continue;
                }
                let err = format!("Failed to read stdout from command: {}", e);
                let _ = std::fs::OpenOptions::new().create(true).append(true).open(log_path).and_then(|mut f| {
                    use std::io::Write;
                    writeln!(f, "[{:?}] ERROR: {}", std::time::SystemTime::now(), err)
                });
                return Err(err);
            }
        }
    }

    let mut err_output = String::new();
    let mut err_channel = channel.stderr();
    loop {
        match err_channel.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                err_output.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            Err(e) => {
                if e.kind() == std::io::ErrorKind::WouldBlock {
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                    continue;
                }
                let err = format!("Failed to read stderr from command: {}", e);
                let _ = std::fs::OpenOptions::new().create(true).append(true).open(log_path).and_then(|mut f| {
                    use std::io::Write;
                    writeln!(f, "[{:?}] ERROR: {}", std::time::SystemTime::now(), err)
                });
                return Err(err);
            }
        }
    }

    let _ = run_nb(|| channel.wait_close()).await;
    let exit_status = channel.exit_status().unwrap_or(0);

    let _ = std::fs::OpenOptions::new().create(true).append(true).open(log_path).and_then(|mut f| {
        use std::io::Write;
        writeln!(
            f,
            "[{:?}] cmd='{}' exit={} stdout='{}' stderr='{}'",
            std::time::SystemTime::now(),
            command,
            exit_status,
            output.trim().replace('\n', " | "),
            err_output.trim().replace('\n', " | ")
        )
    });

    if exit_status != 0 {
        let err_msg = if !err_output.is_empty() {
            err_output
        } else if !output.is_empty() {
            output
        } else {
            format!("Command exited with status {}", exit_status)
        };
        return Err(format!("Command execution failed: {}", err_msg.trim()));
    }

    Ok(output)
}

#[tauri::command]
pub async fn upload_file_via_pty_session(
    state: State<'_, AppState>,
    tab_id: String,
    local_path: String,
    remote_path: String,
) -> Result<(), String> {
    info!("SFTP Upload via PTY session: {} -> {}", local_path, remote_path);
    let pty_sessions = state.ssh_pty_sessions.read().await;
    let sess_arc = pty_sessions.get(&tab_id)
        .ok_or_else(|| format!("Active PTY session not found for tab {}", tab_id))?
        .clone();

    let lock = sess_arc.lock().await;
    
    let ssh_sess = match &lock.session {
        Some(s) => s,
        None => return Err("Local or guest session does not support SFTP upload".to_string()),
    };

    let sftp = run_nb(|| ssh_sess.sftp())
        .await
        .map_err(|e| format!("SFTP initialization failed: {}", e))?;

    let remote_path_buf = std::path::Path::new(&remote_path);
    let mut remote_file = run_nb(|| sftp.create(remote_path_buf))
        .await
        .map_err(|e| format!("Failed to create remote file at {}: {}", remote_path, e))?;

    let mut local_file = std::fs::File::open(&local_path)
        .map_err(|e| format!("Failed to open local file {}: {}", local_path, e))?;

    let mut buf = [0u8; 32768];
    loop {
        use std::io::Read;
        let n = local_file.read(&mut buf)
            .map_err(|e| format!("Failed to read local file: {}", e))?;
        if n == 0 {
            break;
        }
        
        let mut written = 0;
        while written < n {
            use std::io::Write;
            match remote_file.write(&buf[written..n]) {
                Ok(bytes) => {
                    written += bytes;
                }
                Err(e) => {
                    if e.kind() == std::io::ErrorKind::WouldBlock {
                        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                        continue;
                    }
                    return Err(format!("Failed to write to remote file: {}", e));
                }
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn append_to_transcript(pane_id: String, text: String) -> Result<(), String> {
    use std::io::Write;
    let dir = std::path::Path::new("transcripts");
    if !dir.exists() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("Failed to create transcripts directory: {}", e))?;
    }
    let file_path = dir.join(format!("session_{}.log", pane_id));
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file_path)
        .map_err(|e| format!("Failed to open transcript file: {}", e))?;
    file.write_all(text.as_bytes())
        .map_err(|e| format!("Failed to write to transcript file: {}", e))?;
    Ok(())
}

fn parse_telnet_input(data: &[u8], write_back: &mut Vec<u8>) -> Vec<u8> {
    let mut clean = Vec::with_capacity(data.len());
    let mut i = 0;
    while i < data.len() {
        if data[i] == 255 { // IAC
            if i + 1 < data.len() {
                let cmd = data[i+1];
                match cmd {
                    251 | 252 | 253 | 254 => { // WILL, WONT, DO, DONT
                        if i + 2 < data.len() {
                            let option = data[i+2];
                            let reply_cmd = match cmd {
                                251 => 254, // WILL -> DONT
                                253 => 252, // DO -> WONT
                                _ => 0,
                            };
                            if reply_cmd != 0 {
                                write_back.extend_from_slice(&[255, reply_cmd, option]);
                            }
                            i += 3;
                        } else {
                            i += 2;
                        }
                    }
                    250 => { // SB
                        let mut found_se = false;
                        for j in (i+2)..data.len() {
                            if data[j] == 240 && data[j-1] == 255 {
                                i = j + 1;
                                found_se = true;
                                break;
                            }
                        }
                        if !found_se {
                            break;
                        }
                    }
                    _ => {
                        i += 2;
                    }
                }
            } else {
                i += 1;
            }
        } else {
            clean.push(data[i]);
            i += 1;
        }
    }
    clean
}

#[tauri::command]
pub async fn list_serial_ports() -> Result<Vec<String>, String> {
    let ports = serialport::available_ports()
        .map_err(|e| format!("Failed to list serial ports: {}", e))?;
    Ok(ports.into_iter().map(|p| p.port_name).collect())
}

#[tauri::command]
pub async fn select_log_file() -> Result<Option<String>, String> {
    let file_path = rfd::FileDialog::new()
        .add_filter("Log Files", &["log", "txt"])
        .set_file_name("session.log")
        .save_file();
    Ok(file_path.map(|p| p.to_string_lossy().to_string()))
}

fn strip_ansi_codes(data: &[u8]) -> Vec<u8> {
    let mut clean = Vec::with_capacity(data.len());
    let mut in_esc = false;
    let mut in_csi = false;
    let mut i = 0;
    while i < data.len() {
        let b = data[i];
        if in_esc {
            if b == b'[' {
                in_csi = true;
                in_esc = false;
            } else {
                in_esc = false;
            }
        } else if in_csi {
            if (0x40..=0x7e).contains(&b) {
                in_csi = false;
            }
        } else if b == 0x1b {
            in_esc = true;
        } else {
            clean.push(b);
        }
        i += 1;
    }
    clean
}

fn write_session_log(log_path: &str, data: &[u8], strip_ansi: bool) {
    use std::io::Write;
    let bytes_to_write = if strip_ansi {
        strip_ansi_codes(data)
    } else {
        data.to_vec()
    };
    if !bytes_to_write.is_empty() {
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_path)
        {
            let _ = file.write_all(&bytes_to_write);
        }
    }
}

fn authenticate_pubkey(
    sess: &ssh2::Session,
    username: &str,
    pubkey_content: Option<&str>,
    pubkey_path_str: Option<&str>,
    private_key_content: Option<&str>,
    private_key_path_str: Option<&str>,
    passphrase: Option<&str>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let pubkey_temp_file = if let Some(content) = pubkey_content {
            let temp_dir = std::env::temp_dir();
            let path = temp_dir.join(format!("filepilot_temp_ssh_pubkey_{}.pub", uuid::Uuid::new_v4()));
            if std::fs::write(&path, content).is_ok() {
                Some(path)
            } else {
                None
            }
        } else {
            None
        };

        let pubkey_path = pubkey_temp_file.as_ref()
            .map(|p| p.as_path())
            .or_else(|| pubkey_path_str.map(|s| std::path::Path::new(s)));

        if let Some(key_content) = private_key_content {
            let temp_dir = std::env::temp_dir();
            let temp_key_path = temp_dir.join(format!("filepilot_temp_ssh_key_{}.pem", uuid::Uuid::new_v4()));
            if std::fs::write(&temp_key_path, key_content).is_ok() {
                let res = sess.userauth_pubkey_file(username, pubkey_path, &temp_key_path, passphrase);
                let _ = std::fs::remove_file(&temp_key_path);
                if let Some(ref path) = pubkey_temp_file {
                    let _ = std::fs::remove_file(path);
                }
                res.map_err(|e| format!("SSH private key authentication failed: {}", e))
            } else {
                if let Some(ref path) = pubkey_temp_file {
                    let _ = std::fs::remove_file(path);
                }
                Err("Failed to write temporary private key for authentication".to_string())
            }
        } else if let Some(key_path) = private_key_path_str {
            let path = std::path::Path::new(key_path);
            let res = sess.userauth_pubkey_file(username, pubkey_path, path, passphrase);
            if let Some(ref path) = pubkey_temp_file {
                let _ = std::fs::remove_file(path);
            }
            res.map_err(|e| format!("SSH private key file authentication failed: {}", e))
        } else {
            if let Some(ref path) = pubkey_temp_file {
                let _ = std::fs::remove_file(path);
            }
            Err("No SSH private key provided".to_string())
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let private_key = if let Some(content) = private_key_content {
            content.to_string()
        } else if let Some(path_str) = private_key_path_str {
            std::fs::read_to_string(path_str)
                .map_err(|e| format!("Failed to read SSH private key file: {}", e))?
        } else {
            return Err("No SSH private key provided".to_string());
        };

        let pubkey = if let Some(content) = pubkey_content {
            Some(content.to_string())
        } else if let Some(path_str) = pubkey_path_str {
            std::fs::read_to_string(path_str).ok()
        } else {
            None
        };

        sess.userauth_pubkey_memory(
            username,
            pubkey.as_deref(),
            &private_key,
            passphrase,
        )
        .map_err(|e| format!("SSH key/certificate authentication failed: {}", e))
    }
}

#[tauri::command]
pub async fn get_pty_session_history(state: tauri::State<'_, AppState>, tab_id: String) -> Result<Vec<u8>, String> {
    {
        let local_sessions = state.local_pty_sessions.read().await;
        if let Some(sess_arc) = local_sessions.get(&tab_id) {
            let lock = sess_arc.lock().await;
            let cache = lock.stdout_cache.lock().await;
            return Ok(cache.clone());
        }
    }
    {
        let pty_sessions = state.ssh_pty_sessions.read().await;
        if let Some(sess_arc) = pty_sessions.get(&tab_id) {
            let lock = sess_arc.lock().await;
            let cache = lock.stdout_cache.lock().await;
            return Ok(cache.clone());
        }
    }
    Err(format!("PTY session {} not found", tab_id))
}


