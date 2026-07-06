import { useState, useEffect } from 'react';
import { RefreshCw, HardDrive, Server, Eye, Search, X, ChevronDown } from 'lucide-react';
import { Breadcrumbs } from './Breadcrumbs';
import { FileList } from './FileList';
import type { RemoteEntry } from '../../types/file';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { useConnectionStore } from '../../stores/connectionStore';
import { PreviewSidebar } from './PreviewSidebar';
import * as api from '../../lib/tauri-api';

interface FileBrowserProps {
  title: string;
  icon: 'local' | 'remote';
  path: string;
  entries: RemoteEntry[];
  loading: boolean;
  error: string | null;
  selectedPaths: Set<string>;
  onNavigate: (path: string) => void;
  onOpen: (entry: RemoteEntry) => void;
  onRefresh: () => void;
}

export function FileBrowser({
  title: _title,
  icon,
  path,
  entries,
  loading,
  error,
  selectedPaths,
  onNavigate,
  onOpen,
  onRefresh,
}: FileBrowserProps) {
  const activePane = useFileSystemStore((s) => s.activePane);
  const setActivePane = useFileSystemStore((s) => s.setActivePane);
  const isFocused = activePane === icon;

  const activeConnection = useConnectionStore((s) => s.activeConnection);

  const leftConnectionId = useFileSystemStore((s) => s.leftConnectionId);
  const rightConnectionId = activeConnection?.connection_id || null;
  const setLeftConnectionId = useFileSystemStore((s) => s.setLeftConnectionId);
  const updateTabConnection = useFileSystemStore((s) => s.updateTabConnection);
  const navigateRemote = useFileSystemStore((s) => s.navigateRemote);

  const [activeConnections, setActiveConnections] = useState<any[]>([]);
  const [showConnDropdown, setShowConnDropdown] = useState(false);

  const currentConnId = icon === 'local' ? leftConnectionId : rightConnectionId;

  const loadActiveConns = async () => {
    try {
      const status = await api.getConnectionStatus();
      setActiveConnections(status);
    } catch (_) {}
  };

  const handleSelectConnection = async (connId: string | null, host?: string) => {
    setShowConnDropdown(false);
    if (icon === 'local') {
      await setLeftConnectionId(connId);
    } else {
      updateTabConnection(connId, host);
      if (connId) {
        await navigateRemote(connId, '.');
      }
    }
  };

  const showLocalPreview = useFileSystemStore((s) => s.showLocalPreview);
  const showRemotePreview = useFileSystemStore((s) => s.showRemotePreview);
  const setShowLocalPreview = useFileSystemStore((s) => s.setShowLocalPreview);
  const setShowRemotePreview = useFileSystemStore((s) => s.setShowRemotePreview);
  
  const showPreview = icon === 'local' ? showLocalPreview : showRemotePreview;
  const setShowPreview = icon === 'local' ? setShowLocalPreview : setShowRemotePreview;

  const [drives, setDrives] = useState<string[]>([]);
  const [inputPath, setInputPath] = useState(path);
  const [filterText, setFilterText] = useState('');

  const selectedEntry = selectedPaths.size === 1
    ? entries.find((e) => e.path === Array.from(selectedPaths)[0]) || null
    : null;

  useEffect(() => {
    setInputPath(path);
    // Clear filter on navigate
    setFilterText('');
  }, [path]);

  useEffect(() => {
    if (icon === 'local') {
      api.getSystemDrives()
        .then((sysDrives) => {
          setDrives(sysDrives);
        })
        .catch(console.error);
    }
  }, [icon]);

  useEffect(() => {
    loadActiveConns();
    const interval = setInterval(loadActiveConns, 3000);
    return () => clearInterval(interval);
  }, []);

  // Determine current drive (e.g. "C:\" from "C:\Users\...")
  const currentDrive = icon === 'local' && path.match(/^[a-zA-Z]:\\/)
    ? path.substring(0, 3)
    : drives[0] || 'C:\\';

  return (
    <div
      onClick={() => setActivePane(icon)}
      className="flex flex-col h-full bg-surface-1 overflow-hidden transition-colors duration-150"
    >
      {/* Header */}
      <div className={`flex items-center gap-2 px-3 py-2 border-b shrink-0 relative transition-colors duration-150 ${
        isFocused ? 'bg-brand-600/[0.02] border-brand-500/30' : 'bg-surface-2 border-border'
      }`}>
        {/* Glow top indicator stripe for focused pane */}
        {isFocused && <div className="absolute top-0 left-0 right-0 h-0.5 bg-[#00b857] shadow-[0_1px_4px_rgba(0,184,87,0.4)]" />}
        <div className="flex items-center gap-1.5 shrink-0 relative">
          <button
            onClick={() => {
              setShowConnDropdown(!showConnDropdown);
              if (!showConnDropdown) {
                loadActiveConns();
              }
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#001721] hover:bg-[#002534] border border-[#113243] hover:border-[#00b857]/40 text-white text-[10px] font-bold cursor-pointer transition-all active:scale-98"
          >
            {currentConnId ? (
              <>
                <Server size={11} className="text-brand-400" />
                <span className="max-w-[100px] truncate text-slate-200">
                  {activeConnections.find(c => c.connection_id === currentConnId)?.host || 'Remote Site'}
                </span>
              </>
            ) : (
              <>
                <HardDrive size={11} className={isFocused ? 'text-brand-400' : 'text-accent-cyan'} />
                <span className="text-slate-200">Local Drive</span>
              </>
            )}
            <ChevronDown size={8} className="text-slate-400 shrink-0" />
          </button>

          {showConnDropdown && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowConnDropdown(false)} />
              <div className="absolute left-0 top-full mt-1.5 w-48 bg-[#001e2b] border border-[#113243] rounded-lg shadow-xl p-1 z-50 text-left text-[10px] animate-fade-in">
                <div className="px-2 py-1 text-[8px] uppercase tracking-wider text-slate-500 font-bold border-b border-[#113243]/50 mb-1">
                  Switch Connection
                </div>
                
                <button
                  onClick={() => handleSelectConnection(null)}
                  className="w-full text-left px-2 py-1.5 rounded hover:bg-[#002a3a] text-white font-semibold flex items-center gap-1.5 cursor-pointer border-none bg-transparent"
                >
                  <HardDrive size={10} className="text-accent-cyan" />
                  <span>Local Drive</span>
                </button>

                {activeConnections.map((c) => {
                  const isOppositeActive = icon === 'local' ? (rightConnectionId === c.connection_id) : (leftConnectionId === c.connection_id);
                  const isSelected = currentConnId === c.connection_id;

                  return (
                    <button
                      key={c.connection_id}
                      disabled={isOppositeActive && !isSelected}
                      onClick={() => handleSelectConnection(c.connection_id, c.host)}
                      className={`w-full text-left px-2 py-1.5 rounded font-semibold flex items-center justify-between gap-1.5 border-none bg-transparent mt-0.5
                        ${isOppositeActive && !isSelected
                          ? 'text-slate-650 cursor-not-allowed opacity-40'
                          : 'hover:bg-[#002a3a] text-white cursor-pointer'
                        }`}
                      title={isOppositeActive ? `${c.host} (Active on opposite pane)` : `Switch to ${c.host}`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <Server size={10} className={isSelected ? 'text-brand-400' : 'text-slate-400'} />
                        <span className="truncate">{c.host}</span>
                      </div>
                      {isOppositeActive && !isSelected ? (
                        <span className="text-[7px] text-red-400 font-bold uppercase shrink-0">In Use</span>
                      ) : (
                        <span className="text-[7px] bg-brand-500/10 text-brand-400 px-1 rounded uppercase font-mono shrink-0">
                          {c.protocol}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          
        </div>

        <div className="flex-1 min-w-0">
          <Breadcrumbs path={path} onNavigate={onNavigate} />
        </div>

        <button
          onClick={() => setShowPreview(!showPreview)}
          disabled={!selectedEntry}
          className={`p-1 rounded hover:bg-surface-3 transition-colors duration-100 shrink-0 border-none bg-transparent cursor-pointer mr-1
                     ${showPreview && selectedEntry ? 'text-brand-400 bg-brand-600/10' : 'text-text-muted hover:text-text-primary disabled:opacity-30 disabled:pointer-events-none'}`}
          title="Toggle File Preview"
        >
          <Eye size={12} />
        </button>

        <button
          onClick={onRefresh}
          className="p-1 rounded hover:bg-surface-3 text-text-muted hover:text-text-primary
                     transition-colors duration-100 shrink-0 border-none bg-transparent cursor-pointer"
          title="Refresh"
        >
          <RefreshCw size={12} />
        </button>
      </div>

      {(() => {
        const profiles = useConnectionStore.getState().profiles;
        const activeProfileId = useConnectionStore.getState().activeProfileId;
        const activeProfile = icon === 'remote' ? profiles.find(p => p.id === activeProfileId) : null;
        const isLegalHold = activeProfile?.options?.legal_hold === 'true';
        const isFreezeWrites = activeProfile?.options?.legal_hold_freeze_writes === 'true';

        if (!isLegalHold) return null;

        return (
          <div className={`px-4 py-2 border-b text-[11px] font-semibold flex items-center justify-between text-left shrink-0 transition-all duration-300
                           ${isFreezeWrites 
                             ? 'bg-accent-red/10 border-accent-red/25 text-accent-red animate-pulse'
                             : 'bg-brand-500/10 border-brand-500/25 text-brand-400'}`}>
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${isFreezeWrites ? 'bg-accent-red animate-ping' : 'bg-brand-400'}`} />
              <span>
                {isFreezeWrites 
                  ? '⚠️ LEGAL HOLD ENABLED (Writes Frozen): All file uploads, deletions, renames, and permissions modifications are blocked.'
                  : '⚖️ LEGAL HOLD ACTIVE: Data in this group is protected. Deletion and modification actions are tracked under preservation hold.'}
              </span>
            </div>
          </div>
        );
      })()}

      {/* Sub-Header Row: Combined Path Address & Search Filter */}
      <div className="flex items-center gap-3 px-3 py-2 bg-surface-2/40 border-b border-border text-xs shrink-0 flex-nowrap">
        {/* Windows Drive Selector (Outside for local pane symmetry) */}
        {icon === 'local' && !leftConnectionId && drives.length > 1 && (
          <div className="relative shrink-0 flex items-center">
            <select
              value={currentDrive}
              onChange={(e) => onNavigate(e.target.value)}
              className="appearance-none bg-surface-3 hover:bg-surface-hover text-text-primary text-[10px] font-extrabold rounded-lg pl-2.5 pr-6 py-1 border border-border focus:outline-none cursor-pointer text-center"
            >
              {drives.map((d) => (
                <option key={d} value={d}>
                  {d.substring(0, 2)}
                </option>
              ))}
            </select>
            <div className="absolute right-2 pointer-events-none text-text-muted">
              <ChevronDown size={10} />
            </div>
          </div>
        )}

        {/* Left: Editable Path Input */}
        <div className="flex-1 flex items-center gap-2 bg-surface-3 border border-border rounded-lg px-2.5 py-1 focus-within:border-[#00b857]/50">
          {icon === 'local' ? (
            <HardDrive size={11} className="text-text-muted shrink-0" />
          ) : (
            <Server size={11} className="text-text-muted shrink-0" />
          )}

          <input
            type="text"
            value={inputPath}
            onChange={(e) => setInputPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onNavigate(inputPath);
              }
            }}
            placeholder={icon === 'local' ? "Local path..." : "Remote path..."}
            className="flex-1 bg-transparent border-none text-text-primary text-xs focus:outline-none font-mono"
          />
        </div>

        {/* Right: Search / Filter input */}
        <div className="w-[160px] sm:w-[200px] flex items-center gap-1.5 bg-surface-3 border border-border rounded-lg px-2.5 py-1 focus-within:border-[#00b857]/50 shrink-0">
          <Search size={11} className="text-text-muted shrink-0" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter files..."
            className="flex-1 bg-transparent border-none text-text-primary text-xs focus:outline-none"
          />
          {filterText && (
            <button
              onClick={() => setFilterText('')}
              className="text-[10px] text-text-muted hover:text-accent-red font-bold cursor-pointer border-none bg-transparent flex items-center"
            >
              <X size={10} />
            </button>
          )}
        </div>
      </div>

      {/* File list & Preview sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          <FileList
            pane={icon}
            entries={entries}
            loading={loading}
            error={error}
            selectedPaths={selectedPaths}
            onOpen={onOpen}
            filterText={filterText}
          />
        </div>
        {showPreview && selectedEntry && (
          <PreviewSidebar
            entry={selectedEntry}
            connectionId={icon === 'local' ? 'local' : (activeConnection?.connection_id || '')}
            onClose={() => setShowPreview(false)}
          />
        )}
      </div>
    </div>
  );
}
