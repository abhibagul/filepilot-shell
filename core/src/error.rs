use thiserror::Error;

/// Unified error type for all FilePilot core operations.
#[derive(Debug, Error)]
pub enum FilePilotError {
    #[error("Provider error: {0}")]
    Provider(#[from] crate::provider::ProviderError),

    #[error("Database error: {0}")]
    Database(String),

    #[error("Credential error: {0}")]
    Credential(String),

    #[error("Transfer error: {0}")]
    Transfer(String),

    #[error("Configuration error: {0}")]
    Config(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("{0}")]
    Other(String),
}

impl serde::Serialize for FilePilotError {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, FilePilotError>;
