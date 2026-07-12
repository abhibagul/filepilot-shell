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

pub(crate) fn perform_socks5_handshake_sync(
    socket: &mut TcpStream,
    target_host: &str,
    target_port: u16,
) -> Result<(), String> {
    use std::io::{Read, Write};
    
    // 1. Send SOCKS5 greeting
    socket.write_all(&[0x05, 0x01, 0x00]).map_err(|e| format!("Proxy greeting write failed: {}", e))?;
    
    // 2. Read greeting response
    let mut resp = [0u8; 2];
    socket.read_exact(&mut resp).map_err(|e| format!("Proxy greeting response read failed: {}", e))?;
    if resp[0] != 0x05 || resp[1] != 0x00 {
        return Err("SOCKS5 proxy refused greeting or requires authentication".to_string());
    }
    
    // 3. Send connection request
    let host_bytes = target_host.as_bytes();
    let host_len = host_bytes.len();
    if host_len > 255 {
        return Err("Hostname too long for SOCKS5".to_string());
    }
    
    let mut req = Vec::new();
    req.extend_from_slice(&[0x05, 0x01, 0x00, 0x03]); // Version 5, Connect command, Reserved, Domain name type
    req.push(host_len as u8);
    req.extend_from_slice(host_bytes);
    req.extend_from_slice(&target_port.to_be_bytes());
    
    socket.write_all(&req).map_err(|e| format!("Proxy connect request write failed: {}", e))?;
    
    // 4. Read response
    let mut header = [0u8; 4];
    socket.read_exact(&mut header).map_err(|e| format!("Proxy connect response read failed: {}", e))?;
    if header[0] != 0x05 || header[1] != 0x00 {
        return Err(format!("SOCKS5 proxy connection failed: status code {}", header[1]));
    }
    
    // Read and discard address details
    match header[3] {
        0x01 => {
            let mut ip = [0u8; 4];
            socket.read_exact(&mut ip).map_err(|e| e.to_string())?;
        }
        0x03 => {
            let len = {
                let mut l = [0u8; 1];
                socket.read_exact(&mut l).map_err(|e| e.to_string())?;
                l[0] as usize
            };
            let mut domain = vec![0u8; len];
            socket.read_exact(&mut domain).map_err(|e| e.to_string())?;
        }
        0x04 => {
            let mut ip = [0u8; 16];
            socket.read_exact(&mut ip).map_err(|e| e.to_string())?;
        }
        _ => return Err("Unknown SOCKS5 address type".to_string()),
    }
    
    // Read and discard port
    let mut port = [0u8; 2];
    socket.read_exact(&mut port).map_err(|e| e.to_string())?;
    
    Ok(())
}

pub(crate) fn perform_socks4_handshake_sync(
    socket: &mut TcpStream,
    target_host: &str,
    target_port: u16,
) -> Result<(), String> {
    use std::io::{Read, Write};
    
    let mut req = Vec::new();
    req.push(0x04); // Version 4
    req.push(0x01); // Connect command
    req.extend_from_slice(&target_port.to_be_bytes()); // Destination Port
    
    let parsed_ip: Option<std::net::Ipv4Addr> = target_host.parse().ok();
    if let Some(ipv4) = parsed_ip {
        req.extend_from_slice(&ipv4.octets()); // Destination IP
        req.push(0x00); // Empty user ID, NUL-terminated
    } else {
        // SOCKS4a extension for domain names
        req.extend_from_slice(&[0x00, 0x00, 0x00, 0x01]); // Fake IP (0.0.0.x where x != 0)
        req.push(0x00); // Empty user ID, NUL-terminated
        req.extend_from_slice(target_host.as_bytes()); // Domain name
        req.push(0x00); // NUL-terminated domain name
    }
    
    socket.write_all(&req).map_err(|e| format!("SOCKS4 proxy write failed: {}", e))?;
    socket.flush().map_err(|e| format!("SOCKS4 proxy flush failed: {}", e))?;
    
    let mut resp = [0u8; 8];
    socket.read_exact(&mut resp).map_err(|e| format!("SOCKS4 proxy read failed: {}", e))?;
    
    if resp[0] != 0x00 {
        return Err(format!("SOCKS4 proxy invalid response version: {}", resp[0]));
    }
    if resp[1] != 0x5A {
        let status_desc = match resp[1] {
            0x5B => "request rejected or failed".to_string(),
            0x5C => "request rejected because SOCKS server cannot connect to identd on the client".to_string(),
            0x5D => "request rejected because the client program and identd report different user-ids".to_string(),
            code => format!("unknown status code {}", code),
        };
        return Err(format!("SOCKS4 proxy connection rejected: {}", status_desc));
    }
    
    Ok(())
}

pub(crate) fn perform_http_connect_handshake_sync(
    socket: &mut TcpStream,
    target_host: &str,
    target_port: u16,
) -> Result<(), String> {
    use std::io::{Read, Write};
    let req = format!(
        "CONNECT {}:{} HTTP/1.1\r\nHost: {}:{}\r\nConnection: keep-alive\r\n\r\n",
        target_host, target_port, target_host, target_port
    );
    socket.write_all(req.as_bytes()).map_err(|e| format!("Proxy HTTP CONNECT request failed: {}", e))?;
    
    let mut buf = [0u8; 1024];
    let mut read_bytes = 0;
    loop {
        let mut byte = [0u8; 1];
        socket.read_exact(&mut byte).map_err(|e| format!("Proxy HTTP CONNECT response read failed: {}", e))?;
        buf[read_bytes] = byte[0];
        read_bytes += 1;
        if read_bytes >= 4 && &buf[read_bytes-4..read_bytes] == b"\r\n\r\n" {
            break;
        }
        if read_bytes >= 1024 {
            return Err("HTTP CONNECT response header too long".to_string());
        }
    }
    let resp_str = String::from_utf8_lossy(&buf[..read_bytes]);
    if !resp_str.contains("200 Connection established") && !resp_str.contains("200 OK") && !resp_str.contains(" 200 ") {
        return Err(format!("HTTP CONNECT proxy refused connection: {}", resp_str.split("\r\n").next().unwrap_or("")));
    }
    Ok(())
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

    let tcp = if let Some(ref bh) = bastion_host {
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

#[tauri::command]
pub async fn save_host_key(
    state: tauri::State<'_, AppState>,
    host: String,
    fingerprint: String,
) -> Result<(), String> {
    let pool = state.get_db().await?;
    let key = format!("ssh_fingerprint:{}", host);
    sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)")
        .bind(key)
        .bind(fingerprint)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) struct MfaPrompter {
    pub(crate) password: Option<String>,
    pub(crate) mfa_response: Option<String>,
    pub(crate) prompts_collected: Vec<String>,
}

impl ssh2::KeyboardInteractivePrompt for MfaPrompter {
    fn prompt<'a>(
        &mut self,
        _username: &str,
        _instructions: &str,
        prompts: &[ssh2::Prompt<'a>],
    ) -> Vec<String> {
        let mut responses = Vec::new();
        for p in prompts {
            self.prompts_collected.push(p.text.to_string());
            let text_lower = p.text.to_lowercase();
            if text_lower.contains("password") {
                if let Some(ref pass) = self.password {
                    responses.push(pass.clone());
                    continue;
                }
            }
            if text_lower.contains("verification") || text_lower.contains("code") || text_lower.contains("one-time") || text_lower.contains("otp") || text_lower.contains("mfa") || text_lower.contains("duo") {
                if let Some(ref mfa) = self.mfa_response {
                    responses.push(mfa.clone());
                    continue;
                }
            }
            responses.push(String::new());
        }
        responses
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
