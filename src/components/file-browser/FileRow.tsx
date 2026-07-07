import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  File,
  Folder,
  FileText,
  FileImage,
  FileVideo,
  FileAudio,
  FileCode,
  FileArchive,
  Link2,
  ArrowUpRight,
  ArrowDownLeft,
  Edit2,
  Trash2,
  FolderPlus,
  FilePlus,
  Info,
  ShieldCheck,
  Eye,
  RefreshCw,
  Type,
  Pin,
  Copy,
  GitCompare,
} from 'lucide-react';
import type { RemoteEntry } from '../../types/file';
import { formatBytes, formatDate, getFileExtension } from '../../lib/formatters';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { useConnectionStore } from '../../stores/connectionStore';
import { useBookmarkStore } from '../../stores/bookmarkStore';
import * as api from '../../lib/tauri-api';
import { FileEditorModal } from './FileEditorModal';
import { useModalStore } from '../../stores/modalStore';
import { DiffViewerModal } from './DiffViewerModal';
import { ChangePermissionsModal } from './ChangePermissionsModal';
import { ImagePreviewModal } from './ImagePreviewModal';
import { SinglePropertiesModal } from './SinglePropertiesModal';
import { invoke } from '@tauri-apps/api/core';

interface FileRowProps {
  pane: 'local' | 'remote';
  entry: RemoteEntry;
  index: number;
  isSelected: boolean;
  onSelect: (entry: RemoteEntry, index: number, e: React.MouseEvent) => void;
  onOpen: (entry: RemoteEntry) => void;
  compareActive?: boolean;
  opposingEntries?: RemoteEntry[];
  onBatchRename?: () => void;
}

