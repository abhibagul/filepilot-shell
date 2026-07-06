import { useState, useEffect } from 'react';
import { 
  Play, 
  RefreshCw, 
  FolderSync, 
  ArrowUpRight, 
  ArrowDownLeft, 
  FileCode, 
  Folder, 
  ArrowRight,
  ShieldAlert,
  Sliders,
  AlertCircle,
  X
} from 'lucide-react';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { useConnectionStore } from '../../stores/connectionStore';
import { formatBytes } from '../../lib/formatters';
import { invoke } from '@tauri-apps/api/core';
import * as api from '../../lib/tauri-api';

interface SyncDifference {
  name: string;
  path: string;
  local_path: string;
  remote_path: string;
  size: number;
  action: 'upload' | 'download' | 'in_sync' | 'conflict';
  reason: string;
}

export function SyncTab() {
  const { localPath, remotePath } = useFileSystemStore();
  const activeConnection = useConnectionStore((s) => s.activeConnection);

  const [localDir, setLocalDir] = useState(localPath);
  const [remoteDir, setRemoteDir] = useState(remotePath);
  const [direction, setDirection] = useState<'upload' | 'download' | 'two-way'>('two-way');
  const [ignorePatterns, setIgnorePatterns] = useState('node_modules, .git, .DS_Store, dist');
  
  const [differences, setDifferences] = useState<SyncDifference[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentConflictIndex, setCurrentConflictIndex] = useState(0);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [conflictsList, setConflictsList] = useState<any[]>([]);
  const [localSnippet, setLocalSnippet] = useState<string>('');
  const [remoteSnippet, setRemoteSnippet] = useState<string>('');

  useEffect(() => {
    if (conflictModalOpen && conflictsList.length > 0) {
      const fetchSnippets = async () => {
        const item = conflictsList[currentConflictIndex];
        setLocalSnippet('Loading local snippet...');
        setRemoteSnippet('Loading remote snippet...');
        
        const isText = /\.(txt|json|js|ts|html|css|md|yaml|yml)$/i.test(item.name);
        if (isText && item.size < 500 * 1024) {
          try {
            const localContent = await api.readFileContent('local', item.local_path);
            setLocalSnippet(localContent.slice(0, 1000));
          } catch (e) {
            setLocalSnippet('Unable to load local snippet');
          }
          try {
            const remoteContent = await api.readFileContent(activeConnection?.connection_id || '', item.remote_path);
            setRemoteSnippet(remoteContent.slice(0, 1000));
          } catch (e) {
            setRemoteSnippet('Unable to load remote snippet');
          }
        } else {
          setLocalSnippet('Binary file or too large to preview');
          setRemoteSnippet('Binary file or too large to preview');
        }
      };
      fetchSnippets();
    }
  }, [conflictModalOpen, currentConflictIndex, conflictsList]);

  // Sync inputs on directory changes in active panels
  useEffect(() => {
    setLocalDir(localPath);
  }, [localPath]);

  useEffect(() => {
    setRemoteDir(remotePath);
  }, [remotePath]);

  const handleAnalyze = async () => {
    if (!activeConnection) {
      setError('Please connect to a remote server before running folder synchronization.');
      return;
    }
    setLoading(true);
    setError(null);
    setDifferences([]);
    setSelectedPaths(new Set());

    try {
      const options = {
        local_dir: localDir,
        remote_dir: remoteDir,
        connection_id: activeConnection.connection_id,
        direction,
        ignore_patterns: ignorePatterns.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      };

      // Call Rust backend comparison
      const results = await invoke<SyncDifference[]>('compare_directories', { options });
      
      // Filter out identical items to keep output clean and actionable
      const diffOnly = results.filter((r) => r.action !== 'in_sync');
      setDifferences(diffOnly);
      
      // Select all differences by default
      setSelectedPaths(new Set(diffOnly.map((d) => d.path)));
    } catch (err: any) {
      setError(err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleToggleSelect = (path: string) => {
    const next = new Set(selectedPaths);
    if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
    }
    setSelectedPaths(next);
  };

  const handleSelectAll = () => {
    setSelectedPaths(new Set(differences.map((d) => d.path)));
  };

  const handleSelectNone = () => {
    setSelectedPaths(new Set());
  };

  const handleResolveConflict = async (resolution: 'keep_local' | 'keep_remote' | 'keep_both' | 'skip') => {
    const item = conflictsList[currentConflictIndex];
    
    if (resolution === 'keep_local') {
      item.action = 'upload';
    } else if (resolution === 'keep_remote') {
      item.action = 'download';
    } else if (resolution === 'keep_both') {
      try {
        const timestamp = Date.now();
        const extIndex = item.remote_path.lastIndexOf('.');
        let renamedPath = `${item.remote_path}.conflict-${timestamp}`;
        if (extIndex !== -1) {
          renamedPath = `${item.remote_path.slice(0, extIndex)}.conflict-${timestamp}${item.remote_path.slice(extIndex)}`;
        }
        await api.renameEntry(activeConnection?.connection_id || '', item.remote_path, renamedPath);
        item.action = 'upload';
      } catch (e) {
        console.error('Failed to rename remote file for keep_both:', e);
        item.action = 'upload';
      }
    } else if (resolution === 'skip') {
      item.action = 'in_sync';
    }

    try {
      const list = await invoke<any[]>('get_unresolved_conflicts');
      const dbConflict = list.find((c) => c.file_path === item.path);
      if (dbConflict) {
        await invoke('resolve_conflict', { conflictId: dbConflict.id, resolution });
      }
    } catch (dbErr) {
      console.warn('DB conflict resolve error:', dbErr);
    }

    if (currentConflictIndex < conflictsList.length - 1) {
      setCurrentConflictIndex(currentConflictIndex + 1);
    } else {
      setConflictModalOpen(false);
      setTimeout(handleRunSync, 100);
    }
  };

  const handleRunSync = async () => {
    if (selectedPaths.size === 0 || !activeConnection) return;

    const toSync = differences.filter((d) => selectedPaths.has(d.path));
    
    const conflicts = toSync.filter((d) => d.action === 'conflict');
    if (conflicts.length > 0 && !conflictModalOpen) {
      setConflictsList(conflicts);
      setCurrentConflictIndex(0);
      setConflictModalOpen(true);
      return;
    }

    const uploads = toSync.filter((d) => d.action === 'upload').map((d) => ({
      name: d.name,
      path: d.local_path,
      size: d.size,
    }));
    const downloads = toSync.filter((d) => d.action === 'download').map((d) => ({
      name: d.name,
      path: d.remote_path,
      size: d.size,
    }));

    if (uploads.length > 0) {
      window.dispatchEvent(new CustomEvent('trigger-transfer-queue', {
        detail: { isUpload: true, files: uploads }
      }));
    }

    if (downloads.length > 0) {
      window.dispatchEvent(new CustomEvent('trigger-transfer-queue', {
        detail: { isUpload: false, files: downloads }
      }));
    }

    setDifferences([]);
    setSelectedPaths(new Set());
    alert(`Enqueued ${uploads.length} upload(s) and ${downloads.length} download(s) to the Transfer Queue.`);
  };

  const getReasonBadge = (reason: string) => {
    switch (reason) {
      case 'missing_remote':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 text-[9px] font-bold">
            Missing Remote
          </span>
        );
      case 'missing_local':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[9px] font-bold">
            Missing Local
          </span>
        );
      case 'newer_local':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[9px] font-bold">
            Newer Local
          </span>
        );
      case 'newer_remote':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-[9px] font-bold">
            Newer Remote
          </span>
        );
      case 'size_mismatch':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[9px] font-bold">
            Size Mismatch
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-slate-500/10 border border-slate-500/20 text-slate-400 text-[9px] font-bold">
            Unknown Difference
          </span>
        );
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#050b14] overflow-hidden text-xs text-text-primary">
      
      {/* Configuration Header Card */}
      <div className="bg-[#001e2b] border-b border-slate-800 px-4 py-3 shrink-0 flex flex-col gap-3">
        
        {/* Row 1: Source & Destination Paths */}
        <div className="grid grid-cols-1 md:grid-cols-7 items-center gap-3">
          {/* Local folder path card */}
          <div className="md:col-span-3 flex flex-col gap-1">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 select-none">
              <Folder size={11} className="text-brand-400" /> Local Directory (Source)
            </span>
            <input
              type="text"
              value={localDir}
              onChange={(e) => setLocalDir(e.target.value)}
              className="w-full px-3 py-1.5 bg-[#001721] border border-slate-800 hover:border-slate-700 focus:border-[#00b857] rounded-lg text-xs text-slate-200 focus:outline-none font-mono transition-all"
              placeholder="e.g. C:\workspace\project"
            />
          </div>

          {/* Sync indicator */}
          <div className="md:col-span-1 flex items-center justify-center pt-4 select-none">
            <div className="p-1.5 rounded-full bg-slate-800/40 text-slate-500 border border-slate-800">
              <ArrowRight size={14} className="rotate-0 md:rotate-0" />
            </div>
          </div>

          {/* Remote folder path card */}
          <div className="md:col-span-3 flex flex-col gap-1">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 select-none">
              <FolderSync size={11} className="text-[#00b857]" /> Remote Directory (Destination)
            </span>
            <input
              type="text"
              value={remoteDir}
              onChange={(e) => setRemoteDir(e.target.value)}
              className="w-full px-3 py-1.5 bg-[#001721] border border-slate-800 hover:border-slate-700 focus:border-[#00b857] rounded-lg text-xs text-slate-200 focus:outline-none font-mono transition-all"
              placeholder="e.g. /var/www/html"
            />
          </div>
        </div>

        {/* Row 2: Sync Settings, Exclude & Action Buttons */}
        <div className="flex items-center justify-between gap-4 flex-wrap border-t border-slate-800/60 pt-3 select-none">
          <div className="flex items-center gap-4 flex-wrap">
            {/* Direction */}
            <div className="flex items-center gap-2">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <Sliders size={11} /> Direction:
              </span>
              <select
                value={direction}
                onChange={(e: any) => setDirection(e.target.value)}
                className="bg-[#001721] hover:bg-slate-800 text-slate-200 text-[11px] font-bold rounded-lg px-2.5 py-1 border border-slate-800 focus:outline-none cursor-pointer transition-colors"
              >
                <option value="two-way">Two-Way Sync (Newer Wins)</option>
                <option value="upload">Upload Mirror (Overwrite Remote)</option>
                <option value="download">Download Mirror (Overwrite Local)</option>
              </select>
            </div>

            {/* Excludes */}
            <div className="flex items-center gap-2">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Exclude Files:</span>
              <input
                type="text"
                value={ignorePatterns}
                onChange={(e) => setIgnorePatterns(e.target.value)}
                className="w-48 px-2.5 py-1 bg-[#001721] border border-slate-800 rounded-lg text-[10px] text-slate-200 focus:outline-none focus:border-[#00b857] font-mono"
                placeholder="e.g. .git, node_modules"
              />
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2">
            <button
              onClick={handleAnalyze}
              disabled={loading || !activeConnection}
              className="px-4 py-1 bg-[#001721] hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white text-[11px] font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1.5 disabled:opacity-40"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              <span>{loading ? 'Analyzing...' : 'Scan Folders'}</span>
            </button>

            {differences.length > 0 && (
              <button
                onClick={handleRunSync}
                className="px-4 py-1 bg-[#00b857] hover:bg-[#009b46] text-white text-[11px] font-bold rounded-lg cursor-pointer border-none shadow-md shadow-[#00b857]/10 hover:shadow-[#00b857]/20 transition-all flex items-center gap-1.5 animate-scale-in"
              >
                <Play size={11} />
                <span>Execute Sync ({selectedPaths.size})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Checklist and Differences List Area */}
      <div className="flex-1 overflow-auto p-4 flex flex-col min-h-0">
        {error && (
          <div className="flex items-start gap-2.5 p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 max-w-2xl mx-auto w-full select-text animate-fade-in text-left">
            <ShieldAlert size={16} className="shrink-0 mt-0.5 text-red-500" />
            <div className="flex flex-col gap-1">
              <span className="font-bold text-xs uppercase tracking-wider">Synchronization Error</span>
              <span className="text-[11px] leading-relaxed">{error}</span>
            </div>
          </div>
        )}

        {!error && differences.length === 0 && !loading && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-500 select-none py-12">
            <div className="p-4 rounded-2xl bg-[#001721] text-[#00b857] border border-slate-800">
              <FolderSync size={32} />
            </div>
            <div className="text-center max-w-sm">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-1">
                {activeConnection ? 'Directories in Sync' : 'No Connection Active'}
              </h3>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {activeConnection 
                  ? 'Local and remote directories are fully synchronized. Scan directories to check again.' 
                  : 'Establish a remote FTP, SFTP, or S3 connection first to synchronize directory structures.'
                }
              </p>
            </div>
            {activeConnection && (
              <button
                onClick={handleAnalyze}
                className="mt-2 px-3 py-1.5 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold text-[10px] cursor-pointer transition-all border-none"
              >
                Scan Folders Now
              </button>
            )}
          </div>
        )}

        {/* Sync table layout */}
        {!error && differences.length > 0 && (
          <div className="flex-1 flex flex-col gap-3 min-h-0 animate-fade-in">
            {/* Selection actions bar */}
            <div className="flex items-center justify-between select-none shrink-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Select items to sync ({selectedPaths.size} of {differences.length} checked)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleSelectAll}
                  className="px-2.5 py-1 rounded bg-slate-800/40 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-colors font-bold text-[10px] cursor-pointer"
                >
                  Select All
                </button>
                <button
                  onClick={handleSelectNone}
                  className="px-2.5 py-1 rounded bg-slate-800/40 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-colors font-bold text-[10px] cursor-pointer"
                >
                  Deselect All
                </button>
              </div>
            </div>

            {/* Checklist Table wrapper */}
            <div className="flex-1 overflow-auto border border-slate-800/80 rounded-xl bg-[#001721]/30">
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead>
                  <tr className="bg-[#001721] border-b border-slate-800 select-none sticky top-0 z-10 text-[9px] uppercase tracking-wider text-slate-400 font-bold">
                    <th className="w-12 px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={selectedPaths.size === differences.length}
                        onChange={(e) => {
                          if (e.target.checked) {
                            handleSelectAll();
                          } else {
                            handleSelectNone();
                          }
                        }}
                        className="cursor-pointer accent-[#00b857] h-3.5 w-3.5"
                      />
                    </th>
                    <th className="px-4 py-2">File Name</th>
                    <th className="px-4 py-2">Relative File Path</th>
                    <th className="w-28 px-4 py-2 text-center">Transfer Action</th>
                    <th className="w-40 px-4 py-2">Comparison Reason</th>
                    <th className="w-24 px-4 py-2 text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/40 font-sans">
                  {differences.map((diff) => {
                    const isChecked = selectedPaths.has(diff.path);
                    return (
                      <tr 
                        key={diff.path} 
                        className={`hover:bg-[#001721] group transition-colors ${isChecked ? 'bg-[#001721]/40' : ''}`}
                      >
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleSelect(diff.path)}
                            className="cursor-pointer accent-[#00b857] h-3.5 w-3.5"
                          />
                        </td>
                        <td className="px-4 py-2.5 font-medium flex items-center gap-2 select-text">
                          <FileCode size={13} className="text-[#00b857] shrink-0" />
                          <span className="truncate max-w-[200px] text-text-primary">{diff.name}</span>
                        </td>
                        <td className="px-4 py-2.5 text-text-muted font-mono truncate max-w-[300px] select-text" title={diff.path}>
                          {diff.path}
                        </td>
                        <td className="px-4 py-2.5 text-center select-none">
                          {diff.action === 'upload' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 text-[10px] font-bold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                              <ArrowUpRight size={11} /> Upload
                            </span>
                          ) : diff.action === 'conflict' ? (
                            <span className="inline-flex items-center gap-1 text-red-400 text-[10px] font-bold bg-red-500/10 px-2 py-0.5 rounded-full border border-red-500/20">
                              <AlertCircle size={11} /> Conflict
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-cyan-400 text-[10px] font-bold bg-cyan-500/10 px-2 py-0.5 rounded-full border border-cyan-500/20">
                              <ArrowDownLeft size={11} /> Download
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 select-none">{getReasonBadge(diff.reason)}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-text-muted select-text">{formatBytes(diff.size)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Conflict Resolution Modal */}
      {conflictModalOpen && conflictsList.length > 0 && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-4xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="p-6 border-b border-slate-800 flex justify-between items-center select-none">
              <div>
                <h3 className="font-extrabold text-white text-base">Conflict Resolution Required</h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  File has been modified on both sides. Resolve conflict {currentConflictIndex + 1} of {conflictsList.length}.
                </p>
              </div>
              <button onClick={() => setConflictModalOpen(false)} className="text-slate-400 hover:text-white border-none bg-transparent cursor-pointer">
                <X size={18} />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto space-y-6 flex-1">
              <div className="grid grid-cols-2 gap-4">
                {/* Local Version */}
                <div className="p-4 bg-slate-800/40 border border-slate-800 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="font-bold text-xs text-emerald-400">Local Version</span>
                    <span className="text-[10px] font-mono text-slate-400">{formatBytes(conflictsList[currentConflictIndex].size)}</span>
                  </div>
                  <div className="font-mono text-[10px] text-slate-300 break-all select-text">
                    {conflictsList[currentConflictIndex].local_path}
                  </div>
                  <div className="border border-slate-800/80 bg-slate-950/60 rounded-xl p-3 h-48 overflow-auto font-mono text-[9px] text-slate-300 whitespace-pre-wrap select-text">
                    {localSnippet}
                  </div>
                </div>

                {/* Remote Version */}
                <div className="p-4 bg-slate-800/40 border border-slate-800 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="font-bold text-xs text-cyan-400">Remote Version</span>
                    <span className="text-[10px] font-mono text-slate-400">{formatBytes(conflictsList[currentConflictIndex].size)}</span>
                  </div>
                  <div className="font-mono text-[10px] text-slate-300 break-all select-text">
                    {conflictsList[currentConflictIndex].remote_path}
                  </div>
                  <div className="border border-slate-800/80 bg-slate-950/60 rounded-xl p-3 h-48 overflow-auto font-mono text-[9px] text-slate-300 whitespace-pre-wrap select-text">
                    {remoteSnippet}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-6 border-t border-slate-800 bg-slate-950/40 flex items-center justify-between select-none">
              <button
                onClick={() => handleResolveConflict('skip')}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all border-none cursor-pointer"
              >
                Skip Syncing
              </button>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => handleResolveConflict('keep_remote')}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-all border-none cursor-pointer"
                >
                  Keep Remote
                </button>
                <button
                  onClick={() => handleResolveConflict('keep_both')}
                  className="px-4 py-2 rounded-xl bg-slate-600 hover:bg-slate-500 text-white text-xs font-bold transition-all border-none cursor-pointer"
                >
                  Keep Both (Rename)
                </button>
                <button
                  onClick={() => handleResolveConflict('keep_local')}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all border-none cursor-pointer"
                >
                  Keep Local
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
