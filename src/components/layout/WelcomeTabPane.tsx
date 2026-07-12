import { useState, useEffect } from 'react';
import { useConnectionStore } from '../../stores/connectionStore';
import type { ConnectionProfile } from '../../types/connection';
import { 
  History, 
  Server, 
  Search, 
  Zap,
  Sliders,
  Laptop
} from 'lucide-react';

interface WelcomeTabPaneProps {
  onConnectProfile: (profile: ConnectionProfile) => void;
  onConnectLocal: () => void;
  onConnectRecent: (recent: any) => void;
  onOpenSettings: () => void;
}

export function WelcomeTabPane({
  onConnectProfile,
  onConnectLocal,
  onConnectRecent,
  onOpenSettings,
}: WelcomeTabPaneProps) {
  const profiles = useConnectionStore((s) => s.profiles);
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);
  const [searchQuery, setSearchQuery] = useState('');
  const [recentConnections, setRecentConnections] = useState<any[]>([]);

  useEffect(() => {
    loadProfiles();
    try {
      const recentStr = localStorage.getItem('filepilot_recent_connections') || '[]';
      setRecentConnections(JSON.parse(recentStr));
    } catch (err) {
      console.warn('Failed to load recent connections:', err);
    }
  }, [loadProfiles]);

  const filteredProfiles = profiles.filter(p => {
    const search = searchQuery.toLowerCase();
    return (
      p.name.toLowerCase().includes(search) ||
      p.host.toLowerCase().includes(search) ||
      (p.username && p.username.toLowerCase().includes(search)) ||
      (p.protocol && p.protocol.toLowerCase().includes(search))
    );
  });

  return (
    <div className="flex-1 w-full h-full bg-[#050c14] overflow-y-auto p-6 md:p-10 select-none text-left" style={{ fontFamily: "Outfit, Inter, 'Segoe UI', system-ui, sans-serif" }}>
      {/* Hero Section */}
      <div className="mb-10 text-left max-w-4xl">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-extrabold uppercase tracking-widest mb-4">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
          Terminal Shell Active
        </div>
        <h1 className="text-3xl md:text-4xl font-extrabold bg-gradient-to-r from-emerald-400 via-teal-300 to-emerald-400 bg-clip-text text-transparent tracking-tight">
          Welcome to FilePilot Shell
        </h1>
        <p className="text-slate-400 text-xs md:text-sm mt-2 max-w-2xl font-medium leading-relaxed">
          A high-performance stateful multi-protocol terminal client. Spawn multiple split panes, run custom macros, collaborate in real-time, and leverage our local FilePilot Autopilot helper.
        </p>
      </div>

      <div className="max-w-6xl space-y-10">
        {/* Quick Launch Cards */}
        <div>
          <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">
            Quick Start
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Local Shell Card */}
            <div 
              onClick={onConnectLocal}
              className="bg-[#02080f]/90 border border-slate-800/80 hover:border-emerald-500/40 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] flex items-start gap-4 hover:shadow-[0_0_20px_rgba(16,185,129,0.04)]"
            >
              <div className="p-3.5 rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0">
                <Laptop size={20} className="animate-pulse" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-200">Local Terminal</h3>
                <p className="text-slate-400 text-xs mt-1 leading-relaxed">
                  Start an interactive local shell session on this host computer without network latency.
                </p>
              </div>
            </div>

            {/* Remote Connection Card */}
            <div 
              onClick={onOpenSettings}
              className="bg-[#02080f]/90 border border-slate-800/80 hover:border-emerald-500/40 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] flex items-start gap-4 hover:shadow-[0_0_20px_rgba(16,185,129,0.04)]"
            >
              <div className="p-3.5 rounded-xl bg-teal-500/10 text-teal-400 shrink-0">
                <Sliders size={20} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-200">Configure Remote Session</h3>
                <p className="text-slate-400 text-xs mt-1 leading-relaxed">
                  Establish a new SSH, Telnet, Serial or raw TCP socket connection manually.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Recent Connections */}
        {recentConnections.length > 0 && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <History size={14} className="text-emerald-450" />
              <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest">
                Recent Connections
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {recentConnections.map((recent, idx) => (
                <div
                  key={idx}
                  onClick={() => onConnectRecent(recent)}
                  className="bg-[#02080f]/60 border border-slate-850 hover:border-emerald-500/35 rounded-xl p-3.5 hover:bg-[#02080f]/90 cursor-pointer transition-all duration-200 flex items-start gap-3 hover:scale-[1.01]"
                >
                  <div className="p-2 rounded-lg bg-slate-900/80 text-emerald-400 shrink-0 mt-0.5">
                    <Zap size={13} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-200 truncate">{recent.name}</h3>
                    <p className="text-[10px] text-slate-400 font-mono mt-0.5 truncate">
                      {recent.protocol.toUpperCase()} · {recent.user ? `${recent.user}@` : ''}{recent.host}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Saved Connections */}
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 border-b border-slate-900 pb-3">
            <div className="flex items-center gap-2">
              <Server size={14} className="text-teal-400" />
              <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest">
                Saved Connection Profiles
              </h2>
            </div>
            
            {/* Search Input */}
            <div className="relative flex items-center bg-[#020617]/90 border border-slate-850 rounded-xl px-2.5 py-1 focus-within:border-emerald-500/40 w-full sm:w-64 transition-all duration-300">
              <Search size={12} className="text-slate-500 shrink-0 mr-1.5" />
              <input
                type="text"
                placeholder="Search profiles..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-transparent text-slate-200 text-xs focus:outline-none w-full"
              />
            </div>
          </div>

          {filteredProfiles.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {filteredProfiles.map((profile) => {
                const isLocal = ['local'].includes(profile.protocol);
                return (
                  <div
                    key={profile.id}
                    onClick={() => onConnectProfile(profile)}
                    className="bg-[#02080f]/50 border border-slate-850 hover:border-emerald-500/30 rounded-xl p-4 hover:bg-[#02080f]/80 cursor-pointer transition-all duration-200 flex flex-col justify-between hover:scale-[1.01] hover:shadow-[0_0_15px_rgba(16,185,129,0.02)] min-h-[90px]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-slate-200 truncate">{profile.name}</span>
                        <span className="px-1.5 py-0.5 rounded text-[8px] font-mono font-black uppercase tracking-wider bg-slate-900 text-slate-400 border border-slate-800 shrink-0">
                          {profile.protocol}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 font-mono mt-1.5 truncate">
                        {isLocal ? 'Local Session' : `${profile.username || 'root'}@${profile.host}`}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-[#02080f]/30 border border-slate-900 border-dashed rounded-2xl py-8 px-4 text-center">
              <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block mb-1">
                No saved profiles found
              </span>
              <p className="text-slate-600 text-xs max-w-sm mx-auto">
                {searchQuery ? 'Try clearing your filter search query.' : 'Click "Configure Remote Session" above to set up a new server profile.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
