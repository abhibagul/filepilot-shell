import React, { useState } from 'react';
import { useConnectionStore } from '../../stores/connectionStore';
import type { Protocol } from '../../types/connection';
import * as api from '../../lib/tauri-api';

export const QuickConnectBar: React.FC = () => {
  const { activeConnection, isConnecting, connect } = useConnectionStore();
  const [protocol, setProtocol] = useState<Protocol>('sftp');
  const [host, setHost] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [port, setPort] = useState('22');
  const [isTesting, setIsTesting] = useState(false);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!host) return;
    
    let targetPort: number | undefined = undefined;
    if (port) {
      targetPort = parseInt(port, 10);
    } else {
      if (protocol === 'sftp') targetPort = 22;
      else if (protocol === 'ftp' || protocol === 'ftps') targetPort = 21;
    }

    try {
      await connect({
        protocol,
        host,
        port: targetPort,
        username: username || undefined,
        password: password || undefined,
      });
    } catch (err) {
      console.error(err);
    }
  };

  const handleTest = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!host) {
      alert('Please enter a host to test connection.');
      return;
    }
    
    let targetPort: number | undefined = undefined;
    if (port) {
      targetPort = parseInt(port, 10);
    } else {
      if (protocol === 'sftp') targetPort = 22;
      else if (protocol === 'ftp' || protocol === 'ftps') targetPort = 21;
    }

    setIsTesting(true);
    try {
      await api.testConnection({
        protocol,
        host,
        port: targetPort,
        username: username || undefined,
        password: password || undefined,
      });
      alert('Connection test successful! Valid host and credentials.');
    } catch (err) {
      alert(`Connection test failed: ${err}`);
    } finally {
      setIsTesting(false);
    }
  };

  if (activeConnection) {
    return null;
  }

  return (
    <form
      onSubmit={handleConnect}
      className="flex items-center gap-4 bg-surface-2 border-b border-border px-4 py-1.5 text-sm flex-wrap lg:flex-nowrap shrink-0"
    >
      <div className="flex items-center gap-2">
        <label className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Protocol</label>
        <select
          value={protocol}
          onChange={(e) => {
            const proto = e.target.value as Protocol;
            setProtocol(proto);
            if (proto === 'sftp') setPort('22');
            else if (proto === 'ftp' || proto === 'ftps') setPort('21');
            else setPort('');
          }}
          className="bg-surface-1 border border-border text-text-primary rounded px-2 h-8 focus:outline-none focus:border-[#00b857] text-xs font-semibold cursor-pointer"
        >
          <option value="sftp">SFTP</option>
          <option value="ftp">FTP</option>
          <option value="ftps">FTPS</option>
        </select>
      </div>

      <div className="flex-1 min-w-[150px] flex items-center gap-2">
        <label className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Host</label>
        <input
          type="text"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="e.g. sftp.example.com"
          required
          className="w-full h-8 bg-surface-1 border border-border text-text-primary rounded px-2.5 text-xs placeholder:text-text-muted focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/40"
        />
      </div>

      <div className="w-[120px] flex items-center gap-2">
        <label className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">User</label>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username"
          className="w-full h-8 bg-surface-1 border border-border text-text-primary rounded px-2.5 text-xs placeholder:text-text-muted focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/40"
        />
      </div>

      <div className="w-[120px] flex items-center gap-2">
        <label className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Pass</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          className="w-full h-8 bg-surface-1 border border-border text-text-primary rounded px-2.5 text-xs placeholder:text-text-muted focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/40"
        />
      </div>

      <div className="w-[70px] flex items-center gap-2">
        <label className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Port</label>
        <input
          type="number"
          value={port}
          onChange={(e) => setPort(e.target.value)}
          placeholder="22"
          className="w-full h-8 bg-surface-1 border border-border text-text-primary rounded px-2.5 text-xs placeholder:text-text-muted focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/40"
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleTest}
          disabled={isConnecting || isTesting}
          className="h-8 flex items-center justify-center bg-surface-1 hover:bg-surface-hover disabled:opacity-50 border border-border text-text-primary text-xs px-3.5 rounded font-semibold cursor-pointer transition-colors shadow-sm"
        >
          {isTesting ? 'Testing...' : 'Test Connection'}
        </button>
        <button
          type="submit"
          disabled={isConnecting}
          className="h-8 flex items-center justify-center bg-brand-500 hover:bg-brand-600 disabled:opacity-50 border border-brand-600 text-white text-xs px-4 rounded font-bold cursor-pointer transition-colors shadow-sm"
        >
          {isConnecting ? 'Connecting...' : 'Quick Connect'}
        </button>
      </div>
    </form>
  );
};
