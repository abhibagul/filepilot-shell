// FilePilot Sync & Backup Scheduler UI Component
import { useState, useEffect } from 'react';
import {
  Calendar,
  Clock,
  Play,
  Pause,
  Trash2,
  Plus,
  RefreshCw,
  X,
  ArrowRight,
  Folder,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import {
  listSyncJobs,
  createSyncJob,
  deleteSyncJob,
  toggleSyncJob,
  type SyncJob,
} from '../../lib/tauri-api';
import { useConnectionStore } from '../../stores/connectionStore';
import { useModalStore } from '../../stores/modalStore';

export function SchedulerTab() {
  const confirm = useModalStore((s) => s.confirm);
  const [jobs, setJobs] = useState<SyncJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const fetchJobs = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listSyncJobs();
      setJobs(res);
    } catch (e: any) {
      setError(e.toString());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchJobs();
  }, []);

  const handleToggle = async (id: string, currentEnabled: number) => {
    try {
      await toggleSyncJob(id, currentEnabled === 0);
      fetchJobs();
    } catch (e: any) {
      setError(e.toString());
    }
  };

  const handleDelete = async (id: string) => {
    if (!await confirm('Delete Scheduled Task', 'Are you sure you want to delete this scheduled task?')) return;
    try {
      await deleteSyncJob(id);
      fetchJobs();
    } catch (e: any) {
      setError(e.toString());
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden select-none p-3 space-y-3">
      {/* Header toolbar */}
      <div className="flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1.5">
          <Calendar size={14} className="text-brand-400" />
          <span className="text-[10px] uppercase font-bold text-text-muted tracking-wider">
            Scheduled Backups & Syncs
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={fetchJobs}
            disabled={loading}
            className="p-1 rounded hover:bg-surface-3 text-text-secondary hover:text-text-primary transition-colors cursor-pointer border-none bg-transparent"
            title="Refresh jobs list"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-brand-600 hover:bg-brand-700 text-white text-[10px] font-semibold transition-colors cursor-pointer border-none shadow-sm shadow-brand-600/10"
          >
            <Plus size={11} />
            <span>Create Task</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-2 rounded bg-accent-red/10 border border-accent-red/20 text-[10px] text-accent-red shrink-0">
          <AlertCircle size={12} />
          <span>{error}</span>
        </div>
      )}

      {/* Main List */}
      <div className="flex-1 overflow-y-auto scrollbar-thin space-y-2">
        {loading && jobs.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-xs text-text-muted">
            <RefreshCw size={14} className="animate-spin mr-1.5" />
            Loading scheduled tasks...
          </div>
        ) : jobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-text-muted space-y-1.5">
            <Calendar size={24} className="opacity-25" />
            <p>No backup or sync jobs scheduled.</p>
            <p className="text-[10px] opacity-75">Click "Create Task" above to configure periodic directory transfers.</p>
          </div>
        ) : (
          jobs.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              onToggle={() => handleToggle(job.id, job.enabled)}
              onDelete={() => handleDelete(job.id)}
            />
          ))
        )}
      </div>

      {showCreateModal && (
        <CreateJobModal
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => {
            setShowCreateModal(false);
            fetchJobs();
          }}
        />
      )}
    </div>
  );
}

