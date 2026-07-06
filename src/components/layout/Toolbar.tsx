import {
  FolderPlus, Trash2, Search, Link2, GitCompare, Globe,
  Terminal, RefreshCw, Upload, Download
} from 'lucide-react';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { useConnectionStore } from '../../stores/connectionStore';
import { useTransferStore } from '../../stores/transferStore';
import * as api from '../../lib/tauri-api';
import { useModalStore } from '../../stores/modalStore';

export function Toolbar() {
  const {
    activePane,
    localPath,
    remotePath,
    localEntries,
    remoteEntries,
    selectedLocalPaths,
    selectedRemotePaths,
    refreshLocal,
    refreshRemote,
    createDirectory,
    deleteSelected,
    compareActive,
    synchronizedBrowsing,
    toggleCompareActive,
    toggleSynchronizedBrowsing,
    setSearchOpen,
    showMessageLog,
    showTransferPanel,
    toggleMessageLog,
    toggleTransferPanel,
  } = useFileSystemStore();

  const activeConnection = useConnectionStore((s) => s.activeConnection);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const isOnline = useTransferStore((s) => s.isOnline);
  const addToOfflineQueue = useTransferStore((s) => s.addToOfflineQueue);
  const { confirm, prompt } = useModalStore();

  const getFilename = (path: string) => path.split(/[/\\]/).pop() || '';

  const joinPath = (dir: string, name: string, isLocal: boolean) => {
    const isWindows = isLocal && (dir.includes('\\') || (typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')));
    if (isWindows) {
      return dir.endsWith('\\') ? dir + name : dir + '\\' + name;
    }
    return dir.endsWith('/') ? dir + name : dir + '/' + name;
  };

  const handleRefresh = () => {
    if (activePane === 'local') {
      refreshLocal();
    } else if (activeConnection) {
      refreshRemote(activeConnection.connection_id);
    }
  };

  const handleUpload = async () => {
    if (!activeConnection) return;
    try {
      const filesToTransfer = [];
      const offlineFiles = [];

      for (const lp of selectedLocalPaths) {
        const name = getFilename(lp);
        const rp = joinPath(remotePath, name, false);
        if (isOnline) {
          const entry = localEntries.find(e => e.path === lp);
          filesToTransfer.push({
            name,
            path: lp,
            size: entry?.size || 0
          });
        } else {
          offlineFiles.push({ lp, rp });
        }
      }

      if (offlineFiles.length > 0) {
        for (const item of offlineFiles) {
          addToOfflineQueue(true, item.lp, item.rp, activeConnection.connection_id);
        }
        alert('File pilot is offline. Upload queued in offline sync queue.');
      }

      if (filesToTransfer.length > 0) {
        window.dispatchEvent(new CustomEvent('trigger-transfer-queue', {
          detail: { isUpload: true, files: filesToTransfer }
        }));
      }
    } catch (err) {
      alert('Upload failed: ' + err);
    }
  };

  const handleDownload = async () => {
    if (!activeConnection) return;
    try {
      const filesToTransfer = [];
      const offlineFiles = [];

      for (const rp of selectedRemotePaths) {
        const name = getFilename(rp);
        const lp = joinPath(localPath, name, true);
        if (isOnline) {
          const entry = remoteEntries.find(e => e.path === rp);
          filesToTransfer.push({
            name,
            path: rp,
            size: entry?.size || 0
          });
        } else {
          offlineFiles.push({ lp, rp });
        }
      }

      if (offlineFiles.length > 0) {
        for (const item of offlineFiles) {
          addToOfflineQueue(false, item.lp, item.rp, activeConnection.connection_id);
        }
        alert('File pilot is offline. Download queued in offline sync queue.');
      }

      if (filesToTransfer.length > 0) {
        window.dispatchEvent(new CustomEvent('trigger-transfer-queue', {
          detail: { isUpload: false, files: filesToTransfer }
        }));
      }
    } catch (err) {
      alert('Download failed: ' + err);
    }
  };

  const handleNewFolder = async () => {
    const name = await prompt('New Folder', 'Enter new folder name:');
    if (!name) return;
    try {
      const connId = activePane === 'local' ? 'local' : (activeConnection?.connection_id || '');
      if (!connId) return;
      await createDirectory(connId, name);
    } catch (err) {
      alert('Failed to create folder: ' + err);
    }
  };

  const handleFetchUrl = async () => {
    const url = await prompt('Direct URL Download', 'Enter Web URL to download directly into current active directory:');
    if (!url) return;
    
    const isLocal = activePane === 'local';
    const destPath = isLocal ? localPath : remotePath;
    const destConnectionId = isLocal ? null : (activeConnection?.connection_id || null);
    
    try {
      alert(`Fetching ${url} directly to active directory...`);
      await api.downloadUrlToPath(url, destConnectionId, destPath);
      alert('URL download completed successfully!');
      if (isLocal) {
        refreshLocal();
      } else if (activeConnection) {
        refreshRemote(activeConnection.connection_id);
      }
    } catch (err) {
      alert('Failed to download URL: ' + err);
    }
  };

  const handleDelete = async () => {
    const isLocal = activePane === 'local';
    const paths = isLocal ? selectedLocalPaths : selectedRemotePaths;
    if (paths.size === 0) return;

    const confirmMsg = `Are you sure you want to delete ${paths.size} item(s)?`;
    if (!await confirm('Delete Confirmation', confirmMsg)) return;

    try {
      const connId = isLocal ? 'local' : (activeConnection?.connection_id || '');
      if (!connId) return;
      await deleteSelected(connId);
    } catch (err) {
      alert('Delete failed: ' + err);
    }
  };

  return (
    <div className="h-11 bg-[#001e2b] flex items-center px-3 gap-1 shrink-0 select-none text-xs text-white border-b border-black/40 shadow-sm relative z-50">
      <ToolbarButton
        icon={RefreshCw}
        label="Refresh"
        onClick={handleRefresh}
      />
      <ToolbarButton icon={Search} label="Search Files" onClick={() => setSearchOpen(true)} />
      <ToolbarButton icon={Globe} label="Fetch URL" onClick={handleFetchUrl} />

      <ToolbarButton
        icon={Terminal}
        label="Console"
        active={showMessageLog || showTransferPanel}
        onClick={() => {
          const isOpen = showMessageLog || showTransferPanel;
          if (isOpen) {
            if (showMessageLog) toggleMessageLog();
            if (showTransferPanel) toggleTransferPanel();
          } else {
            toggleTransferPanel();
          }
        }}
      />

      <div className="w-px h-4 bg-white/20 mx-1" />

      <ToolbarButton
        icon={GitCompare}
        label="Compare Folders"
        active={compareActive}
        onClick={toggleCompareActive}
      />
      <ToolbarButton
        icon={Link2}
        label="Synchronized Browsing"
        active={synchronizedBrowsing}
        onClick={toggleSynchronizedBrowsing}
      />

      <div className="w-px h-4 bg-white/20 mx-1" />

      <ToolbarButton
        icon={Upload}
        label="Upload"
        onClick={handleUpload}
        disabled={!activeConnection || selectedLocalPaths.size === 0}
      />
      <ToolbarButton
        icon={Download}
        label="Download"
        onClick={handleDownload}
        disabled={!activeConnection || selectedRemotePaths.size === 0}
      />

      <div className="w-px h-4 bg-white/20 mx-1" />

      <ToolbarButton
        icon={FolderPlus}
        label="New Folder"
        onClick={handleNewFolder}
        disabled={!activeConnection && activePane === 'remote'}
      />
      <ToolbarButton
        icon={Trash2}
        label="Delete"
        variant="danger"
        onClick={handleDelete}
        disabled={activePane === 'local' ? selectedLocalPaths.size === 0 : selectedRemotePaths.size === 0}
      />

      <div className="flex-1" />

      {/* Connection indicator */}
      {activeConnection && (
        <div className="flex items-center gap-2.5 px-3 py-1 rounded-full bg-surface-2 border border-brand-500 shadow-[0_0_8px_rgba(0,184,87,0.25)] animate-fade-in shrink-0 select-none">
          <div className="w-1.5 h-1.5 rounded-full bg-[#00b857] animate-pulse shadow-sm shadow-[#00b857]/50" />
          <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
            <span className="text-brand-400 font-extrabold">{activeConnection.protocol}</span>
            <span className="text-text-muted mx-1">://</span>
            <span className="text-text-primary font-semibold">{activeConnection.host}</span>
          </span>
          <button
            type="button"
            onClick={async () => {
              if (await confirm('Disconnect', 'Disconnect from server?')) {
                disconnect();
              }
            }}
            className="text-[9px] font-bold text-white px-2.5 py-0.5 rounded bg-red-600 hover:bg-red-500 transition-all cursor-pointer ml-1.5 shadow-md shadow-red-600/15 active:scale-95 border-none"
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}

function ToolbarButton({
  icon: Icon,
  label,
  onClick,
  variant,
  disabled,
  active,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
  onClick?: () => void;
  variant?: 'danger';
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border border-transparent cursor-pointer
                  transition-all duration-100 active:scale-95
                  disabled:opacity-30 disabled:pointer-events-none disabled:active:scale-100
                  ${active
                    ? 'text-[#00b857] bg-white/5 border-[#00b857]/20'
                    : variant === 'danger'
                    ? 'text-white/90 hover:text-red-300 hover:bg-white/10'
                    : 'text-white/95 hover:text-white hover:bg-white/10'
                  }`}
    >
      <Icon size={13} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
