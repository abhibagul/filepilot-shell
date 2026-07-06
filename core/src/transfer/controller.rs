use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU32};

pub struct TransferController {
    pub is_cancelled: AtomicBool,
    pub is_paused: AtomicBool,
    pub speed_limit_bps: AtomicU64,
    pub bandwidth_scheduling_active: AtomicBool,
    pub bandwidth_scheduled_limit: AtomicU64,
    pub bandwidth_scheduled_start_hour: AtomicU32,
    pub bandwidth_scheduled_end_hour: AtomicU32,
    pub integrity_check_active: AtomicBool,
    pub sqlite_pool: std::sync::Mutex<Option<sqlx::SqlitePool>>,
    pub job_id: std::sync::Mutex<Option<String>>,
    pub is_sync_operation: AtomicBool,
    pub source_root: std::sync::Mutex<Option<String>>,
    pub dest_root: std::sync::Mutex<Option<String>>,
}

impl Default for TransferController {
    fn default() -> Self {
        Self {
            is_cancelled: AtomicBool::new(false),
            is_paused: AtomicBool::new(false),
            speed_limit_bps: AtomicU64::new(0),
            bandwidth_scheduling_active: AtomicBool::new(false),
            bandwidth_scheduled_limit: AtomicU64::new(0),
            bandwidth_scheduled_start_hour: AtomicU32::new(9),
            bandwidth_scheduled_end_hour: AtomicU32::new(17),
            integrity_check_active: AtomicBool::new(false),
            sqlite_pool: std::sync::Mutex::new(None),
            job_id: std::sync::Mutex::new(None),
            is_sync_operation: AtomicBool::new(false),
            source_root: std::sync::Mutex::new(None),
            dest_root: std::sync::Mutex::new(None),
        }
    }
}

impl TransferController {
    pub fn new() -> Self {
        Self::default()
    }
}
