use filepilot_core::provider::TransferProvider;
use filepilot_core::transfer::TransferController;
use sqlx::SqlitePool;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::AtomicU64;
use tokio::sync::RwLock;

/// Details of an active remote connection.
#[derive(Clone)]
pub struct ActiveConnection {
    /// Thread-safe reference to the transfer provider.
    pub provider: Arc<RwLock<Box<dyn TransferProvider>>>,
    /// Protocol used for the connection (e.g. sftp).
    pub protocol: String,
    /// Destination host / server address.
    pub host: String,
    /// Scoped Connection Profile ID if it originated from a profile.
    pub profile_id: Option<String>,
}

pub struct SshSessionState {
    pub session: ssh2::Session,
    #[allow(dead_code)]
    pub tcp: std::net::TcpStream,
    pub history: Vec<String>,
}

pub struct SshPtySession {
    #[allow(dead_code)]
    pub session: Option<ssh2::Session>,
    #[allow(dead_code)]
    pub tcp: Option<std::net::TcpStream>,
    pub channel: Option<ssh2::Channel>,
    pub serial: Option<Box<dyn serialport::SerialPort>>,
    pub input_tx: tokio::sync::mpsc::Sender<Vec<u8>>,
    pub cancel_tx: Option<tokio::sync::mpsc::Sender<()>>,
    // Collaboration fields
    pub is_collab_guest: bool,
    pub guests: Option<std::sync::Arc<tokio::sync::Mutex<Vec<tokio::net::tcp::OwnedWriteHalf>>>>,
    pub guest_socket: Option<std::sync::Arc<tokio::sync::Mutex<tokio::net::tcp::OwnedWriteHalf>>>,
    pub parent_tab_id: Option<String>,
    pub stdout_cache: std::sync::Arc<tokio::sync::Mutex<Vec<u8>>>,
}

#[allow(dead_code)]
pub struct CollabHost {
    pub host_tab_id: String,
    pub port: u16,
    pub password: Option<String>,
    pub guests: std::sync::Arc<tokio::sync::Mutex<Vec<tokio::net::tcp::OwnedWriteHalf>>>,
    pub stdout_cache: std::sync::Arc<tokio::sync::Mutex<Vec<u8>>>,
}

pub struct LocalPtySession {
    pub master: Box<dyn portable_pty::MasterPty + Send>,
    pub child: Box<dyn portable_pty::Child + Send>,
    pub input_tx: tokio::sync::mpsc::Sender<Vec<u8>>,
    pub cancel_tx: Option<tokio::sync::mpsc::Sender<()>>,
    pub parent_tab_id: Option<String>,
    pub stdout_cache: std::sync::Arc<tokio::sync::Mutex<Vec<u8>>>,
}

/// Application state shared across all Tauri commands.
#[derive(Clone)]
pub struct AppState {
    /// Active remote connections, keyed by connection ID.
    pub connections: Arc<RwLock<HashMap<String, ActiveConnection>>>,
    /// SQLite connection pool (initialized asynchronously on startup).
    pub db: Arc<RwLock<Option<SqlitePool>>>,
    /// Active transfer controllers, keyed by transfer ID. Shared Arc.
    pub transfer_controllers: Arc<RwLock<HashMap<String, Arc<TransferController>>>>,
    /// Global speed limit in bytes per second. Shared Arc.
    pub global_speed_limit: Arc<AtomicU64>,
    /// In-memory master password for encrypting/decrypting profile credentials.
    pub master_password: Arc<RwLock<Option<String>>>,
    /// Active SSH sessions, keyed by "username@host:port".
    pub ssh_sessions: Arc<RwLock<HashMap<String, Arc<tokio::sync::Mutex<SshSessionState>>>>>,
    /// Active SSH PTY terminal sessions, keyed by tab ID (UUID).
    pub ssh_pty_sessions: Arc<RwLock<HashMap<String, Arc<tokio::sync::Mutex<SshPtySession>>>>>,
    /// Active local PTY terminal sessions, keyed by tab ID (UUID).
    pub local_pty_sessions: Arc<RwLock<HashMap<String, Arc<tokio::sync::Mutex<LocalPtySession>>>>>,
    /// Pending requests sent to frontend plugins, mapped by request UUID.
    pub plugin_requests: Arc<tokio::sync::Mutex<HashMap<String, tokio::sync::oneshot::Sender<Result<serde_json::Value, String>>>>>,
    /// Active collaboration hosts, mapped by host tab ID.
    pub collab_hosts: Arc<RwLock<HashMap<String, Arc<CollabHost>>>>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            connections: Arc::new(RwLock::new(HashMap::new())),
            db: Arc::new(RwLock::new(None)),
            transfer_controllers: Arc::new(RwLock::new(HashMap::new())),
            global_speed_limit: Arc::new(AtomicU64::new(0)),
            master_password: Arc::new(RwLock::new(None)),
            ssh_sessions: Arc::new(RwLock::new(HashMap::new())),
            ssh_pty_sessions: Arc::new(RwLock::new(HashMap::new())),
            local_pty_sessions: Arc::new(RwLock::new(HashMap::new())),
            plugin_requests: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
            collab_hosts: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Set the database pool after async initialization.
    pub async fn set_db(&self, pool: SqlitePool) {
        let mut db = self.db.write().await;
        *db = Some(pool);
    }

    /// Get a reference to the database pool.
    pub async fn get_db(&self) -> Result<SqlitePool, String> {
        let db = self.db.read().await;
        db.clone()
            .ok_or_else(|| "Database not yet initialized".to_string())
    }
}
