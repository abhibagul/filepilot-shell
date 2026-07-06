pub mod local;
pub mod registry;
pub mod sftp;
pub mod ftp;
pub mod proxy;
pub mod cloud;
pub mod plugin;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::pin::Pin;
use tokio::io::{AsyncRead, AsyncWrite};

// ── Stream types ────────────────────────────────────────────────────────

/// A boxed async byte stream for reading file content.
pub type ReadStream = Pin<Box<dyn AsyncRead + Send + Unpin>>;

/// A boxed async byte stream for writing file content.
pub type WriteStream = Pin<Box<dyn AsyncWrite + Send + Unpin>>;

// ── Data types ──────────────────────────────────────────────────────────

/// Metadata for a remote file or directory entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub entry_type: EntryType,
    /// File size in bytes. `None` for directories or when unknown.
    pub size: Option<u64>,
    /// Last modification time.
    pub modified: Option<chrono::DateTime<chrono::Utc>>,
    /// Human-readable permissions string (e.g., "rwxr-xr-x").
    pub permissions: Option<String>,
    /// Owner user name.
    pub owner: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryType {
    File,
    Directory,
    Symlink,
    Other,
}

/// Capabilities a provider supports. The UI and transfer engine use this
/// to decide which operations and UI elements to show.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderCapabilities {
    /// Supports resumable upload/download (seek to offset).
    pub can_resume: bool,
    /// Supports atomic rename.
    pub can_rename: bool,
    /// Supports permission changes (chmod).
    pub can_chmod: bool,
    /// Supports symbolic links.
    pub can_symlink: bool,
    /// Supports setting modification time.
    pub can_set_modified: bool,
    /// Supports server-side copy (no local roundtrip).
    pub can_server_side_copy: bool,
    /// Maximum concurrent connections. `None` means unlimited.
    pub max_parallel: Option<u32>,
}

impl Default for ProviderCapabilities {
    fn default() -> Self {
        Self {
            can_resume: false,
            can_rename: true,
            can_chmod: false,
            can_symlink: false,
            can_set_modified: false,
            can_server_side_copy: false,
            max_parallel: None,
        }
    }
}

/// Supported transfer protocols.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Sftp,
    Ftp,
    Ftps,
    WebDav,
    S3,
    GoogleDrive,
    Dropbox,
    AzureBlob,
    OneDrive,
    Local,
    Custom,
}

impl std::fmt::Display for Protocol {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Protocol::Sftp => write!(f, "SFTP"),
            Protocol::Ftp => write!(f, "FTP"),
            Protocol::Ftps => write!(f, "FTPS"),
            Protocol::WebDav => write!(f, "WebDAV"),
            Protocol::S3 => write!(f, "S3"),
            Protocol::GoogleDrive => write!(f, "Google Drive"),
            Protocol::Dropbox => write!(f, "Dropbox"),
            Protocol::AzureBlob => write!(f, "Azure Blob"),
            Protocol::OneDrive => write!(f, "OneDrive"),
            Protocol::Local => write!(f, "Local"),
            Protocol::Custom => write!(f, "Custom"),
        }
    }
}

/// Configuration needed to establish a connection.
/// Passwords are NEVER stored here — only a credential_id that
/// references the OS keychain.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionConfig {
    pub protocol: Protocol,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    /// Credential reference resolved via the OS keychain.
    pub credential_id: Option<String>,
    /// Protocol-specific options (e.g., S3 region/bucket, FTP passive mode).
    #[serde(default)]
    pub options: HashMap<String, String>,
}

impl ConnectionConfig {
    /// Returns the effective port for this protocol.
    pub fn effective_port(&self) -> u16 {
        self.port.unwrap_or(match self.protocol {
            Protocol::Sftp => 22,
            Protocol::Ftp => 21,
            Protocol::Ftps => 990,
            Protocol::WebDav => 443,
            Protocol::S3 => 443,
            _ => 0,
        })
    }
}

// ── Error type ──────────────────────────────────────────────────────────

/// Errors returned by any TransferProvider implementation.
#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    #[error("Connection failed: {0}")]
    ConnectionFailed(String),

    #[error("Authentication failed: {0}")]
    AuthenticationFailed(String),

    #[error("Not connected")]
    NotConnected,

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Permission denied: {0}")]
    PermissionDenied(String),

    #[error("Already exists: {0}")]
    AlreadyExists(String),

    #[error("Operation not supported: {0}")]
    Unsupported(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Protocol error: {0}")]
    Protocol(String),

    #[error("Timeout")]
    Timeout,

    #[error("{0}")]
    Other(String),
}

impl serde::Serialize for ProviderError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

// ── The core trait ──────────────────────────────────────────────────────

/// The central abstraction for all file transfer backends.
///
/// Every protocol (SFTP, FTP, S3, etc.) implements this trait. The design
/// prioritizes async streaming I/O and composability.
#[async_trait]
pub trait TransferProvider: Send + Sync {
    /// Human-readable name (e.g., "SFTP", "Amazon S3").
    fn name(&self) -> &str;

    /// Which protocol this provider handles.
    fn protocol(&self) -> Protocol;

    /// Declare what this provider can do.
    fn capabilities(&self) -> ProviderCapabilities;

    // ── Connection lifecycle ────────────────────────────────────

    /// Establish a connection.
    async fn connect(&mut self, config: &ConnectionConfig) -> Result<(), ProviderError>;

    /// Gracefully disconnect.
    async fn disconnect(&mut self) -> Result<(), ProviderError>;

    /// Check if the connection is still alive.
    async fn is_connected(&self) -> bool;

    // ── Directory operations ────────────────────────────────────

    /// List entries in the given remote directory.
    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, ProviderError>;

    /// Create a directory (and parents if `recursive` is true).
    async fn mkdir(&self, path: &str, recursive: bool) -> Result<(), ProviderError>;

    /// Remove a directory. If `recursive`, delete contents first.
    async fn rmdir(&self, path: &str, recursive: bool) -> Result<(), ProviderError>;

    // ── File operations ─────────────────────────────────────────

    /// Get metadata for a single file or directory.
    async fn stat(&self, path: &str) -> Result<RemoteEntry, ProviderError>;

    /// Open a readable stream for downloading.
    /// `offset` enables resumable downloads (start at byte N).
    async fn read_file(&self, path: &str, offset: u64)
        -> Result<ReadStream, ProviderError>;

    /// Open a writable stream for uploading.
    /// `offset` enables resumable uploads (append from byte N).
    /// `total_size` lets backends pre-allocate or set Content-Length.
    async fn write_file(
        &self,
        path: &str,
        offset: u64,
        total_size: Option<u64>,
    ) -> Result<WriteStream, ProviderError>;

    /// Delete a single file.
    async fn delete_file(&self, path: &str) -> Result<(), ProviderError>;

    /// Rename / move a file or directory within the same remote.
    async fn rename(&self, from: &str, to: &str) -> Result<(), ProviderError>;

    /// Server-side copy (if supported). Default returns Unsupported.
    async fn copy(&self, _from: &str, _to: &str) -> Result<(), ProviderError> {
        Err(ProviderError::Unsupported("server-side copy".into()))
    }

    // ── Permissions (optional) ──────────────────────────────────

    /// Change file permissions (e.g., chmod). Default returns Unsupported.
    async fn set_permissions(
        &self,
        _path: &str,
        _permissions: &str,
    ) -> Result<(), ProviderError> {
        Err(ProviderError::Unsupported("set_permissions".into()))
    }
}
