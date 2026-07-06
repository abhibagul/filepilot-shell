use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::HashMap;

use crate::provider::Protocol;

/// A saved connection profile.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionProfile {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub credential_id: Option<String>,
    #[serde(default)]
    pub options: HashMap<String, String>,
    pub folder: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

impl ConnectionProfile {
    /// Convert to a ConnectionConfig for use with a provider.
    pub fn to_connection_config(&self) -> crate::provider::ConnectionConfig {
        crate::provider::ConnectionConfig {
            protocol: self.protocol,
            host: self.host.clone(),
            port: self.port,
            username: self.username.clone(),
            credential_id: self.credential_id.clone(),
            options: self.options.clone(),
        }
    }
}

/// Create a new connection profile.
pub async fn create_profile(
    pool: &SqlitePool,
    profile: &ConnectionProfile,
) -> Result<(), crate::error::FilePilotError> {
    let protocol = serde_json::to_string(&profile.protocol).unwrap_or_default();
    let protocol = protocol.trim_matches('"');
    let options = serde_json::to_string(&profile.options).unwrap_or_default();
    let tags = serde_json::to_string(&profile.tags).unwrap_or_default();
    let port = profile.port.map(|p| p as i64);

    sqlx::query(
        r#"
        INSERT INTO connection_profiles (id, name, protocol, host, port, username, credential_id, options, folder, tags)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&profile.id)
    .bind(&profile.name)
    .bind(protocol)
    .bind(&profile.host)
    .bind(port)
    .bind(&profile.username)
    .bind(&profile.credential_id)
    .bind(&options)
    .bind(&profile.folder)
    .bind(&tags)
    .execute(pool)
    .await
    .map_err(|e| crate::error::FilePilotError::Database(e.to_string()))?;

    Ok(())
}

/// List all connection profiles.
pub async fn list_profiles(
    pool: &SqlitePool,
) -> Result<Vec<ConnectionProfile>, crate::error::FilePilotError> {
    let rows = sqlx::query_as::<_, ProfileRow>(
        "SELECT id, name, protocol, host, port, username, credential_id, options, folder, tags, created_at, updated_at FROM connection_profiles ORDER BY name"
    )
    .fetch_all(pool)
    .await
    .map_err(|e| crate::error::FilePilotError::Database(e.to_string()))?;

    Ok(rows.into_iter().map(|r| r.into()).collect())
}

/// Delete a connection profile by ID.
pub async fn delete_profile(
    pool: &SqlitePool,
    id: &str,
) -> Result<(), crate::error::FilePilotError> {
    sqlx::query("DELETE FROM connection_profiles WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| crate::error::FilePilotError::Database(e.to_string()))?;

    Ok(())
}

/// Update an existing profile.
pub async fn update_profile(
    pool: &SqlitePool,
    profile: &ConnectionProfile,
) -> Result<(), crate::error::FilePilotError> {
    let protocol = serde_json::to_string(&profile.protocol).unwrap_or_default();
    let protocol = protocol.trim_matches('"');
    let options = serde_json::to_string(&profile.options).unwrap_or_default();
    let tags = serde_json::to_string(&profile.tags).unwrap_or_default();
    let port = profile.port.map(|p| p as i64);

    sqlx::query(
        r#"
        UPDATE connection_profiles
        SET name = ?, protocol = ?, host = ?, port = ?, username = ?, credential_id = ?,
            options = ?, folder = ?, tags = ?, updated_at = datetime('now')
        WHERE id = ?
        "#,
    )
    .bind(&profile.name)
    .bind(protocol)
    .bind(&profile.host)
    .bind(port)
    .bind(&profile.username)
    .bind(&profile.credential_id)
    .bind(&options)
    .bind(&profile.folder)
    .bind(&tags)
    .bind(&profile.id)
    .execute(pool)
    .await
    .map_err(|e| crate::error::FilePilotError::Database(e.to_string()))?;

    Ok(())
}

/// Get a single profile by ID.
pub async fn get_profile(
    pool: &SqlitePool,
    id: &str,
) -> Result<ConnectionProfile, crate::error::FilePilotError> {
    let row = sqlx::query_as::<_, ProfileRow>(
        "SELECT id, name, protocol, host, port, username, credential_id, options, folder, tags, created_at, updated_at FROM connection_profiles WHERE id = ?"
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .map_err(|e| crate::error::FilePilotError::Database(e.to_string()))?;

    Ok(row.into())
}

// ── Internal row type for sqlx ──────────────────────────────────────────

#[derive(sqlx::FromRow)]
struct ProfileRow {
    id: String,
    name: String,
    protocol: String,
    host: String,
    port: Option<i64>,
    username: Option<String>,
    credential_id: Option<String>,
    options: String,
    folder: Option<String>,
    tags: String,
    created_at: Option<String>,
    updated_at: Option<String>,
}

impl From<ProfileRow> for ConnectionProfile {
    fn from(row: ProfileRow) -> Self {
        let protocol: Protocol =
            serde_json::from_str(&format!("\"{}\"", row.protocol)).unwrap_or(Protocol::Sftp);
        let options: HashMap<String, String> =
            serde_json::from_str(&row.options).unwrap_or_default();
        let tags: Vec<String> = serde_json::from_str(&row.tags).unwrap_or_default();

        ConnectionProfile {
            id: row.id,
            name: row.name,
            protocol,
            host: row.host,
            port: row.port.map(|p| p as u16),
            username: row.username,
            credential_id: row.credential_id,
            options,
            folder: row.folder,
            tags,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}