function JobRow({
  job,
  onToggle,
  onDelete,
}: {
  job: SyncJob;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const profiles = useConnectionStore((s) => s.profiles);
  const srcProfileName = job.source_profile
    ? profiles.find((p) => p.id === job.source_profile)?.name || 'Remote Server'
    : 'Local Filesystem';
  const destProfileName = job.dest_profile
    ? profiles.find((p) => p.id === job.dest_profile)?.name || 'Remote Server'
    : 'Local Filesystem';

  return (
    <div className={`p-3 rounded-lg border bg-surface-2 transition-all flex items-center justify-between gap-4
                     ${job.enabled === 1 ? 'border-border' : 'border-border/40 opacity-60'}`}>
      <div className="space-y-1 min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-text-primary truncate">{job.name}</span>
          <span className="px-1.5 py-0.5 rounded-full bg-surface-3 text-text-secondary text-[9px] font-mono font-medium">
            {job.schedule}
          </span>
          {job.enabled === 1 ? (
            <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-accent-green/10 text-accent-green text-[9px] font-semibold">
              <CheckCircle2 size={8} /> Active
            </span>
          ) : (
            <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-text-muted/10 text-text-muted text-[9px] font-semibold">
              <Clock size={8} /> Paused
            </span>
          )}
        </div>

        {/* Paths Details */}
        <div className="flex items-center gap-2 text-[10px] text-text-muted font-medium truncate">
          <span className="flex items-center gap-1 text-text-secondary">
            <Folder size={10} className="text-text-muted" />
            <span className="font-semibold text-brand-400">{srcProfileName}:</span>
            <span className="truncate">{job.source_path}</span>
          </span>
          <ArrowRight size={10} className="shrink-0" />
          <span className="flex items-center gap-1 text-text-secondary">
            <Folder size={10} className="text-text-muted" />
            <span className="font-semibold text-brand-400">{destProfileName}:</span>
            <span className="truncate">{job.dest_path}</span>
          </span>
        </div>

        {/* Last Run Info */}
        <div className="text-[9px] text-text-muted flex items-center gap-1">
          <Clock size={9} />
          <span>Last Run: {job.last_run ? new Date(job.last_run).toLocaleString() : 'Never'}</span>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={onToggle}
          className={`p-1.5 rounded-lg hover:bg-surface-hover transition-colors cursor-pointer border-none bg-transparent
                      ${job.enabled === 1 ? 'text-accent-amber hover:text-accent-amber' : 'text-accent-green hover:text-accent-green'}`}
          title={job.enabled === 1 ? 'Pause Task' : 'Activate Task'}
        >
          {job.enabled === 1 ? <Pause size={12} /> : <Play size={12} />}
        </button>
        <button
          onClick={onDelete}
          className="p-1.5 rounded-lg hover:bg-surface-hover text-text-muted hover:text-accent-red transition-colors cursor-pointer border-none bg-transparent"
          title="Delete Task"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}

function CreateJobModal({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const profiles = useConnectionStore((s) => s.profiles);
  const [name, setName] = useState('');
  const [direction, setDirection] = useState('upload'); // upload | download
  const [remoteProfile, setRemoteProfile] = useState('');
  const [sourcePath, setSourcePath] = useState('');
  const [destPath, setDestPath] = useState('');
  const [schedule, setSchedule] = useState('0 2 * * *'); // default daily 2 AM
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // visual cron builder helper states
  const [showHelper, setShowHelper] = useState(false);
  const [helperFrequency, setHelperFrequency] = useState('daily'); // minutes | hours | daily | weekly | monthly
  const [helperMinute, setHelperMinute] = useState('0');
  const [helperHour, setHelperHour] = useState('2');
  const [helperDayOfWeek, setHelperDayOfWeek] = useState('0'); // 0 = Sunday
  const [helperDayOfMonth, setHelperDayOfMonth] = useState('1');
  const [helperInterval, setHelperInterval] = useState('5'); // for minutes/hours intervals

  useEffect(() => {
    if (!showHelper) return;
    let expr = '';
    if (helperFrequency === 'minutes') {
      expr = `*/${helperInterval} * * * *`;
    } else if (helperFrequency === 'hours') {
      expr = `${helperMinute} */${helperInterval} * * *`;
    } else if (helperFrequency === 'daily') {
      expr = `${helperMinute} ${helperHour} * * *`;
    } else if (helperFrequency === 'weekly') {
      expr = `${helperMinute} ${helperHour} * * ${helperDayOfWeek}`;
    } else if (helperFrequency === 'monthly') {
      expr = `${helperMinute} ${helperHour} ${helperDayOfMonth} * *`;
    }
    setSchedule(expr);
  }, [showHelper, helperFrequency, helperMinute, helperHour, helperDayOfWeek, helperDayOfMonth, helperInterval]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Please specify a task name.');
    if (!sourcePath.trim()) return setError('Please specify a source directory path.');
    if (!destPath.trim()) return setError('Please specify a destination directory path.');
    if (!schedule.trim()) return setError('Please specify a cron expression.');

    setError(null);
    setSubmitting(true);
    try {
      // Determine profiles based on direction
      const sourceProfile = direction === 'upload' ? null : remoteProfile || null;
      const destProfile = direction === 'upload' ? remoteProfile || null : null;

      await createSyncJob(
        name,
        sourceProfile,
        sourcePath,
        destProfile,
        destPath,
        direction,
        schedule
      );
      onSuccess();
    } catch (err: any) {
      setError(err.toString());
    } finally {
      setSubmitting(false);
    }
  };

  const selectPreset = (preset: string) => {
    setSchedule(preset);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Modal Box */}
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-md bg-[#001721] border border-slate-800 rounded-xl shadow-2xl overflow-hidden animate-fade-in text-xs flex flex-col max-h-[90vh] text-slate-200"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800/80 bg-[#001017] shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-[#00b857]/10 text-[#00b857]">
              <Calendar size={15} />
            </div>
            <span className="font-bold text-white text-xs uppercase tracking-wider">Create Scheduled Backup Task</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-850 text-slate-400 hover:text-white transition-colors cursor-pointer border-none bg-transparent"
          >
            <X size={15} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-4 overflow-y-auto scrollbar-thin">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-950/40 border border-red-900/50 text-red-400 animate-fade-in text-left">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed">{error}</p>
            </div>
          )}

          {/* Task Name */}
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
              Task Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Daily WebDAV Backup"
              className="w-full px-3 py-2 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20 transition-all duration-150 shadow-inner"
              required
            />
          </div>

          {/* Direction & Remote Profile */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Direction
              </label>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value)}
                className="w-full px-3 py-2 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20 transition-all duration-150"
              >
                <option value="upload" className="bg-[#001721] text-slate-200">Local → Remote (Upload)</option>
                <option value="download" className="bg-[#001721] text-slate-200">Remote → Local (Download)</option>
              </select>
            </div>

            {/* Remote Profile */}
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Remote Profile
              </label>
              <select
                value={remoteProfile}
                onChange={(e) => setRemoteProfile(e.target.value)}
                className="w-full px-3 py-2 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20 transition-all duration-150"
                required
              >
                <option value="" className="bg-[#001721] text-slate-400">-- Select Remote Profile --</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#001721] text-slate-200">
                    {p.name} ({p.protocol.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Source Folder Path */}
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
              Source Folder Path
            </label>
            <input
              type="text"
              value={sourcePath}
              onChange={(e) => setSourcePath(e.target.value)}
              placeholder={direction === 'upload' ? 'C:/Users/abbyb/documents' : '/var/www/html'}
              className="w-full px-3 py-2 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-white placeholder-slate-650 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20 transition-all duration-150 font-mono shadow-inner text-xs"
              required
            />
          </div>

          {/* Destination Folder Path */}
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
              Destination Folder Path
            </label>
            <input
              type="text"
              value={destPath}
              onChange={(e) => setDestPath(e.target.value)}
              placeholder={direction === 'upload' ? '/backup/documents' : 'C:/Backup/remote_files'}
              className="w-full px-3 py-2 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-white placeholder-slate-650 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20 transition-all duration-150 font-mono shadow-inner text-xs"
              required
            />
          </div>

          {/* Cron Schedule */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Cron Schedule
              </label>
              <button
                type="button"
                onClick={() => {
                  setShowHelper(!showHelper);
                }}
                className="text-[10px] text-[#00b857] hover:underline font-bold bg-transparent border-none cursor-pointer"
              >
                {showHelper ? 'Hide Preset Builder' : 'Use Preset Builder'}
              </button>
            </div>
            <input
              type="text"
              value={schedule}
              onChange={(e) => setSchedule(e.target.value)}
              placeholder="* * * * *"
              className="w-full px-3 py-2 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-white focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20 transition-all duration-150 font-mono text-center font-bold text-sm tracking-widest shadow-inner"
              required
            />
            
            {showHelper ? (
              <div className="grid grid-cols-2 gap-2 mt-2 p-3 bg-[#001017] border border-slate-800 rounded-lg text-left">
                <div className="col-span-2">
                  <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Frequency</label>
                  <select
                    value={helperFrequency}
                    onChange={(e) => setHelperFrequency(e.target.value)}
                    className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20"
                  >
                    <option value="minutes" className="bg-[#001721] text-slate-200">Every X Minutes</option>
                    <option value="hours" className="bg-[#001721] text-slate-200">Every X Hours</option>
                    <option value="daily" className="bg-[#001721] text-slate-200">Daily</option>
                    <option value="weekly" className="bg-[#001721] text-slate-200">Weekly</option>
                    <option value="monthly" className="bg-[#001721] text-slate-200">Monthly</option>
                  </select>
                </div>

                {helperFrequency === 'minutes' && (
                  <div className="col-span-2">
                    <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Interval (Minutes)</label>
                    <select
                      value={helperInterval}
                      onChange={(e) => setHelperInterval(e.target.value)}
                      className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                    >
                      <option value="1" className="bg-[#001721] text-slate-200">Every Minute (* * * * *)</option>
                      <option value="5" className="bg-[#001721] text-slate-200">Every 5 Minutes (*/5 * * * *)</option>
                      <option value="10" className="bg-[#001721] text-slate-200">Every 10 Minutes (*/10 * * * *)</option>
                      <option value="15" className="bg-[#001721] text-slate-200">Every 15 Minutes (*/15 * * * *)</option>
                      <option value="30" className="bg-[#001721] text-slate-200">Every 30 Minutes (*/30 * * * *)</option>
                    </select>
                  </div>
                )}

                {helperFrequency === 'hours' && (
                  <>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Interval (Hours)</label>
                      <select
                        value={helperInterval}
                        onChange={(e) => setHelperInterval(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        <option value="1" className="bg-[#001721] text-slate-200">Every Hour</option>
                        <option value="2" className="bg-[#001721] text-slate-200">Every 2 Hours</option>
                        <option value="4" className="bg-[#001721] text-slate-200">Every 4 Hours</option>
                        <option value="8" className="bg-[#001721] text-slate-200">Every 8 Hours</option>
                        <option value="12" className="bg-[#001721] text-slate-200">Every 12 Hours</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">At Minute</label>
                      <select
                        value={helperMinute}
                        onChange={(e) => setHelperMinute(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        <option value="0" className="bg-[#001721] text-slate-200">:00</option>
                        <option value="5" className="bg-[#001721] text-slate-200">:05</option>
                        <option value="10" className="bg-[#001721] text-slate-200">:10</option>
                        <option value="15" className="bg-[#001721] text-slate-200">:15</option>
                        <option value="30" className="bg-[#001721] text-slate-200">:30</option>
                        <option value="45" className="bg-[#001721] text-slate-200">:45</option>
                      </select>
                    </div>
                  </>
                )}

                {helperFrequency === 'daily' && (
                  <>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Hour (0-23)</label>
                      <select
                        value={helperHour}
                        onChange={(e) => setHelperHour(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        {Array.from({ length: 24 }).map((_, h) => (
                          <option key={h} value={String(h)} className="bg-[#001721] text-slate-200">{String(h).padStart(2, '0')}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Minute (0-59)</label>
                      <select
                        value={helperMinute}
                        onChange={(e) => setHelperMinute(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        {Array.from({ length: 60 }).map((_, m) => (
                          <option key={m} value={String(m)} className="bg-[#001721] text-slate-200">{String(m).padStart(2, '0')}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {helperFrequency === 'weekly' && (
                  <>
                    <div className="col-span-2">
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Day of Week</label>
                      <select
                        value={helperDayOfWeek}
                        onChange={(e) => setHelperDayOfWeek(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        <option value="0" className="bg-[#001721] text-slate-200">Sunday</option>
                        <option value="1" className="bg-[#001721] text-slate-200">Monday</option>
                        <option value="2" className="bg-[#001721] text-slate-200">Tuesday</option>
                        <option value="3" className="bg-[#001721] text-slate-200">Wednesday</option>
                        <option value="4" className="bg-[#001721] text-slate-200">Thursday</option>
                        <option value="5" className="bg-[#001721] text-slate-200">Friday</option>
                        <option value="6" className="bg-[#001721] text-slate-200">Saturday</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Hour</label>
                      <select
                        value={helperHour}
                        onChange={(e) => setHelperHour(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        {Array.from({ length: 24 }).map((_, h) => (
                          <option key={h} value={String(h)} className="bg-[#001721] text-slate-200">{String(h).padStart(2, '0')}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Minute</label>
                      <select
                        value={helperMinute}
                        onChange={(e) => setHelperMinute(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857]"
                      >
                        {Array.from({ length: 60 }).map((_, m) => (
                          <option key={m} value={String(m)} className="bg-[#001721] text-slate-200">{String(m).padStart(2, '0')}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {helperFrequency === 'monthly' && (
                  <>
                    <div className="col-span-2">
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Day of Month</label>
                      <select
                        value={helperDayOfMonth}
                        onChange={(e) => setHelperDayOfMonth(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857] font-mono"
                      >
                        {Array.from({ length: 31 }).map((_, d) => (
                          <option key={d + 1} value={String(d + 1)} className="bg-[#001721] text-slate-200">{d + 1}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Hour</label>
                      <select
                        value={helperHour}
                        onChange={(e) => setHelperHour(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857] font-mono"
                      >
                        {Array.from({ length: 24 }).map((_, h) => (
                          <option key={h} value={String(h)} className="bg-[#001721] text-slate-200">{String(h).padStart(2, '0')}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-400 uppercase mb-1">Minute</label>
                      <select
                        value={helperMinute}
                        onChange={(e) => setHelperMinute(e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#001a26] border border-slate-800 rounded text-xs text-slate-200 focus:outline-none focus:border-[#00b857] font-mono"
                      >
                        {Array.from({ length: 60 }).map((_, m) => (
                          <option key={m} value={String(m)} className="bg-[#001721] text-slate-200">{String(m).padStart(2, '0')}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            ) : (
              /* Presets */
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => selectPreset('*/5 * * * *')}
                  className="px-2.5 py-1.5 bg-[#001017] hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-md text-[9px] font-bold cursor-pointer transition-colors"
                >
                  Every 5m
                </button>
                <button
                  type="button"
                  onClick={() => selectPreset('0 * * * *')}
                  className="px-2.5 py-1.5 bg-[#001017] hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-md text-[9px] font-bold cursor-pointer transition-colors"
                >
                  Hourly
                </button>
                <button
                  type="button"
                  onClick={() => selectPreset('0 2 * * *')}
                  className="px-2.5 py-1.5 bg-[#001017] hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-md text-[9px] font-bold cursor-pointer transition-colors"
                >
                  Daily (2 AM)
                </button>
                <button
                  type="button"
                  onClick={() => selectPreset('0 0 * * 0')}
                  className="px-2.5 py-1.5 bg-[#001017] hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-md text-[9px] font-bold cursor-pointer transition-colors"
                >
                  Weekly (Sun)
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-slate-800/80 bg-[#001017] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-bold text-slate-400 hover:bg-slate-850 hover:text-white transition-colors border-none bg-transparent cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-1.5 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold transition-all disabled:opacity-50 border-none cursor-pointer shadow-md hover:shadow-[#00b857]/10 uppercase tracking-wide text-[10px]"
          >
            {submitting ? 'Creating...' : 'Create Task'}
          </button>
        </div>
      </form>
    </div>
  );
}
