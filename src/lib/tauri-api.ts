import { invoke } from '@tauri-apps/api/core';
import type { ConnectRequest, ConnectionInfo, ConnectionProfile } from '../types/connection';
import type { RemoteEntry } from '../types/file';
import { useConnectionStore } from '../stores/connectionStore';
import { useToastStore } from '../stores/toastStore';

function checkWriteLock(connectionId: string | null) {
  if (!connectionId || connectionId === 'local') return;
  const connState = useConnectionStore.getState();
  const activeProfileId = connState.activeProfileId;
  const profiles = connState.profiles;
  if (activeProfileId) {
    const profile = profiles.find(p => p.id === activeProfileId);
    if (profile && profile.options && (profile.options.legal_hold === 'true' || profile.options.legal_hold_freeze_writes === 'true')) {
      useToastStore.getState().addToast(
        "Preservation Hold Active: Modifications are blocked by Legal Hold.",
        "error",
        8000
      );
      throw new Error("Preservation Hold active: Modifications are blocked by Legal Hold.");
    }
  }
}

// ── Connection ────────────────────────────────────────────────────

export async function connectToServer(request: ConnectRequest): Promise<ConnectionInfo> {
  return invoke('connect_to_server', { request });
}

export async function logFrontendMsg(msg: string): Promise<void> {
  return invoke('log_frontend_msg', { msg });
}

export async function testConnection(request: ConnectRequest): Promise<void> {
  return invoke('test_connection', { request });
}

export async function disconnectFromServer(connectionId: string): Promise<void> {
  return invoke('disconnect_from_server', { connectionId });
}

export async function getConnectionStatus(): Promise<ConnectionInfo[]> {
  return invoke('get_connection_status');
}

export interface ListingResult {
  resolved_path: string;
  entries: RemoteEntry[];
}

export async function listDirectory(connectionId: string, path: string): Promise<ListingResult> {
  return invoke('list_directory', { connectionId, path });
}

export async function listLocalDirectory(path: string): Promise<ListingResult> {
  return invoke('list_local_directory', { path });
}

export async function createDirectory(connectionId: string, path: string, recursive: boolean = true): Promise<void> {
  checkWriteLock(connectionId);
  return invoke('create_directory', { connectionId, path, recursive });
}

export async function deleteEntry(connectionId: string, path: string, isDirectory: boolean): Promise<void> {
  checkWriteLock(connectionId);
  return invoke('delete_entry', { connectionId, path, isDirectory });
}

export async function renameEntry(connectionId: string, oldPath: string, newPath: string): Promise<void> {
  checkWriteLock(connectionId);
  return invoke('rename_entry', { connectionId, oldPath, newPath });
}

export async function getSystemDrives(): Promise<string[]> {
  return invoke('get_system_drives');
}

export async function setPermissions(connectionId: string, path: string, permissions: string): Promise<void> {
  checkWriteLock(connectionId);
  return invoke('set_permissions', { connectionId, path, permissions });
}

export async function readFileContent(connectionId: string, path: string): Promise<string> {
  return invoke('read_file_content', { connectionId, path });
}

export async function readFileBinary(connectionId: string, path: string): Promise<string> {
  return invoke('read_file_binary', { connectionId, path });
}

export async function writeFileContent(connectionId: string, path: string, content: string): Promise<void> {
  checkWriteLock(connectionId);
  return invoke('write_file_content', { connectionId, path, content });
}

export async function searchFiles(connectionId: string, basePath: string, query: string): Promise<RemoteEntry[]> {
  return invoke('search_files', { connectionId, basePath, query });
}

// ── Transfers ─────────────────────────────────────────────────────

export async function uploadFile(connectionId: string, localPath: string, remotePath: string): Promise<string> {
  checkWriteLock(connectionId);
  return invoke('upload_file', { connectionId, localPath, remotePath });
}

export async function downloadFile(connectionId: string, remotePath: string, localPath: string): Promise<string> {
  return invoke('download_file', { connectionId, remotePath, localPath });
}

export async function pauseTransfer(id: string): Promise<void> {
  return invoke('pause_transfer', { id });
}

export async function resumeTransfer(id: string): Promise<void> {
  return invoke('resume_transfer', { id });
}

export async function cancelTransfer(id: string): Promise<void> {
  return invoke('cancel_transfer', { id });
}

export async function setTransferSpeedLimit(id: string, limit: number): Promise<void> {
  return invoke('set_transfer_speed_limit', { id, limit });
}

export async function setGlobalSpeedLimit(limit: number): Promise<void> {
  return invoke('set_global_speed_limit', { limit });
}

export async function exportTransferAuditLog(history: any[]): Promise<boolean> {
  return invoke('export_transfer_audit_log', { history });
}

export async function migrateFolders(
  srcConnId: string | null,
  srcPath: string,
  destConnId: string | null,
  destPath: string,
  deleteSource: boolean
): Promise<string> {
  checkWriteLock(destConnId);
  if (deleteSource) {
    checkWriteLock(srcConnId);
  }
  return invoke('migrate_folders', {
    srcConnId,
    srcPath,
    destConnId,
    destPath,
    deleteSource
  });
}

