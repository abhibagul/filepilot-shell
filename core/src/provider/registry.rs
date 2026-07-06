use super::{Protocol, TransferProvider};

/// Factory that creates the right provider based on protocol.
pub struct ProviderRegistry;

impl ProviderRegistry {
    /// Create a new (disconnected) provider for the given protocol.
    pub fn create(protocol: Protocol) -> Result<Box<dyn TransferProvider>, super::ProviderError> {
        match protocol {
            Protocol::Sftp => Ok(Box::new(super::sftp::SftpProvider::new())),
            Protocol::Local => Ok(Box::new(super::local::LocalProvider::new())),
            Protocol::Ftp | Protocol::Ftps => Ok(Box::new(super::ftp::FtpProvider::new(protocol))),
            Protocol::S3 | Protocol::WebDav => Ok(Box::new(super::cloud::CloudProvider::new(protocol))),
            Protocol::Custom => Ok(Box::new(super::plugin::PluginProvider::new())),
            other => Err(super::ProviderError::Unsupported(format!(
                "Protocol {} is not yet implemented",
                other
            ))),
        }
    }

    /// List all currently supported protocols.
    pub fn supported_protocols() -> Vec<Protocol> {
        vec![
            Protocol::Sftp,
            Protocol::Ftp,
            Protocol::Ftps,
            Protocol::Local,
            Protocol::S3,
            Protocol::WebDav,
            Protocol::Custom,
        ]
    }
}
