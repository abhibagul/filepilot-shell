use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Status,
    Command,
    Response,
    Error,
}

#[derive(Serialize, Clone)]
pub struct LogMessage {
    pub timestamp: String,
    pub level: LogLevel,
    pub message: String,
}

/// Emit a status/command/response/error log message to the frontend.
pub fn emit_log(app: &AppHandle, level: LogLevel, message: &str) {
    let msg = LogMessage {
        timestamp: chrono::Utc::now().to_rfc3339(),
        level,
        message: message.to_string(),
    };
    let _ = app.emit("log-message", msg);
}
