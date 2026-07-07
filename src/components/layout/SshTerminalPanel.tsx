import { useEffect, useRef, useState } from 'react';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { useConnectionStore } from '../../stores/connectionStore';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { invoke } from '@tauri-apps/api/core';
import { 
  Globe, 
  Key, 
  RefreshCw, 
  Terminal as TermIcon, 
  Sliders, 
  Trash2, 
  Plug, 
  AlertCircle,
  Plus,
  X,
  Play,
  Settings,
  ChevronRight,
  Monitor
} from 'lucide-react';

import 'xterm/css/xterm.css';

interface TerminalTab {
  id: string;
  name: string;
  host: string;
  port: string;
  user: string;
  pass: string;
  connectionStatus: 'connected' | 'disconnected' | 'connecting';
  currentDir: string;
  homeDir?: string;
}

interface MacroSnippet {
  label: string;
  command: string;
  category: string;
}

const DEFAULT_MACROS: MacroSnippet[] = [
  { label: 'System Resource Monitor', command: 'top', category: 'Monitor' },
  { label: 'Disk Space Usage', command: 'df -h', category: 'Monitor' },
  { label: 'Network Port Status', command: 'ss -tulpn', category: 'Network' },
  { label: 'Active Web Connections', command: 'netstat -anp | grep :80', category: 'Network' },
  { label: 'Update Package List', command: 'sudo apt update', category: 'Admin' },
  { label: 'Show OS Release Info', command: 'cat /etc/os-release', category: 'Admin' },
  { label: 'Check Memory Usage', command: 'free -h', category: 'Monitor' },
  { label: 'Show Listening Services', command: 'sudo lsof -i -P -n | grep LISTEN', category: 'Network' },
];

const getHomePrefix = (username: string, homeDir?: string) => {
  if (homeDir) return homeDir;
  const user = username || 'root';
  return user === 'root' ? '/root' : `/home/${user}`;
};

const translateSshToSftp = (sshPath: string, username: string, homeDir: string | undefined, currentSftpPath: string) => {
  const prefix = getHomePrefix(username, homeDir);
  const isChrooted = currentSftpPath && !currentSftpPath.startsWith(prefix);
  
  if (isChrooted && sshPath.startsWith(prefix)) {
    let relative = sshPath.slice(prefix.length).trim();
    if (!relative.startsWith('/')) {
      relative = '/' + relative;
    }
    return relative.replace(/\/+/g, '/').replace(/(?!^\/)\/$/, '') || '/';
  }
  return sshPath;
};

const translateSftpToSsh = (sftpPath: string, username: string, homeDir: string | undefined) => {
  const prefix = getHomePrefix(username, homeDir);
  const isChrooted = sftpPath && !sftpPath.startsWith(prefix);
  
  if (isChrooted) {
    return `${prefix}/${sftpPath}`.replace(/\/+/g, '/').replace(/(?!^\/)\/$/, '');
  }
  return sftpPath;
};

