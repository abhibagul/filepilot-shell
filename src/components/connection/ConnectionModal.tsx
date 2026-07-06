import { useState } from 'react';
import { X, Loader2, AlertCircle, Server } from 'lucide-react';
import { useConnectionStore } from '../../stores/connectionStore';
import { useSecurityStore } from '../../stores/securityStore';
import { MasterPasswordModal } from './MasterPasswordModal';
import type { Protocol } from '../../types/connection';
import * as api from '../../lib/tauri-api';

interface ConnectionModalProps {
  onClose: () => void;
}

const PROTOCOLS: { value: Protocol; label: string; port: number }[] = [
  { value: 'sftp', label: 'SFTP', port: 22 },
  { value: 'ftp', label: 'FTP', port: 21 },
  { value: 'ftps', label: 'FTPS', port: 990 },
  { value: 'webdav', label: 'WebDAV', port: 443 },
  { value: 's3', label: 'S3', port: 443 },
];

export function ConnectionModal({ onClose }: ConnectionModalProps) {
  const connect = useConnectionStore((s) => s.connect);
  const saveProfile = useConnectionStore((s) => s.saveProfile);
  const isConnecting = useConnectionStore((s) => s.isConnecting);
  const connectionError = useConnectionStore((s) => s.connectionError);
  const clearError = useConnectionStore((s) => s.clearError);

  const isMasterSet = useSecurityStore((s) => s.isMasterSet);

  const [protocol, setProtocol] = useState<Protocol>('sftp');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [s3Region, setS3Region] = useState('us-east-1');
  const [s3Endpoint, setS3Endpoint] = useState('');
  const [profileName, setProfileName] = useState('');
  const [saveAsProfile, setSaveAsProfile] = useState(false);
  const [showSetupMaster, setShowSetupMaster] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testSuccess, setTestSuccess] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<'password' | 'keypair'>('password');
  const [privateKey, setPrivateKey] = useState('');
  const [privateKeyPassphrase, setPrivateKeyPassphrase] = useState('');
  const [privateKeyFilename, setPrivateKeyFilename] = useState('');
  const [keyInputType, setKeyInputType] = useState<'file' | 'text'>('file');

  const [jumpEnabled, setJumpEnabled] = useState(false);
  const [jumpHost, setJumpHost] = useState('');
  const [jumpPort, setJumpPort] = useState('22');
  const [jumpUsername, setJumpUsername] = useState('');
  const [jumpAuthMode, setJumpAuthMode] = useState<'password' | 'keypair'>('password');
  const [jumpPassword, setJumpPassword] = useState('');
  const [jumpPrivateKey, setJumpPrivateKey] = useState('');
  const [jumpPrivateKeyFilename, setJumpPrivateKeyFilename] = useState('');
  const [jumpKeyInputType, setJumpKeyInputType] = useState<'file' | 'text'>('file');

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPrivateKeyFilename(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      setPrivateKey(text);
    };
    reader.readAsText(file);
  };

  const handleJumpFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setJumpPrivateKeyFilename(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      setJumpPrivateKey(text);
    };
    reader.readAsText(file);
  };

  const buildOptions = () => {
    const options: Record<string, string> = {};
    if (protocol === 's3') {
      if (s3Region) options.region = s3Region;
      if (s3Endpoint) options.endpoint = s3Endpoint;
    }
    if (protocol === 'sftp') {
      if (authMode === 'keypair') {
        if (privateKey) options.private_key = privateKey;
        if (privateKeyPassphrase) options.private_key_passphrase = privateKeyPassphrase;
      }
      if (jumpEnabled && jumpHost) {
        options.jump_host = jumpHost;
        options.jump_port = jumpPort || '22';
        options.jump_username = jumpUsername || 'root';
        options.jump_auth_mode = jumpAuthMode;
        if (jumpAuthMode === 'keypair') {
          options.jump_private_key = jumpPrivateKey;
        } else {
          options.jump_password = jumpPassword;
        }
      }
    }
    return options;
  };

  const handleTestConnection = async () => {
    clearError();
    setTestSuccess(null);
    setIsTesting(true);
    try {
      const options = buildOptions();
      const reqPassword = (protocol === 'sftp' && authMode === 'keypair') ? undefined : (password || undefined);

      await api.testConnection({
        protocol,
        host,
        port: protocol === 's3' || protocol === 'webdav' ? undefined : (parseInt(port) || undefined),
        username: username || undefined,
        password: reqPassword,
        options,
      });

      setTestSuccess('Connection test successful! Valid host and credentials.');
      setTimeout(() => setTestSuccess(null), 4000);
    } catch (err: any) {
      useConnectionStore.setState({ connectionError: String(err) });
    } finally {
      setIsTesting(false);
    }
  };

  const handleConnect = async () => {
    clearError();
    try {
      const options = buildOptions();
      const reqPassword = (protocol === 'sftp' && authMode === 'keypair') ? undefined : (password || undefined);

      await connect({
        protocol,
        host,
        port: protocol === 's3' || protocol === 'webdav' ? undefined : (parseInt(port) || undefined),
        username: username || undefined,
        password: reqPassword,
        options,
      });

      // Save profile if checkbox is checked
      if (saveAsProfile && profileName) {
        await saveProfile({
          id: crypto.randomUUID(),
          name: profileName,
          protocol,
          host,
          port: protocol === 's3' || protocol === 'webdav' ? undefined : (parseInt(port) || undefined),
          username: username || undefined,
          credential_id: reqPassword,
          options,
          tags: [],
        }, reqPassword);
      }

      onClose();
    } catch {
      // Error is set in the store
    }
  };

  const handleProtocolChange = (p: Protocol) => {
    setProtocol(p);
    const proto = PROTOCOLS.find((pr) => pr.value === p);
    if (proto) setPort(proto.port.toString());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal Box */}
      <div className="relative w-full max-w-md bg-surface-1 text-text-primary border border-border rounded-xl shadow-2xl overflow-hidden animate-fade-in flex flex-col text-xs max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-2 shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-[#00b857]/10 text-[#00b857]">
              <Server size={15} />
            </div>
            <h2 className="text-sm font-bold text-text-primary">Quick Connect</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors border-none bg-transparent cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body (Scrollable) */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Protocol selector */}
          <div>
            <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5 animate-fade-in text-left">
              Protocol
            </label>
            <div className="flex gap-1 bg-surface-2 p-0.5 rounded-lg border border-border">
              {PROTOCOLS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => handleProtocolChange(p.value)}
                  className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition-all duration-100 border-none cursor-pointer
                              ${protocol === p.value
                                ? 'bg-brand-500 text-white shadow-sm'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover hover:text-text-primary'
                              }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Host + Port */}
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                {protocol === 's3' ? 'S3 Bucket Name' : protocol === 'webdav' ? 'WebDAV Endpoint URL' : 'Host'}
              </label>
              <input
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder={protocol === 'webdav' ? 'https://example.com/dav' : 'example.com'}
                className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-slate-350 dark:hover:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100
                           placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20
                           transition-all duration-150"
              />
            </div>
            {protocol !== 's3' && protocol !== 'webdav' && (
              <div className="w-20 animate-fade-in">
                <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                  Port
                </label>
                <input
                  type="text"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-slate-350 dark:hover:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100
                             focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20
                             transition-all duration-150"
                />
              </div>
            )}
          </div>

          {/* S3 Options */}
          {protocol === 's3' && (
            <div className="grid grid-cols-2 gap-3 animate-fade-in text-left">
              <div>
                <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                  Region
                </label>
                <input
                  type="text"
                  value={s3Region}
                  onChange={(e) => setS3Region(e.target.value)}
                  placeholder="us-east-1"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                             focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                             transition-all duration-150"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                  Custom Endpoint (Optional)
                </label>
                <input
                  type="text"
                  value={s3Endpoint}
                  onChange={(e) => setS3Endpoint(e.target.value)}
                  placeholder="https://r2.cloudflare.com"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                             focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                             transition-all duration-150"
                />
              </div>
            </div>
          )}

          {/* Username */}
          <div className="text-left">
            <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
              {protocol === 's3' ? 'Access Key ID' : 'Username'}
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={protocol === 's3' ? 'AKIA...' : 'root'}
              className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                         placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                         transition-all duration-150"
            />
          </div>

          {/* Authentication Mode (SFTP only) */}
          {protocol === 'sftp' && (
            <div className="text-left">
              <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                Authentication Mode
              </label>
              <div className="flex gap-1 bg-surface-2 p-0.5 rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() => setAuthMode('password')}
                  className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-all duration-100 border-none cursor-pointer
                              ${authMode === 'password'
                                ? 'bg-brand-500 text-white shadow-sm'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover'
                              }`}
                >
                  Password
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('keypair')}
                  className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-all duration-100 border-none cursor-pointer
                              ${authMode === 'keypair'
                                ? 'bg-brand-500 text-white shadow-sm'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover'
                              }`}
                >
                  SSH Private Key
                </button>
              </div>
            </div>
          )}

          {/* Password Auth */}
          {(protocol !== 'sftp' || authMode === 'password') && (
            <div className="text-left">
              <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                {protocol === 's3' ? 'Secret Access Key' : 'Password'}
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                           placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                           transition-all duration-150"
              />
            </div>
          )}

          {/* SSH Private Key Auth */}
          {protocol === 'sftp' && authMode === 'keypair' && (
            <div className="space-y-3.5 animate-fade-in text-left">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider">
                    SSH Private Key
                  </label>
                  <div className="flex gap-2 text-[9px] font-bold">
                    <button
                      type="button"
                      onClick={() => setKeyInputType('file')}
                      className={`bg-transparent border-none cursor-pointer ${keyInputType === 'file' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                    >
                      Upload File
                    </button>
                    <button
                      type="button"
                      onClick={() => setKeyInputType('text')}
                      className={`bg-transparent border-none cursor-pointer ${keyInputType === 'text' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                    >
                      Paste Text
                    </button>
                  </div>
                </div>

                {keyInputType === 'file' ? (
                  <div className="flex items-center gap-2">
                    <label className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-border hover:border-brand-500 hover:bg-surface-hover rounded-lg cursor-pointer transition-colors text-text-secondary hover:text-text-primary">
                      <svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
                      <span className="font-semibold text-xs truncate max-w-[200px]">
                        {privateKeyFilename || "Choose PEM/PPK Key File"}
                      </span>
                      <input
                        type="file"
                        onChange={handleFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <textarea
                    value={privateKey}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;..."
                    className="w-full h-24 px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-[10.5px] font-mono text-text-primary
                               placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                               transition-all duration-150 resize-y"
                  />
                )}
              </div>

              <div>
                <label className="block text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                  Private Key Passphrase (Optional)
                </label>
                <input
                  type="password"
                  value={privateKeyPassphrase}
                  onChange={(e) => setPrivateKeyPassphrase(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                             placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                             transition-all duration-150"
                />
              </div>
            </div>
          )}

          {/* Bastion / Jump Server Collapsible Form */}
          {protocol === 'sftp' && (
            <div className="border border-border rounded-lg p-3 bg-surface-2/50 space-y-3 text-left">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={jumpEnabled}
                  onChange={(e) => setJumpEnabled(e.target.checked)}
                  className="rounded border-border text-brand-500 focus:ring-brand-500/30"
                />
                <span className="text-[10px] font-extrabold text-text-secondary uppercase tracking-wider">Use SSH Bastion / Jump Server</span>
              </label>

              {jumpEnabled && (
                <div className="space-y-3 pt-2.5 border-t border-border animate-fade-in">
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                        Bastion Host
                      </label>
                      <input
                        type="text"
                        value={jumpHost}
                        onChange={(e) => setJumpHost(e.target.value)}
                        placeholder="bastion.example.com"
                        className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                      />
                    </div>
                    <div className="w-16">
                      <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                        Port
                      </label>
                      <input
                        type="text"
                        value={jumpPort}
                        onChange={(e) => setJumpPort(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                        Bastion Username
                      </label>
                      <input
                        type="text"
                        value={jumpUsername}
                        onChange={(e) => setJumpUsername(e.target.value)}
                        placeholder="bastion-user"
                        className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                      />
                    </div>
                    <div className="flex-1">
                      <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                        Auth Mode
                      </label>
                      <select
                        value={jumpAuthMode}
                        onChange={(e) => setJumpAuthMode(e.target.value as 'password' | 'keypair')}
                        className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500"
                      >
                        <option value="password">Password</option>
                        <option value="keypair">SSH Private Key</option>
                      </select>
                    </div>
                  </div>

                  {jumpAuthMode === 'password' ? (
                    <div>
                      <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                        Bastion Password
                      </label>
                      <input
                        type="password"
                        value={jumpPassword}
                        onChange={(e) => setJumpPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider">
                          Bastion Private Key
                        </label>
                        <div className="flex gap-2 text-[8px] font-bold">
                          <button
                            type="button"
                            onClick={() => setJumpKeyInputType('file')}
                            className={`bg-transparent border-none cursor-pointer ${jumpKeyInputType === 'file' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                          >
                            Upload File
                          </button>
                          <button
                            type="button"
                            onClick={() => setJumpKeyInputType('text')}
                            className={`bg-transparent border-none cursor-pointer ${jumpKeyInputType === 'text' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                          >
                            Paste Text
                          </button>
                        </div>
                      </div>

                      {jumpKeyInputType === 'file' ? (
                        <label className="flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-border hover:border-brand-500 hover:bg-surface-hover rounded-lg cursor-pointer transition-colors text-text-secondary hover:text-text-primary">
                          <svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
                          <span className="font-semibold text-xs truncate max-w-[200px]">
                            {jumpPrivateKeyFilename || "Choose PEM/PPK Key"}
                          </span>
                          <input
                            type="file"
                            onChange={handleJumpFileChange}
                            className="hidden"
                          />
                        </label>
                      ) : (
                        <textarea
                          value={jumpPrivateKey}
                          onChange={(e) => setJumpPrivateKey(e.target.value)}
                          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;..."
                          className="w-full h-20 px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-[10.5px] font-mono text-text-primary resize-y focus:outline-none focus:border-brand-500"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Save as profile */}
          <div className="space-y-2 pt-1 text-left">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsProfile}
                onChange={(e) => setSaveAsProfile(e.target.checked)}
                className="rounded border-border text-brand-500 focus:ring-brand-500/30"
              />
              <span className="text-xs font-semibold text-text-secondary">Save as connection profile</span>
            </label>
            {saveAsProfile && (
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="My Server Name"
                className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                           placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                           transition-all duration-150 animate-fade-in"
              />
            )}
          </div>

          {/* Error */}
          {connectionError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/50 text-red-600 dark:text-red-400 animate-fade-in text-left">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed">{connectionError}</p>
            </div>
          )}

          {/* Test Success */}
          {testSuccess && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-green-50 dark:bg-green-950/20 border border-green-100 dark:border-green-900/50 text-green-700 dark:text-green-400 animate-fade-in text-left">
              <AlertCircle size={14} className="shrink-0 mt-0.5 text-green-600" />
              <p className="text-xs leading-relaxed">{testSuccess}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-border bg-surface-2 shrink-0">
          {!isMasterSet && (
            <button
              type="button"
              onClick={() => setShowSetupMaster(true)}
              className="mr-auto text-[10px] text-brand-500 hover:text-brand-600 font-bold cursor-pointer border-none bg-transparent"
            >
              Enable Master Password
            </button>
          )}
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={!host || isConnecting || isTesting}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-brand-500 hover:bg-brand-500/10 disabled:opacity-30 disabled:pointer-events-none transition-colors duration-100 border-none bg-transparent cursor-pointer flex items-center gap-1.5"
          >
            {isTesting ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                Testing…
              </>
            ) : (
              'Test Connection'
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-bold text-text-secondary hover:bg-surface-hover transition-colors duration-100 border-none bg-transparent cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConnect}
            disabled={!host || isConnecting}
            className="flex items-center gap-1.5 px-5 py-1.5 rounded-lg text-xs font-bold
                       bg-brand-500 hover:bg-brand-600 text-white
                       disabled:opacity-50 disabled:cursor-not-allowed
                       transition-all duration-100 border-none cursor-pointer"
          >
            {isConnecting ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                Connecting…
              </>
            ) : (
              'Connect'
            )}
          </button>
        </div>
      </div>

      {showSetupMaster && (
        <MasterPasswordModal
          isOpen={showSetupMaster}
          onClose={() => setShowSetupMaster(false)}
          mode="setup"
        />
      )}
    </div>
  );
}
