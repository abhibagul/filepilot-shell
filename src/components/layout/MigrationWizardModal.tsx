import { useState } from 'react';
import { X, CloudLightning, Folder, ArrowRightLeft, AlertCircle } from 'lucide-react';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { useConnectionStore } from '../../stores/connectionStore';
import { useAlertStore } from '../../stores/alertStore';
import { migrateFolders } from '../../lib/tauri-api';

interface MigrationWizardModalProps {
  onClose: () => void;
}

export function MigrationWizardModal({ onClose }: MigrationWizardModalProps) {
  const { localPath, remotePath, activePane } = useFileSystemStore();
  const activeConnection = useConnectionStore((s) => s.activeConnection);
  const { addAlert } = useAlertStore();

  const [srcType, setSrcType] = useState<'local' | 'remote'>(activePane === 'local' ? 'local' : 'remote');
  const [destType, setDestType] = useState<'local' | 'remote'>(activePane === 'remote' ? 'local' : 'remote');

  const [srcPath, setSrcPath] = useState(activePane === 'local' ? localPath : (remotePath || ''));
  const [destPath, setDestPath] = useState(activePane === 'remote' ? localPath : (remotePath || ''));

  const [deleteSource, setDeleteSource] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcPath || !destPath) {
      addAlert('Both source and destination paths must be specified.', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      const srcConnId = srcType === 'remote' && activeConnection ? activeConnection.connection_id : null;
      const destConnId = destType === 'remote' && activeConnection ? activeConnection.connection_id : null;

      await migrateFolders(srcConnId, srcPath, destConnId, destPath, deleteSource);
      
      addAlert('Migration job queued successfully in background! Track progress in Active Transfers panel.', 'success');
      onClose();
    } catch (err: any) {
      addAlert(`Failed to launch migration: ${err}`, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const fillCurrentPath = (type: 'src' | 'dest', mode: 'local' | 'remote') => {
    const targetPath = mode === 'local' ? localPath : (remotePath || '');
    if (type === 'src') {
      setSrcType(mode);
      setSrcPath(targetPath);
    } else {
      setDestType(mode);
      setDestPath(targetPath);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />

      {/* Modal Container */}
      <div className="relative w-full max-w-lg bg-[#001e2b] border border-[#113243] rounded-xl shadow-2xl overflow-hidden flex flex-col animate-scale-in text-left">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#113243] bg-[#001721]/50">
          <div className="flex items-center gap-2">
            <CloudLightning className="w-5 h-5 text-[#00b857] animate-pulse" />
            <h3 className="text-sm font-black text-white uppercase tracking-wider">
              Multi-Cloud Migration Wizard
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors bg-transparent border-none cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="bg-[#001721] border border-[#113243] rounded-lg p-3 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <p className="text-[10.5px] text-slate-300 leading-relaxed">
              This wizard pipelines files directly between active endpoints in memory with zero intermediate disk writes.
            </p>
          </div>

          <div className="flex items-center justify-center gap-3 py-1 text-slate-500">
            <div className="flex-1 border-t border-dashed border-[#113243]"></div>
            <ArrowRightLeft className="w-4 h-4 text-[#00b857]" />
            <div className="flex-1 border-t border-dashed border-[#113243]"></div>
          </div>

          {/* Source Config */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Source Endpoint
              </label>
              <div className="flex gap-1 text-[8px] font-bold">
                <button
                  type="button"
                  onClick={() => fillCurrentPath('src', 'local')}
                  className="px-2 py-0.5 rounded bg-[#001721] border border-[#113243] text-slate-300 hover:text-white"
                >
                  Use Local Path
                </button>
                {activeConnection && (
                  <button
                    type="button"
                    onClick={() => fillCurrentPath('src', 'remote')}
                    className="px-2 py-0.5 rounded bg-[#001721] border border-[#113243] text-[#00b857] hover:text-white"
                  >
                    Use Remote Path
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <select
                value={srcType}
                onChange={(e) => setSrcType(e.target.value as 'local' | 'remote')}
                className="w-full px-3 py-2 bg-[#001721] border border-[#113243] rounded-lg text-xs text-white focus:outline-none"
              >
                <option value="local">Local Drive</option>
                {activeConnection && (
                  <option value="remote">
                    {activeConnection.protocol.toUpperCase()}: {activeConnection.host}
                  </option>
                )}
              </select>
              <div className="col-span-2 relative">
                <input
                  type="text"
                  value={srcPath}
                  onChange={(e) => setSrcPath(e.target.value)}
                  placeholder="Source folder or file path"
                  className="w-full pl-8 pr-3 py-2 bg-[#001721] border border-[#113243] rounded-lg text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00b857]"
                />
                <Folder size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-450" />
              </div>
            </div>
          </div>

          {/* Destination Config */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Destination Endpoint
              </label>
              <div className="flex gap-1 text-[8px] font-bold">
                <button
                  type="button"
                  onClick={() => fillCurrentPath('dest', 'local')}
                  className="px-2 py-0.5 rounded bg-[#001721] border border-[#113243] text-slate-300 hover:text-white"
                >
                  Use Local Path
                </button>
                {activeConnection && (
                  <button
                    type="button"
                    onClick={() => fillCurrentPath('dest', 'remote')}
                    className="px-2 py-0.5 rounded bg-[#001721] border border-[#113243] text-[#00b857] hover:text-white"
                  >
                    Use Remote Path
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <select
                value={destType}
                onChange={(e) => setDestType(e.target.value as 'local' | 'remote')}
                className="w-full px-3 py-2 bg-[#001721] border border-[#113243] rounded-lg text-xs text-white focus:outline-none"
              >
                <option value="local">Local Drive</option>
                {activeConnection && (
                  <option value="remote">
                    {activeConnection.protocol.toUpperCase()}: {activeConnection.host}
                  </option>
                )}
              </select>
              <div className="col-span-2 relative">
                <input
                  type="text"
                  value={destPath}
                  onChange={(e) => setDestPath(e.target.value)}
                  placeholder="Destination folder path"
                  className="w-full pl-8 pr-3 py-2 bg-[#001721] border border-[#113243] rounded-lg text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00b857]"
                />
                <Folder size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-450" />
              </div>
            </div>
          </div>

          {/* Action type */}
          <div className="pt-2 border-t border-[#113243] flex items-center justify-between">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteSource}
                onChange={(e) => setDeleteSource(e.target.checked)}
                className="rounded border-[#113243] bg-[#001721] text-[#00b857] focus:ring-[#00b857]/30"
              />
              <span className="text-xs text-slate-300 font-semibold">
                Delete source files after migration (Move Mode)
              </span>
            </label>
          </div>

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-2 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-bold transition-all border-none cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 bg-[#00b857] hover:bg-[#009b49] text-white rounded-lg text-xs font-bold transition-all border-none cursor-pointer flex items-center gap-1.5"
            >
              {isSubmitting ? 'Queueing...' : 'Start Migration'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