export function SshTerminalPanel() {
  const terminalRef = useRef<HTMLDivElement>(null);
  const terminalsRef = useRef<Record<string, { term: Terminal; fit: FitAddon; unlisten?: () => void }>>({});

  const activeConnection = useConnectionStore((s) => s.activeConnection);
  const lastConnectRequest = useConnectionStore((s) => s.lastConnectRequest);
  const remotePath = useFileSystemStore((s) => s.remotePath);

  // Multi-tab state
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  // Settings Drawer states (tied to the active tab values)
  const [sshHost, setSshHost] = useState('');
  const [sshPort, setSshPort] = useState('22');
  const [sshUser, setSshUser] = useState('root');
  const [sshPass, setSshPass] = useState('');
  const [showSettings, setShowSettings] = useState(false);

  // Macro panel state
  const [showMacroPanel, setShowMacroPanel] = useState(true);
  const [autoFollow, setAutoFollow] = useState(true);
  const [syncSftpToSsh, setSyncSftpToSsh] = useState(true);

  // Editing tab name state
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editTabValue, setEditTabValue] = useState('');

  const connTriggerRef = useRef<Record<string, number>>({});
  const [connTrigger, setConnTrigger] = useState(0);

  const lastHostRef = useRef<string | null>(null);

  // Auto-provision and connect tab on connection request changes
  useEffect(() => {
    if (lastConnectRequest && lastConnectRequest.protocol.toLowerCase() === 'sftp') {
      const currentReqKey = `${lastConnectRequest.username || 'root'}@${lastConnectRequest.host}:${lastConnectRequest.port || 22}`;
      if (lastHostRef.current === currentReqKey) return;
      lastHostRef.current = currentReqKey;

      setTabs((prev) => {
        const exists = prev.some(
          (t) =>
            t.host === lastConnectRequest.host &&
            t.user === (lastConnectRequest.username || 'root')
        );
        if (exists) {
          const tab = prev.find(
            (t) =>
              t.host === lastConnectRequest.host &&
              t.user === (lastConnectRequest.username || 'root')
          );
          if (tab) {
            setActiveTabId(tab.id);
          }
          return prev;
        }

        const tabId = crypto.randomUUID();
        const newTab: TerminalTab = {
          id: tabId,
          name: `${lastConnectRequest.username || 'root'}@${lastConnectRequest.host}`,
          host: lastConnectRequest.host,
          port: String(lastConnectRequest.port || 22),
          user: lastConnectRequest.username || 'root',
          pass: lastConnectRequest.password || '',
          connectionStatus: 'disconnected',
          currentDir: '~',
        };
        setActiveTabId(tabId);
        setShowSettings(false);
        return [...prev, newTab];
      });
    } else if (tabs.length === 0) {
      // Spawn empty default tab if no active sftp connection is present and tabs are empty
      const tabId = crypto.randomUUID();
      const newTab: TerminalTab = {
        id: tabId,
        name: 'New Session',
        host: '',
        port: '22',
        user: 'root',
        pass: '',
        connectionStatus: 'disconnected',
        currentDir: '~',
      };
      setTabs([newTab]);
      setActiveTabId(tabId);
      setShowSettings(true);
    }
  }, [lastConnectRequest]);

  // Sync state helpers
  const updateTabStatus = (tabId: string, status: 'connected' | 'disconnected' | 'connecting') => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, connectionStatus: status } : t))
    );
  };

  const updateTabDirectory = (tabId: string, dir: string) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, currentDir: dir } : t))
    );
  };

  const handleAddTab = () => {
    const tabId = crypto.randomUUID();
    const newTab: TerminalTab = {
      id: tabId,
      name: 'New Session',
      host: lastConnectRequest?.host || '',
      port: lastConnectRequest?.protocol.toLowerCase() === 'sftp' ? String(lastConnectRequest.port || 22) : '22',
      user: lastConnectRequest?.username || 'root',
      pass: lastConnectRequest?.password || '',
      connectionStatus: 'disconnected',
      currentDir: '~',
    };
    setTabs([...tabs, newTab]);
    setActiveTabId(tabId);
    setShowSettings(true);
  };

  const handleCloseTab = (tabId: string) => {
    // Shutdown PTY on backend
    invoke('close_ssh_pty', { tabId }).catch(() => {});

    // Clean up local listeners and instance
    const session = terminalsRef.current[tabId];
    if (session) {
      if (session.unlisten) session.unlisten();
      session.term.dispose();
      delete terminalsRef.current[tabId];
    }
    if (connTriggerRef.current[tabId]) {
      delete connTriggerRef.current[tabId];
    }

    const tabIndex = tabs.findIndex((t) => t.id === tabId);
    const newTabs = tabs.filter((t) => t.id !== tabId);
    setTabs(newTabs);

    if (activeTabId === tabId) {
      if (newTabs.length > 0) {
        const nextActiveIndex = Math.max(0, tabIndex - 1);
        setActiveTabId(newTabs[nextActiveIndex].id);
      } else {
        setActiveTabId(null);
      }
    }
  };

  const handleApplySettings = () => {
    if (!activeTabId) return;
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? {
              ...t,
              host: sshHost,
              port: sshPort,
              user: sshUser,
              pass: sshPass,
              name: sshHost ? `${sshUser}@${sshHost}` : 'New Session',
              connectionStatus: 'disconnected',
            }
          : t
      )
    );

    // Clean up old session instance
    const oldSession = terminalsRef.current[activeTabId];
    if (oldSession) {
      if (oldSession.unlisten) oldSession.unlisten();
      oldSession.term.dispose();
      delete terminalsRef.current[activeTabId];
    }

    setShowSettings(false);
    // Trigger reconnection
    connTriggerRef.current[activeTabId] = (connTriggerRef.current[activeTabId] || 0) + 1;
    setConnTrigger((t) => t + 1);
  };

  const handleAutoFill = () => {
    if (lastConnectRequest && activeTabId) {
      setSshHost(lastConnectRequest.host);
      setSshPort(
        lastConnectRequest.protocol.toLowerCase() === 'sftp'
          ? String(lastConnectRequest.port || 22)
          : '22'
      );
      setSshUser(lastConnectRequest.username || 'root');
      setSshPass(lastConnectRequest.password || '');
    }
  };

  const handleSyncPath = () => {
    const currentRemotePath = useFileSystemStore.getState().remotePath;
    if (!activeTabId || !currentRemotePath) return;
    const tab = tabs.find(t => t.id === activeTabId);
    if (!tab) return;

    const sshTarget = translateSftpToSsh(currentRemotePath, tab.user, tab.homeDir);
    updateTabDirectory(activeTabId, sshTarget);
    lastSyncPathRef.current = currentRemotePath;

    // Send cd command to terminal to force it to align
    const cdCmd = `cd "${sshTarget}"\n`;
    const bytes = Array.from(new TextEncoder().encode(cdCmd));
    invoke('write_ssh_input', { tabId: activeTabId, data: bytes }).catch(() => {});
    
    // Focus terminal
    const session = terminalsRef.current[activeTabId];
    if (session) {
      session.term.focus();
    }
  };

  const handleClear = () => {
    if (activeTabId) {
      const session = terminalsRef.current[activeTabId];
      if (session) {
        session.term.clear();
        // Request clear history on backend for this session connection
        const tab = tabs.find(t => t.id === activeTabId);
        if (tab && tab.host) {
          invoke('clear_ssh_history', { host: tab.host, username: tab.user }).catch(() => {});
        }
      }
    }
  };

  const handleRenameTabSubmit = (tabId: string) => {
    if (editTabValue.trim()) {
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, name: editTabValue.trim() } : t))
      );
    }
    setEditingTabId(null);
  };

  const runMacro = (command: string) => {
    if (!activeTabId) return;
    const session = terminalsRef.current[activeTabId];
    if (session && session.term) {
      const fullCommand = command.endsWith('\n') ? command : `${command}\n`;
      const bytes = Array.from(new TextEncoder().encode(fullCommand));
      invoke('write_ssh_input', { tabId: activeTabId, data: bytes }).catch(() => {});
      session.term.focus();
    }
  };

  const lastSyncPathRef = useRef<string | null>(null);

  // Estimate remote directory sync using client-side CLI parsing
  const handleCdCommand = (cmd: string) => {
    const trimmed = cmd.trim();
    if (trimmed.startsWith('cd ') || trimmed === 'cd') {
      let target = trimmed.slice(3).trim();
      
      // Clean target by removing wrapping single or double quotes
      if ((target.startsWith('"') && target.endsWith('"')) || (target.startsWith("'") && target.endsWith("'"))) {
        target = target.slice(1, -1);
      }
      target = target.replace(/^["']|["']$/g, '').trim();

      const tab = tabs.find(t => t.id === activeTabId);
      if (!tab) return;
      
      let newDir = tab.currentDir;
      const currentRemotePath = useFileSystemStore.getState().remotePath || '/';
      const homePath = translateSftpToSsh(currentRemotePath, tab.user, tab.homeDir);

      if (!target || target === '~') {
        newDir = homePath;
      } else if (target === '..') {
        if (newDir !== '/' && newDir !== homePath) {
          const parts = newDir.split('/').filter(Boolean);
          parts.pop();
          newDir = '/' + parts.join('/');
        } else {
          newDir = '/';
        }
      } else if (target.startsWith('/')) {
        newDir = target;
      } else {
        const base = newDir === '~' ? homePath : newDir;
        newDir = base.endsWith('/') ? `${base}${target}` : `${base}/${target}`;
      }

      // Cleanup path formatting (remove double slashes and trailing slashes)
      newDir = newDir.replace(/\/+/g, '/').replace(/(?!^\/)\/$/, '');
      updateTabDirectory(activeTabId, newDir);

      if (autoFollow && activeConnection) {
        const sftpTarget = translateSshToSftp(newDir, tab.user, tab.homeDir, currentRemotePath);
        lastSyncPathRef.current = sftpTarget;
        useFileSystemStore.getState().navigateRemote(activeConnection.connection_id, sftpTarget).catch(() => {});
      }
    }
  };

  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  // Sync directory from SFTP panel to active SSH terminal PTY (Bi-directional follow)
  useEffect(() => {
    if (!syncSftpToSsh || !activeTabId || !remotePath) return;

    // Check if the file browser is currently loading
    const remoteLoading = useFileSystemStore.getState().remoteLoading;
    if (remoteLoading) return;

    const tab = tabsRef.current.find((t) => t.id === activeTabId);
    if (!tab || tab.connectionStatus !== 'connected') return;

    const sshTarget = translateSftpToSsh(remotePath, tab.user, tab.homeDir);
    const normalizedRemote = sshTarget.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    const normalizedTabDir = tab.currentDir.replace(/\/+/g, '/').replace(/\/$/, '') || '/';

    if (normalizedRemote !== normalizedTabDir && lastSyncPathRef.current !== remotePath) {
      lastSyncPathRef.current = remotePath;
      updateTabDirectory(activeTabId, sshTarget);

      // Send cd command to the terminal
      const cdCmd = `cd "${sshTarget}"\n`;
      const bytes = Array.from(new TextEncoder().encode(cdCmd));
      invoke('write_ssh_input', { tabId: activeTabId, data: bytes }).catch(() => {});
    }
  }, [remotePath, syncSftpToSsh, activeTabId]);

  // Update tab currentDir when remotePath first becomes available
  useEffect(() => {
    if (activeTabId && remotePath && remotePath !== '/') {
      const tab = tabs.find(t => t.id === activeTabId);
      if (tab) {
        const sshTarget = translateSftpToSsh(remotePath, tab.user, tab.homeDir);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === activeTabId && (t.currentDir === '~' || t.currentDir === '/')
              ? { ...t, currentDir: sshTarget }
              : t
          )
        );
      }
    }
  }, [remotePath, activeTabId, tabs]);

  // Active PTY connection and terminal rehydration effect
  useEffect(() => {
    if (!terminalRef.current || !activeTabId) return;

    // Clear DOM container
    terminalRef.current.innerHTML = '';

    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;

    // Sync configure drawer inputs to currently active tab
    setSshHost(tab.host);
    setSshPort(tab.port);
    setSshUser(tab.user);
    setSshPass(tab.pass);

    let session = terminalsRef.current[activeTabId];

    if (!session) {
      // Create new xterm terminal
      const term = new Terminal({
        cursorBlink: true,
        fontSize: 12,
        fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
        theme: {
          background: '#050b14',
          foreground: '#e2e8f0',
          cursor: '#00ff66',
          black: '#0f172a',
          red: '#f87171',
          green: '#4ade80',
          yellow: '#facc15',
          blue: '#60a5fa',
          magenta: '#c084fc',
          cyan: '#2dd4bf',
          white: '#cbd5e1',
        },
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);

      // Auto-copy on text selection
      term.onSelectionChange(() => {
        if (term.hasSelection()) {
          const selectedText = term.getSelection();
          navigator.clipboard.writeText(selectedText).catch(() => {});
        }
      });

      terminalsRef.current[activeTabId] = { term, fit: fitAddon };
      session = terminalsRef.current[activeTabId];

      term.open(terminalRef.current);
      fitAddon.fit();

      if (!tab.host) {
        term.writeln('\x1b[31mSSH PTY Session Config Missing\x1b[0m');
        term.writeln('\x1b[90mConfigure remote connection details above to start.\x1b[0m');
        updateTabStatus(activeTabId, 'disconnected');
        return;
      }

      updateTabStatus(activeTabId, 'connecting');
      term.writeln('\x1b[90mConnecting to host and initiating PTY shell stream...\x1b[0m');

      const credentials = {
        host: tab.host,
        port: parseInt(tab.port) || 22,
        username: tab.user,
        password: tab.pass || undefined,
        options: lastConnectRequest?.options || undefined,
      };

      invoke('start_ssh_pty_session', {
        tabId: activeTabId,
        credentials,
        cols: term.cols,
        rows: term.rows,
      })
        .then(() => {
          updateTabStatus(activeTabId, 'connected');
          term.writeln('\r\n\x1b[1;36mFilePilot Stateful PTY Console Established\x1b[0m');
          term.writeln('\x1b[90mConnected. Double-click tab header to rename. Type "exit" to close.\x1b[0m\r\n');

          // Auto-align directory on connection and force shell profile and color aliases (delayed to let shell initialize)
          setTimeout(() => {
            const currentRemotePath = useFileSystemStore.getState().remotePath;
            if (currentRemotePath) {
              const sshTarget = translateSftpToSsh(currentRemotePath, tab.user, tab.homeDir);
              updateTabDirectory(activeTabId, sshTarget);
              lastSyncPathRef.current = currentRemotePath;
              const initCmd = `export TERM=xterm-256color; [ -f /etc/profile ] && . /etc/profile; [ -f ~/.bashrc ] && . ~/.bashrc; alias ls='ls --color=auto' 2>/dev/null; alias grep='grep --color=auto' 2>/dev/null; echo "===FP_HOME:\$HOME==="; cd "${sshTarget}"; clear\n`;
              const initBytes = Array.from(new TextEncoder().encode(initCmd));
              invoke('write_ssh_input', { tabId: activeTabId, data: initBytes }).catch(() => {});
            } else {
              const initCmd = `export TERM=xterm-256color; [ -f /etc/profile ] && . /etc/profile; [ -f ~/.bashrc ] && . ~/.bashrc; alias ls='ls --color=auto' 2>/dev/null; alias grep='grep --color=auto' 2>/dev/null; echo "===FP_HOME:\$HOME==="; clear\n`;
              const initBytes = Array.from(new TextEncoder().encode(initCmd));
              invoke('write_ssh_input', { tabId: activeTabId, data: initBytes }).catch(() => {});
            }
          }, 800);

          // Hook PTY event listeners
          import('@tauri-apps/api/event').then(async ({ listen }) => {
            let stdoutAccumulator = '';
            const unlistenStdout = await listen<number[]>(`ssh-stdout:${activeTabId}`, (event) => {
              const bytes = event.payload;
              term.write(new Uint8Array(bytes));

              // Accumulate to parse home directory silently
              const text = new TextDecoder().decode(new Uint8Array(bytes));
              stdoutAccumulator += text;
              if (stdoutAccumulator.includes('===FP_HOME:')) {
                const match = stdoutAccumulator.match(/===FP_HOME:([^\s=]+)===/);
                if (match && match[1]) {
                  const homeDir = match[1].trim();
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === activeTabId
                        ? { ...t, homeDir, currentDir: t.currentDir === '~' || t.currentDir === '/' || t.currentDir === getHomePrefix(t.user) ? homeDir : t.currentDir }
                        : t
                    )
                  );
                  stdoutAccumulator = ''; // Stop accumulating once found
                }
              }
            });

            const unlistenClosed = await listen<void>(`ssh-closed:${activeTabId}`, () => {
              updateTabStatus(activeTabId, 'disconnected');
              term.writeln('\r\n\x1b[31mSSH Connection closed.\x1b[0m');
            });

            if (terminalsRef.current[activeTabId]) {
              terminalsRef.current[activeTabId].unlisten = () => {
                unlistenStdout();
                unlistenClosed();
              };
            }
          });

          // Listen to OSC 7 directory changes (for servers that support it)
          try {
            term.parser.registerOscHandler(7, (data) => {
              try {
                if (data.startsWith('file://')) {
                  const url = new URL(data);
                  const path = url.pathname;
                  if (path) {
                    updateTabDirectory(activeTabId, path);
                    if (autoFollow && activeConnection) {
                      useFileSystemStore.getState().navigateRemote(activeConnection.connection_id, path).catch(() => {});
                    }
                  }
                }
              } catch {}
              return true;
            });
          } catch {}

          // Redirect keyboard inputs to PTY
          term.onData((data) => {
            // Read command from screen buffer on Enter keypress (immediate read before cursor moves)
            if (data === '\r' || data === '\n') {
              const buffer = term.buffer.active;
              const cmdLineIndex = buffer.cursorY + buffer.baseY;
              const line = buffer.getLine(cmdLineIndex);
              if (line) {
                const lineText = line.translateToString(true);
                const parts = lineText.split(/[\$#]\s*/);
                if (parts.length > 1) {
                  const cmd = parts[parts.length - 1].trim();
                  handleCdCommand(cmd);
                }
              }
            }

            // Write keyboard input to PTY
            const bytes = Array.from(new TextEncoder().encode(data));
            invoke('write_ssh_input', { tabId: activeTabId, data: bytes }).catch(() => {});
          });

          // Resize PTY on window/panel layout changes
          term.onResize(({ cols, rows }) => {
            invoke('resize_ssh_pty', { tabId: activeTabId, cols, rows }).catch(() => {});
          });
        })
        .catch((err: any) => {
          updateTabStatus(activeTabId, 'disconnected');
          term.writeln(`\r\n\x1b[31mSSH PTY Connection failed: ${err.toString()}\x1b[0m`);
        });
    } else {
      // Re-attach existing active terminal to current container
      session.term.open(terminalRef.current);
      session.fit.fit();
      session.term.focus();
    }

    const resizeObserver = new ResizeObserver(() => {
      try {
        const fit = terminalsRef.current[activeTabId]?.fit;
        fit?.fit();
      } catch {}
    });
    resizeObserver.observe(terminalRef.current);

    const handleContextMenu = async (e: MouseEvent) => {
      e.preventDefault();
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          const bytes = Array.from(new TextEncoder().encode(text));
          invoke('write_ssh_input', { tabId: activeTabId, data: bytes }).catch(() => {});
        }
      } catch (err) {
        console.error('Failed to read clipboard:', err);
      }
    };

    const container = terminalRef.current;
    container?.addEventListener('contextmenu', handleContextMenu);

    return () => {
      resizeObserver.disconnect();
      container?.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [activeTabId, connTrigger]);

  // Clean up all active sessions on component unmount
  useEffect(() => {
    return () => {
      Object.keys(terminalsRef.current).forEach((tabId) => {
        invoke('close_ssh_pty', { tabId }).catch(() => {});
        const session = terminalsRef.current[tabId];
        if (session) {
          if (session.unlisten) session.unlisten();
          session.term.dispose();
        }
      });
      terminalsRef.current = {};
    };
  }, []);

  const activeTab = tabs.find((t) => t.id === activeTabId);

  return (
    <div className="w-full h-full bg-[#050b14] overflow-hidden flex flex-col relative text-[11px] text-text-primary select-none">
      
      {/* Tabs Header bar */}
      <div className="flex items-center justify-between px-3 bg-[#001721] border-b border-slate-800/80 shrink-0 select-none">
        
        {/* Tab row */}
        <div className="flex items-center gap-1.5 overflow-x-auto py-1.5 scrollbar-thin">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingTabId === tab.id;
            
            return (
              <div
                key={tab.id}
                onClick={() => setActiveTabId(tab.id)}
                onDoubleClick={() => {
                  setEditingTabId(tab.id);
                  setEditTabValue(tab.name);
                }}
                className={`group relative flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all duration-150 cursor-pointer ${
                  isActive
                    ? 'bg-[#001e2b] border-[#00b857]/45 text-[#00b857]'
                    : 'bg-[#00121a]/60 border-slate-900 text-slate-400 hover:text-slate-200 hover:bg-[#001721]'
                }`}
              >
                {/* Status dot */}
                <span className={`h-1.5 w-1.5 rounded-full ${
                  tab.connectionStatus === 'connected'
                    ? 'bg-emerald-400 animate-pulse'
                    : tab.connectionStatus === 'connecting'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-red-400'
                }`} />

                {isEditing ? (
                  <input
                    type="text"
                    value={editTabValue}
                    onChange={(e) => setEditTabValue(e.target.value)}
                    onBlur={() => handleRenameTabSubmit(tab.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRenameTabSubmit(tab.id);
                      if (e.key === 'Escape') setEditingTabId(null);
                    }}
                    autoFocus
                    className="bg-[#001721] border border-[#00b857] text-slate-200 px-1 py-0.5 rounded text-[10px] w-20 focus:outline-none"
                  />
                ) : (
                  <span className="font-semibold max-w-[110px] truncate text-[10px]">{tab.name}</span>
                )}

                {/* Close tab */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseTab(tab.id);
                  }}
                  className="p-0.5 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer ml-1 opacity-60 group-hover:opacity-100 transition-opacity"
                >
                  <X size={10} />
                </button>
              </div>
            );
          })}

          <button
            onClick={handleAddTab}
            className="p-1.5 rounded-lg border border-dashed border-slate-700 hover:border-slate-500 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center justify-center"
            title="Open new SSH session tab"
          >
            <Plus size={12} />
          </button>
        </div>

        {/* Console Controls */}
        <div className="flex items-center gap-2.5">
          {/* Sync Terminal -> Panel (Auto-Follow) */}
          <label className="flex items-center gap-1.5 cursor-pointer select-none" title="Sync directory from SSH terminal to SFTP browser">
            <input
              type="checkbox"
              checked={autoFollow}
              onChange={(e) => setAutoFollow(e.target.checked)}
              className="rounded border-slate-800 text-[#00b857] focus:ring-[#00b857]/30 bg-[#00121a] h-3.5 w-3.5 cursor-pointer"
            />
            <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wide">Sync to Panel</span>
          </label>

          {/* Sync SFTP -> Terminal */}
          <label className="flex items-center gap-1.5 mr-2 cursor-pointer select-none" title="Sync directory from SFTP browser to SSH terminal">
            <input
              type="checkbox"
              checked={syncSftpToSsh}
              onChange={(e) => setSyncSftpToSsh(e.target.checked)}
              className="rounded border-slate-800 text-[#00b857] focus:ring-[#00b857]/30 bg-[#00121a] h-3.5 w-3.5 cursor-pointer"
            />
            <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wide">Sync to SSH</span>
          </label>

          {activeTab && activeTab.connectionStatus === 'connected' && remotePath && (
            <button
              onClick={handleSyncPath}
              className="px-2 py-1 bg-[#00b857]/15 hover:bg-[#00b857]/25 text-[#00b857] hover:text-white border border-[#00b857]/30 transition-all font-bold text-[9px] uppercase rounded-lg cursor-pointer flex items-center gap-1"
              title="Force sync terminal directory to match the active SFTP browser directory"
            >
              <RefreshCw size={9} />
              <span>Sync Path</span>
            </button>
          )}

          {lastConnectRequest && lastConnectRequest.protocol.toLowerCase() === 'sftp' && (
            <button
              onClick={handleAutoFill}
              className="px-2 py-1 bg-[#00b857]/15 hover:bg-[#00b857]/25 text-[#00b857] hover:text-white border border-[#00b857]/30 transition-all font-bold text-[9px] uppercase rounded-lg cursor-pointer flex items-center gap-1"
              title="Sync connection settings from active SFTP session"
            >
              <Plug size={9} />
              <span>Sync SFTP</span>
            </button>
          )}

          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent ${
              showSettings 
                ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10' 
                : 'border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white'
            }`}
            title="Configure connection"
          >
            <Sliders size={11} />
          </button>

          <button
            onClick={() => setShowMacroPanel(!showMacroPanel)}
            className={`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent ${
              showMacroPanel 
                ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10' 
                : 'border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white'
            }`}
            title="Toggle Quick commands bar"
          >
            <Monitor size={11} />
          </button>

          <div className="h-3 w-px bg-slate-800" />

          <button
            onClick={handleClear}
            className="p-1.5 rounded-lg border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center"
            title="Clear console log buffer"
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>

      {/* Settings Drawer */}
      {showSettings && activeTab && (
        <div className="bg-[#001721] border-b border-slate-800 px-4 py-3 shrink-0 flex items-center gap-4 flex-wrap animate-scale-in shadow-inner select-none">
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Globe size={10} className="text-slate-500" /> Host:
            </span>
            <input
              type="text"
              value={sshHost}
              onChange={(e) => setSshHost(e.target.value)}
              className="w-40 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
              placeholder="e.g. 192.168.1.1"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Port:</span>
            <input
              type="text"
              value={sshPort}
              onChange={(e) => setSshPort(e.target.value)}
              className="w-12 px-2 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono text-center transition-all"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">User:</span>
            <input
              type="text"
              value={sshUser}
              onChange={(e) => setSshUser(e.target.value)}
              className="w-24 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Key size={10} className="text-slate-500" /> Password:
            </span>
            <input
              type="password"
              value={sshPass}
              onChange={(e) => setSshPass(e.target.value)}
              placeholder="••••••••"
              className="w-32 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
            />
          </div>

          <button
            onClick={handleApplySettings}
            className="px-3.5 py-1.5 bg-[#00b857] hover:bg-[#009b46] text-white text-[9px] font-bold rounded-lg cursor-pointer border-none shadow-sm transition-all flex items-center gap-1 ml-auto uppercase"
          >
            <RefreshCw size={10} />
            <span>Apply & Connect</span>
          </button>
        </div>
      )}

      {/* Terminal Workspace + Macros panel layout */}
      <div className="flex-1 flex w-full h-full min-h-0 relative">
        {/* Terminal screen */}
        <div className="flex-1 h-full p-3 bg-[#050b14] relative">
          <div ref={terminalRef} className="w-full h-full" />
        </div>

        {/* Side Macro Commands panel */}
        {showMacroPanel && (
          <div className="w-56 border-l border-slate-800/80 bg-[#00121a] flex flex-col h-full shrink-0 select-none animate-slide-in">
            <div className="px-3.5 py-2.5 border-b border-slate-800/80 text-[10px] font-extrabold uppercase text-slate-400 tracking-wider flex items-center justify-between">
              <span>Quick Macros</span>
              <Settings size={12} className="text-slate-500 hover:text-white cursor-pointer" />
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-3.5 scrollbar-thin">
              {/* Categorize macros */}
              {['Monitor', 'Network', 'Admin'].map((cat) => {
                const list = DEFAULT_MACROS.filter((m) => m.category === cat);
                return (
                  <div key={cat} className="space-y-1.5">
                    <span className="text-[8.5px] font-extrabold text-slate-500 uppercase tracking-widest pl-1">{cat}</span>
                    <div className="flex flex-col gap-1">
                      {list.map((m, idx) => (
                        <button
                          key={idx}
                          onClick={() => runMacro(m.command)}
                          className="w-full text-left px-2 py-1.5 bg-[#001e2b] hover:bg-[#00b857]/10 border border-slate-800 hover:border-[#00b857]/30 rounded-lg text-slate-300 hover:text-[#00b857] transition-all font-semibold text-[9.5px] truncate cursor-pointer flex items-center gap-1 group"
                          title={`Click to execute: ${m.command}`}
                        >
                          <Play size={8} className="text-slate-500 group-hover:text-[#00b857] transition-colors" />
                          <span className="truncate flex-1">{m.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
