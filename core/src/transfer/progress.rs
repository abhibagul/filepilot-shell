use serde::{Deserialize, Serialize};

/// Status of a single transfer job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TransferStatus {
    Queued,
    InProgress,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

/// Progress information for a single file transfer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferProgress {
    /// Unique transfer job ID.
    pub id: String,
    /// Source file path.
    pub source_path: String,
    /// Destination file path.
    pub dest_path: String,
    /// Whether this is an upload (true) or download (false).
    pub is_upload: bool,
    /// Total file size in bytes (if known).
    pub total_bytes: Option<u64>,
    /// Bytes transferred so far.
    pub transferred_bytes: u64,
    /// Current transfer speed in bytes per second.
    pub speed_bps: u64,
    /// Estimated time remaining in seconds.
    pub eta_seconds: Option<u64>,
    /// Current status.
    pub status: TransferStatus,
    /// Error message if status is Failed.
    pub error: Option<String>,
}

impl TransferProgress {
    /// Calculate progress as a percentage (0.0 to 100.0).
    pub fn percentage(&self) -> f64 {
        match self.total_bytes {
            Some(total) if total > 0 => (self.transferred_bytes as f64 / total as f64) * 100.0,
            _ => 0.0,
        }
    }
}
