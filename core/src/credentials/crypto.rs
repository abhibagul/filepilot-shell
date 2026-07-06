use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use pbkdf2::pbkdf2;
use sha2::Sha256;
use rand::RngCore;

pub fn derive_key(password: &str, salt: &[u8]) -> [u8; 32] {
    let mut key = [0u8; 32];
    // pbkdf2 with HMAC-SHA256, 10,000 iterations
    pbkdf2::<pbkdf2::hmac::SimpleHmac<Sha256>>(
        password.as_bytes(),
        salt,
        10_000,
        &mut key,
    ).unwrap();
    key
}

pub fn encrypt(plaintext: &str, password: &str) -> Result<String, String> {
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut salt);
    rng.fill_bytes(&mut nonce_bytes);

    let key = derive_key(password, &salt);

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("cipher init error: {}", e))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| format!("encryption error: {}", e))?;

    let mut combined = Vec::new();
    combined.extend_from_slice(&salt);
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&ciphertext);

    let hex_encoded = combined
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect::<String>();
    Ok(hex_encoded)
}

pub fn decrypt(ciphertext_hex: &str, password: &str) -> Result<String, String> {
    let combined = parse_hex(ciphertext_hex)
        .map_err(|_| "invalid hex format".to_string())?;

    if combined.len() < 16 + 12 {
        return Err("ciphertext too short".to_string());
    }

    let salt = &combined[0..16];
    let nonce_bytes = &combined[16..28];
    let ciphertext = &combined[28..];

    let key = derive_key(password, salt);

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("cipher init error: {}", e))?;
    let nonce = Nonce::from_slice(nonce_bytes);
    let decrypted_bytes = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|e| format!("decryption failed: {}", e))?;

    String::from_utf8(decrypted_bytes)
        .map_err(|e| format!("invalid utf8 output: {}", e))
}

fn parse_hex(hex: &str) -> Result<Vec<u8>, String> {
    if hex.len() % 2 != 0 {
        return Err("Odd length".to_string());
    }
    let mut bytes = Vec::new();
    for i in (0..hex.len()).step_by(2) {
        let b = u8::from_str_radix(&hex[i..i+2], 16)
            .map_err(|e| e.to_string())?;
        bytes.push(b);
    }
    Ok(bytes)
}
