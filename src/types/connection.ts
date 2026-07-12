export type Protocol = 'sftp' | 'ftp' | 'ftps' | 'webdav' | 's3' | 'googledrive' | 'dropbox' | 'azureblob' | 'onedrive' | 'local' | string;

export interface ConnectionProfile {
  id: string;
  name: string;
  protocol: Protocol;
  host: string;
  port?: number;
  username?: string;
  credential_id?: string;
  options: Record<string, string>;
  folder?: string;
  tags: string[];
  created_at?: string;
  updated_at?: string;
}

export interface ConnectionInfo {
  connection_id: string;
  protocol: string;
  host: string;
  connected: boolean;
}

export interface ConnectRequest {
  protocol: Protocol;
  host: string;
  port?: number;
  username?: string;
  password?: string;
  options?: Record<string, string>;
  profile_id?: string;
  requestId?: string;
}
