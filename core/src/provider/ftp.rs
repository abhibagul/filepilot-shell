use async_trait::async_trait;
use std::sync::Arc;
use tokio::sync::Mutex;
use tracing::{info, instrument, debug};
use std::str::FromStr;

use suppaftp::list::File as FtpFile;
use suppaftp::AsyncFtpStream;
use suppaftp::AsyncNativeTlsFtpStream;
use suppaftp::async_native_tls::TlsConnector;
use suppaftp::AsyncNativeTlsConnector;
use tokio_util::compat::FuturesAsyncReadCompatExt;
use tokio_util::compat::FuturesAsyncWriteCompatExt;

use super::{
    ConnectionConfig, EntryType, Protocol, ProviderCapabilities, ProviderError, ReadStream,
    RemoteEntry, TransferProvider, WriteStream,
};

/// Enum wrapping the active FTP connection, which can be plain or secure (FTPS).
pub enum FtpActiveStream {
    Plain(AsyncFtpStream),
    Secure(AsyncNativeTlsFtpStream),
}

impl FtpActiveStream {
    async fn pwd(&mut self) -> Result<String, suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.pwd().await,
            Self::Secure(s) => s.pwd().await,
        }
    }

    async fn quit(&mut self) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.quit().await.map(|_| ()),
            Self::Secure(s) => s.quit().await.map(|_| ()),
        }
    }

    async fn site(&mut self, command: &str) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.site(command).await.map(|_| ()),
            Self::Secure(s) => s.site(command).await.map(|_| ()),
        }
    }

    async fn list(&mut self, pathname: Option<&str>) -> Result<Vec<String>, suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.list(pathname).await,
            Self::Secure(s) => s.list(pathname).await,
        }
    }

    async fn mkdir(&mut self, path: &str) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.mkdir(path).await,
            Self::Secure(s) => s.mkdir(path).await,
        }
    }

    async fn rmdir(&mut self, path: &str) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.rmdir(path).await,
            Self::Secure(s) => s.rmdir(path).await,
        }
    }

    async fn size(&mut self, path: &str) -> Result<usize, suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.size(path).await,
            Self::Secure(s) => s.size(path).await,
        }
    }

    async fn cwd(&mut self, path: &str) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.cwd(path).await,
            Self::Secure(s) => s.cwd(path).await,
        }
    }

    async fn rm(&mut self, path: &str) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.rm(path).await,
            Self::Secure(s) => s.rm(path).await,
        }
    }

    async fn rename(&mut self, from: &str, to: &str) -> Result<(), suppaftp::FtpError> {
        match self {
            Self::Plain(s) => s.rename(from, to).await,
            Self::Secure(s) => s.rename(from, to).await,
        }
    }
}

/// FTP/FTPS provider using suppaftp.
pub struct FtpProvider {
    protocol: Protocol,
    stream: Option<Arc<Mutex<FtpActiveStream>>>,
    tunnel_shutdown: Option<tokio::sync::oneshot::Sender<()>>,
}

impl FtpProvider {
    pub fn new(protocol: Protocol) -> Self {
        Self {
            protocol,
            stream: None,
            tunnel_shutdown: None,
        }
    }

    fn stream(&self) -> Result<&Arc<Mutex<FtpActiveStream>>, ProviderError> {
        self.stream.as_ref().ok_or(ProviderError::NotConnected)
    }
}

#[async_trait]
impl TransferProvider for FtpProvider {
    fn name(&self) -> &str {
        match self.protocol {
            Protocol::Ftp => "FTP",
            Protocol::Ftps => "FTPS",
            _ => "FTP/FTPS",
        }
    }

