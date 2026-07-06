/// Credential management using the OS keychain.
///
/// All passwords and secrets are stored in the platform-native credential store:
/// - macOS: Keychain
/// - Windows: Credential Manager
/// - Linux: Secret Service (GNOME Keyring, KWallet, etc.)
///
/// This module provides a thin wrapper over the `keyring` crate.

pub mod crypto;

const SERVICE_NAME: &str = "com.filepilot.credentials";

/// Store a credential in the OS keychain.
pub fn store_credential(credential_id: &str, secret: &str) -> Result<(), crate::error::FilePilotError> {
    let entry = keyring::Entry::new(SERVICE_NAME, credential_id)
        .map_err(|e| crate::error::FilePilotError::Credential(format!("keyring entry: {}", e)))?;

    entry
        .set_password(secret)
        .map_err(|e| crate::error::FilePilotError::Credential(format!("store: {}", e)))?;

    Ok(())
}

/// Retrieve a credential from the OS keychain.
pub fn get_credential(credential_id: &str) -> Result<String, crate::error::FilePilotError> {
    let entry = keyring::Entry::new(SERVICE_NAME, credential_id)
        .map_err(|e| crate::error::FilePilotError::Credential(format!("keyring entry: {}", e)))?;

    entry
        .get_password()
        .map_err(|e| crate::error::FilePilotError::Credential(format!("retrieve: {}", e)))
}

/// Delete a credential from the OS keychain.
pub fn delete_credential(credential_id: &str) -> Result<(), crate::error::FilePilotError> {
    let entry = keyring::Entry::new(SERVICE_NAME, credential_id)
        .map_err(|e| crate::error::FilePilotError::Credential(format!("keyring entry: {}", e)))?;

    entry
        .delete_credential()
        .map_err(|e| crate::error::FilePilotError::Credential(format!("delete: {}", e)))?;

    Ok(())
}

/// Check if a credential exists in the OS keychain.
pub fn credential_exists(credential_id: &str) -> bool {
    let Ok(entry) = keyring::Entry::new(SERVICE_NAME, credential_id) else {
        return false;
    };
    entry.get_password().is_ok()
}
