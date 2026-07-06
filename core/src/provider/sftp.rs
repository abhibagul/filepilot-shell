use async_trait::async_trait;
use russh::client;
use ssh_key::public::PublicKey;
use russh_sftp::client::SftpSession;
use std::sync::Arc;
use tokio::sync::Mutex;
use tracing::{debug, info, instrument, warn};

use super::{
    ConnectionConfig, EntryType, Protocol, ProviderCapabilities, ProviderError, ReadStream,
    RemoteEntry, TransferProvider, WriteStream,
};

/// SFTP provider using russh (pure-Rust async SSH/SFTP).
pub struct SftpProvider {
    session: Option<Arc<Mutex<client::Handle<SshHandler>>>>,
    bastion_session: Option<Arc<Mutex<client::Handle<SshHandler>>>>,
    sftp: Option<Arc<SftpSession>>,
    tunnel_shutdown: Option<tokio::sync::oneshot::Sender<()>>,
}

impl SftpProvider {
    pub fn new() -> Self {
        Self {
            session: None,
            bastion_session: None,
            sftp: None,
            tunnel_shutdown: None,
        }
    }

    fn sftp(&self) -> Result<&Arc<SftpSession>, ProviderError> {
        self.sftp.as_ref().ok_or(ProviderError::NotConnected)
    }
}

impl Default for SftpProvider {
    fn default() -> Self {
        Self::new()
    }
}

/// Handler for SSH client events (host key verification, etc.)
struct SshHandler;

#[async_trait]
impl client::Handler for SshHandler {
    type Error = russh::Error;

    /// Called when the server presents its host key.
    /// TODO: Implement known-hosts verification instead of accepting all keys.
    async fn check_server_key(
        &mut self,
        _server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        warn!("Accepting server key without verification (TODO: implement known-hosts)");
        Ok(true)
    }
}

#[async_trait]
impl TransferProvider for SftpProvider {
    fn name(&self) -> &str {
        "SFTP"
    }