// ── Profiles ──────────────────────────────────────────────────────

export async function saveProfile(profile: ConnectionProfile, password?: string): Promise<void> {
  return invoke('save_profile', { profile, password });
}

export async function listProfiles(): Promise<ConnectionProfile[]> {
  return invoke('list_profiles');
}

export async function deleteProfile(id: string): Promise<void> {
  return invoke('delete_profile', { id });
}

export async function updateProfile(profile: ConnectionProfile, password?: string): Promise<void> {
  return invoke('update_profile', { profile, password });
}

export async function duplicateProfile(id: string): Promise<void> {
  return invoke('duplicate_profile', { id });
}

// ── Security ──────────────────────────────────────────────────────

export async function isMasterPasswordSet(): Promise<boolean> {
  return invoke('is_master_password_set');
}

export async function setupMasterPassword(password: string): Promise<void> {
  return invoke('setup_master_password', { password });
}

export async function unlockCredentials(password: string): Promise<boolean> {
  return invoke('unlock_credentials', { password });
}

export async function lockCredentials(): Promise<void> {
  return invoke('lock_credentials');
}

export async function isCredentialsUnlocked(): Promise<boolean> {
  return invoke('is_credentials_unlocked');
}

// ── Settings ──────────────────────────────────────────────────────

export interface AppInfo {
  name: string;
  version: string;
  supported_protocols: string[];
}

export async function getAppInfo(): Promise<AppInfo> {
  return invoke('get_app_info');
}

export async function saveSetting(key: string, value: string): Promise<void> {
  return invoke('save_setting', { key, value });
}

export async function getSetting(key: string): Promise<string | null> {
  return invoke('get_setting', { key });
}

export async function testWebhookNotification(): Promise<void> {
  return invoke('test_webhook_notification');
}

export async function fetchVaultProfiles(vaultId: string, url: string, token: string): Promise<any> {
  return invoke('fetch_vault_profiles', { vaultId, url, token });
}

export async function getFileMetadata(connectionId: string, path: string): Promise<any> {
  return invoke('get_file_metadata', { connectionId, path });
}

export async function copyLocalFiles(sources: string[], destDir: string): Promise<void> {
  return invoke('copy_local_files', { sources, destDir });
}

export async function downloadUrlToPath(
  url: string,
  destConnectionId: string | null,
  destPath: string
): Promise<void> {
  return invoke('download_url_to_path', { url, destConnectionId, destPath });
}

// ── Queue XML ─────────────────────────────────────────────────────

export async function exportQueueToXml(xmlContent: string): Promise<boolean> {
  return invoke('export_queue_to_xml', { xmlContent });
}

export async function importQueueFromXml(): Promise<string | null> {
  return invoke('import_queue_from_xml');
}

// ── Scheduler ─────────────────────────────────────────────────────

export interface SyncJob {
  id: string;
  name: string;
  source_profile?: string;
  source_path: string;
  dest_profile?: string;
  dest_path: string;
  direction: string;
  schedule: string;
  enabled: number;
  last_run?: string;
  created_at: string;
}

export async function listSyncJobs(): Promise<SyncJob[]> {
  return invoke('list_sync_jobs');
}

export async function createSyncJob(
  name: string,
  sourceProfile: string | null,
  sourcePath: string,
  destProfile: string | null,
  destPath: string,
  direction: string,
  schedule: string
): Promise<string> {
  return invoke('create_sync_job', {
    name,
    sourceProfile,
    sourcePath,
    destProfile,
    destPath,
    direction,
    schedule,
  });
}

export async function deleteSyncJob(id: string): Promise<void> {
  return invoke('delete_sync_job', { id });
}

export async function toggleSyncJob(id: string, enabled: boolean): Promise<void> {
  return invoke('toggle_sync_job', { id, enabled });
}

// ── E2EE Profiles Sync ────────────────────────────────────────────

export async function exportEncryptedProfiles(): Promise<boolean> {
  return invoke('export_encrypted_profiles');
}

export async function importEncryptedProfiles(): Promise<boolean> {
  return invoke('import_encrypted_profiles');
}

export async function toggleDevtools(): Promise<void> {
  return invoke('toggle_devtools');
}

export async function executeSshCommand(credentials: any, command: string): Promise<string> {
  return invoke('execute_ssh_command', { credentials, command });
}

export async function encryptFile(srcPath: string, destPath: string, password: string): Promise<void> {
  return invoke('encrypt_file', { srcPath, destPath, password });
}

export async function decryptFile(srcPath: string, destPath: string, password: string): Promise<void> {
  return invoke('decrypt_file', { srcPath, destPath, password });
}

export async function getGitStatus(path: string): Promise<Record<string, 'modified' | 'staged' | 'untracked'>> {
  return invoke('get_git_status', { path });
}

export async function backupRevertFile(connectionId: string, path: string): Promise<string> {
  return invoke('backup_revert_file', { connectionId, path });
}

export async function selectLogFile(): Promise<string | null> {
  return invoke('select_log_file');
}
