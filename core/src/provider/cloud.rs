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
                if let Some(access_key) = config.options.get("access_key_id") {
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
        let normalized_path = if path.is_empty() || path == "." {
            "/"
        } else if !path.ends_with('/') {
            &format!("{}/", path)
        } else {
            path
        };

        let entries_vec = op.list(normalized_path).await.map_err(|e| {
            ProviderError::Protocol(format!("List directory: {}", e))
        })?;

        let mut entries = Vec::new();
        for entry in entries_vec {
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
        let normalized_path = if path.ends_with('/') { path.to_string() } else { format!("{}/", path) };
        op.create_dir(&normalized_path).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn rmdir(&self, path: &str, _recursive: bool) -> Result<(), ProviderError> {
        let op = self.op()?;
        let normalized_path = if path.ends_with('/') { path.to_string() } else { format!("{}/", path) };
        op.delete(&normalized_path).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, ProviderError> {
        let op = self.op()?;
        let meta = op.stat(path).await.map_err(|e| {
            ProviderError::NotFound(format!("Stat path '{}': {}", path, e))
        })?;

        let name = path.split('/').last().unwrap_or("").to_string();
        let entry_type = if meta.is_dir() {
            EntryType::Directory
        } else {
            EntryType::File
        };

        Ok(RemoteEntry {
            name,
            path: path.to_string(),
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
        
        let size = op.stat(path).await.map(|m| m.content_length()).unwrap_or(0);
        let reader = op
            .reader(path)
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
        let writer = op.writer(path).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        
        let async_writer = writer.into_futures_async_write();
        Ok(Box::pin(async_writer.compat_write()))
    }

    async fn delete_file(&self, path: &str) -> Result<(), ProviderError> {
        let op = self.op()?;
        op.delete(path).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), ProviderError> {
        let op = self.op()?;
        op.rename(from, to).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }

    async fn copy(&self, from: &str, to: &str) -> Result<(), ProviderError> {
        let op = self.op()?;
        op.copy(from, to).await.map_err(|e| {
            ProviderError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        Ok(())
    }
}