    fn protocol(&self) -> Protocol {
        Protocol::Sftp
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            can_resume: true,
            can_rename: true,
            can_chmod: true,
            can_symlink: true,
            can_set_modified: true,
            can_server_side_copy: false,
            max_parallel: Some(10),
        }
    }

    #[instrument(skip(self, config), fields(host = %config.host, port = config.effective_port()))]
    async fn connect(&mut self, config: &ConnectionConfig) -> Result<(), ProviderError> {
        let port = config.effective_port();
        let host = &config.host;

        info!("Connecting to {}:{} via SFTP", host, port);

        // Check proxy config in options
        let mut target_host = host.clone();
        let mut target_port = port;
        let mut tunnel_shutdown = None;

        if let Some(proxy_type_str) = config.options.get("proxy_type") {
            if let Some(proxy_host) = config.options.get("proxy_host") {
                if let Some(proxy_port_str) = config.options.get("proxy_port") {
                    if let Ok(proxy_port) = proxy_port_str.parse::<u16>() {
                        let proxy_type = match proxy_type_str.to_lowercase().as_str() {
                            "socks5" => Some(super::proxy::ProxyType::Socks5),
                            "http" => Some(super::proxy::ProxyType::Http),
                            _ => None,
                        };
                        if let Some(p_type) = proxy_type {
                            let p_config = super::proxy::ProxyConfig {
                                proxy_type: p_type,
                                proxy_host: proxy_host.clone(),
                                proxy_port,
                            };
                            let (local_addr, shutdown_tx) = super::proxy::start_proxy_tunnel(
                                p_config,
                                host.clone(),
                                port,
                            )
                            .await
                            .map_err(|e| ProviderError::ConnectionFailed(format!("Start proxy tunnel: {}", e)))?;

                            info!("Proxy tunnel started. Forwarding local {} -> remote {}:{}", local_addr, host, port);
                            target_host = local_addr.ip().to_string();
                            target_port = local_addr.port();
                            tunnel_shutdown = Some(shutdown_tx);
                        }
                    }
                }
            }
        }

        // Build SSH client config
        let ssh_config = client::Config {
            ..Default::default()
        };

        let mut bastion_session_handle = None;
        let mut target_stream = None;

        if let Some(jump_host) = config.options.get("jump_host") {
            let jump_port: u16 = config.options.get("jump_port")
                .and_then(|p| p.parse().ok())
                .unwrap_or(22);
            let jump_username = config.options.get("jump_username")
                .map(|u| u.as_str())
                .unwrap_or("root");
            let jump_auth_mode = config.options.get("jump_auth_mode")
                .map(|m| m.as_str())
                .unwrap_or("password");

            info!("Connecting to Bastion Jump Host {}:{} as user {}", jump_host, jump_port, jump_username);

            let bastion_ssh_config = client::Config {
                ..Default::default()
            };

            let mut bastion_session = client::connect(
                Arc::new(bastion_ssh_config),
                (jump_host.as_str(), jump_port),
                SshHandler
            )
            .await
            .map_err(|e| ProviderError::ConnectionFailed(format!("Bastion Host connect: {}", e)))?;

            // Authenticate Bastion Session
            let mut bastion_authenticated = false;
            
            if jump_auth_mode == "keypair" {
                if let Some(jump_key_data) = config.options.get("jump_private_key") {
                    let private_key = ssh_key::PrivateKey::from_openssh(jump_key_data)
                        .map_err(|e| ProviderError::AuthenticationFailed(format!("Parse bastion key: {}", e)))?;
                    
                    let key_with_alg = russh::keys::key::PrivateKeyWithHashAlg::new(Arc::new(private_key), None)
                        .map_err(|e| ProviderError::AuthenticationFailed(format!("Bastion key alg wrap: {}", e)))?;

                    bastion_authenticated = bastion_session
                        .authenticate_publickey(jump_username, key_with_alg)
                        .await
                        .map_err(|e| ProviderError::AuthenticationFailed(format!("Bastion key auth: {}", e)))?;
                }
            } else {
                if let Some(jump_password) = config.options.get("jump_password") {
                    bastion_authenticated = bastion_session
                        .authenticate_password(jump_username, jump_password)
                        .await
                        .map_err(|e| ProviderError::AuthenticationFailed(format!("Bastion password auth: {}", e)))?;
                }
            }

            if !bastion_authenticated {
                return Err(ProviderError::AuthenticationFailed(
                    "Bastion Host authentication rejected by gateway".into()
                ));
            }

            info!("Bastion Host authenticated. Tunneling TCP stream to target destination {}:{}", target_host, target_port);

            // Open direct-tcpip channel
            let channel = bastion_session
                .channel_open_direct_tcpip(&target_host, target_port as u32, "127.0.0.1", 0u32)
                .await
                .map_err(|e| ProviderError::ConnectionFailed(format!("Failed to open Bastion direct-tcpip channel: {}", e)))?;

            target_stream = Some(channel.into_stream());
            bastion_session_handle = Some(Arc::new(Mutex::new(bastion_session)));
        }

        // Connect to the SSH server (either over target_stream tunnel or directly)
        let mut session = if let Some(stream) = target_stream {
            client::connect_stream(Arc::new(ssh_config), stream, SshHandler)
                .await
                .map_err(|e| ProviderError::ConnectionFailed(format!("SSH target connect via Bastion: {}", e)))?
        } else {
            client::connect(Arc::new(ssh_config), (target_host.as_str(), target_port), SshHandler)
                .await
                .map_err(|e| ProviderError::ConnectionFailed(format!("SSH connect: {}", e)))?
        };

        // Authenticate
        let username = config
            .username
            .as_deref()
            .unwrap_or("root");

        let mut authenticated = false;

        let mut key_data_opt = None;

        // Try key-based authentication
        if let Some(key_content) = config.options.get("private_key") {
            key_data_opt = Some(key_content.clone());
        } else if let Some(key_path) = config.options.get("private_key_path") {
            let key_data = std::fs::read_to_string(key_path)
                .map_err(|e| ProviderError::AuthenticationFailed(format!("Read key file ({}): {}", key_path, e)))?;
            key_data_opt = Some(key_data);
        }

        if let Some(key_data) = key_data_opt {
            let passphrase = config.options.get("private_key_passphrase").map(|s| s.as_str());
            
            let mut private_key = ssh_key::PrivateKey::from_openssh(&key_data)
                .map_err(|e| ProviderError::AuthenticationFailed(format!("Parse key: {}", e)))?;
            
            if private_key.is_encrypted() {
                if let Some(pass) = passphrase {
                    private_key = private_key.decrypt(pass)
                        .map_err(|e| ProviderError::AuthenticationFailed(format!("Decrypt key: {}", e)))?;
                } else {
                    return Err(ProviderError::AuthenticationFailed(
                        "Private key is encrypted but no passphrase was provided".into(),
                    ));
                }
            }
            
            let key_with_alg = russh::keys::key::PrivateKeyWithHashAlg::new(Arc::new(private_key), None)
                .map_err(|e| ProviderError::AuthenticationFailed(format!("Key alg wrap: {}", e)))?;

            authenticated = session
                .authenticate_publickey(username, key_with_alg)
                .await
                .map_err(|e| ProviderError::AuthenticationFailed(format!("Key auth: {}", e)))?;
            
            if !authenticated {
                return Err(ProviderError::AuthenticationFailed(
                    "Key authentication rejected by server".into(),
                ));
            }
        }

        // If not authenticated via key, try password auth
        if !authenticated {
            if let Some(credential_id) = &config.credential_id {
                let auth_res = session
                    .authenticate_password(username, credential_id)
                    .await
                    .map_err(|e| {
                        ProviderError::AuthenticationFailed(format!("Password auth: {}", e))
                    })?;
                if !auth_res {
                    return Err(ProviderError::AuthenticationFailed(
                        "Password authentication rejected".into(),
                    ));
                }
                authenticated = true;
            }
        }

        if !authenticated {
            // Try none auth (some servers allow it, or we need a key)
            let auth_res = session
                .authenticate_password(username, "")
                .await
                .map_err(|e| {
                    ProviderError::AuthenticationFailed(format!("Auth failed: {}", e))
                })?;

            if !auth_res {
                return Err(ProviderError::AuthenticationFailed(
                    "No credentials provided and none-auth rejected".into(),
                ));
            }
        }

        // Open SFTP subsystem
        let channel = session
            .channel_open_session()
            .await
            .map_err(|e| ProviderError::ConnectionFailed(format!("Open channel: {}", e)))?;

        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| ProviderError::ConnectionFailed(format!("Request SFTP subsystem: {}", e)))?;

        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| ProviderError::ConnectionFailed(format!("SFTP session: {}", e)))?;
        let sftp_arc = Arc::new(sftp);

        self.session = Some(Arc::new(Mutex::new(session)));
        self.bastion_session = bastion_session_handle;
        self.sftp = Some(sftp_arc.clone());
        self.tunnel_shutdown = tunnel_shutdown;

        // Spawn keepalive background loop (every 30 seconds)
        let sftp_clone = sftp_arc.clone();
        tokio::spawn(async move {
            debug!("Starting SFTP keep-alive loop...");
            loop {
                tokio::time::sleep(tokio::time::Duration::from_secs(30)).await;
                // Perform a lightweight SFTP operation to prevent idle timeout
                if let Err(e) = sftp_clone.canonicalize(".").await {
                    debug!("SFTP keep-alive loop terminated (connection closed): {}", e);
                    break;
                }
                debug!("SFTP keep-alive packet sent successfully");
            }
        });

        info!("SFTP connection established");
        Ok(())
    }

    async fn disconnect(&mut self) -> Result<(), ProviderError> {
        self.sftp = None;
        if let Some(session) = self.session.take() {
            let session = session.lock().await;
            let _ = session
                .disconnect(russh::Disconnect::ByApplication, "bye", "en")
                .await;
        }
        if let Some(bastion) = self.bastion_session.take() {
            let bastion = bastion.lock().await;
            let _ = bastion
                .disconnect(russh::Disconnect::ByApplication, "bye", "en")
                .await;
        }
        if let Some(shutdown) = self.tunnel_shutdown.take() {
            let _ = shutdown.send(());
        }
        info!("SFTP connection closed");
        Ok(())
    }

    async fn is_connected(&self) -> bool {
        self.sftp.is_some()
    }

    #[instrument(skip(self), level = "debug")]
    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, ProviderError> {
        let sftp = self.sftp()?;

        let resolved_path = if path.is_empty() || path == "." {
            let canon = sftp.canonicalize(".").await
                .map_err(|e| ProviderError::Protocol(format!("canonicalize: {}", e)))?;
            canon
        } else {
            path.to_string()
        };

        let dir_entries = sftp
            .read_dir(&resolved_path)
            .await
            .map_err(|e| ProviderError::Protocol(format!("read_dir: {}", e)))?;

        let mut entries = Vec::new();

        for item in dir_entries {
            let name = item.file_name();

            // Skip . and ..
            if name == "." || name == ".." {
                continue;
            }

            let full_path = if resolved_path.ends_with('/') {
                format!("{}{}", resolved_path, name)
            } else {
                format!("{}/{}", resolved_path, name)
            };

            let attrs = &item.metadata();

            let entry_type = if attrs.is_dir() {
                EntryType::Directory
            } else if attrs.is_symlink() {
                EntryType::Symlink
            } else {
                EntryType::File
            };

            let size = attrs.size;

            let modified = attrs.modified().ok().map(|sys_time| {
                chrono::DateTime::<chrono::Utc>::from(sys_time)
            });

            entries.push(RemoteEntry {
                name,
                path: full_path,
                entry_type,
                size,
                modified,
                permissions: match attrs.permissions {
                    Some(p) => Some(format_unix_permissions(p, attrs.is_dir(), attrs.is_symlink())),
                    None => Some(if attrs.is_dir() {
                        "drwxr-xr-x".to_string()
                    } else if attrs.is_symlink() {
                        "lrwxrwxrwx".to_string()
                    } else {
                        "-rw-r--r--".to_string()
                    }),
                },
                owner: attrs.uid.map(|u| u.to_string()),
            });
        }

        // Sort: directories first, then alphabetically
        entries.sort_by(|a, b| {
            let type_order = |e: &RemoteEntry| match e.entry_type {
                EntryType::Directory => 0,
                _ => 1,
            };
            type_order(a)
                .cmp(&type_order(b))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });

        debug!("Listed {} entries in {}", entries.len(), path);
        Ok(entries)
    }

    async fn mkdir(&self, path: &str, recursive: bool) -> Result<(), ProviderError> {
        let sftp = self.sftp()?;

        if recursive {
            let starts_with_slash = path.starts_with('/');
            let mut current = if starts_with_slash { "/" } else { "" }.to_string();
            
            let mut first = true;
            let components: Vec<&str> = path.split('/').filter(|c| !c.is_empty()).collect();
            let total = components.len();
            
            for (idx, component) in components.into_iter().enumerate() {
                if !first || !starts_with_slash {
                    if !current.is_empty() && !current.ends_with('/') {
                        current.push('/');
                    }
                }
                current.push_str(component);
                first = false;
                
                let res = sftp.create_dir(&current).await;
                if idx == total - 1 {
                    if let Err(e) = res {
                        if sftp.metadata(&current).await.is_err() {
                            return Err(ProviderError::Protocol(format!("mkdir: {}", e)));
                        }
                    }
                }
            }
        } else {
            sftp.create_dir(path)
                .await
                .map_err(|e| ProviderError::Protocol(format!("mkdir: {}", e)))?;
        }
        Ok(())
    }

    async fn rmdir(&self, path: &str, recursive: bool) -> Result<(), ProviderError> {
        let sftp = self.sftp()?;

        if recursive {
            // List contents, delete files, recurse into subdirs
            let entries = self.list_dir(path).await?;
            for entry in entries {
                match entry.entry_type {
                    EntryType::Directory => {
                        Box::pin(self.rmdir(&entry.path, true)).await?;
                    }
                    _ => {
                        self.delete_file(&entry.path).await?;
                    }
                }
            }
        }

        sftp.remove_dir(path)
            .await
            .map_err(|e| ProviderError::Protocol(format!("rmdir: {}", e)))?;
        Ok(())
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, ProviderError> {
        let sftp = self.sftp()?;

        let attrs = sftp
            .metadata(path)
            .await
            .map_err(|e| ProviderError::NotFound(format!("{}: {}", path, e)))?;

        let name = path
            .rsplit('/')
            .next()
            .unwrap_or(path)
            .to_string();

        let entry_type = if attrs.is_dir() {
            EntryType::Directory
        } else {
            EntryType::File
        };

        let modified = attrs.modified().ok().map(|sys_time| {
            chrono::DateTime::<chrono::Utc>::from(sys_time)
        });

        Ok(RemoteEntry {
            name,
            path: path.to_string(),
            entry_type,
            size: attrs.size,
            modified,
            permissions: match attrs.permissions {
                Some(p) => Some(format_unix_permissions(p, attrs.is_dir(), attrs.is_symlink())),
                None => Some(if attrs.is_dir() {
                    "drwxr-xr-x".to_string()
                } else if attrs.is_symlink() {
                    "lrwxrwxrwx".to_string()
                } else {
                    "-rw-r--r--".to_string()
                }),
            },
            owner: attrs.uid.map(|u| u.to_string()),
        })
    }

    async fn read_file(
        &self,
        path: &str,
        offset: u64,
    ) -> Result<ReadStream, ProviderError> {
        let sftp = self.sftp()?;

        let mut file = sftp
            .open(path)
            .await
            .map_err(|e| ProviderError::NotFound(format!("{}: {}", path, e)))?;

        if offset > 0 {
            use tokio::io::AsyncSeekExt;
            file.seek(std::io::SeekFrom::Start(offset))
                .await
                .map_err(|e| ProviderError::Io(e))?;
        }

        Ok(Box::pin(file))
    }

    async fn write_file(
        &self,
        path: &str,
        offset: u64,
        _total_size: Option<u64>,
    ) -> Result<WriteStream, ProviderError> {
        let sftp = self.sftp()?;

        let mut file = sftp
            .open_with_flags(
                path,
                russh_sftp::protocol::OpenFlags::CREATE | russh_sftp::protocol::OpenFlags::WRITE,
            )
            .await
            .map_err(|e| ProviderError::Protocol(format!("open/create file: {}", e)))?;

        if offset > 0 {
            use tokio::io::AsyncSeekExt;
            file.seek(std::io::SeekFrom::Start(offset))
                .await
                .map_err(|e| ProviderError::Io(e))?;
        }

        Ok(Box::pin(file))
    }

    async fn delete_file(&self, path: &str) -> Result<(), ProviderError> {
        let sftp = self.sftp()?;

        sftp.remove_file(path)
            .await
            .map_err(|e| ProviderError::Protocol(format!("delete: {}", e)))?;
        Ok(())
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), ProviderError> {
        let sftp = self.sftp()?;

        sftp.rename(from, to)
            .await
            .map_err(|e| ProviderError::Protocol(format!("rename: {}", e)))?;
        Ok(())
    }

    async fn set_permissions(&self, path: &str, permissions: &str) -> Result<(), ProviderError> {
        let sftp = self.sftp()?;
        
        let mode = u32::from_str_radix(permissions, 8)
            .map_err(|e| ProviderError::Protocol(format!("invalid permissions octal: {}", e)))?;
            
        let mut attrs = russh_sftp::protocol::FileAttributes::default();
        attrs.permissions = Some(mode);
        
        sftp.set_metadata(path, attrs)
            .await
            .map_err(|e| ProviderError::Protocol(format!("set_metadata: {}", e)))?;
            
        Ok(())
    }
}

fn format_unix_permissions(mode: u32, is_dir: bool, is_symlink: bool) -> String {
    let mut s = String::with_capacity(10);
    if is_dir {
        s.push('d');
    } else if is_symlink {
        s.push('l');
    } else {
        s.push('-');
    }
    
    s.push(if mode & 0o400 != 0 { 'r' } else { '-' });
    s.push(if mode & 0o200 != 0 { 'w' } else { '-' });
    s.push(if mode & 0o100 != 0 { 'x' } else { '-' });
    
    s.push(if mode & 0o040 != 0 { 'r' } else { '-' });
    s.push(if mode & 0o020 != 0 { 'w' } else { '-' });
    s.push(if mode & 0o010 != 0 { 'x' } else { '-' });
    
    s.push(if mode & 0o004 != 0 { 'r' } else { '-' });
    s.push(if mode & 0o002 != 0 { 'w' } else { '-' });
    s.push(if mode & 0o001 != 0 { 'x' } else { '-' });
    
    s
}
