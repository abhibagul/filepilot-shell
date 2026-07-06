import { useEffect, useRef, useState } from 'react';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { useConnectionStore } from '../../stores/connectionStore';
import { invoke } from '@tauri-apps/api/core';
import { 
  Globe, 
  Key, 
  RefreshCw, 
  Terminal as TermIcon, 
  Sliders, 
  Trash2, 
  Plug, 
  AlertCircle 
} from 'lucide-react';

// Require xterm CSS
import 'xterm/css/xterm.css';

type ConnectionStatus = 'connected' | 'disconnected' | 'connecting';

export function SshTerminalPanel() {
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const activeConnection = useConnectionStore((s) => s.activeConnection);
  const lastConnectRequest = useConnectionStore((s) => s.lastConnectRequest);

  // Connection configurations
  const [sshHost, setSshHost] = useState(lastConnectRequest?.host || '');
  const [sshPort, setSshPort] = useState(
    lastConnectRequest
      ? (lastConnectRequest.protocol.toLowerCase() === 'sftp'
          ? String(lastConnectRequest.port || 22)
          : '22')
      : '22'
  );
  const [sshUser, setSshUser] = useState(lastConnectRequest?.username || 'root');
  const [sshPass, setSshPass] = useState(lastConnectRequest?.password || '');
  const [connTrigger, setConnTrigger] = useState(0);

  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [showSettings, setShowSettings] = useState(!lastConnectRequest);

  // Shell persistence & command history states
  const [currentDir, setCurrentDir] = useState('~');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const currentDirRef = useRef('~');
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(0);
  const sshHostRef = useRef(lastConnectRequest?.host || '');
  const sshPortRef = useRef(
    lastConnectRequest
      ? (lastConnectRequest.protocol.toLowerCase() === 'sftp'
          ? String(lastConnectRequest.port || 22)
          : '22')
      : '22'
  );
  const sshUserRef = useRef(lastConnectRequest?.username || 'root');
  const sshPassRef = useRef(lastConnectRequest?.password || '');

  useEffect(() => {
    currentDirRef.current = currentDir;
  }, [currentDir]);

  useEffect(() => {
    historyRef.current = history;
    historyIndexRef.current = historyIndex;
  }, [history, historyIndex]);

  useEffect(() => {
    sshHostRef.current = sshHost;
    sshPortRef.current = sshPort;
    sshUserRef.current = sshUser;
    sshPassRef.current = sshPass;
  }, [sshHost, sshPort, sshUser, sshPass]);

  // Load history on mount or reconnect
  useEffect(() => {
    if (sshHost && sshUser) {
      invoke<string[]>('get_ssh_history', { host: sshHost, username: sshUser })
        .then((backendHistory) => {
          const commands = backendHistory
            .filter(line => line.startsWith('ssh:') && line.includes('$ '))
            .map(line => line.split('$ ').slice(1).join('$ '));
          setHistory(commands);
          setHistoryIndex(commands.length);
        })
        .catch(() => {});
    }
  }, [sshHost, sshUser, connTrigger]);

  // Sync inputs on remote connection change
  useEffect(() => {
    if (lastConnectRequest) {
      setSshHost(lastConnectRequest.host);
      setSshPort(
        lastConnectRequest.protocol.toLowerCase() === 'sftp'
          ? String(lastConnectRequest.port || 22)
          : '22'
      );
      setSshUser(lastConnectRequest.username || 'root');
      setSshPass(lastConnectRequest.password || '');
      // Auto-collapse settings if we successfully auto-sync an active connection
      setShowSettings(false);
    } else {
      setShowSettings(true);
    }
  }, [lastConnectRequest]);

  // Handle auto-fill from active connection
  const handleAutoFill = () => {
    if (lastConnectRequest) {
      setSshHost(lastConnectRequest.host);
      setSshPort(
        lastConnectRequest.protocol.toLowerCase() === 'sftp'
          ? String(lastConnectRequest.port || 22)
          : '22'
      );
      setSshUser(lastConnectRequest.username || 'root');
      setSshPass(lastConnectRequest.password || '');
      setConnTrigger((t) => t + 1);
      setShowSettings(false);
    }
  };

  const handleClear = () => {
    if (xtermRef.current) {
      xtermRef.current.clear();
      if (connectionStatus === 'connected') {
        const promptStr = `\x1b[1;32mssh:${sshUser}@${sshHost}\x1b[0m:\x1b[1;34m${currentDir}\x1b[0m$ `;
        xtermRef.current.write(promptStr);
      }
    }
  };

  const handleReconnect = () => {
    setConnTrigger((t) => t + 1);
  };

  const inputBufferRef = useRef('');

  useEffect(() => {
    if (!terminalRef.current) return;

    // Clear old DOM elements to prevent duplicate render nodes on re-renders
    terminalRef.current.innerHTML = '';

    // Create Xterm instance
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      theme: {
        background: '#050b14', // Cyberpunk / Dracula dark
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
    term.open(terminalRef.current);
    fitAddon.fit();

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    setConnectionStatus('connecting');

    if (!sshHost) {
      term.writeln('\x1b[31mSSH Error: No remote connection configured.\x1b[0m');
      term.writeln('\x1b[90mPlease enter credentials in the configuration panel above, or connect to an SFTP server first.\x1b[0m');
      setConnectionStatus('disconnected');
      return;
    }

    if (activeConnection && activeConnection.protocol.toLowerCase() !== 'sftp') {
      term.writeln('\x1b[31mSSH Error: SSH Console is only supported on SFTP connections.\x1b[0m');
      term.writeln('\x1b[90mFTP/FTPS and Cloud S3 storage do not support executing commands.\x1b[0m');
      setConnectionStatus('disconnected');
      return;
    }

    const credentials = {
      host: sshHost,
      port: parseInt(sshPort) || 22,
      username: sshUser,
      password: sshPass || undefined,
      options: lastConnectRequest?.options || undefined,
    };

    term.writeln('\x1b[90mConnecting to remote host and verifying credentials...\x1b[0m');

    invoke<{ output: string; new_dir: string }>('execute_ssh_terminal_command', {
      credentials,
      command: 'pwd',
      currentDir: currentDirRef.current,
    })
      .then((res) => {
        setConnectionStatus('connected');
        if (res.new_dir) {
          currentDirRef.current = res.new_dir;
          setCurrentDir(res.new_dir);
        }
        
        const freshPromptStr = `\x1b[1;32mssh:${sshUser}@${sshHost}\x1b[0m:\x1b[1;34m${currentDirRef.current}\x1b[0m$ `;

        // Rehydrate history or print welcome screen
        invoke<string[]>('get_ssh_history', { host: sshHost, username: sshUser })
          .then((history) => {
            if (history && history.length > 0) {
              term.writeln('\x1b[90mRestored terminal session history:\x1b[0m');
              for (const line of history) {
                term.write(line.replace(/\r?\n/g, '\r\n'));
                if (!line.endsWith('\r\n') && !line.endsWith('\n')) {
                  term.write('\r\n');
                }
              }
            } else {
              term.writeln('\x1b[1;36mFilePilot Remote SSH Console Shell v0.2.0\x1b[0m');
              term.writeln('\x1b[90mRunning interactive remote command bridge...\x1b[0m\r\n');
            }
            term.write(freshPromptStr);
          })
          .catch(() => {
            term.writeln('\x1b[1;36mFilePilot Remote SSH Console Shell v0.2.0\x1b[0m');
            term.writeln('\x1b[90mRunning interactive remote command bridge...\x1b[0m\r\n');
            term.write(freshPromptStr);
          });
      })
      .catch((err: any) => {
        setConnectionStatus('disconnected');
        term.writeln(`\x1b[31mSSH Connection failed: ${err.toString()}\x1b[0m`);
        term.writeln('\x1b[90mPlease check your host IP, port, user, and password settings.\x1b[0m');
      });

    // History and Autocomplete helper functions
    const handleHistoryUp = () => {
      const historyList = historyRef.current;
      if (historyList.length === 0) return;
      
      const len = inputBufferRef.current.length;
      for (let i = 0; i < len; i++) {
        xtermRef.current?.write('\b \b');
      }
      
      let newIndex = historyIndexRef.current - 1;
      if (newIndex < 0) newIndex = 0;
      
      setHistoryIndex(newIndex);
      historyIndexRef.current = newIndex;
      
      const cmd = historyList[newIndex] || '';
      inputBufferRef.current = cmd;
      xtermRef.current?.write(cmd);
    };

    const handleHistoryDown = () => {
      const historyList = historyRef.current;
      
      const len = inputBufferRef.current.length;
      for (let i = 0; i < len; i++) {
        xtermRef.current?.write('\b \b');
      }
      
      let newIndex = historyIndexRef.current + 1;
      if (newIndex >= historyList.length) {
        newIndex = historyList.length;
        setHistoryIndex(newIndex);
        historyIndexRef.current = newIndex;
        inputBufferRef.current = '';
      } else {
        setHistoryIndex(newIndex);
        historyIndexRef.current = newIndex;
        const cmd = historyList[newIndex] || '';
        inputBufferRef.current = cmd;
        xtermRef.current?.write(cmd);
      }
    };

    const handleAutocomplete = async () => {
      const buffer = inputBufferRef.current;
      const words = buffer.split(' ');
      const lastWord = words.pop() || '';
      
      try {
        const credentials = {
          host: sshHostRef.current,
          port: parseInt(sshPortRef.current) || 22,
          username: sshUserRef.current,
          password: sshPassRef.current || undefined,
        };
        const lsCmd = currentDirRef.current === '~'
          ? `ls -a1`
          : `cd "${currentDirRef.current}" && ls -a1`;
          
        const output = await invoke<string>('execute_ssh_command', { credentials, command: lsCmd });
        const files = output.split('\n').map(f => f.trim()).filter(f => f && f !== '.' && f !== '..');
        
        const matches = files.filter(f => f.toLowerCase().startsWith(lastWord.toLowerCase()));
        
        if (matches.length === 1) {
          const completion = matches[0].slice(lastWord.length);
          inputBufferRef.current += completion;
          xtermRef.current?.write(completion);
        } else if (matches.length > 1) {
          xtermRef.current?.write('\r\n' + matches.join('   ') + '\r\n');
          const promptStr = `\x1b[1;32mssh:${sshUserRef.current}@${sshHostRef.current}\x1b[0m:\x1b[1;34m${currentDirRef.current}\x1b[0m$ `;
          xtermRef.current?.write(promptStr + inputBufferRef.current);
        }
      } catch {
        // Ignore autocomplete failures
      }
    };

    // Keystroke hook
    term.onData(async (data) => {
      if (!xtermRef.current) return;

      const code = data.charCodeAt(0);
      const promptStr = `\x1b[1;32mssh:${sshUserRef.current}@${sshHostRef.current}\x1b[0m:\x1b[1;34m${currentDirRef.current}\x1b[0m$ `;

      // Enter key
      if (data === '\r' || data === '\n') {
        const cmd = inputBufferRef.current.trim();
        xtermRef.current.write('\r\n');
        inputBufferRef.current = '';

        if (!cmd) {
          xtermRef.current.write(promptStr);
          return;
        }

        if (cmd === 'clear' || cmd === 'cls') {
          xtermRef.current.clear();
          xtermRef.current.write(promptStr);
          return;
        }

        try {
          xtermRef.current.write('\x1b[90mExecuting...\x1b[0m\r\n');
          
          const credentials = {
            host: sshHostRef.current,
            port: parseInt(sshPortRef.current) || 22,
            username: sshUserRef.current,
            password: sshPassRef.current || undefined,
            options: lastConnectRequest?.options || undefined,
          };

          const result = await invoke<{ output: string; new_dir: string }>('execute_ssh_terminal_command', {
            credentials,
            command: cmd,
            currentDir: currentDirRef.current,
          });
          
          if (result.new_dir) {
            currentDirRef.current = result.new_dir;
            setCurrentDir(result.new_dir);
          }

          const formatted = result.output.replace(/\r?\n/g, '\r\n');
          xtermRef.current.write(formatted);
          if (!formatted.endsWith('\r\n') && formatted.length > 0) {
            xtermRef.current.write('\r\n');
          }

          // Add to local history list
          setHistory(prev => {
            const next = [...prev, cmd];
            setHistoryIndex(next.length);
            return next;
          });
        } catch (err: any) {
          xtermRef.current.write(`\x1b[31mError: ${err.toString()}\x1b[0m\r\n`);
          if (err.toString().toLowerCase().includes('connect') || err.toString().toLowerCase().includes('auth')) {
            setConnectionStatus('disconnected');
          }
        }

        const freshPromptStr = `\x1b[1;32mssh:${sshUserRef.current}@${sshHostRef.current}\x1b[0m:\x1b[1;34m${currentDirRef.current}\x1b[0m$ `;
        xtermRef.current.write(freshPromptStr);
      }
      // Backspace
      else if (code === 127 || data === '\b') {
        if (inputBufferRef.current.length > 0) {
          inputBufferRef.current = inputBufferRef.current.slice(0, -1);
          xtermRef.current.write('\b \b');
        }
      }
      // Ctrl+C
      else if (code === 3) {
        xtermRef.current.write('^C\r\n');
        inputBufferRef.current = '';
        xtermRef.current.write(promptStr);
      }
      // Tab key for autocompletion
      else if (code === 9) {
        handleAutocomplete();
      }
      // Escape / Arrow keys
      else if (code === 27) {
        if (data === '\u001b[A') {
          handleHistoryUp();
        } else if (data === '\u001b[B') {
          handleHistoryDown();
        }
      }
      // Printable characters
      else if (code >= 32 && code < 127) {
        inputBufferRef.current += data;
        xtermRef.current.write(data);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {}
    });
    resizeObserver.observe(terminalRef.current);

    return () => {
      term.dispose();
      resizeObserver.disconnect();
    };
  }, [activeConnection, connTrigger]);

  const hasActiveSftp = lastConnectRequest && lastConnectRequest.protocol.toLowerCase() === 'sftp';

  return (
    <div className="w-full h-full bg-[#050b14] overflow-hidden flex flex-col relative text-[11px] text-text-primary">
      
      {/* Top Credentials configuration bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 bg-[#001e2b] border-b border-slate-800 text-slate-300 select-none flex-wrap shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-white font-bold uppercase tracking-wider text-[10px]">
            <TermIcon size={14} className="text-[#00b857]" />
            <span>SSH Remote Console</span>
          </div>

          {/* Connection Status Badge */}
          {connectionStatus === 'connected' ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-bold uppercase tracking-wider">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" /> Connected
            </span>
          ) : connectionStatus === 'connecting' ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[8px] font-bold uppercase tracking-wider">
              <RefreshCw size={8} className="animate-spin text-amber-400" /> Connecting...
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 text-[8px] font-bold uppercase tracking-wider">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400" /> Disconnected
            </span>
          )}
        </div>

        {/* Right toolbar controls */}
        <div className="flex items-center gap-2">
          {hasActiveSftp && (
            <button
              onClick={handleAutoFill}
              className="px-2.5 py-1 bg-[#00b857]/15 hover:bg-[#00b857]/25 text-[#00b857] hover:text-white border border-[#00b857]/30 transition-all font-bold text-[9px] uppercase rounded-lg cursor-pointer flex items-center gap-1.5"
              title="Sync credentials from active SFTP file browser connection"
            >
              <Plug size={10} />
              <span>Sync SFTP Session</span>
            </button>
          )}

          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`px-2.5 py-1 rounded-lg border transition-all font-bold text-[9px] uppercase cursor-pointer flex items-center gap-1.5 bg-transparent ${
              showSettings 
                ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10' 
                : 'border-slate-700 hover:border-slate-600 text-slate-400 hover:text-white'
            }`}
          >
            <Sliders size={10} />
            <span>Configure</span>
          </button>

          <div className="h-3 w-px bg-slate-800" />

          <button
            onClick={handleClear}
            className="p-1.5 rounded-lg border border-slate-700 hover:border-slate-600 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center"
            title="Clear console output buffer"
          >
            <Trash2 size={12} />
          </button>

          <button
            onClick={handleReconnect}
            className="p-1.5 rounded-lg border border-slate-700 hover:border-slate-600 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center"
            title="Restart SSH Handshake"
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {/* Collapsible Settings Drawer */}
      {showSettings && (
        <div className="bg-[#001721] border-b border-slate-800 px-4 py-3 shrink-0 flex items-center gap-4 flex-wrap animate-scale-in shadow-inner select-none">
          {/* Host */}
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Globe size={11} className="text-slate-500" /> Host:
            </span>
            <input
              type="text"
              value={sshHost}
              onChange={(e) => setSshHost(e.target.value)}
              className="w-40 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
              placeholder="e.g. 192.168.1.1"
            />
          </div>

          {/* Port */}
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Port:</span>
            <input
              type="text"
              value={sshPort}
              onChange={(e) => setSshPort(e.target.value)}
              className="w-12 px-2 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono text-center transition-all"
            />
          </div>

          {/* User */}
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">
              User:
            </span>
            <input
              type="text"
              value={sshUser}
              onChange={(e) => setSshUser(e.target.value)}
              className="w-28 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
            />
          </div>

          {/* Password */}
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Key size={11} className="text-slate-500" /> Password:
            </span>
            <input
              type="password"
              value={sshPass}
              onChange={(e) => setSshPass(e.target.value)}
              placeholder="••••••••"
              className="w-32 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
            />
          </div>

          {/* Connect Button inside panel */}
          <button
            onClick={handleReconnect}
            className="px-3.5 py-1.5 bg-[#00b857] hover:bg-[#009b46] text-white text-[10px] font-bold rounded-lg cursor-pointer border-none shadow-sm transition-all flex items-center gap-1.5 ml-auto"
          >
            <RefreshCw size={11} />
            <span>Apply Details</span>
          </button>
        </div>
      )}

      {/* Terminal Container */}
      <div className="flex-1 w-full h-full p-3 bg-[#050b14] relative">
        {connectionStatus === 'disconnected' && !sshHost && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#050b14]/90 p-6 text-center select-none">
            <AlertCircle size={28} className="text-red-500 animate-bounce" />
            <h3 className="text-xs font-bold text-white uppercase tracking-wider">No Active SSH Session</h3>
            <p className="text-[10px] text-slate-400 max-w-xs leading-normal">
              Please enter credentials in the configuration panel above, or click <strong>Sync SFTP Session</strong> to match the active file browser.
            </p>
          </div>
        )}
        <div ref={terminalRef} className="w-full h-full" />
      </div>
    </div>
  );
}