export function FileRow({
  pane,
  entry,
  index,
  isSelected,
  onSelect,
  onOpen,
  compareActive,
  opposingEntries,
  onBatchRename,
}: FileRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const [editorOpen, setEditorOpen] = useState(false);
  const [isDiffOpen, setIsDiffOpen] = useState(false);
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);
  const [permissionsModalOpen, setPermissionsModalOpen] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const isImage = /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i.test(entry.name);
  const menuRef = useRef<HTMLDivElement>(null);

  const {
    refreshLocal,
    refreshRemote,
    renameEntry,
    setDraggedItem,
    selectedLocalPaths,
    selectedRemotePaths,
    localGitStatuses,
    leftConnectionId,
  } = useFileSystemStore();

  const gitStatus = (pane === 'local' && !leftConnectionId)
    ? localGitStatuses[entry.name] || null
    : null;

  const activeConnection = useConnectionStore((s) => s.activeConnection);
  const lastConnectRequest = useConnectionStore((s) => s.lastConnectRequest);
  const isSftpSupported = pane === 'local' || (lastConnectRequest && lastConnectRequest.protocol.toLowerCase() === 'sftp');
  const connectionId = pane === 'local' ? 'local' : activeConnection?.connection_id || '';

  const pinItem = useBookmarkStore((s) => s.pinItem);
  const { confirm, prompt } = useModalStore();
  const unpinItem = useBookmarkStore((s) => s.unpinItem);
  const activeProfileId = useConnectionStore((s) => s.activeProfileId);
  const isPinned = useBookmarkStore((s) => s.isPinned)(
    entry.path,
    pane === 'local',
    pane === 'local' ? null : activeProfileId || activeConnection?.host || null
  );
  const pinnedItems = useBookmarkStore((s) => s.pinnedItems);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [menuOpen]);

  const handleClick = (e: React.MouseEvent) => {
    if (entry.path === 'PARENT_DIR') return;
    onSelect(entry, index, e);
  };

  const handleDoubleClick = () => {
    if (entry.entry_type === 'directory') {
      onOpen(entry);
    } else if (entry.entry_type === 'file') {
      if (compareActive && opposingEntries) {
        const entryName = entry.name.replace(/[/\\]$/, '').toLowerCase();
        const opposing = opposingEntries.find((o) => {
          const opposingName = o.name.replace(/[/\\]$/, '').toLowerCase();
          return opposingName === entryName && o.entry_type === entry.entry_type;
        });
        if (opposing) {
          setIsDiffOpen(true);
          return;
        }
      }
      
      if (isImage) {
        setImagePreviewOpen(true);
      } else {
        setEditorOpen(true);
      }
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
    console.log('[DRAGSTART] Starting drag on pane:', pane, 'file/path:', entry.path);
    if (entry.path === 'PARENT_DIR') {
      e.preventDefault();
      return;
    }
    const dragPayload = { pane, entry };
    setDraggedItem(dragPayload);

    e.dataTransfer.setData('application/json', JSON.stringify(dragPayload));
    e.dataTransfer.setData('text/plain', JSON.stringify(dragPayload));
    e.dataTransfer.effectAllowed = 'copyMove';

    if (pane === 'local' && entry.entry_type === 'file') {
      const fileUrl = `file:///${entry.path.replace(/\\/g, '/')}`;
      e.dataTransfer.setData('DownloadURL', `application/octet-stream:${entry.name}:${fileUrl}`);
    }

    // Create a visual Windows-style drag image
    const selectedPaths = pane === 'local' ? selectedLocalPaths : selectedRemotePaths;
    const dragCount = selectedPaths.size;
    const fileCount = isSelected && dragCount > 1 ? dragCount : 1;

    const dragImage = document.createElement('div');
    dragImage.id = 'custom-drag-image';
    dragImage.style.position = 'absolute';
    dragImage.style.top = '-1000px';
    dragImage.style.left = '-1000px';
    dragImage.style.padding = '6px 12px';
    dragImage.style.background = '#001e2b'; // MongoDB Dark Slate
    dragImage.style.color = '#ffffff';
    dragImage.style.border = '1px solid #00b857'; // MongoDB Green border
    dragImage.style.borderRadius = '8px';
    dragImage.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.15)';
    dragImage.style.display = 'flex';
    dragImage.style.alignItems = 'center';
    dragImage.style.gap = '8px';
    dragImage.style.fontFamily = "'Outfit', 'Inter', sans-serif";
    dragImage.style.fontSize = '11px';
    dragImage.style.fontWeight = '700';
    dragImage.style.zIndex = '99999';
    dragImage.style.pointerEvents = 'none';

    dragImage.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#00b857" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
      </svg>
      <span>Copying ${fileCount} ${fileCount === 1 ? 'item' : 'items'}</span>
    `;

    document.body.appendChild(dragImage);
    e.dataTransfer.setDragImage(dragImage, 15, 15);
  };

  const handleDragEnd = () => {
    console.log('[DRAGEND] Finished dragging on pane:', pane, 'file/path:', entry.path);
    const elem = document.getElementById('custom-drag-image');
    if (elem) {
      elem.remove();
    }
    setTimeout(() => {
      setDraggedItem(null);
    }, 200);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (entry.path === 'PARENT_DIR') return;
    
    // If the right-clicked item is not selected, select it exclusively.
    // If it is already selected, keep the selection!
    if (!isSelected) {
      onSelect(entry, index, e);
    }
    setMenuPos({ x: e.clientX, y: e.clientY });
    setMenuOpen(true);
  };

  const getFilename = (path: string) => path.split(/[/\\]/).pop() || '';

  const joinPath = (dir: string, name: string, isLocal: boolean) => {
    const isWindows = isLocal && (dir.includes('\\') || (typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')));
    if (isWindows) {
      return dir.endsWith('\\') ? dir + name : dir + '\\' + name;
    }
    return dir.endsWith('/') ? dir + name : dir + '/' + name;
  };

  const handleTransfer = async () => {
    setMenuOpen(false);
    if (!activeConnection) return;
    const name = getFilename(entry.path);
    const isUpload = pane === 'local';

    const selectedPaths = pane === 'local' ? selectedLocalPaths : selectedRemotePaths;
    let files = [{
      name,
      path: entry.path,
      size: entry.size || 0
    }];

    if (selectedPaths.has(entry.path) && selectedPaths.size > 1) {
      if (isUpload) {
        const localEntries = useFileSystemStore.getState().localEntries;
        files = Array.from(selectedLocalPaths).map(path => {
          const e = localEntries.find(le => le.path === path);
          if (!e) return null;
          return {
            name: getFilename(e.path),
            path: e.path,
            size: e.size || 0
          };
        }).filter((f): f is { name: string; path: string; size: number } => !!f);
      } else {
        const remoteEntries = useFileSystemStore.getState().remoteEntries;
        files = Array.from(selectedRemotePaths).map(path => {
          const e = remoteEntries.find(re => re.path === path);
          if (!e) return null;
          return {
            name: getFilename(e.path),
            path: e.path,
            size: e.size || 0
          };
        }).filter((f): f is { name: string; path: string; size: number } => !!f);
      }
    }

    window.dispatchEvent(new CustomEvent('trigger-transfer-queue', {
      detail: { isUpload, files }
    }));
  };

  const handleRename = async () => {
    setMenuOpen(false);
    const newName = await prompt('Rename Item', 'Enter new name:', entry.name);
    if (!newName || newName === entry.name) return;

    const parentPath = entry.path.substring(0, entry.path.lastIndexOf(entry.name));
    const newPath = parentPath + newName;

    try {
      await renameEntry(connectionId, entry.path, newPath);
    } catch (err) {
      alert('Rename failed: ' + err);
    }
  };

  const handleDelete = async () => {
    setMenuOpen(false);
    const selectedPaths = pane === 'local' ? selectedLocalPaths : selectedRemotePaths;
    
    // Determine which files to delete
    const pathsToDelete = selectedPaths.has(entry.path) && selectedPaths.size > 1
      ? Array.from(selectedPaths)
      : [entry.path];

    const message = pathsToDelete.length === 1
      ? `Are you sure you want to delete "${entry.name}"?`
      : `Are you sure you want to delete ${pathsToDelete.length} selected items?`;

    if (!await confirm('Delete Confirmation', message)) return;

    try {
      const entriesList = pane === 'local' 
        ? useFileSystemStore.getState().localEntries 
        : useFileSystemStore.getState().remoteEntries;

      for (const path of pathsToDelete) {
        const e = entriesList.find(item => item.path === path);
        if (e) {
          const isDir = e.entry_type === 'directory';
          await api.deleteEntry(connectionId, path, isDir);
        }
      }

      if (pane === 'local') {
        useFileSystemStore.getState().clearLocalSelection();
        await refreshLocal();
      } else {
        useFileSystemStore.getState().clearRemoteSelection();
        await refreshRemote(connectionId);
      }
    } catch (err) {
      alert('Delete failed: ' + err);
    }
  };

  const handleNewFolder = async () => {
    setMenuOpen(false);
    const name = await prompt('New Folder', 'Enter name for the new folder:');
    if (!name) return;

    const parentPath = entry.entry_type === 'directory' 
      ? entry.path 
      : entry.path.substring(0, entry.path.lastIndexOf(entry.name));

    const newPath = joinPath(parentPath, name, pane === 'local');
    try {
      await api.createDirectory(connectionId, newPath, true);
      if (pane === 'local') {
        await refreshLocal();
      } else {
        await refreshRemote(connectionId);
      }
    } catch (err) {
      alert('Failed to create folder: ' + err);
    }
  };

  const handleNewFile = async () => {
    setMenuOpen(false);
    const name = await prompt('New File', 'Enter name for the new file:');
    if (!name) return;

    const parentPath = entry.entry_type === 'directory' 
      ? entry.path 
      : entry.path.substring(0, entry.path.lastIndexOf(entry.name));

    const newPath = joinPath(parentPath, name, pane === 'local');
    try {
      await api.writeFileContent(connectionId, newPath, '');
      if (pane === 'local') {
        await refreshLocal();
      } else {
        await refreshRemote(connectionId);
      }
    } catch (err: any) {
      alert('Failed to create file: ' + err.toString());
    }
  };

  const handleProperties = () => {
    setMenuOpen(false);
    setPropertiesOpen(true);
  };

  const handleRefresh = () => {
    setMenuOpen(false);
    if (pane === 'local') {
      refreshLocal();
    } else {
      refreshRemote(connectionId);
    }
  };

  const handlePermissions = () => {
    setMenuOpen(false);
    setPermissionsModalOpen(true);
  };

  const handleCompress = async () => {
    setMenuOpen(false);
    const selectedPaths = pane === 'local' ? selectedLocalPaths : selectedRemotePaths;
    const { localPath, remotePath } = useFileSystemStore.getState();
    
    let itemsToCompress = [entry.path];
    if (selectedPaths.has(entry.path)) {
      itemsToCompress = Array.from(selectedPaths);
    }

    const defaultArchiveName = (itemsToCompress.length === 1 ? entry.name : 'archive') + '.zip';
    const archiveName = await prompt(
      'Compress to Archive',
      'Enter name of destination archive (must end in .zip or .tar.gz):',
      defaultArchiveName
    );
    if (!archiveName) return;

    if (!archiveName.endsWith('.zip') && !archiveName.endsWith('.tar.gz') && !archiveName.endsWith('.tgz')) {
      alert('Error: Archive must end with .zip, .tar.gz, or .tgz');
      return;
    }

    try {
      if (pane === 'local') {
        const destPath = joinPath(localPath, archiveName, true);
        alert('Compressing local files...');
        await invoke('compress_local', { sources: itemsToCompress, destArchive: destPath });
        alert('Compression completed successfully!');
        await refreshLocal();
      } else {
        const lastConnectRequest = useConnectionStore.getState().lastConnectRequest;
        if (!lastConnectRequest) {
          alert('Error: SSH credentials not found. Please reconnect to enable remote compression.');
          return;
        }

        if (lastConnectRequest.protocol.toLowerCase() !== 'sftp') {
          alert('SSH operations (such as remote compression and extraction) are only supported on SFTP connections. FTP/FTPS and S3 storage do not support executing commands.');
          return;
        }

        const credentials = {
          host: lastConnectRequest.host,
          port: lastConnectRequest.port || 22,
          username: lastConnectRequest.username,
          password: lastConnectRequest.password,
        };

        const destArchive = archiveName;
        alert(`Compressing remote files via SSH on ${credentials.host}:${credentials.port}...`);
        
        const sourcesBasenames = itemsToCompress.map((p) => {
          return p.split(/[/\\]/).pop() || p;
        });

        await invoke('compress_remote', {
          credentials,
          parentDir: remotePath,
          sources: sourcesBasenames,
          destArchiveName: destArchive,
        });
        alert('Compression completed successfully!');
        await refreshRemote(connectionId);
      }
    } catch (err: any) {
      alert('Compression failed: ' + err.toString());
    }
  };

  const handleExtract = async () => {
    setMenuOpen(false);
    const { localPath, remotePath } = useFileSystemStore.getState();
    const defaultDest = pane === 'local' ? localPath : remotePath;
    const destDir = await prompt(
      'Extract Archive',
      'Enter destination directory path for extraction:',
      defaultDest
    );
    if (!destDir) return;

    try {
      if (pane === 'local') {
        alert('Extracting local archive...');
        await invoke('decompress_local', { archivePath: entry.path, destDir });
        alert('Extraction completed successfully!');
        await refreshLocal();
      } else {
        const lastConnectRequest = useConnectionStore.getState().lastConnectRequest;
        if (!lastConnectRequest) {
          alert('Error: SSH credentials not found. Please reconnect to enable remote extraction.');
          return;
        }

        if (lastConnectRequest.protocol.toLowerCase() !== 'sftp') {
          alert('SSH operations (such as remote compression and extraction) are only supported on SFTP connections. FTP/FTPS and S3 storage do not support executing commands.');
          return;
        }

        const credentials = {
          host: lastConnectRequest.host,
          port: lastConnectRequest.port || 22,
          username: lastConnectRequest.username,
          password: lastConnectRequest.password,
        };

        alert(`Extracting remote archive via SSH on ${credentials.host}:${credentials.port}...`);
        await invoke('decompress_remote', {
          credentials,
          archivePath: entry.path,
          destDir,
        });
        alert('Extraction completed successfully!');
        await refreshRemote(connectionId);
      }
    } catch (err: any) {
      alert('Extraction failed: ' + err.toString());
    }
  };

  // Calculate comparison visual highlight (ignoring parent navigation folders)
  let compareClass = '';
  if (compareActive && opposingEntries && entry.name !== '..' && entry.name !== '.') {
    const entryName = entry.name.replace(/[/\\]$/, '').toLowerCase();
    const opposing = opposingEntries.find((o) => {
      const opposingName = o.name.replace(/[/\\]$/, '').toLowerCase();
      return opposingName === entryName && o.entry_type === entry.entry_type;
    });
    if (!opposing) {
      compareClass = 'bg-accent-green/5 border-l-2 border-accent-green/50 hover:bg-accent-green/10';
    } else if (entry.entry_type === 'file' && entry.size !== opposing.size) {
      compareClass = 'bg-accent-amber/5 border-l-2 border-accent-amber/50 hover:bg-accent-amber/10';
    } else if (entry.entry_type === 'file' && entry.size === opposing.size) {
      compareClass = 'opacity-40 hover:opacity-90 transition-opacity duration-150';
    }
  }

  return (
    <>
      <div
        data-path={entry.path}
        draggable={entry.path !== 'PARENT_DIR' ? 'true' : 'false'}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer) {
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          if (e.dataTransfer) {
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        className={`draggable-row flex items-center gap-2 px-3 py-1.5 cursor-pointer transition-all duration-75 group select-none
                    ${isSelected
                      ? 'bg-brand-600/15 border-l-2 border-brand-500'
                      : compareClass
                      ? compareClass
                      : 'border-l-2 border-transparent hover:bg-surface-hover'
                    }`}
      >
        {/* Icon */}
        <div className="shrink-0">
          <FileIcon entry={entry} />
        </div>

        {/* Name */}
        <div className="flex-1 min-w-0 flex items-center gap-1.5">
          <span
            className={`text-xs truncate block
                        ${entry.entry_type === 'directory' ? 'font-semibold' : ''}
                        ${isSelected ? 'text-brand-700 dark:text-brand-300 font-semibold' : 'text-text-primary'}`}
          >
            {entry.name}
          </span>
          {gitStatus && (
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                gitStatus === 'staged'
                  ? 'bg-emerald-500 shadow-sm shadow-emerald-500/30'
                  : gitStatus === 'modified'
                  ? 'bg-amber-500 shadow-sm shadow-amber-500/30'
                  : 'bg-slate-400 dark:bg-slate-500'
              }`}
              title={`Git: ${gitStatus}`}
            />
          )}
        </div>

        {/* Size */}
        <div className="w-20 text-right shrink-0">
          <span className="text-[10px] text-text-muted">
            {entry.entry_type === 'file' ? formatBytes(entry.size) : '—'}
          </span>
        </div>

        {/* Modified */}
        <div className="w-32 text-right shrink-0 hidden lg:block">
          <span className="text-[10px] text-text-muted">
            {formatDate(entry.modified)}
          </span>
        </div>

        {/* Permissions */}
        <div className="w-20 text-right shrink-0 hidden xl:block">
          <span className="text-[10px] text-text-muted font-mono">
            {entry.permissions || '—'}
          </span>
        </div>
      </div>

      {/* Context Menu Portal (Simplified absolute layout) */}
      {menuOpen && createPortal(
        <div
          ref={menuRef}
          className="fixed z-50 min-w-[160px] bg-surface-1/95 backdrop-blur-md border border-border shadow-2xl rounded-lg py-1 text-xs"
          style={{ top: menuPos.y, left: menuPos.x }}
        >
          {activeConnection && (
            <button
              onClick={handleTransfer}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
            >
              {pane === 'local' ? (
                <>
                  <ArrowUpRight size={12} />
                  <span>Upload</span>
                </>
              ) : (
                <>
                  <ArrowDownLeft size={12} />
                  <span>Download</span>
                </>
              )}
            </button>
          )}

          {entry.entry_type === 'file' && (
            <button
              onClick={() => {
                setMenuOpen(false);
                if (isImage) {
                  setImagePreviewOpen(true);
                } else {
                  setEditorOpen(true);
                }
              }}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
            >
              <Eye size={12} />
              <span>{isImage ? 'View Image' : 'View / Edit File'}</span>
            </button>
          )}

          {entry.entry_type === 'file' && opposingEntries && opposingEntries.some(o => o.name.replace(/[/\\]$/, '').toLowerCase() === entry.name.replace(/[/\\]$/, '').toLowerCase() && o.entry_type === 'file') && (
            <button
              onClick={() => { setMenuOpen(false); setIsDiffOpen(true); }}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
            >
              <GitCompare size={12} />
              <span>Compare / View Diff</span>
            </button>
          )}

          {entry.entry_type === 'directory' && entry.name !== '..' && entry.name !== '.' && (
            <button
              onClick={() => {
                setMenuOpen(false);
                if (isPinned) {
                  const pin = pinnedItems.find(p => p.path === entry.path && p.isLocal === (pane === 'local') && (p.connectionId === activeProfileId || p.host === (activeConnection?.host || null)));
                  if (pin) unpinItem(pin.id);
                } else {
                  pinItem(
                    entry.name,
                    entry.path,
                    pane === 'local',
                    pane === 'local' ? null : activeProfileId,
                    pane === 'local' ? null : (activeConnection?.host || null)
                  );
                }
              }}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
            >
              <Pin size={12} className="rotate-45" />
              <span>{isPinned ? 'Unpin Folder' : 'Pin Folder'}</span>
            </button>
          )}

          {entry.name !== '..' && entry.name !== '.' && (
            <button
              disabled={!isSftpSupported}
              onClick={handleCompress}
              className={`flex items-center gap-2 w-full px-3 py-1.5 transition-colors text-left border-none bg-transparent ${
                isSftpSupported 
                  ? 'hover:bg-brand-500 hover:text-white cursor-pointer' 
                  : 'opacity-40 cursor-not-allowed text-text-muted'
              }`}
            >
              <FileArchive size={12} />
              <span>Compress to Archive{!isSftpSupported && ' (SFTP Only)'}</span>
            </button>
          )}

          {entry.entry_type === 'file' && /\.(zip|tar\.gz|tgz)$/i.test(entry.name) && (
            <button
              disabled={!isSftpSupported}
              onClick={handleExtract}
              className={`flex items-center gap-2 w-full px-3 py-1.5 transition-colors text-left border-none bg-transparent ${
                isSftpSupported 
                  ? 'hover:bg-brand-500 hover:text-white cursor-pointer' 
                  : 'opacity-40 cursor-not-allowed text-text-muted'
              }`}
            >
              <FolderPlus size={12} />
              <span>Extract Archive{!isSftpSupported && ' (SFTP Only)'}</span>
            </button>
          )}

          <button
            onClick={() => {
              setMenuOpen(false);
              navigator.clipboard.writeText(entry.path);
              alert('Absolute path copied to clipboard!');
            }}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <Copy size={12} />
            <span>Copy Absolute Path</span>
          </button>

          {pane === 'remote' && activeConnection && (
            <button
              onClick={() => {
                setMenuOpen(false);
                const link = `${activeConnection.protocol.toLowerCase()}://${activeConnection.host}${entry.path}`;
                navigator.clipboard.writeText(link);
                alert('Connection link copied to clipboard!');
              }}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
            >
              <Link2 size={12} />
              <span>Copy Connection Link</span>
            </button>
          )}

          <button
            onClick={handleNewFolder}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <FolderPlus size={12} />
            <span>New Folder…</span>
          </button>

          <button
            onClick={handleNewFile}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <FilePlus size={12} className="text-blue-500" />
            <span>New File…</span>
          </button>

          <button
            onClick={handleRename}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <Edit2 size={12} />
            <span>Rename…</span>
          </button>

          <button
            onClick={() => {
              setMenuOpen(false);
              if (onBatchRename) onBatchRename();
            }}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <Type size={12} />
            <span>Batch Rename…</span>
          </button>

          <button
            onClick={handlePermissions}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <ShieldCheck size={12} />
            <span>Permissions (chmod)…</span>
          </button>

          <button
            onClick={handleRefresh}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <RefreshCw size={12} />
            <span>Refresh</span>
          </button>

          <button
            onClick={handleProperties}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-brand-500 hover:text-white transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <Info size={12} className="text-cyan-500" />
            <span>Properties</span>
          </button>

          <div className="border-t border-border my-1" />

          <button
            onClick={handleDelete}
            className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-accent-red/20 text-accent-red hover:text-accent-red transition-colors text-left border-none bg-transparent cursor-pointer"
          >
            <Trash2 size={12} />
            <span>Delete</span>
          </button>
        </div>,
        document.body
      )}

      {editorOpen && createPortal(
        <FileEditorModal
          isOpen={editorOpen}
          onClose={() => setEditorOpen(false)}
          connectionId={connectionId}
          filePath={entry.path}
          fileName={entry.name}
        />,
        document.body
      )}

      {isDiffOpen && (() => {
        const entryName = entry.name.replace(/[/\\]$/, '').toLowerCase();
        const opposing = opposingEntries?.find((o) => o.name.replace(/[/\\]$/, '').toLowerCase() === entryName);
        if (!opposing) return null;
        return createPortal(
          <DiffViewerModal
            isOpen={isDiffOpen}
            onClose={() => setIsDiffOpen(false)}
            localFilePath={pane === 'local' ? entry.path : opposing.path}
            remoteFilePath={pane === 'local' ? opposing.path : entry.path}
            fileName={entry.name}
          />,
          document.body
        );
      })()}

      {imagePreviewOpen && createPortal(
        <ImagePreviewModal
          isOpen={imagePreviewOpen}
          onClose={() => setImagePreviewOpen(false)}
          connectionId={connectionId}
          filePath={entry.path}
          fileName={entry.name}
        />,
        document.body
      )}
      {permissionsModalOpen && createPortal(
        <ChangePermissionsModal
          isOpen={true}
          onClose={() => setPermissionsModalOpen(false)}
          connectionId={connectionId}
          entry={entry}
          onSuccess={pane === 'local' ? refreshLocal : () => refreshRemote(connectionId)}
        />,
        document.body
      )}
      {propertiesOpen && createPortal(
        <SinglePropertiesModal
          isOpen={propertiesOpen}
          onClose={() => setPropertiesOpen(false)}
          entry={entry}
          pane={pane}
          connectionId={connectionId}
          protocol={pane === 'local' ? 'Local' : activeConnection?.protocol.toUpperCase() || 'Remote'}
        />,
        document.body
      )}
    </>
  );
}

