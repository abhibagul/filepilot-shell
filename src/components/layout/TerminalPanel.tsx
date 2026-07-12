import { useState, useEffect, useRef } from 'react';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { useConnectionStore } from '../../stores/connectionStore';
import * as api from '../../lib/tauri-api';
import { CornerDownLeft, Terminal, Trash2, HelpCircle } from 'lucide-react';
import { formatBytes } from '../../lib/formatters';

interface TerminalLine {
  text: string;
  type: 'input' | 'output' | 'error' | 'success' | 'system';
  prompt?: string;
}

const joinPath = (dir: string, name: string, isLocal: boolean) => {
  const isWindows = isLocal && (dir.includes('\\') || (typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')));
  if (isWindows) {
    return dir.endsWith('\\') ? dir + name : dir + '\\' + name;
  }
  return dir.endsWith('/') ? dir + name : dir + '/' + name;
};

type ThemeType = 'matrix' | 'cyber' | 'dracula' | 'classic';

export function TerminalPanel() {
  const {
    activePane,
    localPath,
    remotePath,
    localEntries,
    remoteEntries,
    navigateLocal,
    navigateRemote,
    refreshLocal,
    refreshRemote,
  } = useFileSystemStore();

  const activeConnection = useConnectionStore((s) => s.activeConnection);

  const [history, setHistory] = useState<TerminalLine[]>([
    { text: 'FilePilot Shell Direct Access CLI v0.1.0', type: 'system' },
    { text: 'Type "help" for a list of available file operations and transfer commands.', type: 'system' },
  ]);

  const [inputVal, setInputVal] = useState('');
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [terminalTheme, setTerminalTheme] = useState<ThemeType>(() => {
    const saved = localStorage.getItem('filepilot_terminal_theme');
    if (saved && ['matrix', 'cyber', 'dracula', 'classic'].includes(saved)) {
      return saved as ThemeType;
    }
    return 'classic';
  });

  useEffect(() => {
    localStorage.setItem('filepilot_terminal_theme', terminalTheme);
  }, [terminalTheme]);

  // Tab completion state
  const [tabMatches, setTabMatches] = useState<string[]>([]);
  const [tabMatchIdx, setTabMatchIdx] = useState(-1);
  const [lastTabPrefix, setLastTabPrefix] = useState('');

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll terminal on output
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [history]);

  // Click container to focus terminal input
  const handleContainerClick = () => {
    inputRef.current?.focus();
  };

  // Construct dynamic prompt based on active pane and directories
  const getPromptString = () => {
    if (activePane === 'local') {
      return `local:${localPath}`;
    } else {
      const host = activeConnection?.host || 'remote';
      return `${host}:${remotePath}`;
    }
  };

  // Custom quotes-aware argument parser
  const parseArgs = (input: string): string[] => {
    const args: string[] = [];
    let current = '';
    let inQuotes = false;
    let quoteChar = '';

    for (let i = 0; i < input.length; i++) {
      const char = input[i];
      if ((char === '"' || char === "'") && (i === 0 || input[i - 1] !== '\\')) {
        if (inQuotes && char === quoteChar) {
          inQuotes = false;
        } else if (!inQuotes) {
          inQuotes = true;
          quoteChar = char;
        }
      } else if (char === ' ' && !inQuotes) {
        if (current) {
          args.push(current);
          current = '';
        }
      } else {
        current += char;
      }
    }
    if (current) {
      args.push(current);
    }
    return args;
  };

  const handleCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = inputVal.trim();
    if (!cmd) return;

    // Reset tab completion state
    setTabMatches([]);
    setTabMatchIdx(-1);
    setLastTabPrefix('');

    // Record history
    const promptStr = getPromptString();
    setHistory((prev) => [...prev, { text: cmd, type: 'input', prompt: promptStr }]);
    setCommandHistory((prev) => [...prev, cmd]);
    setHistoryIdx(-1);
    setInputVal('');

    const tokens = parseArgs(cmd);
    const commandName = tokens[0].toLowerCase();
    const args = tokens.slice(1);

    try {
      switch (commandName) {
        case 'clear':
        case 'cls':
          setHistory([]);
          break;

        case 'help':
          setHistory((prev) => [
            ...prev,
            { text: '----------------------------------------', type: 'output' },
            { text: 'FilePilot Shell Available CLI Commands:', type: 'success' },
            { text: '  help                        - Displays this helper list', type: 'output' },
            { text: '  clear | cls                 - Clears the terminal screen', type: 'output' },
            { text: '  theme [matrix|cyber|dracula] - Changes terminal color theme', type: 'output' },
            { text: '  pwd                         - Prints active path directory', type: 'output' },
            { text: '  ls | dir                    - Lists all files in active path', type: 'output' },
            { text: '  cd <path>                   - Changes directory (use ".." to go up)', type: 'output' },
            { text: '  mkdir | md <name>           - Creates a new directory', type: 'output' },
            { text: '  rm | del <path>             - Deletes file or directory', type: 'output' },
            { text: '  mv | move <src> <dest>      - Moves or renames file', type: 'output' },
            { text: '  cat | type <file>           - Displays text file contents directly', type: 'output' },
            { text: '  touch <file>                - Creates an empty file', type: 'output' },
            { text: '  info <file>                 - Shows detailed file properties', type: 'output' },
            { text: '  upload <local> [remote]     - Uploads file to remote directory', type: 'output' },
            { text: '  download <remote> [local]   - Downloads file to local directory', type: 'output' },
            { text: '----------------------------------------', type: 'output' },
          ]);
          break;

        case 'theme':
          if (args.length === 0) {
            setHistory((prev) => [
              ...prev,
              { text: 'Available themes: matrix, cyber, dracula, classic. Syntax: theme matrix', type: 'output' }
            ]);
            break;
          }
          const selectedTheme = args[0].toLowerCase();
          if (['matrix', 'cyber', 'dracula', 'classic'].includes(selectedTheme)) {
            setTerminalTheme(selectedTheme as ThemeType);
            setHistory((prev) => [...prev, { text: `Theme successfully set to "${selectedTheme}"`, type: 'success' }]);
          } else {
            setHistory((prev) => [...prev, { text: `Unknown theme "${selectedTheme}". Choose matrix, cyber, dracula, or classic.`, type: 'error' }]);
          }
          break;

        case 'pwd':
          setHistory((prev) => [
            ...prev,
            { text: activePane === 'local' ? `Local directory: ${localPath}` : `Remote directory: ${remotePath}`, type: 'output' }
          ]);
          break;

        case 'ls':
        case 'dir':
          const currentList = activePane === 'local' ? localEntries : remoteEntries;
          if (currentList.length === 0) {
            setHistory((prev) => [...prev, { text: 'Empty directory', type: 'output' }]);
          } else {
            const listLines = currentList.map((entry) => {
              const typeStr = entry.entry_type === 'directory' ? '[DIR]' : '[FILE]';
              const sizeStr = entry.size !== undefined ? formatBytes(entry.size) : '';
              return `${typeStr.padEnd(8)} ${entry.name.padEnd(30)} ${sizeStr}`;
            });
            setHistory((prev) => [
              ...prev,
              ...listLines.map((line) => ({ text: line, type: 'output' as const }))
            ]);
          }
          break;

        case 'cd':
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'cd: missing destination argument', type: 'error' }]);
            break;
          }
          const targetPath = args[0];
          const isLocal = activePane === 'local';

          if (isLocal) {
            if (targetPath === '..') {
              const parent = localPath.substring(0, Math.max(localPath.lastIndexOf('\\'), localPath.lastIndexOf('/')));
              await navigateLocal(parent || (localPath.includes('\\') ? 'C:\\' : '/'));
            } else {
              const fullPath = targetPath.startsWith('/') || targetPath.includes(':') 
                ? targetPath 
                : joinPath(localPath, targetPath, true);
              await navigateLocal(fullPath);
            }
          } else {
            if (!activeConnection) {
              setHistory((prev) => [...prev, { text: 'cd: No active remote connection', type: 'error' }]);
              break;
            }
            if (targetPath === '..') {
              const parent = remotePath.substring(0, remotePath.lastIndexOf('/'));
              await navigateRemote(activeConnection.connection_id, parent || '/');
            } else {
              const fullPath = targetPath.startsWith('/')
                ? targetPath
                : joinPath(remotePath, targetPath, false);
              await navigateRemote(activeConnection.connection_id, fullPath);
            }
          }
          setHistory((prev) => [...prev, { text: `Navigated to ${isLocal ? 'local' : 'remote'} path`, type: 'success' }]);
          break;

        case 'mkdir':
        case 'md':
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'mkdir: missing directory name', type: 'error' }]);
            break;
          }
          const folderName = args[0];
          const hostId = activePane === 'local' ? 'local' : activeConnection?.connection_id;
          if (!hostId) {
            setHistory((prev) => [...prev, { text: 'mkdir: Active connection missing', type: 'error' }]);
            break;
          }
          const activeDir = activePane === 'local' ? localPath : remotePath;
          const makePath = joinPath(activeDir, folderName, activePane === 'local');
          await api.createDirectory(hostId, makePath, true);
          if (activePane === 'local') {
            await refreshLocal();
          } else {
            await refreshRemote(hostId);
          }
          setHistory((prev) => [...prev, { text: `Directory "${folderName}" successfully created.`, type: 'success' }]);
          break;

        case 'rm':
        case 'del':
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'rm: missing target argument', type: 'error' }]);
            break;
          }
          const rmTarget = args[0];
          const delHostId = activePane === 'local' ? 'local' : activeConnection?.connection_id;
          if (!delHostId) {
            setHistory((prev) => [...prev, { text: 'rm: Active connection missing', type: 'error' }]);
            break;
          }

          const targetParent = activePane === 'local' ? localPath : remotePath;
          const targetFullPath = rmTarget.startsWith('/') || rmTarget.includes(':')
            ? rmTarget
            : joinPath(targetParent, rmTarget, activePane === 'local');

          // Find if directory to set appropriate flag
          const currentEntries = activePane === 'local' ? localEntries : remoteEntries;
          const targetEntry = currentEntries.find(e => e.path === targetFullPath || e.name === rmTarget);
          
          if (!targetEntry) {
            setHistory((prev) => [...prev, { text: `rm: "${rmTarget}" not found in active directory`, type: 'error' }]);
            break;
          }

          await api.deleteEntry(delHostId, targetEntry.path, targetEntry.entry_type === 'directory');
          
          if (activePane === 'local') {
            await refreshLocal();
          } else {
            await refreshRemote(delHostId);
          }
          setHistory((prev) => [...prev, { text: `Successfully deleted "${rmTarget}"`, type: 'success' }]);
          break;

        case 'cat':
        case 'type':
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'cat: missing filename', type: 'error' }]);
            break;
          }
          const catFile = args[0];
          const catHostId = activePane === 'local' ? 'local' : activeConnection?.connection_id;
          if (!catHostId) {
            setHistory((prev) => [...prev, { text: 'cat: Active connection missing', type: 'error' }]);
            break;
          }
          const catParent = activePane === 'local' ? localPath : remotePath;
          const catFullPath = catFile.startsWith('/') || catFile.includes(':')
            ? catFile
            : joinPath(catParent, catFile, activePane === 'local');

          setHistory((prev) => [...prev, { text: `Reading file: ${catFile}`, type: 'system' }]);
          const content = await api.readFileContent(catHostId, catFullPath);
          const catLines = content.split('\n');
          setHistory((prev) => [
            ...prev,
            ...catLines.map((line) => ({ text: line, type: 'output' as const }))
          ]);
          break;

        case 'touch':
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'touch: missing filename', type: 'error' }]);
            break;
          }
          const touchFile = args[0];
          const touchHostId = activePane === 'local' ? 'local' : activeConnection?.connection_id;
          if (!touchHostId) {
            setHistory((prev) => [...prev, { text: 'touch: Active connection missing', type: 'error' }]);
            break;
          }
          const touchParent = activePane === 'local' ? localPath : remotePath;
          const touchFullPath = touchFile.startsWith('/') || touchFile.includes(':')
            ? touchFile
            : joinPath(touchParent, touchFile, activePane === 'local');

          await api.writeFileContent(touchHostId, touchFullPath, '');
          if (activePane === 'local') {
            await refreshLocal();
          } else {
            await refreshRemote(touchHostId);
          }
          setHistory((prev) => [...prev, { text: `File "${touchFile}" successfully created.`, type: 'success' }]);
          break;

        case 'info':
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'info: missing target filename', type: 'error' }]);
            break;
          }
          const infoTarget = args[0];
          const infoList = activePane === 'local' ? localEntries : remoteEntries;
          const infoEntry = infoList.find((e) => e.name.toLowerCase() === infoTarget.toLowerCase() || e.path === infoTarget);
          if (!infoEntry) {
            setHistory((prev) => [...prev, { text: `info: target "${infoTarget}" not found in active directory`, type: 'error' }]);
          } else {
            setHistory((prev) => [
              ...prev,
              { text: `Name:        ${infoEntry.name}`, type: 'output' },
              { text: `Path:        ${infoEntry.path}`, type: 'output' },
              { text: `Type:        ${infoEntry.entry_type}`, type: 'output' },
              { text: `Size:        ${infoEntry.size !== undefined ? formatBytes(infoEntry.size) : 'N/A'}`, type: 'output' },
              { text: `Modified:    ${infoEntry.modified || 'N/A'}`, type: 'output' },
              { text: `Permissions: ${infoEntry.permissions || 'N/A'}`, type: 'output' },
              { text: `Owner:       ${infoEntry.owner || 'N/A'}`, type: 'output' },
            ]);
          }
          break;

        case 'upload':
          if (!activeConnection) {
            setHistory((prev) => [...prev, { text: 'upload: No active connection', type: 'error' }]);
            break;
          }
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'upload: missing local file path', type: 'error' }]);
            break;
          }
          const localSrc = args[0];
          const remoteDestName = args[1] || localSrc.split(/[/\\]/).pop() || '';
          const remoteDestPath = remotePath.endsWith('/') ? remotePath + remoteDestName : `${remotePath}/${remoteDestName}`;
          
          setHistory((prev) => [...prev, { text: `Queueing upload for "${localSrc}" to "${remoteDestPath}"`, type: 'system' }]);
          await api.uploadFile(activeConnection.connection_id, localSrc, remoteDestPath);
          setHistory((prev) => [...prev, { text: 'Upload job added to transfer queue.', type: 'success' }]);
          break;

        case 'download':
          if (!activeConnection) {
            setHistory((prev) => [...prev, { text: 'download: No active connection', type: 'error' }]);
            break;
          }
          if (args.length === 0) {
            setHistory((prev) => [...prev, { text: 'download: missing remote file path', type: 'error' }]);
            break;
          }
          const remoteSrc = args[0];
          const localDestName = args[1] || remoteSrc.split('/').pop() || '';
          const localDestPath = localPath.endsWith('\\') ? localPath + localDestName : `${localPath}\\${localDestName}`;

          setHistory((prev) => [...prev, { text: `Queueing download for "${remoteSrc}" to "${localDestPath}"`, type: 'system' }]);
          await api.downloadFile(activeConnection.connection_id, remoteSrc, localDestPath);
          setHistory((prev) => [...prev, { text: 'Download job added to transfer queue.', type: 'success' }]);
          break;

        default:
          setHistory((prev) => [
            ...prev,
            { text: `Shell error: Command "${commandName}" not found. Type "help" for assistance.`, type: 'error' }
          ]);
      }
    } catch (err: any) {
      setHistory((prev) => [...prev, { text: `Execution failed: ${err.toString()}`, type: 'error' }]);
    }
  };

  const handleTabComplete = () => {
    const text = inputVal;
    if (!text) return;

    // Check if we are already cycling matches
    if (tabMatches.length > 0 && text.startsWith(lastTabPrefix)) {
      const nextIdx = (tabMatchIdx + 1) % tabMatches.length;
      setTabMatchIdx(nextIdx);
      
      const tokens = parseArgs(lastTabPrefix);
      const command = tokens[0];
      const match = tabMatches[nextIdx];
      
      if (tokens.length > 1) {
        setInputVal(`${command} "${match}"`);
      } else {
        setInputVal(`${match} `);
      }
      return;
    }

    const tokens = parseArgs(text);
    if (tokens.length === 0) return;

    const command = tokens[0];
    
    // Autocomplete command name
    if (tokens.length === 1 && !text.endsWith(' ')) {
      const availableCommands = ['help', 'clear', 'cls', 'pwd', 'ls', 'dir', 'cd', 'mkdir', 'md', 'rm', 'del', 'mv', 'move', 'upload', 'download', 'cat', 'type', 'touch', 'info', 'theme'];
      const matches = availableCommands.filter((c) => c.startsWith(command.toLowerCase()));
      if (matches.length > 0) {
        setTabMatches(matches);
        setTabMatchIdx(0);
        setLastTabPrefix(command);
        setInputVal(`${matches[0]} `);
      }
      return;
    }

    // Autocomplete file/folder names in active directory
    const partial = tokens.slice(1).join(' ');
    const entries = activePane === 'local' ? localEntries : remoteEntries;
    
    const matches = entries
      .filter((entry) => entry.name.toLowerCase().startsWith(partial.toLowerCase()) && entry.name !== '..')
      .map((entry) => entry.name);

    if (matches.length > 0) {
      setTabMatches(matches);
      setTabMatchIdx(0);
      setLastTabPrefix(text.substring(0, text.length - partial.length));
      setInputVal(`${command} "${matches[0]}"`);
    }
  };

  // Keyboard handlers for history recall & Tab completion
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      handleTabComplete();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (commandHistory.length === 0) return;
      const nextIdx = historyIdx === -1 ? commandHistory.length - 1 : Math.max(0, historyIdx - 1);
      setHistoryIdx(nextIdx);
      setInputVal(commandHistory[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx === -1) return;
      if (historyIdx === commandHistory.length - 1) {
        setHistoryIdx(-1);
        setInputVal('');
      } else {
        const nextIdx = historyIdx + 1;
        setHistoryIdx(nextIdx);
        setInputVal(commandHistory[nextIdx]);
      }
    }
  };

  // Map theme values to colors
  const getThemeStyles = () => {
    switch (terminalTheme) {
      case 'matrix':
        return {
          bg: 'bg-[#02080e]',
          text: 'text-[#00ff66]',
          promptBadge: 'bg-[#00ff66]/10 text-[#00ff66] border border-[#00ff66]/20',
          pathText: 'text-[#00ff66]/80 font-mono',
          input: 'text-[#00ff66] focus:outline-none placeholder-emerald-950 selection:bg-[#00ff66]/30',
        };
      case 'cyber':
        return {
          bg: 'bg-[#050b14]',
          text: 'text-amber-400',
          promptBadge: 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20',
          pathText: 'text-amber-300 font-mono',
          input: 'text-amber-300 focus:outline-none placeholder-amber-950 selection:bg-cyan-500/30',
        };
      case 'dracula':
        return {
          bg: 'bg-[#282a36]',
          text: 'text-[#f8f8f2]',
          promptBadge: 'bg-[#bd93f9]/10 text-[#bd93f9] border border-[#bd93f9]/20',
          pathText: 'text-[#8be9fd] font-mono',
          input: 'text-[#f8f8f2] focus:outline-none placeholder-purple-950/40 selection:bg-[#bd93f9]/30',
        };
      case 'classic':
      default:
        return {
          bg: 'bg-[#001e2b]',
          text: 'text-slate-200',
          promptBadge: 'bg-[#00b857]/15 text-[#00b857] border border-[#00b857]/20',
          pathText: 'text-slate-300 font-mono',
          input: 'text-[#f9fbfa] focus:outline-none placeholder-slate-800 selection:bg-[#00b857]/30',
        };
    }
  };

  const themeStyles = getThemeStyles();

  const renderPromptBadge = (promptStr: string | undefined, isHistory = false) => {
    if (!promptStr) return null;
    const colonIdx = promptStr.indexOf(':');
    if (colonIdx === -1) {
      return <span className={`${themeStyles.text} font-bold mr-1.5`}>{promptStr} $</span>;
    }
    const label = promptStr.slice(0, colonIdx);
    const path = promptStr.slice(colonIdx + 1);

    return (
      <span className="inline-flex items-center gap-1.5 mr-2 select-none text-[10px] align-middle">
        <span className={`px-2 py-0.5 rounded-md font-bold uppercase tracking-wider text-[8px] ${themeStyles.promptBadge}`}>
          {label}
        </span>
        <span className={`${themeStyles.pathText} ${isHistory ? 'opacity-70' : ''} truncate max-w-[220px]`} title={path}>
          {path}
        </span>
        <span className="text-slate-500 font-bold">$</span>
      </span>
    );
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#001e2b]">
      {/* Top Controls Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 bg-[#001721] border-b border-slate-800 shrink-0 select-none text-xs">
        <div className="flex items-center gap-2">
          <Terminal size={14} className="text-[#00b857]" />
          <span className="font-bold text-[#f9fbfa] uppercase tracking-wider text-[10px]">
            CLI Terminal
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[8px] font-bold text-slate-400 uppercase">
            {activePane === 'local' ? 'Local System' : 'Remote Host'}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {/* Theme Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Theme:</span>
            <select
              value={terminalTheme}
              onChange={(e) => setTerminalTheme(e.target.value as ThemeType)}
              className="bg-[#001e2b] hover:bg-slate-800 text-slate-200 text-[10px] font-bold rounded px-1.5 py-0.5 border border-slate-800 focus:outline-none cursor-pointer"
            >
              <option value="classic">Classic Dev</option>
              <option value="matrix">Matrix Green</option>
              <option value="dracula">Dracula Vamp</option>
              <option value="cyber">Cyberpunk</option>
            </select>
          </div>
          <div className="h-3 w-px bg-slate-800" />
          <button
            type="button"
            onClick={() => setHistory([])}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white transition-colors bg-transparent border-none cursor-pointer flex items-center gap-1 text-[10px] font-bold"
            title="Clear terminal screen"
          >
            <Trash2 size={11} />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInputVal('help');
              inputRef.current?.focus();
            }}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white transition-colors bg-transparent border-none cursor-pointer flex items-center gap-1 text-[10px] font-bold"
            title="Show commands help"
          >
            <HelpCircle size={11} />
            <span>Help</span>
          </button>
        </div>
      </div>

      {/* Main terminal screen box */}
      <div
        onClick={handleContainerClick}
        className={`flex-1 flex flex-col p-4 overflow-hidden select-text cursor-text transition-all duration-150 ${themeStyles.bg}`}
        style={{ fontFamily: "'JetBrains Mono', 'Fira Code', 'Courier New', monospace" }}
      >
        {/* Scrollable Output Screen */}
        <div
          ref={containerRef}
          className="flex-1 overflow-y-auto space-y-1.5 pr-2 scrollbar-thin select-text"
        >
          {history.map((line, idx) => (
            <div key={idx} className="leading-5 whitespace-pre-wrap select-text flex items-start flex-wrap">
              {line.prompt && renderPromptBadge(line.prompt, true)}
              <span
                className={
                  line.type === 'input'
                    ? 'text-white font-medium bg-slate-800/25 px-1.5 py-0.5 rounded'
                    : line.type === 'error'
                    ? 'text-red-400 font-bold'
                    : line.type === 'success'
                    ? 'text-[#00ff66] font-semibold'
                    : line.type === 'system'
                    ? 'text-brand-400 font-semibold opacity-85'
                    : themeStyles.text
                }
              >
                {line.text}
              </span>
            </div>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleCommand}
          className="flex items-center gap-2 border-t border-white/5 pt-3 mt-2 shrink-0 select-none"
        >
          {renderPromptBadge(getPromptString(), false)}
          <input
            ref={inputRef}
            type="text"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder='Type a command (e.g. "ls", "cd ..", "theme dracula", "help")'
            className={`flex-1 bg-transparent border-none text-xs py-0.5 ${themeStyles.input}`}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck="false"
          />
          <button
            type="submit"
            className="p-1 rounded text-slate-500 hover:text-white transition-colors bg-transparent border-none cursor-pointer flex items-center"
          >
            <CornerDownLeft size={13} />
          </button>
        </form>
      </div>
    </div>
  );
}
