import { useState, useEffect } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import * as api from '../../lib/tauri-api';
import type { RemoteEntry } from '../../types/file';

interface ChangePermissionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  entry: RemoteEntry;
  onSuccess: () => void;
}

interface PermGroup {
  read: boolean;
  write: boolean;
  execute: boolean;
}

interface PermSet {
  owner: PermGroup;
  group: PermGroup;
  others: PermGroup;
}

function parsePermissionsToState(perms: string): PermSet {
  // Check if it is a standard Unix format (like -rwxr-xr-x or drwxr-xr-x)
  const clean = perms.startsWith('d') || perms.startsWith('l') || perms.startsWith('-') ? perms.slice(1) : perms;
  
  if (clean.length === 9) {
    return {
      owner: {
        read: clean[0] === 'r',
        write: clean[1] === 'w',
        execute: clean[2] === 'x',
      },
      group: {
        read: clean[3] === 'r',
        write: clean[4] === 'w',
        execute: clean[5] === 'x',
      },
      others: {
        read: clean[6] === 'r',
        write: clean[7] === 'w',
        execute: clean[8] === 'x',
      },
    };
  }

  // Fallback default: rw-r--r-- (644)
  return {
    owner: { read: true, write: true, execute: false },
    group: { read: true, write: false, execute: false },
    others: { read: true, write: false, execute: false },
  };
}

function getOctalString(perms: PermSet): string {
  const getVal = (g: PermGroup) => {
    let val = 0;
    if (g.read) val += 4;
    if (g.write) val += 2;
    if (g.execute) val += 1;
    return val;
  };
  return `${getVal(perms.owner)}${getVal(perms.group)}${getVal(perms.others)}`;
}

export function ChangePermissionsModal({
  isOpen,
  onClose,
  connectionId,
  entry,
  onSuccess,
}: ChangePermissionsModalProps) {
  const [permsState, setPermsState] = useState<PermSet>(() => parsePermissionsToState(entry.permissions || ''));
  const [preset, setPreset] = useState<string>('custom');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const octal = getOctalString(permsState);

  // Sync preset selection with checkbox states
  useEffect(() => {
    if (preset === 'readonly') {
      setPermsState({
        owner: { read: true, write: false, execute: false },
        group: { read: true, write: false, execute: false },
        others: { read: true, write: false, execute: false },
      });
    } else if (preset === 'readwrite') {
      setPermsState({
        owner: { read: true, write: true, execute: false },
        group: { read: true, write: false, execute: false },
        others: { read: true, write: false, execute: false },
      });
    } else if (preset === 'fullaccess') {
      setPermsState({
        owner: { read: true, write: true, execute: true },
        group: { read: true, write: false, execute: true },
        others: { read: true, write: false, execute: true },
      });
    }
  }, [preset]);

  const handleCheckboxChange = (section: 'owner' | 'group' | 'others', field: 'read' | 'write' | 'execute') => {
    setPreset('custom');
    setPermsState((prev) => ({
      ...prev,
      [section]: {
        ...prev[section],
        [field]: !prev[section][field],
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.setPermissions(connectionId, entry.path, octal);
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.toString());
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-sm bg-surface-1 border border-border text-text-primary rounded-xl shadow-2xl overflow-hidden animate-scale-in text-xs select-none">
        
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-2">
          <div className="flex items-center gap-2 text-text-primary font-bold uppercase tracking-wider">
            <ShieldCheck size={16} className="text-brand-500" />
            <span>Change Permissions</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors border-none bg-transparent cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 flex flex-col gap-4 text-left">
          <div className="bg-surface-2 border border-border p-2.5 rounded-lg flex flex-col gap-0.5">
            <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Target File</span>
            <span className="font-bold text-text-primary truncate">{entry.name}</span>
            <span className="text-[9px] text-text-muted font-mono truncate">{entry.path}</span>
          </div>

          {error && (
            <div className="text-red-600 dark:text-red-400 font-semibold text-[10px] p-2 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/50 rounded-lg">
              {error}
            </div>
          )}

          {/* Preset Selector */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Preset Access Levels</span>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="w-full px-3 py-2 bg-surface-3 border border-border rounded-lg text-text-primary font-semibold hover:border-border-hover focus:outline-none focus:border-brand-500"
            >
              <option value="custom">Custom Configuration</option>
              <option value="readonly">Read-Only (Secure / Public Read)</option>
              <option value="readwrite">Read & Write (Standard User Access)</option>
              <option value="fullaccess">Full Access (Read, Write & Execute)</option>
            </select>
          </div>

          {/* Permissions Grid */}
          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Access Details Grid</span>
            <div className="border border-border rounded-lg overflow-hidden bg-surface-2/50">
              <div className="grid grid-cols-4 bg-surface-2 py-1.5 border-b border-border text-center font-bold text-text-secondary text-[9px] uppercase tracking-wider">
                <div>Permission</div>
                <div>Owner</div>
                <div>Group</div>
                <div>Others</div>
              </div>

              {/* Read Row */}
              <div className="grid grid-cols-4 py-2 text-center items-center border-b border-border/50">
                <span className="font-bold text-text-secondary text-left pl-3">Read (r)</span>
                <input
                  type="checkbox"
                  checked={permsState.owner.read}
                  onChange={() => handleCheckboxChange('owner', 'read')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
                <input
                  type="checkbox"
                  checked={permsState.group.read}
                  onChange={() => handleCheckboxChange('group', 'read')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
                <input
                  type="checkbox"
                  checked={permsState.others.read}
                  onChange={() => handleCheckboxChange('others', 'read')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
              </div>

              {/* Write Row */}
              <div className="grid grid-cols-4 py-2 text-center items-center border-b border-border/50">
                <span className="font-bold text-text-secondary text-left pl-3">Write (w)</span>
                <input
                  type="checkbox"
                  checked={permsState.owner.write}
                  onChange={() => handleCheckboxChange('owner', 'write')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
                <input
                  type="checkbox"
                  checked={permsState.group.write}
                  onChange={() => handleCheckboxChange('group', 'write')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
                <input
                  type="checkbox"
                  checked={permsState.others.write}
                  onChange={() => handleCheckboxChange('others', 'write')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
              </div>

              {/* Execute Row */}
              <div className="grid grid-cols-4 py-2 text-center items-center">
                <span className="font-bold text-text-secondary text-left pl-3">Execute (x)</span>
                <input
                  type="checkbox"
                  checked={permsState.owner.execute}
                  onChange={() => handleCheckboxChange('owner', 'execute')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
                <input
                  type="checkbox"
                  checked={permsState.group.execute}
                  onChange={() => handleCheckboxChange('group', 'execute')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
                <input
                  type="checkbox"
                  checked={permsState.others.execute}
                  onChange={() => handleCheckboxChange('others', 'execute')}
                  className="accent-brand-500 h-3.5 w-3.5 mx-auto cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Octal Value Display */}
          <div className="flex items-center justify-between border-t border-border pt-3 select-none">
            <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Computed Unix Mode</span>
            <span className="px-2 py-0.5 rounded bg-brand-500/10 text-brand-500 font-mono font-bold">
              {octal}
            </span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-surface-2 border-t border-border flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3.5 py-1.5 bg-surface-3 hover:bg-surface-hover border border-border text-text-secondary hover:text-text-primary font-bold text-[11px] rounded-lg transition-all cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-1.5 bg-brand-500 hover:bg-brand-600 text-white font-bold text-[11px] rounded-lg shadow-sm border-none cursor-pointer transition-all hover:scale-[1.02] active:scale-95 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Apply Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