function FileIcon({ entry }: { entry: RemoteEntry }) {
  const size = 14;
  const baseClass = 'shrink-0';

  if (entry.entry_type === 'directory') {
    return <Folder size={size} className={`${baseClass} text-brand-400`} />;
  }
  if (entry.entry_type === 'symlink') {
    return <Link2 size={size} className={`${baseClass} text-accent-cyan`} />;
  }

  const ext = getFileExtension(entry.name);

  // Map extensions to icons with colors
  const imageExts = ['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'bmp', 'ico'];
  const videoExts = ['mp4', 'mov', 'avi', 'mkv', 'webm'];
  const audioExts = ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'];
  const codeExts = ['ts', 'tsx', 'js', 'jsx', 'rs', 'py', 'go', 'java', 'c', 'cpp', 'h', 'css', 'html', 'json', 'yaml', 'yml', 'toml', 'xml', 'sh', 'bash'];
  const archiveExts = ['zip', 'tar', 'gz', 'bz2', 'xz', '7z', 'rar'];
  const docExts = ['md', 'txt', 'pdf', 'doc', 'docx', 'rtf'];

  if (imageExts.includes(ext)) return <FileImage size={size} className={`${baseClass} text-accent-green`} />;
  if (videoExts.includes(ext)) return <FileVideo size={size} className={`${baseClass} text-accent-red`} />;
  if (audioExts.includes(ext)) return <FileAudio size={size} className={`${baseClass} text-accent-amber`} />;
  if (codeExts.includes(ext)) return <FileCode size={size} className={`${baseClass} text-accent-cyan`} />;
  if (archiveExts.includes(ext)) return <FileArchive size={size} className={`${baseClass} text-text-muted`} />;
  if (docExts.includes(ext)) return <FileText size={size} className={`${baseClass} text-text-secondary`} />;

  return <File size={size} className={`${baseClass} text-text-muted`} />;
}
