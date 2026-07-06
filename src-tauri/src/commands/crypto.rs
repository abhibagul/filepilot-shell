use aes_gcm::{Aes256Gcm, Key, Nonce, aead::Aead, KeyInit};
use sha2::{Sha256, Digest};
use rand::Rng;
use std::fs::File;
use std::io::{Read, Write};

#[tauri::command]
pub async fn encrypt_file(
    src_path: String,
    dest_path: String,
    password: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        // Read file contents
        let mut file = File::open(&src_path)
            .map_err(|e| format!("Failed to open source file: {}", e))?;
        let mut data = Vec::new();
        file.read_to_string(&mut String::new()).ok(); // check if text or binary
        file = File::open(&src_path).unwrap(); // reset
        file.read_to_end(&mut data)
            .map_err(|e| format!("Failed to read source file: {}", e))?;

        // Derive key using SHA-256
        let mut hasher = Sha256::new();
        hasher.update(password.as_bytes());
        let key_bytes = hasher.finalize();

        // Generate random 12-byte nonce
        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill(&mut nonce_bytes);

        // Encrypt data
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key_bytes));
        let ciphertext = cipher.encrypt(Nonce::from_slice(&nonce_bytes), data.as_ref())
            .map_err(|e| format!("AES encryption failed: {}", e))?;

        // Write nonce + ciphertext to destination
        let mut out_file = File::create(&dest_path)
            .map_err(|e| format!("Failed to create destination file: {}", e))?;
        out_file.write_all(&nonce_bytes)
            .map_err(|e| format!("Failed to write nonce: {}", e))?;
        out_file.write_all(&ciphertext)
            .map_err(|e| format!("Failed to write ciphertext: {}", e))?;

        Ok(())
    })
    .await
    .map_err(|e| format!("Task execution failed: {}", e))?
}

#[tauri::command]
pub async fn decrypt_file(
    src_path: String,
    dest_path: String,
    password: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        // Read encrypted contents
        let mut file = File::open(&src_path)
            .map_err(|e| format!("Failed to open encrypted file: {}", e))?;
        let mut data = Vec::new();
        file.read_to_end(&mut data)
            .map_err(|e| format!("Failed to read encrypted file: {}", e))?;

        if data.len() < 12 {
            return Err("Encrypted file is too short (corrupted/missing nonce)".to_string());
        }

        // Split nonce and ciphertext
        let (nonce_bytes, ciphertext) = data.split_at(12);

        // Derive key using SHA-256
        let mut hasher = Sha256::new();
        hasher.update(password.as_bytes());
        let key_bytes = hasher.finalize();

        // Decrypt data
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key_bytes));
        let plaintext = cipher.decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
            .map_err(|e| format!("AES decryption failed (incorrect password?): {}", e))?;

        // Write decrypted data to destination
        let mut out_file = File::create(&dest_path)
            .map_err(|e| format!("Failed to create decrypted destination file: {}", e))?;
        out_file.write_all(&plaintext)
            .map_err(|e| format!("Failed to write decrypted data: {}", e))?;

        Ok(())
    })
    .await
    .map_err(|e| format!("Task execution failed: {}", e))?
}
