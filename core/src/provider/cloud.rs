use async_trait::async_trait;
use opendal::services;
use opendal::Operator;
use tracing::info;
use tokio_util::compat::FuturesAsyncReadCompatExt;
use tokio_util::compat::FuturesAsyncWriteCompatExt;

use super::{
    ConnectionConfig, EntryType, Protocol, ProviderCapabilities, ProviderError, ReadStream,
    RemoteEntry, TransferProvider, WriteStream,
};

/// A cloud storage provider backed by Apache OpenDAL.
/// Supports WebDAV, S3, and other cloud backends transparently.
pub struct CloudProvider {
    protocol: Protocol,
    operator: Option<Operator>,
}

impl CloudProvider {
    pub fn new(protocol: Protocol) -> Self {
        Self {
            protocol,
            operator: None,
        }
    }

    fn op(&self) -> Result<&Operator, ProviderError> {
        self.operator.as_ref().ok_or(ProviderError::NotConnected)
    }
}

#[async_trait]
impl TransferProvider for CloudProvider {
    fn name(&self) -> &str {
        match self.protocol {
            Protocol::S3 => "Amazon S3",
            Protocol::WebDav => "WebDAV",
            _ => "Cloud Storage",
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
            can_server_side_copy: true,
            max_parallel: None,
        }
    }

    async fn connect(&mut self, config: &ConnectionConfig) -> Result<(), ProviderError> {
        info!("Connecting cloud provider for {}", self.name());

        let op = match self.protocol {
            Protocol::S3 => {
                let mut builder = services::S3::default();
                builder = builder.bucket(&config.host);
                
                if let Some(region) = config.options.get("region") {
                    builder = builder.region(region);
                }
                if let Some(endpoint) = config.options.get("endpoint") {
                    builder = builder.endpoint(endpoint);
                }
                if let Some(access_key) = config.username.as_deref().or_else(|| config.options.get("access_key_id").map(|s| s.as_str())) {
                    builder = builder.access_key_id(access_key);
                }
                if let Some(secret_key) = &config.credential_id {
                    builder = builder.secret_access_key(secret_key);
                }
                
                Operator::new(builder)
                    .map_err(|e| ProviderError::ConnectionFailed(format!("S3 config: {}", e)))?
                    .finish()
            }
            Protocol::WebDav => {
                let mut builder = services::Webdav::default();
                
                let endpoint = if config.host.starts_with("http://") || config.host.starts_with("https://") {
                    config.host.clone()
                } else {
                    let schema = if config.effective_port() == 443 { "https" } else { "http" };
                    format!("{}://{}:{}", schema, config.host, config.effective_port())
                };
                builder = builder.endpoint(&endpoint);
                
                if let Some(user) = &config.username {
                    builder = builder.username(user);
                }
                if let Some(pass) = &config.credential_id {
                    builder = builder.password(pass);
                }
                
                Operator::new(builder)
                    .map_err(|e| ProviderError::ConnectionFailed(format!("WebDAV config: {}", e)))?
                    .finish()
            }
            other => {
                return Err(ProviderError::Unsupported(format!(
                    "Protocol {} not supported in cloud provider",
                    other
                )));
            }
        };

        // Validate the connection
        op.check().await.map_err(|e| {
            ProviderError::ConnectionFailed(format!("Check connection: {}", e))
        })?;

        self.operator = Some(op);
        info!("Cloud connection established for {}", self.name());
        Ok(())
    }

    async fn disconnect(&mut self) -> Result<(), ProviderError> {
        self.operator = None;
        Ok(())
    }

    async fn is_connected(&self) -> bool {
        if let Some(op) = &self.operator {
            op.check().await.is_ok()
        } else {
            false
        }
    }

    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        let normalized_path = if normalized.is_empty() {
            "/".to_string()
        } else if !normalized.ends_with('/') {
            format!("{}/", normalized)
        } else {
            normalized
        };

        let entries_vec = op.list(&normalized_path).await.map_err(|e| {
            ProviderError::Protocol(format!("List directory: {}", e))
        })?;