    fn protocol(&self) -> Protocol {
        self.protocol
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            can_resume: true,
            can_rename: true,
            can_chmod: false,
            can_symlink: false,
            can_set_modified: false,
            can_server_side_copy: false,
            max_parallel: Some(5),
        }
    }

    #[instrument(skip(self, config), fields(host = %config.host, port = config.effective_port()))]
    async fn connect(&mut self, config: &ConnectionConfig) -> Result<(), ProviderError> {
        let port = config.effective_port();
        let host = &config.host;

        info!("Connecting to {}:{} via FTP/FTPS", host, port);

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

        // Handle FTPS (explicit TLS)
        let mut active_stream = if self.protocol == Protocol::Ftps {
            let ftp = AsyncNativeTlsFtpStream::connect((target_host.as_str(), target_port))
                .await
                .map_err(|e| ProviderError::ConnectionFailed(format!("FTP connect: {}", e)))?;
            let connector = TlsConnector::new();
            let secure_ftp = ftp
                .into_secure(AsyncNativeTlsConnector::from(connector), host)
                .await
                .map_err(|e| ProviderError::ConnectionFailed(format!("FTPS TLS handshake: {}", e)))?;
            FtpActiveStream::Secure(secure_ftp)
        } else {
            let ftp = AsyncFtpStream::connect((target_host.as_str(), target_port))
                .await
                .map_err(|e| ProviderError::ConnectionFailed(format!("FTP connect: {}", e)))?;
            FtpActiveStream::Plain(ftp)
        };

        // Authenticate
        let username = config.username.as_deref().unwrap_or("anonymous");
        let password = config.credential_id.as_deref().unwrap_or("anonymous");

        match &mut active_stream {
            FtpActiveStream::Plain(s) => {
                s.login(username, password)
                    .await
                    .map_err(|e| ProviderError::AuthenticationFailed(format!("FTP login: {}", e)))?;
            }
            FtpActiveStream::Secure(s) => {
                s.login(username, password)
                    .await
                    .map_err(|e| ProviderError::AuthenticationFailed(format!("FTPS login: {}", e)))?;
            }
        }

        let stream_arc = Arc::new(Mutex::new(active_stream));
        self.stream = Some(stream_arc.clone());
        self.tunnel_shutdown = tunnel_shutdown;

        // Spawn keepalive background loop (every 30 seconds)
        tokio::spawn(async move {
            debug!("Starting FTP keep-alive loop...");
            loop {
                tokio::time::sleep(tokio::time::Duration::from_secs(30)).await;
                if let Ok(mut ftp) = stream_arc.try_lock() {
                    let res = match &mut *ftp {
                        FtpActiveStream::Plain(s) => s.noop().await,
                        FtpActiveStream::Secure(s) => s.noop().await,
                    };
                    if let Err(e) = res {
                        debug!("FTP keep-alive NOOP terminated (connection closed): {}", e);
                        break;
                    }
                    debug!("FTP keep-alive NOOP sent successfully");
                }
            }
        });

        info!("FTP/FTPS connection established");
        Ok(())
    }

    async fn disconnect(&mut self) -> Result<(), ProviderError> {
        if let Some(stream_arc) = self.stream.take() {
            let mut ftp = stream_arc.lock().await;
            let _ = ftp.quit().await;
        }
        if let Some(shutdown) = self.tunnel_shutdown.take() {
            let _ = shutdown.send(());
        }
        info!("FTP/FTPS connection closed");
        Ok(())
    }

    async fn is_connected(&self) -> bool {
        if let Some(stream_arc) = &self.stream {
            let mut ftp = stream_arc.lock().await;
            ftp.pwd().await.is_ok()
        } else {
            false
        }
    }

    #[instrument(skip(self), level = "debug")]
    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;

        let resolved_path = if path.is_empty() || path == "." {
            ftp.pwd()
                .await
                .map_err(|e| ProviderError::Protocol(format!("pwd: {}", e)))?
        } else {
            path.to_string()
        };

        // Note: ftp.list requires the query path, but we want to query with path or resolved_path.
        // Actually, if we list we should list resolved_path to be safe!
        let lines = ftp
            .list(Some(&resolved_path))
            .await
            .map_err(|e| ProviderError::Protocol(format!("list: {}", e)))?;

        let mut entries = Vec::new();
        for line in lines {
            if let Ok(file) = FtpFile::from_str(&line) {
                let name = file.name().to_string();
                // Avoid current and parent directory shortcuts
                if name == "." || name == ".." {
                    continue;
                }
                let full_path = if resolved_path.ends_with('/') {
                    format!("{}{}", resolved_path, name)
                } else {
                    format!("{}/{}", resolved_path, name)
                };

                let entry_type = if file.is_directory() {
                    EntryType::Directory
                } else {
                    EntryType::File
                };

                entries.push(RemoteEntry {
                    name,
                    path: full_path,
                    entry_type,
                    size: Some(file.size() as u64),
                    modified: None,
                    permissions: parse_ftp_permissions(&line).or_else(|| {
                        Some(if file.is_directory() {
                            "drwxr-xr-x".to_string()
                        } else {
                            "-rw-r--r--".to_string()
                        })
                    }),
                    owner: None,
                });
            }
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

        Ok(entries)
    }

    async fn mkdir(&self, path: &str, _recursive: bool) -> Result<(), ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;
        ftp.mkdir(path)
            .await
            .map_err(|e| ProviderError::Protocol(format!("mkdir: {}", e)))?;
        Ok(())
    }

    async fn rmdir(&self, path: &str, _recursive: bool) -> Result<(), ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;
        ftp.rmdir(path)
            .await
            .map_err(|e| ProviderError::Protocol(format!("rmdir: {}", e)))?;
        Ok(())
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;

        let name = path.split('/').last().unwrap_or(path).to_string();
        
        // FTP doesn't have a direct standard stat command, so we do a size/pwd fallback or list parent
        let size = ftp.size(path).await.ok().map(|s| s as u64);
        
        let entry_type = if size.is_none() {
            // Try to CWD into it to see if it is a directory
            let current = ftp.pwd().await.unwrap_or_else(|_| "/".to_string());
            if ftp.cwd(path).await.is_ok() {
                let _ = ftp.cwd(&current).await; // Restore directory
                EntryType::Directory
            } else {
                EntryType::File
            }
        } else {
            EntryType::File
        };

        Ok(RemoteEntry {
            name,
            path: path.to_string(),
            entry_type,
            size,
            modified: None,
            permissions: Some(if entry_type == EntryType::Directory {
                "drwxr-xr-x".to_string()
            } else {
                "-rw-r--r--".to_string()
            }),
            owner: None,
        })
    }

    async fn read_file(&self, path: &str, offset: u64) -> Result<ReadStream, ProviderError> {
        let stream_arc = self.stream()?.clone();
        let path = path.to_string();
        let (reader, mut writer) = tokio::io::duplex(256 * 1024);

        tokio::spawn(async move {
            let mut ftp = stream_arc.lock().await;
            match &mut *ftp {
                FtpActiveStream::Plain(s) => {
                    let _ = s.transfer_type(suppaftp::types::FileType::Binary).await;
                    if offset > 0 {
                        let _ = s.resume_transfer(offset as usize).await;
                    }
                    if let Ok(data_stream) = s.retr_as_stream(&path).await {
                        let mut compat_stream = data_stream.compat();
                        let _ = tokio::io::copy(&mut compat_stream, &mut writer).await;
                        let original_stream = compat_stream.into_inner();
                        let _ = s.finalize_retr_stream(original_stream).await;
                    }
                }
                FtpActiveStream::Secure(s) => {
                    let _ = s.transfer_type(suppaftp::types::FileType::Binary).await;
                    if offset > 0 {
                        let _ = s.resume_transfer(offset as usize).await;
                    }
                    if let Ok(data_stream) = s.retr_as_stream(&path).await {
                        let mut compat_stream = data_stream.compat();
                        let _ = tokio::io::copy(&mut compat_stream, &mut writer).await;
                        let original_stream = compat_stream.into_inner();
                        let _ = s.finalize_retr_stream(original_stream).await;
                    }
                }
            }
        });

        Ok(Box::pin(reader))
    }

    async fn write_file(
        &self,
        path: &str,
        offset: u64,
        _total_size: Option<u64>,
    ) -> Result<WriteStream, ProviderError> {
        let stream_arc = self.stream()?.clone();
        let path = path.to_string();
        let (reader, writer) = tokio::io::duplex(256 * 1024);

        tokio::spawn(async move {
            let mut ftp = stream_arc.lock().await;
            match &mut *ftp {
                FtpActiveStream::Plain(s) => {
                    let _ = s.transfer_type(suppaftp::types::FileType::Binary).await;
                    if offset > 0 {
                        let _ = s.resume_transfer(offset as usize).await;
                    }
                    if let Ok(data_stream) = s.put_with_stream(&path).await {
                        let mut compat_stream = data_stream.compat_write();
                        let mut r = reader;
                        let _ = tokio::io::copy(&mut r, &mut compat_stream).await;
                        let original_stream = compat_stream.into_inner();
                        let _ = s.finalize_put_stream(original_stream).await;
                    }
                }
                FtpActiveStream::Secure(s) => {
                    let _ = s.transfer_type(suppaftp::types::FileType::Binary).await;
                    if offset > 0 {
                        let _ = s.resume_transfer(offset as usize).await;
                    }
                    if let Ok(data_stream) = s.put_with_stream(&path).await {
                        let mut compat_stream = data_stream.compat_write();
                        let mut r = reader;
                        let _ = tokio::io::copy(&mut r, &mut compat_stream).await;
                        let original_stream = compat_stream.into_inner();
                        let _ = s.finalize_put_stream(original_stream).await;
                    }
                }
            }
        });

        Ok(Box::pin(writer))
    }

    async fn delete_file(&self, path: &str) -> Result<(), ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;
        ftp.rm(path)
            .await
            .map_err(|e| ProviderError::Protocol(format!("rm: {}", e)))?;
        Ok(())
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;
        ftp.rename(from, to)
            .await
            .map_err(|e| ProviderError::Protocol(format!("rename: {}", e)))?;
        Ok(())
    }

    async fn set_permissions(
        &self,
        path: &str,
        permissions: &str,
    ) -> Result<(), ProviderError> {
        let stream_arc = self.stream()?;
        let mut ftp = stream_arc.lock().await;
        ftp.site(&format!("CHMOD {} {}", permissions, path))
            .await
            .map_err(|e| ProviderError::Protocol(format!("site CHMOD: {}", e)))?;
        Ok(())
    }
}

fn parse_ftp_permissions(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.len() >= 10 {
        let first_part = &trimmed[..10];
        let first_char = first_part.chars().next()?;
        if (first_char == 'd' || first_char == '-' || first_char == 'l')
            && first_part[1..].chars().all(|c| c == 'r' || c == 'w' || c == 'x' || c == '-' || c == 's' || c == 't')
        {
            return Some(first_part.to_string());
        }
    }
    None
}
