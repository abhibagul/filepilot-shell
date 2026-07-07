import { useState } from 'react';
import { FileText, Folder, Calendar, Shield, HardDrive, Hash, Copy, Check, X } from 'lucide-react';
import type { RemoteEntry } from '../../types/file';
import * as api from '../../lib/tauri-api';

interface SinglePropertiesModalProps {
  isOpen: boolean;
  onClose: () => void;
  entry: RemoteEntry;
  pane: 'local' | 'remote';
  connectionId: string | null;
  protocol: string;
}

export function SinglePropertiesModal({
  isOpen,
  onClose,
  entry,
  pane,
  connectionId,
  protocol,
}: SinglePropertiesModalProps) {
  const [checksum, setChecksum] = useState<string>('Click Calculate');
  const [calculating, setCalculating] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const isFolder = entry.entry_type === 'directory';
  const extension = entry.name.split('.').pop()?.toUpperCase() || 'File';
  const fileType = isFolder ? 'Folder' : `${extension} File`;

  const formatBytes = (bytes?: number) => {
    if (bytes === undefined || bytes === null) return '—';
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i] + ` (${bytes.toLocaleString()} bytes)`;
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  };

  const handleCalculateChecksum = async () => {
    if (isFolder || pane === 'remote') return;
    setCalculating(true);
    try {
      const base64 = await api.readFileBinary(connectionId || 'local', entry.path);
      const binaryString = atob(base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      
      const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
      setChecksum(hashHex.toUpperCase());
    } catch (err: any) {
      setChecksum('Calculation failed: ' + err.toString());
    } finally {
      setCalculating(false);
    }
  };

  const handleCopyPath = () => {
    navigator.clipboard.writeText(entry.path);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Modal Box */}
      <div className="relative w-full max-w-sm bg-[#001721] border border-slate-800 rounded-xl shadow-2xl overflow-hidden animate-fade-in text-xs flex flex-col text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800/80 bg-[#001017] shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-[#00b857]/10 text-[#00b857]">
              {isFolder ? <Folder size={15} /> : <FileText size={15} />}
            </div>
            <span className="font-bold text-white text-xs uppercase tracking-wider">Properties</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer border-none bg-transparent"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto max-h-[70vh] scrollbar-thin">
          {/* File Name & Type */}
          <div className="flex items-start gap-3 bg-[#001017]/40 p-3 rounded-lg border border-slate-800/60">
            <div className="p-3 bg-[#001e2b] rounded-lg border border-slate-800 shrink-0 text-[#00b857] flex items-center justify-center">
              {isFolder ? <Folder size={24} /> : <FileText size={24} />}
            </div>
            <div className="min-w-0 flex-1">
              <span className="font-bold text-white text-[13px] truncate block" title={entry.name}>
                {entry.name}
              </span>
              <span className="text-[10px] text-[#00b857] font-semibold mt-0.5 block">{fileType}</span>
            </div>
          </div>

          {/* Properties Grid */}
          <div className="space-y-3">
            {/* Location */}
            <div className="space-y-1">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Location</span>
              <div className="flex items-center gap-1.5 bg-[#001017] border border-slate-800/80 rounded px-2 py-1.5 min-h-[28px]">
                <HardDrive size={11} className="text-slate-500 shrink-0" />
                <span className="font-mono text-[10px] truncate flex-1 text-slate-300" title={entry.path}>
                  {entry.path}
                </span>
                <button
                  onClick={handleCopyPath}
                  className="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded border-none bg-transparent cursor-pointer transition-colors"
                  title="Copy path"
                >
                  {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                </button>
              </div>
            </div>

            {/* Storage Info */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Size</span>
                <span className="text-[10px] text-slate-200 block font-semibold">
                  {isFolder ? '—' : formatBytes(entry.size)}
                </span>
              </div>
              <div>
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Storage Type</span>
                <span className="text-[10px] text-slate-200 block font-semibold uppercase">{protocol}</span>
              </div>
            </div>

            {/* Timestamps */}
            <div>
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Modified Time</span>
              <div className="flex items-center gap-1.5 text-slate-200 font-medium">
                <Calendar size={11} className="text-slate-500" />
                <span>{formatDate(entry.modified)}</span>
              </div>
            </div>

            {/* Permissions / Remote Metadata */}
            <div>
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Permissions</span>
              <div className="flex items-center gap-1.5 text-slate-200 font-medium">
                <Shield size={11} className="text-slate-500" />
                <span className="font-mono">{entry.permissions || '—'}</span>
              </div>
            </div>

            {/* Owner (SFTP/FTP Only) */}
            {pane === 'remote' && entry.owner && (
              <div>
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Owner</span>
                <span className="text-[10px] text-slate-200 block font-mono">{entry.owner}</span>
              </div>
            )}

            {/* MD5 Checksum (Local Files Only) */}
            {pane === 'local' && !isFolder && (
              <div>
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-1">SHA-256 Checksum</span>
                <div className="flex items-center gap-1.5 bg-[#001017] border border-slate-800/80 rounded px-2 py-1.5 font-mono text-[9px] text-slate-350 min-h-[28px] break-all select-all">
                  <Hash size={11} className="text-slate-500 shrink-0" />
                  <span className="flex-1 truncate">{checksum}</span>
                  {checksum === 'Click Calculate' && (
                    <button
                      onClick={handleCalculateChecksum}
                      disabled={calculating}
                      className="px-2 py-0.5 bg-[#00b857] hover:bg-[#009b46] disabled:bg-slate-800 text-white font-sans font-bold text-[8.5px] rounded border-none cursor-pointer transition-all shrink-0"
                    >
                      {calculating ? 'Calculating...' : 'Calculate'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-5 py-4 border-t border-slate-800/85 bg-[#001017] shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white text-[10px] font-bold cursor-pointer border-none uppercase transition-all shadow-sm"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