        let mut entries = Vec::new();
        for entry in entries_vec {
            // Skip the directory marker itself
            let entry_path = entry.path().trim_end_matches('/');
            let current_path = normalized_path.trim_end_matches('/');
            if !current_path.is_empty() && entry_path == current_path {
                continue;
            }

            let name = entry.name().trim_end_matches('/').to_string();
            if name.is_empty() {
                continue;
            }

            let meta = entry.metadata();
            let entry_type = if meta.is_dir() {
                EntryType::Directory
            } else {
                EntryType::File
            };

            entries.push(RemoteEntry {
                name,
                path: entry.path().to_string(),
                entry_type,
                size: if meta.is_file() { Some(meta.content_length()) } else { None },
                modified: meta.last_modified().map(|t| t.into()),
                permissions: Some(if meta.is_dir() {
                    "drwxr-xr-x".to_string()
                } else {
                    "-rw-r--r--".to_string()
                }),
                owner: None,
            });
        }

        Ok(entries)
    }

    async fn mkdir(&self, path: &str, _recursive: bool) -> Result<(), ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        let normalized_path = if normalized.ends_with('/') { normalized } else { format!("{}/", normalized) };
        op.create_dir(&normalized_path).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn rmdir(&self, path: &str, _recursive: bool) -> Result<(), ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        let normalized_path = if normalized.ends_with('/') { normalized } else { format!("{}/", normalized) };
        op.delete(&normalized_path).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        let meta = op.stat(&normalized).await.map_err(|e| {
            ProviderError::NotFound(format!("Stat path '{}': {}", path, e))
        })?;

        let name = normalized.split('/').last().unwrap_or("").to_string();
        let entry_type = if meta.is_dir() {
            EntryType::Directory
        } else {
            EntryType::File
        };

        Ok(RemoteEntry {
            name,
            path: normalized,
            entry_type,
            size: if meta.is_file() { Some(meta.content_length()) } else { None },
            modified: meta.last_modified().map(|t| t.into()),
            permissions: Some(if meta.is_dir() {
                "drwxr-xr-x".to_string()
            } else {
                "-rw-r--r--".to_string()
            }),
            owner: None,
        })
    }

    async fn read_file(&self, path: &str, offset: u64) -> Result<ReadStream, ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        
        let size = op.stat(&normalized).await.map(|m| m.content_length()).unwrap_or(0);
        let reader = op
            .reader(&normalized)
            .await
            .map_err(|e| ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
        
        let async_reader = reader
            .into_futures_async_read(offset..size)
            .await
            .map_err(|e| ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            
        Ok(Box::pin(async_reader.compat()))
    }

    async fn write_file(
        &self,
        path: &str,
        _offset: u64,
        _total_size: Option<u64>,
    ) -> Result<WriteStream, ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        let writer = op.writer(&normalized).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        
        let async_writer = writer.into_futures_async_write();
        Ok(Box::pin(async_writer.compat_write()))
    }

    async fn delete_file(&self, path: &str) -> Result<(), ProviderError> {
        let op = self.op()?;
        let normalized = normalize_path(path);
        op.delete(&normalized).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), ProviderError> {
        let op = self.op()?;
        let normalized_from = normalize_path(from);
        let normalized_to = normalize_path(to);
        if self.protocol == Protocol::S3 {
            // S3 does not support native rename/move. Emulate with copy + delete.
            op.copy(&normalized_from, &normalized_to).await.map_err(|e| {
                ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
            })?;
            op.delete(&normalized_from).await.map_err(|e| {
                ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
            })?;
        } else {
            op.rename(&normalized_from, &normalized_to).await.map_err(|e| {
                ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
            })?;
        }
        Ok(())
    }

    async fn copy(&self, from: &str, to: &str) -> Result<(), ProviderError> {
        let op = self.op()?;
        let normalized_from = normalize_path(from);
        let normalized_to = normalize_path(to);
        op.copy(&normalized_from, &normalized_to).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }
}

fn normalize_path(path: &str) -> String {
    let mut p = path.trim();
    if p.starts_with("./") {
        p = &p[2..];
    }
    if p == "." {
        p = "";
    }
    
    // Resolve any internal "." segments
    let mut resolved = String::new();
    let parts = p.split('/');
    for part in parts {
        if part == "." || part.is_empty() {
            continue;
        }
        if !resolved.is_empty() {
            resolved.push('/');
        }
        resolved.push_str(part);
    }
    
    // Preserve trailing slash if the original path had one (directories in WebDAV/S3)
    if path.ends_with('/') && !resolved.ends_with('/') && !resolved.is_empty() {
        resolved.push('/');
    }
    
    resolved
}
