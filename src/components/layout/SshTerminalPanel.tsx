 import { useEffect, useRef, useState, useCallback, Fragment, ReactNode } from 'react';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { SearchAddon } from 'xterm-addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import { ImageAddon } from '@xterm/addon-image';
import { LigaturesAddon } from '@xterm/addon-ligatures';
import { useConnectionStore } from '../../stores/connectionStore';
import { useFileSystemStore } from '../../stores/fileSystemStore';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
    Globe,
    Key,
    RefreshCw,
    Sliders,
    Trash2,
    Plus,
    X,
    Play,
    Monitor,
    Terminal as TermIcon,
    Folder as FolderIcon,
    File as FileIcon,
    Zap,
    Download,
    FileCode,
    Pin,
    PinOff,
    GripHorizontal,
    Maximize2,
    Minimize2,
    Move,
    LayoutGrid,
    ShieldAlert,
    AlertTriangle,
    Search,
    Tv,
    Radio,
    Users,
    Eye,
    EyeOff,
    Lock,
    Unlock,
    MessageSquare,
    Mic,
    MicOff,
    Volume2,
    Sparkles,
    Brain,
    Copy,
    Edit2,
    Check,
    Loader2,
    Shield,
    Send,
    Info,
} from 'lucide-react';
import { semanticSearchCommands } from '../../lib/local-vector-search';

interface TunnelInfo {
    id: string;
    tab_id: string;
    tunnel_type: 'local' | 'dynamic';
    local_port: number;
    remote_host?: string;
    remote_port?: number;
    bytes_sent: number;
    bytes_received: number;
    active_connections: number;
}

import { SplitPane } from './SplitPane';
import { SshMacroEditorTabPane } from './SshMacroEditorTabPane';
import { WelcomeTabPane } from './WelcomeTabPane';
import { useTerminalSettingsStore, TERMINAL_THEMES } from '../../stores/terminalSettingsStore';
import { useShortcutStore, matchShortcut } from '../../stores/shortcutStore';
import 'xterm/css/xterm.css';

const encryptText = (text: string, key: string = 'filepilot_ssh_history_secret') => {
    let result = '';
    for (let i = 0; i < text.length; i++) {
        const charCode = text.charCodeAt(i) ^ key.charCodeAt(i % key.length);
        result += String.fromCharCode(charCode);
    }
    return btoa(result);
};

const decryptText = (encrypted: string, key: string = 'filepilot_ssh_history_secret') => {
    try {
        const decoded = atob(encrypted);
        let result = '';
        for (let i = 0; i < decoded.length; i++) {
            const charCode = decoded.charCodeAt(i) ^ key.charCodeAt(i % key.length);
            result += String.fromCharCode(charCode);
        }
        return result;
    } catch {
        return '';
    }
};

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
    sftpHomeDir?: string;
    layout?: 'single' | 'split-h' | 'split-v' | 'grid' | 'grid-h' | 'grid-v' | 'rows-3-1' | 'rows-1-3';
    activePane?: 'primary' | 'secondary';
    panes?: string[];
    activePaneId?: string;
    splitSizes?: number[];
    maximizedPaneId?: string;
    isLocal?: boolean;
    type?: 'terminal' | 'ssh-macro-editor' | 'welcome';
    sshMacroId?: string;
    paneDirectories?: Record<string, string>;
    isCollabHost?: boolean;
    isCollabGuest?: boolean;
    collabPort?: number;
    collabAddress?: string;
    collabPassword?: string;
    protocol?: 'ssh' | 'telnet' | 'rlogin' | 'raw' | 'serial' | 'local';
    options?: Record<string, string>;
    windowLabel?: string;
}

function decodeBytesToString(bytes: number[] | Uint8Array, encoding: string): string {
    const enc = encoding.toLowerCase();
    try {
        const decoder = new TextDecoder(enc);
        return decoder.decode(new Uint8Array(bytes));
    } catch (e) {
        return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    }
}

interface MacroSnippet {
    id?: string;
    label: string;
    command: string;
    category: string;
}

interface HistoryItem {
    command: string;
    timestamp: number;
}

const DEFAULT_MACROS: MacroSnippet[] = [
    { id: 'sys-res', label: 'System Resource Monitor', command: 'top', category: 'Monitor' },
    { id: 'disk-use', label: 'Disk Space Usage', command: 'df -h', category: 'Monitor' },
    { id: 'net-port', label: 'Network Port Status', command: 'ss -tulpn', category: 'Network' },
    { id: 'act-web', label: 'Active Web Connections', command: 'netstat -anp | grep :80', category: 'Network' },
    { id: 'upd-pkg', label: 'Update Package List', command: 'sudo apt update', category: 'Admin' },
    { id: 'os-info', label: 'Show OS Release Info', command: 'cat /etc/os-release', category: 'Admin' },
    { id: 'mem-use', label: 'Check Memory Usage', command: 'free -h', category: 'Monitor' },
    { id: 'lst-svc', label: 'Show Listening Services', command: 'sudo lsof -i -P -n | grep LISTEN', category: 'Network' },
];

interface CommandSuggestion {
    value: string;
    type: 'command' | 'folder' | 'file';
    desc?: string;
}

const COMMANDS_LIST: CommandSuggestion[] = [
    { value: 'cd', type: 'command', desc: 'Change working directory' },
    { value: 'ls', type: 'command', desc: 'List directory contents' },
    { value: 'll', type: 'command', desc: 'List files in detailed format (alias)' },
    { value: 'la', type: 'command', desc: 'List all files including hidden (alias)' },
    { value: 'l', type: 'command', desc: 'List files in compact format (alias)' },
    { value: 'pwd', type: 'command', desc: 'Print absolute path of working directory' },
    { value: 'mkdir', type: 'command', desc: 'Create new directory' },
    { value: 'rmdir', type: 'command', desc: 'Remove empty directory' },
    { value: 'rm', type: 'command', desc: 'Remove files or directories' },
    { value: 'mv', type: 'command', desc: 'Move or rename files/directories' },
    { value: 'cp', type: 'command', desc: 'Copy files or directories' },
    { value: 'touch', type: 'command', desc: 'Create empty file or update timestamp' },
    { value: 'cat', type: 'command', desc: 'Concatenate and display file content' },
    { value: 'less', type: 'command', desc: 'View file content with pagination' },
    { value: 'more', type: 'command', desc: 'View file content page-by-page' },
    { value: 'head', type: 'command', desc: 'Output the first part of files' },
    { value: 'tail', type: 'command', desc: 'Output the last part of files' },
    { value: 'nano', type: 'command', desc: 'Sleek built-in terminal text editor' },
    { value: 'vim', type: 'command', desc: 'Advanced terminal text editor' },
    { value: 'vi', type: 'command', desc: 'Standard terminal text editor' },
    { value: 'grep', type: 'command', desc: 'Search text patterns using regex' },
    { value: 'find', type: 'command', desc: 'Search files in directory tree' },
    { value: 'locate', type: 'command', desc: 'Find files by name quickly via DB' },
    { value: 'chmod', type: 'command', desc: 'Change file mode/permissions' },
    { value: 'chown', type: 'command', desc: 'Change file owner and group' },
    { value: 'df', type: 'command', desc: 'Display disk space usage' },
    { value: 'du', type: 'command', desc: 'Estimate file space usage' },
    { value: 'free', type: 'command', desc: 'Display free and used memory' },
    { value: 'top', type: 'command', desc: 'Display system tasks and processes' },
    { value: 'htop', type: 'command', desc: 'Interactive process viewer' },
    { value: 'ps', type: 'command', desc: 'Report snapshot of current processes' },
    { value: 'kill', type: 'command', desc: 'Send signal to terminate process' },
    { value: 'killall', type: 'command', desc: 'Kill processes by name' },
    { value: 'systemctl', type: 'command', desc: 'Control systemd system and service manager' },
    { value: 'service', type: 'command', desc: 'Run a System V init script' },
    { value: 'journalctl', type: 'command', desc: 'Query systemd journal logs' },
    { value: 'tar', type: 'command', desc: 'Archive utility (create/extract .tar)' },
    { value: 'zip', type: 'command', desc: 'Package and compress files (.zip)' },
    { value: 'unzip', type: 'command', desc: 'Extract compressed files from .zip' },
    { value: 'gzip', type: 'command', desc: 'Compress files using Lempel-Ziv coding' },
    { value: 'gunzip', type: 'command', desc: 'Decompress files (.gz)' },
    { value: 'ping', type: 'command', desc: 'Send ICMP ECHO_REQUEST packets' },
    { value: 'curl', type: 'command', desc: 'Transfer data from or to a server' },
    { value: 'wget', type: 'command', desc: 'Non-interactive network downloader' },
    { value: 'ssh', type: 'command', desc: 'Secure shell client remote login' },
    { value: 'scp', type: 'command', desc: 'Secure copy files between hosts' },
    { value: 'rsync', type: 'command', desc: 'Fast, versatile remote file copy utility' },
    { value: 'git', type: 'command', desc: 'Distributed version control system' },
    { value: 'docker', type: 'command', desc: 'Manage containers and images' },
    { value: 'npm', type: 'command', desc: 'Node package manager' },
    { value: 'node', type: 'command', desc: 'JavaScript runtime environment' },
    { value: 'python', type: 'command', desc: 'Python programming language' },
    { value: 'pip', type: 'command', desc: 'Python package installer' },
    { value: 'php', type: 'command', desc: 'PHP hypertext preprocessor language' },
    { value: 'composer', type: 'command', desc: 'PHP dependency manager' },
    { value: 'clear', type: 'command', desc: 'Clear the terminal screen' },
    { value: 'exit', type: 'command', desc: 'Close terminal session' },
    { value: 'history', type: 'command', desc: 'Show shell command history' },
    { value: 'uptime', type: 'command', desc: 'Show system run time and load averages' },
    { value: 'whoami', type: 'command', desc: 'Print active username' },
    { value: 'uname', type: 'command', desc: 'Print system information' },
    { value: 'sudo', type: 'command', desc: 'Execute command as superuser' },
    { value: 'apt', type: 'command', desc: 'Advanced package tool (Debian/Ubuntu)' },
    { value: 'yum', type: 'command', desc: 'Yellowdog Updater Modified (CentOS/RHEL)' },
];

const renderHighlightedValue = (value: string, query: string) => {
    if (!query) return <span>{ value } </span>;
    const idx = value.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return <span>{ value } </span>;

    const prefix = value.slice(0, idx);
    const match = value.slice(idx, idx + query.length);
    const suffix = value.slice(idx + query.length);

    return (
        <span>
        { prefix }
        < mark className = "bg-[#00b857]/30 text-[#00b857] font-semibold rounded-sm px-0.5" > { match } </mark>
    { suffix }
    </span>
  );
};

const getHomePrefix = (username: string, homeDir?: string) => {
  if (homeDir) return homeDir;
  const user = username || 'root';
  return user === 'root' ? '/root' : `/home/${user}`;
};



// Module-level cache to persist terminal instances and tabs list across component mounts/unmounts
const globalTerminals: Record<string, { term: Terminal; fit: FitAddon; search?: SearchAddon; unlisten?: () => void }> = {};
let globalTabs: TerminalTab[] = [];
if (typeof window !== 'undefined') {
    const saved = localStorage.getItem('filepilot_terminal_tabs');
    if (saved) {
        try {
            globalTabs = JSON.parse(saved);
        } catch {}
    }
}
let globalActiveTabId: string | null = null;


const OFFLINE_AI_DICTIONARY = [
    // Find / Search
    { keywords: ['find', 'size', 'large', 'big', 'files'], cmd: 'find . -type f -size +100M', desc: 'Find all files larger than 100MB' },
    { keywords: ['find', 'name', 'extension', 'type', 'files'], cmd: 'find . -name "*.log"', desc: 'Find all files with .log extension' },
    { keywords: ['find', 'modified', 'days', 'time', 'files'], cmd: 'find . -mtime -7 -type f', desc: 'Find files modified in the last 7 days' },
    { keywords: ['find', 'ip', 'address', 'network'], cmd: 'ip route show | grep default', desc: 'Find current active network IP routing address' },

    // Git
    { keywords: ['git', 'last', 'commit', 'undo', 'reset', 'soft'], cmd: 'git reset --soft HEAD~1', desc: 'Undo the last git commit keeping changes local' },
    { keywords: ['git', 'last', 'commit', 'undo', 'reset', 'hard', 'discard'], cmd: 'git reset --hard HEAD~1', desc: 'Undo the last git commit and discard all changes' },
    { keywords: ['git', 'log', 'history', 'pretty', 'graph'], cmd: 'git log --oneline --graph --decorate --all', desc: 'View Git history in detailed graph' },
    { keywords: ['git', 'stash', 'list'], cmd: 'git stash list', desc: 'List all saved stashes' },
    { keywords: ['git', 'stash', 'pop'], cmd: 'git stash pop', desc: 'Pop and apply the last saved stash changes' },
    { keywords: ['git', 'stash', 'save', 'push'], cmd: 'git stash push -m "work in progress"', desc: 'Save uncommitted work to stash' },
    { keywords: ['git', 'branch', 'delete', 'local'], cmd: 'git branch -d branch_name', desc: 'Delete a local git branch safely' },
    { keywords: ['git', 'branch', 'delete', 'remote'], cmd: 'git push origin --delete branch_name', desc: 'Delete a remote branch on origin' },
    { keywords: ['git', 'force', 'push'], cmd: 'git push origin main --force', desc: 'Force push local commits to origin main branch' },
    { keywords: ['git', 'conflicts', 'unmerged', 'files'], cmd: 'git diff --name-only --diff-filter=U', desc: 'List all files containing merge conflicts' },
    { keywords: ['git', 'rename', 'branch'], cmd: 'git branch -m new_name', desc: 'Rename current active branch' },

    // Docker
    { keywords: ['docker', 'list', 'running', 'containers'], cmd: 'docker ps -a', desc: 'List all running and stopped containers' },
    { keywords: ['docker', 'images', 'list'], cmd: 'docker images', desc: 'List all cached local docker images' },
    { keywords: ['docker', 'clean', 'prune', 'remove'], cmd: 'docker system prune -a --volumes -f', desc: 'Remove all unused containers/images/volumes' },
    { keywords: ['docker', 'logs', 'container', 'stream'], cmd: 'docker logs -f --tail 100 container_name', desc: 'Stream last 100 lines of logs' },
    { keywords: ['docker', 'stop', 'all', 'running'], cmd: 'docker stop $(docker ps -aq)', desc: 'Stop all running containers' },
    { keywords: ['docker', 'exec', 'run', 'interactive', 'bash'], cmd: 'docker exec -it container_name /bin/bash', desc: 'Open interactive bash terminal in container' },
    { keywords: ['docker', 'stats', 'cpu', 'memory'], cmd: 'docker stats', desc: 'View container CPU/memory usage stats stream' },

    // Networking
    { keywords: ['port', 'open', 'listen', 'network', 'ports'], cmd: 'sudo lsof -i -P -n | grep LISTEN', desc: 'Show all open network ports' },
    { keywords: ['port', 'find', 'process', 'occupying'], cmd: 'sudo lsof -i :3000', desc: 'Find process running on port 3000' },
    { keywords: ['port', 'kill', 'process'], cmd: 'sudo kill -9 $(sudo lsof -t -i:3000)', desc: 'Kill process occupying port 3000' },
    { keywords: ['network', 'routing', 'table'], cmd: 'netstat -rn', desc: 'Show routing table' },
    { keywords: ['network', 'trace', 'packets', 'tcpdump'], cmd: 'sudo tcpdump -i any -c 50', desc: 'Capture first 50 packets on any interface' },
    { keywords: ['network', 'connections', 'established'], cmd: 'netstat -an | grep ESTABLISHED', desc: 'Show established network connections' },

    // System Management
    { keywords: ['disk', 'space', 'usage', 'free'], cmd: 'df -h', desc: 'Show disk space usage' },
    { keywords: ['disk', 'folder', 'directory', 'size'], cmd: 'du -sh * | sort -h', desc: 'List size of files sorted by size' },
    { keywords: ['cpu', 'process', 'memory', 'top', 'htop'], cmd: 'htop', desc: 'Launch htop interactive process manager' },
    { keywords: ['cpu', 'info', 'hardware'], cmd: 'cat /proc/cpuinfo', desc: 'Display CPU hardware details' },
    { keywords: ['os', 'version', 'release', 'info'], cmd: 'cat /etc/*release', desc: 'Display OS release information' },
    { keywords: ['system', 'uptime', 'load'], cmd: 'uptime', desc: 'Show system uptime and load averages' },

    // Processes
    { keywords: ['kill', 'name', 'process'], cmd: 'pkill -f process_name', desc: 'Terminate processes by name' },
    { keywords: ['process', 'pid', 'find'], cmd: 'pgrep -l process_name', desc: 'Find PID of processes by name' },
    { keywords: ['process', 'user', 'list'], cmd: 'ps ux', desc: 'List processes of current user' },

    // Services (systemd)
    { keywords: ['service', 'start', 'systemd'], cmd: 'sudo systemctl start service_name', desc: 'Start system service' },
    { keywords: ['service', 'stop', 'systemd'], cmd: 'sudo systemctl stop service_name', desc: 'Stop system service' },
    { keywords: ['service', 'restart', 'systemd'], cmd: 'sudo systemctl restart service_name', desc: 'Restart system service' },
    { keywords: ['service', 'enable', 'systemd'], cmd: 'sudo systemctl enable service_name', desc: 'Enable system service to start on boot' },
    { keywords: ['service', 'status', 'systemd'], cmd: 'sudo systemctl status service_name', desc: 'Check status of system service' },
    { keywords: ['service', 'logs', 'journalctl'], cmd: 'journalctl -u service_name -f', desc: 'Tail logs for system service' },

    // Archives
    { keywords: ['tar', 'compress', 'create', 'archive'], cmd: 'tar -czvf archive.tar.gz folder_name', desc: 'Compress folder to .tar.gz' },
    { keywords: ['tar', 'extract', 'unzip'], cmd: 'tar -xzvf archive.tar.gz', desc: 'Extract contents of .tar.gz' },
    { keywords: ['zip', 'compress', 'create'], cmd: 'zip -r archive.zip folder_name', desc: 'Compress folder to .zip' },
    { keywords: ['zip', 'extract', 'unzip'], cmd: 'unzip archive.zip', desc: 'Extract contents of .zip' },

    // Permissions
    { keywords: ['permissions', 'chmod', 'recursive'], cmd: 'chmod -R 755 /path/to/directory', desc: 'Change permissions recursively to 755' },
    { keywords: ['permissions', 'chmod', 'execute', 'script'], cmd: 'chmod +x script.sh', desc: 'Add execution permissions to script' },
    { keywords: ['permissions', 'chown', 'owner'], cmd: 'chown -R user:group /path/to/directory', desc: 'Change ownership of directory recursively' },

    // Users
    { keywords: ['whoami', 'current', 'user'], cmd: 'whoami', desc: 'Show current active username' },
    { keywords: ['user', 'list', 'logged'], cmd: 'w', desc: 'List logged-in users and actions' },
    { keywords: ['user', 'add', 'create'], cmd: 'sudo adduser username', desc: 'Create new system user' },
    { keywords: ['user', 'delete', 'remove'], cmd: 'sudo deluser username', desc: 'Remove system user' },

    // Utilities
    { keywords: ['update', 'package', 'apt'], cmd: 'sudo apt-get update', desc: 'Update system package list' },
    { keywords: ['upgrade', 'package', 'apt'], cmd: 'sudo apt-get upgrade -y', desc: 'Upgrade installed packages' },
    { keywords: ['environment', 'variables', 'env'], cmd: 'env', desc: 'Display all environment variables' },
    { keywords: ['nslookup', 'dns', 'query'], cmd: 'nslookup google.com', desc: 'Perform DNS resolution lookup' },
    { keywords: ['sha256sum', 'hash', 'checksum'], cmd: 'sha256sum file.txt', desc: 'Generate SHA256 checksum hash of file' },
];

function levenshteinDistance(a: string, b: string): number {
    const tmp = [];
    let i, j, alen = a.length, blen = b.length;
    if (alen === 0) return blen;
    if (blen === 0) return alen;
    for (i = 0; i <= alen; i++) tmp[i] = [i];
    for (j = 0; j <= blen; j++) tmp[0][j] = j;
    for (i = 1; i <= alen; i++) {
        for (j = 1; j <= blen; j++) {
            tmp[i][j] = Math.min(
                tmp[i - 1][j] + 1,
                tmp[i][j - 1] + 1,
                tmp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
    }
    return tmp[alen][blen];
}

function getBiGrams(str: string): string[] {
    const words = str.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1);
    const bigrams: string[] = [];
    for (let i = 0; i < words.length - 1; i++) {
        bigrams.push(words[i] + ' ' + words[i + 1]);
    }
    return bigrams;
}

function jaccardSimilarity(a: string, b: string): number {
    const bgA = new Set(getBiGrams(a));
    const bgB = new Set(getBiGrams(b));
    if (bgA.size === 0 || bgB.size === 0) {
        const wordsA = new Set(a.toLowerCase().split(/[^a-z0-9]+/));
        const wordsB = new Set(b.toLowerCase().split(/[^a-z0-9]+/));
        const intersection = new Set([...wordsA].filter(x => wordsB.has(x)));
        const union = new Set([...wordsA, ...wordsB]);
        return union.size === 0 ? 0 : intersection.size / union.size;
    }
    const intersection = new Set([...bgA].filter(x => bgB.has(x)));
    const union = new Set([...bgA, ...bgB]);
    return intersection.size / union.size;
}

function translateToPowershell(unixCmd: string): { cmd: string; desc: string } {
    // Command chaining
    if (unixCmd.includes(' && cd ')) {
        const parts = unixCmd.split(' && cd ');
        const folder = parts[1]?.trim() || 'new_folder';
        return {
            cmd: `New-Item -ItemType Directory -Force -Path "${folder}"; Set-Location "${folder}"`,
            desc: `Create directory "${folder}" and enter it immediately`
        };
    }
    // File redirection checks (keep redirection characters)
    let baseCmd = unixCmd;
    let redirectSuffix = '';
    if (unixCmd.includes(' > ')) {
        const parts = unixCmd.split(' > ');
        baseCmd = parts[0];
        redirectSuffix = ` > ${parts[1]}`;
    } else if (unixCmd.includes(' >> ')) {
        const parts = unixCmd.split(' >> ');
        baseCmd = parts[0];
        redirectSuffix = ` >> ${parts[1]}`;
    }

    let pCmd = baseCmd;
    let desc = 'Execute Windows-translated command';

    if (baseCmd.startsWith('ls -la') || baseCmd.startsWith('ls -a')) {
        pCmd = 'Get-ChildItem -Force';
        desc = 'List files and directories in current folder (detailed, hidden)';
    } else if (baseCmd.startsWith('tree -a') || baseCmd.startsWith('tree')) {
        pCmd = 'tree /F';
        desc = 'Display directories and files in tree structure';
    } else if (baseCmd.startsWith('mkdir -p') || baseCmd.startsWith('mkdir')) {
        const parts = baseCmd.split(' ');
        const folderName = parts[parts.length - 1] || 'new_folder';
        pCmd = `New-Item -ItemType Directory -Force -Path "${folderName}"`;
        desc = `Create directory "${folderName}"`;
    } else if (baseCmd.startsWith('touch')) {
        const parts = baseCmd.split(' ');
        const fileName = parts[parts.length - 1] || 'new_file.txt';
        pCmd = `New-Item -ItemType File -Force -Path "${fileName}"`;
        desc = `Create empty file "${fileName}"`;
    } else if (baseCmd.startsWith('rm -rf')) {
        const parts = baseCmd.split(' ');
        const targetName = parts[parts.length - 1] || 'folder_name';
        pCmd = `Remove-Item -Recurse -Force -Path "${targetName}"`;
        desc = `Force delete file or folder: "${targetName}"`;
    } else if (baseCmd.startsWith('rm')) {
        const parts = baseCmd.split(' ');
        const targetName = parts[parts.length - 1] || 'file.txt';
        pCmd = `Remove-Item -Force -Path "${targetName}"`;
        desc = `Delete file "${targetName}"`;
    } else if (baseCmd.startsWith('cp')) {
        const parts = baseCmd.split(' ');
        pCmd = `Copy-Item ${parts[1]} ${parts[2]}`;
        desc = `Copy "${parts[1]}" to "${parts[2]}"`;
    } else if (baseCmd.startsWith('mv')) {
        const parts = baseCmd.split(' ');
        pCmd = `Move-Item ${parts[1]} ${parts[2]}`;
        desc = `Move or rename "${parts[1]}" to "${parts[2]}"`;
    } else if (baseCmd.startsWith('cat')) {
        const parts = baseCmd.split(' ');
        pCmd = `Get-Content ${parts[1]}`;
        desc = `Read and display contents of "${parts[1]}"`;
    } else if (baseCmd.startsWith('grep')) {
        const textMatch = baseCmd.match(/"([^"]+)"/);
        const text = textMatch ? textMatch[1] : 'pattern';
        pCmd = `Select-String -Path "*.*" -Pattern "${text}" -Recurse`;
        desc = `Search files recursively for string "${text}"`;
    } else if (baseCmd.startsWith('df -h')) {
        pCmd = 'Get-PSDrive -PSProvider FileSystem';
        desc = 'Show filesystem drives and disk space info';
    } else if (baseCmd.startsWith('free -h')) {
        pCmd = 'Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize, FreePhysicalMemory';
        desc = 'Show physical memory stats';
    } else if (baseCmd.startsWith('htop') || baseCmd.startsWith('top')) {
        pCmd = 'Get-Process | Sort-Object CPU -Descending | Select-Object -First 15';
        desc = 'Show top 15 CPU consuming processes';
    } else if (baseCmd.startsWith('sudo kill -9 $(sudo lsof -t -i:')) {
        const portMatch = baseCmd.match(/:(\d+)/);
        const port = portMatch ? portMatch[1] : '3000';
        pCmd = `Stop-Process -Id (Get-NetTCPConnection -LocalPort ${port}).OwningProcess -Force`;
        desc = `Kill process occupying port ${port}`;
    } else if (baseCmd.startsWith('kill -9')) {
        const parts = baseCmd.split(' ');
        const pid = parts[parts.length - 1] || '1234';
        pCmd = `Stop-Process -Id ${pid} -Force`;
        desc = `Force kill process with PID ${pid}`;
    } else if (baseCmd.startsWith('ip a')) {
        pCmd = 'Get-NetIPAddress -AddressFamily IPv4';
        desc = 'List network IP interfaces and addresses';
    } else if (baseCmd.startsWith('ping')) {
        const host = baseCmd.split(' ').pop() || 'google.com';
        pCmd = `ping -n 4 ${host}`;
        desc = `Send 4 ping queries to ${host}`;
    } else if (baseCmd.startsWith('wget')) {
        const parts = baseCmd.split(' ');
        pCmd = `Invoke-WebRequest -Uri "${parts[1]}" -OutFile "${parts[1]?.split('/')?.pop() || 'downloaded_file'}"`;
        desc = `Download file from web source`;
    } else if (baseCmd.startsWith('curl')) {
        const parts = baseCmd.split(' ');
        pCmd = `Invoke-RestMethod -Uri "${parts[parts.length - 1]}"`;
        desc = `Query web API endpoint`;
    } else if (baseCmd.startsWith('whoami')) {
        pCmd = 'whoami';
        desc = 'Show current user logged in';
    } else if (baseCmd.startsWith('env')) {
        pCmd = 'Get-ChildItem Env:';
        desc = 'Show environment variables';
    } else if (baseCmd.startsWith('unzip')) {
        const parts = baseCmd.split(' ');
        pCmd = `Expand-Archive -Path "${parts[1] || 'archive.zip'}" -DestinationPath "."`;
        desc = `Extract contents of zip file`;
    } else if (baseCmd.startsWith('zip')) {
        const parts = baseCmd.split(' ');
        pCmd = `Compress-Archive -Path "${parts[3] || 'folder_name'}" -DestinationPath "${parts[2] || 'archive.zip'}"`;
        desc = `Compress folder to zip archive`;
    } else if (baseCmd.startsWith('sudo systemctl start')) {
        const parts = baseCmd.split(' ');
        pCmd = `Start-Service -Name "${parts[parts.length - 1]}"`;
        desc = `Start Windows service "${parts[parts.length - 1]}"`;
    } else if (baseCmd.startsWith('sudo systemctl stop')) {
        const parts = baseCmd.split(' ');
        pCmd = `Stop-Service -Name "${parts[parts.length - 1]}"`;
        desc = `Stop Windows service "${parts[parts.length - 1]}"`;
    } else if (baseCmd.startsWith('sudo systemctl restart')) {
        const parts = baseCmd.split(' ');
        pCmd = `Restart-Service -Name "${parts[parts.length - 1]}"`;
        desc = `Restart Windows service "${parts[parts.length - 1]}"`;
    } else if (baseCmd.startsWith('sudo systemctl status')) {
        const parts = baseCmd.split(' ');
        pCmd = `Get-Service -Name "${parts[parts.length - 1]}"`;
        desc = `Show status of service "${parts[parts.length - 1]}"`;
    } else if (baseCmd.startsWith('nslookup')) {
        const host = baseCmd.split(' ').pop() || 'google.com';
        pCmd = `Resolve-DnsName ${host}`;
        desc = `Query DNS records for ${host}`;
    } else if (baseCmd.startsWith('sha256sum')) {
        const file = baseCmd.split(' ').pop() || 'file.txt';
        pCmd = `Get-FileHash -Algorithm SHA256 ${file}`;
        desc = `Verify SHA256 checksum of ${file}`;
    }

    return { cmd: pCmd + redirectSuffix, desc };
}

function smartOfflineSuggest(prompt: string, isWindowsLocal: boolean = false): { cmd: string; desc: string } {
    let cleanPrompt = prompt.toLowerCase().trim();
    const words = cleanPrompt.split(/\s+/);

    // Direct Command Detection (if user inputs a command starting with a known shell prefix, suggest it directly)

    const knownCommandPrefixes = ['git', 'docker', 'cd', 'ls', 'mkdir', 'rm', 'cp', 'mv', 'cat', 'systemctl', 'ssh', 'scp', 'ping', 'curl', 'wget', 'chmod', 'chown', 'npm', 'pip', 'cargo', 'node', 'python', 'tar', 'zip', 'unzip', 'sudo', 'grep', 'lsof', 'pkill', 'kill', 'htop', 'df', 'du', 'free', 'uptime', 'whoami', 'nslookup'];
    if (knownCommandPrefixes.includes(words[0])) {
        const res = {
            cmd: prompt.trim(),
            desc: `Execute command "${prompt.trim()}"`
        };
        if (isWindowsLocal) {
            return translateToPowershell(res.cmd);
        }
        return res;
    }

    // Levenshtein-based spelling auto-correction for critical terms
    const typoMap: Record<string, string> = { gti: 'git', doker: 'docker', lst: 'list', fls: 'files', fld: 'folders', port: 'port' };
    const correctedWords = words.map(w => {
        if (typoMap[w]) return typoMap[w];
        const targets = ['git', 'docker', 'list', 'delete', 'create', 'search', 'process', 'install', 'commit', 'checkout', 'service'];
        for (const t of targets) {
            if (levenshteinDistance(w, t) === 1) return t;
        }
        return w;
    });
    cleanPrompt = correctedWords.join(' ');
    const query = cleanPrompt;
    const tokens = query.split(/[\s,./?!\(\)]+/).filter(Boolean);

    const containsAny = (...words: string[]) => words.some(w => query.includes(w));
    const containsAll = (...words: string[]) => words.every(w => query.includes(w));

    // Entity extractors
    let extractedPort = '3000';
    let extractedHost = 'google.com';
    let extractedFile = 'file.txt';
    let extractedFolder = 'folder_name';
    let extractedBranch = 'branch_name';
    let extractedProcess = 'process_name';
    let extractedService = 'service_name';
    let extractedArchive = 'archive.tar.gz';
    let extractedSize = '100M';
    let extractedPattern = 'pattern';

    // Find ports (numeric between 10 and 65535)
    const portMatch = query.match(/\b(3000|8080|8000|80|443|5000|9000|\d{2,5})\b/);
    if (portMatch) extractedPort = portMatch[1];

    // Find hostnames or URLs
    const hostMatch = query.match(/\b([a-zA-Z0-9.-]+\.[a-zA-Z]{2,6})\b/) || query.match(/\b(localhost|127\.0\.0\.1)\b/);
    if (hostMatch && !/^(file|folder|dir|directory|branch|process|service|archive|size|days|git|docker|tar|zip|kill|commit)$/i.test(hostMatch[1])) {
        extractedHost = hostMatch[1];
    }
    const urlMatch = query.match(/\b(https?:\/\/\S+|git@\S+)\b/);
    if (urlMatch) extractedHost = urlMatch[1];

    // Find size limits
    const sizeMatch = query.match(/\b(\d+[KkMmGg][Bb]?)\b/);
    if (sizeMatch) extractedSize = sizeMatch[1];

    // Token-based extraction relative to keywords
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i].toLowerCase();
        if (t === 'folder' || t === 'directory' || t === 'dir') {
            if (tokens[i + 1] && !/^(in|named|called|of|to|a|the|with|my|current|and|or|then|but|inside|inside-it|list|show|display|view|create|make|delete|remove|cd|go|enter)$/i.test(tokens[i + 1])) {
                extractedFolder = tokens[i + 1].replace(/['"]/g, '');
            } else if (tokens[i - 1] && !/^(open|create|make|delete|remove|the|my|in|into|to|go)$/i.test(tokens[i - 1])) {
                extractedFolder = tokens[i - 1].replace(/['"]/g, '');
            }
        }
        if (t === 'file') {
            if (tokens[i + 1] && !/^(in|named|called|of|to|a|the|with|my|current|and|or|then|but|inside|inside-it|list|show|display|view|create|make|delete|remove|cd|go|enter)$/i.test(tokens[i + 1])) {
                extractedFile = tokens[i + 1].replace(/['"]/g, '');
            } else if (tokens[i - 1] && !/^(open|create|make|delete|remove|the|my|in|into|to|touch|read|cat|view)$/i.test(tokens[i - 1])) {
                extractedFile = tokens[i - 1].replace(/['"]/g, '');
            }
        }
        if (t === 'branch' && tokens[i + 1]) {
            extractedBranch = tokens[i + 1].replace(/['"]/g, '');
        }
        if (t === 'process' && tokens[i + 1]) {
            extractedProcess = tokens[i + 1].replace(/['"]/g, '');
        }
        if (t === 'service' && tokens[i + 1]) {
            extractedService = tokens[i + 1].replace(/['"]/g, '');
        }
        if (t === 'archive' && tokens[i + 1]) {
            extractedArchive = tokens[i + 1].replace(/['"]/g, '');
        }
        if ((t === 'pattern' || t === 'word' || t === 'text' || t === 'for') && tokens[i + 1] && tokens[i + 1] !== 'file') {
            extractedPattern = tokens.slice(i + 1).join(' ').replace(/['"]/g, '');
        }
    }

    // Fallback to extract first unknown token at the end of the query as an entity if not captured
    if (extractedFolder === 'folder_name' && tokens.length > 2) {
        const lastWord = tokens[tokens.length - 1];
        if (!containsAny('create', 'make', 'new', 'delete', 'remove', 'rm', 'folder', 'dir', 'directory')) {
            extractedFolder = lastWord;
        }
    }
    if (extractedFile === 'file.txt' && tokens.length > 2) {
        const lastWord = tokens[tokens.length - 1];
        if (lastWord.includes('.') && !containsAny('file', 'delete', 'remove', 'touch', 'create')) {
            extractedFile = lastWord;
        }
    }

    let res: { cmd: string; desc: string } | null = null;

    // --- Action-Target Hybrid Matrix Engine ---
    const actionTerms = {
        list: ['list', 'show', 'display', 'view', 'history'],
        create: ['create', 'make', 'new', 'touch', 'add'],
        delete: ['delete', 'remove', 'rm', 'destroy', 'prune', 'clean'],
        stop: ['stop', 'kill', 'terminate', 'disable', 'halt'],
        start: ['start', 'run', 'launch', 'enable'],
        change: ['change', 'set', 'update', 'modify'],
        compress: ['compress', 'zip', 'tar', 'package'],
        extract: ['extract', 'unzip', 'untar', 'uncompress'],
        check: ['check', 'monitor', 'query', 'status']
    };

    const targetTerms = {
        file: ['file', 'files'],
        folder: ['folder', 'folders', 'directory', 'directories', 'dir', 'dirs'],
        container: ['container', 'containers', 'docker'],
        image: ['image', 'images'],
        port: ['port', 'ports'],
        process: ['process', 'processes', 'task', 'tasks'],
        service: ['service', 'services', 'systemd'],
        user: ['user', 'users'],
        permission: ['permission', 'permissions', 'owner', 'ownership'],
        disk: ['disk', 'space', 'storage'],
        memory: ['memory', 'ram', 'swap'],
        cpu: ['cpu', 'load', 'resources'],
        network: ['network', 'ip', 'route', 'routing', 'dns']
    };

    let matchedAction: string | null = null;
    let matchedTarget: string | null = null;

    for (const [action, keywords] of Object.entries(actionTerms)) {
        if (keywords.some(kw => tokens.includes(kw))) {
            matchedAction = action;
            break;
        }
    }

    for (const [target, keywords] of Object.entries(targetTerms)) {
        if (keywords.some(kw => tokens.includes(kw))) {
            matchedTarget = target;
            break;
        }
    }

    if (matchedAction && matchedTarget) {
        if (matchedAction === 'list') {
            if (matchedTarget === 'file' || matchedTarget === 'folder') {
                res = { cmd: 'ls -la', desc: 'List files and directories in long format' };
            } else if (matchedTarget === 'container') {
                res = { cmd: 'docker ps -a', desc: 'List all running and stopped docker containers' };
            } else if (matchedTarget === 'image') {
                res = { cmd: 'docker images', desc: 'List cached local docker images' };
            } else if (matchedTarget === 'process') {
                res = { cmd: 'ps ux', desc: 'List active processes of the current user' };
            } else if (matchedTarget === 'port') {
                res = { cmd: 'sudo lsof -i -P -n | grep LISTEN', desc: 'Show listening network ports and services' };
            } else if (matchedTarget === 'service') {
                res = { cmd: 'systemctl list-units --type=service', desc: 'List all active system services' };
            } else if (matchedTarget === 'user') {
                res = { cmd: 'w', desc: 'List currently logged-in system users' };
            }
        } else if (matchedAction === 'create') {
            if (matchedTarget === 'folder') {
                res = { cmd: `mkdir -p ${extractedFolder}`, desc: `Create new directory hierarchy: "${extractedFolder}"` };
            } else if (matchedTarget === 'file') {
                res = { cmd: `touch ${extractedFile}`, desc: `Create new empty file: "${extractedFile}"` };
            } else if (matchedTarget === 'user') {
                const lastWord = tokens[tokens.length - 1];
                const user = lastWord !== 'user' ? lastWord : 'newuser';
                res = { cmd: `sudo adduser ${user}`, desc: `Create new system user account "${user}"` };
            }
        } else if (matchedAction === 'delete') {
            if (matchedTarget === 'folder') {
                res = { cmd: `rm -rf ${extractedFolder}`, desc: `Recursively force remove folder: "${extractedFolder}"` };
            } else if (matchedTarget === 'file') {
                res = { cmd: `rm ${extractedFile}`, desc: `Delete file: "${extractedFile}"` };
            } else if (matchedTarget === 'container') {
                res = { cmd: `docker rm ${extractedProcess}`, desc: `Remove stopped docker container: "${extractedProcess}"` };
            } else if (matchedTarget === 'image') {
                res = { cmd: `docker rmi ${extractedProcess}`, desc: `Remove cached local docker image: "${extractedProcess}"` };
            } else if (matchedTarget === 'user') {
                const lastWord = tokens[tokens.length - 1];
                const user = lastWord !== 'user' ? lastWord : 'username';
                res = { cmd: `sudo deluser ${user}`, desc: `Delete system user account "${user}"` };
            }
        } else if (matchedAction === 'stop' || matchedAction === 'kill') {
            if (matchedTarget === 'container') {
                res = { cmd: `docker stop ${extractedProcess}`, desc: `Stop running docker container: "${extractedProcess}"` };
            } else if (matchedTarget === 'service') {
                res = { cmd: `sudo systemctl stop ${extractedService}`, desc: `Stop system service: "${extractedService}"` };
            } else if (matchedTarget === 'process') {
                res = { cmd: `pkill -f ${extractedProcess}`, desc: `Terminate process by name pattern: "${extractedProcess}"` };
            } else if (matchedTarget === 'port') {
                res = { cmd: `sudo kill -9 $(sudo lsof -t -i:${extractedPort})`, desc: `Force kill process occupying port ${extractedPort}` };
            }
        } else if (matchedAction === 'start') {
            if (matchedTarget === 'container') {
                res = { cmd: `docker start ${extractedProcess}`, desc: `Start stopped docker container: "${extractedProcess}"` };
            } else if (matchedTarget === 'service') {
                res = { cmd: `sudo systemctl start ${extractedService}`, desc: `Start system service: "${extractedService}"` };
            }
        } else if (matchedAction === 'check' || matchedAction === 'monitor') {
            if (matchedTarget === 'disk') {
                res = { cmd: 'df -h', desc: 'Display human-readable disk storage space usage' };
            } else if (matchedTarget === 'memory') {
                res = { cmd: 'free -h', desc: 'Display system RAM and virtual swap memory stats' };
            } else if (matchedTarget === 'cpu') {
                res = { cmd: 'htop', desc: 'Monitor real-time processes and CPU resource cores utilization' };
            } else if (matchedTarget === 'network') {
                res = { cmd: 'ip a', desc: 'List active network device interfaces and IP configuration' };
            }
        } else if (matchedAction === 'compress') {
            if (matchedTarget === 'folder' || matchedTarget === 'file') {
                res = { cmd: `tar -czvf ${extractedArchive} ${extractedFolder}`, desc: `Create gzipped tar archive "${extractedArchive}" of "${extractedFolder}"` };
            }
        } else if (matchedAction === 'extract') {
            res = { cmd: `tar -xzvf ${extractedArchive}`, desc: `Decompress and extract contents of "${extractedArchive}"` };
        } else if (matchedAction === 'change') {
            if (matchedTarget === 'permission') {
                res = { cmd: `chmod -R 755 ${extractedFolder}`, desc: `Recursively update permissions of "${extractedFolder}" to 755 (standard)` };
            } else if (matchedTarget === 'owner') {
                res = { cmd: `chown -R user:group ${extractedFolder}`, desc: `Recursively reassign owner and group for "${extractedFolder}"` };
            }
        }
    }

    // --- NLP Dynamic Synthesis Engines ---

    // 1. Output Redirection & Pipelines Detector
    let redirectFile: string | null = null;
    let isAppend = false;
    const saveIdx = tokens.indexOf('save') !== -1 ? tokens.indexOf('save') : tokens.indexOf('write');
    const toIdx = tokens.indexOf('to');
    if (saveIdx !== -1 && toIdx !== -1 && toIdx > saveIdx && tokens[toIdx + 1]) {
        redirectFile = tokens[toIdx + 1];
    } else if (containsAny('append to') && tokens[tokens.indexOf('to') + 1]) {
        redirectFile = tokens[tokens.indexOf('to') + 1];
        isAppend = true;
    }

    // 2. Multi-command chaining (e.g. "create folder X and cd into it")
    if (containsAny('create', 'make') && containsAny('folder', 'dir', 'directory') && containsAny('and cd', 'and enter')) {
        res = {
            cmd: `mkdir -p ${extractedFolder} && cd ${extractedFolder}`,
            desc: `Create directory "${extractedFolder}" and enter it immediately`
        };
    } else if ((containsAny('cd', 'enter', 'go to', 'open') && containsAny('folder', 'dir', 'directory')) && containsAny('and list', 'and show', 'and display', 'and view')) {
        res = {
            cmd: `cd ${extractedFolder} && ls -la`,
            desc: `Navigate into "${extractedFolder}" and list its contents`
        };
    }

    // 3. Git compiler
    else if (query.startsWith('git') || containsAny('commit', 'checkout', 'clone', 'push', 'pull', 'git status', 'git diff')) {
        if (containsAny('clone')) {
            res = { cmd: `git clone ${extractedHost}`, desc: `Clone repository from ${extractedHost}` };
        } else if (containsAny('commit')) {
            const msgIdx = words.indexOf('commit') + 1;
            let msg = words.slice(msgIdx).join(' ').replace(/['"]/g, '');
            if (!msg) msg = 'update';
            res = { cmd: `git add . && git commit -m "${msg}"`, desc: `Stage all changes and commit with message "${msg}"` };
        } else if (containsAny('checkout -b', 'create branch')) {
            res = { cmd: `git checkout -b ${extractedBranch}`, desc: `Create and switch to new branch "${extractedBranch}"` };
        } else if (containsAny('checkout')) {
            res = { cmd: `git checkout ${extractedBranch}`, desc: `Switch to branch "${extractedBranch}"` };
        } else if (containsAny('push')) {
            const branch = tokens[tokens.indexOf('push') + 1] || 'origin';
            const target = tokens[tokens.indexOf('push') + 2] || '';
            res = { cmd: `git push ${branch} ${target}`.trim(), desc: `Push committed changes to remote repository` };
        } else if (containsAny('pull')) {
            const branch = tokens[tokens.indexOf('pull') + 1] || 'origin';
            const target = tokens[tokens.indexOf('pull') + 2] || '';
            res = { cmd: `git pull ${branch} ${target}`.trim(), desc: `Pull latest changes from remote repository` };
        } else if (containsAny('status')) {
            res = { cmd: 'git status', desc: 'Show working tree status' };
        } else if (containsAny('diff')) {
            res = { cmd: 'git diff', desc: 'Show changes between commits/working tree' };
        } else if (containsAny('log', 'history')) {
            res = { cmd: 'git log --oneline --graph', desc: 'View git history graph' };
        }
    }

    // 4. File operations (Copy, Move, Rename, Cat)
    else if (containsAny('copy') && containsAny('to')) {
        const src = tokens[tokens.indexOf('copy') + 1] || extractedFile;
        const dst = tokens[tokens.indexOf('to') + 1] || 'destination';
        if (src && dst) res = { cmd: `cp ${src} ${dst}`, desc: `Copy "${src}" to "${dst}"` };
    } else if (containsAny('move', 'rename') && containsAny('to')) {
        const src = tokens[tokens.indexOf('move') !== -1 ? tokens.indexOf('move') + 1 : tokens.indexOf('rename') + 1] || extractedFile;
        const dst = tokens[tokens.indexOf('to') + 1] || 'destination';
        if (src && dst) res = { cmd: `mv ${src} ${dst}`, desc: `Move or rename "${src}" to "${dst}"` };
    } else if (containsAny('read', 'cat', 'view') && (containsAny('file') || tokens.length > 1)) {
        res = { cmd: `cat ${extractedFile}`, desc: `Read and display contents of "${extractedFile}"` };
    }

    // 5. Package management installer compiler
    else if (containsAny('install') && !containsAny('git')) {
        const pkgIdx = tokens.indexOf('install') + 1;
        const pkg = tokens[pkgIdx] || extractedFile || 'package';
        if (containsAny('npm', 'node', 'package.json')) {
            res = { cmd: `npm install ${pkg}`, desc: `Install Node.js package "${pkg}"` };
        } else if (containsAny('pip', 'python')) {
            res = { cmd: `pip install ${pkg}`, desc: `Install Python package "${pkg}"` };
        } else if (containsAny('cargo', 'rust')) {
            res = { cmd: `cargo add ${pkg}`, desc: `Add Rust dependency "${pkg}" to Cargo.toml` };
        } else {
            res = { cmd: `sudo apt-get update && sudo apt-get install -y ${pkg}`, desc: `Install system package "${pkg}" via apt` };
        }
    }

    // 6. Running servers and building code
    else if (containsAny('run', 'start') && containsAny('dev', 'project', 'server')) {
        res = { cmd: 'npm run dev', desc: 'Start local Node.js development server' };
    } else if (containsAny('build') && containsAny('project', 'code')) {
        res = { cmd: 'npm run build', desc: 'Build production bundles' };
    } else if (containsAny('test', 'run tests')) {
        res = { cmd: 'npm test', desc: 'Run test suite' };
    }

    // 7. Process control
    else if (containsAny('kill') && containsAny('pid', 'process') && !containsAny('port')) {
        const pid = tokens.find(t => /^\d+$/.test(t)) || extractedProcess || '1234';
        res = { cmd: `kill -9 ${pid}`, desc: `Force kill process with PID ${pid}` };
    }

    // 8. Network requests
    else if (containsAny('download', 'wget')) {
        res = { cmd: `wget ${extractedHost}`, desc: `Download file from ${extractedHost}` };
    } else if (containsAny('fetch', 'curl', 'request')) {
        res = { cmd: `curl -i ${extractedHost}`, desc: `Send HTTP request and print headers of ${extractedHost}` };
    }

    // 9. Systemd services
    else if (containsAny('service', 'systemctl')) {
        if (containsAny('start')) {
            res = { cmd: `sudo systemctl start ${extractedService}`, desc: `Start system service "${extractedService}"` };
        } else if (containsAny('stop')) {
            res = { cmd: `sudo systemctl stop ${extractedService}`, desc: `Stop system service "${extractedService}"` };
        } else if (containsAny('restart')) {
            res = { cmd: `sudo systemctl restart ${extractedService}`, desc: `Restart system service "${extractedService}"` };
        } else if (containsAny('status')) {
            res = { cmd: `sudo systemctl status ${extractedService}`, desc: `Check status of system service "${extractedService}"` };
        } else if (containsAny('logs', 'journalctl')) {
            res = { cmd: `journalctl -u ${extractedService} -f`, desc: `Tail logs for system service "${extractedService}"` };
        }
    }
    // 10. Large files locator
    else if (containsAny('find', 'search', 'locate') && containsAny('large', 'big', 'size')) {
        res = { cmd: `find . -type f -size +${extractedSize}`, desc: `Find all files larger than ${extractedSize}` };
    }

    // 11. Directory navigation (cd / change directory / open folder)
    else if (containsAny('cd', 'enter', 'go to', 'go', 'inside', 'navigate', 'open', 'into') || containsAny('folder', 'dir', 'directory', 'foler', 'floder', 'foldr')) {
        if (extractedFolder === 'folder_name') {
            const openIdx = tokens.indexOf('open') !== -1 ? tokens.indexOf('open') :
                (tokens.indexOf('cd') !== -1 ? tokens.indexOf('cd') :
                    (tokens.indexOf('inside') !== -1 ? tokens.indexOf('inside') :
                        (tokens.indexOf('navigate') !== -1 ? tokens.indexOf('navigate') :
                            (tokens.indexOf('go') !== -1 ? tokens.indexOf('go') : -1))));
            if (openIdx !== -1) {
                const targetToken = tokens[openIdx + 1];
                if (targetToken && !/^(the|a|my|folder|dir|directory|foler|floder|foldr|to|in|into)$/i.test(targetToken)) {
                    extractedFolder = targetToken;
                } else if (tokens[openIdx + 2] && !/^(the|a|my|folder|dir|directory|foler|floder|foldr|to|in|into)$/i.test(tokens[openIdx + 2])) {
                    extractedFolder = tokens[openIdx + 2];
                } else if (tokens[openIdx + 3] && !/^(the|a|my|folder|dir|directory|foler|floder|foldr|to|in|into)$/i.test(tokens[openIdx + 3])) {
                    extractedFolder = tokens[openIdx + 3];
                }
            }
        }
        res = {
            cmd: `cd ${extractedFolder}`,
            desc: `Change directory to "${extractedFolder}"`
        };
    }

    // Fallback to primary templates
    if (!res) {
        if (containsAny('list', 'show', 'display', 'view') && containsAny('file', 'folder', 'dir', 'directory')) {
            if (containsAny('tree', 'recursive', 'structure')) {
                res = { cmd: 'tree -a', desc: 'Display directories and files in a tree structure' };
            } else {
                res = { cmd: 'ls -la', desc: 'List files and directories in long format (detailed)' };
            }
        } else if (containsAny('create', 'make', 'new') && containsAny('folder', 'dir', 'directory')) {
            res = { cmd: `mkdir -p ${extractedFolder}`, desc: `Create new directory hierarchy: "${extractedFolder}"` };
        } else if (containsAny('create', 'make', 'new', 'touch') && containsAny('file')) {
            res = { cmd: `touch ${extractedFile}`, desc: `Create new empty file: "${extractedFile}"` };
        } else if (containsAny('delete', 'remove', 'rm', 'destroy') && containsAny('folder', 'dir', 'directory')) {
            res = { cmd: `rm -rf ${extractedFolder}`, desc: `Force remove folder and all its contents: "${extractedFolder}"` };
        } else if (containsAny('delete', 'remove', 'rm') && containsAny('file')) {
            res = { cmd: `rm ${extractedFile}`, desc: `Delete file: "${extractedFile}"` };
        } else if (containsAny('search', 'find', 'grep', 'look for') && containsAny('word', 'text', 'string', 'pattern')) {
            res = { cmd: `grep -rnw '.' -e "${extractedPattern}"`, desc: `Search files recursively for string "${extractedPattern}"` };
        } else if (containsAll('disk', 'space') || containsAll('disk', 'usage') || containsAny('free disk', 'disk status')) {
            res = { cmd: 'df -h', desc: 'Show human-readable disk space usage' };
        } else if (containsAny('ram', 'memory', 'swap') && containsAny('free', 'status', 'check', 'show')) {
            res = { cmd: 'free -h', desc: 'Show memory usage (RAM and swap)' };
        } else if (containsAny('cpu', 'process', 'tasks') && containsAny('status', 'check', 'show', 'list')) {
            res = { cmd: 'htop', desc: 'Monitor active system processes and resources' };
        } else if (containsAny('port', 'ports') && containsAny('open', 'listen', 'show', 'active') && !containsAny('kill', 'stop')) {
            res = { cmd: 'sudo lsof -i -P -n | grep LISTEN', desc: 'Show listening ports and associated processes' };
        } else if (containsAny('kill', 'terminate', 'stop') && containsAny('port')) {
            res = { cmd: `sudo kill -9 $(sudo lsof -t -i:${extractedPort})`, desc: `Force kill process occupying port ${extractedPort}` };
        } else if (containsAny('zip', 'compress') && containsAny('folder', 'dir', 'directory')) {
            res = { cmd: `tar -czvf ${extractedArchive} ${extractedFolder}`, desc: `Compress folder into a gzipped tar archive` };
        } else if (containsAny('unzip', 'extract', 'untar')) {
            res = { cmd: `tar -xzvf ${extractedArchive}`, desc: `Extract contents of compressed tar archive` };
        } else if (containsAny('docker') && containsAny('list', 'status', 'containers')) {
            res = { cmd: 'docker ps -a', desc: 'List all running and stopped docker containers' };
        } else if (containsAny('docker') && containsAny('clean', 'prune', 'remove')) {
            res = { cmd: 'docker system prune -a --volumes -f', desc: 'Clean unused containers, volumes, and images' };
        } else if (containsAny('docker') && containsAny('logs', 'output')) {
            res = { cmd: `docker logs -f ${extractedProcess}`, desc: `Tail container output logs for ${extractedProcess} in real-time` };
        } else if (containsAny('ip', 'network', 'interface', 'address')) {
            res = { cmd: 'ip a', desc: 'Display network interfaces and IP addresses' };
        } else if (containsAny('ping', 'connection')) {
            res = { cmd: `ping -c 4 ${extractedHost}`, desc: `Send ping packets to verify network connectivity to ${extractedHost}` };
        }
    }

    // Jaccard similarity fallback matching
    if (!res) {
        let bestMatch: any = null;
        let maxSim = 0;
        const queryTokens = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        const primaryVerbs = ['git', 'docker', 'port', 'find', 'service', 'kill', 'zip', 'tar', 'unzip', 'permissions', 'chmod', 'chown', 'disk', 'cpu', 'memory', 'ram', 'user'];

        for (const item of OFFLINE_AI_DICTIONARY) {
            const targetText = `${item.keywords.join(' ')} ${item.desc}`;
            const sim = jaccardSimilarity(query, targetText);

            let matchCount = 0;
            for (const kw of item.keywords) {
                if (queryTokens.includes(kw)) {
                    matchCount++;
                }
            }

            const keywordCoverage = item.keywords.length > 0 ? matchCount / item.keywords.length : 0;

            let actionVerbMatch = false;
            for (const verb of primaryVerbs) {
                if (queryTokens.includes(verb) && item.keywords.includes(verb)) {
                    actionVerbMatch = true;
                    break;
                }
            }

            const totalScore = (sim * 0.4) + (keywordCoverage * 0.6) + (actionVerbMatch ? 0.3 : 0);
            if (totalScore > maxSim) {
                maxSim = totalScore;
                bestMatch = item;
            }
        }
        if (bestMatch && maxSim >= 0.45) {
            res = { cmd: bestMatch.cmd, desc: bestMatch.desc };
        }
    }

    // Fallback
    if (!res) {
        res = {
            cmd: `echo "Inbuilt Assistant: Try asking for 'ls -la', 'git status', 'docker logs', or 'kill port 8080'"`,
            desc: `Failed to compile: "${prompt}". Try refining your keywords.`
        };
    }

    // Apply output redirection if configured
    if (redirectFile) {
        const symbol = isAppend ? '>>' : '>';
        res.cmd = `${res.cmd} ${symbol} ${redirectFile}`;
        res.desc = `${res.desc} (Output saved to "${redirectFile}")`;
    }

    if (isWindowsLocal) {
        return translateToPowershell(res.cmd);
    }
    return res;
}


function autoExtractEntities(prompt: string, cmdTemplate: string): Record<string, string> {
    const result: Record<string, string> = {};

    // Clean prompt and tokenize
    const cleanPrompt = prompt.toLowerCase().trim();
    const tokens = cleanPrompt.split(/[\s,./?!\(\)]+/).filter(Boolean);

    const STOPWORDS = new Set([
        'the', 'a', 'an', 'my', 'your', 'his', 'her', 'its', 'their', 'our',
        'in', 'into', 'on', 'onto', 'at', 'to', 'for', 'with', 'by', 'from',
        'of', 'about', 'and', 'or', 'then', 'but', 'so', 'yet', 'it', 'them',
        'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were', 'be',
        'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'called',
        'named', 'name', 'inside', 'current', 'directory', 'folder', 'file',
        'container', 'image', 'port', 'process', 'service', 'branch', 'archive',
        'user', 'permission', 'owner', 'host', 'open', 'list', 'show', 'display',
        'view', 'create', 'make', 'new', 'delete', 'remove', 'rm', 'destroy',
        'prune', 'clean', 'stop', 'kill', 'terminate', 'disable', 'halt',
        'start', 'run', 'launch', 'enable', 'change', 'set', 'update', 'modify',
        'compress', 'zip', 'tar', 'package', 'extract', 'unzip', 'untar',
        'uncompress', 'check', 'monitor', 'query', 'status', 'cd', 'go', 'enter'
    ]);

    // Extract candidates that are not stopwords or CLI tool names
    const knownCliTools = ['git', 'docker', 'kubectl', 'npm', 'pip', 'cargo', 'node', 'python', 'sudo', 'lsof', 'pkill', 'kill', 'systemctl', 'tar', 'zip', 'unzip'];
    const candidates = tokens.filter(t => !STOPWORDS.has(t) && !knownCliTools.includes(t));

    // Placeholders that we want to populate
    const placeholderKeywords = [
        'folder_name', 'file.txt', 'file_name', 'archive.tar.gz', 'archive.zip',
        'container_name', 'branch_name', 'process_name', 'service_name',
        'google.com', 'username', 'pattern', '3000'
    ];

    // Helper to match types
    const used = new Set<string>();

    for (const placeholder of placeholderKeywords) {
        if (!cmdTemplate.includes(placeholder)) continue;

        let matchedValue = '';

        // Type-based matching
        if (placeholder === '3000') {
            const match = candidates.find(c => /^\d{2,5}$/.test(c) && !used.has(c));
            if (match) matchedValue = match;
        } else if (placeholder === 'google.com') {
            const match = candidates.find(c => (c.includes('.') || c === 'localhost') && !c.includes('.txt') && !c.includes('.js') && !c.includes('.py') && !used.has(c));
            if (match) matchedValue = match;
        } else if (placeholder === 'archive.tar.gz' || placeholder === 'archive.zip') {
            const match = candidates.find(c => (c.endsWith('.tar.gz') || c.endsWith('.zip') || c.endsWith('.tgz') || c.endsWith('.tar')) && !used.has(c));
            if (match) matchedValue = match;
        } else if (placeholder === 'file.txt' || placeholder === 'file_name') {
            const match = candidates.find(c => c.includes('.') && !used.has(c));
            if (match) matchedValue = match;
        }

        // Sequential fallback if no specific shape matched
        if (!matchedValue) {
            const match = candidates.find(c => !used.has(c));
            if (match) matchedValue = match;
        }

        if (matchedValue) {
            result[placeholder] = matchedValue;
            used.add(matchedValue);
        }
    }

    return result;
}


function cleanAiSuggestedCommand(cmd: string): string {
    let cleaned = cmd.trim();
    
    // 1. Remove markdown code blocks if they wrap the command
    cleaned = cleaned.replace(/```[a-z]*\n?/gi, '');
    cleaned = cleaned.replace(/```/g, '');
    
    // 2. Remove wrapping quotes (single quotes, double quotes, backticks)
    cleaned = cleaned.replace(/^[`'"\s]+|[`'"\s]+$/g, '');

    // 3. Remove leading shell prompts if the model prefixed them (e.g. "$ ls" or "bash$ ls" or "C:\> dir")
    cleaned = cleaned.replace(/^(\$\s+|bash-\d\.\d\$\s+|bash\$\s+|>\s+|C:\\>\s+|#\s+)/i, '');

    // 4. If it contains multiple lines, and the first line contains explanation/labels, try to extract the actual command.
    const lines = cleaned.split('\n');
    if (lines.length > 1) {
        const firstLine = lines[0].trim().toLowerCase();
        if (['bash', 'sh', 'shell', 'command', 'command:', 'powershell', 'ps'].includes(firstLine)) {
            cleaned = lines.slice(1).join('\n').trim();
        }
    }
    
    // Trim again and remove wrapping quotes again in case they were inside the code block
    cleaned = cleaned.trim();
    cleaned = cleaned.replace(/^[`'"\s]+|[`'"\s]+$/g, '');

    return cleaned;
}


function explainCommandFlags(cmd: string): Array<{ placeholder: string; desc: string }> {
    const explanations: Array<{ placeholder: string; desc: string }> = [];
    const commonFlags: Record<string, string> = {
        '-type f': 'Search for files only',
        '-type d': 'Search for directories only',
        '-name': 'Match filenames using a pattern',
        '-mtime': 'Match files modified N days ago',
        '-size': 'Match files by size criteria',
        '-a': 'Include hidden or stopped items',
        '-l': 'Use detailed long-listing format',
        '-h': 'Format quantities in human-readable units (e.g., KB, MB, GB)',
        '-f': 'Follow/stream log outputs in real-time',
        '-czvf': 'Create gzipped tar archive verbosely',
        '-xzvf': 'Extract gzipped tar archive verbosely',
        '-R': 'Recursive execution (apply to subdirectories and their contents)',
        '-r': 'Recursive execution (apply to subdirectories and their contents)',
        '--force': 'Override confirmations or safeguards',
        '--soft': 'Undo commits keeping staged local changes intact',
        '--hard': 'Undo commits and discard all modifications completely',
        '--oneline': 'Print each log commit summary on a single line',
        '--graph': 'Draw text-based ASCII branch history graph'
    };

    for (const [flag, desc] of Object.entries(commonFlags)) {
        if (cmd.includes(flag)) {
            explanations.push({ placeholder: flag, desc });
        }
    }

    return explanations;
}



export const translateSshToSftp = (
  sshPath: string,
  username: string,
  homeDir: string | undefined,
  sftpHomeDir: string | undefined
) => {
  const sshHome = homeDir || getHomePrefix(username);
  const sftpHome = sftpHomeDir || sshHome;

  if (sshPath.startsWith(sshHome)) {
    let relative = sshPath.slice(sshHome.length).trim();
    if (!relative.startsWith('/')) {
      relative = '/' + relative;
    }
    const target = `${sftpHome}/${relative}`;
    return target.replace(/\/+/g, '/').replace(/(?!^\/)\/$/, '') || '/';
  }
  return sshPath;
};



interface LogicalPosition {
  logicalLineText: string;
  charIndex: number;
}

const getLogicalPosition = (term: any, absRow: number, col: number): LogicalPosition => {
  const buffer = term.buffer.active;
  if (absRow < 0 || absRow >= buffer.length) {
    return { logicalLineText: '', charIndex: 0 };
  }

  let startRow = absRow;
  while (startRow > 0) {
    const line = buffer.getLine(startRow);
    if (!line || !line.isWrapped) {
      break;
    }
    startRow--;
  }

  let currentRow = startRow;
  let fullText = '';
  let charIndexOffset = 0;

  while (currentRow < buffer.length) {
    const line = buffer.getLine(currentRow);
    if (!line) break;
    if (currentRow > startRow && !line.isWrapped) {
      break;
    }

    const physicalLineText = line.translateToString(false);
    
    if (currentRow < absRow) {
      charIndexOffset += physicalLineText.length;
    }
    
    fullText += physicalLineText;
    currentRow++;
  }

  const trimmedText = fullText.trimEnd();
  const charIndex = Math.min(charIndexOffset + col, trimmedText.length);

  return {
    logicalLineText: trimmedText,
    charIndex,
  };
};

const getFullLogicalLineText = (term: any, startRow: number): string => {
  const buffer = term.buffer.active;
  let currentRow = startRow;
  let fullText = '';
  while (currentRow < buffer.length) {
    const line = buffer.getLine(currentRow);
    if (!line) break;
    if (currentRow > startRow && !line.isWrapped) {
      break;
    }
    fullText += line.translateToString(false);
    currentRow++;
  }
  return fullText.trimEnd();
};

const findMatchingLogicalLine = (term: any, logicalLineText: string, expectedAbsRow: number): number => {
  if (!logicalLineText) return expectedAbsRow;
  const trimmed = logicalLineText.trim();
  if (!trimmed) return expectedAbsRow;

  const buffer = term.buffer.active;

  let expectedStartRow = expectedAbsRow;
  while (expectedStartRow > 0) {
    const line = buffer.getLine(expectedStartRow);
    if (!line || !line.isWrapped) {
      break;
    }
    expectedStartRow--;
  }

  if (getFullLogicalLineText(term, expectedStartRow) === logicalLineText) {
    return expectedStartRow;
  }

  const maxSearchRadius = 30;
  for (let r = 1; r <= maxSearchRadius; r++) {
    const upRow = expectedStartRow - r;
    const downRow = expectedStartRow + r;

    if (upRow >= 0) {
      const line = buffer.getLine(upRow);
      if (line && !line.isWrapped && getFullLogicalLineText(term, upRow) === logicalLineText) {
        return upRow;
      }
    }
    if (downRow < buffer.length) {
      const line = buffer.getLine(downRow);
      if (line && !line.isWrapped && getFullLogicalLineText(term, downRow) === logicalLineText) {
        return downRow;
      }
    }
  }

  for (let absRow = buffer.length - 1; absRow >= 0; absRow--) {
    const line = buffer.getLine(absRow);
    if (line && !line.isWrapped) {
      const fullText = getFullLogicalLineText(term, absRow);
      if (fullText === logicalLineText) {
        return absRow;
      }
    }
  }

  return expectedStartRow;
};

const resolveLogicalPosition = (term: any, logicalLineText: string, charIndex: number, expectedAbsRow: number): { absRow: number; col: number } => {
  const buffer = term.buffer.active;
  const startRow = findMatchingLogicalLine(term, logicalLineText, expectedAbsRow);

  let currentRow = startRow;
  let remainingChars = charIndex;

  while (currentRow < buffer.length) {
    const line = buffer.getLine(currentRow);
    if (!line) break;
    if (currentRow > startRow && !line.isWrapped) {
      break;
    }

    const physicalLineText = line.translateToString(false);
    if (remainingChars <= physicalLineText.length) {
      return {
        absRow: currentRow,
        col: remainingChars,
      };
    }

    remainingChars -= physicalLineText.length;
    currentRow++;
  }

  return {
    absRow: Math.max(startRow, currentRow - 1),
    col: remainingChars,
  };
};



const renderLayoutPreview = (layout: string) => {
  const baseClass = "w-10 h-7 rounded border border-slate-700/80 bg-slate-950/80 p-0.5 flex gap-0.5 shrink-0 transition-colors group-hover:border-[#00b857]";
  if (layout === 'single') {
    return (
      <div className={baseClass}>
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
      </div>
    );
  }
  if (layout === 'split-h') {
    return (
      <div className={baseClass}>
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
      </div>
    );
  }
  if (layout === 'split-v') {
    return (
      <div className={baseClass + " flex-col"}>
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
      </div>
    );
  }
  if (layout === 'grid-v' || layout === 'grid') {
    return (
      <div className={baseClass + " flex-col"}>
        <div className="flex-1 flex gap-0.5">
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        </div>
        <div className="flex-1 flex gap-0.5">
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        </div>
      </div>
    );
  }
  if (layout === 'grid-h') {
    return (
      <div className={baseClass}>
        <div className="flex-1 flex flex-col gap-0.5">
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        </div>
        <div className="flex-1 flex flex-col gap-0.5">
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        </div>
      </div>
    );
  }
  if (layout === 'three-col') {
    return (
      <div className={baseClass}>
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
      </div>
    );
  }
  if (layout === 'rows-3-1') {
    return (
      <div className={baseClass + " flex-col"}>
        <div className="flex-1 flex gap-0.5">
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        </div>
        <div className="h-2 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm animate-pulse" />
      </div>
    );
  }
  if (layout === 'rows-1-3') {
    return (
      <div className={baseClass + " flex-col"}>
        <div className="h-2 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm animate-pulse" />
        <div className="flex-1 flex gap-0.5">
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
          <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/30 rounded-sm" />
        </div>
      </div>
    );
  }
  return null;
};


const ReplayPlayerComponent = ({
    logs,
    onClose
}: {
    logs: Array<{ time: number; type: 'output'; data: string }>;
    onClose: () => void;
}) => {
    const replayContainerRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!replayContainerRef.current) return;
        replayContainerRef.current.innerHTML = '';
        const term = new Terminal({
            cols: 80,
            rows: 24,
            cursorBlink: true,
            cursorStyle: 'block',
            theme: {
                background: '#02090d',
                foreground: '#e2e8f0',
                cursor: '#00b857',
                selectionBackground: 'rgba(0, 184, 87, 0.3)',
            }
        });

        term.open(replayContainerRef.current);

        let isCancelled = false;
        let currentIndex = 0;

        const playNext = () => {
            if (isCancelled || currentIndex >= logs.length) return;
            const currentLog = logs[currentIndex];
            term.write(currentLog.data);

            currentIndex++;
            if (currentIndex < logs.length) {
                const nextLog = logs[currentIndex];
                const delay = Math.min(1500, Math.max(10, nextLog.time - currentLog.time));
                setTimeout(playNext, delay);
            }
        };

        playNext();

        return () => {
            isCancelled = true;
            term.dispose();
        };
    }, [logs]);

    return (
        <div className= "fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" >
        <div className="bg-[#01080c]/98 border border-[#00b857]/30 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col animate-scale-in text-left" >
            {/* Header */ }
            < div className = "px-5 py-4 border-b border-slate-800 bg-[#00121a] flex items-center justify-between" >
                <h4 className="text-[11px] font-black uppercase tracking-wider text-white flex items-center gap-1.5 font-mono" >
                    <span className="w-2 h-2 rounded-full bg-[#00b857] animate-pulse" />
                        Session Replay Player
                            </h4>
                            < button
    type = "button"
    onClick = { onClose }
    className = "p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
        >
        <X size={ 14 } />
            </button>
            </div>

    {/* Content */ }
    <div className="p-5 flex flex-col gap-3" >
        <div className="text-[10px] text-slate-400 font-sans" >
            Replaying recorded keystrokes and outputs with real - time delays(maximum 1.5s idle threshold).
          </div>
                < div
    ref = { replayContainerRef }
    className = "rounded-lg border border-slate-850 p-2.5 bg-[#02090d] font-mono text-[11px]"
        />
        </div>

    {/* Footer */ }
    <div className="px-5 py-3 border-t border-slate-800 bg-[#00121a] flex justify-end" >
        <button
            onClick={ onClose }
    className = "px-4 py-2 rounded-lg bg-[#00b857] hover:bg-emerald-600 text-slate-950 font-bold text-[10px] uppercase border-none cursor-pointer shadow-md"
        >
        Close Replay
            </button>
            </div>
            </div>
            </div>
  );
};


const WhiteboardCanvasComponent = ({
    paneId,
    drawColor,
    collabUsername,
    activeTabId
}: {
    paneId: string;
    drawColor: string;
    collabUsername: string;
    activeTabId: string;
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [isDrawing, setIsDrawing] = useState(false);
    const lastPos = useRef({ x: 0, y: 0 });

    useEffect(() => {
        let unlistenFn: (() => void) | null = null;

        listen<any>(`collab-msg:${activeTabId}`, (event) => {
            const msg = event.payload;
            if (msg.pane_id === paneId) {
                if (msg.type === 'draw') {
                    drawStroke(msg.x1, msg.y1, msg.x2, msg.y2, msg.color);
                } else if (msg.type === 'clear_draw') {
                    clearCanvas();
                }
            }
        }).then(fn => {
            unlistenFn = fn;
        });

        return () => {
            if (unlistenFn) {
                unlistenFn();
            }
        };
    }, [paneId, activeTabId]);

    const drawStroke = (x1: number, y1: number, x2: number, y2: number, color: string) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
    };

    const clearCanvas = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
    };

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.parentElement?.getBoundingClientRect();
        if (rect) {
            canvas.width = rect.width;
            canvas.height = rect.height;
        }
    }, []);

    const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        lastPos.current = { x, y };
        setIsDrawing(true);
    };

    const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (!isDrawing) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const x1 = lastPos.current.x;
        const y1 = lastPos.current.y;

        drawStroke(x1, y1, x, y, drawColor);

        invoke('send_collab_msg', {
            tabId: activeTabId,
            msg: {
                type: 'draw',
                pane_id: paneId,
                username: collabUsername,
                x1,
                y1,
                x2: x,
                y2: y,
                color: drawColor
            }
        }).catch(() => { });

        lastPos.current = { x, y };
    };

    const handleMouseUpOrLeave = () => {
        setIsDrawing(false);
    };

    return (
        <canvas
      ref= { canvasRef }
    onMouseDown = { handleMouseDown }
    onMouseMove = { handleMouseMove }
    onMouseUp = { handleMouseUpOrLeave }
    onMouseLeave = { handleMouseUpOrLeave }
    className = "absolute inset-0 w-full h-full pointer-events-auto z-20 cursor-pencil"
        />
  );
};


interface ChatMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  command?: string;
  placeholders?: string[];
  placeholderValues?: Record<string, string>;
  params?: Array<{ placeholder: string; desc: string }>;
  output?: string;
  timestamp: string;
}

const PaneAiAssistantComponent = ({ 
  paneId, 
  isWindowsLocal,
  aiPrompt,
  aiTrigger,
  includeHistory,
  setIncludeHistory,
  aiMode,
  setAiMode
}: { 
  paneId: string; 
  isWindowsLocal: boolean;
  aiPrompt: string;
  aiTrigger: number;
  includeHistory: boolean;
  setIncludeHistory: (val: boolean) => void;
  aiMode: 'command' | 'explain' | 'audit';
  setAiMode: (mode: 'command' | 'explain' | 'audit') => void;
}) => {
    const [promptText, setPromptText] = useState('');
    const [loading, setLoading] = useState(false);
    
    // Persistent messages history per pane
    const [messages, setMessages] = useState<ChatMessage[]>(() => {
        try {
            const stored = localStorage.getItem('filepilot_ai_chat_' + paneId);
            return stored ? JSON.parse(stored) : [];
        } catch {
            return [];
        }
    });

    useEffect(() => {
        localStorage.setItem('filepilot_ai_chat_' + paneId, JSON.stringify(messages));
    }, [messages, paneId]);

    const messagesEndRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, loading]);

    useEffect(() => {
        if (aiPrompt) {
            setPromptText(aiPrompt);
        }
    }, [aiPrompt]);

    const isFirstRun = useRef(true);
    useEffect(() => {
        if (isFirstRun.current) {
            isFirstRun.current = false;
            return;
        }
        if (aiPrompt && aiTrigger > 0) {
            handleGenerate(aiPrompt);
        }
    }, [aiTrigger]);

    const handleGenerate = async (overridePrompt?: string) => {
        const queryToUse = overridePrompt !== undefined ? overridePrompt : promptText;
        if (!queryToUse.trim()) return;

        // Add user query message
        const userMsg: ChatMessage = {
            id: crypto.randomUUID(),
            sender: 'user',
            text: queryToUse.trim(),
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        setMessages(prev => [...prev, userMsg]);
        setPromptText('');
        setLoading(true);

        // Short-term memory pronoun substitution
        let resolvedPrompt = queryToUse.trim();
        const lastTarget = localStorage.getItem('filepilot_ai_last_target_' + paneId);
        if (lastTarget) {
            resolvedPrompt = resolvedPrompt
                .replace(/\bit\b/gi, lastTarget)
                .replace(/\bthem\b/gi, lastTarget)
                .replace(/\bthis\b/gi, lastTarget)
                .replace(/\bthat\b/gi, lastTarget);
        }

        const provider = localStorage.getItem('filepilot_ai_provider') || 'inbuilt';
        const ollamaEndpoint = localStorage.getItem('filepilot_ai_ollama_endpoint') || 'http://localhost:11434';
        const ollamaModel = localStorage.getItem('filepilot_ai_ollama_model') || 'llama3';
        const geminiKey = localStorage.getItem('filepilot_ai_gemini_key') || '';
        const geminiModel = localStorage.getItem('filepilot_ai_gemini_model') || 'gemini-1.5-flash';

        let localParams: Array<{ placeholder: string; desc: string }> = [];
        let localOutput = '';
        let cmdOutput = '';

        try {
            let responseText = '';
            if (provider === 'ollama') {
                let ollamaPrompt = '';
                if (aiMode === 'explain') {
                    ollamaPrompt = `You are an expert system administrator. Help the user with their shell request. First, write a clear, concise explanation of how to achieve this (maximum 2-3 short sentences). Then, write the exact recommended command on a new line prefixing it with 'COMMAND: '. For example:
Use directory listing.
COMMAND: ls -la
User request: "${resolvedPrompt}"`;
                } else if (aiMode === 'audit') {
                    ollamaPrompt = `You are a security auditor. Inspect the user request for safety risks. Output a brief security analysis and precautions (maximum 2 short sentences). Then, output the recommended safe command on a new line prefixing it with 'COMMAND: '. For example:
Ensure path is safe before removal.
COMMAND: rm -rf ./tmp
User request: "${resolvedPrompt}"`;
                } else {
                    ollamaPrompt = `You are a terminal command assistant. Generate only the raw bash command (no markdown, no quotes, no explanation) for this user request: "${resolvedPrompt}"`;
                }

                const res = await fetch(`${ollamaEndpoint}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: ollamaModel,
                        prompt: ollamaPrompt,
                        stream: false
                    })
                });
                if (res.ok) {
                    const json = await res.json();
                    responseText = json.response.trim();
                } else {
                    throw new Error('Ollama failed');
                }
            } else if (provider === 'gemini') {
                if (!geminiKey) {
                    responseText = 'COMMAND: echo "Gemini API key is not configured in Settings."';
                } else {
                    let geminiPrompt = '';
                    if (aiMode === 'explain') {
                        geminiPrompt = `You are an expert system administrator. Help the user with their shell request. First, write a clear, concise explanation of how to achieve this (maximum 2-3 short sentences). Then, write the exact recommended command on a new line prefixing it with 'COMMAND: '. For example:
Use directory listing.
COMMAND: ls -la
User request: "${resolvedPrompt}"`;
                    } else if (aiMode === 'audit') {
                        geminiPrompt = `You are a security auditor. Inspect the user request for safety risks. Output a brief security analysis and precautions (maximum 2 short sentences). Then, output the recommended safe command on a new line prefixing it with 'COMMAND: '. For example:
Ensure path is safe before removal.
COMMAND: rm -rf ./tmp
User request: "${resolvedPrompt}"`;
                    } else {
                        geminiPrompt = `You are a terminal command assistant. Generate only the raw bash command (no markdown, no quotes, no explanation, no backticks) for this user request: "${resolvedPrompt}"`;
                    }

                    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            contents: [{
                                parts: [{
                                    text: geminiPrompt
                                }]
                            }]
                        })
                    });
                    if (res.ok) {
                        const json = await res.json();
                        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
                        responseText = rawText.trim();
                    } else {
                        throw new Error('Gemini API call failed');
                    }
                }
            } else {
                const semanticMatch = await semanticSearchCommands(resolvedPrompt);
                let rawCmd = '';
                if (semanticMatch) {
                    if (isWindowsLocal) {
                        rawCmd = translateToPowershell(semanticMatch.cmd).cmd;
                    } else {
                        rawCmd = semanticMatch.cmd;
                    }
                    if (semanticMatch.params) localParams = semanticMatch.params;
                    if (semanticMatch.exampleOutput) localOutput = semanticMatch.exampleOutput;
                } else {
                    const suggestion = smartOfflineSuggest(resolvedPrompt, isWindowsLocal);
                    rawCmd = suggestion.cmd;
                }

                if (aiMode === 'explain') {
                    responseText = `Offline Mode: Use the following command syntax to run this operation.\nCOMMAND: ${rawCmd}`;
                } else if (aiMode === 'audit') {
                    responseText = `Offline Security Audit: Verify user permissions and path spelling before running.\nCOMMAND: ${rawCmd}`;
                } else {
                    responseText = rawCmd;
                }
            }

            let parsedCmd = '';
            let textExplain = 'Here is the recommended terminal command:';

            if (aiMode === 'explain' || aiMode === 'audit') {
                if (responseText.includes('COMMAND:')) {
                    const parts = responseText.split('COMMAND:');
                    textExplain = parts[0].replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
                    parsedCmd = parts[1].replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
                } else {
                    const lines = responseText.split('\n').map(l => l.trim()).filter(Boolean);
                    if (lines.length > 1) {
                        parsedCmd = lines[lines.length - 1].replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
                        textExplain = lines.slice(0, -1).join('\n').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
                    } else {
                        parsedCmd = responseText.replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
                        textExplain = aiMode === 'explain'
                            ? 'Here is the recommended command:'
                            : 'Security audit complete. Here is the recommended command:';
                    }
                }
            } else {
                parsedCmd = responseText.replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
            }

            cmdOutput = cleanAiSuggestedCommand(parsedCmd);

            if (localParams.length === 0 && cmdOutput) {
                localParams = explainCommandFlags(cmdOutput);
            }

            // Parse placeholders and pre-populate them
            const placeholderKeywords = ['folder_name', 'file.txt', 'file_name', 'archive.tar.gz', 'archive.zip', 'container_name', 'branch_name', 'process_name', 'service_name', 'google.com', 'username', 'pattern', '3000'];
            const foundPlaceholders: string[] = [];
            const initialPlaceholderVals: Record<string, string> = {};
            const autoExtracted = autoExtractEntities(resolvedPrompt, cmdOutput);

            for (const placeholder of placeholderKeywords) {
                if (cmdOutput.includes(placeholder)) {
                    foundPlaceholders.push(placeholder);
                    initialPlaceholderVals[placeholder] = autoExtracted[placeholder] || placeholder;
                }
            }

            const aiMsg: ChatMessage = {
                id: crypto.randomUUID(),
                sender: 'ai',
                text: textExplain,
                command: cmdOutput,
                placeholders: foundPlaceholders,
                placeholderValues: initialPlaceholderVals,
                params: localParams,
                output: localOutput,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            };
            setMessages(prev => [...prev, aiMsg]);

            // Save to memory if matched
            if (cmdOutput.includes('mkdir -p ')) {
                const folder = cmdOutput.split('mkdir -p ').pop()?.trim()?.split(' ')?.shift();
                if (folder) localStorage.setItem('filepilot_ai_last_target_' + paneId, folder);
            } else if (cmdOutput.includes('New-Item -ItemType Directory')) {
                const folderMatch = cmdOutput.match(/-Path "([^"]+)"/) || cmdOutput.match(/-Path (\S+)/);
                if (folderMatch?.[1]) localStorage.setItem('filepilot_ai_last_target_' + paneId, folderMatch[1]);
            } else if (cmdOutput.includes('touch ')) {
                const file = cmdOutput.split('touch ').pop()?.trim()?.split(' ')?.shift();
                if (file) localStorage.setItem('filepilot_ai_last_target_' + paneId, file);
            } else if (cmdOutput.includes('git checkout -b ')) {
                const branch = cmdOutput.split('git checkout -b ').pop()?.trim()?.split(' ')?.shift();
                if (branch) localStorage.setItem('filepilot_ai_last_target_' + paneId, branch);
            } else if (cmdOutput.includes('git checkout ')) {
                const branch = cmdOutput.split('git checkout ').pop()?.trim()?.split(' ')?.shift();
                if (branch) localStorage.setItem('filepilot_ai_last_target_' + paneId, branch);
            }

        } catch (err: any) {
            const errorMsg: ChatMessage = {
                id: crypto.randomUUID(),
                sender: 'ai',
                text: `Generation failed: ${err.toString()}`,
                command: `echo "AI Generation Failed: ${err.toString()}"`,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            };
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            setLoading(false);
        }
    };

    const handleAction = (cmdText: string, execute: boolean) => {
        if (!cmdText) return;
        const payload = cmdText + (execute ? '\r' : '');
        const bytes = Array.from(new TextEncoder().encode(payload));
        invoke('write_ssh_input', { tabId: paneId, data: bytes }).catch((err) => {
            console.error("Direct pane run failed:", err);
        });
    };

    const updateMessagePlaceholder = (msgId: string, placeholder: string, value: string) => {
        setMessages(prev => prev.map(msg => {
            if (msg.id === msgId) {
                return {
                    ...msg,
                    placeholderValues: {
                        ...(msg.placeholderValues || {}),
                        [placeholder]: value
                    }
                };
            }
            return msg;
        }));
    };

    return (
        <div className="flex flex-col gap-3 h-full select-text min-h-0" >
            {/* Header Branding */}
            <div className="flex items-center justify-between pb-2 border-b border-brand-700/25 mb-0.5 select-none shrink-0">
                <div className="flex items-center gap-2">
                    {/* Animated Pulsing Gradient AI Orb */}
                    <div className="relative flex items-center justify-center w-7 h-7">
                        <div className="absolute inset-0 rounded-full bg-brand-500/20 animate-pulse blur-sm" />
                        <div className="absolute w-5 h-5 rounded-full bg-gradient-to-br from-brand-400 via-emerald-500 to-brand-600 animate-spin" style={{ animationDuration: '6s' }} />
                        <div className="absolute w-2.5 h-2.5 rounded-full bg-[#001e2b] border border-white/20 flex items-center justify-center shadow-inner">
                            <div className="w-1 h-1 rounded-full bg-brand-300 shadow-[0_0_6px_#00e660]" />
                        </div>
                    </div>
                    <div className="flex flex-col text-left">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-200">
                            FilePilot Shell AI Assistant
                        </span>
                        <span className="text-[7.5px] font-bold bg-gradient-to-r from-brand-400 to-brand-500 bg-clip-text text-transparent uppercase tracking-widest leading-none">
                            Interactive Session Workspace
                        </span>
                    </div>
                </div>
                {messages.length > 0 && (
                    <button
                        onClick={() => {
                            if (confirm("Clear chat history?")) {
                                setMessages([]);
                            }
                        }}
                        title="Clear history log"
                        className="px-2 py-1 bg-brand-700/10 hover:bg-red-950/20 border border-brand-700/40 hover:border-red-900/30 text-slate-400 hover:text-red-400 rounded-lg text-[8px] font-extrabold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1"
                    >
                        <Trash2 size={9} />
                        <span>Clear</span>
                    </button>
                )}
            </div>
            
            {/* AI Assistant Mode Switcher */}
            <div className="flex bg-[#001e2b]/80 border border-brand-700/20 p-1 rounded-xl gap-1 shrink-0 select-none">
                {[
                    { id: 'command' as const, label: 'Command', desc: 'Direct raw terminal command generator', icon: <TermIcon size={10} /> },
                    { id: 'explain' as const, label: 'Explain', desc: 'Detailed flag-by-flag shell explanation', icon: <Info size={10} /> },
                    { id: 'audit' as const, label: 'Audit', desc: 'Real-time security check & risk audit', icon: <Shield size={10} /> }
                ].map((mode) => {
                    const active = aiMode === mode.id;
                    return (
                        <button
                            key={mode.id}
                            type="button"
                            onClick={() => setAiMode(mode.id)}
                            title={mode.desc}
                            className={`flex-1 flex items-center justify-center gap-1.5 py-1 px-1 rounded-lg text-[8.5px] font-extrabold uppercase tracking-wide cursor-pointer transition-all border ${
                                active 
                                    ? 'bg-brand-500/15 text-brand-400 border-brand-500/30 shadow-[0_0_8px_rgba(0,184,87,0.1)]' 
                                    : 'bg-transparent text-slate-400 border-transparent hover:text-slate-350 hover:bg-brand-700/5'
                            }`}
                        >
                            {mode.icon}
                            <span>{mode.label}</span>
                        </button>
                    );
                })}
            </div>

            {/* Scrollable Conversation Stream */}
            <div className="flex-1 overflow-y-auto pr-1 space-y-4 scrollbar-thin scrollbar-thumb-brand-700/80 scrollbar-track-transparent min-h-0" style={{ contentVisibility: 'auto' }}>
                {messages.length === 0 && (
                    <div className="py-6 px-4 text-center space-y-5 animate-fade-in select-none">
                        <div className="max-w-[85%] mx-auto bg-brand-700/5 border border-brand-700/20 p-4 rounded-2xl space-y-2 shadow-[0_0_20px_rgba(0,184,87,0.02)]">
                            <Sparkles className="w-5 h-5 mx-auto text-brand-400/80 animate-pulse" />
                            <p className="text-[10px] text-slate-400 leading-relaxed font-medium">
                                Direct connection established. Ask me to construct shell commands, format directories, inspect connections, or automate diagnostic tasks.
                            </p>
                        </div>
                        
                        {/* Quick Chips suggestions */}
                        <div className="space-y-2 text-left">
                            <span className="text-[8px] font-extrabold text-slate-500 uppercase tracking-wider block mb-1 text-center">
                                Suggested Operations
                            </span>
                            <div className="flex flex-col gap-2 max-w-[90%] mx-auto">
                                {[
                                    { label: 'Show system resources', query: 'show cpu and memory load' },
                                    { label: 'Find large files (>100MB)', query: 'find files larger than 100MB' },
                                    { label: 'Inspect listening TCP ports', query: 'show all listening network ports' }
                                ].map((chip, idx) => (
                                    <button
                                        key={idx}
                                        type="button"
                                        onClick={() => {
                                            handleGenerate(chip.query);
                                        }}
                                        className="w-full text-left px-3.5 py-2 bg-brand-700/10 hover:bg-brand-700/30 border border-brand-700/30 hover:border-brand-500/30 rounded-xl text-[10px] text-brand-400 hover:text-brand-350 transition-all flex items-center gap-2 cursor-pointer font-medium hover:translate-x-0.5 transform"
                                    >
                                        <Send size={9} className="text-brand-400/50" />
                                        <span>{chip.label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {messages.map((msg) => {
                    if (msg.sender === 'user') {
                        return (
                            <div key={msg.id} className="flex gap-2 justify-end animate-fade-in text-left">
                                <div className="bg-[#001e2b]/90 border border-brand-500/15 rounded-2xl rounded-tr-none px-3.5 py-2.5 text-[10.5px] text-slate-200 font-medium max-w-[85%] shadow-sm shadow-brand-950/10 select-text leading-relaxed">
                                    {msg.text}
                                </div>
                            </div>
                        );
                    }

                    // Calculate display final command live for this message
                    let displayCmd = msg.command || '';
                    if (msg.placeholders && msg.placeholderValues) {
                        for (const [key, value] of Object.entries(msg.placeholderValues)) {
                            if (value.trim()) {
                                displayCmd = displayCmd.split(key).join(value.trim());
                            }
                        }
                    }

                    return (
                        <div key={msg.id} className="bg-[#02050b]/60 border border-brand-700/25 rounded-2xl p-3.5 shadow-[0_4px_30px_rgba(0,184,87,0.02)] space-y-3.5 animate-fade-in text-left">
                            {/* Card Header */}
                            <div className="flex items-center justify-between border-b border-brand-700/25 pb-2">
                                <div className="flex items-center gap-1.5">
                                    <Sparkles size={11} className="text-brand-400 animate-pulse" />
                                    <span className="text-[9px] font-bold uppercase tracking-widest bg-gradient-to-r from-brand-400 to-brand-500 bg-clip-text text-transparent">
                                        FilePilot Autopilot recommendation
                                    </span>
                                </div>
                                <span className="text-[7.5px] font-bold text-slate-500 tracking-wider font-mono">
                                    {msg.timestamp}
                                </span>
                            </div>

                            {/* Suggested Command Block */}
                            {msg.command && (
                                <div className="rounded-xl overflow-hidden border border-brand-700/40 bg-[#010307] select-all shadow-sm shadow-brand-950/10">
                                    <div className="flex items-center justify-between bg-[#02050b] px-3 py-1.5 border-b border-brand-700/35">
                                        <div className="flex items-center gap-1.5 text-[8.5px] font-bold font-mono text-brand-400">
                                            <FileCode size={10} className="text-brand-400" />
                                            <span>{isWindowsLocal ? 'POWERSHELL' : 'BASH'}</span>
                                        </div>
                                        <button
                                            onClick={() => {
                                                navigator.clipboard.writeText(displayCmd);
                                                alert('Copied suggestion to clipboard!');
                                            }}
                                            title="Copy command code"
                                            className="p-1 hover:bg-[#02050b] rounded-md text-slate-400 hover:text-slate-200 transition-colors border-none bg-transparent cursor-pointer inline-flex items-center justify-center"
                                        >
                                            <Copy size={10} />
                                        </button>
                                    </div>
                                    <pre className="p-3 font-mono text-brand-400 text-[10.5px] bg-[#010307] whitespace-pre-wrap max-h-24 overflow-y-auto leading-relaxed text-left scrollbar-thin scrollbar-thumb-brand-700/80 scrollbar-track-transparent">
                                        {displayCmd}
                                    </pre>
                                </div>
                            )}

                            {/* Placeholders Editor */}
                            {msg.placeholders && msg.placeholderValues && msg.placeholders.length > 0 && (
                                <div className="bg-[#02050b] border border-brand-700/30 p-2.5 rounded-xl flex flex-col gap-2 text-[9px]">
                                    <div className="text-[7.5px] text-brand-400/80 font-extrabold uppercase select-none tracking-wider">
                                        Configure Parameters:
                                    </div>
                                    {msg.placeholders.map(p => (
                                        <div key={p} className="flex items-center gap-2">
                                            <span className="text-slate-400 font-semibold font-mono lowercase shrink-0">
                                                {p.replace(/_/g, ' ')}:
                                            </span>
                                            <input
                                                type="text"
                                                value={msg.placeholderValues?.[p] || ''}
                                                onChange={(e) => updateMessagePlaceholder(msg.id, p, e.target.value)}
                                                className="flex-1 bg-[#010408] border border-brand-700/50 text-slate-200 px-2 py-1 rounded-lg text-[9px] focus:outline-none focus:border-brand-500/50 font-medium"
                                            />
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Parameter Breakdown */}
                            {msg.params && msg.params.length > 0 && (
                                <div className="bg-[#02050b] border border-brand-700/30 p-2.5 rounded-xl flex flex-col gap-1.5 text-[8.5px]">
                                    <div className="text-[7.5px] text-brand-400/90 font-extrabold uppercase select-none tracking-wider mb-0.5">
                                        Parameter breakdown
                                    </div>
                                    {msg.params.map((param, idx) => (
                                        <div key={idx} className="flex gap-1.5 items-start leading-normal text-left">
                                            <span className="text-brand-400 font-bold font-mono shrink-0">
                                                {param.placeholder}:
                                            </span>
                                            <span className="text-slate-350 font-medium">
                                                {param.desc}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Example Output */}
                            {msg.output && (
                                <div className="bg-[#02050b] border border-brand-700/30 p-2.5 rounded-xl flex flex-col gap-1.5 text-[8.5px] font-mono">
                                    <div className="text-[7.5px] text-brand-400/90 font-extrabold uppercase select-none tracking-wider mb-0.5">
                                        Example Output
                                    </div>
                                    <pre className="text-slate-400 text-[8.5px] whitespace-pre overflow-x-auto max-h-24 leading-snug bg-slate-900/10 p-2 rounded border border-brand-700/20 scrollbar-thin">
                                        {msg.output}
                                    </pre>
                                </div>
                            )}

                            {/* Action Buttons */}
                            <div className="flex gap-2 justify-end pt-1">
                                <button
                                    onClick={() => handleAction(displayCmd, false)}
                                    className="px-3 py-1.5 rounded-lg bg-[#02050b] border border-brand-700/40 hover:bg-[#030812] hover:border-brand-500/40 text-brand-400 hover:text-brand-300 cursor-pointer text-[9.5px] uppercase font-bold flex items-center gap-1.5 transition-all hover:scale-[1.02] active:scale-[0.98]"
                                >
                                    <FileCode size={10} />
                                    <span>Paste</span>
                                </button>
                                <button
                                    onClick={() => handleAction(displayCmd, true)}
                                    className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-brand-500 to-brand-600 hover:from-brand-400 hover:to-brand-500 text-white border-none cursor-pointer text-[9.5px] uppercase font-bold flex items-center gap-1.5 transition-all shadow-md shadow-brand-500/10 hover:scale-[1.02] active:scale-[0.98]"
                                >
                                    <Play size={10} />
                                    <span>Run</span>
                                </button>
                            </div>
                        </div>
                    );
                })}

                {loading && (
                    <AiThinkingSimulator prompt={promptText} />
                )}

                <div ref={messagesEndRef} />
            </div>

            {/* Bottom Input Area */}
            <div className="space-y-2 shrink-0">
                <div className="relative flex items-center bg-[#02050b]/90 border border-brand-700/40 rounded-xl p-1 px-2.5 focus-within:border-brand-500/50 focus-within:shadow-[0_0_15px_rgba(0,184,87,0.15)] transition-all duration-300">
                    <input
                        type="text"
                        placeholder="Ask FilePilot Shell assistant..."
                        value={promptText}
                        onChange={(e) => setPromptText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                if (e.ctrlKey) {
                                    e.preventDefault();
                                    // Run the last recommendation if ctrl+enter is pressed with empty text
                                    const lastAiMsg = [...messages].reverse().find(m => m.sender === 'ai' && m.command);
                                    if (lastAiMsg) {
                                        let finalC = lastAiMsg.command || '';
                                        if (lastAiMsg.placeholders && lastAiMsg.placeholderValues) {
                                            for (const [key, value] of Object.entries(lastAiMsg.placeholderValues)) {
                                                if (value.trim()) {
                                                    finalC = finalC.split(key).join(value.trim());
                                                }
                                            }
                                        }
                                        handleAction(finalC, e.shiftKey ? false : true);
                                    }
                                } else {
                                    handleGenerate();
                                }
                            }
                        }}
                        className="flex-1 bg-transparent text-slate-100 text-xs focus:outline-none font-medium pr-8"
                    />
                    <button
                        onClick={() => handleGenerate()}
                        disabled={loading}
                        className="absolute right-1 px-2.5 py-1 rounded-lg bg-gradient-to-br from-brand-500 to-brand-600 hover:from-brand-400 hover:to-brand-500 text-white border-none cursor-pointer flex items-center justify-center disabled:opacity-50 transition-all hover:scale-105 active:scale-95 shrink-0 shadow-md shadow-brand-500/10"
                    >
                        {loading ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                    </button>
                </div>

                <div className="flex items-center gap-1.5 px-0.5 select-none justify-between">
                    <label className="flex items-center gap-2 cursor-pointer group">
                        <input
                            type="checkbox"
                            checked={includeHistory}
                            onChange={(e) => setIncludeHistory(e.target.checked)}
                            className="rounded border-brand-700/50 text-brand-500 focus:ring-brand-500/30 bg-[#010307] h-3.5 w-3.5 cursor-pointer accent-brand-500"
                        />
                        <span className="text-[8.5px] font-bold text-slate-500 group-hover:text-slate-400 uppercase tracking-widest transition-colors">
                            Include Context History (50 lines)
                        </span>
                    </label>
                </div>
            </div>
        </div>
    );
};

const AiThinkingSimulator = ({ prompt }: { prompt: string }) => {
    const [spinnerIdx, setSpinnerIdx] = useState(0);
    const [dots, setDots] = useState('');
    const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

    useEffect(() => {
        const interval = setInterval(() => {
            setSpinnerIdx(prev => (prev + 1) % spinnerFrames.length);
        }, 80);
        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        const interval = setInterval(() => {
            setDots(prev => prev.length >= 3 ? '' : prev + '.');
        }, 400);
        return () => clearInterval(interval);
    }, []);

    const cleanPrompt = prompt ? (prompt.length > 30 ? prompt.slice(0, 27) + '...' : prompt) : '';

    return (
        <div className="p-3.5 rounded-xl bg-[#02050b]/90 backdrop-blur-md border border-brand-500/20 text-left font-mono text-[10px] text-brand-400 select-none shadow-[0_0_20px_rgba(0,184,87,0.06)] transition-all animate-fade-in flex flex-col gap-1.5">
            <div className="flex items-center justify-between border-b border-brand-700/20 pb-1.5 mb-1">
                <div className="flex items-center gap-1.5 text-slate-350 font-sans font-bold">
                    <Brain size={12} className="animate-pulse text-brand-400 shrink-0" />
                    <span>FilePilot Shell AI thinking{dots}</span>
                </div>
                <span className="text-brand-500/80 font-bold">[{spinnerFrames[spinnerIdx]}]</span>
            </div>
            <div className="text-brand-400/85">
                <span className="text-[#00b857] font-bold mr-1.5">$</span>
                autopilot --prompt "{cleanPrompt}"
            </div>
        </div>
    );
};


function parseAssistantResponse(text: string): { text: string; command?: string } {
    const commandMarker = 'COMMAND:';
    if (text.includes(commandMarker)) {
        const parts = text.split(commandMarker);
        const explanation = parts[0].replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
        const command = parts[1].replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
        return { text: explanation || 'Here is the recommended command:', command };
    }

    // Check for markdown code blocks
    const codeBlockRegex = /```(?:[a-z]*)\n([\s\S]*?)```/i;
    const match = text.match(codeBlockRegex);
    if (match) {
        const command = match[1].trim();
        const explanation = text.replace(codeBlockRegex, '').trim();
        return { text: explanation || 'Here is the recommended command:', command };
    }

    // If it looks like a single line command and has no explanation
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 1 && (text.startsWith('git ') || text.startsWith('ls ') || text.startsWith('cd ') || text.startsWith('docker ') || text.startsWith('npm ') || text.startsWith('mkdir ') || text.startsWith('rm ') || text.startsWith('echo ') || text.startsWith('cat '))) {
        return { text: 'Here is the recommended command:', command: text.trim() };
    }

    // Default: just text explanation
    return { text: text.trim() };
}

const constructSystemPrompt = (resolvedPrompt: string, history: ChatMessage[]) => {
    if (history.length === 0) {
        return `You are a terminal command assistant. Respond to the user's query. If you recommend a shell command, first provide a brief explanation (1-2 sentences), and then output the recommended command on a new line prefixing it with 'COMMAND: '. For example:
Use directory listing.
COMMAND: ls -la

User request: "${resolvedPrompt}"`;
    }

    let prompt = `You are a terminal command assistant helping the user at their shell prompt.
Provide a brief, concise explanation (1-2 sentences), followed by the recommended command on a new line starting with 'COMMAND: '.
If no shell command is needed, just answer the question and do not output a command.

Here is the conversation history:
`;
    for (const msg of history) {
        if (msg.sender === 'user') {
            prompt += `User: ${msg.text}\n`;
        } else {
            prompt += `Assistant: ${msg.text}\n`;
            if (msg.command) {
                prompt += `COMMAND: ${msg.command}\n`;
            }
        }
    }
    prompt += `User: ${resolvedPrompt}\nAssistant:`;
    return prompt;
};

const CursorAiAssistantComponent = ({ paneId, isWindowsLocal, onClose }: { paneId: string; isWindowsLocal: boolean; onClose: () => void }) => {
    const [messages, setMessages] = useState<ChatMessage[]>(() => {
        try {
            const stored = localStorage.getItem('filepilot_cursor_ai_chat_' + paneId);
            return stored ? JSON.parse(stored) : [];
        } catch {
            return [];
        }
    });
    const [promptText, setPromptText] = useState('');
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        localStorage.setItem('filepilot_cursor_ai_chat_' + paneId, JSON.stringify(messages));
    }, [messages, paneId]);

    const messagesEndRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, loading]);

    const updateMessagePlaceholder = (msgId: string, placeholder: string, value: string) => {
        setMessages(prev => prev.map(msg => {
            if (msg.id === msgId) {
                return {
                    ...msg,
                    placeholderValues: {
                        ...(msg.placeholderValues || {}),
                        [placeholder]: value
                    }
                };
            }
            return msg;
        }));
    };

    const handleRun = (msg: ChatMessage) => {
        let finalCmd = msg.command || '';
        if (msg.command && msg.placeholderValues) {
            for (const [key, value] of Object.entries(msg.placeholderValues)) {
                if (value.trim()) {
                    finalCmd = finalCmd.split(key).join(value.trim());
                }
            }
        }
        if (!finalCmd) return;
        const payload = finalCmd + '\r';
        const bytes = Array.from(new TextEncoder().encode(payload));
        invoke('write_ssh_input', { tabId: paneId, data: bytes }).catch((err) => {
            console.error("Direct run failed:", err);
        });
        onClose();
    };

    const handleCopy = (msg: ChatMessage) => {
        let finalCmd = msg.command || '';
        if (msg.command && msg.placeholderValues) {
            for (const [key, value] of Object.entries(msg.placeholderValues)) {
                if (value.trim()) {
                    finalCmd = finalCmd.split(key).join(value.trim());
                }
            }
        }
        if (!finalCmd) return;
        navigator.clipboard.writeText(finalCmd);
        alert('Copied!');
    };

    const handleGenerate = async (overridePrompt?: string) => {
        const queryToUse = overridePrompt !== undefined ? overridePrompt : promptText;
        if (!queryToUse.trim()) return;

        // Add user query message
        const userMsg: ChatMessage = {
            id: crypto.randomUUID(),
            sender: 'user',
            text: queryToUse.trim(),
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        setMessages(prev => [...prev, userMsg]);
        setPromptText('');
        setLoading(true);

        // Short-term memory pronoun substitution
        let resolvedPrompt = queryToUse.trim();
        const lastTarget = localStorage.getItem('filepilot_ai_last_target_' + paneId);
        if (lastTarget) {
            resolvedPrompt = resolvedPrompt
                .replace(/\bit\b/gi, lastTarget)
                .replace(/\bthem\b/gi, lastTarget)
                .replace(/\bthis\b/gi, lastTarget)
                .replace(/\bthat\b/gi, lastTarget);
        }

        const provider = localStorage.getItem('filepilot_ai_provider') || 'inbuilt';
        const ollamaEndpoint = localStorage.getItem('filepilot_ai_ollama_endpoint') || 'http://localhost:11434';
        const ollamaModel = localStorage.getItem('filepilot_ai_ollama_model') || 'llama3';
        const geminiKey = localStorage.getItem('filepilot_ai_gemini_key') || '';
        const geminiModel = localStorage.getItem('filepilot_ai_gemini_model') || 'gemini-1.5-flash';

        let localParams: Array<{ placeholder: string; desc: string }> = [];
        let localOutput = '';

        try {
            let responseText = '';
            if (provider === 'ollama') {
                const prompt = constructSystemPrompt(resolvedPrompt, messages);
                const res = await fetch(`${ollamaEndpoint}/api/generate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: ollamaModel,
                        prompt: prompt,
                        stream: false
                    })
                });
                if (res.ok) {
                    const json = await res.json();
                    responseText = json.response.trim();
                } else {
                    throw new Error('Ollama failed');
                }
            } else if (provider === 'gemini') {
                if (!geminiKey) {
                    responseText = 'COMMAND: echo "Gemini API key is not configured in Settings."';
                } else {
                    const prompt = constructSystemPrompt(resolvedPrompt, messages);
                    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            contents: [{
                                parts: [{
                                    text: prompt
                                }]
                            }]
                        })
                    });
                    if (res.ok) {
                        const json = await res.json();
                        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
                        responseText = rawText.trim();
                    } else {
                        throw new Error('Gemini API call failed');
                    }
                }
            } else {
                const semanticMatch = await semanticSearchCommands(resolvedPrompt);
                let rawCmd = '';
                if (semanticMatch) {
                    if (isWindowsLocal) {
                        rawCmd = translateToPowershell(semanticMatch.cmd).cmd;
                    } else {
                        rawCmd = semanticMatch.cmd;
                    }
                    if (semanticMatch.params) localParams = semanticMatch.params;
                    if (semanticMatch.exampleOutput) localOutput = semanticMatch.exampleOutput;
                } else {
                    const suggestion = smartOfflineSuggest(resolvedPrompt, isWindowsLocal);
                    rawCmd = suggestion.cmd;
                }
                responseText = `Offline recommendation:\nCOMMAND: ${rawCmd}`;
            }

            // Parse response
            const parsed = parseAssistantResponse(responseText);
            const cmdOutputCleaned = parsed.command ? cleanAiSuggestedCommand(parsed.command) : undefined;

            if (cmdOutputCleaned && localParams.length === 0) {
                localParams = explainCommandFlags(cmdOutputCleaned);
            }

            // Parse placeholders
            const placeholderKeywords = ['folder_name', 'file.txt', 'file_name', 'archive.tar.gz', 'archive.zip', 'container_name', 'branch_name', 'process_name', 'service_name', 'google.com', 'username', 'pattern', '3000'];
            const foundPlaceholders: string[] = [];
            const initialPlaceholderVals: Record<string, string> = {};
            if (cmdOutputCleaned) {
                const autoExtracted = autoExtractEntities(resolvedPrompt, cmdOutputCleaned);
                for (const placeholder of placeholderKeywords) {
                    if (cmdOutputCleaned.includes(placeholder)) {
                        foundPlaceholders.push(placeholder);
                        initialPlaceholderVals[placeholder] = autoExtracted[placeholder] || placeholder;
                    }
                }
            }

            const aiMsg: ChatMessage = {
                id: crypto.randomUUID(),
                sender: 'ai',
                text: parsed.text,
                command: cmdOutputCleaned,
                placeholders: foundPlaceholders,
                placeholderValues: initialPlaceholderVals,
                params: localParams,
                output: localOutput,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            };

            setMessages(prev => [...prev, aiMsg]);

            // Save to memory if matched
            if (cmdOutputCleaned) {
                if (cmdOutputCleaned.includes('mkdir -p ')) {
                    const folder = cmdOutputCleaned.split('mkdir -p ').pop()?.trim()?.split(' ')?.shift();
                    if (folder) localStorage.setItem('filepilot_ai_last_target_' + paneId, folder);
                } else if (cmdOutputCleaned.includes('New-Item -ItemType Directory')) {
                    const folderMatch = cmdOutputCleaned.match(/-Path "([^"]+)"/) || cmdOutputCleaned.match(/-Path (\S+)/);
                    if (folderMatch?.[1]) localStorage.setItem('filepilot_ai_last_target_' + paneId, folderMatch[1]);
                } else if (cmdOutputCleaned.includes('touch ')) {
                    const file = cmdOutputCleaned.split('touch ').pop()?.trim()?.split(' ')?.shift();
                    if (file) localStorage.setItem('filepilot_ai_last_target_' + paneId, file);
                } else if (cmdOutputCleaned.includes('git checkout -b ')) {
                    const branch = cmdOutputCleaned.split('git checkout -b ').pop()?.trim()?.split(' ')?.shift();
                    if (branch) localStorage.setItem('filepilot_ai_last_target_' + paneId, branch);
                } else if (cmdOutputCleaned.includes('git checkout ')) {
                    const branch = cmdOutputCleaned.split('git checkout ').pop()?.trim()?.split(' ')?.shift();
                    if (branch) localStorage.setItem('filepilot_ai_last_target_' + paneId, branch);
                }
            }
        } catch (err: any) {
            const errorMsg: ChatMessage = {
                id: crypto.randomUUID(),
                sender: 'ai',
                text: `Generation failed: ${err.toString()}`,
                command: `echo "AI Generation Failed: ${err.toString()}"`,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            };
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="flex flex-col gap-3 min-h-0">
            {/* Header info / Clear Chat */}
            {messages.length > 0 && (
                <div className="flex justify-between items-center text-[9.5px] select-none text-slate-500 font-bold font-mono">
                    <span>Chat Log ({messages.length} messages)</span>
                    <button
                        onClick={() => {
                            if (confirm('Clear chat history?')) {
                                setMessages([]);
                            }
                        }}
                        className="flex items-center gap-1 text-slate-505 hover:text-red-400 transition-colors border-none bg-transparent cursor-pointer"
                    >
                        <Trash2 size={10} />
                        <span>Clear</span>
                    </button>
                </div>
            )}

            {/* Scrollable Conversation Stream */}
            <div className="max-h-[220px] overflow-y-auto flex flex-col gap-3 pr-1 scrollbar-thin scrollbar-thumb-brand-700/80 scrollbar-track-transparent min-h-0">
                {messages.length === 0 && (
                    <div className="py-2 text-center text-slate-400 select-none">
                        <p className="text-[10px] leading-relaxed">
                            No active messages. Try typing a query below to get command suggestions or terminal help.
                        </p>
                    </div>
                )}

                {messages.map((msg) => {
                    const isUser = msg.sender === 'user';
                    return (
                        <div
                            key={msg.id}
                            className={`flex flex-col max-w-[90%] animate-fade-in ${
                                isUser ? 'self-end items-end' : 'self-start items-start'
                            }`}
                        >
                            {/* Timestamp / Sender Label */}
                            <span className="text-[7.5px] text-slate-500 font-bold mb-1 select-none font-mono">
                                {isUser ? 'YOU' : 'AI'} · {msg.timestamp}
                            </span>

                            {/* Message Bubble */}
                            <div
                                className={`text-[10px] rounded-2xl p-2.5 text-left border ${
                                    isUser
                                        ? 'bg-brand-500/10 border-brand-500/25 text-brand-100 rounded-tr-none'
                                        : 'bg-slate-900/60 border-slate-800 text-slate-350 rounded-tl-none shadow-[0_4px_20px_rgba(0,184,87,0.02)]'
                                }`}
                            >
                                <p className="whitespace-pre-wrap leading-relaxed font-medium">{msg.text}</p>

                                {/* Command Area if recommended */}
                                {msg.command && (
                                    <div className="mt-2.5 space-y-2.5">
                                        {/* Placeholders */}
                                        {msg.placeholders && msg.placeholders.length > 0 && (
                                            <div className="bg-[#02050b]/80 border border-brand-700/40 p-2 rounded-xl flex flex-col gap-1.5 text-[8.5px]">
                                                <div className="text-[7.5px] text-brand-400 font-extrabold uppercase select-none tracking-wider">
                                                    Configure Parameters:
                                                </div>
                                                {msg.placeholders.map((p) => (
                                                    <div key={p} className="flex items-center gap-1.5">
                                                        <span className="text-slate-400 font-medium font-mono lowercase">
                                                            {p.replace(/_/g, ' ')}:
                                                        </span>
                                                        <input
                                                            type="text"
                                                            value={msg.placeholderValues?.[p] || ''}
                                                            onChange={(e) =>
                                                                updateMessagePlaceholder(msg.id, p, e.target.value)
                                                            }
                                                            className="flex-1 bg-[#010408] border border-brand-700/50 text-slate-200 px-2 py-0.5 rounded-lg text-[8.5px] focus:outline-none focus:border-brand-500/50 font-medium"
                                                        />
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {/* Code Block */}
                                        {(() => {
                                            let finalCmd = msg.command || '';
                                            if (msg.command && msg.placeholderValues) {
                                                for (const [key, value] of Object.entries(msg.placeholderValues)) {
                                                    if (value.trim()) {
                                                        finalCmd = finalCmd.split(key).join(value.trim());
                                                    }
                                                }
                                            }
                                            return (
                                                <div className="rounded-xl overflow-hidden border border-brand-700/45 bg-[#010307] select-all shadow-md shadow-brand-950/25">
                                                    <div className="flex items-center justify-between bg-[#02050b] px-2.5 py-1 border-b border-brand-700/35">
                                                        <div className="flex items-center gap-1.5 text-[8px] font-bold font-mono text-brand-400">
                                                            <TermIcon size={8} className="text-brand-400 animate-pulse" />
                                                            <span>SUGGESTED COMMAND</span>
                                                        </div>
                                                        <button
                                                            onClick={() => handleCopy(msg)}
                                                            title="Copy command"
                                                            className="p-1 hover:bg-[#02050b] rounded-md text-slate-400 hover:text-slate-250 transition-colors border-none bg-transparent cursor-pointer inline-flex items-center justify-center"
                                                        >
                                                            <Copy size={9} />
                                                        </button>
                                                    </div>
                                                    <pre className="p-2.5 font-mono text-brand-400 text-[10px] bg-[#010307] whitespace-pre-wrap max-h-16 overflow-y-auto leading-relaxed text-left scrollbar-thin scrollbar-thumb-brand-700/80 scrollbar-track-transparent">
                                                        {finalCmd}
                                                    </pre>
                                                </div>
                                            );
                                        })()}

                                        {/* Actions */}
                                        <div className="flex gap-1.5 justify-end">
                                            <button
                                                onClick={() => handleCopy(msg)}
                                                className="px-2 py-1 rounded-lg bg-[#02050b] hover:bg-[#030812] text-slate-350 border border-brand-700/40 cursor-pointer text-[9px] uppercase font-bold flex items-center gap-1 transition-all hover:scale-[1.02] active:scale-[0.98]"
                                            >
                                                <Copy size={9} />
                                                <span>Copy</span>
                                            </button>
                                            <button
                                                onClick={() => handleRun(msg)}
                                                className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-brand-500 to-brand-600 hover:from-brand-400 hover:to-brand-500 text-white border-none cursor-pointer text-[9px] uppercase font-bold flex items-center gap-1 transition-all shadow-md shadow-brand-500/10 hover:scale-[1.02] active:scale-[0.98]"
                                            >
                                                <Play size={9} />
                                                <span>Run</span>
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}

                {/* Thinking Simulator as a message bubble from the AI during loading */}
                {loading && (
                    <div className="flex flex-col max-w-[90%] self-start items-start animate-fade-in">
                        <span className="text-[7.5px] text-slate-500 font-bold mb-1 select-none font-mono">
                            AI IS THINKING...
                        </span>
                        <div className="w-full">
                            <AiThinkingSimulator prompt={messages[messages.length - 1]?.text || ''} />
                        </div>
                    </div>
                )}

                <div ref={messagesEndRef} />
            </div>

            {/* Suggestions Chips (only when not loading and no messages are present) */}
            {!loading && messages.length === 0 && (
                <div className="flex flex-wrap gap-1.5 justify-start select-none">
                    {[
                        { label: 'list files', query: 'ls -la' },
                        { label: 'check status', query: 'git status' },
                        { label: 'open domains', query: 'cd domains' }
                    ].map((chip, idx) => (
                        <button
                            key={idx}
                            type="button"
                            onClick={() => {
                                setPromptText(chip.query);
                                handleGenerate(chip.query);
                            }}
                            className="px-2 py-0.5 bg-brand-700/10 hover:bg-brand-700/30 border border-brand-700/30 hover:border-brand-500/40 rounded-lg text-[9px] text-brand-400 hover:text-brand-350 transition-all cursor-pointer font-medium hover:scale-[1.03]"
                        >
                            {chip.label}
                        </button>
                    ))}
                </div>
            )}

            {/* Input Form */}
            <div className="relative flex items-center bg-[#02050b]/90 border border-brand-700/40 rounded-xl p-1 px-2.5 focus-within:border-brand-500/50 focus-within:shadow-[0_0_15px_rgba(0,184,87,0.15)] transition-all duration-300">
                <input
                    type="text"
                    placeholder="Ask Autopilot..."
                    value={promptText}
                    onChange={(e) => setPromptText(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            handleGenerate();
                        }
                    }}
                    className="flex-1 bg-transparent text-slate-100 text-xs focus:outline-none font-medium pr-8"
                />
                <button
                    onClick={() => handleGenerate()}
                    disabled={loading}
                    className="absolute right-1 px-2.5 py-1 rounded-lg bg-gradient-to-br from-brand-500 to-brand-600 hover:from-brand-400 hover:to-brand-500 text-white border-none cursor-pointer flex items-center justify-center disabled:opacity-50 transition-all hover:scale-105 active:scale-95 shrink-0 shadow-md shadow-brand-500/10"
                >
                    {loading ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                </button>
            </div>
        </div>
    );
};

export function SshTerminalPanel() {
    const terminalsRef = { current: globalTerminals };
    const lastConnectRequest = useConnectionStore((s) => s.lastConnectRequest);
    const [windowLabel, setWindowLabel] = useState('main');
    const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
    const draggedTabIdRef = useRef<string | null>(null);

    // Multi-tab state (initialized from module-level cache to persist connections)
    const [tabs, setTabsState] = useState<TerminalTab[]>(globalTabs);

    const safeFit = (pId: string) => {
        const session = terminalsRef.current[pId];
        if (session && session.term && session.term.element && session.term.element.getBoundingClientRect().width > 0) {
            try {
                session.fit.fit();
            } catch (err) {
                console.warn('Failed to fit terminal:', err);
            }
        }
    };
    const [activeTabId, setActiveTabIdState] = useState<string | null>(globalActiveTabId);

    const setTabs = (val: TerminalTab[] | ((prev: TerminalTab[]) => TerminalTab[])) => {
        setTabsState((prev) => {
            const next = typeof val === 'function' ? val(prev) : val;
            globalTabs = next;
            if (typeof window !== 'undefined') {
                localStorage.setItem('filepilot_terminal_tabs', JSON.stringify(next));
            }
            return next;
        });
    };

    useEffect(() => {
        if (typeof window !== 'undefined') {
            import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) => {
                const label = getCurrentWebviewWindow().label;
                setWindowLabel(label);
                
                const savedActive = localStorage.getItem(`active_tab_${label}`);
                if (savedActive) {
                    setActiveTabIdState(savedActive);
                }
            }).catch(() => {});
        }
    }, []);

    useEffect(() => {
        const handleStorageChange = (e: StorageEvent) => {
            if (e.key === 'filepilot_terminal_tabs' && e.newValue) {
                try {
                    const parsed = JSON.parse(e.newValue);
                    if (JSON.stringify(parsed) !== JSON.stringify(globalTabs)) {
                        setTabsState(parsed);
                        globalTabs = parsed;
                    }
                } catch {}
            }
        };
        window.addEventListener('storage', handleStorageChange);
        return () => window.removeEventListener('storage', handleStorageChange);
    }, []);

    useEffect(() => {
        if (windowLabel && windowLabel !== 'main') {
            const myTabs = tabs.filter(t => (t.windowLabel || 'main') === windowLabel);
            if (myTabs.length > 0 && !activeTabId) {
                setActiveTabId(myTabs[0].id);
            }
        }
    }, [tabs, windowLabel, activeTabId]);

    useEffect(() => {
        const myTabs = tabs.filter(t => (t.windowLabel || 'main') === windowLabel);
        if (windowLabel === 'main' && myTabs.length === 0) {
            handleAddTab();
        }
    }, [windowLabel, tabs]);

    const [isVoiceConnected, setIsVoiceConnected] = useState(false);
    const [isMuted, setIsMuted] = useState(false);
    const [voiceVolume, setVoiceVolume] = useState(80);
    const [showVoicePanel, setShowVoicePanel] = useState(false);
    const [speakingPeers, setSpeakingPeers] = useState<Record<string, boolean>>({});
    const [showLayoutPresets, setShowLayoutPresets] = useState(false);
    const [showPaneAiPanel, setShowPaneAiPanel] = useState<Record<string, boolean>>({});
    const [cursorCoords, setCursorCoords] = useState<Record<string, { col: number; row: number }>>({});
    const [showCursorAiPopover, setShowCursorAiPopover] = useState<Record<string, boolean>>({});
    const [bellPanes, setBellPanes] = useState<Record<string, boolean>>({});

    // Collaboration / Multiplayer states (moved to top to avoid used-before-declaration compiler error)
    const [teammateCursors, setTeammateCursors] = useState<Record<string, { col: number; row: number; absoluteRow?: number; logicalLineText?: string; charIndex?: number; username: string; systemName?: string; paneId?: string; lastUpdate: number }>>({});
    const [teammateSelections, setTeammateSelections] = useState<Record<string, { startX: number; startY: number; endX: number; endY: number; startLogicalLineText?: string; startCharIndex?: number; endLogicalLineText?: string; endCharIndex?: number; paneId: string; username: string; lastUpdate: number }>>({});
    const [autoFollow, _setAutoFollow] = useState(true);

    // New Terminal Features States
    const [_recordingStartTime, setRecordingStartTime] = useState<Record<string, number>>({});
    const [recordingLogs, setRecordingLogs] = useState<Record<string, Array<{ time: number; type: 'output'; data: string }>>>({});
    const [showReplayPaneId, setShowReplayPaneId] = useState<string | null>(null);

    const [drawMode, setDrawMode] = useState<Record<string, boolean>>({});
    const [drawColor, setDrawColor] = useState<Record<string, string>>({});

    const [includeHistory, setIncludeHistory] = useState<Record<string, boolean>>({});

    const [paneAiPrompts, setPaneAiPrompts] = useState<Record<string, string>>({});
    const [paneAiTriggers, setPaneAiTriggers] = useState<Record<string, number>>({});
    const [paneAiModes, setPaneAiModes] = useState<Record<string, 'command' | 'explain' | 'audit'>>({});

    // Real-time Chat States
    const [showChat, setShowChat] = useState(false);
    const [chatMessages, setChatMessages] = useState<Record<string, Array<{ sender: string; text: string; timestamp: number }>>>({});
    const [unreadChatCount, setUnreadChatCount] = useState<Record<string, number>>({});
    
    // Premium Collaboration dashboard UI/UX states
    const [hostPasscode, setHostPasscode] = useState('');
    const [joinAddress, setJoinAddress] = useState('');
    const [joinPasscode, setJoinPasscode] = useState('');
    const [isJoiningMode, setIsJoiningMode] = useState(false);
    const [collabCopied, setCollabCopied] = useState(false);

    // Real-time speaking audio levels are handled by the functional Web Audio API voice system below

    const voiceAutoConnectedRef = useRef<Record<string, boolean>>({});

    // Automatically enable voice chat when a collaborative session is connected
    useEffect(() => {
        const tab = tabs.find((t) => t.id === activeTabId);
        if (tab && (tab.isCollabHost || tab.isCollabGuest) && tab.connectionStatus === 'connected') {
            if (!voiceAutoConnectedRef.current[tab.id]) {
                setIsVoiceConnected(true);
                voiceAutoConnectedRef.current[tab.id] = true;
            }
        } else {
            setIsVoiceConnected(false);
        }
    }, [activeTabId, tabs]);

    const handleToggleRecord = (paneId: string) => {
        const active = !!isRecording[paneId];
        if (active) {
            // Stop and save
            const rec = recordingsRef.current[paneId];
            if (rec) {
                const session = terminalsRef.current[paneId];
                const cols = session?.term?.cols || 80;
                const rows = session?.term?.rows || 24;

                const header = JSON.stringify({
                    version: 2,
                    width: cols,
                    height: rows,
                    timestamp: Math.floor(rec.startTime / 1000),
                    title: "FilePilot Shell Session"
                });

                const lines = [header, ...rec.frames.map(f => JSON.stringify(f))].join('\n');

                const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                const tab = tabs.find(t => t.id === activeTabId);
                const name = tab ? tab.name.toLowerCase().replace(/\s+/g, '_') : 'session';
                a.download = `${name}_recording_${Date.now()}.cast`;
                a.click();
                URL.revokeObjectURL(url);
            }

            setIsRecording(prev => ({ ...prev, [paneId]: false }));
            delete recordingsRef.current[paneId];
        } else {
            // Start
            recordingsRef.current[paneId] = {
                startTime: Date.now(),
                frames: []
            };
            setIsRecording(prev => ({ ...prev, [paneId]: true }));
        }
    };

    const setActiveTabId = (val: string | null | ((prev: string | null) => string | null)) => {
        setActiveTabIdState((prev) => {
            const next = typeof val === 'function' ? val(prev) : val;
            globalActiveTabId = next;
            if (typeof window !== 'undefined' && windowLabel) {
                localStorage.setItem(`active_tab_${windowLabel}`, next || '');
            }
            return next;
        });
    };

    // Settings Drawer states (tied to the active tab values)
    const [sshHost, setSshHost] = useState('');
    const [sshPort, setSshPort] = useState('22');
    const [sshUser, setSshUser] = useState('root');
    const [sshPass, setSshPass] = useState('');
    const [showSettings, setShowSettings] = useState(false);

    const [isLocalEdit, setIsLocalEdit] = useState(false);
    const [terminalProtocol, setTerminalProtocol] = useState<'ssh' | 'telnet' | 'rlogin' | 'raw' | 'serial' | 'local'>('ssh');
    const [proxyType, setProxyType] = useState<'none' | 'socks5' | 'socks4' | 'http'>('none');
    const [proxyHost, setProxyHost] = useState('');
    const [proxyPort, setProxyPort] = useState('1080');

    const AVAILABLE_CIPHERS = ['aes256-gcm@openssh.com', 'aes128-gcm@openssh.com', 'aes256-ctr', 'aes192-ctr', 'aes128-ctr', 'aes256-cbc', 'aes128-cbc', '3des-cbc'];
    const AVAILABLE_KEX = ['curve25519-sha256', 'ecdh-sha2-nistp256', 'ecdh-sha2-nistp384', 'ecdh-sha2-nistp521', 'diffie-hellman-group-exchange-sha256', 'diffie-hellman-group14-sha1', 'diffie-hellman-group1-sha1'];
    const AVAILABLE_MACS = ['hmac-sha2-256-etm@openssh.com', 'hmac-sha2-512-etm@openssh.com', 'hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1', 'hmac-md5'];
    const AVAILABLE_HOSTKEYS = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa', 'ssh-dss'];

    const [overrideAlgos, setOverrideAlgos] = useState(false);
    const [selectedCiphers, setSelectedCiphers] = useState<string[]>(AVAILABLE_CIPHERS);
    const [selectedKex, setSelectedKex] = useState<string[]>(AVAILABLE_KEX);
    const [selectedMacs, setSelectedMacs] = useState<string[]>(AVAILABLE_MACS);
    const [selectedHostkeys, setSelectedHostkeys] = useState<string[]>(AVAILABLE_HOSTKEYS);

    const [serialPortsList, setSerialPortsList] = useState<string[]>([]);
    const [authMode, setAuthMode] = useState<'password' | 'keypair'>('password');
    const [forwardAgent, setForwardAgent] = useState(false);
    const [skipHostKey, setSkipHostKey] = useState(false);
    const [strongCiphers, setStrongCiphers] = useState(false);
    const [enableX11, setEnableX11] = useState(false);
    const [privateKey, setPrivateKey] = useState('');
    const [publicKey, setPublicKey] = useState('');
    const [privateKeyPassphrase, setPrivateKeyPassphrase] = useState('');
    const [keyInputType, setKeyInputType] = useState<'file' | 'text'>('file');
    const [publicKeyInputType, setPublicKeyInputType] = useState<'file' | 'text'>('file');
    const [privateKeyFilename, setPrivateKeyFilename] = useState('');
    const [publicKeyFilename, setPublicKeyFilename] = useState('');

    // Macro panel state
    const [showMacroPanel, setShowMacroPanel] = useState(true);

    // Collaboration / Multiplayer states
    const [showCollabModal, setShowCollabModal] = useState(false);
    const [showCollabMenu, setShowCollabMenu] = useState(false);
    const [collabUsername, setCollabUsername] = useState(() => {
        const saved = localStorage.getItem('filepilot_collab_username');
        return saved || `Dev #${Math.floor(100 + Math.random() * 900)}`;
    });
    const [collabError, setCollabError] = useState<string | null>(null);


    useEffect(() => {
        localStorage.setItem('filepilot_collab_username', collabUsername);
    }, [collabUsername]);

    useEffect(() => {
        const handleInsertCommand = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail && detail.command && activeTabIdRef.current) {
                const tab = tabsRef.current.find(t => t.id === activeTabIdRef.current);
                if (tab) {
                    const targetPaneId = tab.activePaneId || activeTabIdRef.current;
                    const session = terminalsRef.current[targetPaneId];
                    if (session && session.term) {
                        if (detail.execute) {
                            const bytes = Array.from(new TextEncoder().encode(detail.command + '\n'));
                            invoke('write_ssh_input', { tabId: targetPaneId, data: bytes }).catch(() => { });
                        } else {
                            session.term.write(detail.command);
                        }
                    }
                }
            }
        };

        const handleClearBuffer = () => {
            handleClear();
        };

        const handleSplitH = () => {
            handleAddNewSplit();
        };

        const handleSplitV = () => {
            splitPaneHorizontal();
        };

        const handleApplyGrid = () => {
            handleApplyLayoutPreset('grid');
        };

        const handleToggleVoice = () => {
            setShowVoicePanel(prev => !prev);
        };

        const handleToggleRecordingEvent = () => {
            if (activeTabIdRef.current) {
                const tab = tabsRef.current.find(t => t.id === activeTabIdRef.current);
                if (tab) {
                    const targetPaneId = tab.activePaneId || activeTabIdRef.current;
                    handleToggleRecord(targetPaneId);
                }
            }
        };

        window.addEventListener('insert-terminal-command', handleInsertCommand);
        window.addEventListener('clear-terminal-buffer', handleClearBuffer);
        window.addEventListener('split-pane-h', handleSplitH);
        window.addEventListener('split-pane-v', handleSplitV);
        window.addEventListener('apply-layout-grid', handleApplyGrid);
        window.addEventListener('toggle-voice-chat', handleToggleVoice);
        window.addEventListener('toggle-recording', handleToggleRecordingEvent);

        return () => {
            window.removeEventListener('insert-terminal-command', handleInsertCommand);
            window.removeEventListener('clear-terminal-buffer', handleClearBuffer);
            window.removeEventListener('split-pane-h', handleSplitH);
            window.removeEventListener('split-pane-v', handleSplitV);
            window.removeEventListener('apply-layout-grid', handleApplyGrid);
            window.removeEventListener('toggle-voice-chat', handleToggleVoice);
            window.removeEventListener('toggle-recording', handleToggleRecordingEvent);
        };
    }, []);

    const [collabPings, setCollabPings] = useState<Record<string, { col: number; row: number; id: string; color: string }>>({});

    const [isRecording, setIsRecording] = useState<Record<string, boolean>>({});
    const recordingsRef = useRef<Record<string, { startTime: number; frames: Array<[number, string, string]> }>>({});

    const recordStdoutFrame = (paneId: string, text: string) => {
        const rec = recordingsRef.current[paneId];
        if (!rec) return;
        const elapsed = (Date.now() - rec.startTime) / 1000;
        rec.frames.push([elapsed, 'o', text]);
    };

    const extractTerminalScrollback = (paneId: string, lineCount: number = 30): string => {
        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return '';
        const term = session.term;
        const buffer = term.buffer.active;
        let text = '';
        const startRow = Math.max(0, buffer.length - lineCount);
        for (let i = startRow; i < buffer.length; i++) {
            const line = buffer.getLine(i);
            if (line) {
                text += line.translateToString(true) + '\n';
            }
        }
        return text;
    };

    const handleToggleRecording = (paneId: string) => {
        const active = !isRecording[paneId];
        setIsRecording(prev => ({ ...prev, [paneId]: active }));
        if (active) {
            setRecordingStartTime(prev => ({ ...prev, [paneId]: Date.now() }));
            recordingLogsRef.current[paneId] = [];
        } else {
            const accumulated = recordingLogsRef.current[paneId] || [];
            setRecordingLogs(prev => ({ ...prev, [paneId]: accumulated }));
        }
    };

    const handleDiagnoseError = (paneId: string) => {
        const errorText = extractTerminalScrollback(paneId, 25);
        if (!errorText.trim()) return;

        const promptText = `Diagnose and fix the terminal output below. If there is an error, explain why it happened and provide the exact command to fix it. Keep explanations brief.\n\nTerminal Output:\n${errorText}`;

        setShowPaneAiPanel(prev => ({ ...prev, [paneId]: true }));
        setPaneAiPrompts(prev => ({ ...prev, [paneId]: promptText }));
        setPaneAiTriggers(prev => ({ ...prev, [paneId]: (prev[paneId] || 0) + 1 }));
    };

    const triggerLocalPing = (paneId: string, col: number, row: number, username: string) => {
        const colors = ['#f43f5e', '#ec4899', '#d946ef', '#a855f7', '#8b5cf6', '#6366f1', '#3b82f6', '#0ea5e9', '#06b6d4', '#14b8a6', '#10b981', '#22c55e'];
        const hash = username.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
        const pingColor = colors[hash % colors.length];

        const pingId = crypto.randomUUID();
        setCollabPings((prev) => ({
            ...prev,
            [paneId]: {
                col,
                row,
                id: pingId,
                color: pingColor,
            },
        }));

        setTimeout(() => {
            setCollabPings((prev) => {
                const copy = { ...prev };
                if (copy[paneId]?.id === pingId) {
                    delete copy[paneId];
                }
                return copy;
            });
        }, 3000);
    };

    // Keepalive state
    const [keepaliveInterval, setKeepaliveInterval] = useState(() => {
        const saved = localStorage.getItem('filepilot_ssh_keepalive');
        return saved ? parseInt(saved) || 30 : 30;
    });

    useEffect(() => {
        localStorage.setItem('filepilot_ssh_keepalive', keepaliveInterval.toString());
    }, [keepaliveInterval]);

    // Keepalive background pulse effect (silent space+backspace pulse)
    useEffect(() => {
        if (keepaliveInterval <= 0) return;
        const timer = setInterval(() => {
            tabs.forEach((tab) => {
                if (tab.connectionStatus === 'connected' && !tab.isLocal) {
                    invoke('write_ssh_input', { tabId: tab.id, data: [32, 127] }).catch(() => { });
                }
            });
        }, keepaliveInterval * 1000);
        return () => clearInterval(timer);
    }, [keepaliveInterval, tabs]);

    // Synchronize active SSH PTY tab/pane ID to global store for access by Macro Editors
    useEffect(() => {
        const tab = tabs.find((t) => t.id === activeTabId);
        const targetPaneId = tab?.activePaneId || activeTabId;
        useFileSystemStore.getState().setActiveSshTabId(targetPaneId);
    }, [activeTabId, tabs]);

    const termSettings = useTerminalSettingsStore((s) => s.settings);

    useEffect(() => {
        const themeConfig = TERMINAL_THEMES[termSettings.themeName] || TERMINAL_THEMES['slate-green'];
        Object.keys(terminalsRef.current).forEach((paneId) => {
            const term = terminalsRef.current[paneId]?.term;
            if (term) {
                try {
                    term.options.fontSize = termSettings.fontSize;
                    term.options.fontFamily = termSettings.fontFamily;
                    term.options.lineHeight = termSettings.lineHeight;
                    term.options.cursorStyle = termSettings.cursorStyle;
                    term.options.cursorBlink = termSettings.cursorBlink;
                    term.options.theme = {
                        background: themeConfig.background,
                        foreground: themeConfig.foreground,
                        cursor: themeConfig.cursor,
                        black: themeConfig.black,
                        red: themeConfig.red,
                        green: themeConfig.green,
                        yellow: themeConfig.yellow,
                        blue: themeConfig.blue,
                        magenta: themeConfig.magenta,
                        cyan: themeConfig.cyan,
                        white: themeConfig.white,
                    };

                    setTimeout(() => {
                        try {
                            safeFit(paneId);
                        } catch { }
                    }, 30);
                } catch (err) {
                    console.warn('Failed to dynamically apply xterm settings:', err);
                }
            }
        });
    }, [termSettings]);

    // Command typed history state
    const [commandHistory, setCommandHistory] = useState<HistoryItem[]>(() => {
        const saved = localStorage.getItem('filepilot_ssh_history');
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                return parsed.map((item: any) => {
                    if (typeof item === 'string') {
                        return { command: item, timestamp: Date.now() };
                    }
                    return item;
                });
            } catch {
                return [];
            }
        }
        return [];
    });

    const [sidebarTab, setSidebarTab] = useState<'macros' | 'history' | 'tunnels'>('macros');
    const [sidebarWidth, setSidebarWidth] = useState(224);

    // Pinned commands state (loaded and decrypted from local storage)
    const [pinnedCommands, setPinnedCommands] = useState<string[]>(() => {
        const saved = localStorage.getItem('filepilot_ssh_pinned');
        if (saved) {
            try {
                const parsed: string[] = JSON.parse(saved);
                return parsed.map((p) => decryptText(p)).filter(Boolean);
            } catch {
                return [];
            }
        }
        return [];
    });

    const togglePinCommand = (cmd: string) => {
        setPinnedCommands((prev) => {
            const updated = prev.includes(cmd) ? prev.filter((c) => c !== cmd) : [...prev, cmd];
            const encrypted = updated.map((c) => encryptText(c));
            localStorage.setItem('filepilot_ssh_pinned', JSON.stringify(encrypted));
            return updated;
        });
    };

    const [confirmCommand, setConfirmCommand] = useState<string | null>(null);
    const [macroContextMenu, setMacroContextMenu] = useState<{
        x: number;
        y: number;
        macro: MacroSnippet;
    } | null>(null);
    const [tabContextMenu, setTabContextMenu] = useState<{
        x: number;
        y: number;
        tab: TerminalTab;
    } | null>(null);

    useEffect(() => {
        const handleCloseMenu = () => {
            setMacroContextMenu(null);
            setTabContextMenu(null);
        };
        window.addEventListener('click', handleCloseMenu);
        return () => window.removeEventListener('click', handleCloseMenu);
    }, []);

    // Editing tab name state
    const [editingTabId, setEditingTabId] = useState<string | null>(null);
    const [editTabValue, setEditTabValue] = useState('');

    const connTriggerRef = useRef<Record<string, number>>({});
    const [connTrigger, setConnTrigger] = useState(0);

    const lastRequestIdRef = useRef<string | null>(null);

    // Auto-provision and connect tab on connection request changes
    useEffect(() => {
        if (lastConnectRequest && (
            lastConnectRequest.protocol.toLowerCase() === 'sftp' ||
            lastConnectRequest.protocol.toLowerCase() === 'ssh' ||
            lastConnectRequest.protocol.toLowerCase() === 'telnet' ||
            lastConnectRequest.protocol.toLowerCase() === 'rlogin' ||
            lastConnectRequest.protocol.toLowerCase() === 'raw' ||
            lastConnectRequest.protocol.toLowerCase() === 'serial' ||
            lastConnectRequest.protocol.toLowerCase() === 'local'
        )) {
            if (lastRequestIdRef.current === lastConnectRequest.requestId) return;
            lastRequestIdRef.current = lastConnectRequest.requestId || null;

            setTabs((prev) => {
                const tabId = crypto.randomUUID();
                const newTab: TerminalTab = {
                    id: tabId,
                    name: lastConnectRequest.protocol.toLowerCase() === 'serial'
                        ? `serial://${lastConnectRequest.host}`
                        : lastConnectRequest.protocol.toLowerCase() === 'local'
                            ? 'Local Shell'
                            : lastConnectRequest.protocol.toLowerCase() === 'telnet'
                                ? `telnet://${lastConnectRequest.host}:${lastConnectRequest.port || 23}`
                                : lastConnectRequest.protocol.toLowerCase() === 'rlogin'
                                    ? `rlogin://${lastConnectRequest.host}:${lastConnectRequest.port || 513}`
                                    : lastConnectRequest.protocol.toLowerCase() === 'raw'
                                        ? `raw://${lastConnectRequest.host}:${lastConnectRequest.port || 80}`
                                        : `${lastConnectRequest.username || 'root'}@${lastConnectRequest.host}`,
                    host: lastConnectRequest.host,
                    port: String(lastConnectRequest.port || (lastConnectRequest.protocol.toLowerCase() === 'telnet' ? 23 : lastConnectRequest.protocol.toLowerCase() === 'rlogin' ? 513 : lastConnectRequest.protocol.toLowerCase() === 'raw' ? 80 : 22)),
                    user: lastConnectRequest.username || 'root',
                    pass: lastConnectRequest.password || '',
                    connectionStatus: 'disconnected',
                    currentDir: '~',
                    layout: 'single',
                    panes: [tabId],
                    activePaneId: tabId,
                    protocol: lastConnectRequest.protocol.toLowerCase() === 'sftp' ? 'ssh' : lastConnectRequest.protocol.toLowerCase() as any,
                    options: lastConnectRequest.options || undefined,
                    type: 'terminal',
                };
                setActiveTabId(tabId);
                setShowSettings(false);
                const activeTabObj = prev.find(t => t.id === activeTabId);
                if (activeTabObj && activeTabObj.type === 'welcome') {
                    return prev.map(t => t.id === activeTabId ? newTab : t);
                }
                return [...prev, newTab];
            });
        } else if (tabs.length === 0) {
            // Spawn default Welcome tab if tabs are empty
            const tabId = crypto.randomUUID();
            const newTab: TerminalTab = {
                id: tabId,
                name: 'Welcome',
                host: '',
                port: '22',
                user: 'root',
                pass: '',
                connectionStatus: 'connected',
                currentDir: '~',
                layout: 'single',
                panes: [tabId],
                activePaneId: tabId,
                type: 'welcome',
            };
            setTabs([newTab]);
            setActiveTabId(tabId);
            setShowSettings(false);
        }
    }, [lastConnectRequest]);

    // Sync state helpers
    const updateTabStatus = (tabId: string, status: 'connected' | 'disconnected' | 'connecting') => {
        setTabs((prev) => {
            const updated = prev.map((t) => (t.id === tabId ? { ...t, connectionStatus: status } : t));
            if (status === 'connected') {
                const connectedTab = updated.find(t => t.id === tabId);
                if (connectedTab && !connectedTab.isLocal && connectedTab.type !== 'welcome' && connectedTab.type !== 'ssh-macro-editor') {
                    try {
                        const recentStr = localStorage.getItem('filepilot_recent_connections') || '[]';
                        const recents = JSON.parse(recentStr);
                        const filtered = recents.filter((r: any) => !(r.host === connectedTab.host && r.port === connectedTab.port && r.user === connectedTab.user && r.protocol === connectedTab.protocol));
                        const newRecent = {
                            name: connectedTab.name || `${connectedTab.user}@${connectedTab.host}`,
                            protocol: connectedTab.protocol || 'ssh',
                            host: connectedTab.host,
                            port: connectedTab.port,
                            user: connectedTab.user,
                            pass: connectedTab.pass,
                            options: connectedTab.options,
                            timestamp: Date.now()
                        };
                        const nextRecents = [newRecent, ...filtered].slice(0, 10);
                        localStorage.setItem('filepilot_recent_connections', JSON.stringify(nextRecents));
                    } catch (err) {
                        console.warn('Failed to save recent connection:', err);
                    }
                }
            }
            return updated;
        });
    };

    const updateTabDirectory = (tabId: string, dir: string, paneId?: string) => {
        setTabs((prev) =>
            prev.map((t) => {
                if (t.id === tabId) {
                    const updatedPaneDirs = {
                        ...(t.paneDirectories || {}),
                        [paneId || tabId]: dir,
                    };
                    return {
                        ...t,
                        currentDir: paneId === t.activePaneId || !paneId ? dir : t.currentDir,
                        paneDirectories: updatedPaneDirs,
                    };
                }
                return t;
            })
        );
    };

    // Autocomplete states
    const [suggestions, setSuggestions] = useState<CommandSuggestion[]>([]);
    const [activeIndex, setActiveIndex] = useState(0);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [cursorPos, setCursorPos] = useState({ top: 0, left: 0 });
    const [currentDirEntries, setCurrentDirEntries] = useState<CommandSuggestion[]>([]);

    const [pasteModalData, setPasteModalData] = useState<{ paneId: string; text: string } | null>(null);
    const [broadcastTabIds] = useState<Record<string, boolean>>({});
    const [, setActivityTabIds] = useState<Record<string, boolean>>({});

    // Presenter / Input Lock / Chat / Highlight collab features
    const [isPresenting, setIsPresenting] = useState(false);
    const [isFollowingPresenter, setIsFollowingPresenter] = useState(true);
    const [isInputsLocked, setIsInputsLocked] = useState(false);
    const [showTeammateCursors, setShowTeammateCursors] = useState(true);
    // Figma comments states
    const [commentsMode, setCommentsMode] = useState(false);
    const [comments, setComments] = useState<Record<string, Array<{ id: string; username: string; systemName: string; text: string; col: number; row: number; absoluteRow: number; logicalLineText?: string; charIndex?: number; selection?: { startX: number; startY: number; endX: number; endY: number; startLogicalLineText?: string; startCharIndex?: number; endLogicalLineText?: string; endCharIndex?: number }; timestamp: number }>>>({});
    const [activeCommentInput, setActiveCommentInput] = useState<{ paneId: string; col: number; row: number; absoluteRow: number; logicalLineText?: string; charIndex?: number; x: number; y: number; selection?: { startX: number; startY: number; endX: number; endY: number; startLogicalLineText?: string; startCharIndex?: number; endLogicalLineText?: string; endCharIndex?: number } } | null>(null);
    const [scrollNonce, setScrollNonce] = useState(0);
    const [activeCommentCardId, _setActiveCommentCardId] = useState<string | null>(null);
    const [highlightedLines, setHighlightedLines] = useState<Record<string, { username: string; timestamp: number }>>({});
    const [collabSystemName, setCollabSystemName] = useState('Personal PC');

    useEffect(() => {
        invoke<string>('get_system_name')
            .then((name) => {
                setCollabSystemName(name);
            })
            .catch((err) => {
                console.error("Failed to get system name:", err);
            });
    }, []);

    const isFollowingPresenterRef = useRef(isFollowingPresenter);
    useEffect(() => {
        isFollowingPresenterRef.current = isFollowingPresenter;
    }, [isFollowingPresenter]);

    // const lastSelectionUpdateRef = useRef<Record<string, number>>({});
    // const lastCursorUpdateRef = useRef<Record<string, number>>({});

    const isPresentingRef = useRef(isPresenting);
    useEffect(() => {
        isPresentingRef.current = isPresenting;
    }, [isPresenting]);

    const isInputsLockedRef = useRef(isInputsLocked);
    useEffect(() => {
        isInputsLockedRef.current = isInputsLocked;
    }, [isInputsLocked]);

    const collabSystemNameRef = useRef(collabSystemName);
    useEffect(() => {
        collabSystemNameRef.current = collabSystemName;
    }, [collabSystemName]);

    const collabUsernameRef = useRef(collabUsername);
    useEffect(() => {
        collabUsernameRef.current = collabUsername;
    }, [collabUsername]);

    const autoFollowRef = useRef(autoFollow);
    useEffect(() => {
        autoFollowRef.current = autoFollow;
    }, [autoFollow]);

    const isRecordingRef = useRef(isRecording);
    useEffect(() => {
        isRecordingRef.current = isRecording;
    }, [isRecording]);

    const recordingLogsRef = useRef<Record<string, Array<{ time: number; type: 'output'; data: string }>>>({});

    const activeListenersRef = useRef<Record<string, Array<() => void>>>({});
    const decodersRef = useRef<Record<string, TextDecoder>>({});

    const getDecoder = useCallback((paneId: string, encoding: string) => {
        const key = `${paneId}-${encoding}`;
        if (!decodersRef.current[key]) {
            try {
                decodersRef.current[key] = new TextDecoder(encoding, { fatal: false });
            } catch {
                decodersRef.current[key] = new TextDecoder('utf-8', { fatal: false });
            }
        }
        return decodersRef.current[key];
    }, []);

    const cleanupPaneListeners = useCallback((paneId: string) => {
        const list = activeListenersRef.current[paneId];
        if (list) {
            list.forEach((unlisten) => {
                try {
                    unlisten();
                } catch (e) {
                    console.warn('Failed to call unlisten:', e);
                }
            });
            activeListenersRef.current[paneId] = [];
        }

        // Clean up decoder for this pane
        Object.keys(decodersRef.current).forEach((key) => {
            if (key.startsWith(`${paneId}-`)) {
                delete decodersRef.current[key];
            }
        });
    }, []);

    interface ReconnectInfo {
        status: 'idle' | 'reconnecting' | 'failed';
        attempts: number;
        countdown: number;
        timerId?: any;
    }

    const [_reconnectState, setReconnectState] = useState<Record<string, ReconnectInfo>>({});
    const reconnectStateRef = useRef<Record<string, ReconnectInfo>>({});

    const [tofuHostKey, setTofuHostKey] = useState<{ host: string; fingerprint: string; paneId: string; tab: TerminalTab } | null>(null);
    const [mfaPrompt, setMfaPrompt] = useState<{ host: string; prompts: string[]; paneId: string; tab: TerminalTab } | null>(null);
    const [mfaCode, setMfaCode] = useState('');

    // Declare variables for hoisting / mutual references
    let triggerAutoReconnect: (paneId: string, tab: TerminalTab) => void;
    let performBackgroundReconnect: (paneId: string, tab: TerminalTab) => void;

    /*
    const handleCancelReconnect = useCallback((paneId: string) => {
        const state = reconnectStateRef.current[paneId];
        if (state?.timerId) {
            clearInterval(state.timerId);
        }
        setReconnectState((prev) => {
            const copy = { ...prev };
            delete copy[paneId];
            return copy;
        });
        delete reconnectStateRef.current[paneId];
    }, []);

    const handleDismissReconnect = useCallback((paneId: string) => {
        setReconnectState((prev) => {
            const copy = { ...prev };
            delete copy[paneId];
            return copy;
        });
        delete reconnectStateRef.current[paneId];
    }, []);
    */

    const setupCollabListeners = useCallback(async (paneId: string, tab: TerminalTab, term: Terminal) => {
        const activeTermSettings = useTerminalSettingsStore.getState().settings;
        updateTabStatus(tab.id, 'connected');
        term.writeln('\r\n\x1b[1;36mJoined Co-Terminal Session Successfully\x1b[0m');
        term.writeln('\x1b[90mMultiplayer Active. Cursors synced in real time.\x1b[0m\r\n');

        // Hook stdout and collab-cursor events from backend
        cleanupPaneListeners(paneId);
        const unlistenStdout = await listen<number[]>(`ssh-stdout:${paneId}`, (event) => {
            const bytes = event.payload;
            const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
            const decoded = decodeBytesToString(bytes, encoding);
            term.write(decoded);

            if (isRecordingRef.current[paneId]) {
                if (!recordingLogsRef.current[paneId]) {
                    recordingLogsRef.current[paneId] = [];
                }
                recordingLogsRef.current[paneId].push({ time: Date.now(), type: 'output', data: decoded });
            }

            if (tab.id !== activeTabIdRef.current) {
                setActivityTabIds(prev => ({ ...prev, [tab.id]: true }));
            }

            // Re-evaluate suggestions after terminal renders
            setTimeout(() => {
                updateSuggestionsListRef.current();
            }, 30);
        });

        const unlistenMsg = await listen<any>(`collab-msg:${tab.id}`, (event) => {
            const msg = event.payload;
            const targetPaneId = msg.pane_id || msg.paneId || tab.id;

            if (msg.type === 'cursor') {
                if (targetPaneId !== paneId) return;
                setTeammateCursors((prev) => ({
                    ...prev,
                    [msg.username]: {
                        col: msg.col,
                        row: msg.row,
                        username: msg.username,
                        lastUpdate: Date.now(),
                    },
                }));
            } else if (msg.type === 'layout') {
                setTabs((prev) =>
                    prev.map((t) => {
                        if (t.id === tab.id) {
                            return {
                                ...t,
                                layout: msg.layout,
                                panes: msg.panes,
                                activePaneId: msg.activePaneId,
                            };
                        }
                        return t;
                    })
                );
            } else if (msg.type === 'resize') {
                const targetTerm = terminalsRef.current[msg.pane_id]?.term;
                if (targetTerm) {
                    (targetTerm as any).isProgrammaticResizing = true;
                    targetTerm.resize(msg.cols, msg.rows);
                    (targetTerm as any).isProgrammaticResizing = false;
                }
            } else if (msg.type === 'ping') {
                if (targetPaneId !== paneId) return;
                triggerLocalPing(paneId, msg.col, msg.row, msg.username);
            } else if (msg.type === 'presenter_focus') {
                if (isFollowingPresenterRef.current) {
                    handlePaneFocus(msg.pane_id);
                }
            } else if (msg.type === 'presenter_mode') {
                if (msg.active && isFollowingPresenterRef.current && msg.presenter_pane_id) {
                    handlePaneFocus(msg.presenter_pane_id);
                }
            } else if (msg.type === 'input_lock') {
                setIsInputsLocked(msg.locked);
            } else if (msg.type === 'line_highlight') {
                if (targetPaneId !== paneId) return;
                const key = `${msg.pane_id}-${msg.row}`;
                setHighlightedLines((prev) => ({
                    ...prev,
                    [key]: { username: msg.username, timestamp: Date.now() },
                }));
                setTimeout(() => {
                    setHighlightedLines((prev) => {
                        const copy = { ...prev };
                        delete copy[key];
                        return copy;
                    });
                }, 5000);
            } else if (msg.type === 'new_comment') {
                if (targetPaneId !== paneId) return;
                setComments((prev) => ({
                    ...prev,
                    [msg.pane_id]: [
                        ...(prev[msg.pane_id] || []),
                        {
                            id: msg.id,
                            username: msg.username,
                            systemName: msg.system_name,
                            text: msg.text,
                            col: msg.col,
                            row: msg.row,
                            absoluteRow: msg.absolute_row,
                            timestamp: msg.timestamp,
                        },
                    ],
                }));
            } else if (msg.type === 'resolve_comment') {
                if (targetPaneId !== paneId) return;
                setComments((prev) => ({
                    ...prev,
                    [msg.pane_id]: (prev[msg.pane_id] || []).filter((c) => c.id !== msg.id),
                }));
            } else if (msg.type === 'selection') {
                if (targetPaneId !== paneId) return;
                if (msg.selection) {
                    setTeammateSelections((prev) => ({
                        ...prev,
                        [`${msg.paneId}-${msg.username}`]: {
                            startX: msg.selection.startX,
                            startY: msg.selection.startY,
                            endX: msg.selection.endX,
                            endY: msg.selection.endY,
                            startLogicalLineText: msg.selection.startLogicalLineText,
                            startCharIndex: msg.selection.startCharIndex,
                            endLogicalLineText: msg.selection.endLogicalLineText,
                            endCharIndex: msg.selection.endCharIndex,
                            paneId: msg.paneId,
                            username: msg.username,
                            lastUpdate: Date.now(),
                        }
                    }));
                } else {
                    setTeammateSelections((prev) => {
                        const copy = { ...prev };
                        delete copy[`${msg.paneId}-${msg.username}`];
                        return copy;
                    });
                }
            } else if (msg.type === 'clear_selection') {
                if (targetPaneId !== paneId) return;
                setTeammateSelections((prev) => {
                    const copy = { ...prev };
                    delete copy[`${msg.pane_id}-${msg.username}`];
                    return copy;
                });
            } else if (msg.type === 'voice_pcm') {
                if (msg.sender !== collabUsernameRef.current) {
                    playAudioChunk(msg.sender, msg.data, msg.sampleRate);
                    setSpeakingPeers((prev) => ({
                        ...prev,
                        [msg.sender]: true,
                    }));
                    if (speakingTimeoutRefs.current[msg.sender]) {
                        clearTimeout(speakingTimeoutRefs.current[msg.sender]);
                    }
                    speakingTimeoutRefs.current[msg.sender] = setTimeout(() => {
                        setSpeakingPeers((prev) => ({
                            ...prev,
                            [msg.sender]: false,
                        }));
                    }, 500);
                }
            }
        });

        const unlistenClosed = await listen<void>(`ssh-closed:${paneId}`, () => {
            updateTabStatus(tab.id, 'disconnected');
            term.writeln('\r\n\x1b[31mCollaboration Session disconnected.\x1b[0m');
            triggerAutoReconnect(paneId, tab);
        });

        if (!activeListenersRef.current[paneId]) {
            activeListenersRef.current[paneId] = [];
        }
        activeListenersRef.current[paneId].push(unlistenStdout, unlistenMsg, unlistenClosed);

        if (terminalsRef.current[paneId]) {
            terminalsRef.current[paneId].unlisten = () => {
                cleanupPaneListeners(paneId);
            };
        }
    }, []);

    const setupHostListeners = useCallback(async (paneId: string, tab: TerminalTab, term: Terminal) => {
        const activeTermSettings = useTerminalSettingsStore.getState().settings;
        cleanupPaneListeners(paneId);
        let stdoutAccumulator = '';
        const unlistenStdout = await listen<number[]>(`ssh-stdout:${paneId}`, (event) => {
            const bytes = event.payload;
            const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
            const decoded = decodeBytesToString(bytes, encoding);
            term.write(decoded);

            if (isRecordingRef.current[paneId]) {
                if (!recordingLogsRef.current[paneId]) {
                    recordingLogsRef.current[paneId] = [];
                }
                recordingLogsRef.current[paneId].push({ time: Date.now(), type: 'output', data: decoded });
            }

            if (tab.id !== activeTabIdRef.current) {
                setActivityTabIds(prev => ({ ...prev, [tab.id]: true }));
            }

            // Append to transcript if logging is active
            if (loggingPaneIdsRef.current[paneId]) {
                const clean = decoded.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '');
                if (clean) {
                    invoke('append_to_transcript', { paneId, text: clean }).catch(() => { });
                }
            }

            // Real-time terminal command syntax highlighting
            setTimeout(() => {
                try {
                    const buffer = term.buffer.active;
                    const lineIndex = buffer.cursorY + buffer.baseY;
                    const line = buffer.getLine(lineIndex);
                    if (line) {
                        const lineText = line.translateToString(true);
                        const promptSymbolIndex = lineText.lastIndexOf('$');
                        const hashSymbolIndex = lineText.lastIndexOf('#');
                        const symbolIndex = Math.max(promptSymbolIndex, hashSymbolIndex);
                        if (symbolIndex !== -1 && term.element) {
                            const rowElements = term.element.querySelectorAll('.xterm-rows > div');
                            const activeRowElement = rowElements[buffer.cursorY];
                            if (activeRowElement) {
                                const textNodes = Array.from(activeRowElement.querySelectorAll('span'));
                                textNodes.forEach((node) => {
                                    if (node.textContent?.includes('rm -rf') || node.textContent?.includes('rm ')) {
                                        node.style.color = '#ef4444';
                                        node.style.fontWeight = 'bold';
                                    } else if (node.textContent?.includes('sudo ') || node.textContent?.includes('systemctl ')) {
                                        node.style.color = '#f59e0b';
                                    }
                                });
                            }
                        }
                    }
                } catch { }
            }, 10);

            // Track shell cwd path updates from OSC 7 sequences
            stdoutAccumulator += decoded;
            if (stdoutAccumulator.length > 2048) {
                stdoutAccumulator = stdoutAccumulator.slice(-1024);
            }
            const osc7Match = stdoutAccumulator.match(/\x1b\]7;file:\/\/[^\/]*([^\x07\x1b]+)(?:\x07|\x1b\\)/);
            if (osc7Match) {
                let newDir = osc7Match[1].trim();
                newDir = decodeURIComponent(newDir);
                let homeDir = '';
                const homeMatch = stdoutAccumulator.match(/===FP_HOME:([^\r\n]+)===/);
                if (homeMatch) {
                    homeDir = homeMatch[1].trim();
                }
                setTabs((prev) =>
                    prev.map((t) => {
                        if (t.id === tab.id) {
                            const updatedPaneDirs = {
                                ...(t.paneDirectories || {}),
                                [paneId]: newDir,
                            };
                            return {
                                ...t,
                                homeDir,
                                currentDir: newDir,
                                paneDirectories: updatedPaneDirs,
                            };
                        }
                        return t;
                    })
                );
                stdoutAccumulator = '';
            }

            // Re-evaluate suggestions after terminal renders
            setTimeout(() => {
                updateSuggestionsListRef.current();
            }, 30);
        });

        const unlistenMsg = await listen<any>(`collab-msg:${tab.id}`, (event) => {
            const msg = event.payload;
            const targetPaneId = msg.pane_id || msg.paneId || tab.id;

            if (msg.type === 'cursor') {
                if (targetPaneId !== paneId) return;
                setTeammateCursors((prev) => ({
                    ...prev,
                    [msg.username]: {
                        col: msg.col,
                        row: msg.row,
                        username: msg.username,
                        lastUpdate: Date.now(),
                    },
                }));
            } else if (msg.type === 'layout') {
                setTabs((prev) =>
                    prev.map((t) => {
                        if (t.id === tab.id) {
                            return {
                                ...t,
                                layout: msg.layout,
                                panes: msg.panes,
                                activePaneId: msg.activePaneId,
                            };
                        }
                        return t;
                    })
                );
            } else if (msg.type === 'resize_request') {
                invoke('resize_ssh_pty', { tabId: msg.pane_id, cols: msg.cols, rows: msg.rows }).catch(() => { });
                const hostTerm = terminalsRef.current[msg.pane_id]?.term;
                if (hostTerm) {
                    (hostTerm as any).isProgrammaticResizing = true;
                    hostTerm.resize(msg.cols, msg.rows);
                    (hostTerm as any).isProgrammaticResizing = false;
                }
                invoke('send_collab_msg', {
                    tabId: msg.pane_id,
                    msg: {
                        type: 'resize',
                        pane_id: msg.pane_id,
                        cols: msg.cols,
                        rows: msg.rows,
                    },
                }).catch(() => { });
            } else if (msg.type === 'layout_request') {
                if (msg.action === 'add_split') {
                    handleAddNewSplit();
                } else if (msg.action === 'close_pane') {
                    handleClosePane(msg.paneIdToClose);
                } else if (msg.action === 'set_layout') {
                    handleSetLayout(msg.layout);
                }
            } else if (msg.type === 'ping') {
                if (targetPaneId !== paneId) return;
                triggerLocalPing(paneId, msg.col, msg.row, msg.username);
            } else if (msg.type === 'line_highlight') {
                if (targetPaneId !== paneId) return;
                const key = `${msg.pane_id}-${msg.row}`;
                setHighlightedLines((prev) => ({
                    ...prev,
                    [key]: { username: msg.username, timestamp: Date.now() },
                }));
                setTimeout(() => {
                    setHighlightedLines((prev) => {
                        const copy = { ...prev };
                        delete copy[key];
                        return copy;
                    });
                }, 5000);
            } else if (msg.type === 'new_comment') {
                if (targetPaneId !== paneId) return;
                setComments((prev) => ({
                    ...prev,
                    [msg.pane_id]: [
                        ...(prev[msg.pane_id] || []),
                        {
                            id: msg.id,
                            username: msg.username,
                            systemName: msg.system_name,
                            text: msg.text,
                            col: msg.col,
                            row: msg.row,
                            absoluteRow: msg.absolute_row,
                            timestamp: msg.timestamp,
                        },
                    ],
                }));
            } else if (msg.type === 'resolve_comment') {
                if (targetPaneId !== paneId) return;
                setComments((prev) => ({
                    ...prev,
                    [msg.pane_id]: (prev[msg.pane_id] || []).filter((c) => c.id !== msg.id),
                }));
            } else if (msg.type === 'selection') {
                if (targetPaneId !== paneId) return;
                if (msg.selection) {
                    setTeammateSelections((prev) => ({
                        ...prev,
                        [`${msg.paneId}-${msg.username}`]: {
                            startX: msg.selection.startX,
                            startY: msg.selection.startY,
                            endX: msg.selection.endX,
                            endY: msg.selection.endY,
                            startLogicalLineText: msg.selection.startLogicalLineText,
                            startCharIndex: msg.selection.startCharIndex,
                            endLogicalLineText: msg.selection.endLogicalLineText,
                            endCharIndex: msg.selection.endCharIndex,
                            paneId: msg.paneId,
                            username: msg.username,
                            lastUpdate: Date.now(),
                        }
                    }));
                } else {
                    setTeammateSelections((prev) => {
                        const copy = { ...prev };
                        delete copy[`${msg.paneId}-${msg.username}`];
                        return copy;
                    });
                }
            } else if (msg.type === 'clear_selection') {
                if (targetPaneId !== paneId) return;
                setTeammateSelections((prev) => {
                    const copy = { ...prev };
                    delete copy[`${msg.pane_id}-${msg.username}`];
                    return copy;
                });
            } else if (msg.type === 'voice_pcm') {
                if (msg.sender !== collabUsernameRef.current) {
                    playAudioChunk(msg.sender, msg.data, msg.sampleRate);
                    setSpeakingPeers((prev) => ({
                        ...prev,
                        [msg.sender]: true,
                    }));
                    if (speakingTimeoutRefs.current[msg.sender]) {
                        clearTimeout(speakingTimeoutRefs.current[msg.sender]);
                    }
                    speakingTimeoutRefs.current[msg.sender] = setTimeout(() => {
                        setSpeakingPeers((prev) => ({
                            ...prev,
                            [msg.sender]: false,
                        }));
                    }, 500);
                }
            }
        });

        const unlistenClosed = await listen<void>(`ssh-closed:${paneId}`, () => {
            updateTabStatus(tab.id, 'disconnected');
            term.writeln('\r\n\x1b[31mSSH Connection closed.\x1b[0m');

            // Unexpected drop auto-reconnection trigger
            const buffer = term.buffer.active;
            const lastLineText = buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(true).trim() || '';
            const isManualExit = lastLineText.endsWith('exit') || lastLineText.endsWith('logout');

            if (!isManualExit) {
                triggerAutoReconnect(paneId, tab);
            }
        });

        if (!activeListenersRef.current[paneId]) {
            activeListenersRef.current[paneId] = [];
        }
        activeListenersRef.current[paneId].push(unlistenStdout, unlistenMsg, unlistenClosed);

        if (terminalsRef.current[paneId]) {
            terminalsRef.current[paneId].unlisten = () => {
                cleanupPaneListeners(paneId);
            };
        }
    }, []);

    performBackgroundReconnect = (paneId: string, tab: TerminalTab) => {
        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return;

        session.term.writeln('\r\n\x1b[33m[Auto-Reconnect] Attempting to re-establish session...\x1b[0m');

        // 1. Terminate old PTY loop on backend
        invoke('close_ssh_pty', { tabId: paneId }).catch(() => { });

        // 2. Reconnect
        if (tab.isCollabGuest || tab.host === 'Collaboration') {
            invoke<string>('join_collab_session', {
                address: tab.collabAddress || tab.host,
                tabId: tab.id,
                password: tab.pass || undefined,
            })
                .then(async () => {
                    setReconnectState((prev) => {
                        const copy = { ...prev };
                        delete copy[paneId];
                        return copy;
                    });
                    delete reconnectStateRef.current[paneId];

                    session.term.writeln('\x1b[32m[Auto-Reconnect] Session Re-established Successfully!\x1b[0m\r\n');
                    setupCollabListeners(paneId, tab, session.term);
                })
                .catch((err) => {
                    session.term.writeln(`\x1b[31m[Auto-Reconnect] Reconnection attempt failed: ${err.toString()}\x1b[0m`);
                    triggerAutoReconnect(paneId, tab);
                });
        } else {
            const credentials = {
                host: tab.host,
                port: parseInt(tab.port) || 22,
                username: tab.user,
                password: tab.pass || undefined,
                options: lastConnectRequest?.options || undefined,
            };

            invoke('start_ssh_pty_session', {
                tabId: paneId,
                credentials,
                cols: session.term.cols,
                rows: session.term.rows,
                parentTabId: paneId === tab.id ? null : tab.id,
            })
                .then(async () => {
                    setReconnectState((prev) => {
                        const copy = { ...prev };
                        delete copy[paneId];
                        return copy;
                    });
                    delete reconnectStateRef.current[paneId];

                    session.term.writeln('\x1b[32m[Auto-Reconnect] Session Re-established Successfully!\x1b[0m\r\n');

                    // Restore directory state
                    const prevDir = tab.paneDirectories?.[paneId] || tab.currentDir;
                    setTimeout(() => {
                        let initCmd = `export TERM=xterm-256color; [ -f /etc/profile ] && . /etc/profile; [ -f ~/.bashrc ] && . ~/.bashrc; alias ls='ls --color=auto' 2>/dev/null; alias grep='grep --color=auto' 2>/dev/null; export LS_COLORS="di=1;32"; export PROMPT_COMMAND='printf "\\033]7;file://localhost%s\\007" "$(pwd)"'; echo "===FP_HOME:\$HOME===";`;
                        if (prevDir && prevDir !== '~' && prevDir !== '.') {
                            initCmd += ` cd "${prevDir}";`;
                        }
                        initCmd += ` clear\n`;
                        const initBytes = Array.from(new TextEncoder().encode(initCmd));
                        invoke('write_ssh_input', { tabId: paneId, data: initBytes }).catch(() => { });
                    }, 800);

                    setupHostListeners(paneId, tab, session.term);
                })
                .catch((err) => {
                    session.term.writeln(`\x1b[31m[Auto-Reconnect] Reconnection attempt failed: ${err.toString()}\x1b[0m`);
                    triggerAutoReconnect(paneId, tab);
                });
        }
    };

    triggerAutoReconnect = (paneId: string, tab: TerminalTab) => {
        const state = reconnectStateRef.current[paneId] || { status: 'idle', attempts: 0, countdown: 3 };
        if (state.attempts >= 5) {
            setReconnectState((prev) => ({
                ...prev,
                [paneId]: { status: 'failed', attempts: state.attempts, countdown: 0 }
            }));
            reconnectStateRef.current[paneId] = { status: 'failed', attempts: state.attempts, countdown: 0 };
            return;
        }

        const newAttempts = state.attempts + 1;
        let count = 3;

        setReconnectState((prev) => ({
            ...prev,
            [paneId]: { status: 'reconnecting', attempts: newAttempts, countdown: count }
        }));
        reconnectStateRef.current[paneId] = { status: 'reconnecting', attempts: newAttempts, countdown: count };

        const intervalId = setInterval(() => {
            count--;
            if (count <= 0) {
                clearInterval(intervalId);
                performBackgroundReconnect(paneId, tab);
            } else {
                setReconnectState((prev) => ({
                    ...prev,
                    [paneId]: { ...prev[paneId], countdown: count }
                }));
                if (reconnectStateRef.current[paneId]) {
                    reconnectStateRef.current[paneId].countdown = count;
                }
            }
        }, 1000);

        if (reconnectStateRef.current[paneId]) {
            reconnectStateRef.current[paneId].timerId = intervalId;
        }
    };

    const commentsModeRef = useRef(commentsMode);
    useEffect(() => {
        commentsModeRef.current = commentsMode;
    }, [commentsMode]);

    const activeTabIdRef = useRef(activeTabId);
    useEffect(() => {
        activeTabIdRef.current = activeTabId;
        if (activeTabId) {
            setActivityTabIds(prev => {
                if (prev[activeTabId]) {
                    return { ...prev, [activeTabId]: false };
                }
                return prev;
            });
        }
    }, [activeTabId]);

    // Functional Web Audio API Voice Chat Implementation
    const voiceStreamRef = useRef<MediaStream | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const audioProcessorRef = useRef<ScriptProcessorNode | null>(null);
    const playbackAudioContextRef = useRef<AudioContext | null>(null);
    const nextPlayTimesRef = useRef<Record<string, number>>({});
    const speakingTimeoutRefs = useRef<Record<string, NodeJS.Timeout>>({});

    const isMutedRef = useRef(isMuted);
    useEffect(() => {
        isMutedRef.current = isMuted;
    }, [isMuted]);

    const voiceVolumeRef = useRef(voiceVolume);
    useEffect(() => {
        voiceVolumeRef.current = voiceVolume;
    }, [voiceVolume]);

    // High-performance Int16 PCM compression / Base64 serialization utilities
    const float32ToInt16 = (float32Array: Float32Array): Int16Array => {
        const int16Array = new Int16Array(float32Array.length);
        for (let i = 0; i < float32Array.length; i++) {
            const s = Math.max(-1, Math.min(1, float32Array[i]));
            int16Array[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        return int16Array;
    };

    const int16ToBase64 = (int16Array: Int16Array): string => {
        const uint8Array = new Uint8Array(int16Array.buffer, int16Array.byteOffset, int16Array.byteLength);
        let binary = '';
        const len = uint8Array.byteLength;
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(uint8Array[i]);
        }
        return window.btoa(binary);
    };

    const base64ToInt16 = (base64: string): Int16Array => {
        const binary = window.atob(base64);
        const len = binary.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
    };

    const int16ToFloat32 = (int16Array: Int16Array): Float32Array => {
        const float32Array = new Float32Array(int16Array.length);
        for (let i = 0; i < int16Array.length; i++) {
            float32Array[i] = int16Array[i] / (int16Array[i] < 0 ? 0x8000 : 0x7FFF);
        }
        return float32Array;
    };

    const stopVoiceRecording = () => {
        if (audioProcessorRef.current) {
            try {
                audioProcessorRef.current.disconnect();
            } catch {}
            audioProcessorRef.current = null;
        }
        if (audioContextRef.current) {
            try {
                audioContextRef.current.close().catch(() => {});
            } catch {}
            audioContextRef.current = null;
        }
        if (voiceStreamRef.current) {
            try {
                voiceStreamRef.current.getTracks().forEach(track => track.stop());
            } catch {}
            voiceStreamRef.current = null;
        }
    };

    const startVoiceRecording = async () => {
        try {
            stopVoiceRecording();
            
            const stream = await navigator.mediaDevices.getUserMedia({ 
                audio: { 
                    echoCancellation: true, 
                    noiseSuppression: true,
                    autoGainControl: true
                } 
            });
            voiceStreamRef.current = stream;
            
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            const audioCtx = new AudioContextClass(); // Use native sample rate for compatibility
            audioContextRef.current = audioCtx;
            if (audioCtx.state === 'suspended') {
                await audioCtx.resume().catch(() => {});
            }
            
            const source = audioCtx.createMediaStreamSource(stream);
            const processor = audioCtx.createScriptProcessor(4096, 1, 1);
            audioProcessorRef.current = processor;
            
            source.connect(processor);
            processor.connect(audioCtx.destination);
            
            processor.onaudioprocess = (e) => {
                if (isMutedRef.current) return;
                const inputData = e.inputBuffer.getChannelData(0);
                
                // Calculate amplitude to see if speaking (threshold: 0.01)
                let sum = 0;
                for (let i = 0; i < inputData.length; i++) {
                    sum += inputData[i] * inputData[i];
                }
                const rms = Math.sqrt(sum / inputData.length);
                const isSpeakingLocal = rms > 0.01;
                
                setSpeakingPeers((prev) => ({
                    ...prev,
                    [collabUsernameRef.current]: isSpeakingLocal,
                }));

                const int16Data = float32ToInt16(inputData);
                const base64Data = int16ToBase64(int16Data);
                
                invoke('send_collab_msg', {
                    tabId: activeTabIdRef.current,
                    msg: {
                        type: 'voice_pcm',
                        sender: collabUsernameRef.current,
                        sampleRate: audioCtx.sampleRate,
                        data: base64Data
                    }
                }).catch(() => {});
            };
        } catch (err) {
            console.error('[Voice] Failed to initialize microphone:', err);
        }
    };

    // Handle recorder toggle based on mute and connection state
    useEffect(() => {
        if (isVoiceConnected) {
            if (isMuted) {
                stopVoiceRecording();
                setSpeakingPeers((prev) => ({
                    ...prev,
                    [collabUsername]: false,
                }));
            } else {
                startVoiceRecording();
            }
        } else {
            stopVoiceRecording();
        }
        return () => {
            stopVoiceRecording();
        };
    }, [isVoiceConnected, isMuted, collabUsername]);

    // Handle playback cleanup
    useEffect(() => {
        if (!isVoiceConnected) {
            if (playbackAudioContextRef.current) {
                playbackAudioContextRef.current.close().catch(() => {});
                playbackAudioContextRef.current = null;
            }
            nextPlayTimesRef.current = {};
            Object.values(speakingTimeoutRefs.current).forEach(clearTimeout);
            speakingTimeoutRefs.current = {};
            setSpeakingPeers({});
        }
    }, [isVoiceConnected]);

    const playAudioChunk = useCallback((sender: string, base64Data: string, senderSampleRate: number) => {
        try {
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            if (!playbackAudioContextRef.current) {
                playbackAudioContextRef.current = new AudioContextClass(); // Use native sample rate
            }
            const audioCtx = playbackAudioContextRef.current;
            if (audioCtx.state === 'suspended') {
                audioCtx.resume().catch(() => {});
            }
            
            const int16Data = base64ToInt16(base64Data);
            const float32Data = int16ToFloat32(int16Data);
            
            // Auto-resample buffer using Web Audio API's built-in resampling
            const buffer = audioCtx.createBuffer(1, float32Data.length, senderSampleRate);
            const channelData = buffer.getChannelData(0);
            for (let i = 0; i < float32Data.length; i++) {
                channelData[i] = float32Data[i];
            }
            
            const sourceNode = audioCtx.createBufferSource();
            sourceNode.buffer = buffer;
            
            const gainNode = audioCtx.createGain();
            gainNode.gain.value = voiceVolumeRef.current / 100;
            
            sourceNode.connect(gainNode);
            gainNode.connect(audioCtx.destination);
            
            const currentTime = audioCtx.currentTime;
            let playTime = nextPlayTimesRef.current[sender];
            if (!playTime || playTime < currentTime) {
                playTime = currentTime + 0.04;
            }
            
            sourceNode.start(playTime);
            nextPlayTimesRef.current[sender] = playTime + buffer.duration;
        } catch (err) {
            console.error('[Voice] Playback error:', err);
        }
    }, []);

    useEffect(() => {
        return () => {
            stopVoiceRecording();
            if (playbackAudioContextRef.current) {
                playbackAudioContextRef.current.close().catch(() => {});
            }
            Object.values(speakingTimeoutRefs.current).forEach(clearTimeout);
        };
    }, []);

    const broadcastTabIdsRef = useRef(broadcastTabIds);
    useEffect(() => {
        broadcastTabIdsRef.current = broadcastTabIds;
    }, [broadcastTabIds]);

    const [syncPaneIds] = useState<Record<string, boolean>>({});

    const syncPaneIdsRef = useRef(syncPaneIds);
    useEffect(() => {
        syncPaneIdsRef.current = syncPaneIds;
    }, [syncPaneIds]);

    const [loggingPaneIds, setLoggingPaneIds] = useState<Record<string, boolean>>({});

    const loggingPaneIdsRef = useRef(loggingPaneIds);
    useEffect(() => {
        loggingPaneIdsRef.current = loggingPaneIds;
    }, [loggingPaneIds]);

    const [searchOptions] = useState<Record<string, {
        caseSensitive?: boolean;
        regex?: boolean;
        wholeWord?: boolean;
    }>>({});

    const handleReconnectPane = (paneId: string) => {
        invoke('close_ssh_pty', { tabId: paneId }).catch(() => { });
        const session = terminalsRef.current[paneId];
        if (session) {
            if (session.unlisten) {
                try {
                    session.unlisten();
                } catch { }
            }
            try {
                session.term.dispose();
            } catch { }
            delete terminalsRef.current[paneId];
        }

        connTriggerRef.current[paneId] = (connTriggerRef.current[paneId] || 0) + 1;
        setConnTrigger(t => t + 1);
    };

    const [activeTunnels, setActiveTunnels] = useState<TunnelInfo[]>([]);
    const [showAddTunnelForm, setShowAddTunnelForm] = useState(false);
    const [newTunnelType, setNewTunnelType] = useState<'local' | 'dynamic'>('local');
    const [newLocalPort, setNewLocalPort] = useState('');
    const [newRemoteHost, setNewRemoteHost] = useState('127.0.0.1');
    const [newRemotePort, setNewRemotePort] = useState('');
    const [tunnelError, setTunnelError] = useState<string | null>(null);

    const formatBytes = (bytes: number) => {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    };

    useEffect(() => {
        if (sidebarTab !== 'tunnels') return;

        const fetchTunnels = () => {
            invoke<TunnelInfo[]>('list_tunnels')
                .then((list) => {
                    setActiveTunnels(list);
                })
                .catch(() => { });
        };

        fetchTunnels();
        const interval = setInterval(fetchTunnels, 1000);
        return () => clearInterval(interval);
    }, [sidebarTab]);

    const handleStartTunnel = (e: React.FormEvent) => {
        e.preventDefault();
        setTunnelError(null);

        const localPortNum = parseInt(newLocalPort);
        if (isNaN(localPortNum) || localPortNum <= 0 || localPortNum > 65535) {
            setTunnelError('Invalid local port (must be 1-65535)');
            return;
        }

let remotePortNum: number | undefined = undefined;
if (newTunnelType === 'local') {
    remotePortNum = parseInt(newRemotePort);
    if (isNaN(remotePortNum) || remotePortNum <= 0 || remotePortNum > 65535) {
        setTunnelError('Invalid remote port (must be 1-65535)');
        return;
    }
    if (!newRemoteHost.trim()) {
        setTunnelError('Remote host is required for local forwarding');
        return;
    }
}

if (!activeTabId) {
    setTunnelError('No active terminal connection');
    return;
}

const tab = tabs.find(t => t.id === activeTabId);
const targetPaneId = tab?.activePaneId || activeTabId;

invoke('start_tunnel', {
    tabId: targetPaneId,
    tunnelType: newTunnelType,
    localPort: localPortNum,
    remoteHost: newTunnelType === 'local' ? newRemoteHost.trim() : null,
    remotePort: newTunnelType === 'local' ? remotePortNum : null,
})
    .then(() => {
        setShowAddTunnelForm(false);
        setNewLocalPort('');
        setNewRemotePort('');
        // Refresh list
        invoke<TunnelInfo[]>('list_tunnels').then(setActiveTunnels).catch(() => { });
    })
    .catch((err) => {
        setTunnelError(err.toString());
    });
  };

const handleStopTunnel = (tunnelId: string) => {
    invoke('stop_tunnel', { tunnelId })
        .then(() => {
            // Refresh list
            invoke<TunnelInfo[]>('list_tunnels').then(setActiveTunnels).catch(() => { });
        })
        .catch((err) => {
            console.error('Failed to stop tunnel:', err);
        });
};

const handlePasteAttempt = async (paneId: string, customText?: string) => {
    try {
        const text = customText !== undefined ? customText : await navigator.clipboard.readText();
        if (!text) return;

        const isMultiLine = text.includes('\n') || text.includes('\r');
        const dangerousKeywords = [
            'rm -rf',
            'dd if=',
            'mkfs',
            ':(){ :|:& };:',
            'chmod 777',
            'curl ',
            'wget ',
            'sudo sh',
            '> /dev/null',
        ];
        const isDangerous = dangerousKeywords.some(keyword => text.includes(keyword));

        if (isMultiLine || isDangerous) {
            setPasteModalData({ paneId, text });
        } else {
            executePaste(paneId, text);
        }
    } catch (err) {
        console.error('Failed to read clipboard for paste warning:', err);
    }
};

const executePaste = (paneId: string, text: string) => {
    const isThisPaneSynced = syncPaneIdsRef.current[paneId] !== false;

    const pasteToTerminal = (pId: string) => {
        const session = terminalsRef.current[pId];
        if (session && session.term) {
            session.term.paste(text);
        } else {
            // Fallback if terminal object isn't constructed yet
            const bytes = Array.from(new TextEncoder().encode(text));
            invoke('write_ssh_input', { tabId: pId, data: bytes }).catch(() => { });
        }
    };

    if (activeTabId && broadcastTabIdsRef.current[activeTabId] && isThisPaneSynced) {
        const activeTab = tabsRef.current.find(t => t.id === activeTabId);
        const panes = activeTab?.panes || [activeTabId];
        panes.forEach((pId) => {
            const isTargetPaneSynced = syncPaneIdsRef.current[pId] !== false;
            if (isTargetPaneSynced) {
                pasteToTerminal(pId);
            }
        });
    } else {
        pasteToTerminal(paneId);
    }
};

const [macroVariables, setMacroVariables] = useState<Record<string, string>>(() => {
    const saved = localStorage.getItem('filepilot_macro_vars');
    return saved ? JSON.parse(saved) : {};
});

const handleVariableChange = (name: string, value: string) => {
    setMacroVariables((prev) => {
        const next = { ...prev, [name]: value };
        localStorage.setItem('filepilot_macro_vars', JSON.stringify(next));
        return next;
    });
};

const getPlaceholders = (cmd: string): string[] => {
    const matches = cmd.match(/\{\{\s*([^}]+?)\s*\}\}/g);
    if (!matches) return [];
    return Array.from(new Set(matches.map(m => {
        const match = m.match(/\{\{\s*([^}]+?)\s*\}\}/);
        return match ? match[1].trim() : '';
    }).filter(Boolean)));
};

const getInterpolatedCommand = (cmd: string): string => {
    const placeholders = getPlaceholders(cmd);
    let interpolated = cmd;
    placeholders.forEach((p) => {
        const val = macroVariables[p] || '';
        const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\{\\{\\s*${escaped}\\s*\\}\\}`, 'g');
        interpolated = interpolated.replace(regex, val || `{{${p}}}`);
    });
    return interpolated;
};

// Command history palette states
const [showHistoryPalette, setShowHistoryPalette] = useState(false);
const [historySearchQuery, setHistorySearchQuery] = useState('');
const [paletteSelectedIndex, setPaletteSelectedIndex] = useState(0);

const openCommandHistoryPalette = () => {
    setHistorySearchQuery('');
    setPaletteSelectedIndex(0);
    setShowHistoryPalette(true);
};

const getFilteredHistory = () => {
    const uniqueCmds: string[] = [];
    const result: HistoryItem[] = [];

    for (let i = commandHistory.length - 1; i >= 0; i--) {
        const item = commandHistory[i];
        if (item && item.command && !uniqueCmds.includes(item.command)) {
            uniqueCmds.push(item.command);
            result.push(item);
        }
    }

    return result.filter((item) =>
        item.command.toLowerCase().includes(historySearchQuery.toLowerCase())
    );
};

const handlePaletteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const list = getFilteredHistory();
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPaletteSelectedIndex((prev) => (list.length > 0 ? (prev + 1) % list.length : 0));
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPaletteSelectedIndex((prev) => (list.length > 0 ? (prev - 1 + list.length) % list.length : 0));
    } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = list[paletteSelectedIndex];
        if (selected) {
            runMacro(selected.command);
        }
        setShowHistoryPalette(false);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        setShowHistoryPalette(false);
    }
};

const focusNextPane = () => {
    if (!activeTabId) return;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    const panes = tab.panes || [activeTabId];
    if (panes.length <= 1) return;
    const currentIndex = panes.indexOf(tab.activePaneId || activeTabId);
    const nextIndex = (currentIndex + 1) % panes.length;
    handlePaneFocus(panes[nextIndex]);
};

const focusPrevPane = () => {
    if (!activeTabId) return;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    const panes = tab.panes || [activeTabId];
    if (panes.length <= 1) return;
    const currentIndex = panes.indexOf(tab.activePaneId || activeTabId);
    const prevIndex = (currentIndex - 1 + panes.length) % panes.length;
    handlePaneFocus(panes[prevIndex]);
};

const toggleZoomFocusedPane = () => {
    if (!activeTabId) return;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    const activePaneId = tab.activePaneId || activeTabId;
    handleToggleMaximizePane(activePaneId);
};

const splitPaneHorizontal = () => {
    if (!activeTabId) return;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    const activePanes = tab.panes || [activeTabId];
    if (activePanes.length >= 4) return;

    const nextIndex = activePanes.length + 1;
    const newPaneId = `${activeTabId}-pane${nextIndex}`;
    const newPanes = [...activePanes, newPaneId];

    setTabs((prev) =>
        prev.map((t) =>
            t.id === activeTabId
                ? {
                    ...t,
                    layout: 'split-h',
                    panes: newPanes,
                    activePaneId: newPaneId,
                    splitSizes: undefined,
                }
                : t
        )
    );

    connTriggerRef.current[newPaneId] = (connTriggerRef.current[newPaneId] || 0) + 1;
    setConnTrigger((t) => t + 1);
};

const splitPaneVertical = () => {
    if (!activeTabId) return;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    const activePanes = tab.panes || [activeTabId];
    if (activePanes.length >= 4) return;

    const nextIndex = activePanes.length + 1;
    const newPaneId = `${activeTabId}-pane${nextIndex}`;
    const newPanes = [...activePanes, newPaneId];

    setTabs((prev) =>
        prev.map((t) =>
            t.id === activeTabId
                ? {
                    ...t,
                    layout: 'split-v',
                    panes: newPanes,
                    activePaneId: newPaneId,
                    splitSizes: undefined,
                }
                : t
        )
    );

    connTriggerRef.current[newPaneId] = (connTriggerRef.current[newPaneId] || 0) + 1;
    setConnTrigger((t) => t + 1);
};

useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement;
        if (
            (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) ||
            target.isContentEditable
        ) {
            return;
        }

        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
            e.preventDefault();
            setCommentsMode((prev) => !prev);
            return;
        }

        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
            e.preventDefault();
            e.stopPropagation();
            if (e.type === 'keydown') {
                setCommentsMode((prev) => !prev);
            }
            return false;
        }

        const shortcuts = useShortcutStore.getState().shortcuts;

        if (matchShortcut(e, shortcuts.toggleMacros)) {
            e.preventDefault();
            setShowMacroPanel((prev) => !prev);
        } else if (matchShortcut(e, shortcuts.splitHorizontal)) {
            e.preventDefault();
            splitPaneHorizontal();
        } else if (matchShortcut(e, shortcuts.splitVertical)) {
            e.preventDefault();
            splitPaneVertical();
        } else if (matchShortcut(e, shortcuts.focusNextPane)) {
            e.preventDefault();
            focusNextPane();
        } else if (matchShortcut(e, shortcuts.focusPrevPane)) {
            e.preventDefault();
            focusPrevPane();
        } else if (matchShortcut(e, shortcuts.toggleZoomPane)) {
            e.preventDefault();
            toggleZoomFocusedPane();
        } else if (matchShortcut(e, shortcuts.searchHistory)) {
            e.preventDefault();
            openCommandHistoryPalette();
        }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
        window.removeEventListener('keydown', handleGlobalKeyDown);
    };
}, [tabs, activeTabId, showMacroPanel, macroVariables, commandHistory]);

const fetchCurrentDirEntries = async (tab: TerminalTab) => {
    if (tab.type === 'ssh-macro-editor') {
        setCurrentDirEntries([]);
        return;
    }
    if (tab.isCollabGuest) {
        setCurrentDirEntries([]);
        return;
    }

    try {
        const activePaneId = tab.activePaneId || tab.id;
        const path = tab.paneDirectories?.[activePaneId] || tab.currentDir;

        if (tab.isLocal) {
            const localPath = path || '~';
            const result: any = await invoke('list_local_directory', { path: localPath });
            if (result && result.entries) {
                const list: CommandSuggestion[] = result.entries.map((e: any) => ({
                    value: e.name,
                    type: e.entry_type === 'directory' ? 'folder' as const : 'file' as const,
                    desc: e.entry_type === 'directory' ? 'Directory' : `File (${e.size} bytes)`
                }));
                setCurrentDirEntries(list);
            }
        } else if (tab.host) {
            const sshPath = path || '.';
            const command = `cd "${sshPath.replace(/"/g, '\\"')}" && ls -a -p`;
            const output: string = await invoke('execute_command_on_pty_session', { tabId: activePaneId, command });
            if (output) {
                const lines = output.split('\n').map(l => l.trim()).filter(Boolean);
                const list: CommandSuggestion[] = lines
                    .map(name => {
                        const isDir = name.endsWith('/');
                        const cleanName = isDir ? name.slice(0, -1) : name;
                        return {
                            value: cleanName,
                            type: isDir ? 'folder' as const : 'file' as const,
                            desc: isDir ? 'Directory' : 'File'
                        };
                    })
                    .filter(item => item.value !== '.' && item.value !== '..');
                setCurrentDirEntries(list);
            }
        }
    } catch (err) {
        console.warn('Failed to fetch directory suggestions:', err);
    }
};

useEffect(() => {
    const tab = tabs.find((t) => t.id === activeTabId);
    if (tab) {
        fetchCurrentDirEntries(tab);
    }
}, [activeTabId, tabs]);

// Autocomplete refs to bypass React stale closures in xterm handlers
const showSuggestionsRef = useRef(showSuggestions);
const suggestionsRef = useRef(suggestions);
const activeIndexRef = useRef(activeIndex);
const acceptSuggestionRef = useRef(() => { });

useEffect(() => {
    showSuggestionsRef.current = showSuggestions;
    suggestionsRef.current = suggestions;
    activeIndexRef.current = activeIndex;
}, [showSuggestions, suggestions, activeIndex]);

const getActivePaneId = () => {
    if (!activeTabId) return null;
    const tab = tabsRef.current.find((t) => t.id === activeTabId);
    if (!tab) return null;
    return tab.activePaneId || activeTabId;
};

const getActiveCommandLine = () => {
    const paneId = getActivePaneId();
    if (!paneId) return '';
    const session = terminalsRef.current[paneId];
    if (!session) return '';
    const buffer = session.term.buffer.active;
    const line = buffer.getLine(buffer.cursorY + buffer.baseY);
    if (!line) return '';
    const lineText = line.translateToString(true);
    const parts = lineText.split(/[\$#]\s*/);
    if (parts.length > 1) {
        return parts[parts.length - 1];
    }
    return '';
};

const getQueryWord = () => {
    const cmdLine = getActiveCommandLine();
    const rawWords = cmdLine.split(/\s+/);
    return rawWords[rawWords.length - 1] || '';
};

const updateCursorPosition = (currentList?: CommandSuggestion[]) => {
    const paneId = getActivePaneId();
    if (!paneId) return;
    const paneEl = terminalElementsRef.current[paneId];
    if (paneEl) {
        const cursorEl = paneEl.querySelector('.xterm-cursor');
        if (cursorEl) {
            const rect = cursorEl.getBoundingClientRect();
            const parentEl = document.getElementById('ssh-terminal-workspace-container');
            const parentRect = parentEl?.getBoundingClientRect();
            if (parentRect) {
                const listToUse = currentList || suggestionsRef.current;
                const estHeight = Math.min(listToUse.length * 26 + 8, 192);

                const spaceBelow = window.innerHeight - rect.bottom;
                const spaceAbove = rect.top - parentRect.top;

                let topPos = rect.bottom - parentRect.top + 4;
                if (spaceBelow < estHeight + 15 && spaceAbove > spaceBelow) {
                    topPos = rect.top - parentRect.top - estHeight - 4;
                }

                const maxLeft = parentRect.width - 330;
                const leftPos = Math.max(10, Math.min(rect.left - parentRect.left, maxLeft));

                setCursorPos({
                    top: topPos,
                    left: leftPos,
                });
            }
        }
    }
};

const updateSuggestionsList = useCallback(() => {
    if (!activeTabId) {
        setShowSuggestions(false);
        return;
    }
    const tab = tabsRef.current.find(t => t.id === activeTabId);
    if (!tab || tab.connectionStatus !== 'connected') {
        setShowSuggestions(false);
        return;
    }

    const cmdLine = getActiveCommandLine();
    const words = cmdLine.split(/\s+/).filter(Boolean);
    const rawWords = cmdLine.split(/\s+/);
    const lastWord = rawWords[rawWords.length - 1] || '';

    if (!cmdLine.trim()) {
        setShowSuggestions(false);
        return;
    }

    let newList: CommandSuggestion[] = [];
    const firstWord = words[0] || '';

    if (words.length <= 1 && !cmdLine.endsWith(' ')) {
        newList = COMMANDS_LIST.filter(c => c.value.toLowerCase().startsWith(firstWord.toLowerCase()));
    } else {
        const isCd = firstWord === 'cd' || firstWord === 'ls';
        const entries = [...currentDirEntries];

        if (isCd) {
            entries.unshift({ value: '..', type: 'folder', desc: 'Parent directory' });
        }

        const filtered = entries.filter(e => e.value.toLowerCase().startsWith(lastWord.toLowerCase()));

        if (isCd) {
            newList = filtered.filter(e => e.type === 'folder');
        } else {
            newList = filtered;
        }
    }

    if (newList.length > 0) {
        setSuggestions(newList);
        setActiveIndex(prev => prev >= newList.length ? 0 : prev);
        setShowSuggestions(true);
        updateCursorPosition(newList);
    } else {
        setShowSuggestions(false);
    }
}, [activeTabId, tabs, currentDirEntries]);

const acceptSuggestion = useCallback(() => {
    const current = suggestionsRef.current[activeIndexRef.current];
    if (!current) return;

    const cmdLine = getActiveCommandLine();
    const words = cmdLine.split(' ');
    const lastWord = words[words.length - 1] || '';

    const backspaceChar = '\x7f';
    const backspaces = backspaceChar.repeat(lastWord.length);

    let replacement = current.value;
    if (current.type === 'folder' && !replacement.endsWith('/')) {
        replacement += '/';
    } else if (current.type === 'command') {
        replacement += ' ';
    }

    const payload = backspaces + replacement;
    const bytes = Array.from(new TextEncoder().encode(payload));
    const paneId = getActivePaneId();

    const isThisPaneSynced = paneId ? (syncPaneIdsRef.current[paneId] !== false) : true;
    if (activeTabId && broadcastTabIdsRef.current[activeTabId] && isThisPaneSynced) {
        const activeTab = tabsRef.current.find(t => t.id === activeTabId);
        const panes = activeTab?.panes || [activeTabId];
        panes.forEach((pId) => {
            const isTargetPaneSynced = syncPaneIdsRef.current[pId] !== false;
            if (isTargetPaneSynced) {
                invoke('write_ssh_input', { tabId: pId, data: bytes }).catch(() => { });
            }
        });
    } else {
        invoke('write_ssh_input', { tabId: paneId || activeTabId, data: bytes }).catch(() => { });
    }

    setShowSuggestions(false);
}, [activeTabId, tabs]);

useEffect(() => {
    acceptSuggestionRef.current = acceptSuggestion;
}, [acceptSuggestion]);

const updateSuggestionsListRef = useRef(updateSuggestionsList);
useEffect(() => {
    updateSuggestionsListRef.current = updateSuggestionsList;
}, [updateSuggestionsList]);

// Click outside listener to dismiss suggestions dropdown and snap selector
const [showSnapSelector, setShowSnapSelector] = useState(false);

useEffect(() => {
    const handleOutsideClick = () => {
        setShowSuggestions(false);
        setShowSnapSelector(false);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
}, []);

const handleOpenLocalTerminal = () => {
    setTabs((prev) => {
        const tabId = crypto.randomUUID();
        const newTab: TerminalTab = {
            id: tabId,
            name: 'Local Shell',
            host: 'Localhost',
            port: '',
            user: '',
            pass: '',
            connectionStatus: 'disconnected',
            currentDir: '~',
            layout: 'single',
            panes: [tabId],
            activePaneId: tabId,
            isLocal: true,
            type: 'terminal',
        };
        setActiveTabId(tabId);
        setShowSettings(false);
        const activeTabObj = prev.find(t => t.id === activeTabId);
        if (activeTabObj && activeTabObj.type === 'welcome') {
            return prev.map(t => t.id === activeTabId ? newTab : t);
        }
        return [...prev, newTab];
    });
};

const handleJoinCollab = async (addr: string, pwd?: string) => {
    try {
        setShowCollabModal(false);
        const tempId = crypto.randomUUID();
        const resolvedHostTabId = await invoke<string>('join_collab_session', {
            address: addr,
            tabId: tempId,
            password: pwd || undefined,
        });

        const newTab: TerminalTab = {
            id: resolvedHostTabId,
            name: `Collab Session`,
            host: 'Collaboration',
            port: '',
            user: '',
            pass: '',
            connectionStatus: 'connected',
            currentDir: '~',
            layout: 'single',
            panes: [resolvedHostTabId],
            activePaneId: resolvedHostTabId,
            isCollabGuest: true,
            collabAddress: addr,
            collabPassword: pwd,
        };
        setTabs((prev) => [...prev, newTab]);
        setActiveTabId(resolvedHostTabId);
    } catch (err: any) {
        alert(`Failed to join collaboration session: ${err.toString()}`);
    }
};

useEffect(() => {
    const handleLocalOpen = () => {
        handleOpenLocalTerminal();
    };
    const handleInsertCommand = (e: Event) => {
        const customEvent = e as CustomEvent<{ command: string; execute: boolean; paneId?: string }>;
        const { command, execute, paneId } = customEvent.detail;
        if (!command) return;

        const targetPaneId = paneId || getActivePaneId();
        if (!targetPaneId) return;

        const payload = command + (execute ? '\r' : '');
        const bytes = Array.from(new TextEncoder().encode(payload));

        invoke('write_ssh_input', { tabId: targetPaneId, data: bytes }).catch((err) => {
            console.error("Failed to execute command via PTY:", err);
        });
    };

    window.addEventListener('open-local-terminal', handleLocalOpen);
    window.addEventListener('insert-terminal-command', handleInsertCommand);
    return () => {
        window.removeEventListener('open-local-terminal', handleLocalOpen);
        window.removeEventListener('insert-terminal-command', handleInsertCommand);
    };
}, [activeTabId]);


const handleAddTab = () => {
    const tabId = crypto.randomUUID();
    const newTab: TerminalTab = {
        id: tabId,
        name: 'Welcome',
        host: '',
        port: '22',
        user: 'root',
        pass: '',
        connectionStatus: 'connected',
        currentDir: '~',
        layout: 'single',
        panes: [tabId],
        activePaneId: tabId,
        type: 'welcome',
    };
    setTabs([...tabs, newTab]);
    setActiveTabId(tabId);
    setShowSettings(false);
};

const handleOpenMacroEditor = (macroId: string, macroLabel: string) => {
    (window as any).handleOpenMacroEditor = handleOpenMacroEditor;
    const existing = tabs.find((t) => t.type === 'ssh-macro-editor' && t.sshMacroId === macroId);
    if (existing) {
        setActiveTabId(existing.id);
        return;
    }

    const newTabId = `macro-tab-${Date.now()}`;
    const newTab: TerminalTab = {
        id: newTabId,
        name: macroLabel,
        host: 'Local',
        port: '22',
        user: 'root',
        pass: '',
        connectionStatus: 'connected',
        currentDir: '~',
        type: 'ssh-macro-editor',
        sshMacroId: macroId || undefined,
    };

    setTabs([...tabs, newTab]);
    setActiveTabId(newTabId);
};

const handleCloseTab = (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (tab && tab.type !== 'ssh-macro-editor') {
        const activePanes = tab.panes || [tabId];
        activePanes.forEach((paneId: string) => {
            // Shutdown PTY on backend
            invoke('close_ssh_pty', { tabId: paneId }).catch(() => { });

            // Clean up local listeners and instance
            const session = terminalsRef.current[paneId];
            if (session) {
                if (session.unlisten) session.unlisten();
                session.term.dispose();
                delete terminalsRef.current[paneId];
            }
        });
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

    const windowTabs = newTabs.filter(t => (t.windowLabel || 'main') === windowLabel);
    if (windowTabs.length === 0 && windowLabel !== 'main') {
        import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) => {
            getCurrentWebviewWindow().close().catch(() => {});
        }).catch(() => {});
    }
};

const handleDuplicateTab = (tabToDuplicate: TerminalTab) => {
    const newTabId = crypto.randomUUID();
    const duplicatedTab: TerminalTab = {
        ...tabToDuplicate,
        id: newTabId,
        name: tabToDuplicate.name.includes('(Copy)') ? tabToDuplicate.name : `${tabToDuplicate.name} (Copy)`,
        connectionStatus: 'disconnected',
        panes: [newTabId],
        activePaneId: newTabId,
        layout: 'single',
        maximizedPaneId: undefined,
        paneDirectories: undefined,
        isCollabHost: undefined,
        isCollabGuest: undefined,
    };
    setTabs((prev) => [...prev, duplicatedTab]);
    setActiveTabId(newTabId);
};

const handleDragStart = (e: React.DragEvent, tabId: string) => {
    setDraggedTabId(tabId);
    draggedTabIdRef.current = tabId;
    e.dataTransfer.setData('text/plain', tabId);
    e.dataTransfer.effectAllowed = 'move';
};

const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
};

const handleDrop = (e: React.DragEvent, targetTabId: string) => {
    e.preventDefault();
    const draggedId = e.dataTransfer.getData('text/plain') || draggedTabIdRef.current;
    if (!draggedId || draggedId === targetTabId) return;

    setTabs((prev) => {
        const list = [...prev];
        const dragIndex = list.findIndex((t) => t.id === draggedId);
        const hoverIndex = list.findIndex((t) => t.id === targetTabId);
        if (dragIndex === -1 || hoverIndex === -1) return prev;

        const draggedTab = list[dragIndex];
        if ((draggedTab.windowLabel || 'main') !== windowLabel) return prev;

        list.splice(dragIndex, 1);
        list.splice(hoverIndex, 0, draggedTab);
        return list;
    });
};

const handleDragEnd = (e: React.DragEvent) => {
    const tabId = draggedTabIdRef.current;
    setDraggedTabId(null);
    draggedTabIdRef.current = null;
    if (!tabId) return;

    const isOutside = e.clientX < 0 || e.clientX > window.innerWidth || e.clientY < 0 || e.clientY > window.innerHeight;
    if (isOutside || e.dataTransfer.dropEffect === 'none') {
        const tab = tabs.find(t => t.id === tabId);
        if (tab && tab.type !== 'welcome' && tab.type !== 'ssh-macro-editor') {
            handleDragOut(tabId);
        }
    }
};

const handleDragOut = async (tabId: string) => {
    const newWindowLabel = `window_${Date.now()}`;
    
    setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, windowLabel: newWindowLabel } : t))
    );

    if (activeTabId === tabId) {
        setActiveTabId(null);
    }

    try {
        await invoke('create_secondary_window', {
            label: newWindowLabel,
            tabId: tabId,
        });
    } catch (err) {
        console.error('Failed to create secondary window:', err);
        setTabs((prev) =>
            prev.map((t) => (t.id === tabId ? { ...t, windowLabel: windowLabel } : t))
        );
        setActiveTabId(tabId);
    }
};

const handleApplySettings = () => {
    if (!activeTabId) return;
    setTabs((prev) =>
        prev.map((t) =>
            t.id === activeTabId
                ? {
                    ...t,
                    host: isLocalEdit ? 'Local' : sshHost,
                    port: isLocalEdit ? '' : sshPort,
                    user: isLocalEdit ? '' : sshUser,
                    pass: isLocalEdit ? '' : sshPass,
                    isLocal: isLocalEdit,
                    type: 'terminal',
                    protocol: isLocalEdit ? 'local' : terminalProtocol,
                    name: isLocalEdit
                        ? 'Local Shell'
                        : terminalProtocol === 'telnet'
                            ? `telnet://${sshHost}:${sshPort}`
                            : terminalProtocol === 'rlogin'
                                ? `rlogin://${sshHost}:${sshPort}`
                                : terminalProtocol === 'raw'
                                    ? `raw://${sshHost}:${sshPort}`
                                    : terminalProtocol === 'serial'
                                        ? `serial://${sshHost} @ ${sshPort || '9600'}`
                                        : sshHost
                                            ? `${sshUser}@${sshHost}`
                                            : 'New Session',
                    connectionStatus: 'disconnected',
                    options: isLocalEdit ? undefined : {
                        forward_agent: forwardAgent ? 'true' : 'false',
                        skip_host_key_verification: skipHostKey ? 'true' : 'false',
                        strong_ciphers_only: strongCiphers ? 'true' : 'false',
                        enable_x11: enableX11 ? 'true' : 'false',
                        private_key: privateKey || '',
                        public_key: publicKey || '',
                        private_key_passphrase: privateKeyPassphrase || '',
                        ...(proxyType !== 'none' ? {
                            proxy_type: proxyType,
                            proxy_host: proxyHost,
                            proxy_port: proxyPort,
                        } : {}),
                        ...(overrideAlgos ? {
                            pref_crypt_cs: selectedCiphers.join(','),
                            pref_crypt_sc: selectedCiphers.join(','),
                            pref_kex: selectedKex.join(','),
                            pref_mac_cs: selectedMacs.join(','),
                            pref_mac_sc: selectedMacs.join(','),
                            pref_hostkey: selectedHostkeys.join(','),
                        } : {}),
                    }
                }
                : t
        )
    );

    // Clean up old session instance
    invoke('close_ssh_pty', { tabId: activeTabId }).catch(() => { });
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



const handleClear = () => {
    if (activeTabId) {
        const session = terminalsRef.current[activeTabId];
        if (session) {
            session.term.clear();
            // Request clear history on backend for this session connection
            const tab = tabs.find(t => t.id === activeTabId);
            if (tab && tab.host) {
                invoke('clear_ssh_history', { host: tab.host, username: tab.user }).catch(() => { });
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
    const tab = tabsRef.current.find((t) => t.id === activeTabId);
    const targetPaneId = tab?.activePaneId || activeTabId;
    const fullCommand = command.endsWith('\n') ? command : `${command}\n`;
    const bytes = Array.from(new TextEncoder().encode(fullCommand));

    const isThisPaneSynced = syncPaneIdsRef.current[targetPaneId] !== false;

    if (broadcastTabIdsRef.current[activeTabId] && isThisPaneSynced) {
        const panes = tab?.panes || [activeTabId];
        panes.forEach((pId) => {
            const isTargetPaneSynced = syncPaneIdsRef.current[pId] !== false;
            if (isTargetPaneSynced) {
                const session = terminalsRef.current[pId];
                if (session && session.term) {
                    invoke('write_ssh_input', { tabId: pId, data: bytes }).catch(() => { });
                    if (pId === targetPaneId) {
                        session.term.focus();
                    }
                }
            }
        });
    } else {
        const session = terminalsRef.current[targetPaneId];
        if (session && session.term) {
            invoke('write_ssh_input', { tabId: targetPaneId, data: bytes }).catch(() => { });
            session.term.focus();
        }
    }
};

// Custom Macro creation and deletion helpers
const [macros, setMacros] = useState<MacroSnippet[]>([]);

// Reload macros list from localStorage whenever sidebar tab is displayed or macros are updated
useEffect(() => {
    const saved = localStorage.getItem('filepilot_ssh_macros');
    if (saved) {
        try {
            const parsed = JSON.parse(saved);
            const migrated = parsed.map((m: any) => {
                if (!m.id) {
                    return { ...m, id: crypto.randomUUID() };
                }
                return m;
            });
            setMacros(migrated);
        } catch {
            setMacros(DEFAULT_MACROS);
        }
    } else {
        setMacros(DEFAULT_MACROS);
        localStorage.setItem('filepilot_ssh_macros', JSON.stringify(DEFAULT_MACROS));
    }
}, [sidebarTab, activeTabId]);

const handleDuplicateMacro = (macro: MacroSnippet) => {
    const newItem: MacroSnippet = {
        id: crypto.randomUUID(),
        label: `${macro.label} - Copy`,
        command: macro.command,
        category: macro.category,
    };
    const updated = [...macros, newItem];
    setMacros(updated);
    localStorage.setItem('filepilot_ssh_macros', JSON.stringify(updated));
};

const handleDeleteMacroById = (id?: string) => {
    if (!id) return;
    const updated = macros.filter((m) => m.id !== id);
    setMacros(updated);
    localStorage.setItem('filepilot_ssh_macros', JSON.stringify(updated));
};

// Exposes complete terminal scrollback buffer to download
const exportTerminalLog = (tabId: string) => {
    const session = terminalsRef.current[tabId];
    if (!session || !session.term) return;
    const term = session.term;
    const buffer = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
        const line = buffer.getLine(i);
        if (line) {
            lines.push(line.translateToString(true));
        }
    }
    const logText = lines.join('\n');
    const blob = new Blob([logText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ssh_session_${tabId}_log.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
};

// Draggable sidebar resizing handler
const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    // Get active workspace container width
    const container = document.getElementById('ssh-terminal-workspace-container');
    const containerWidth = container ? container.getBoundingClientRect().width : window.innerWidth;
    const maxAllowedWidth = Math.max(200, Math.round(containerWidth * 0.6)); // Allow up to 60% width max

    const handleMouseMove = (moveEvent: MouseEvent) => {
        const deltaX = startX - moveEvent.clientX; // drag left to expand
        const newWidth = Math.max(160, Math.min(maxAllowedWidth, startWidth + deltaX));
        setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        // Recalculate and resize all active terminal split cells
        setTimeout(() => {
            Object.keys(terminalsRef.current).forEach((paneId) => {
                try {
                    safeFit(paneId);
                } catch { }
            });
        }, 50);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
};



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
        const homePath = tab.homeDir || '~';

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
        updateTabDirectory(tab.id, newDir);


    }
};

const tabsRef = useRef(tabs);
useEffect(() => {
    tabsRef.current = tabs;
}, [tabs]);



// Find/Search in terminal scrollback states (by pane ID)
const [showSearch, setShowSearch] = useState<Record<string, boolean>>({});
const [searchQuery, setSearchQuery] = useState<Record<string, string>>({});

// Broadcast groups for synchronization (by pane ID -> string | null)
const [paneBroadcastGroups, setPaneBroadcastGroups] = useState<Record<string, string | null>>({});
const paneBroadcastGroupsRef = useRef<Record<string, string | null>>({});
useEffect(() => {
    paneBroadcastGroupsRef.current = paneBroadcastGroups;
}, [paneBroadcastGroups]);

const [syncGroupsList, setSyncGroupsList] = useState<string[]>(['A', 'B', 'C']);
const [activeSyncDropdownPaneId, setActiveSyncDropdownPaneId] = useState<string | null>(null);

useEffect(() => {
    if (!activeSyncDropdownPaneId) return;
    const handleOutsideClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement;
        if (!target.closest('.sync-group-container')) {
            setActiveSyncDropdownPaneId(null);
        }
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
}, [activeSyncDropdownPaneId]);

const isAnyPopupOpen = showCollabModal || showAddTunnelForm || showSettings || showHistoryPalette || Object.values(showSearch).some(Boolean) || !!activeCommentInput || !!activeCommentCardId;

// Drag feedback states for reordering splits
const [draggingPaneId, setDraggingPaneId] = useState<string | null>(null);
const [dragOverPaneId, setDragOverPaneId] = useState<string | null>(null);

const handleSearchChange = (paneId: string, query: string) => {
    setSearchQuery((prev) => ({ ...prev, [paneId]: query }));
    const session = terminalsRef.current[paneId];
    if (session && session.search) {
        const options = searchOptions[paneId] || {};
        session.search.findNext(query, { ...options, incremental: true });
    }
};

const handleSearchNext = (paneId: string) => {
    const query = searchQuery[paneId] || '';
    const session = terminalsRef.current[paneId];
    if (session && session.search && query) {
        const options = searchOptions[paneId] || {};
        session.search.findNext(query, options);
    }
};

const handleSearchPrev = (paneId: string) => {
    const query = searchQuery[paneId] || '';
    const session = terminalsRef.current[paneId];
    if (session && session.search && query) {
        const options = searchOptions[paneId] || {};
        session.search.findPrevious(query, options);
    }
};

const toggleSearch = (paneId: string, show: boolean) => {
    setShowSearch((prev) => ({ ...prev, [paneId]: show }));
    if (!show) {
        setSearchQuery((prev) => ({ ...prev, [paneId]: '' }));
        const session = terminalsRef.current[paneId];
        if (session) {
            session.term.clearSelection();
            session.term.focus();
        }
    }
};

// Drag & Drop paste absolute path helper or split rearrangement
const handleTerminalDrop = (paneId: string, e: React.DragEvent) => {
    e.preventDefault();

    // Check if it is a pane swap (rearranging splits)
    const sourcePaneId = e.dataTransfer.getData('text/plain');
    if (sourcePaneId && activeTabId && (sourcePaneId.startsWith(activeTabId + '-pane') || sourcePaneId === activeTabId)) {
        if (sourcePaneId !== paneId) {
            setTabs((prev) =>
                prev.map((t) => {
                    if (t.id === activeTabId) {
                        const panes = t.panes || [t.id];
                        const idxSource = panes.indexOf(sourcePaneId);
                        const idxTarget = panes.indexOf(paneId);
                        if (idxSource !== -1 && idxTarget !== -1) {
                            const newPanes = [...panes];
                            newPanes[idxSource] = paneId;
                            newPanes[idxTarget] = sourcePaneId;

                            // Trigger xterm refitting on swap
                            setTimeout(() => {
                                newPanes.forEach((pId) => {
                                    try {
                                        safeFit(pId);
                                    } catch { }
                                });
                            }, 50);

                            return { ...t, panes: newPanes };
                        }
                    }
                    return t;
                })
            );
        }
        return;
    }

    // Check if files were dropped from the operating system
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const files = Array.from(e.dataTransfer.files);
        const tab = tabs.find(t => t.id === activeTabId);
        if (!tab) return;

        const paneDir = tab.paneDirectories?.[paneId] || tab.currentDir || '.';

        files.forEach(async (file: any) => {
            const localPath = file.path || '';
            if (!localPath) return;

            const fileName = file.name;
            const session = terminalsRef.current[paneId];

            if (tab.isLocal) {
                // Local Shell pane -> Copy local files
                if (session) {
                    session.term.writeln(`\r\n\x1b[33m[FilePilot] Copying ${fileName} to ${paneDir}...\x1b[0m`);
                }
                try {
                    await invoke('copy_local_files', { sources: [localPath], destDir: paneDir });
                    if (session) {
                        session.term.writeln(`\x1b[32m[FilePilot] Copy complete: ${fileName} -> ${paneDir}\x1b[0m\r\n`);
                    }
                } catch (err: any) {
                    if (session) {
                        session.term.writeln(`\x1b[31m[FilePilot] Copy failed: ${err.toString()}\x1b[0m\r\n`);
                    }
                }
            } else {
                // SSH Remote pane -> Upload via SFTP
                const remotePath = paneDir.endsWith('/') ? `${paneDir}${fileName}` : `${paneDir}/${fileName}`;

                if (session) {
                    session.term.writeln(`\r\n\x1b[33m[FilePilot SFTP] Starting upload of ${fileName} to ${remotePath}...\x1b[0m`);
                }

                try {
                    await invoke('upload_file_via_pty_session', {
                        tabId: paneId,
                        localPath,
                        remotePath
                    });
                    if (session) {
                        session.term.writeln(`\x1b[32m[FilePilot SFTP] Upload successful: ${fileName} -> ${remotePath}\x1b[0m\r\n`);
                    }
                } catch (err: any) {
                    if (session) {
                        session.term.writeln(`\x1b[31m[FilePilot SFTP] Upload failed: ${err.toString()}\x1b[0m\r\n`);
                    }
                }
            }
        });
        return;
    }

    const draggedItem = useFileSystemStore.getState().draggedItem;
    if (draggedItem && draggedItem.entry) {
        let path = draggedItem.entry.path;
        if (path.includes(' ')) {
            path = `"${path}"`;
        }
        const bytes = Array.from(new TextEncoder().encode(path));
        invoke('write_ssh_input', { tabId: paneId, data: bytes }).catch(() => { });

        const session = terminalsRef.current[paneId];
        session?.term.focus();
    }
};

const handleSplitSizeChange = (idx: number, size: number) => {
    if (!activeTabId) return;
    setTabs((prev) =>
        prev.map((t) => {
            if (t.id === activeTabId) {
                const currentSizes = t.splitSizes || [];
                const nextSizes = [...currentSizes];
                for (let i = 0; i <= idx; i++) {
                    if (nextSizes[i] === undefined) {
                        if (i === 0) {
                            nextSizes[i] = t.layout === 'split-v' || t.layout === 'grid' ? 250 : 50;
                        } else {
                            nextSizes[i] = 50;
                        }
                    }
                }
                nextSizes[idx] = Math.round(size);
                return { ...t, splitSizes: nextSizes };
            }
            return t;
        })
    );
};

const handleToggleMaximizePane = (paneId: string) => {
    if (!activeTabId) return;
    setTabs((prev) =>
        prev.map((t) => {
            if (t.id === activeTabId) {
                const isCurrentlyMaximized = t.maximizedPaneId === paneId;
                return {
                    ...t,
                    maximizedPaneId: isCurrentlyMaximized ? undefined : paneId,
                };
            }
            return t;
        })
    );

    // Fit terminals on grid dimensions change
    setTimeout(() => {
        Object.keys(terminalsRef.current).forEach((pId) => {
            try {
                safeFit(pId);
            } catch { }
        });
    }, 50);
    };

    const handleApplyLayoutPreset = (preset: 'single' | 'split-h' | 'split-v' | 'grid' | 'three-col') => {
        const curActiveTabId = activeTabIdRef.current;
        if (!curActiveTabId) return;
        const tab = tabsRef.current.find((t) => t.id === curActiveTabId);
        if (!tab) return;

        let targetLayout: 'single' | 'split-h' | 'split-v' | 'grid-h' | 'grid-v' = 'single';
        let newPanes: string[] = [curActiveTabId];

        if (preset === 'split-h') {
            targetLayout = 'split-h';
            newPanes = [curActiveTabId, `${curActiveTabId}-pane2`];
        } else if (preset === 'split-v') {
            targetLayout = 'split-v';
            newPanes = [curActiveTabId, `${curActiveTabId}-pane2`];
        } else if (preset === 'grid') {
            targetLayout = 'grid-v';
            newPanes = [curActiveTabId, `${curActiveTabId}-pane2`, `${curActiveTabId}-pane3`, `${curActiveTabId}-pane4`];
        } else if (preset === 'three-col') {
            targetLayout = 'split-h';
            newPanes = [curActiveTabId, `${curActiveTabId}-pane2`, `${curActiveTabId}-pane3`];
        }

        if (tab.isCollabGuest) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout_request',
                    action: 'set_layout',
                    layout: targetLayout,
                    panes: newPanes,
                    activePaneId: newPanes[0],
                },
            }).catch(() => { });
            return;
        }

        setTabs((prev) =>
            prev.map((t) =>
                t.id === curActiveTabId
                    ? {
                        ...t,
                        layout: targetLayout,
                        panes: newPanes,
                        activePaneId: newPanes[0],
                        splitSizes: undefined,
                    }
                    : t
            )
        );

        // Trigger connections for new panes
        newPanes.forEach((pId) => {
            if (pId !== curActiveTabId) {
                connTriggerRef.current[pId] = (connTriggerRef.current[pId] || 0) + 1;
            }
        });
        setConnTrigger((t) => t + 1);

        if (tab.isCollabHost) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout',
                    layout: targetLayout,
                    panes: newPanes,
                    activePaneId: newPanes[0],
                },
            }).catch(() => { });
        }

        // Fit cells for all active terminals
        setTimeout(() => {
            Object.keys(terminalsRef.current).forEach((pId) => {
                try {
                    safeFit(pId);
                } catch { }
            });
        }, 50);
    };

    // Add a new split pane (up to 4 max)
    const handleAddNewSplit = () => {
        const curActiveTabId = activeTabIdRef.current;
        if (!curActiveTabId) return;
        const tab = tabsRef.current.find((t) => t.id === curActiveTabId);
        if (!tab) return;

        const activePanes = tab.panes || [curActiveTabId];
        if (activePanes.length >= 4) return; // Cap at 4 splits

        const nextIndex = activePanes.length + 1;
        const newPaneId = `${curActiveTabId}-pane${nextIndex}`;
        const newPanes = [...activePanes, newPaneId];

        // Progression layout rules:
        // 2 panes -> split-h (columns)
        // 3 panes -> grid-h (horizontal grid)
        // 4 panes -> grid-v (quad grid)
        let targetLayout = tab.layout || 'single';
        if (newPanes.length === 2) {
            targetLayout = 'split-h';
        } else if (newPanes.length === 3) {
            targetLayout = 'grid-h';
        } else if (newPanes.length === 4) {
            targetLayout = 'grid-v';
        }

        if (tab.isCollabGuest) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout_request',
                    action: 'add_split',
                    layout: targetLayout,
                    panes: newPanes,
                    activePaneId: newPaneId,
                },
            }).catch(() => { });
            return;
        }

        setTabs((prev) =>
            prev.map((t) =>
                t.id === curActiveTabId
                    ? {
                        ...t,
                        layout: targetLayout,
                        panes: newPanes,
                        activePaneId: newPaneId,
                        splitSizes: undefined,
                    }
                    : t
            )
        );

        if (tab.isCollabHost) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout',
                    layout: targetLayout,
                    panes: newPanes,
                    activePaneId: newPaneId,
                },
            }).catch(() => { });
        }

        // Trigger connection for the new split pane
        connTriggerRef.current[newPaneId] = (connTriggerRef.current[newPaneId] || 0) + 1;
        setConnTrigger((t) => t + 1);
    };

    // Rearrange existing splits layout mode without adding/removing panes
    const handleSetLayout = (layoutMode: 'split-h' | 'split-v' | 'grid-h' | 'grid-v' | 'rows-3-1' | 'rows-1-3') => {
        const curActiveTabId = activeTabIdRef.current;
        if (!curActiveTabId) return;
        const tab = tabsRef.current.find((t) => t.id === curActiveTabId);
        if (tab && tab.isCollabGuest) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout_request',
                    action: 'set_layout',
                    layout: layoutMode,
                },
            }).catch(() => { });
            return;
        }

        setTabs((prev) =>
            prev.map((t) =>
                t.id === curActiveTabId
                    ? {
                        ...t,
                        layout: layoutMode,
                        splitSizes: undefined,
                    }
                    : t
            )
        );
        if (tab && tab.isCollabHost) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout',
                    layout: layoutMode,
                    panes: tab.panes || [curActiveTabId],
                    activePaneId: tab.activePaneId || curActiveTabId,
                },
            }).catch(() => { });
        }

        // Fit cells for all active terminals
        setTimeout(() => {
            const activePanes = terminalsRef.current;
            Object.keys(activePanes).forEach((pId) => {
                try {
                    safeFit(pId);
                } catch { }
            });
        }, 50);
    };

    const handleClosePane = (paneIdToClose: string) => {
        const curActiveTabId = activeTabIdRef.current;
        if (!curActiveTabId) return;
        const tab = tabsRef.current.find((t) => t.id === curActiveTabId);
        if (!tab) return;

        if (tab.isCollabGuest) {
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout_request',
                    action: 'close_pane',
                    paneIdToClose: paneIdToClose,
                },
            }).catch(() => { });
            return;
        }

        const activePanes = tab.panes || [curActiveTabId];
        if (activePanes.length <= 1) return; // Cannot close the last pane

        // Close PTY session on backend
        invoke('close_ssh_pty', { tabId: paneIdToClose }).catch(() => { });

        // Clean up terminal reference
        const session = terminalsRef.current[paneIdToClose];
        if (session) {
            if (session.unlisten) session.unlisten();
            session.term.dispose();
            delete terminalsRef.current[paneIdToClose];
        }

        const newPanes = activePanes.filter((id: string) => id !== paneIdToClose);
        const newActivePaneId = tab.activePaneId === paneIdToClose ? newPanes[newPanes.length - 1] : tab.activePaneId;

        setTabs((prev) =>
            prev.map((t) =>
                t.id === curActiveTabId
                    ? {
                        ...t,
                        layout: newPanes.length > 2 ? 'grid' : (t.layout === 'grid' ? 'split-h' : t.layout),
                        panes: newPanes,
                        activePaneId: newActivePaneId,
                        maximizedPaneId: t.maximizedPaneId === paneIdToClose ? undefined : t.maximizedPaneId,
                        splitSizes: undefined,
                    }
                    : t
            )
        );

        if (tab.isCollabHost) {
            const targetLayout = newPanes.length > 2 ? 'grid' : (tab.layout === 'grid' ? 'split-h' : tab.layout);
            invoke('send_collab_msg', {
                tabId: curActiveTabId,
                msg: {
                    type: 'layout',
                    layout: targetLayout,
                    panes: newPanes,
                    activePaneId: newActivePaneId,
                },
            }).catch(() => { });
        }
    };

    const handlePaneFocus = (paneId: string) => {
        if (!activeTabId) return;
        const tab = tabsRef.current.find((t) => t.id === activeTabId);
        if (tab && tab.isCollabHost && isPresentingRef.current) {
            invoke('send_collab_msg', {
                tabId: activeTabId,
                msg: {
                    type: 'presenter_focus',
                    pane_id: paneId,
                },
            }).catch(() => { });
        }

        setTabs((prev) =>
            prev.map((t) => (t.id === activeTabId ? { ...t, activePaneId: paneId } : t))
        );
        const session = terminalsRef.current[paneId];
        if (session && !isAnyPopupOpen) {
            session.term.focus();
        }
    };

    const reportCursorPosition = (paneId: string, term: any) => {
        const activeTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
        if (!activeTab) return;
        const isCollab = activeTab.isCollabHost || activeTab.isCollabGuest;
        if (!isCollab) return;

        const buffer = term.buffer.active;
        const absoluteRow = buffer.baseY + buffer.cursorY;
        const { logicalLineText, charIndex } = getLogicalPosition(term, absoluteRow, buffer.cursorX);
        invoke('send_collab_msg', {
            tabId: paneId,
            msg: {
                type: 'cursor',
                username: collabUsername,
                system_name: collabSystemNameRef.current,
                col: buffer.cursorX,
                row: buffer.cursorY,
                absoluteRow,
                logicalLineText,
                charIndex,
                paneId,
            },
        }).catch(() => { });
    };

    const terminalElementsRef = useRef<Record<string, HTMLDivElement>>({});

    const bindTerminalEl = (paneId: string, el: HTMLDivElement | null) => {
        if (el) {
            terminalElementsRef.current[paneId] = el;
            const session = terminalsRef.current[paneId];
            if (session) {
                if (session.term.element !== el) {
                    el.innerHTML = '';
                    session.term.open(el);
                    safeLoadLigatures(session.term);
                    safeFit(paneId);

                    const tab = tabsRef.current.find((t) => t.id === activeTabId);
                    if (tab && paneId === tab.activePaneId && !isAnyPopupOpen) {
                        session.term.focus();
                    }
                }
            }

            // DOM-level focus listener to coordinate pane selection on viewport clicks
            const handleFocus = () => {
                const tab = tabsRef.current.find((t) => t.id === activeTabId);
                if (tab && tab.activePaneId !== paneId) {
                    setTabs((prev) =>
                        prev.map((t) => (t.id === activeTabId ? { ...t, activePaneId: paneId } : t))
                    );
                }
            };

            const handleMouseUp = (e: MouseEvent) => {
                const session = terminalsRef.current[paneId];
                if (session && session.term) {
                    if (commentsModeRef.current) {
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = el.getBoundingClientRect();
                        const clickX = e.clientX - rect.left - 8;
                        const clickY = e.clientY - rect.top - 8;

                        const charWidth = (session.term as any)._core?._renderService?.dimensions?.actualCellWidth || 8;
                        const charHeight = (session.term as any)._core?._renderService?.dimensions?.actualCellHeight || 15;

                        const col = Math.max(0, Math.floor(clickX / charWidth));
                        const row = Math.max(0, Math.floor(clickY / charHeight));
                        const absoluteRow = session.term.buffer.active.baseY + row;
                        const sel = session.term.getSelectionPosition();
                        const clickPos = getLogicalPosition(session.term, absoluteRow, col);

                        let startLogicalLineText = '';
                        let startCharIndex = 0;
                        let endLogicalLineText = '';
                        let endCharIndex = 0;
                        if (sel) {
                            const startPos = getLogicalPosition(session.term, sel.start.y, sel.start.x);
                            startLogicalLineText = startPos.logicalLineText;
                            startCharIndex = startPos.charIndex;
                            const endPos = getLogicalPosition(session.term, sel.end.y, sel.end.x);
                            endLogicalLineText = endPos.logicalLineText;
                            endCharIndex = endPos.charIndex;
                        }

                        setActiveCommentInput({
                            paneId,
                            col,
                            row,
                            absoluteRow,
                            logicalLineText: clickPos.logicalLineText,
                            charIndex: clickPos.charIndex,
                            x: e.clientX - rect.left,
                            y: e.clientY - rect.top,
                            selection: sel ? {
                                startX: sel.start.x,
                                startY: sel.start.y,
                                endX: sel.end.x,
                                endY: sel.end.y,
                                startLogicalLineText,
                                startCharIndex,
                                endLogicalLineText,
                                endCharIndex,
                            } : undefined,
                        });
                        session.term.clearSelection();
                        setCommentsMode(false);
                        return;
                    }

                    if (e.altKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = el.getBoundingClientRect();
                        const clickX = e.clientX - rect.left - 8;
                        const clickY = e.clientY - rect.top - 8;

                        const charWidth = (session.term as any)._core?._renderService?.dimensions?.actualCellWidth || 8;
                        const charHeight = (session.term as any)._core?._renderService?.dimensions?.actualCellHeight || 15;

                        const col = Math.max(0, Math.floor(clickX / charWidth));
                        const row = Math.max(0, Math.floor(clickY / charHeight));

                        triggerLocalPing(paneId, col, row, collabUsername);

                        invoke('send_collab_msg', {
                            tabId: paneId,
                            msg: {
                                type: 'ping',
                                username: collabUsername,
                                col,
                                row,
                            },
                        }).catch(() => { });
                    } else if (e.shiftKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = el.getBoundingClientRect();
                        const clickY = e.clientY - rect.top;
                        const charHeight = (session.term as any)._core?._renderService?.dimensions?.actualCellHeight || 15;
                        const row = Math.max(0, Math.floor(clickY / charHeight));

                        const key = `${paneId}-${row}`;
                        setHighlightedLines((prev) => ({
                            ...prev,
                            [key]: { username: collabUsername, timestamp: Date.now() },
                        }));
                        setTimeout(() => {
                            setHighlightedLines((prev) => {
                                const copy = { ...prev };
                                delete copy[key];
                                return copy;
                            });
                        }, 5000);

                        invoke('send_collab_msg', {
                            tabId: paneId,
                            msg: {
                                type: 'line_highlight',
                                pane_id: paneId,
                                row,
                                username: collabUsername,
                            },
                        }).catch(() => { });
                    } else {
                        setTimeout(() => {
                            reportCursorPosition(paneId, session.term);
                        }, 50);
                    }
                }
            };

            el.addEventListener('focusin', handleFocus);
            (el as any)._focusHandler = handleFocus;
            el.addEventListener('mouseup', handleMouseUp);
            (el as any)._mouseupHandler = handleMouseUp;
        } else {
            const oldEl = terminalElementsRef.current[paneId];
            if (oldEl) {
                if ((oldEl as any)._focusHandler) {
                    oldEl.removeEventListener('focusin', (oldEl as any)._focusHandler);
                }
                if ((oldEl as any)._mouseupHandler) {
                    oldEl.removeEventListener('mouseup', (oldEl as any)._mouseupHandler);
                }
            }
            delete terminalElementsRef.current[paneId];
        }
    };

    const safeLoadLigatures = (term: Terminal) => {
        try {
            const ligaturesAddon = new LigaturesAddon();
            term.loadAddon(ligaturesAddon);
        } catch (err) {
            console.warn('Failed to load xterm LigaturesAddon:', err);
        }
    };

    const ensureTerminalConnected = (paneId: string, tab: TerminalTab, mfaResponse?: string) => {
        let session = terminalsRef.current[paneId];
        if (session) return;

        const activeTermSettings = useTerminalSettingsStore.getState().settings;
        const themeConfig = TERMINAL_THEMES[activeTermSettings.themeName] || TERMINAL_THEMES['slate-green'];

        invoke('get_pty_session_history', { tabId: paneId })
            .then((bytes: any) => {
                console.log(`[Multi-Window] Attaching to existing backend PTY session for pane: ${paneId}`);
                
                const term = new Terminal({
                    cursorBlink: activeTermSettings.cursorBlink,
                    fontSize: activeTermSettings.fontSize,
                    lineHeight: activeTermSettings.lineHeight,
                    fontFamily: activeTermSettings.fontFamily,
                    cursorStyle: activeTermSettings.cursorStyle,
                    scrollback: activeTermSettings.scrollback || 5000,
                    theme: {
                        background: themeConfig.background,
                        foreground: themeConfig.foreground,
                        cursor: themeConfig.cursor,
                        black: themeConfig.black,
                        red: themeConfig.red,
                        green: themeConfig.green,
                        yellow: themeConfig.yellow,
                        blue: themeConfig.blue,
                        magenta: themeConfig.magenta,
                        cyan: themeConfig.cyan,
                        white: themeConfig.white,
                    },
                });

                const fitAddon = new FitAddon();
                term.loadAddon(fitAddon);

                const searchAddon = new SearchAddon();
                term.loadAddon(searchAddon);

                if (activeTermSettings.webgl) {
                    try {
                        const webglAddon = new WebglAddon();
                        term.loadAddon(webglAddon);
                    } catch (err) {
                        console.warn('Failed to load xterm WebglAddon, falling back to canvas:', err);
                    }
                }

                if (activeTermSettings.imageAddon) {
                    try {
                        const imageAddon = new ImageAddon();
                        term.loadAddon(imageAddon);
                    } catch (err) {
                        console.warn('Failed to load xterm ImageAddon:', err);
                    }
                }

                const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                const decoder = getDecoder(paneId, encoding);
                const decoded = decoder.decode(new Uint8Array(bytes as number[]), { stream: true });
                if (decoded) {
                    term.write(decoded);
                }

                updateTabStatus(tab.id, 'connected');

                import('@tauri-apps/api/event').then(async ({ listen }) => {
                    const eventName = tab.isLocal ? `local-stdout:${paneId}` : `ssh-stdout:${paneId}`;
                    const unlistenStdout = await listen<number[]>(eventName, (event) => {
                        const bytes = event.payload;
                        const decoded = decoder.decode(new Uint8Array(bytes), { stream: true });
                        if (!decoded) return;
                        term.write(decoded);

                        if (isRecordingRef.current[paneId]) {
                            if (!recordingLogsRef.current[paneId]) {
                                recordingLogsRef.current[paneId] = [];
                            }
                            recordingLogsRef.current[paneId].push({ time: Date.now(), type: 'output', data: decoded });
                        }
                        if (recordingsRef.current[paneId]) {
                            recordStdoutFrame(paneId, decoded);
                        }
                    });

                    const closedEvent = tab.isLocal ? `local-closed:${paneId}` : `ssh-closed:${paneId}`;
                    const unlistenClosed = await listen<void>(closedEvent, () => {
                        updateTabStatus(tab.id, 'disconnected');
                        term.writeln(tab.isLocal ? '\r\n\x1b[31mLocal shell closed.\x1b[0m' : '\r\n\x1b[31mSSH connection closed.\x1b[0m');
                    });

                    if (terminalsRef.current[paneId]) {
                        terminalsRef.current[paneId].unlisten = () => {
                            unlistenStdout();
                            unlistenClosed();
                        };
                    }
                });

                term.onData((data) => {
                    if (isInputsLockedRef.current) return;
                    const group = paneBroadcastGroupsRef.current[paneId];
                    if (group) {
                        const targetPanes = Object.entries(paneBroadcastGroupsRef.current)
                            .filter(([_, g]) => g === group)
                            .map(([pId]) => pId);
                        for (const pId of targetPanes) {
                            invoke('write_ssh_input_str', { tabId: pId, text: data, encoding }).catch(() => { });
                        }
                    } else {
                        invoke('write_ssh_input_str', { tabId: paneId, text: data, encoding }).catch(() => { });
                    }
                });

                term.onResize(({ cols, rows }) => {
                    if ((term as any).isProgrammaticResizing) return;
                    invoke('resize_ssh_pty', { tabId: paneId, cols, rows }).catch(() => { });
                });

                terminalsRef.current[paneId] = { term, fit: fitAddon, search: searchAddon };
                const el = terminalElementsRef.current[paneId];
                if (el) {
                    el.innerHTML = '';
                    term.open(el);
                    safeLoadLigatures(term);
                    if (term.element && term.element.getBoundingClientRect().width > 0) { try { fitAddon.fit(); } catch {} }
                    if (!isAnyPopupOpen) {
                        term.focus();
                    }
                }
            })
            .catch(() => {
                if (activeTermSettings.autoLogAllSessions) {
                    setLoggingPaneIds((prev) => ({ ...prev, [paneId]: true }));
                }

        // Create new xterm terminal
        const term = new Terminal({
            cursorBlink: activeTermSettings.cursorBlink,
            fontSize: activeTermSettings.fontSize,
            lineHeight: activeTermSettings.lineHeight,
            fontFamily: activeTermSettings.fontFamily,
            cursorStyle: activeTermSettings.cursorStyle,
            scrollback: activeTermSettings.scrollback || 5000,
            theme: {
                background: themeConfig.background,
                foreground: themeConfig.foreground,
                cursor: themeConfig.cursor,
                black: themeConfig.black,
                red: themeConfig.red,
                green: themeConfig.green,
                yellow: themeConfig.yellow,
                blue: themeConfig.blue,
                magenta: themeConfig.magenta,
                cyan: themeConfig.cyan,
                white: themeConfig.white,
            },
        });

        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);

        const searchAddon = new SearchAddon();
        term.loadAddon(searchAddon);

        if (activeTermSettings.webgl) {
            try {
                const webglAddon = new WebglAddon();
                term.loadAddon(webglAddon);
            } catch (err) {
                console.warn('Failed to load xterm WebglAddon, falling back to canvas:', err);
            }
        }

        if (activeTermSettings.imageAddon) {
            try {
                const imageAddon = new ImageAddon();
                term.loadAddon(imageAddon);
            } catch (err) {
                console.warn('Failed to load xterm ImageAddon:', err);
            }
        }



        term.onTitleChange((title) => {
            if (title && title.trim()) {
                setTabs((prev) =>
                    prev.map((t) => (t.id === tab.id ? { ...t, name: title.trim() } : t))
                );
            }
        });

        term.onBell(() => {
            // Visual bell
            setBellPanes((prev) => ({ ...prev, [paneId]: true }));
            setTimeout(() => {
                setBellPanes((prev) => ({ ...prev, [paneId]: false }));
            }, 300);

            // Audio chime using Web Audio API
            try {
                const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
                const osc = audioCtx.createOscillator();
                const gain = audioCtx.createGain();
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.type = 'sine';
                osc.frequency.value = 800; // Premium chime tone
                gain.gain.setValueAtTime(0.04, audioCtx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.15);
                osc.start();
                osc.stop(audioCtx.currentTime + 0.15);
            } catch (e) {
                console.warn('Audio Context failed for bell:', e);
            }
        });

        term.onCursorMove(() => {
            const col = term.buffer.active.cursorX;
            const row = term.buffer.active.cursorY;
            setCursorCoords((prev) => {
                const existing = prev[paneId];
                if (existing && existing.col === col && existing.row === row) {
                    return prev;
                }
                return {
                    ...prev,
                    [paneId]: { col, row }
                };
            });
        });

        term.onScroll(() => {
            setScrollNonce((prev) => prev + 1);
        });

        term.onCursorMove(() => {
            const col = term.buffer.active.cursorX;
            const row = term.buffer.active.cursorY;
            setCursorCoords((prev) => {
                const existing = prev[paneId];
                if (existing && existing.col === col && existing.row === row) {
                    return prev;
                }
                return {
                    ...prev,
                    [paneId]: { col, row }
                };
            });
        });

        // Register operating system command (OSC 7) handler for precise shell integration
        term.parser.registerOscHandler(7, (data) => {
            try {
                if (data.startsWith('file://')) {
                    const url = new URL(data);
                    let path = url.pathname;
                    path = decodeURIComponent(path);
                    if (path.match(/^\/[A-Za-z]:/)) {
                        path = path.slice(1);
                    }
                    updateTabDirectory(tab.id, path, paneId);

                    // Synchronize folder manager panel if autoFollow is enabled
                    if (autoFollowRef.current) {
                        const activeConn = useConnectionStore.getState().activeConnection;
                        if (activeConn && !tab.isLocal) {
                            const sftpTarget = translateSshToSftp(path, tab.user, tab.homeDir, tab.sftpHomeDir);
                            useFileSystemStore.getState().navigateRemote(activeConn.connection_id, sftpTarget);
                        } else {
                            useFileSystemStore.getState().navigateLocal(path);
                        }
                    }
                }
            } catch (err) {
                console.warn('Failed to parse OSC 7 path sequence:', err);
            }
            return true; // handled
        });

        // Auto-copy on text selection and broadcast
        term.onSelectionChange(() => {
            const activeTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
            const isCollab = activeTab && (activeTab.isCollabHost || activeTab.isCollabGuest);
            const activeTermSettings = useTerminalSettingsStore.getState().settings;

            if (term.hasSelection()) {
                if (activeTermSettings.copyOnSelect !== false) {
                    const selectedText = term.getSelection();
                    navigator.clipboard.writeText(selectedText).catch(() => { });
                }

                if (isCollab) {
                    const sel = term.getSelectionPosition();

                    let startLogicalLineText = '';
                    let startCharIndex = 0;
                    let endLogicalLineText = '';
                    let endCharIndex = 0;
                    if (sel) {
                        const startPos = getLogicalPosition(term, sel.start.y, sel.start.x);
                        startLogicalLineText = startPos.logicalLineText;
                        startCharIndex = startPos.charIndex;
                        const endPos = getLogicalPosition(term, sel.end.y, sel.end.x);
                        endLogicalLineText = endPos.logicalLineText;
                        endCharIndex = endPos.charIndex;
                    }

                    console.log('[Collab Debug] Sending selection: ' + JSON.stringify({
                        sel,
                        startLogicalLineText,
                        startCharIndex,
                        endLogicalLineText,
                        endCharIndex
                    }));

                    invoke('send_collab_msg', {
                        tabId: paneId,
                        msg: {
                            type: 'selection',
                            username: collabUsername,
                            paneId,
                            selection: sel ? {
                                startX: sel.start.x,
                                startY: sel.start.y,
                                endX: sel.end.x,
                                endY: sel.end.y,
                                viewportY: term.buffer.active.viewportY,
                                startLogicalLineText,
                                startCharIndex,
                                endLogicalLineText,
                                endCharIndex,
                            } : null,
                        },
                    }).catch(() => { });
                }
            } else if (isCollab) {
                invoke('send_collab_msg', {
                    tabId: paneId,
                    msg: {
                        type: 'selection',
                        username: collabUsername,
                        paneId,
                        selection: null,
                    },
                }).catch(() => { });
            }
        });

        terminalsRef.current[paneId] = { term, fit: fitAddon, search: searchAddon };


        // Bind DOM container if already rendered
        const el = terminalElementsRef.current[paneId];
        if (el) {
            el.innerHTML = '';
            term.open(el);
            safeLoadLigatures(term);
            if (term.element && term.element.getBoundingClientRect().width > 0) { try { fitAddon.fit(); } catch {} }
            if (!isAnyPopupOpen) {
                term.focus();
            }
        }

        term.attachCustomKeyEventHandler((e) => {
            // Per-Pane Zoom Hotkeys
            if (e.ctrlKey && (e.key === '=' || e.key === '+')) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    const currentSize = term.options.fontSize || 12;
                    term.options.fontSize = Math.min(36, currentSize + 1);
                    setTimeout(() => {
                        try { fitAddon.fit(); } catch {}
                    }, 50);
                }
                return false;
            }
            if (e.ctrlKey && e.key === '-') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    const currentSize = term.options.fontSize || 12;
                    term.options.fontSize = Math.max(6, currentSize - 1);
                    setTimeout(() => {
                        try { fitAddon.fit(); } catch {}
                    }, 50);
                }
                return false;
            }
            if (e.ctrlKey && e.key === '0') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    const activeTermSettings = useTerminalSettingsStore.getState().settings;
                    term.options.fontSize = activeTermSettings.fontSize || 12.5;
                    setTimeout(() => {
                        try { fitAddon.fit(); } catch {}
                    }, 50);
                }
                return false;
            }

            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    setCommentsMode((prev) => !prev);
                }
                return false;
            }

            const shortcuts = useShortcutStore.getState().shortcuts;

            if (matchShortcut(e, shortcuts.toggleMacros)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    setShowMacroPanel((prev) => !prev);
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.splitHorizontal)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    splitPaneHorizontal();
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.splitVertical)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    splitPaneVertical();
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.focusNextPane)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    focusNextPane();
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.focusPrevPane)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    focusPrevPane();
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.toggleZoomPane)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    toggleZoomFocusedPane();
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.searchHistory)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    openCommandHistoryPalette();
                }
                return false;
            }
            if (matchShortcut(e, shortcuts.askAi)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    setShowCursorAiPopover((prev) => ({
                        ...prev,
                        [paneId]: !prev[paneId],
                    }));
                }
                return false;
            }

            // Next tab shortcut Ctrl + Alt + ArrowRight / focus next tab
            if ((e.ctrlKey || e.metaKey) && e.altKey && e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown' && tabsRef.current.length > 1) {
                    const idx = tabsRef.current.findIndex(t => t.id === activeTabIdRef.current);
                    if (idx !== -1) {
                        const nextIdx = (idx + 1) % tabsRef.current.length;
                        setActiveTabId(tabsRef.current[nextIdx].id);
                    }
                }
                return false;
            }

            // Prev tab shortcut Ctrl + Alt + ArrowLeft / focus prev tab
            if ((e.ctrlKey || e.metaKey) && e.altKey && e.key === 'ArrowLeft') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown' && tabsRef.current.length > 1) {
                    const idx = tabsRef.current.findIndex(t => t.id === activeTabIdRef.current);
                    if (idx !== -1) {
                        const prevIdx = (idx - 1 + tabsRef.current.length) % tabsRef.current.length;
                        setActiveTabId(tabsRef.current[prevIdx].id);
                    }
                }
                return false;
            }

            // New tab shortcut Ctrl + Alt + T
            if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 't') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    handleAddTab();
                }
                return false;
            }

            // Close tab shortcut Ctrl + Alt + W
            if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'w') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown' && activeTabIdRef.current) {
                    handleCloseTab(activeTabIdRef.current);
                }
                return false;
            }

            // Paste shortcut Ctrl+V / Cmd+V
            if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    handlePasteAttempt(paneId);
                }
                return false;
            }

            // Paste shortcut Shift+Insert
            if (e.shiftKey && e.key === 'Insert') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    handlePasteAttempt(paneId);
                }
                return false;
            }

            // Find search overlay keyboard shortcut: Ctrl+F / Cmd+F
            if (e.ctrlKey && e.key === 'f') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') {
                    toggleSearch(paneId, true);
                }
                return false;
            }

            if (showSuggestionsRef.current) {
                const isControlKey = e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Tab' || e.key === 'Escape';
                if (isControlKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.type === 'keydown') {
                        if (e.key === 'ArrowDown') {
                            setActiveIndex((prev) => (prev + 1) % suggestionsRef.current.length);
                        } else if (e.key === 'ArrowUp') {
                            setActiveIndex((prev) => (prev - 1 + suggestionsRef.current.length) % suggestionsRef.current.length);
                        } else if (e.key === 'Tab') {
                            acceptSuggestionRef.current();
                        } else if (e.key === 'Escape') {
                            setShowSuggestions(false);
                        }
                    }
                    return false;
                }
                if (e.key === 'Enter') {
                    if (e.type === 'keydown') {
                        setShowSuggestions(false);
                    }
                }
            }
            return true;
        });

        if (!tab.host && !tab.isLocal) {
            term.writeln('\x1b[31mSSH PTY Session Config Missing\x1b[0m');
            term.writeln('\x1b[90mConfigure remote connection details above to start.\x1b[0m');
            updateTabStatus(tab.id, 'disconnected');
            return;
        }

        if (tab.isCollabGuest) {
            const setupCollabListeners = () => {
                updateTabStatus(tab.id, 'connected');
                term.reset();

                // Send initial size request to host to force sync on join
                invoke('send_collab_msg', {
                    tabId: paneId,
                    msg: {
                        type: 'resize_request',
                        pane_id: paneId,
                        cols: term.cols,
                        rows: term.rows,
                    },
                }).catch(() => { });

                // Hook stdout and collab-cursor events from backend
                import('@tauri-apps/api/event').then(async ({ listen }) => {
                    const unlistenStdout = await listen<number[]>(`ssh-stdout:${paneId}`, (event) => {
                        const bytes = event.payload;
                        const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                        const decoder = getDecoder(paneId, encoding);
                        const decoded = decoder.decode(new Uint8Array(bytes), { stream: true });
                        if (!decoded) return;

                        term.write(decoded);
                        if (isRecordingRef.current[paneId]) {
                            if (!recordingLogsRef.current[paneId]) {
                                recordingLogsRef.current[paneId] = [];
                            }
                            recordingLogsRef.current[paneId].push({ time: Date.now(), type: 'output', data: decoded });
                        }
                        if (recordingsRef.current[paneId]) {
                            recordStdoutFrame(paneId, decoded);
                        }

                        if (tab.id !== activeTabIdRef.current) {
                            setActivityTabIds(prev => ({ ...prev, [tab.id]: true }));
                        }
                    });

                    const unlistenMsg = await listen<any>(`collab-msg:${tab.id}`, (event) => {
                        const msg = event.payload;
                        console.log('[Collab Debug] Received collab-msg block 1: ' + JSON.stringify(msg));
                        if (msg.type === 'cursor') {
                            setTeammateCursors((prev) => ({
                                ...prev,
                                [msg.username]: {
                                    col: msg.col,
                                    row: msg.row,
                                    username: msg.username,
                                    systemName: msg.system_name || 'PC',
                                    lastUpdate: Date.now(),
                                },
                            }));
                        } else if (msg.type === 'layout') {
                            setTabs((prev) =>
                                prev.map((t) => {
                                    if (t.id === tab.id) {
                                        return {
                                            ...t,
                                            layout: msg.layout,
                                            panes: msg.panes,
                                            activePaneId: msg.activePaneId,
                                        };
                                    }
                                    return t;
                                })
                            );
                        } else if (msg.type === 'resize') {
                            if (msg.pane_id === paneId) {
                                (term as any).isProgrammaticResizing = true;
                                term.resize(msg.cols, msg.rows);
                                (term as any).isProgrammaticResizing = false;
                            }
                        } else if (msg.type === 'input_lock') {
                            setIsInputsLocked(msg.locked);
                        } else if (msg.type === 'chat_msg') {
                            setChatMessages((prev) => ({
                                ...prev,
                                [tab.id]: [...(prev[tab.id] || []), { sender: msg.sender, text: msg.text, timestamp: Date.now() }],
                            }));
                            setUnreadChatCount((prev) => ({
                                ...prev,
                                [tab.id]: (prev[tab.id] || 0) + 1,
                            }));
                        } else if (msg.type === 'line_highlight') {
                            const key = `${msg.pane_id}-${msg.line_index}`;
                            setHighlightedLines((prev) => ({
                                ...prev,
                                [key]: { username: msg.username, timestamp: Date.now() },
                            }));
                            setTimeout(() => {
                                setHighlightedLines((prev) => {
                                    const copy = { ...prev };
                                    delete copy[key];
                                    return copy;
                                });
                            }, 5005);
                        } else if (msg.type === 'new_comment') {
                            setComments((prev) => ({
                                ...prev,
                                [msg.pane_id]: [...(prev[msg.pane_id] || []), msg.comment]
                            }));
                        } else if (msg.type === 'delete_comment') {
                            setComments((prev) => ({
                                ...prev,
                                [msg.pane_id]: (prev[msg.pane_id] || []).filter((c) => c.id !== msg.comment_id)
                            }));
                        } else if (msg.type === 'draw') {
                            window.dispatchEvent(new CustomEvent(`draw-collab:${msg.pane_id}`, { detail: msg }));
                        } else if (msg.type === 'clear_draw') {
                            window.dispatchEvent(new CustomEvent(`clear-draw-canvas:${msg.pane_id}`));
                        } else if (msg.type === 'selection') {
                            if (msg.selection) {
                                setTeammateSelections((prev) => ({
                                    ...prev,
                                    [`${msg.paneId}-${msg.username}`]: {
                                        startX: msg.selection.startX,
                                        startY: msg.selection.startY,
                                        endX: msg.selection.endX,
                                        endY: msg.selection.endY,
                                        startLogicalLineText: msg.selection.startLogicalLineText,
                                        startCharIndex: msg.selection.startCharIndex,
                                        endLogicalLineText: msg.selection.endLogicalLineText,
                                        endCharIndex: msg.selection.endCharIndex,
                                        paneId: msg.paneId,
                                        username: msg.username,
                                        lastUpdate: Date.now(),
                                    }
                                }));
                            } else {
                                setTeammateSelections((prev) => {
                                    const copy = { ...prev };
                                    delete copy[`${msg.paneId}-${msg.username}`];
                                    return copy;
                                });
                            }
                        } else if (msg.type === 'voice_pcm') {
                            if (msg.sender !== collabUsernameRef.current) {
                                playAudioChunk(msg.sender, msg.data, msg.sampleRate);
                                setSpeakingPeers((prev) => ({
                                    ...prev,
                                    [msg.sender]: true,
                                }));
                                if (speakingTimeoutRefs.current[msg.sender]) {
                                    clearTimeout(speakingTimeoutRefs.current[msg.sender]);
                                }
                                speakingTimeoutRefs.current[msg.sender] = setTimeout(() => {
                                    setSpeakingPeers((prev) => ({
                                        ...prev,
                                        [msg.sender]: false,
                                    }));
                                }, 500);
                            }
                        }
                    });

                    const unlistenClosed = await listen<void>(`ssh-closed:${paneId}`, () => {
                        updateTabStatus(tab.id, 'disconnected');
                        term.writeln('\r\n\x1b[31mCollaboration Session disconnected.\x1b[0m');
                    });

                    if (!activeListenersRef.current[paneId]) {
                        activeListenersRef.current[paneId] = [];
                    }
                    activeListenersRef.current[paneId].push(unlistenStdout, unlistenMsg, unlistenClosed);

                    if (terminalsRef.current[paneId]) {
                        terminalsRef.current[paneId].unlisten = () => {
                            cleanupPaneListeners(paneId);
                        };
                    }
                });

                // Redirect keyboard inputs to PTY
                term.onData((data) => {
                    if (isInputsLockedRef.current) return;
                    const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                    const group = paneBroadcastGroupsRef.current[paneId];
                    if (group) {
                        const targetPanes = Object.entries(paneBroadcastGroupsRef.current)
                            .filter(([_, g]) => g === group)
                            .map(([pId]) => pId);
                        for (const pId of targetPanes) {
                            invoke('write_ssh_input_str', { tabId: pId, text: data, encoding }).catch(() => { });
                        }
                    } else {
                        invoke('write_ssh_input_str', { tabId: paneId, text: data, encoding }).catch(() => { });
                    }
                    reportCursorPosition(paneId, term);
                });

                term.onKey(() => {
                    setTimeout(() => {
                        reportCursorPosition(paneId, term);
                    }, 10);
                });

                term.onScroll(() => {
                    setScrollNonce((n) => n + 1);
                });
            };

            if (tab.connectionStatus === 'connected') {
                if (paneId !== tab.id) {
                    invoke('register_guest_split_pane', {
                        mainTabId: tab.id,
                        splitPaneId: paneId,
                    })
                        .then(() => {
                            setupCollabListeners();
                        })
                        .catch((err: any) => {
                            console.error("Failed to register guest split pane on backend:", err);
                            setupCollabListeners();
                        });
                } else {
                    setupCollabListeners();
                }
            } else {
                updateTabStatus(tab.id, 'connecting');
                term.writeln('\x1b[90mConnecting to Collaboration Host...\x1b[0m');

                invoke('join_collab_session', {
                    address: tab.collabAddress,
                    tabId: paneId,
                    password: tab.collabPassword || undefined,
                })
                    .then(() => {
                        setupCollabListeners();
                    })
                    .catch((err: any) => {
                        updateTabStatus(tab.id, 'disconnected');
                        term.writeln(`\r\n\x1b[31mFailed to connect to collaboration host: item${err.toString()}\x1b[0m`);
                    });
            }
            return;
        }

        updateTabStatus(tab.id, 'connecting');

        if (tab.isLocal) {
            term.writeln('\x1b[90mSpawning local shell process...\x1b[0m');

            invoke('start_local_pty_session', {
                tabId: paneId,
                cols: term.cols,
                rows: term.rows,
                parentTabId: paneId === tab.id ? null : tab.id,
            })
                .then(() => {
                    updateTabStatus(tab.id, 'connected');
                    term.writeln('\r\n\x1b[1;36mFilePilot Local Shell Session Established\x1b[0m');
                    term.writeln('\x1b[90mDouble-click tab header to rename. Type "exit" to close.\x1b[0m\r\n');

                    // Hook PTY event listeners
                    import('@tauri-apps/api/event').then(async ({ listen }) => {
                        const unlistenStdout = await listen<number[]>(`local-stdout:${paneId}`, (event) => {
                            const bytes = event.payload;
                            const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                            const decoder = getDecoder(paneId, encoding);
                            const decoded = decoder.decode(new Uint8Array(bytes), { stream: true });
                            if (!decoded) return;

                            term.write(decoded);
                            if (isRecordingRef.current[paneId]) {
                                if (!recordingLogsRef.current[paneId]) {
                                    recordingLogsRef.current[paneId] = [];
                                }
                                recordingLogsRef.current[paneId].push({ time: Date.now(), type: 'output', data: decoded });
                            }
                            if (recordingsRef.current[paneId]) {
                                recordStdoutFrame(paneId, decoded);
                            }
                        });

                        const unlistenClosed = await listen<void>(`local-closed:${paneId}`, () => {
                            updateTabStatus(tab.id, 'disconnected');
                            term.writeln('\r\n\x1b[31mLocal shell closed.\x1b[0m');
                        });

                        if (terminalsRef.current[paneId]) {
                            terminalsRef.current[paneId].unlisten = () => {
                                unlistenStdout();
                                unlistenClosed();
                            };
                        }
                    });

                    // Redirect keyboard inputs to PTY
                    term.onData((data) => {
                        const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                        const group = paneBroadcastGroupsRef.current[paneId];
                        if (group) {
                            const targetPanes = Object.entries(paneBroadcastGroupsRef.current)
                                .filter(([_, g]) => g === group)
                                .map(([pId]) => pId);
                            for (const pId of targetPanes) {
                                invoke('write_ssh_input_str', { tabId: pId, text: data, encoding }).catch(() => { });
                            }
                        } else {
                            invoke('write_ssh_input_str', { tabId: paneId, text: data, encoding }).catch(() => { });
                        }
                    });

                    // Resize PTY
                    term.onResize(({ cols, rows }) => {
                        if ((term as any).isProgrammaticResizing) return;
                        invoke('resize_ssh_pty', { tabId: paneId, cols, rows }).catch(() => { });
                        if (tab.isCollabHost) {
                            invoke('send_collab_msg', {
                                tabId: paneId,
                                msg: {
                                    type: 'resize',
                                    pane_id: paneId,
                                    cols,
                                    rows,
                                },
                            }).catch(() => { });
                        }
                    });
                })
                .catch((err: any) => {
                    updateTabStatus(tab.id, 'disconnected');
                    term.writeln(`\r\n\x1b[31mLocal Shell failed to start: ${err.toString()}\x1b[0m`);
                });

            return;
        }

        term.writeln('\x1b[90mConnecting to host and initiating PTY shell stream...\x1b[0m');

        const credentials = {
            host: tab.host,
            port: parseInt(tab.port) || 22,
            username: tab.user,
            password: tab.pass || undefined,
            options: {
                ...(mfaResponse
                    ? { ...(lastConnectRequest?.options || {}), mfa_response: mfaResponse }
                    : lastConnectRequest?.options || {}),
                protocol: tab.protocol || 'ssh',
            },
        };

        invoke('start_ssh_pty_session', {
            tabId: paneId,
            credentials,
            cols: term.cols,
            rows: term.rows,
            parentTabId: paneId === tab.id ? null : tab.id,
        })
            .then(() => {
                updateTabStatus(tab.id, 'connected');
                term.writeln('\r\n\x1b[1;36mFilePilot Stateful PTY Console Established\x1b[0m');
                term.writeln('\x1b[90mConnected. Double-click tab header to rename. Type "exit" to close.\x1b[0m\r\n');

                // Force shell profile and color aliases on connection
                setTimeout(() => {
                    const initCmd = `export TERM=xterm-256color; [ -f /etc/profile ] && . /etc/profile; [ -f ~/.bashrc ] && . ~/.bashrc; alias ls='ls --color=auto' 2>/dev/null; alias grep='grep --color=auto' 2>/dev/null; export LS_COLORS="di=1;32"; echo "===FP_HOME:\$HOME==="; clear\n`;
                    const initBytes = Array.from(new TextEncoder().encode(initCmd));
                    invoke('write_ssh_input', { tabId: paneId, data: initBytes }).catch(() => { });
                }, 800);

                // Hook PTY event listeners
                import('@tauri-apps/api/event').then(async ({ listen }) => {
                    let stdoutAccumulator = '';
                    let parsedHome = false;
                    const unlistenStdout = await listen<number[]>(`ssh-stdout:${paneId}`, (event) => {
                        const bytes = event.payload;
                        const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                        const decoder = getDecoder(paneId, encoding);
                        const decoded = decoder.decode(new Uint8Array(bytes), { stream: true });
                        if (!decoded) return;

                        term.write(decoded);
                        if (isRecordingRef.current[paneId]) {
                            if (!recordingLogsRef.current[paneId]) {
                                recordingLogsRef.current[paneId] = [];
                            }
                            recordingLogsRef.current[paneId].push({ time: Date.now(), type: 'output', data: decoded });
                        }
                        if (recordingsRef.current[paneId]) {
                            recordStdoutFrame(paneId, decoded);
                        }

                        // Accumulate to parse home directory silently
                        if (!parsedHome) {
                            stdoutAccumulator += decoded;
                            if (stdoutAccumulator.includes('===FP_HOME:')) {
                                const match = stdoutAccumulator.match(/===FP_HOME:([^\s=]+)===/);
                                if (match && match[1]) {
                                    const homeDir = match[1].trim();
                                    setTabs((prev) =>
                                        prev.map((t) =>
                                            t.id === tab.id
                                                ? { ...t, homeDir, currentDir: t.currentDir === '~' || t.currentDir === '/' || t.currentDir === getHomePrefix(t.user) ? homeDir : t.currentDir }
                                                : t
                                        )
                                    );
                                    parsedHome = true;
                                    stdoutAccumulator = '';
                                }
                            } else if (stdoutAccumulator.length > 8192) {
                                // Cap to prevent memory leak
                                stdoutAccumulator = stdoutAccumulator.slice(-4096);
                            }
                        }

                        // Re-evaluate suggestions after terminal renders
                        setTimeout(() => {
                            updateSuggestionsListRef.current();
                        }, 30);
                    });

                const unlistenMsg = await listen<any>(`collab-msg:${tab.id}`, (event) => {
                    const msg = event.payload;
                    console.log('[Collab Debug] Received collab-msg block 2: ' + JSON.stringify(msg));
                    if (msg.type === 'cursor') {
                        setTeammateCursors((prev) => ({
                            ...prev,
                            [msg.username]: {
                                col: msg.col,
                                row: msg.row,
                                username: msg.username,
                                systemName: msg.system_name || 'PC',
                                lastUpdate: Date.now(),
                            },
                        }));
                    } else if (msg.type === 'layout') {
                        setTabs((prev) =>
                            prev.map((t) => {
                                if (t.id === tab.id) {
                                    return {
                                        ...t,
                                        layout: msg.layout,
                                        panes: msg.panes,
                                        activePaneId: msg.activePaneId,
                                    };
                                }
                                return t;
                            })
                        );
                    } else if (msg.type === 'resize_request') {
                        const hostSession = terminalsRef.current[msg.pane_id];
                        if (hostSession && hostSession.term) {
                            const hostTerm = hostSession.term;
                            try {
                                safeFit(msg.pane_id);
                            } catch { }
                            const hostRows = hostTerm.rows;

                            invoke('resize_ssh_pty', { tabId: msg.pane_id, cols: msg.cols, rows: hostRows }).catch(() => { });

                            (hostTerm as any).isProgrammaticResizing = true;
                            hostTerm.resize(msg.cols, hostRows);
                            (hostTerm as any).isProgrammaticResizing = false;

                            invoke('send_collab_msg', {
                                tabId: msg.pane_id,
                                msg: {
                                    type: 'resize',
                                    pane_id: msg.pane_id,
                                    cols: msg.cols,
                                    rows: hostRows,
                                },
                            }).catch(() => { });
                        }
                    } else if (msg.type === 'ping') {
                        triggerLocalPing(paneId, msg.col, msg.row, msg.username);
                    } else if (msg.type === 'voice_pcm') {
                        if (msg.sender !== collabUsernameRef.current) {
                            playAudioChunk(msg.sender, msg.data, msg.sampleRate);
                            setSpeakingPeers((prev) => ({
                                ...prev,
                                [msg.sender]: true,
                            }));
                            if (speakingTimeoutRefs.current[msg.sender]) {
                                clearTimeout(speakingTimeoutRefs.current[msg.sender]);
                            }
                            speakingTimeoutRefs.current[msg.sender] = setTimeout(() => {
                                setSpeakingPeers((prev) => ({
                                    ...prev,
                                    [msg.sender]: false,
                                }));
                            }, 500);
                        }
                    }
                });

                const unlistenClosed = await listen<void>(`ssh-closed:${paneId}`, () => {
                    updateTabStatus(tab.id, 'disconnected');
                    term.writeln('\r\n\x1b[31mSSH Connection closed.\x1b[0m');
                });

                if (!activeListenersRef.current[paneId]) {
                    activeListenersRef.current[paneId] = [];
                }
                activeListenersRef.current[paneId].push(unlistenStdout, unlistenMsg, unlistenClosed);

                if (terminalsRef.current[paneId]) {
                    terminalsRef.current[paneId].unlisten = () => {
                        cleanupPaneListeners(paneId);
                    };
                }

                // Redirect keyboard inputs to PTY
                term.onData((data) => {
                    if (isInputsLockedRef.current) return;
                    if (data === '\r' || data === '\n') {
                        setShowSuggestions(false);
                        const buffer = term.buffer.active;
                        const cmdLineIndex = buffer.cursorY + buffer.baseY;
                        const line = buffer.getLine(cmdLineIndex);
                        if (line) {
                            const lineText = line.translateToString(true);
                            const parts = lineText.split(/[\$#]\s*/);
                            if (parts.length > 1) {
                                const cmd = parts[parts.length - 1].trim();
                                handleCdCommand(cmd);
                                if (cmd) {
                                    setCommandHistory((prev) => {
                                        if (prev[0]?.command === cmd) return prev;
                                        const newItem: HistoryItem = { command: cmd, timestamp: Date.now() };
                                        const updated = [newItem, ...prev.filter((c) => c.command !== cmd)].slice(0, 50);
                                        localStorage.setItem('filepilot_ssh_history', JSON.stringify(updated));
                                        return updated;
                                    });
                                }
                            }
                        }
                    }

                    const encoding = tab.options?.encoding || activeTermSettings.encoding || 'utf-8';
                    const group = paneBroadcastGroupsRef.current[paneId];
                    if (group) {
                        const targetPanes = Object.entries(paneBroadcastGroupsRef.current)
                            .filter(([_, g]) => g === group)
                            .map(([pId]) => pId);
                        for (const pId of targetPanes) {
                            invoke('write_ssh_input_str', { tabId: pId, text: data, encoding }).catch(() => { });
                        }
                    } else {
                        invoke('write_ssh_input_str', { tabId: paneId, text: data, encoding }).catch(() => { });
                    }
                });

                // Resize PTY
                term.onResize(({ cols, rows }) => {
                    if ((term as any).isProgrammaticResizing) return;
                    invoke('resize_ssh_pty', { tabId: paneId, cols, rows }).catch(() => { });
                    if (tab.isCollabHost) {
                        invoke('send_collab_msg', {
                            tabId: paneId,
                            msg: {
                                type: 'resize',
                                pane_id: paneId,
                                cols,
                                rows,
                            },
                        }).catch(() => { });
                    }
                });

                term.onScroll(() => {
                    setScrollNonce((n) => n + 1);
                });
        })
    })
            .catch((err: any) => {
                const errMsg = err.toString();
                if (errMsg.includes('HOST_KEY_VERIFICATION_REQUIRED:')) {
                    const content = errMsg.split('HOST_KEY_VERIFICATION_REQUIRED:')[1];
                    const parts = content.split('|');
                    const hostName = parts[0];
                    const fingerprintVal = parts[1];
                    setTofuHostKey({ host: hostName, fingerprint: fingerprintVal, paneId, tab });
                    term.writeln(`\r\n\x1b[33m[Security] Host key fingerprint verification required for ${hostName}\x1b[0m`);
                } else if (errMsg.includes('MFA_REQUIRED:')) {
                    const content = errMsg.split('MFA_REQUIRED:')[1];
                    const parts = content.split('|');
                    const hostName = parts[0];
                    const promptsVal = parts[1].split(';;');
                    setMfaPrompt({ host: hostName, prompts: promptsVal, paneId, tab });
                    term.writeln(`\r\n\x1b[33m[Auth] Keyboard-Interactive MFA challenge requested by ${hostName}\x1b[0m`);
                } else {
                    updateTabStatus(tab.id, 'disconnected');
                    term.writeln(`\r\n\x1b[31mSSH PTY Connection failed: ${errMsg}\x1b[0m`);
                }
            });
        });
    };

    useEffect(() => {
        if (terminalProtocol === 'serial') {
            invoke<string[]>('list_serial_ports')
                .then((ports) => {
                    setSerialPortsList(ports);
                    if (ports.length > 0 && !sshHost) {
                        setSshHost(ports[0]);
                    }
                })
                .catch((err) => console.error('Failed to list serial ports:', err));
        }
    }, [terminalProtocol]);

    // Central connection coordinator effect
    useEffect(() => {
        if (!activeTabId) return;
        const tab = tabs.find((t) => t.id === activeTabId);
        if (!tab) return;

        setSshHost(tab.host);
        setSshPort(tab.port);
        setSshUser(tab.user);
        setSshPass(tab.pass);
        setIsLocalEdit(!!tab.isLocal);
        setTerminalProtocol(tab.protocol || (tab.isLocal ? 'local' : 'ssh'));
        setForwardAgent(tab.options?.forward_agent === 'true');
        setSkipHostKey(tab.options?.skip_host_key_verification === 'true');
        setStrongCiphers(tab.options?.strong_ciphers_only === 'true');
        setEnableX11(tab.options?.enable_x11 === 'true');
        setPrivateKey(tab.options?.private_key || '');
        setPublicKey(tab.options?.public_key || '');
        setPrivateKeyPassphrase(tab.options?.private_key_passphrase || '');
        setAuthMode(
            (tab.options?.private_key || tab.options?.private_key_path) ? 'keypair' : 'password'
        );
        setProxyType((tab.options?.proxy_type as any) || 'none');
        setProxyHost(tab.options?.proxy_host || '');
        setProxyPort(tab.options?.proxy_port || '1080');

        const hasPref = !!(
            tab.options?.pref_crypt_cs ||
            tab.options?.pref_kex ||
            tab.options?.pref_mac_cs ||
            tab.options?.pref_hostkey
        );
        setOverrideAlgos(hasPref);
        setSelectedCiphers(tab.options?.pref_crypt_cs ? tab.options.pref_crypt_cs.split(',') : AVAILABLE_CIPHERS);
        setSelectedKex(tab.options?.pref_kex ? tab.options.pref_kex.split(',') : AVAILABLE_KEX);
        setSelectedMacs(tab.options?.pref_mac_cs ? tab.options.pref_mac_cs.split(',') : AVAILABLE_MACS);
        setSelectedHostkeys(tab.options?.pref_hostkey ? tab.options.pref_hostkey.split(',') : AVAILABLE_HOSTKEYS);

        const activePanes = tab.panes || [activeTabId];
        activePanes.forEach((paneId) => {
            ensureTerminalConnected(paneId, tab);
        });
    }, [activeTabId, connTrigger, tabs]);

    // Observer coordinating resizing on panel resizing completions
    useEffect(() => {
        const handleResize = () => {
            Object.keys(terminalsRef.current).forEach((paneId) => {
                try {
                    safeFit(paneId);
                } catch { }
            });
        };
        window.addEventListener('resize', handleResize);

        const resizeObserver = new ResizeObserver(() => {
            handleResize();
        });

        const panelContainer = document.getElementById('ssh-terminal-workspace-container');
        if (panelContainer) {
            resizeObserver.observe(panelContainer);
        }

        return () => {
            window.removeEventListener('resize', handleResize);
            resizeObserver.disconnect();
        };
    }, []);

    // Context menu right click copy / paste handler (MobaXterm/PuTTY style)
    useEffect(() => {
        const handleContextMenu = async (e: MouseEvent) => {
            if (!activeTabId) return;
            const tab = tabs.find(t => t.id === activeTabId);
            if (!tab) return;
            const activePanes = tab.panes || [activeTabId];

            // Find which pane element contains the clicked context menu target
            let targetPaneId = tab.activePaneId || activeTabId;
            let clickedInsideTerminal = false;
            for (const paneId of activePanes) {
                const el = terminalElementsRef.current[paneId];
                if (el && el.contains(e.target as Node)) {
                    targetPaneId = paneId;
                    clickedInsideTerminal = true;
                    break;
                }
            }

            if (!clickedInsideTerminal) return; // Only capture right clicks inside terminal viewports

            const activeTermSettings = useTerminalSettingsStore.getState().settings;
            if (activeTermSettings.classicRightClickPaste === false) return; // Open browser context menu

            e.preventDefault();
            try {
                // Focus the target pane
                handlePaneFocus(targetPaneId);

                const session = terminalsRef.current[targetPaneId];
                const hasSelection = session && session.term.hasSelection();
                let textToPaste: string | undefined = undefined;

                if (hasSelection) {
                    // Copy selection to clipboard
                    const selectedText = session.term.getSelection();
                    await navigator.clipboard.writeText(selectedText);
                    session.term.clearSelection();
                    textToPaste = selectedText;
                }

                // Immediately execute paste (either the selected text or current clipboard text)
                handlePasteAttempt(targetPaneId, textToPaste);
            } catch (err) {
                console.error('Failed to handle right click copy/paste:', err);
            }
        };

        window.addEventListener('contextmenu', handleContextMenu);
        return () => {
            window.removeEventListener('contextmenu', handleContextMenu);
        };
    }, [activeTabId, tabs, connTrigger]);



    const activeTab = tabs.find((t) => t.id === activeTabId);
    const myTabs = tabs.filter((t) => (t.windowLabel || 'main') === windowLabel);

    useEffect(() => {
        if (activeTab && activeTab.isCollabHost) {
            invoke('send_collab_msg', {
                tabId: activeTab.activePaneId || activeTab.id,
                msg: {
                    type: 'layout',
                    layout: activeTab.layout || 'single',
                    panes: activeTab.panes || [activeTab.id],
                    activePaneId: activeTab.activePaneId || activeTab.id,
                },
            }).catch(() => { });
        }
    }, [activeTab?.layout, activeTab?.panes, activeTab?.activePaneId]);

    return (
        <div className= "w-full h-full bg-[#050b14] overflow-hidden flex flex-col relative text-[11px] text-text-primary" >

        {/* Tabs Header bar */ }
        < div className = "flex items-center justify-between px-3 bg-[#001721] border-b border-slate-800/80 shrink-0 select-none" >

            {/* Tab row */ }
            < div className = "flex items-center gap-1.5 overflow-x-auto py-1.5 scrollbar-thin" >
            {
                myTabs.map((tab) => {
                    const isActive = tab.id === activeTabId;
                    const isEditing = editingTabId === tab.id;

                    return (
                        <div
                key= { tab.id }
                draggable={true}
                onDragStart={(e) => handleDragStart(e, tab.id)}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
                onDrop={(e) => handleDrop(e, tab.id)}
                    onClick = {() => setActiveTabId(tab.id)}
                    onDoubleClick = {() => {
                        if (tab.type === 'welcome') return;
                        setEditingTabId(tab.id);
                        setEditTabValue(tab.name);
                    }}
                    onContextMenu = {(e) => {
                        if (tab.type === 'welcome' || tab.type === 'ssh-macro-editor') return;
                        e.preventDefault();
                        e.stopPropagation();
                        setTabContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            tab,
                        });
                    }}
className = {`group relative flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all duration-150 cursor-pointer ${isActive
    ? 'bg-[#001e2b] border-[#00b857]/45 text-[#00b857]'
    : 'bg-[#00121a]/60 border-slate-900 text-slate-400 hover:text-slate-200 hover:bg-[#001721]'
    } ${draggedTabId === tab.id ? 'opacity-40 scale-95' : ''}`}
              >
    {/* Tab Indicator / Status dot */ }
{
    tab.type === 'ssh-macro-editor' ? (
        <FileCode size= { 10} className = "text-[#00b857] shrink-0" />
    ) : tab.type === 'welcome' ? (
        <TermIcon size= { 10} className = "text-emerald-400 shrink-0" />
    ) : (
        <span className= {`h-1.5 w-1.5 rounded-full ${tab.connectionStatus === 'connected'
            ? 'bg-emerald-400 animate-pulse'
            : tab.connectionStatus === 'connecting'
                ? 'bg-amber-450 animate-pulse'
                : 'bg-red-400'
            }`} />
    )}

{
    isEditing ? (
        <input
                    type= "text"
                    value = { editTabValue }
    onChange = {(e) => setEditTabValue(e.target.value)
}
onBlur = {() => handleRenameTabSubmit(tab.id)}
onKeyDown = {(e) => {
    if (e.key === 'Enter') handleRenameTabSubmit(tab.id);
    if (e.key === 'Escape') setEditingTabId(null);
}}
autoFocus
className = "bg-[#001721] border border-[#00b857] text-slate-200 px-1 py-0.5 rounded text-[10px] w-20 focus:outline-none"
    />
                ) : (
    <span className= "font-semibold max-w-[110px] truncate text-[10px]" > { tab.name } </span>
                )}

{/* Close tab */ }
<button
                  type="button"
onClick = {(e) => {
    e.stopPropagation();
    handleCloseTab(tab.id);
}}
className = "p-0.5 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer ml-1 opacity-60 group-hover:opacity-100 transition-opacity"
    >
    <X size={ 10 } />
        </button>

{/* Layout Presets Dropdown */ }
<div className="relative shrink-0" >
    <button
                  onClick={ () => setShowLayoutPresets(!showLayoutPresets) }
className = {`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent gap-1 ${showLayoutPresets
    ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10'
    : 'border-slate-800 hover:border-slate-750 hover:bg-slate-800/25 text-slate-400 hover:text-white'
    }`}
title = "Apply split layout presets"
    >
    <LayoutGrid size={ 11 } />
        < span className = "text-[9px] font-bold uppercase tracking-wider font-mono" > Layouts </span>
            </button>

{
    showLayoutPresets && (
        <>
        <div className="fixed inset-0 z-40" onClick = {() => setShowLayoutPresets(false)
} />
    < div className = "absolute right-0 mt-1 w-32 bg-[#001721] border border-slate-800 rounded-lg shadow-xl py-1 z-50 animate-fade-in font-sans text-[10px]" >
        <button
                        onClick={ () => { handleApplyLayoutPreset('single'); setShowLayoutPresets(false); } }
className = "w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center gap-1.5"
    >
    <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
        Single Pane(1x1)
            </button>
        < button
onClick = {() => { handleApplyLayoutPreset('split-h'); setShowLayoutPresets(false); }}
className = "w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center gap-1.5"
    >
    <span className="w-1.5 h-1.5 rounded bg-slate-500" />
        Vertical Split(2x1)
            </button>
            < button
onClick = {() => { handleApplyLayoutPreset('split-v'); setShowLayoutPresets(false); }}
className = "w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center gap-1.5"
    >
    <span className="w-1.5 h-1.5 rounded bg-slate-500" />
        Horizontal Split(1x2)
            </button>
            < button
onClick = {() => { handleApplyLayoutPreset('three-col'); setShowLayoutPresets(false); }}
className = "w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center gap-1.5"
    >
    <span className="w-1.5 h-1.5 rounded bg-slate-500" />
        Three Columns(3x1)
            </button>
            < button
onClick = {() => { handleApplyLayoutPreset('grid'); setShowLayoutPresets(false); }}
className = "w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center gap-1.5"
    >
    <span className="w-1.5 h-1.5 rounded bg-slate-500" />
        Grid Layout(2x2)
            </button>
            </div>
            </>
                )}
</div>

{/* Voice Chat Popover Controller */}
<div className="relative shrink-0">
    <button
        onClick={() => setShowVoicePanel(!showVoicePanel)}
        className={`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent gap-1 ${
            isVoiceConnected
                ? 'border-emerald-500 text-emerald-400 bg-emerald-950/20'
                : showVoicePanel
                    ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10'
                    : 'border-slate-800 hover:border-slate-750 hover:bg-slate-800/25 text-slate-400 hover:text-white'
        }`}
        title="Team Voice Chat Settings"
    >
        {isMuted ? <MicOff size={11} className="text-rose-400" /> : <Mic size={11} />}
        <span className="text-[9px] font-bold uppercase tracking-wider font-mono">Voice</span>
        {isVoiceConnected && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping mr-0.5" />
        )}
    </button>

    {/* Voice Chat Popup Modal */}
    {showVoicePanel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in">
            {/* Backdrop overlay */}
            <div className="absolute inset-0 cursor-default" onClick={() => setShowVoicePanel(false)} />
            
            {/* Modal card */}
            <div className="relative w-76 bg-[#001721] border border-slate-800 rounded-xl shadow-2xl p-4 font-sans text-xs text-slate-350 z-10 select-none">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3">
                    <div className="flex items-center gap-1.5">
                        <Radio size={12} className="text-[#00b857] animate-pulse" />
                        <span className="font-bold text-white uppercase tracking-wider text-[10px]">
                            Voice Channel
                        </span>
                    </div>
                    <button
                        onClick={() => setShowVoicePanel(false)}
                        className="p-1 rounded-md hover:bg-slate-800/40 text-slate-400 hover:text-white transition-colors border-none bg-transparent cursor-pointer"
                    >
                        <X size={13} />
                    </button>
                </div>
                
                {/* Status indicator */}
                <div className="flex items-center justify-between bg-slate-900/40 border border-slate-850 rounded-lg p-2.5 mb-3">
                    <span className="text-[10px] text-slate-400 font-semibold">Status:</span>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                        isVoiceConnected 
                            ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/40' 
                            : 'bg-slate-800 text-slate-500 border border-slate-700/30'
                    }`}>
                        {isVoiceConnected ? 'Connected' : 'Offline'}
                    </span>
                </div>
                
                {/* Join / Disconnect button */}
                <button
                    onClick={() => setIsVoiceConnected(!isVoiceConnected)}
                    className={`w-full py-2 rounded-lg text-xs font-bold cursor-pointer border transition-all mb-3.5 ${
                        isVoiceConnected
                            ? 'bg-rose-950/40 hover:bg-rose-950/60 border-rose-900/60 text-rose-350 hover:text-white'
                            : 'bg-[#00b857]/10 hover:bg-[#00b857]/20 border-[#00b857]/35 text-[#00b857] hover:text-white'
                    }`}
                >
                    {isVoiceConnected ? 'Disconnect Voice' : 'Join Voice Channel'}
                </button>
                
                {isVoiceConnected && (
                    <div className="space-y-3.5 animate-fade-in">
                        {/* Audio Settings Container */}
                        <div className="bg-slate-900/25 border border-slate-850 rounded-lg p-3">
                            <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wide block mb-2">
                                Audio Settings
                            </span>
                            <div className="flex items-center justify-between gap-3">
                                <button
                                    onClick={() => setIsMuted(!isMuted)}
                                    className={`p-2 rounded-lg border transition-all cursor-pointer flex items-center justify-center shrink-0 ${
                                        isMuted
                                            ? 'bg-rose-950/60 border-rose-900 text-rose-400'
                                            : 'bg-slate-850 border-slate-800 text-slate-350 hover:text-white'
                                    }`}
                                    title={isMuted ? "Unmute Microphone" : "Mute Microphone"}
                                >
                                    {isMuted ? <MicOff size={12} /> : <Mic size={12} />}
                                </button>
                                <div className="flex-1 flex items-center gap-2">
                                    <Volume2 size={11} className="text-slate-400 shrink-0" />
                                    <input
                                        type="range"
                                        min="0"
                                        max="100"
                                        value={voiceVolume}
                                        onChange={(e) => setVoiceVolume(parseInt(e.target.value))}
                                        className="w-full h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-[#00b857]"
                                    />
                                    <span className="text-[9px] text-slate-405 font-mono w-6 text-right shrink-0">
                                        {voiceVolume}%
                                    </span>
                                </div>
                            </div>
                        </div>
                        
                        {/* Active Participants */}
                        <div className="bg-slate-900/25 border border-slate-850 rounded-lg p-3">
                            <span className="text-[9px] font-bold text-slate-550 uppercase tracking-wide block mb-2">
                                Active Participants
                            </span>
                            <div className="space-y-2 max-h-32 overflow-y-auto pr-0.5">
                                {/* Self */}
                                <div className="flex items-center justify-between text-[10px] font-medium text-slate-300">
                                    <div className="flex items-center gap-2">
                                        <div className={`w-5 h-5 rounded-full bg-[#00b857]/15 border flex items-center justify-center shrink-0 ${
                                            !isMuted ? 'border-emerald-500' : 'border-slate-800'
                                        }`}>
                                            <span className="text-[8px] font-bold text-[#00b857]">ME</span>
                                        </div>
                                        <span className="truncate max-w-[120px] font-semibold text-slate-200">
                                            {collabUsername} (You)
                                        </span>
                                    </div>
                                    {!isMuted && speakingPeers[collabUsername] ? (
                                        <span className="text-[8px] text-emerald-450 font-black animate-pulse uppercase tracking-wider">
                                            Speaking
                                        </span>
                                    ) : (
                                        <span className="text-[8px] text-slate-500 font-mono">
                                            {isMuted ? 'Muted' : 'Idle'}
                                        </span>
                                    )}
                                </div>
                                
                                {/* Peers */}
                                {Object.keys(teammateCursors).map((peer) => {
                                    const colors = [
                                        'bg-rose-500', 'bg-pink-500', 'bg-fuchsia-500', 
                                        'bg-purple-500', 'bg-violet-500', 'bg-indigo-500', 
                                        'bg-blue-500', 'bg-sky-500', 'bg-cyan-500', 
                                        'bg-teal-500', 'bg-emerald-500', 'bg-green-500'
                                    ];
                                    const hash = peer.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
                                    const colorClass = colors[hash % colors.length];
                                    const initials = peer.slice(0, 2).toUpperCase();
                                    const speaking = !!speakingPeers[peer];
                                    
                                    return (
                                        <div key={peer} className="flex items-center justify-between text-[10px] font-medium text-slate-300">
                                            <div className="flex items-center gap-2">
                                                <div className={`w-5 h-5 rounded-full ${colorClass} text-white flex items-center justify-center text-[8px] font-bold uppercase shrink-0 transition-all ${
                                                    speaking ? 'ring-2 ring-emerald-500 ring-offset-1 ring-offset-[#001721]' : ''
                                                }`}>
                                                    {initials}
                                                </div>
                                                <span className="truncate max-w-[120px]">{peer}</span>
                                            </div>
                                            {speaking ? (
                                                <span className="text-[8px] text-emerald-450 font-black animate-pulse uppercase tracking-wider">
                                                    Speaking
                                                </span>
                                            ) : (
                                                <span className="text-[8px] text-slate-500 font-mono">Idle</span>
                                            )}
                                        </div>
                                    );
                                })}
                                
                                {Object.keys(teammateCursors).length === 0 && (
                                    <div className="text-center py-2 text-slate-550 text-[9px] italic">
                                        No other participants connected
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    )}
</div>

{/* Create new tunnel modal popup */ }
{
    showAddTunnelForm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" >
            <div className="bg-[#001721] border border-slate-800 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col animate-scale-in text-left" >
                {/* Header */ }
                < div className = "px-5 py-4 border-b border-slate-800/80 bg-[#00121a] flex items-center justify-between" >
                    <h4 className="text-[11px] font-black uppercase tracking-wider text-white flex items-center gap-1.5" >
                        <Sliders size={ 13 } className = "text-[#00b857]" /> Configure SSH Tunnel
                            </h4>
                            < button
    type = "button"
    onClick = {() => {
        setShowAddTunnelForm(false);
        setTunnelError(null);
    }
}
className = "p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
    >
    <X size={ 14 } />
        </button>
        </div>

{/* Form */ }
<form onSubmit={ handleStartTunnel } className = "p-5 space-y-4 font-sans select-text" >
    <div className="space-y-1.5" >
        <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Tunnel Type </label>
            < select
value = { newTunnelType }
style = {{ userSelect: 'text', WebkitUserSelect: 'text' }}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => {
    setNewTunnelType(e.target.value as 'local' | 'dynamic');
    setTunnelError(null);
}}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] cursor-pointer"
    >
    <option value="local" > Local Port Forwarding(-L) </option>
        < option value = "dynamic" > Dynamic SOCKS5 Proxy(-D) </option>
            </select>
            </div>

            < div className = "grid grid-cols-2 gap-3" >
                <div className="space-y-1.5" >
                    <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Local Port </label>
                        < input
type = "text"
placeholder = "e.g. 8080"
value = { newLocalPort }
style = {{ userSelect: 'text', WebkitUserSelect: 'text' }}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => setNewLocalPort(e.target.value.replace(/\D/g, ''))}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono shadow-inner"
    />
    </div>
{
    newTunnelType === 'local' && (
        <div className="space-y-1.5" >
            <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Remote Port </label>
                < input
    type = "text"
    placeholder = "e.g. 80"
    value = { newRemotePort }
    style = {{ userSelect: 'text', WebkitUserSelect: 'text' }
}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => setNewRemotePort(e.target.value.replace(/\D/g, ''))}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono shadow-inner"
    />
    </div>
                )}
</div>

{
    newTunnelType === 'local' && (
        <div className="space-y-1.5" >
            <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Remote Host / Target </label>
                < input
    type = "text"
    placeholder = "e.g. 127.0.0.1"
    value = { newRemoteHost }
    style = {{ userSelect: 'text', WebkitUserSelect: 'text' }
}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => setNewRemoteHost(e.target.value)}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono shadow-inner"
    />
    </div>
              )}

{
    tunnelError && (
        <div className="text-[10px] font-semibold text-red-400 bg-red-950/20 border border-red-900/30 px-3 py-2 rounded-lg leading-normal" >
            { tunnelError }
            </div>
              )
}

<div className="flex gap-2 justify-end pt-2 border-t border-slate-800/80 mt-1" >
    <button
                  type="button"
onClick = {() => {
    setShowAddTunnelForm(false);
    setTunnelError(null);
}}
className = "px-4 py-2 rounded-lg bg-[#001017] hover:bg-slate-800 text-slate-400 hover:text-white transition-all font-bold text-[10px] uppercase border border-slate-800/80 cursor-pointer"
    >
    Cancel
    </button>
    < button
type = "submit"
className = "px-4 py-2 rounded-lg bg-[#00b857] hover:bg-emerald-600 text-slate-950 hover:text-slate-900 transition-all font-bold text-[10px] uppercase border-none cursor-pointer shadow-md shadow-emerald-500/10"
    >
    Start Tunnel
        </button>
        </div>
        </form>
        </div>
        </div>
      )}
</div>
            );
          })}

<button
            onClick={ handleAddTab }
className = "p-1.5 rounded-lg border border-dashed border-slate-700 hover:border-slate-500 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center justify-center"
title = "Open new SSH session tab"
    >
    <Plus size={ 12 } />
        </button>
        </div>

{/* Console Controls */ }
{
    activeTab && activeTab.type !== 'ssh-macro-editor' && (
        <div className="flex items-center gap-2.5" >


            <button
            onClick={ () => setShowSettings(!showSettings) }
    className = {`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent ${showSettings
        ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10'
        : 'border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white'
        }`
}
title = "Configure connection"
    >
    <Sliders size={ 11 } />
        </button>

{
    activeTab && activeTab.connectionStatus === 'connected' && (
        <button
              onClick={ () => exportTerminalLog(activeTabId!) }
    className = "p-1.5 rounded-lg border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center"
    title = "Download terminal scrollback log"
        >
        <Download size={ 11 } />
            </button>
          )
}

<button
            onClick={ () => setShowMacroPanel(!showMacroPanel) }
className = {`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent ${showMacroPanel
    ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10'
    : 'border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white'
    }`}
title = "Toggle Quick commands bar"
    >
    <Monitor size={ 11 } />
        </button>

        < div className = "h-3 w-px bg-slate-800" />

            <button
            onClick={ handleClear }
className = "p-1.5 rounded-lg border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white transition-all bg-transparent cursor-pointer flex items-center"
title = "Clear console log buffer"
    >
    <Trash2 size={ 11 } />
        </button>

{
    activeTab && activeTab.connectionStatus === 'connected' && (
        <>
        {/* Add Split Panel Button */ }
        < button
                onClick = { handleAddNewSplit }
    disabled = { activeTab.panes && activeTab.panes.length >= 4 }
    className = "p-1.5 rounded-lg border border-slate-800 hover:border-slate-750 hover:bg-slate-800/25 text-slate-400 hover:text-white transition-all bg-transparent disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1 shrink-0"
    title = "Add new split console panel (Up to 4)"
        >
        <Plus size={ 11 } />
            < span className = "text-[9px] font-bold uppercase tracking-wider font-mono" > Add Console </span>
                </button>

    {/* Collaborative Sessions Button */ }
    <button
                onClick={
        () => {
            setCollabError(null);
            setShowCollabModal(true);
        }
    }
    className = {`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent gap-1 shrink-0 ${activeTab.isCollabHost || activeTab.isCollabGuest
        ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10 bg-[#00b857]/5'
        : 'border-slate-800 hover:border-slate-750 hover:bg-slate-800/25 text-slate-400 hover:text-white'
        }`
}
title = "Host or join a real-time multiplayer co-terminal session"
    >
    <Users size={ 11 } />
        < span className = "text-[9px] font-bold uppercase tracking-wider font-mono" >
            { activeTab.isCollabHost ? 'Hosting Collab' : activeTab.isCollabGuest ? 'Guest Collab' : 'Collab' }
            </span>
            </button>

{/* Collaborative Presence Avatars Stack */ }
{
    (activeTab.isCollabHost || activeTab.isCollabGuest) && (
        <div className="flex items-center -space-x-1.5 ml-1 shrink-0" >
        {
            Object.values(teammateCursors)
                .filter((tc) => Date.now() - tc.lastUpdate < 60000)
                .map((tc) => {
                    const colors = ['bg-rose-500', 'bg-pink-500', 'bg-fuchsia-500', 'bg-purple-500', 'bg-violet-500', 'bg-indigo-500', 'bg-blue-500', 'bg-sky-500', 'bg-cyan-500', 'bg-teal-500', 'bg-emerald-500', 'bg-green-500'];
                    const hash = tc.username.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
                    const colorClass = colors[hash % colors.length];
                    const initials = tc.username.slice(0, 2).toUpperCase();

                    return (
                        <div
                          key= { tc.username }
                    className = {`w-5 h-5 rounded-full ${colorClass} text-white flex items-center justify-center text-[8px] font-black uppercase ring-2 ring-[#001721] cursor-help`
                }
                          title = {`Teammate: ${tc.username} (${tc.systemName || 'PC'})`}
            >
            { initials }
            </div>
                      );
})}
</div>
              )}

{/* Collaborative Features Toolbar Controls */ }
{
    (activeTab.isCollabHost || activeTab.isCollabGuest) && (
        <>
            <div className="h-3 w-px bg-slate-800 mx-1" />
            
            <div className="relative shrink-0">
                <button
                    onClick={() => setShowCollabMenu(!showCollabMenu)}
                    className={`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent gap-1 ${showCollabMenu
                        ? 'border-indigo-500 text-indigo-400 hover:bg-indigo-500/10'
                        : 'border-slate-800 hover:border-slate-750 hover:bg-slate-800/25 text-slate-400 hover:text-white'
                    }`}
                    title="Collaboration controls & settings"
                >
                    <Sliders size={11} />
                    <span className="text-[9px] font-bold uppercase tracking-wider font-mono">Controls</span>
                    {!showChat && (unreadChatCount[activeTab.id] || 0) > 0 && (
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse ml-0.5" />
                    )}
                </button>
                
                {showCollabMenu && (
                    <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowCollabMenu(false)} />
                        <div className="absolute right-0 mt-1 w-44 bg-[#001721] border border-slate-800 rounded-lg shadow-2xl py-1.5 z-50 animate-fade-in font-sans text-[10px]">
                            <div className="px-3 py-1 border-b border-slate-850 text-slate-500 text-[8px] font-mono font-bold uppercase tracking-wider mb-1.5">
                                Session Controls
                            </div>
                            
                            {activeTab.isCollabHost && (
                                <button
                                    onClick={() => {
                                        const nextState = !isPresenting;
                                        setIsPresenting(nextState);
                                        invoke('send_collab_msg', {
                                            tabId: activeTab.id,
                                            msg: {
                                                type: 'presenter_mode',
                                                active: nextState,
                                                presenter_pane_id: activeTab.activePaneId,
                                            },
                                        }).catch(() => { });
                                        if (nextState && activeTab.activePaneId) {
                                            invoke('send_collab_msg', {
                                                tabId: activeTab?.id,
                                                msg: {
                                                    type: 'presenter_focus',
                                                    pane_id: activeTab.activePaneId,
                                                },
                                            }).catch(() => { });
                                        }
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800/40 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center justify-between"
                                >
                                    <div className="flex items-center gap-2">
                                        <Tv size={11} className={isPresenting ? "text-[#00b857]" : "text-slate-400"} />
                                        <span>Presenter Mode</span>
                                    </div>
                                    <span className={`text-[8px] px-1 py-0.5 rounded font-mono font-bold ${isPresenting ? "bg-[#00b857]/15 text-[#00b857]" : "bg-slate-850 text-slate-500"}`}>
                                        {isPresenting ? "ON" : "OFF"}
                                    </span>
                                </button>
                            )}
                            
                            {activeTab.isCollabHost && (
                                <button
                                    onClick={() => {
                                        const nextState = !isInputsLocked;
                                        setIsInputsLocked(nextState);
                                        invoke('send_collab_msg', {
                                            tabId: activeTab.id,
                                            msg: {
                                                type: 'input_lock',
                                                locked: nextState,
                                            },
                                        }).catch(() => { });
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800/40 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center justify-between"
                                >
                                    <div className="flex items-center gap-2">
                                        {isInputsLocked ? (
                                            <Lock size={11} className="text-rose-500" />
                                        ) : (
                                            <Unlock size={11} className="text-slate-400" />
                                        )}
                                        <span>Lock Guest Inputs</span>
                                    </div>
                                    <span className={`text-[8px] px-1 py-0.5 rounded font-mono font-bold ${isInputsLocked ? "bg-rose-500/15 text-rose-500" : "bg-slate-850 text-slate-500"}`}>
                                        {isInputsLocked ? "LOCKED" : "OFF"}
                                    </span>
                                </button>
                            )}
                            
                            {activeTab.isCollabGuest && (
                                <button
                                    onClick={() => {
                                        setIsFollowingPresenter(!isFollowingPresenter);
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800/40 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center justify-between"
                                >
                                    <div className="flex items-center gap-2">
                                        <Eye size={11} className={isFollowingPresenter ? "text-[#00b857]" : "text-slate-400"} />
                                        <span>Follow Presenter</span>
                                    </div>
                                    <span className={`text-[8px] px-1 py-0.5 rounded font-mono font-bold ${isFollowingPresenter ? "bg-[#00b857]/15 text-[#00b857]" : "bg-slate-850 text-slate-500"}`}>
                                        {isFollowingPresenter ? "ON" : "OFF"}
                                    </span>
                                </button>
                            )}
                            
                            {activeTab.isCollabGuest && isInputsLocked && (
                                <div className="mx-3 my-1 px-2 py-1 rounded bg-rose-500/10 border border-rose-900/30 text-rose-400 text-[8px] font-mono uppercase font-bold tracking-wider flex items-center gap-1.5">
                                    <Lock size={9} />
                                    <span>Inputs Locked by Host</span>
                                </div>
                            )}
                            
                            <button
                                onClick={() => {
                                    setCommentsMode(!commentsMode);
                                }}
                                className="w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800/40 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center justify-between"
                            >
                                <div className="flex items-center gap-2">
                                    <MessageSquare size={11} className={commentsMode ? "text-sky-500 animate-pulse" : "text-slate-400"} />
                                    <span>Comment Mode</span>
                                </div>
                                <span className={`text-[8px] px-1 py-0.5 rounded font-mono font-bold ${commentsMode ? "bg-sky-500/15 text-sky-500" : "bg-slate-850 text-slate-500"}`}>
                                    {commentsMode ? "ACTIVE" : "OFF"}
                                </span>
                            </button>
                            
                            <button
                                onClick={() => {
                                    setShowChat(!showChat);
                                    if (!showChat) {
                                        setUnreadChatCount((prev) => ({
                                            ...prev,
                                            [activeTab.id]: 0,
                                        }));
                                    }
                                    setShowCollabMenu(false);
                                }}
                                className="w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800/40 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center justify-between"
                            >
                                <div className="flex items-center gap-2">
                                    <MessageSquare size={11} className={showChat ? "text-sky-400" : "text-slate-400"} />
                                    <span>Chatroom</span>
                                </div>
                                <div className="flex items-center gap-1">
                                    {(unreadChatCount[activeTab.id] || 0) > 0 && (
                                        <span className="bg-rose-500 text-white text-[7px] font-black px-1 rounded-full animate-pulse">
                                            {unreadChatCount[activeTab.id]}
                                        </span>
                                    )}
                                    <span className={`text-[8px] px-1 py-0.5 rounded font-mono font-bold ${showChat ? "bg-sky-500/15 text-sky-400" : "bg-slate-850 text-slate-500"}`}>
                                        {showChat ? "OPEN" : "CLOSED"}
                                    </span>
                                </div>
                            </button>
                            
                            <button
                                onClick={() => {
                                    setShowTeammateCursors(!showTeammateCursors);
                                }}
                                className="w-full text-left px-3 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800/40 transition-colors border-none bg-transparent cursor-pointer font-semibold flex items-center justify-between"
                            >
                                <div className="flex items-center gap-2">
                                    {showTeammateCursors ? (
                                        <Eye size={11} className="text-indigo-400" />
                                    ) : (
                                        <EyeOff size={11} className="text-slate-500" />
                                    )}
                                    <span>Teammate Cursors</span>
                                </div>
                                <span className={`text-[8px] px-1 py-0.5 rounded font-mono font-bold ${showTeammateCursors ? "bg-indigo-500/15 text-indigo-400" : "bg-slate-850 text-slate-500"}`}>
                                    {showTeammateCursors ? "VISIBLE" : "HIDDEN"}
                                </span>
                            </button>
                        </div>
                    </>
                )}
            </div>
        </>
    )
}

{/* Layout Snap Selector (visible if splits count > 1) */ }
{
    activeTab.panes && activeTab.panes.length > 1 && (
        <>
        <div className="h-3 w-px bg-slate-800 mx-1" />

            <div className="relative" >
                <button
                      onClick={
        (e) => {
            e.stopPropagation();
            setShowSnapSelector(!showSnapSelector);
        }
    }
    className = {`p-1.5 rounded-lg border transition-all cursor-pointer flex items-center bg-transparent gap-1 ${showSnapSelector
        ? 'border-[#00b857] text-[#00b857] hover:bg-[#00b857]/10 bg-[#00b857]/5'
        : 'border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white'
        }`
}
title = "Select terminal snap layout template (Windows 11 snap style)"
    >
    <LayoutGrid size={ 11 } />
        < span className = "text-[9px] font-bold uppercase tracking-wider font-mono" > Snap Layouts </span>
            </button>

{
    showSnapSelector && (
        <div
                        className="absolute top-8 right-0 z-50 bg-[#001721]/95 border border-[#113243] rounded-lg shadow-[0_10px_45px_rgba(0,184,87,0.2)] p-3 w-64 backdrop-blur-md animate-scale-in"
    onClick = {(e) => e.stopPropagation()
}
                      >
    <span className="block text-[8.5px] font-bold text-slate-400 uppercase tracking-widest mb-2.5 text-left border-b border-slate-800/80 pb-1" >
        Snap to Grid Templates:
</span>

    < div className = "grid grid-cols-2 gap-3.5" >
    {
        activeTab.panes.length === 2 && (
            <>
            {/* 2-pane Columns */ }
            < div
                                onClick={() => {
    handleSetLayout('split-h');
    setShowSnapSelector(false);
}}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                </div>
                < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                    Columns(1x2)
                    </span>
                    </div>

{/* 2-pane Rows */ }
<div
                                onClick={
    () => {
        handleSetLayout('split-v');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex flex-col w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                </div>
                < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                    Rows(2x1)
                    </span>
                    </div>
                    </>
                          )}

{
    activeTab.panes.length === 3 && (
        <>
        {/* 3-pane Columns */ }
        < div
                                onClick = {() => {
        handleSetLayout('split-h');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    </div>
                    < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                        Columns(1x3)
                        </span>
                        </div>

{/* 3-pane Rows */ }
<div
                                onClick={
    () => {
        handleSetLayout('split-v');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex flex-col w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    </div>
                    < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                        Rows(3x1)
                        </span>
                        </div>

{/* Grid H */ }
<div
                                onClick={
    () => {
        handleSetLayout('grid-h');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 flex flex-col gap-0.5" >
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        </div>
                        </div>
                        < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                            Grid Horizontal
                                </span>
                                </div>

{/* Grid V */ }
<div
                                onClick={
    () => {
        handleSetLayout('grid-v');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex flex-col w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 flex gap-0.5" >
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        </div>
                        </div>
                        < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                            Grid Vertical
                                </span>
                                </div>
                                </>
                          )}

{
    activeTab.panes.length === 4 && (
        <>
        {/* 4-pane Columns */ }
        < div
                                onClick = {() => {
        handleSetLayout('split-h');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        </div>
                        < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                            Columns(1x4)
                            </span>
                            </div>

{/* 4-pane Rows */ }
<div
                                onClick={
    () => {
        handleSetLayout('split-v');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex flex-col w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        </div>
                        < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                            Rows(4x1)
                            </span>
                            </div>

{/* Quad Grid */ }
<div
                                onClick={
    () => {
        handleSetLayout('grid-v');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="grid grid-cols-2 w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                <div className="bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        </div>
                        < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                            Quad Grid(2x2)
                                </span>
                                </div>

{/* 3 Top / 1 Bottom */ }
<div
                                onClick={
    () => {
        handleSetLayout('rows-3-1');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group"
    >
    <div className="flex flex-col w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="flex-1 flex gap-0.5" >
            <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        </div>
                        < div className = "h-3 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                            </div>
                            < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                                3 Top / 1 Bottom
                                    </span>
                                    </div>

{/* 1 Top / 3 Bottom */ }
<div
                                onClick={
    () => {
        handleSetLayout('rows-1-3');
        setShowSnapSelector(false);
    }
}
className = "flex flex-col gap-1.5 cursor-pointer group col-span-2 mx-auto w-28"
    >
    <div className="flex flex-col w-full h-10 gap-0.5 border border-slate-800 group-hover:border-[#00b857] rounded bg-slate-950 p-1 transition-all duration-200 shadow-inner group-hover:shadow-[0_0_10px_rgba(0,184,87,0.1)]" >
        <div className="h-3 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
            <div className="flex-1 flex gap-0.5" >
                <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                    <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                        <div className="flex-1 bg-slate-700 group-hover:bg-[#00b857]/45 rounded transition-colors" />
                            </div>
                            </div>
                            < span className = "text-[8px] font-bold uppercase tracking-wider text-slate-450 group-hover:text-[#00b857] text-center font-mono" >
                                1 Top / 3 Bottom
                                    </span>
                                    </div>
                                    </>
                          )}
</div>
    </div>
                    )}
</div>
    </>
              )}
</>
          )}
</div>
      )}
</div>

{/* Settings Drawer */ }
{
    showSettings && activeTab && activeTab.type !== 'ssh-macro-editor' && (
        <div className="absolute top-[39px] left-4 right-4 bg-[#001721]/95 backdrop-blur-md border border-slate-800 rounded-xl px-5 py-4 flex flex-col gap-4 animate-scale-in shadow-[0_20px_50px_rgba(0,0,0,0.85)] z-30 max-h-[85%] overflow-y-auto text-left" >
            {/* Close button in top-right */ }
            < button
    type = "button"
    onClick = {() => setShowSettings(false)
}
className = "absolute top-3.5 right-3.5 p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer border-none bg-transparent"
title = "Close Settings Panel"
    >
    <X size={ 14 } />
        </button>

{/* Row 1: Protocol controls & basic connection details */ }
<div className="flex items-center gap-4 flex-wrap w-full" >
    {/* SSH / Telnet / Raw / Local Shell Segmented Control */ }
    < div className = "flex bg-[#001e2b] rounded-lg p-0.5 border border-slate-800 shrink-0 select-none" >
        <button
                type="button"
onClick = {() => {
    setTerminalProtocol('ssh');
    setIsLocalEdit(false);
    if (sshPort === '23' || sshPort === '80' || sshPort === '') setSshPort('22');
}}
className = {`px-3 py-1 rounded-md text-[9px] font-bold transition-all cursor-pointer border-none ${!isLocalEdit && terminalProtocol === 'ssh'
    ? 'bg-[#00b857] text-white'
    : 'text-slate-400 hover:text-white bg-transparent'
    }`}
              >
    SSH
    </button>
    < button
type = "button"
onClick = {() => {
    setTerminalProtocol('telnet');
    setIsLocalEdit(false);
    if (sshPort === '22' || sshPort === '80' || sshPort === '') setSshPort('23');
}}
className = {`px-3 py-1 rounded-md text-[9px] font-bold transition-all cursor-pointer border-none ${!isLocalEdit && terminalProtocol === 'telnet'
    ? 'bg-[#00b857] text-white'
    : 'text-slate-400 hover:text-white bg-transparent'
    }`}
              >
    Telnet
    </button>
    < button
type = "button"
onClick = {() => {
    setTerminalProtocol('rlogin');
    setIsLocalEdit(false);
    if (sshPort === '22' || sshPort === '23' || sshPort === '80' || sshPort === '') setSshPort('513');
}}
className = {`px-3 py-1 rounded-md text-[9px] font-bold transition-all cursor-pointer border-none ${!isLocalEdit && terminalProtocol === 'rlogin'
    ? 'bg-[#00b857] text-white'
    : 'text-slate-400 hover:text-white bg-transparent'
    }`}
              >
    Rlogin
    </button>
    < button
type = "button"
onClick = {() => {
    setTerminalProtocol('raw');
    setIsLocalEdit(false);
    if (sshPort === '22' || sshPort === '23' || sshPort === '') setSshPort('80');
}}
className = {`px-3 py-1 rounded-md text-[9px] font-bold transition-all cursor-pointer border-none ${!isLocalEdit && terminalProtocol === 'raw'
    ? 'bg-[#00b857] text-white'
    : 'text-slate-400 hover:text-white bg-transparent'
    }`}
              >
    Raw TCP
        </button>
        < button
type = "button"
onClick = {() => {
    setTerminalProtocol('serial');
    setIsLocalEdit(false);
    if (sshPort === '22' || sshPort === '23' || sshPort === '80' || sshPort === '') setSshPort('9600');
}}
className = {`px-3 py-1 rounded-md text-[9px] font-bold transition-all cursor-pointer border-none ${!isLocalEdit && terminalProtocol === 'serial'
    ? 'bg-[#00b857] text-white'
    : 'text-slate-400 hover:text-white bg-transparent'
    }`}
              >
    Serial
    </button>
    < button
type = "button"
onClick = {() => {
    setTerminalProtocol('local');
    setIsLocalEdit(true);
}}
className = {`px-3 py-1 rounded-md text-[9px] font-bold transition-all cursor-pointer border-none ${isLocalEdit
    ? 'bg-[#00b857] text-white'
    : 'text-slate-400 hover:text-white bg-transparent'
    }`}
              >
    Local Shell
        </button>
        </div>

{/* Connection Inputs */ }
{
    !isLocalEdit ? (
        <div className= "flex items-center gap-4 flex-wrap" >
            { terminalProtocol === 'serial' ? (
                <>
                <div className= "flex items-center gap-2" >
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1" >
            <Globe size={ 10 } className = "text-slate-500" /> Serial Line:
    </span>
    {
        serialPortsList.length > 0 ? (
            <select
                          value= { sshHost }
                          onChange = {(e) => setSshHost(e.target.value)
    }
    className = "w-40 px-2 py-1 bg-[#001e2b] border border-slate-800 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono cursor-pointer"
        >
    {
        serialPortsList.map((p) => (
            <option key= { p } value = { p } > { p } </option>
        ))
    }
        </select>
                      ) : (
        <input
                          type= "text"
    value = { sshHost }
    onChange = {(e) => setSshHost(e.target.value)
}
className = "w-40 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
placeholder = "e.g. COM1 or /dev/ttyUSB0"
    />
                      )}
</div>

    < div className = "flex items-center gap-2" >
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider" > Speed: </span>
            < select
value = { sshPort || '9600'}
onChange = {(e) => setSshPort(e.target.value)}
className = "w-20 px-2 py-1 bg-[#001e2b] border border-slate-800 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono cursor-pointer"
    >
    <option value="9600" > 9600 </option>
        < option value = "19200" > 19200 </option>
            < option value = "38400" > 38400 </option>
                < option value = "57600" > 57600 </option>
                    < option value = "115200" > 115200 </option>
                        </select>
                        </div>
                        </>
                ) : (
    <>
    <div className= "flex items-center gap-2" >
    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1" >
        <Globe size={ 10 } className = "text-slate-500" /> Host:
</span>
    < input
type = "text"
value = { sshHost }
onChange = {(e) => setSshHost(e.target.value)}
className = "w-40 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
placeholder = "e.g. 192.168.1.1"
    />
    </div>

    < div className = "flex items-center gap-2" >
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider" > Port: </span>
            < input
type = "text"
value = { sshPort }
onChange = {(e) => setSshPort(e.target.value)}
className = "w-12 px-2 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono text-center transition-all"
    />
    </div>
    </>
                )}

{
    terminalProtocol === 'ssh' && (
        <>
        <div className="flex items-center gap-2" >
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider" > User: </span>
                < input
    type = "text"
    value = { sshUser }
    onChange = {(e) => setSshUser(e.target.value)
}
className = "w-24 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
    />
    </div>

    < div className = "flex items-center gap-2" >
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider" > Auth: </span>
            < div className = "flex bg-[#00141c] p-0.5 rounded-lg border border-slate-800" >
                <button
                          type="button"
onClick = {() => setAuthMode('password')}
className = {`px-2 py-0.5 rounded-md text-[8.5px] font-bold cursor-pointer border-none transition-all ${authMode === 'password' ? 'bg-[#00b857] text-white' : 'text-slate-400 bg-transparent'}`}
                        >
    Password
    </button>
    < button
type = "button"
onClick = {() => setAuthMode('keypair')}
className = {`px-2 py-0.5 rounded-md text-[8.5px] font-bold cursor-pointer border-none transition-all ${authMode === 'keypair' ? 'bg-[#00b857] text-white' : 'text-slate-400 bg-transparent'}`}
                        >
    Keypair
    </button>
    </div>
    </div>

{
    authMode === 'password' && (
        <div className="flex items-center gap-2" >
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1" >
                <Key size={ 10 } className = "text-slate-500" /> Password:
    </span>
        < input
    type = "password"
    value = { sshPass }
    onChange = {(e) => setSshPass(e.target.value)
}
placeholder = "••••••••"
className = "w-32 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono transition-all"
    />
    </div>
                    )}
</>
                )}
</div>
            ) : (
    <div className= "flex items-center gap-1.5 px-3 py-1 bg-[#001e2b] border border-slate-800 rounded-lg text-[10px] text-slate-400" >
    <span>Local Session Mode: credential - free command shell </span>
        </div>
            )}
</div>

{/* Row 2: SSH Keypair credentials panel (only if Auth mode is Keypair) */ }
{
    !isLocalEdit && terminalProtocol === 'ssh' && authMode === 'keypair' && (
        <div className="bg-[#00121a] p-3 rounded-lg border border-slate-800/80 flex flex-col md:flex-row gap-4 w-full text-left" >
            {/* Private Key Column */ }
            < div className = "flex-1 min-w-[200px] space-y-1.5" >
                <div className="flex justify-between items-center" >
                    <span className="text-[9px] font-bold text-slate-400 uppercase" > Private Key: </span>
                        < div className = "flex gap-1.5 text-[8px]" >
                            <button type="button" onClick = {() => setKeyInputType('file')
} className = {`bg-transparent border-none cursor-pointer ${keyInputType === 'file' ? 'text-[#00b857] underline' : 'text-slate-500'}`}> File </button>
    < button type = "button" onClick = {() => setKeyInputType('text')} className = {`bg-transparent border-none cursor-pointer ${keyInputType === 'text' ? 'text-[#00b857] underline' : 'text-slate-500'}`}> Paste </button>
        </div>
        </div>
{
    keyInputType === 'file' ? (
        <label className= "flex items-center justify-center gap-1.5 px-3 py-1.5 border border-dashed border-slate-800 hover:border-[#00b857] rounded-lg cursor-pointer text-slate-400 hover:text-slate-200 text-[10px] transition-colors truncate w-full" >
        <span>{ privateKeyFilename || "Select Key File"} </span>
            < input type = "file" className = "hidden" onChange = {(e) => {
    const file = e.target.files?.[0];
    if (file) {
        setPrivateKeyFilename(file.name);
        const reader = new FileReader();
        reader.onload = (evt) => setPrivateKey(evt.target?.result as string);
        reader.readAsText(file);
    }
}} />
    </label>
                ) : (
    <textarea
                    value= { privateKey }
onChange = {(e) => setPrivateKey(e.target.value)}
placeholder = "-----BEGIN OPENSSH PRIVATE KEY-----"
className = "w-full h-12 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[9px] font-mono text-slate-200 focus:outline-none resize-y"
    />
                )}
</div>

{/* Public Key / Certificate Column */ }
<div className="flex-1 min-w-[200px] space-y-1.5" >
    <div className="flex justify-between items-center" >
        <span className="text-[9px] font-bold text-slate-400 uppercase" > Certificate / PubKey: </span>
            < div className = "flex gap-1.5 text-[8px]" >
                <button type="button" onClick = {() => setPublicKeyInputType('file')} className = {`bg-transparent border-none cursor-pointer ${publicKeyInputType === 'file' ? 'text-[#00b857] underline' : 'text-slate-500'}`}> File </button>
                    < button type = "button" onClick = {() => setPublicKeyInputType('text')} className = {`bg-transparent border-none cursor-pointer ${publicKeyInputType === 'text' ? 'text-[#00b857] underline' : 'text-slate-500'}`}> Paste </button>
                        </div>
                        </div>
{
    publicKeyInputType === 'file' ? (
        <label className= "flex items-center justify-center gap-1.5 px-3 py-1.5 border border-dashed border-slate-800 hover:border-[#00b857] rounded-lg cursor-pointer text-slate-400 hover:text-slate-200 text-[10px] transition-colors truncate w-full" >
        <span>{ publicKeyFilename || "Select Certificate"} </span>
            < input type = "file" className = "hidden" onChange = {(e) => {
    const file = e.target.files?.[0];
    if (file) {
        setPublicKeyFilename(file.name);
        const reader = new FileReader();
        reader.onload = (evt) => setPublicKey(evt.target?.result as string);
        reader.readAsText(file);
    }
}} />
    </label>
                ) : (
    <textarea
                    value= { publicKey }
onChange = {(e) => setPublicKey(e.target.value)}
placeholder = "ssh-rsa-cert-v01@openssh.com..."
className = "w-full h-12 px-2.5 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[9px] font-mono text-slate-200 focus:outline-none resize-y"
    />
                )}
</div>

{/* Passphrase Column */ }
<div className="flex-1 min-w-[150px] space-y-1.5" >
    <span className="text-[9px] font-bold text-slate-400 uppercase block" > Passphrase: </span>
        < input
type = "password"
value = { privateKeyPassphrase }
onChange = {(e) => setPrivateKeyPassphrase(e.target.value)}
placeholder = "Passphrase"
className = "w-full px-2.5 py-1.5 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono"
    />
    </div>
    </div>
          )}

{/* Row 3: Advanced Options, Keepalive & Actions */ }
<div className="flex items-center justify-between w-full pt-1 border-t border-slate-800/40 gap-4 flex-wrap" >
    <div className="flex items-center gap-4 flex-wrap" >
        {/* Keepalive */ }
{
    !isLocalEdit && (
        <div className="flex items-center gap-2" >
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1" >
                <Zap size={ 10 } className = "text-slate-500" /> Keepalive(s):
    </span>
        < input
    type = "number"
    value = { keepaliveInterval }
    onChange = {(e) => setKeepaliveInterval(Math.max(0, parseInt(e.target.value) || 0))
}
className = "w-14 px-2 py-1 bg-[#001e2b] border border-slate-800 hover:border-slate-750 focus:border-[#00b857] rounded-lg text-[10px] text-slate-200 focus:outline-none font-mono text-center transition-all"
    />
    </div>
              )}

{/* Advanced Checkboxes */ }
{
    terminalProtocol === 'ssh' && !isLocalEdit && (
        <div className="flex items-center gap-3 select-none flex-wrap text-left" >
            <span className="text-[8px] font-bold text-slate-500 uppercase tracking-wider" > Advanced: </span>
                < label className = "flex items-center gap-1 cursor-pointer" >
                    <input type="checkbox" checked = { forwardAgent } onChange = {(e) => setForwardAgent(e.target.checked)
} className = "rounded border-slate-800 bg-[#001e2b] text-[#00b857] focus:ring-brand-500/30 scale-75" />
    <span className="text-[9px] font-semibold text-slate-400 hover:text-slate-200" > Forward Agent </span>
        </label>
        < label className = "flex items-center gap-1 cursor-pointer" >
            <input type="checkbox" checked = { skipHostKey } onChange = {(e) => setSkipHostKey(e.target.checked)} className = "rounded border-slate-800 bg-[#001e2b] text-[#00b857] focus:ring-brand-500/30 scale-75" />
                <span className="text-[9px] font-semibold text-slate-400 hover:text-slate-200" > Skip Host Key Check </span>
                    </label>
                    < label className = "flex items-center gap-1 cursor-pointer" >
                        <input type="checkbox" checked = { strongCiphers } onChange = {(e) => setStrongCiphers(e.target.checked)} className = "rounded border-slate-800 bg-[#001e2b] text-[#00b857] focus:ring-brand-500/30 scale-75" />
                            <span className="text-[9px] font-semibold text-slate-400 hover:text-slate-200" > Strong Ciphers Only </span>
                                </label>
                                < label className = "flex items-center gap-1 cursor-pointer" >
                                    <input type="checkbox" checked = { enableX11 } onChange = {(e) => setEnableX11(e.target.checked)} className = "rounded border-slate-800 bg-[#001e2b] text-[#00b857] focus:ring-brand-500/30 scale-75" />
                                        <span className="text-[9px] font-semibold text-slate-400 hover:text-slate-200" > Enable X11 Forwarding </span>
                                            </label>
                                            </div>
              )}

{/* Proxy Settings */ }
{
    ((terminalProtocol === 'ssh' || terminalProtocol === 'telnet' || terminalProtocol === 'rlogin' || terminalProtocol === 'raw') && !isLocalEdit) && (
        <div className="flex items-center gap-3 select-none flex-wrap text-left border-t border-slate-800/65 pt-2 w-full" >
            <span className="text-[8px] font-bold text-slate-500 uppercase tracking-wider" > Proxy: </span>
                < div className = "flex items-center gap-3 flex-wrap" >
                    <select
                      value={ proxyType }
    onChange = {(e) => setProxyType(e.target.value as any)
}
className = "px-2 py-0.5 bg-[#001e2b] border border-slate-800 focus:border-[#00b857] rounded text-[10px] text-slate-200 focus:outline-none cursor-pointer"
    >
    <option value="none" > No Proxy </option>
        < option value = "socks5" > SOCKS5 Proxy </option>
            < option value = "socks4" > SOCKS4 Proxy </option>
                < option value = "http" > HTTP CONNECT Tunnel </option>
                    </select>
{
    proxyType !== 'none' && (
        <>
        <input
                          type="text"
    value = { proxyHost }
    onChange = {(e) => setProxyHost(e.target.value)
}
placeholder = "Proxy Host"
className = "w-28 px-2 py-0.5 bg-[#001e2b] border border-slate-800 focus:border-[#00b857] rounded text-[10px] text-slate-200 focus:outline-none"
    />
    <input
                          type="text"
value = { proxyPort }
onChange = {(e) => setProxyPort(e.target.value)}
placeholder = "Port"
className = "w-12 px-2 py-0.5 bg-[#001e2b] border border-slate-800 focus:border-[#00b857] rounded text-[10px] text-slate-200 focus:outline-none text-center"
    />
    </>
                    )}
</div>
    </div>
              )}

{/* Override Algorithms */ }
{
    terminalProtocol === 'ssh' && !isLocalEdit && (
        <div className="flex flex-col gap-2 select-none text-left border-t border-slate-800/65 pt-2 w-full" >
            <label className="flex items-center gap-1 cursor-pointer" >
                <input type="checkbox" checked = { overrideAlgos } onChange = {(e) => setOverrideAlgos(e.target.checked)
} className = "rounded border-slate-800 bg-[#001e2b] text-[#00b857] focus:ring-brand-500/30 scale-75" />
    <span className="text-[9px] font-bold text-slate-400 hover:text-slate-200 uppercase tracking-wider" > Override Cryptographic Algorithms </span>
        </label>
{
    overrideAlgos && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-[#001e2b]/50 p-2.5 rounded-lg border border-slate-800 mt-1 max-h-48 overflow-y-auto w-full" >
            <div>
            <span className="text-[8px] font-extrabold text-slate-500 uppercase tracking-wider block mb-1" > Key Exchange </span>
                < div className = "flex flex-col gap-0.5" >
                {
                    AVAILABLE_KEX.map(k => (
                        <label key= { k } className = "flex items-center gap-1 cursor-pointer text-[9px]" >
                        <input
                                type="checkbox"
                                checked = { selectedKex.includes(k) }
                                onChange = {(e) => {
                        setSelectedKex(prev => e.target.checked ? [...prev, k] : prev.filter(x => x !== k));
                }
}
className = "rounded border-slate-800 bg-[#001721] text-[#00b857] scale-75"
    />
    <span className="text-slate-350 truncate" > { k } </span>
        </label>
                          ))}
</div>
    </div>

    < div >
    <span className="text-[8px] font-extrabold text-slate-500 uppercase tracking-wider block mb-1" > Ciphers </span>
        < div className = "flex flex-col gap-0.5" >
        {
            AVAILABLE_CIPHERS.map(c => (
                <label key= { c } className = "flex items-center gap-1.5 cursor-pointer text-[9px]" >
                <input
                                type="checkbox"
                                checked = { selectedCiphers.includes(c) }
                                onChange = {(e) => {
                setSelectedCiphers(prev => e.target.checked ? [...prev, c] : prev.filter(x => x !== c));
        }}
className = "rounded border-slate-800 bg-[#001721] text-[#00b857] scale-75"
    />
    <span className="text-slate-350 truncate" > { c } </span>
        </label>
                          ))}
</div>
    </div>

    < div >
    <span className="text-[8px] font-extrabold text-slate-500 uppercase tracking-wider block mb-1" > MACs </span>
        < div className = "flex flex-col gap-0.5" >
        {
            AVAILABLE_MACS.map(m => (
                <label key= { m } className = "flex items-center gap-1 cursor-pointer text-[9px]" >
                <input
                                type="checkbox"
                                checked = { selectedMacs.includes(m) }
                                onChange = {(e) => {
                setSelectedMacs(prev => e.target.checked ? [...prev, m] : prev.filter(x => x !== m));
        }}
className = "rounded border-slate-800 bg-[#001721] text-[#00b857] scale-75"
    />
    <span className="text-slate-350 truncate" > { m } </span>
        </label>
                          ))}
</div>
    </div>

    < div >
    <span className="text-[8px] font-extrabold text-slate-500 uppercase tracking-wider block mb-1" > Host Keys </span>
        < div className = "flex flex-col gap-0.5" >
        {
            AVAILABLE_HOSTKEYS.map(h => (
                <label key= { h } className = "flex items-center gap-1 cursor-pointer text-[9px]" >
                <input
                                type="checkbox"
                                checked = { selectedHostkeys.includes(h) }
                                onChange = {(e) => {
                setSelectedHostkeys(prev => e.target.checked ? [...prev, h] : prev.filter(x => x !== h));
        }}
className = "rounded border-slate-800 bg-[#001721] text-[#00b857] scale-75"
    />
    <span className="text-slate-350 truncate" > { h } </span>
        </label>
                          ))}
</div>
    </div>
    </div>
                  )}
</div>
              )}
</div>

{/* Action buttons */ }
<button
              onClick={ handleApplySettings }
className = "px-3.5 py-1.5 bg-[#00b857] hover:bg-[#009b46] text-white text-[9px] font-bold rounded-lg cursor-pointer border-none shadow-sm transition-all flex items-center gap-1 uppercase"
    >
    <RefreshCw size={ 10 } />
        < span > Apply & Connect </span>
        </button>
        </div>

        </div>
      )}

{/* Terminal Workspace + Macros panel layout */ }
{
    activeTab?.type === 'ssh-macro-editor' ? (
        <SshMacroEditorTabPane key= { activeTabId } tab = { activeTab } />
      ) : activeTab?.type === 'welcome' ? (
        <WelcomeTabPane
            key={ activeTabId }
            onConnectProfile={(profile) => {
                const termProtocol = profile.options?.terminal_protocol || (['ssh', 'telnet', 'rlogin', 'raw', 'serial', 'local'].includes(profile.protocol) ? profile.protocol : null);
                if (termProtocol) {
                    useConnectionStore.setState({
                      lastConnectRequest: {
                        protocol: termProtocol as any,
                        host: profile.host,
                        port: profile.port,
                        username: profile.username || 'root',
                        password: profile.credential_id || undefined,
                        options: profile.options,
                        requestId: crypto.randomUUID(),
                      }
                    });
                } else {
                    useConnectionStore.getState().connect({
                        protocol: profile.protocol,
                        host: profile.host,
                        port: profile.port,
                        username: profile.username || 'root',
                        password: profile.credential_id || undefined,
                        options: profile.options,
                    }, profile.id).catch(e => {
                        console.error('Connection failed:', e);
                    });
                }
            }}
            onConnectLocal={() => {
                handleOpenLocalTerminal();
            }}
            onConnectRecent={(recent) => {
                useConnectionStore.setState({
                    lastConnectRequest: {
                        protocol: recent.protocol as any,
                        host: recent.host,
                        port: recent.port,
                        username: recent.user || recent.username || '',
                        password: recent.pass || recent.password || undefined,
                        options: recent.options,
                        requestId: crypto.randomUUID(),
                    }
                });
            }}
            onOpenSettings={() => {
                setShowSettings(true);
            }}
        />
      ) : (
        <div id= "ssh-terminal-workspace-container" className = "flex-1 flex w-full h-full min-h-0 relative" >
            {/* Terminal screen */ }
            < div className = "flex-1 min-w-0 h-full p-3 bg-[#050b14] relative" >
                {(() => {
                    const activePanes = (activeTab && activeTab.panes) || (activeTabId ? [activeTabId] : []);
                    const numPanes = activePanes.length;

                    const renderPane = (paneId: string, _idx?: number) => {
                        const isActivePane = activeTab && activeTab.activePaneId === paneId;
                        const consoleIndex = activePanes.indexOf(paneId) + 1;
                        const paneTitle = `Console #${consoleIndex}`;

                        return (
                            <div
                  key= { paneId }
                        className = {`w-full h-full min-w-0 min-h-0 relative border transition-all duration-200 rounded overflow-hidden flex flex-col ${draggingPaneId === paneId
                            ? 'opacity-40 border-slate-700/50 scale-[0.98]'
                            : dragOverPaneId === paneId
                                ? 'border-[#00b857] border-dashed bg-[#00b857]/5 shadow-[0_0_20px_rgba(0,184,87,0.2)] scale-[1.01] z-20'
                                : isActivePane
                                    ? 'border-[#00b857] shadow-[0_0_15px_rgba(0,184,87,0.12)]'
                                    : 'border-slate-800/80 hover:border-slate-700/60'
                            }`
                    }
                    onClick = {() => handlePaneFocus(paneId)
                }
                  onDragOver = {(e) => {
                    e.preventDefault();
                }}
onDragEnter = {(e) => {
    e.preventDefault();
    if (draggingPaneId && draggingPaneId !== paneId) {
        setDragOverPaneId(paneId);
    }
}}
onDragLeave = {() => {
    if (dragOverPaneId === paneId) {
        setDragOverPaneId(null);
    }
}}
onDrop = {(e) => {
    setDraggingPaneId(null);
    setDragOverPaneId(null);
    handleTerminalDrop(paneId, e);
}}
                >
    {/* Pane Header (Drag Handle + Title + Actions) */ }
    < div
className = "h-7 px-2.5 bg-[#001017] border-b border-slate-800/80 flex items-center justify-between select-none shrink-0"
onDragOver = {(e) => e.preventDefault()}
                  >
    <div className="flex items-center gap-1.5 min-w-0" >
        {/* Drag handle icon */ }
        < div
draggable
onDragStart = {(e) => {
    setDraggingPaneId(paneId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', paneId);

    // Create a custom styled green drag-ghost badge
    const dragImage = document.createElement('div');
    dragImage.className = 'fixed pointer-events-none bg-[#00b857] text-white px-3 py-1.5 rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 shadow-2xl z-50 border border-emerald-450/40 uppercase tracking-wider scale-95';
    dragImage.style.top = '-1000px';
    dragImage.innerHTML = `
                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 2px;"><path d="m15 9-3-3-3 3"/><path d="m9 15 3 3 3-3"/><path d="m15 9-3 3H3"/><path d="m9 15 3-3h12"/></svg>
                            <span>Move ${paneTitle}</span>
                          `;
    document.body.appendChild(dragImage);
    e.dataTransfer.setDragImage(dragImage, 15, 15);
    // Clean up dynamically created element instantly after browser registers it
    setTimeout(() => dragImage.remove(), 0);
}}
onDragEnd = {() => {
    setDraggingPaneId(null);
    setDragOverPaneId(null);
}}
className = "cursor-grab active:cursor-grabbing text-slate-500 hover:text-slate-300 p-0.5 rounded hover:bg-slate-800/50 transition-colors shrink-0"
title = "Drag to rearrange pane"
    >
    <GripHorizontal size={ 12 } />
        </div>

        < span className = {`text-[10px] font-mono font-semibold truncate ${isActivePane ? 'text-[#00b857]' : 'text-slate-400'
            }`}>
                { paneTitle }
                </span>
                </div>

                < div className = "flex items-center gap-1" >
                    { activeTab && activeTab.connectionStatus === 'disconnected' && (
                        <button
                          type="button"
onClick = {(e) => {
    e.stopPropagation();
    handleReconnectPane(paneId);
}}
className = "p-1 hover:bg-slate-800/60 text-amber-500 hover:text-white rounded cursor-pointer transition-colors flex items-center justify-center border-none bg-transparent"
title = "Reconnect terminal session"
    >
    <RefreshCw size={ 11 } />
        </button>
                      )}
{/* Search Toggle button */ }
<button
                        type="button"
onClick = {(e) => {
    e.stopPropagation();
    const isCurrentlySearching = showSearch[paneId] ?? false;
    toggleSearch(paneId, !isCurrentlySearching);
}}
className = {`p-1 hover:bg-slate-800/60 rounded cursor-pointer transition-colors flex items-center justify-center border-none bg-transparent ${showSearch[paneId]
    ? 'text-[#00b857] hover:text-emerald-300'
    : 'text-slate-500 hover:text-slate-200'
    }`}
title = "Search terminal scrollback (Ctrl+F)"
    >
    <Search size={ 10 } />
        </button>

{/* Whiteboard Drawing Canvas Toggle */ }
<button
                        type="button"
onClick = {(e) => {
    e.stopPropagation();
    const active = !drawMode[paneId];
    setDrawMode(prev => ({ ...prev, [paneId]: active }));
}}
className = {`p-1 hover:bg-slate-800/60 rounded cursor-pointer transition-colors flex items-center justify-center border-none bg-transparent ${drawMode[paneId]
    ? 'text-[#00b857] hover:text-emerald-300'
    : 'text-slate-500 hover:text-slate-200'
    }`}
title = "Toggle Visual Annotation Drawing Canvas"
    >
    <Tv size={ 10 } />
        </button>

{/* Session Recording Button */ }
<button
                        type="button"
onClick = {(e) => {
    e.stopPropagation();
    handleToggleRecording(paneId);
}}
className = {`flex items-center gap-1 border rounded font-mono text-[8px] font-bold uppercase px-1.5 py-0.5 tracking-wide cursor-pointer transition-all duration-100 shrink-0 ${isRecording[paneId]
    ? 'bg-red-500/15 border-red-500/40 text-red-500 hover:bg-red-500/25 shadow-[0_0_8px_rgba(239,68,68,0.2)]'
    : 'bg-slate-800/40 border-slate-700/50 text-slate-500 hover:bg-slate-800 hover:text-slate-400'
    }`}
title = { isRecording[paneId]? "Stop recording terminal session" : "Record terminal session"}
    >
    <span className={ `w-1.5 h-1.5 rounded-full shrink-0 ${isRecording[paneId] ? 'bg-red-500 animate-pulse' : 'bg-slate-400'}` } />
{ isRecording[paneId] ? 'STOP' : 'REC' }
</button>

                    {/* Broadcast/Synchronize Panes button */}
                    {(() => {
                        const broadcastGroup = paneBroadcastGroups[paneId];
                        return (
                            <div className="relative inline-block sync-group-container">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveSyncDropdownPaneId(activeSyncDropdownPaneId === paneId ? null : paneId);
                                  }}
                                  className={`flex items-center gap-1 border rounded font-mono text-[8px] font-bold uppercase px-1.5 py-0.5 tracking-wide cursor-pointer transition-all duration-100 shrink-0 ${
                                    broadcastGroup === 'A' ? 'bg-red-500/15 border-red-500/40 text-red-400 hover:bg-red-500/25 shadow-[0_0_8px_rgba(239,68,68,0.15)]' :
                                    broadcastGroup === 'B' ? 'bg-blue-500/15 border-blue-500/40 text-blue-400 hover:bg-blue-500/25 shadow-[0_0_8px_rgba(59,130,246,0.15)]' :
                                    broadcastGroup === 'C' ? 'bg-amber-500/15 border-amber-500/40 text-amber-400 hover:bg-amber-500/25 shadow-[0_0_8px_rgba(245,158,11,0.15)]' :
                                    broadcastGroup ? 'bg-[#00b857]/15 border-[#00b857]/40 text-[#00b857] hover:bg-[#00b857]/25 shadow-[0_0_8px_rgba(0,184,87,0.15)]' :
                                    'bg-slate-800/40 border-slate-700/50 text-slate-500 hover:bg-slate-800 hover:text-slate-400'
                                  }`}
                                  title={
                                    broadcastGroup ? `Broadcast Active: ${broadcastGroup} (Typing syncs with other ${broadcastGroup} panes)` : "Broadcast Sync (Click to assign sync group)"
                                  }
                                >
                                  <Radio size={8} className={broadcastGroup ? 'animate-pulse' : ''} />
                                  <span>{broadcastGroup ? `SYNC: ${broadcastGroup}` : 'SYNC'}</span>
                                </button>

                                {activeSyncDropdownPaneId === paneId && (
                                    <div className="absolute right-0 mt-1 w-44 bg-[#0a121d] border border-slate-800 rounded-lg shadow-xl z-50 p-2 text-left space-y-1.5">
                                        <div className="text-[9px] font-extrabold text-slate-400 px-1 uppercase tracking-wider mb-1">
                                            Select Sync Group
                                        </div>
                                        
                                        {/* None/Disable Option */}
                                        <button
                                          type="button"
                                          onClick={() => {
                                              setPaneBroadcastGroups(prev => ({ ...prev, [paneId]: null }));
                                              setActiveSyncDropdownPaneId(null);
                                          }}
                                          className={`w-full text-[10px] text-left px-2 py-1 rounded transition-colors border-none cursor-pointer flex items-center justify-between ${
                                            !broadcastGroup ? 'bg-slate-800 text-white font-bold' : 'bg-transparent text-slate-300 hover:bg-slate-800/60'
                                          }`}
                                        >
                                          <span>None (Disabled)</span>
                                          {!broadcastGroup && <Check size={10} className="text-[#00b857]" />}
                                        </button>

                                        <div className="border-t border-slate-800/60 my-1" />

                                        {/* List existing groups */}
                                        <div className="max-h-28 overflow-y-auto space-y-0.5 custom-scrollbar">
                                          {syncGroupsList.map((groupName) => (
                                            <button
                                              key={groupName}
                                              type="button"
                                              onClick={() => {
                                                  setPaneBroadcastGroups(prev => ({ ...prev, [paneId]: groupName }));
                                                  setActiveSyncDropdownPaneId(null);
                                              }}
                                              className={`w-full text-[10px] text-left px-2 py-1 rounded transition-colors border-none cursor-pointer flex items-center justify-between truncate ${
                                                broadcastGroup === groupName 
                                                  ? 'bg-[#00b857]/15 text-[#00b857] font-bold border border-[#00b857]/30' 
                                                  : 'bg-transparent text-slate-300 hover:bg-slate-800/60'
                                              }`}
                                            >
                                              <span>Group {groupName}</span>
                                              {broadcastGroup === groupName && <Check size={10} />}
                                            </button>
                                          ))}
                                        </div>

                                        <div className="border-t border-slate-800/60 my-1" />

                                        {/* Create New Group Input */}
                                        <div className="px-1 pt-1">
                                          <form
                                            onSubmit={(e) => {
                                                e.preventDefault();
                                                const formData = new FormData(e.currentTarget);
                                                const name = (formData.get('newGroupName') as string || '').trim();
                                                if (name) {
                                                    if (!syncGroupsList.includes(name)) {
                                                        setSyncGroupsList(prev => [...prev, name]);
                                                    }
                                                    setPaneBroadcastGroups(prev => ({ ...prev, [paneId]: name }));
                                                    setActiveSyncDropdownPaneId(null);
                                                }
                                            }}
                                            className="flex items-center gap-1"
                                          >
                                            <input
                                              type="text"
                                              name="newGroupName"
                                              placeholder="New Group..."
                                              autoFocus
                                              className="w-full bg-slate-900 border border-slate-700/80 rounded px-1.5 py-0.5 text-[10px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#00b857]"
                                            />
                                            <button
                                              type="submit"
                                              className="p-1 bg-[#00b857] hover:bg-[#009b46] text-white rounded cursor-pointer border-none flex items-center justify-center shrink-0"
                                              title="Create group"
                                            >
                                              <Plus size={10} />
                                            </button>
                                          </form>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })()}

{/* Replay Player Button */ }
{
    recordingLogs[paneId] && recordingLogs[paneId].length > 0 && !isRecording[paneId] && (
        <button
                          type="button"
    onClick = {(e) => {
        e.stopPropagation();
        setShowReplayPaneId(paneId);
    }
}
className = "flex items-center gap-1 bg-[#00b857]/15 hover:bg-[#00b857]/25 text-[#00b857] hover:text-white border border-[#00b857]/30 transition-all font-bold text-[8px] uppercase px-1.5 py-0.5 rounded cursor-pointer shrink-0"
title = "Replay last recorded session"
    >
    <Play size={ 8 } className = "shrink-0" />
        <span>PLAY </span>
        </button>
                      )}

{/* AI Diagnose Output Button */ }
<button
                        type="button"
onClick = {(e) => {
    e.stopPropagation();
    handleDiagnoseError(paneId);
}}
className = "px-1.5 py-0.5 rounded border border-amber-500/30 text-amber-500 bg-amber-500/10 hover:bg-amber-500/20 text-[8px] font-bold uppercase tracking-wide cursor-pointer flex items-center justify-center shrink-0"
title = "Diagnose last terminal error outputs with AI"
    >
    DIAGNOSE
    </button>

{/* AI Helper Toggle Button */ }
<button
                        type="button"
onClick = {(e) => {
    e.stopPropagation();
    const activeState = showPaneAiPanel[paneId] ?? false;
    setShowPaneAiPanel(prev => ({
        ...prev,
        [paneId]: !activeState
    }));
}}
className = {`p-1 hover:bg-slate-800/60 rounded cursor-pointer transition-colors flex items-center justify-center border-none bg-transparent ${showPaneAiPanel[paneId]
    ? 'text-[#00b857] hover:text-emerald-300'
    : 'text-slate-500 hover:text-slate-200'
    }`}
title = "Open FilePilot Autopilot Helper Panel"
    >
    <Sparkles size={ 10 } />
        </button>

{/* Maximize / Restore button (show if there is more than 1 pane) */ }
{
    numPanes > 1 && (
        <button
                          onClick={
        (e) => {
            e.stopPropagation();
            handleToggleMaximizePane(paneId);
        }
    }
    className = "p-1 hover:bg-slate-800/60 text-slate-500 hover:text-slate-200 rounded cursor-pointer transition-colors flex items-center justify-center border-none bg-transparent"
    title = { activeTab?.maximizedPaneId === paneId ? "Restore split layout" : "Maximize console"
}
                        >
    { activeTab?.maximizedPaneId === paneId ? (
        <Minimize2 size= { 10} />
                          ) : (
    <Maximize2 size= { 10} />
                          )}
</button>
                      )}

{/* Close button (if more than 1 pane) */ }
{
    numPanes > 1 && (
        <button
                          onClick={
        (e) => {
            e.stopPropagation();
            handleClosePane(paneId);
        }
    }
    className = "p-1 hover:bg-red-950/40 text-slate-500 hover:text-red-450 rounded cursor-pointer transition-colors flex items-center justify-center border-none bg-transparent"
    title = "Close pane"
        >
        <X size={ 10 } />
            </button>
                      )
}
</div>
    </div>

    <div className = "flex-1 min-h-0 relative overflow-hidden" >
        <div
                      ref={ (el) => bindTerminalEl(paneId, el) }
className = {`w-full h-full p-2 transition-all duration-75 ${commentsMode ? 'cursor-crosshair' : ''} ${bellPanes[paneId] ? 'bg-red-500/20 shadow-[inset_0_0_15px_rgba(239,68,68,0.5)] ring-2 ring-red-500/60' : 'bg-[#050b14]'}`}
                    />
        <div className = "hidden" data-scroll-nonce={ scrollNonce } />

        {/* Collaborative Drawing Canvas */}
        {drawMode[paneId] && (
          <WhiteboardCanvasComponent
            paneId={paneId}
            drawColor={drawColor[paneId] || '#f43f5e'}
            collabUsername={collabUsername}
            activeTabId={activeTab?.id || paneId}
          />
        )}

        {drawMode[paneId] && (
          <div 
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute top-2 left-2 z-30 flex items-center gap-1.5 bg-[#01080c]/98 border border-slate-800 rounded-lg px-2 py-1 shadow-2xl select-none"
          >
            <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest mr-1">Draw:</span>
            {['#f43f5e', '#00b857', '#3b82f6', '#d946ef'].map((c) => (
              <button
                key={c}
                onClick={() => setDrawColor(prev => ({ ...prev, [paneId]: c }))}
                className="w-3 h-3 rounded-full cursor-pointer transition-transform hover:scale-110 active:scale-95 border-none"
                style={{ 
                  backgroundColor: c, 
                  boxShadow: (drawColor[paneId] || '#f43f5e') === c ? `0 0 8px ${c}` : 'none', 
                  border: (drawColor[paneId] || '#f43f5e') === c ? '1px solid #ffffff' : 'none'
                }}
              />
            ))}
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent(`clear-draw-canvas:${paneId}`));
                invoke('send_collab_msg', {
                  tabId: activeTab?.id || paneId,
                  msg: {
                    type: 'clear_draw',
                    pane_id: paneId,
                    username: collabUsername
                  }
                }).catch(() => {});
              }}
              className="ml-1 p-0.5 rounded hover:bg-slate-800 text-slate-550 hover:text-rose-400 border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
              title="Clear whiteboard drawings"
            >
              <Trash2 size={10} />
            </button>
          </div>
        )}

{/* Collapsible Floating AI Assistant Panel */ }
{
    showPaneAiPanel[paneId] && (
        <div 
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute top-2 right-2 w-[350px] bg-[#030712]/92 backdrop-blur-xl border border-slate-800/80 rounded-xl shadow-[0_0_35px_rgba(0,184,87,0.1)] p-3.5 z-30 flex flex-col gap-2.5 font-sans text-xs text-left animate-fade-in"
        >
            <div className="flex items-center justify-between select-none">
                <div className="flex items-center gap-1.5">
                    <Sparkles size={11} className="text-[#00b857] animate-pulse" />
                    <span className="font-bold bg-gradient-to-r from-emerald-400 via-teal-300 to-emerald-500 bg-clip-text text-transparent uppercase text-[9.5px] tracking-widest font-mono">
                        Autopilot
                    </span>
                </div>
                <button
                    onClick={() => setShowPaneAiPanel(prev => ({ ...prev, [paneId]: false }))}
                    className="p-1 rounded-md hover:bg-slate-900/80 text-slate-500 hover:text-slate-350 border-none bg-transparent cursor-pointer transition-colors"
                >
                    <X size={11} />
                </button>
            </div>
            <div className="h-[1px] w-full bg-gradient-to-r from-transparent via-[#00b857]/45 to-transparent my-0.5" />
{
    (() => {
        const tab = tabs.find(t => t.id === activeTabId);
        const isLocalTab = tab && tab.name === 'Local Session';
        const isWinHost = navigator.userAgent.toLowerCase().includes('win');
        const isWindowsLocal = !!(isWinHost && isLocalTab);
        return (
            <PaneAiAssistantComponent 
                              paneId= { paneId }
        isWindowsLocal = { isWindowsLocal }
        aiPrompt = { paneAiPrompts[paneId] || '' }
        aiTrigger = { paneAiTriggers[paneId] || 0 }
        includeHistory = { includeHistory[paneId] ?? false }
        setIncludeHistory = {(val) => setIncludeHistory(prev => ({ ...prev, [paneId]: val }))}
        aiMode = { paneAiModes[paneId] || 'command' }
        setAiMode = {(mode) => setPaneAiModes(prev => ({ ...prev, [paneId]: mode }))}
        />
                          );
}) ()}
</div>
                    )}

{/* Floating Sparkle next to cursor */ }
{
    (() => {
        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return null;
        const term = session.term;

        const coords = cursorCoords[paneId] || {
            col: term.buffer.active.cursorX,
            row: term.buffer.active.cursorY
        };

        const screenEl = term.element?.querySelector('.xterm-screen');
        let offsetX = 8;
        let offsetY = 8;
        let charWidth = 8;
        let charHeight = 15;
        if (screenEl) {
            const screenRect = screenEl.getBoundingClientRect();
            const parentRect = screenEl.parentElement?.parentElement?.getBoundingClientRect() || screenRect;
            offsetX = screenRect.left - parentRect.left;
            offsetY = screenRect.top - parentRect.top;
            charWidth = screenRect.width / term.cols;
            charHeight = screenRect.height / term.rows;
        }

        if (coords.col >= term.cols || coords.row >= term.rows) return null;

        const left = coords.col * charWidth + offsetX + 15;
        const top = coords.row * charHeight + offsetY - 2;

        const tab = tabs.find(t => t.id === activeTabId);
        const isLocalTab = tab && tab.name === 'Local Session';
        const isWinHost = navigator.userAgent.toLowerCase().includes('win');
        const isWindowsLocal = !!(isWinHost && isLocalTab);

        const isRightSide = coords.col > term.cols - 45; // ~350px / 8px = ~44 cols
        const isBottomHalf = coords.row > term.rows - 12; // ~180px / 15px = ~12 rows

        return (
            <div
                style={{ left, top }}
                className="absolute z-20 w-5 h-5 select-none animate-fade-in"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {/* Sparkles Trigger Button */}
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        setShowCursorAiPopover(prev => ({
                            ...prev,
                            [paneId]: !prev[paneId]
                        }));
                    }}
                    className="w-5 h-5 rounded-md bg-[#02050b]/95 hover:bg-brand-600 text-brand-400 hover:text-white flex items-center justify-center border border-brand-500/40 hover:border-brand-400/80 shadow-[0_0_12px_rgba(0,184,87,0.2)] hover:shadow-[0_0_18px_rgba(0,184,87,0.5)] cursor-pointer transition-all duration-300 hover:scale-110 active:scale-95 ease-out shrink-0"
                    title="Ask Autopilot at cursor"
                >
                    <Sparkles size={10} className="animate-pulse" />
                </button>

                {/* Float Popover Input Card */}
                {showCursorAiPopover[paneId] && (
                    <div className={`absolute z-10 w-[360px] bg-[#030712]/95 backdrop-blur-xl border border-brand-500/25 rounded-2xl shadow-[0_15px_50px_rgba(0,184,87,0.25)] p-4 flex flex-col gap-3 font-sans text-xs text-left animate-fade-in
                        ${isRightSide ? 'right-full mr-3' : 'left-full ml-3'}
                        ${isBottomHalf ? 'bottom-0' : 'top-0'}
                    `}>
                        <div className="flex flex-col gap-1 select-none">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-1.5">
                                    <div className="relative w-3.5 h-3.5 flex items-center justify-center">
                                        <div className="absolute inset-0 rounded-full bg-brand-500/30 animate-ping" />
                                        <div className="w-2 h-2 rounded-full bg-brand-500" />
                                    </div>
                                    <span className="font-extrabold bg-gradient-to-r from-brand-400 via-emerald-400 to-brand-600 bg-clip-text text-transparent uppercase text-[10px] tracking-widest font-mono">
                                        Autopilot
                                    </span>
                                </div>
                                <button
                                    onClick={() => setShowCursorAiPopover(prev => ({ ...prev, [paneId]: false }))}
                                    className="p-1 rounded-lg hover:bg-slate-900/60 text-slate-500 hover:text-brand-400 border-none bg-transparent cursor-pointer transition-all flex items-center justify-center"
                                >
                                    <X size={11} />
                                </button>
                            </div>
                            <div className="h-[1px] w-full bg-gradient-to-r from-transparent via-[#00b857]/20 to-transparent mt-1.5" />
                        </div>
                        <CursorAiAssistantComponent
                            paneId={paneId}
                            isWindowsLocal={isWindowsLocal}
                            onClose={() => setShowCursorAiPopover(prev => ({ ...prev, [paneId]: false }))}
                        />
                    </div>
                )}
            </div>
                      );
                    }) ()}



{/* Visual Alt-Click Ping Signals */ }
{
    (() => {
        const ping = collabPings[paneId];
        if (!ping) return null;
        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return null;
        const term = session.term;

        const screenEl = term.element?.querySelector('.xterm-screen');
        let offsetX = 8;
        let offsetY = 8;
        let charWidth = 8;
        let charHeight = 15;
        if (screenEl) {
            const screenRect = screenEl.getBoundingClientRect();
            const parentRect = screenEl.parentElement?.parentElement?.getBoundingClientRect() || screenRect;
            offsetX = screenRect.left - parentRect.left;
            offsetY = screenRect.top - parentRect.top;
            charWidth = screenRect.width / term.cols;
            charHeight = screenRect.height / term.rows;
        }

        if (ping.col >= term.cols || ping.row >= term.rows) return null;

        const left = ping.col * charWidth + offsetX;
        const top = ping.row * charHeight + offsetY;

        return (
            <div
                          key= { ping.id }
        className = "absolute pointer-events-none z-30"
        style = {{
            left: `${left}px`,
                top: `${top}px`,
                          }
    }
                        >
        <div
                            className="absolute -left-3 -top-3 w-8 h-8 rounded-full border-2 animate-ping opacity-75"
    style = {{ borderColor: ping.color, animationDuration: '1.2s' }
}
                          />
    < div
className = "w-[2px] h-[15px] shadow-[0_0_10px_currentColor] rounded-full"
style = {{ backgroundColor: ping.color, color: ping.color }}
                          />
    </div>
                      );
                    }) ()}

{/* Shared Line Highlight Annotations */ }
{
    Object.entries(highlightedLines)
        .filter(([key]) => key.startsWith(`${paneId}-`))
        .map(([key, hl]) => {
            const row = parseInt(key.split('-')[1]);
            const session = terminalsRef.current[paneId];
            if (!session || !session.term) return null;
            const term = session.term;

            const screenEl = term.element?.querySelector('.xterm-screen');
            let offsetY = 8;
            let charHeight = 15;
            if (screenEl) {
                const screenRect = screenEl.getBoundingClientRect();
                const parentRect = screenEl.parentElement?.parentElement?.getBoundingClientRect() || screenRect;
                offsetY = screenRect.top - parentRect.top;
                charHeight = screenRect.height / term.rows;
            }
            const top = row * charHeight + offsetY;

            const colors = ['#f43f5e', '#ec4899', '#d946ef', '#a855f7', '#8b5cf6', '#6366f1', '#3b82f6', '#0ea5e9', '#06b6d4', '#14b8a6', '#10b981', '#22c55e'];
            const hash = hl.username.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
            const hlColor = colors[hash % colors.length];

            return (
                <div
                            key= { key }
            className = "absolute left-2 right-2 pointer-events-none z-10 transition-all duration-300"
            style = {{
                top: `${top}px`,
                    height: `${charHeight}px`,
                        backgroundColor: `${hlColor}22`,
                            borderLeft: `3px solid ${hlColor}`,
                            }
        }
                          >
            <span className="absolute right-2 top-0 text-[7px] font-black tracking-widest uppercase px-1 py-0.5 rounded text-white bg-slate-900/80 pointer-events-none select-none" >
        Highlight: { hl.username }
        </span>
        </div>
        );
})}

{/* Teammate Text Selections */ }
{
    Object.values(teammateSelections).map((ts) => {
        const isRecent = Date.now() - ts.lastUpdate < 30000;
        if (!isRecent) return null;

        if (ts.paneId !== paneId) return null;

        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return null;
        const term = session.term;

        const screenEl = term.element?.querySelector('.xterm-screen');
        let offsetX = 8;
        let offsetY = 8;
        let charWidth = 8;
        let charHeight = 15;
        if (screenEl) {
            const screenRect = screenEl.getBoundingClientRect();
            const parentRect = screenEl.parentElement?.parentElement?.getBoundingClientRect() || screenRect;
            offsetX = screenRect.left - parentRect.left;
            offsetY = screenRect.top - parentRect.top;
            charWidth = screenRect.width / term.cols;
            charHeight = screenRect.height / term.rows;
        }

        let startAbsRow = ts.startY;
        let startCol = ts.startX;
        let endAbsRow = ts.endY;
        let endCol = ts.endX;

        if (ts.startLogicalLineText !== undefined && ts.startCharIndex !== undefined) {
            const res = resolveLogicalPosition(term, ts.startLogicalLineText, ts.startCharIndex, ts.startY);
            startAbsRow = res.absRow;
            startCol = res.col;
        }
        if (ts.endLogicalLineText !== undefined && ts.endCharIndex !== undefined) {
            const res = resolveLogicalPosition(term, ts.endLogicalLineText, ts.endCharIndex, ts.endY);
            endAbsRow = res.absRow;
            endCol = res.col;
        }

        console.log('[Collab Debug] Rendering teammateSelection: ' + JSON.stringify({
            username: ts.username,
            startY: ts.startY,
            endY: ts.endY,
            startX: ts.startX,
            endX: ts.endX,
            startAbsRow,
            endAbsRow,
            startCol,
            endCol,
            viewportY: term.buffer.active.viewportY,
            rows: term.rows
        }));

        const selColor = 'rgba(0, 184, 87, 0.25)';

        const highlights: ReactNode[] = [];

        for (let r = 0; r < term.rows; r++) {
            const absRow = term.buffer.active.viewportY + r;
            if (absRow >= startAbsRow && absRow <= endAbsRow) {
                const colStart = (absRow === startAbsRow) ? startCol : 0;
                const colEnd = (absRow === endAbsRow) ? endCol : term.cols;

                if (colEnd > colStart) {
                    highlights.push(
                        <div
                                key={`sel-${ts.username}-${r}`}
                className = "absolute pointer-events-none z-10"
                style = {{
                    left: `${colStart * charWidth + offsetX}px`,
                        width: `${(colEnd - colStart) * charWidth}px`,
                            top: `${r * charHeight + offsetY}px`,
                                height: `${charHeight}px`,
                                    backgroundColor: selColor,
                                }
            }
                              />
                            );
}
                        }
                      }

return <Fragment key={ `sel-group-${ts.username}` }> { highlights } </Fragment>;
                    })}

{/* Collaborative Multi-player Cursors */ }
{
    showTeammateCursors && Object.values(teammateCursors).map((tc) => {
        const isRecent = Date.now() - tc.lastUpdate < 60000;
        if (!isRecent) return null;

        // Only show teammate cursor if it's in this specific pane
        const targetPaneId = tc.paneId || activeTab?.id;
        if (targetPaneId !== paneId) return null;

        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return null;
        const term = session.term;

        // Translate absolute row relative to local scroll viewport
        let localRow = tc.row;
        let localCol = tc.col;
        if (tc.logicalLineText !== undefined && tc.charIndex !== undefined && tc.absoluteRow !== undefined) {
            const res = resolveLogicalPosition(term, tc.logicalLineText, tc.charIndex, tc.absoluteRow);
            localRow = res.absRow - term.buffer.active.viewportY;
            localCol = res.col;
        } else if (tc.absoluteRow !== undefined) {
            localRow = tc.absoluteRow - term.buffer.active.viewportY;
        }

        // Hide cursor if it's scrolled out of view
        if (localRow < 0 || localRow >= term.rows) return null;

        if (localCol >= term.cols) return null;

        const screenEl = term.element?.querySelector('.xterm-screen');
        let offsetX = 8;
        let offsetY = 8;
        let charWidth = 8;
        let charHeight = 15;
        if (screenEl) {
            const screenRect = screenEl.getBoundingClientRect();
            const parentRect = screenEl.parentElement?.parentElement?.getBoundingClientRect() || screenRect;
            offsetX = screenRect.left - parentRect.left;
            offsetY = screenRect.top - parentRect.top;
            charWidth = screenRect.width / term.cols;
            charHeight = screenRect.height / term.rows;
        }

        const left = localCol * charWidth + offsetX;
        const top = localRow * charHeight + offsetY;

        const cursorColor = '#00b857';

        // Fading logic for idle users (idle if no updates for 5+ seconds)
        const timeSinceLastUpdate = Date.now() - tc.lastUpdate;
        const isIdle = timeSinceLastUpdate > 5000;
        const opacity = isIdle ? 0.35 : 0.9;

        return (
            <div
                          key= { tc.username }
        className = "absolute pointer-events-none z-20 transition-all duration-75 ease-out"
        style = {{
            left: `${left}px`,
                top: `${top}px`,
                    opacity,
                          }
    }
                        >
        <div
                            className="w-3 flex justify-center pointer-events-auto cursor-help group"
                            style = {{ height: `${charHeight}px` }}
                          >
    {/* The actual visible cursor line */ }
    < div
className = "w-[2px] h-full animate-pulse"
style = {{ backgroundColor: cursorColor }}
                            />
{/* The popup name badge on hover */ }
<div
                              className="absolute left-4 top-0 px-1.5 py-0.5 rounded text-[8px] font-mono font-bold text-white whitespace-nowrap shadow-md opacity-0 group-hover:opacity-100 transition-all duration-150 scale-95 group-hover:scale-100 pointer-events-none z-30"
style = {{ backgroundColor: cursorColor }}
                            >
    { tc.username }({ tc.systemName || 'PC' })
    </div>
    </div>
    </div>
                      );
                    })}

{/* Figma Pinned Comments Overlay */ }
{
    (comments[paneId] || []).map((c) => {
        const session = terminalsRef.current[paneId];
        if (!session || !session.term) return null;
        const term = session.term;

        const screenEl = term.element?.querySelector('.xterm-screen');
        let offsetX = 8;
        let offsetY = 8;
        if (screenEl) {
            const screenRect = screenEl.getBoundingClientRect();
            const parentRect = screenEl.parentElement?.parentElement?.getBoundingClientRect() || screenRect;
            offsetX = screenRect.left - parentRect.left;
            offsetY = screenRect.top - parentRect.top;
        }

        const charWidth = (term as any)._core?._renderService?.dimensions?.actualCellWidth || 8;
        const charHeight = (term as any)._core?._renderService?.dimensions?.actualCellHeight || 15;

        let vRow = c.absoluteRow - term.buffer.active.baseY;
        let vCol = c.col;
        if (c.logicalLineText !== undefined && c.charIndex !== undefined) {
            const res = resolveLogicalPosition(term, c.logicalLineText, c.charIndex, c.absoluteRow);
            vRow = res.absRow - term.buffer.active.baseY;
            vCol = res.col;
        }
        if (vRow < 0 || vRow >= term.rows) return null;

        const left = vCol * charWidth + offsetX;
        const top = vRow * charHeight + offsetY;

        const colors = ['bg-rose-500', 'bg-pink-500', 'bg-fuchsia-500', 'bg-purple-500', 'bg-violet-500', 'bg-indigo-500', 'bg-blue-500', 'bg-sky-500', 'bg-cyan-500', 'bg-teal-500', 'bg-emerald-500', 'bg-green-500'];
        const hash = c.username.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
        const bubbleColor = colors[hash % colors.length];
        const initials = c.username.slice(0, 2).toUpperCase();

        return (
            <div
                          key= { c.id }
        className = "absolute z-30 group pointer-events-auto"
        onClick = {(e) => e.stopPropagation()
    }
                          onMouseDown = {(e) => e.stopPropagation()}
onMouseUp = {(e) => e.stopPropagation()}
onKeyDown = {(e) => e.stopPropagation()}
onKeyUp = {(e) => e.stopPropagation()}
style = {{
    left: `${left}px`,
        top: `${top}px`,
            transform: 'translate(-50%, -50%)',
                          }}
                        >
    {/* Comment Avatar Bubble */ }
    < div className = {`w-5 h-5 rounded-full ${bubbleColor} text-white border border-slate-900 shadow-md flex items-center justify-center text-[8px] font-black uppercase cursor-pointer hover:scale-115 transition-transform`}>
        { initials }
        </div>

{/* Hover comment card details */ }
<div className="absolute left-6 top-0 hidden group-hover:flex flex-col bg-[#001721] border border-slate-800 rounded-lg p-2.5 shadow-2xl w-48 font-mono text-[9px] text-slate-200 z-50 pointer-events-auto" >
    <div className="flex items-center justify-between border-b border-slate-800/60 pb-1 mb-1" >
        <span className="font-extrabold text-sky-400 truncate max-w-[70%]" >
            { c.username }
            </span>
            < span className = "text-[7px] text-slate-500" >
                { c.systemName }
                </span>
                </div>
                < p className = "text-slate-300 break-words leading-relaxed whitespace-pre-wrap mb-1.5" >
                    { c.text }
                    </p>
                    < button
onClick = {(e) => {
    e.stopPropagation();
    invoke('send_collab_msg', {
        tabId: activeTab?.id,
        msg: {
            type: 'resolve_comment',
            pane_id: paneId,
            id: c.id,
        },
    }).catch(() => { });
    setComments((prev) => ({
        ...prev,
        [paneId]: (prev[paneId] || []).filter((item) => item.id !== c.id),
    }));
}}
className = "text-[7.5px] font-bold text-rose-400 hover:text-rose-300 flex items-center gap-0.5 mt-1 border-none bg-transparent cursor-pointer self-start"
    >
    Resolve
    </button>
    </div>
    </div>
                      );
                    })}

{/* Active Comment Input Form */ }
{
    activeCommentInput && activeCommentInput.paneId === paneId && (
        <form
                        onClick={ (e) => e.stopPropagation() }
    onMouseDown = {(e) => e.stopPropagation()}
onMouseUp = {(e) => e.stopPropagation()}
onKeyDown = {(e) => e.stopPropagation()}
onKeyUp = {(e) => e.stopPropagation()}
onSubmit = {(e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const input = form.elements.namedItem('commentInput') as HTMLInputElement;
    const val = input.value.trim();
    if (!val) {
        setActiveCommentInput(null);
        return;
    }

    const commentId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : Math.random().toString(36).substring(2, 11);
    const newComment = {
        id: commentId,
        username: collabUsername,
        systemName: collabSystemName,
        text: val,
        col: activeCommentInput.col,
        row: activeCommentInput.row,
        absoluteRow: activeCommentInput.absoluteRow,
        timestamp: Date.now(),
    };

    // Append locally
    setComments((prev) => ({
        ...prev,
        [paneId]: [...(prev[paneId] || []), newComment],
    }));

    // Broadcast
    invoke('send_collab_msg', {
            tabId: activeTab?.id,
        msg: {
        type: 'new_comment',
        pane_id: paneId,
        id: commentId,
        username: collabUsername,
        system_name: collabSystemName,
        text: val,
        col: activeCommentInput.col,
        row: activeCommentInput.row,
        absolute_row: activeCommentInput.absoluteRow,
        timestamp: newComment.timestamp,
    },
                          }).catch (() => { });

setActiveCommentInput(null);
                        }}
className = "absolute z-40 bg-[#02131b]/95 backdrop-blur-md border border-slate-700/60 rounded-xl p-3 shadow-[0_10px_30px_rgba(0,0,0,0.6)] w-52 flex flex-col gap-2 font-mono text-[9px] pointer-events-auto"
style = {{
    left: `${activeCommentInput.x}px`,
        top: `${activeCommentInput.y}px`,
                        }}
                      >
    <div className="text-slate-400 font-bold border-b border-slate-800 pb-1 flex items-center gap-1" >
        <MessageSquare size={ 10 } className = "text-sky-400" />
            <span>Add Comment </span>
                </div>
                < input
name = "commentInput"
type = "text"
placeholder = "Type comment..."
autoFocus
autoComplete = "off"
onClick = {(e) => {
    e.stopPropagation();
    e.currentTarget.focus();
}}
onMouseDown = {(e) => e.stopPropagation()}
onMouseUp = {(e) => e.stopPropagation()}
onKeyDown = {(e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
        setActiveCommentInput(null);
    }
}}
onKeyUp = {(e) => e.stopPropagation()}
className = "w-full px-2 py-1 bg-[#050b14] border border-slate-800 rounded text-slate-200 text-[9px] focus:border-sky-500 outline-none"
    />
    <div className="flex gap-1 justify-end mt-1" >
        <button
                            type="button"
onClick = {(e) => {
    e.stopPropagation();
    setActiveCommentInput(null);
}}
onMouseDown = {(e) => e.stopPropagation()}
onMouseUp = {(e) => e.stopPropagation()}
onKeyDown = {(e) => e.stopPropagation()}
onKeyUp = {(e) => e.stopPropagation()}
className = "px-2 py-0.5 bg-slate-800 hover:bg-slate-750 text-slate-350 rounded text-[8px] font-bold border-none cursor-pointer"
    >
    Cancel
    </button>
    < button
type = "submit"
onClick = {(e) => e.stopPropagation()}
onMouseDown = {(e) => e.stopPropagation()}
onMouseUp = {(e) => e.stopPropagation()}
onKeyDown = {(e) => e.stopPropagation()}
onKeyUp = {(e) => e.stopPropagation()}
className = "px-2 py-0.5 bg-sky-600 hover:bg-sky-500 text-white rounded text-[8px] font-bold border-none cursor-pointer"
    >
    Post
    </button>
    </div>
    </form>
                    )}

{/* Move drop target indicator overlay */ }
{
    dragOverPaneId === paneId && draggingPaneId !== paneId && (
        <div className="absolute inset-0 bg-[#001017]/90 z-40 flex flex-col items-center justify-center gap-2.5 border-2 border-dashed border-[#00b857] animate-fade-in backdrop-blur-[2px] select-none pointer-events-none" >
            <div className="p-3 bg-[#00b857]/10 rounded-full text-[#00b857] animate-pulse border border-[#00b857]/20 shadow-[0_0_15px_rgba(0,184,87,0.15)]" >
                <Move size={ 20 } />
                    </div>
                    < span className = "text-[10px] font-bold uppercase tracking-widest text-[#00b857] font-sans" >
                        Move Console Here
                            </span>
                            </div>
                    )
}

{/* Floating find bar overlay */ }
{
    showSearch[paneId] && (
        <div
                        className="absolute top-3 right-3 z-30 bg-[#001721]/95 border border-[#113243] rounded-md p-1.5 shadow-2xl flex items-center gap-1.5 animate-scale-in select-none text-[10px] backdrop-blur-md"
    onClick = {(e) => e.stopPropagation()
}
                      >
    <input
                          type="text"
placeholder = "Find..."
value = { searchQuery[paneId] || '' }
onChange = {(e) => handleSearchChange(paneId, e.target.value)}
onKeyDown = {(e) => {
    if (e.key === 'Enter') {
        if (e.shiftKey) {
            handleSearchPrev(paneId);
        } else {
            handleSearchNext(paneId);
        }
    } else if (e.key === 'Escape') {
        toggleSearch(paneId, false);
    }
}}
autoFocus
className = "bg-[#001017] border border-slate-800 text-white px-2 py-1 rounded focus:outline-none focus:border-[#00b857] text-[10px] w-28 font-sans"
    />
    <button
                          onClick={ () => handleSearchPrev(paneId) }
className = "p-1 hover:bg-slate-850 text-slate-400 hover:text-white rounded border-none bg-transparent cursor-pointer font-bold"
title = "Find Previous (Shift+Enter)"
    >
                          ▲
</button>
    < button
onClick = {() => handleSearchNext(paneId)}
className = "p-1 hover:bg-slate-850 text-slate-400 hover:text-white rounded border-none bg-transparent cursor-pointer font-bold"
title = "Find Next (Enter)"
    >
                          ▼
</button>
    < button
onClick = {() => toggleSearch(paneId, false)}
className = "p-1 hover:bg-slate-850 text-slate-450 hover:text-red-400 rounded border-none bg-transparent cursor-pointer"
title = "Close Find (Escape)"
    >
    <X size={ 10 } />
        </button>
        </div>
                    )}
</div>
    </div>
              );
            };

if (!activeTabId) {
    return <div className="w-full h-full text-slate-400 flex items-center justify-center" > No terminal active </div>;
}

// If a pane is currently maximized, bypass the splits grid and render it full screen!
if (activeTab?.maximizedPaneId && activePanes.includes(activeTab.maximizedPaneId)) {
    return renderPane(activeTab.maximizedPaneId, activePanes.indexOf(activeTab.maximizedPaneId));
}

if (numPanes === 1) {
    return renderPane(activePanes[0], 0);
}

const layout = activeTab?.layout || 'single';

if (numPanes === 2) {
    const defaultSize = layout === 'split-v' ? 300 : 50;
    return (
        <SplitPane
                  direction= { layout === 'split-v' ? 'vertical' : 'horizontal'
}
initialSize = { activeTab?.splitSizes?.[0] ?? defaultSize }
onChange = {(size) => handleSplitSizeChange(0, size)}
                >
    { renderPane(activePanes[0], 0) }
{ renderPane(activePanes[1], 1) }
</SplitPane>
              );
            }

if (numPanes === 3) {
    if (layout === 'split-h') {
        return (
            <SplitPane
                    direction= "horizontal"
        initialSize = { activeTab?.splitSizes?.[0] ?? 33 }
        onChange = {(size) => handleSplitSizeChange(0, size)
    }
                  >
        { renderPane(activePanes[0], 0) }
        < SplitPane
    direction = "horizontal"
    initialSize = { activeTab?.splitSizes?.[1] ?? 50 }
    onChange = {(size) => handleSplitSizeChange(1, size)
}
                    >
    { renderPane(activePanes[1], 1) }
{ renderPane(activePanes[2], 2) }
</SplitPane>
    </SplitPane>
                );
              } else if (layout === 'split-v') {
    return (
        <SplitPane
                    direction= "vertical"
    initialSize = { activeTab?.splitSizes?.[0] ?? 200 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    { renderPane(activePanes[0], 0) }
    < SplitPane
direction = "vertical"
initialSize = { activeTab?.splitSizes?.[1] ?? 200 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[1], 1) }
{ renderPane(activePanes[2], 2) }
</SplitPane>
    </SplitPane>
                );
              } else if (layout === 'grid-h') {
    return (
        <SplitPane
                    direction= "horizontal"
    initialSize = { activeTab?.splitSizes?.[0] ?? 50 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    { renderPane(activePanes[0], 0) }
    < SplitPane
direction = "vertical"
initialSize = { activeTab?.splitSizes?.[1] ?? 250 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[1], 1) }
{ renderPane(activePanes[2], 2) }
</SplitPane>
    </SplitPane>
                );
              } else {
    return (
        <SplitPane
                    direction= "vertical"
    initialSize = { activeTab?.splitSizes?.[0] ?? 250 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    { renderPane(activePanes[0], 0) }
    < SplitPane
direction = "horizontal"
initialSize = { activeTab?.splitSizes?.[1] ?? 50 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[1], 1) }
{ renderPane(activePanes[2], 2) }
</SplitPane>
    </SplitPane>
                );
              }
            }

if (numPanes === 4) {
    if (layout === 'split-h') {
        return (
            <SplitPane
                    direction= "horizontal"
        initialSize = { activeTab?.splitSizes?.[0] ?? 25 }
        onChange = {(size) => handleSplitSizeChange(0, size)
    }
                  >
        { renderPane(activePanes[0], 0) }
        < SplitPane
    direction = "horizontal"
    initialSize = { activeTab?.splitSizes?.[1] ?? 33 }
    onChange = {(size) => handleSplitSizeChange(1, size)
}
                    >
    { renderPane(activePanes[1], 1) }
    < SplitPane
direction = "horizontal"
initialSize = { activeTab?.splitSizes?.[2] ?? 50 }
onChange = {(size) => handleSplitSizeChange(2, size)}
                      >
    { renderPane(activePanes[2], 2) }
{ renderPane(activePanes[3], 3) }
</SplitPane>
    </SplitPane>
    </SplitPane>
                );
              } else if (layout === 'split-v') {
    return (
        <SplitPane
                    direction= "vertical"
    initialSize = { activeTab?.splitSizes?.[0] ?? 150 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    { renderPane(activePanes[0], 0) }
    < SplitPane
direction = "vertical"
initialSize = { activeTab?.splitSizes?.[1] ?? 150 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[1], 1) }
    < SplitPane
direction = "vertical"
initialSize = { activeTab?.splitSizes?.[2] ?? 150 }
onChange = {(size) => handleSplitSizeChange(2, size)}
                      >
    { renderPane(activePanes[2], 2) }
{ renderPane(activePanes[3], 3) }
</SplitPane>
    </SplitPane>
    </SplitPane>
                );
              } else if (layout === 'grid-h') {
    return (
        <SplitPane
                    direction= "horizontal"
    initialSize = { activeTab?.splitSizes?.[0] ?? 50 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    <SplitPane
                      direction="vertical"
initialSize = { activeTab?.splitSizes?.[1] ?? 250 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[0], 0) }
{ renderPane(activePanes[1], 1) }
</SplitPane>
    < SplitPane
direction = "vertical"
initialSize = { activeTab?.splitSizes?.[2] ?? 250 }
onChange = {(size) => handleSplitSizeChange(2, size)}
                    >
    { renderPane(activePanes[2], 2) }
{ renderPane(activePanes[3], 3) }
</SplitPane>
    </SplitPane>
                );
              } else if (layout === 'rows-3-1') {
    return (
        <SplitPane
                    direction= "vertical"
    initialSize = { activeTab?.splitSizes?.[0] ?? 250 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    <SplitPane
                      direction="horizontal"
initialSize = { activeTab?.splitSizes?.[1] ?? 33 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[0], 0) }
    < SplitPane
direction = "horizontal"
initialSize = { activeTab?.splitSizes?.[2] ?? 50 }
onChange = {(size) => handleSplitSizeChange(2, size)}
                      >
    { renderPane(activePanes[1], 1) }
{ renderPane(activePanes[2], 2) }
</SplitPane>
    </SplitPane>
{ renderPane(activePanes[3], 3) }
</SplitPane>
                );
              } else if (layout === 'rows-1-3') {
    return (
        <SplitPane
                    direction= "vertical"
    initialSize = { activeTab?.splitSizes?.[0] ?? 200 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    { renderPane(activePanes[0], 0) }
    < SplitPane
direction = "horizontal"
initialSize = { activeTab?.splitSizes?.[1] ?? 33 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[1], 1) }
    < SplitPane
direction = "horizontal"
initialSize = { activeTab?.splitSizes?.[2] ?? 50 }
onChange = {(size) => handleSplitSizeChange(2, size)}
                      >
    { renderPane(activePanes[2], 2) }
{ renderPane(activePanes[3], 3) }
</SplitPane>
    </SplitPane>
    </SplitPane>
                );
              } else {
    return (
        <SplitPane
                    direction= "vertical"
    initialSize = { activeTab?.splitSizes?.[0] ?? 250 }
    onChange = {(size) => handleSplitSizeChange(0, size)
}
                  >
    <SplitPane
                      direction="horizontal"
initialSize = { activeTab?.splitSizes?.[1] ?? 50 }
onChange = {(size) => handleSplitSizeChange(1, size)}
                    >
    { renderPane(activePanes[0], 0) }
{ renderPane(activePanes[1], 1) }
</SplitPane>
    < SplitPane
direction = "horizontal"
initialSize = { activeTab?.splitSizes?.[2] ?? 50 }
onChange = {(size) => handleSplitSizeChange(2, size)}
                    >
    { renderPane(activePanes[2], 2) }
{ renderPane(activePanes[3], 3) }
</SplitPane>
    </SplitPane>
                );
              }
            }
          }) ()}

{/* Autocomplete suggestions overlay */ }
{
    showSuggestions && suggestions.length > 0 && (
        <div
              className="absolute z-50 bg-[#001721]/95 border border-[#113243] rounded-md shadow-[0_0_30px_rgba(0,184,87,0.12)] p-0 py-1 max-h-48 overflow-y-auto w-80 backdrop-blur-md"
    style = {{
        top: cursorPos.top,
            left: cursorPos.left,
              }
}
onClick = {(e) => e.stopPropagation()}
            >
{
    suggestions.map((item, idx) => (
        <div
                  key= { item.value }
                  onMouseEnter = {() => setActiveIndex(idx)}
className = {`flex items-center justify-between px-3.5 py-1.5 rounded-none text-[10.5px] cursor-pointer select-none transition-all border-l-[3px] font-sans ${idx === activeIndex
    ? 'bg-[#002534] border-[#00b857] text-white shadow-inner'
    : 'border-transparent text-slate-300 hover:bg-[#001017] hover:text-white'
    }`}
onClick = {() => {
    setActiveIndex(idx);
    setTimeout(() => {
        acceptSuggestionRef.current();
    }, 0);
}}
                >
    <div className="flex items-center gap-2 truncate" >
        { item.type === 'command' && <TermIcon size={ 11 } className = {`${idx === activeIndex ? 'text-slate-200' : 'text-slate-400'} shrink-0`} />}
{ item.type === 'folder' && <FolderIcon size={ 11 } className = {`${idx === activeIndex ? 'text-slate-200' : 'text-slate-400'} shrink-0` } />}
{ item.type === 'file' && <FileIcon size={ 11 } className = {`${idx === activeIndex ? 'text-slate-200' : 'text-slate-400'} shrink-0` } />}
<span className={
    `font-mono truncate ${idx === activeIndex ? 'text-white font-semibold' : 'text-slate-200'
        }`
}>
    { renderHighlightedValue(item.value, getQueryWord()) }
    </span>
    </div>
{
    item.desc && (
        <span className={
        `text-[9.5px] truncate max-w-[150px] font-sans font-medium ${idx === activeIndex ? 'text-slate-400' : 'text-slate-500'
            }`
    }>
        { item.desc }
        </span>
                  )
}
</div>
              ))}
</div>
          )}
</div>

{/* Dynamic Resize Divider Drag-handle */ }
{
    showMacroPanel && (
        <div 
            className="w-[5px] h-full cursor-col-resize hover:bg-[#00b857] active:bg-[#00b857] bg-slate-800/60 hover:opacity-100 opacity-80 transition-all shrink-0 flex items-center justify-center"
    onMouseDown = { handleResizeMouseDown }
        />
        )
}

{/* Side Macro Commands & History panel */ }
{
    showMacroPanel && (
        <div 
            style={ { width: sidebarWidth } }
    className = "border-l border-slate-800/80 bg-[#00121a] flex flex-col h-full shrink-0"
        >
        {/* Tab Selector Headers */ }
        < div className = "flex border-b border-slate-800/80" >
            <button
                type="button"
    onClick = {() => {
        setSidebarTab('macros');
    }
}
className = {`flex-1 py-2 text-[9px] font-extrabold uppercase tracking-wider text-center cursor-pointer border-none bg-transparent transition-all ${sidebarTab === 'macros'
    ? 'text-[#00b857] border-b-2 border-[#00b857] bg-[#001721]'
    : 'text-slate-500 hover:text-slate-350'
    }`}
              >
    Macros
    </button>
    < button
type = "button"
onClick = {() => {
    setSidebarTab('history');
}}
className = {`flex-1 py-2 text-[9px] font-extrabold uppercase tracking-wider text-center cursor-pointer border-none bg-transparent transition-all ${sidebarTab === 'history'
    ? 'text-[#00b857] border-b-2 border-[#00b857] bg-[#001721]'
    : 'text-slate-500 hover:text-slate-350'
    }`}
              >
    History
    </button>
{
    activeTab && activeTab.connectionStatus === 'connected' && !activeTab.isLocal && (
        <button
                  type="button"
    onClick = {() => {
        setSidebarTab('tunnels');
    }
}
className = {`flex-1 py-2 text-[9px] font-extrabold uppercase tracking-wider text-center cursor-pointer border-none bg-transparent transition-all ${sidebarTab === 'tunnels'
    ? 'text-[#00b857] border-b-2 border-[#00b857] bg-[#001721]'
    : 'text-slate-500 hover:text-slate-350'
    }`}
                >
    Tunnels
    </button>
              )}
</div>

{/* Panel Content */ }
{
    sidebarTab === 'macros' ? (
        /* Run macros list view */
        <div className= "flex-1 flex flex-col min-h-0 bg-[#00121a]" >
        <div className="px-3.5 py-2.5 border-b border-slate-800/80 text-[10px] font-extrabold uppercase text-slate-400 tracking-wider flex items-center justify-between" >
            <span>Quick Macros </span>
                < button
    onClick = {() => useFileSystemStore.getState().addSshMacroEditorTab('', 'New Macro')
}
className = "p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
title = "Create new macro in Code Editor Tab"
    >
    <Plus size={ 12 } />
        </button>
        </div>

        < div className = "flex-1 overflow-y-auto p-2 space-y-3.5 scrollbar-thin" >
        {
            Array.from(new Set(macros.map((m) => m.category || 'Custom'))).map((cat) => {
                const list = macros.filter((m) => m.category === cat);
                if (list.length === 0) return null;
                return (
                    <div key= { cat } className = "space-y-1.5" >
                        <span className="text-[8.5px] font-extrabold text-slate-500 uppercase tracking-widest pl-1" > { cat } </span>
                            < div className = "flex flex-col gap-1" >
                            {
                                list.map((m, idx) => (
                                    <button
                              key= { idx }
                              onClick = {() => setConfirmCommand(m.command)}
                onContextMenu = {(e) => {
                    e.preventDefault();
                    setMacroContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        macro: m
                    });
                }
            }
                              className = "w-full text-left px-2 py-1.5 bg-[#001e2b] hover:bg-[#00b857]/10 border border-slate-800 hover:border-[#00b857]/30 rounded-lg text-slate-350 hover:text-[#00b857] transition-all font-semibold text-[9.5px] truncate cursor-pointer flex items-center gap-1 group relative"
                              title = {`Click to run, right-click to edit/delete: ${m.command}`}
            >
            <Play size={ 7 } className = "text-slate-600 group-hover:text-[#00b857]" />
                <span className="truncate flex-1" > { m.label } </span>
                    </button>
                          ))}
</div>
    </div>
                    );
                  })}
</div>
    </div>
            ) : sidebarTab === 'history' ? (
    /* History view */
    <div className= "flex-1 flex flex-col min-h-0 bg-[#00121a]" >
    <div className="px-3.5 py-2.5 border-b border-slate-800/80 text-[10px] font-extrabold uppercase text-slate-400 tracking-wider flex items-center justify-between" >
        <span>Command History </span>
            < button
onClick = {() => {
    setCommandHistory([]);
    localStorage.removeItem('filepilot_ssh_history');
}}
className = "p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-red-400 border-none bg-transparent cursor-pointer"
title = "Clear history"
    >
    <Trash2 size={ 11 } />
        </button>
        </div>

        < div className = "flex-1 overflow-y-auto p-2 space-y-2.5 scrollbar-thin" >
            {/* Pinned Commands Section */ }
{
    pinnedCommands.length > 0 && (
        <div className="space-y-1" >
            <span className="text-[8px] font-extrabold text-amber-500 uppercase tracking-widest pl-1 flex items-center gap-1" >
                <Pin size={ 8 } /> Pinned Commands
                    </span>
                    < div className = "flex flex-col gap-1" >
                    {
                        pinnedCommands.map((cmd, idx) => (
                            <div key= {`pinned-${idx}`} className = "w-full bg-[#001e2b]/60 border border-amber-900/35 hover:border-[#00b857]/30 rounded-lg text-slate-350 hover:text-[#00b857] transition-all font-mono text-[9px] truncate flex items-center justify-between group pl-2.5 pr-1.5 py-1" >
                                <button
                              onClick={ () => setConfirmCommand(cmd) }
    className = "flex items-center gap-1.5 min-w-0 flex-1 truncate text-left border-none bg-transparent cursor-pointer text-slate-300 hover:text-[#00b857]"
    title = {`Click to execute: ${cmd}`
}
                            >
    <Play size={ 7 } className = "text-amber-500 group-hover:text-[#00b857]" />
        <span className="truncate" > { cmd } </span>
            </button>
            < button
onClick = {() => togglePinCommand(cmd)}
className = "p-0.5 rounded hover:bg-slate-800 text-amber-500 hover:text-amber-400 border-none bg-transparent cursor-pointer shrink-0 ml-1 opacity-80 group-hover:opacity-100 transition-opacity"
title = "Unpin Command"
    >
    <PinOff size={ 10 } />
        </button>
        </div>
                        ))}
</div>
    </div>
                  )}

{/* Recent Commands Section */ }
<div className="space-y-1" >
    <span className="text-[8px] font-extrabold text-slate-500 uppercase tracking-widest pl-1" >
        Recent Commands
            </span>
{
    commandHistory.length === 0 ? (
        <div className= "text-center py-8 text-[9.5px] text-slate-550 italic" > No typed history yet </div>
                    ) : (
        <div className= "flex flex-col gap-1" >
        {
            commandHistory.map((item, idx) => {
                const isPinned = pinnedCommands.includes(item.command);
                return (
                    <div
                              key= { idx }
                className = "w-full bg-[#001e2b]/50 hover:bg-[#00b857]/10 border border-slate-800/50 hover:border-[#00b857]/30 rounded-lg text-slate-350 hover:text-[#00b857] transition-all font-mono text-[9px] truncate flex items-center justify-between group pl-2.5 pr-1.5 py-1"
                    >
                    <button
                                onClick={ () => setConfirmCommand(item.command) }
                className = "flex items-center gap-1.5 min-w-0 flex-1 truncate text-left border-none bg-transparent cursor-pointer text-slate-350 hover:text-[#00b857]"
                title = {`Click to execute: ${item.command}`
            }
                              >
                <Play size={ 7} className = "text-slate-600 group-hover:text-[#00b857]" />
                <span className="truncate" > { item.command } </span>
                </button>
            < div className = "flex items-center gap-1 shrink-0 ml-1" >
            <span className="text-[7.5px] text-slate-550 font-sans group-hover:text-slate-400 pl-1 shrink-0" >
            { new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }
            </span>
            < button
                                  onClick = {() => togglePinCommand(item.command)}
    className = {`p-0.5 rounded hover:bg-slate-800 border-none bg-transparent cursor-pointer shrink-0 transition-opacity ${isPinned ? 'text-amber-500 opacity-100' : 'text-slate-650 hover:text-amber-500 opacity-0 group-hover:opacity-100'
        }`
}
title = { isPinned? 'Unpin Command': 'Pin Command' }
    >
    { isPinned?<PinOff size = { 10 } /> : <Pin size={ 10 } />}
</button>
    </div>
    </div>
                          );
                        })}
</div>
                    )}
</div>
    </div>
    </div>
            ) : (
    /* Tunnels view */
    <div className= "flex-1 flex flex-col min-h-0 bg-[#00121a]" >
    <div className="px-3.5 py-2.5 border-b border-slate-800/80 text-[10px] font-extrabold uppercase text-slate-400 tracking-wider flex items-center justify-between" >
        <span>SSH Port Forwarding </span>
            < button
onClick = {() => {
    setTunnelError(null);
    setShowAddTunnelForm(prev => !prev);
}}
className = {`p-1 rounded hover:bg-slate-800 border-none bg-transparent cursor-pointer flex items-center justify-center transition-all ${showAddTunnelForm ? 'text-[#00b857]' : 'text-slate-500 hover:text-white'
    }`}
title = { showAddTunnelForm? "Close configuration form": "Add new SSH tunnel" }
    >
    <Plus size={ 12 } />
        </button>
        </div>

        < div className = "flex-1 overflow-y-auto p-3 space-y-3.5 scrollbar-thin" >

            {/* Active Tunnels List */ }
            < div className = "space-y-2" >
                <span className="text-[8.5px] font-extrabold text-slate-500 uppercase tracking-widest pl-1 block text-left" >
                    Active Tunnels({ activeTunnels.length })
                        </span>
{
    activeTunnels.length === 0 ? (
        <div className= "text-center py-10 text-[9.5px] text-slate-500 italic border border-dashed border-slate-800/40 rounded-xl bg-[#00141e]/15" >
        No active tunnels configured
            </div>
                    ) : (
        <div className= "space-y-2" >
        {
            activeTunnels.map((tunnel) => (
                <div
                            key= { tunnel.id }
                            className = "bg-[#001721] border border-slate-800/90 hover:border-slate-700 rounded-xl p-3 text-left space-y-2 shadow-sm transition-all"
                >
                <div className="flex items-center justify-between" >
            <div className="flex items-center gap-1.5" >
            <span className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded font-mono uppercase tracking-wider ${tunnel.tunnel_type === 'dynamic'
                ? 'bg-purple-500/10 text-purple-400 border border-purple-500/25'
                : 'bg-emerald-500/10 text-[#00b857] border border-emerald-500/25'
                }`} >
        { tunnel.tunnel_type === 'dynamic' ? 'socks5' : 'local' }
        </span>
        < span className = "font-mono text-[10px] font-bold text-slate-200" >
                                  : { tunnel.local_port }
    </span>
        </div>
        < button
    onClick = {() => handleStopTunnel(tunnel.id)
}
className = "p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-red-400 transition-colors border-none bg-transparent cursor-pointer flex items-center justify-center"
title = "Stop port forwarding tunnel"
    >
    <Trash2 size={ 11 } />
        </button>
        </div>

{
    tunnel.tunnel_type === 'local' && (
        <div className="text-[9px] font-mono text-slate-450 break-all pl-0.5" >
            target: { tunnel.remote_host }: { tunnel.remote_port }
    </div>
                            )
}

<div className="flex justify-between items-center text-[8.5px] font-mono text-slate-500 border-t border-slate-800/50 pt-2" >
    <span>Connections: { tunnel.active_connections } </span>
        <span>
                                ↑ { formatBytes(tunnel.bytes_sent) }  ↓ { formatBytes(tunnel.bytes_received) }
</span>
    </div>
    </div>
                        ))}
</div>
                    )}
</div>
    </div>
    </div>
            )}
</div>
        )}
</div>
      )}

{/* Searchable Command History Palette Overlay */ }
{
    showHistoryPalette && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-start justify-center pt-[15vh] p-4 select-none animate-fade-in text-left" >
            <div className="bg-[#001721] border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[380px] animate-scale-in" >
                {/* Search Input Box */ }
                < div className = "relative border-b border-slate-800 shrink-0" >
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" >
                        <Search size={ 15 } />
                            </span>
                            < input
    type = "text"
    autoFocus
    value = { historySearchQuery }
    onChange = {(e) => {
        setHistorySearchQuery(e.target.value);
        setPaletteSelectedIndex(0);
    }
}
onKeyDown = { handlePaletteKeyDown }
placeholder = "Search command history..."
className = "w-full pl-11 pr-4 py-3.5 bg-transparent border-none text-white placeholder-slate-500 font-sans text-xs focus:outline-none focus:ring-0"
    />
    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[9px] text-slate-500 font-mono bg-[#00121a] border border-slate-800 px-1.5 py-0.5 rounded" >
        ESC to close
            </span>
            </div>

{/* List area */ }
<div className="flex-1 overflow-y-auto p-1.5 scrollbar-thin" >
    {
        getFilteredHistory().length === 0 ? (
            <div className= "py-8 text-center text-slate-500 text-[10px] leading-normal font-sans" >
            No matching execution history records found
            </ div >
              ) : (
    <div className= "flex flex-col gap-0.5" >
    {
        getFilteredHistory().map((item, idx) => {
            const isSelected = idx === paletteSelectedIndex;
            return (
                <button
                        key= { idx }
            onClick = {() => {
                runMacro(item.command);
                setShowHistoryPalette(false);
            }
        }
                        onMouseEnter = {() => setPaletteSelectedIndex(idx)}
className = {`w-full text-left px-3 py-2 rounded-lg font-mono text-[10px] transition-colors border-none cursor-pointer flex items-center justify-between gap-3 ${isSelected
    ? 'bg-[#00b857] text-white shadow-sm'
    : 'bg-transparent text-slate-350 hover:bg-[#001e2b]/50 hover:text-white'
    }`}
                      >
    <span className="truncate flex-1 break-all whitespace-pre-wrap" > { item.command } </span>
        < span className = {`text-[8px] font-sans shrink-0 uppercase tracking-wider ${isSelected ? 'text-white/80' : 'text-slate-500'
            }`}>
                { new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }
                </span>
                </button>
                    );
                  })}
</div>
              )}
</div>

{/* Status Footer */ }
<div className="px-4 py-2 border-t border-slate-800 bg-[#00121a] text-slate-500 text-[8.5px] font-sans flex items-center justify-between shrink-0" >
    <div className="flex items-center gap-1.5" >
        <span>↑↓ to navigate </span>
            <span>•</span>
                < span > Enter to execute </span>
                    </div>
                    < span > { getFilteredHistory().length } item(s) </span>
                        </div>
                        </div>
                        </div>
      )}

{/* Dangerous Paste Warning Safety Shield Modal */ }
{
    pasteModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in select-none" >
            <div className="relative w-full max-w-2xl bg-[#001721] border border-slate-850 rounded-2xl shadow-2xl flex flex-col max-h-[500px] overflow-hidden text-left" >
                {/* Header */ }
                < div className = "flex items-center gap-2.5 px-5 py-4 border-b border-slate-800 bg-[#00121a] text-slate-100" >
                    <ShieldAlert className="text-amber-500 shrink-0" size = { 18} />
                        <div className="flex-1 min-w-0" >
                            <span className="font-extrabold text-xs tracking-wider uppercase block text-white" > Paste Safety Shield </span>
                                < span className = "text-[10px] text-slate-400" > Review, prune, or edit text before executing </span>
                                    </div>
                                    < button
    onClick = {() => setPasteModalData(null)
}
className = "p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white border-none bg-transparent cursor-pointer"
    >
    <X size={ 14 } />
        </button>
        </div>

{/* Warning Message */ }
<div className="px-5 py-3.5 bg-amber-500/10 border-b border-amber-500/20 text-amber-300 text-[10px] leading-relaxed flex items-start gap-2.5" >
    <AlertTriangle className="shrink-0 mt-0.5 text-amber-500" size = { 14} />
        <div>
        <strong>Warning: </strong> The text you are pasting contains multiple lines or dangerous command patterns (e.g. <code>rm -rf</code >, <code>sudo </code>, redirection). If executed, multi - line blocks will run immediately.Please inspect the code block below.
              </div>
            </div>

{/* Editable Text Area */ }
<div className="flex-1 p-4 bg-[#050b14] overflow-hidden flex" >
    <textarea
                value={ pasteModalData.text }
onChange = {(e) => setPasteModalData({ ...pasteModalData, text: e.target.value })}
className = "w-full h-full bg-[#050b14] text-[#00b857] border border-slate-800 focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/30 rounded-xl p-3 font-mono text-[11px] leading-relaxed resize-none focus:outline-none"
style = {{ minHeight: '180px' }}
              />
    </div>

{/* Actions */ }
<div className="px-5 py-4 border-t border-slate-800 bg-[#00121a] flex items-center justify-end gap-3 shrink-0" >
    <button
                onClick={ () => setPasteModalData(null) }
className = "px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-350 hover:text-white transition-all font-bold text-[10px] uppercase border-none cursor-pointer"
    >
    Cancel Paste
        </button>
        < button
onClick = {() => {
    executePaste(pasteModalData.paneId, pasteModalData.text);
    setPasteModalData(null);
}}
className = "px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 hover:text-slate-900 transition-all font-bold text-[10px] uppercase border-none cursor-pointer flex items-center gap-1.5 shadow-md shadow-amber-500/10"
    >
    <Play size={ 10 } />
        < span > Prune & Execute </span>
        </button>
        </div>
        </div>
        </div>
      )}

{/* Custom Context Menu for Terminal Tabs */}
{
    tabContextMenu && (
        <div 
          className="fixed z-50 bg-[#001721] border border-slate-800 rounded-md shadow-[0_4px_25px_rgba(0,0,0,0.5)] py-1 w-36 font-sans select-none text-[9.5px]"
          style={{ top: tabContextMenu.y, left: tabContextMenu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setEditingTabId(tabContextMenu.tab.id);
              setEditTabValue(tabContextMenu.tab.name);
              setTabContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#00b857]/15 hover:text-[#00b857] text-slate-200 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5 font-semibold"
          >
            <Edit2 size={10} /> Rename Tab
          </button>
          <button
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleDuplicateTab(tabContextMenu.tab);
              setTabContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#00b857]/15 hover:text-[#00b857] text-slate-200 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5 font-semibold"
          >
            <Copy size={10} /> Duplicate Tab
          </button>
          <div className="border-t border-slate-800/80 my-1" />
          <button
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleCloseTab(tabContextMenu.tab.id);
              setTabContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-red-950/30 hover:text-red-400 text-slate-400 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5 font-semibold"
          >
            <X size={10} /> Close Tab
          </button>
        </div>
    )
}

{/* Custom Context Menu for Sidebar Macros */ }
{
    macroContextMenu && (
        <div 
          className="fixed z-50 bg-[#001721] border border-slate-800 rounded-md shadow-[0_4px_25px_rgba(0,0,0,0.5)] py-1 w-32 font-sans select-none text-[9.5px]"
    style = {{ top: macroContextMenu.y, left: macroContextMenu.x }
}
onClick = {(e) => e.stopPropagation()}
        >
    <button
            onClick={
    () => {
        setConfirmCommand(macroContextMenu.macro.command);
        setMacroContextMenu(null);
    }
}
className = "w-full text-left px-3 py-1.5 hover:bg-[#00b857]/15 hover:text-[#00b857] text-slate-200 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5"
    >
    <Play size={ 10 } /> Run Macro
        </button>
        < button
onClick = {() => {
    useFileSystemStore.getState().addSshMacroEditorTab(macroContextMenu.macro.id || '', macroContextMenu.macro.label);
    setMacroContextMenu(null);
}}
className = "w-full text-left px-3 py-1.5 hover:bg-[#00b857]/15 hover:text-[#00b857] text-slate-200 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5"
    >
    <FileCode size={ 10 } /> Edit Macro
        </button>
        < button
onClick = {() => {
    handleDuplicateMacro(macroContextMenu.macro);
    setMacroContextMenu(null);
}}
className = "w-full text-left px-3 py-1.5 hover:bg-[#00b857]/15 hover:text-[#00b857] text-slate-200 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5"
    >
    <Plus size={ 10 } /> Duplicate
        </button>
        < div className = "border-t border-slate-800/80 my-1" />
            <button
            onClick={
    () => {
        handleDeleteMacroById(macroContextMenu.macro.id);
        setMacroContextMenu(null);
    }
}
className = "w-full text-left px-3 py-1.5 hover:bg-red-950/30 hover:text-red-400 text-slate-400 border-none bg-transparent cursor-pointer transition-all flex items-center gap-1.5"
    >
    <Trash2 size={ 10 } /> Delete
        </button>
        </div>
      )}

{/* Interactive Command Execution Confirmation Dialog */ }
{
    confirmCommand && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 select-none" >
            <div className={
        `bg-[#001721] border border-slate-800 rounded-lg w-full p-4 shadow-2xl animate-scale-in transition-all ${getPlaceholders(confirmCommand).length > 0 ? 'max-w-md' : 'max-w-sm'
            }`
    }>
        <h4 className="text-[11px] font-black uppercase tracking-wider text-white mb-2 flex items-center gap-1.5" >
            <Sliders size={ 13 } className = "text-[#00b857]" /> Confirm Command Execution
                </h4>

    {/* Dangerous warning alert */ }
    {
        /(rm\s|rmdir\s|delete\s|remove\s|truncate\s|drop\s|wipe\s|dd\s|mkfs)/i.test(getInterpolatedCommand(confirmCommand)) && (
            <div className="mb-3 p-2 bg-red-950/40 border border-red-900/60 rounded text-[9.5px] text-red-300 flex items-start gap-1.5 leading-normal" >
                <span className="font-bold shrink-0 text-red-400 flex items-center gap-1">
                    <AlertTriangle size={11} className="text-red-400 shrink-0" />
                    <span>WARNING:</span>
                </span>
                    < span > This command appears to contain destructive or file - removal statements.Execute with caution! </span>
                    </div>
        )}

    <p className="text-[10.5px] text-slate-450 mb-2 leading-relaxed" > Are you sure you want to run this command on the remote server ? </p>
            
            {/* Placeholder Inputs */ }
    {
        getPlaceholders(confirmCommand).length > 0 && (
            <div className="space-y-3.5 mb-4 max-h-48 overflow-y-auto pr-1 text-left" >
                <span className="text-[9px] font-extrabold uppercase text-[#00b857] tracking-wider block border-b border-slate-800 pb-1.5" > Macro Variables </span>
        {
            getPlaceholders(confirmCommand).map((p) => (
                <div key= { p } className = "flex flex-col gap-1 text-left mt-2" >
                <label className="text-[9px] font-bold text-slate-400 uppercase tracking-wider" > { p.replace(/_/g, ' ') } </label>
            < input
                      type = "text"
                      value = { macroVariables[p] || '' }
                      onChange = {(e) => handleVariableChange(p, e.target.value)}
        placeholder = {`Enter value for ${p}...`
    }
    className = "w-full px-2.5 py-1.5 bg-[#001017] border border-slate-800 hover:border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/30 font-sans text-xs transition-all shadow-inner-sm"
        />
        </div>
                ))
}
</div>
            )}

{/* Command box */ }
<div className="bg-[#001017] border border-slate-800/85 rounded p-2.5 mb-4 max-h-24 overflow-y-auto font-mono text-[9.5px] text-slate-200 whitespace-pre-wrap break-all border-l-2 border-l-[#00b857] scrollbar-thin" >
    { getInterpolatedCommand(confirmCommand) }
    </div>

    < div className = "flex gap-2 justify-end" >
        <button
                onClick={ () => setConfirmCommand(null) }
className = "px-3 py-1.5 bg-[#001017] hover:bg-slate-800 text-slate-400 hover:text-white text-[10px] font-bold rounded-lg cursor-pointer border border-slate-800/80 uppercase transition-all"
    >
    Cancel
    </button>
    < button
onClick = {() => {
    runMacro(getInterpolatedCommand(confirmCommand));
    setConfirmCommand(null);
}}
className = "px-3.5 py-1.5 bg-[#00b857] hover:bg-[#009b46] text-white text-[10px] font-bold rounded-lg cursor-pointer border-none uppercase shadow-sm transition-all"
    >
    Execute
    </button>
    </div>
    </div>
    </div>
      )}

{/* Create new tunnel modal popup */ }
{
    showAddTunnelForm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" >
            <div className="bg-[#001721] border border-slate-800 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col animate-scale-in text-left" >
                {/* Header */ }
                < div className = "px-5 py-4 border-b border-slate-800/80 bg-[#00121a] flex items-center justify-between" >
                    <h4 className="text-[11px] font-black uppercase tracking-wider text-white flex items-center gap-1.5" >
                        <Sliders size={ 13 } className = "text-[#00b857]" /> Configure SSH Tunnel
                            </h4>
                            < button
    type = "button"
    onClick = {() => {
        setShowAddTunnelForm(false);
        setTunnelError(null);
    }
}
className = "p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
    >
    <X size={ 14 } />
        </button>
        </div>

{/* Form */ }
<form onSubmit={ handleStartTunnel } className = "p-5 space-y-4 font-sans select-text" >
    <div className="space-y-1.5" >
        <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Tunnel Type </label>
            < select
value = { newTunnelType }
style = {{ userSelect: 'text', WebkitUserSelect: 'text' }}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => {
    setNewTunnelType(e.target.value as 'local' | 'dynamic');
    setTunnelError(null);
}}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] cursor-pointer"
    >
    <option value="local" > Local Port Forwarding(-L) </option>
        < option value = "dynamic" > Dynamic SOCKS5 Proxy(-D) </option>
            </select>
            </div>

            < div className = "grid grid-cols-2 gap-3" >
                <div className="space-y-1.5" >
                    <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Local Port </label>
                        < input
type = "text"
placeholder = "e.g. 8080"
value = { newLocalPort }
style = {{ userSelect: 'text', WebkitUserSelect: 'text' }}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => setNewLocalPort(e.target.value.replace(/\D/g, ''))}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono shadow-inner"
    />
    </div>
{
    newTunnelType === 'local' && (
        <div className="space-y-1.5" >
            <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Remote Port </label>
                < input
    type = "text"
    placeholder = "e.g. 80"
    value = { newRemotePort }
    style = {{ userSelect: 'text', WebkitUserSelect: 'text' }
}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => setNewRemotePort(e.target.value.replace(/\D/g, ''))}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono shadow-inner"
    />
    </div>
                )}
</div>

{
    newTunnelType === 'local' && (
        <div className="space-y-1.5" >
            <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider block" > Remote Host / Target </label>
                < input
    type = "text"
    placeholder = "e.g. 127.0.0.1"
    value = { newRemoteHost }
    style = {{ userSelect: 'text', WebkitUserSelect: 'text' }
}
onMouseDown = {(e) => e.stopPropagation()}
onClick = {(e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.focus();
    setTimeout(() => el.focus(), 10);
}}
onKeyDown = {(e) => e.stopPropagation()}
onChange = {(e) => setNewRemoteHost(e.target.value)}
className = "w-full bg-[#001017] border border-slate-800 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono shadow-inner"
    />
    </div>
              )}

{
    tunnelError && (
        <div className="text-[10px] font-semibold text-red-400 bg-red-950/20 border border-red-900/30 px-3 py-2 rounded-lg leading-normal" >
            { tunnelError }
            </div>
              )
}

<div className="flex gap-2 justify-end pt-2 border-t border-slate-800/80 mt-1" >
    <button
                  type="button"
onClick = {() => {
    setShowAddTunnelForm(false);
    setTunnelError(null);
}}
className = "px-4 py-2 rounded-lg bg-[#001017] hover:bg-slate-800 text-slate-400 hover:text-white transition-all font-bold text-[10px] uppercase border border-slate-800/80 cursor-pointer"
    >
    Cancel
    </button>
    < button
type = "submit"
className = "px-4 py-2 rounded-lg bg-[#00b857] hover:bg-emerald-600 text-slate-950 hover:text-slate-900 transition-all font-bold text-[10px] uppercase border-none cursor-pointer shadow-md shadow-emerald-500/10"
    >
    Start Tunnel
        </button>
        </div>
        </form>
        </div>
        </div>
      )}
{/* Collaboration / Multiplayer Modal Overlay */ }
{
    showCollabModal && activeTab && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 select-none" >
            <div className="bg-[#001721] border border-slate-800 rounded-2xl w-full max-w-sm p-5 shadow-2xl animate-scale-in text-left" >
                <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4" >
                    <h4 className="text-[11px] font-black uppercase tracking-wider text-white flex items-center gap-1.5 font-mono" >
                        <Users size={ 13 } className = "text-[#00b857]" /> Co - Terminal
                            </h4>
                            < button
    onClick = {() => {
        setShowCollabModal(false);
        setCollabError(null);
    }
}
className = "p-1 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white border-none bg-transparent cursor-pointer transition-colors"
    >
    <X size={ 14 } />
        </button>
        </div>

        < div className = "space-y-4" >
            {/* Username config */ }
            < div className = "flex flex-col gap-1" >
                <label className="text-[9px] font-extrabold text-slate-450 uppercase tracking-wider" > Your Teammate Name </label>
                    < input
type = "text"
placeholder = "e.g. Developer #4"
value = { collabUsername }
onChange = {(e) => setCollabUsername(e.target.value)}
className = "w-full bg-[#001017] border border-slate-800 hover:border-slate-750 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] shadow-inner font-sans"
    />
    </div>

{/* Status Section */ }
{
    activeTab.isCollabHost ? (
        <div className= "p-3 bg-[#00b857]/5 border border-[#00b857]/20 rounded-xl space-y-2" >
        <span className="text-[10px] font-bold text-white uppercase tracking-wider block" > Hosting Session </span>
            < div className = "text-[10px] text-slate-400 leading-relaxed font-sans" >
                Other developers on your network can join using:
    </div>
        < div className = "bg-[#001017] border border-slate-800 p-2 rounded text-center text-xs font-mono text-[#00b857] select-all" >
            { activeTab.collabAddress || 'Generating...' }
            </div>
            </div>
              ) : activeTab.isCollabGuest ? (
        <div className= "p-3 bg-indigo-500/5 border border-indigo-500/20 rounded-xl space-y-1" >
        <span className="text-[10px] font-bold text-white uppercase tracking-wider block" > Connected as Guest</ span >
            <div className="text-[10px] text-slate-400 font-sans" >
                You are collaborating on host address: <code className="text-indigo-400" > { activeTab.collabAddress } </code>
                    </div>
                    </div>
              ) : (
        <div className= "grid grid-cols-2 gap-3.5 pt-1" >
        {/* Host Session */ }
        < button
    onClick = { async() => {
        setCollabError(null);
        try {
            const sharingUrl = await invoke<string>('start_collab_host', {
                hostTabId: activeTabId,
            });
            const port = parseInt(sharingUrl.split(':')[1]) || 0;
            setTabs((prev) =>
                prev.map((t) =>
                    t.id === activeTabId
                        ? { ...t, isCollabHost: true, collabPort: port, collabAddress: sharingUrl }
                        : t
                )
            );
        } catch (err: any) {
            setCollabError(err.toString());
        }
    }
}
className = "flex flex-col items-center justify-center gap-2 p-4 rounded-xl border border-slate-800 bg-[#001017] hover:bg-[#00141e] hover:border-[#00b857]/45 transition-all text-center cursor-pointer group"
    >
    <Users size={ 16 } className = "text-[#00b857] group-hover:scale-110 transition-transform" />
        <span className="text-[10px] font-bold text-white" > Host Session </span>
            < span className = "text-[8px] text-slate-500 font-sans" > Allow others to join </span>
                </button>

{/* Join Session */ }
<button
                    onClick={
    () => {
        setCollabError(null);
        const addr = prompt('Enter Host IP and Port (e.g. 192.168.1.15:52341):');
        if (addr && addr.trim()) {
            handleJoinCollab(addr.trim());
        }
    }
}
className = "flex flex-col items-center justify-center gap-2 p-4 rounded-xl border border-slate-800 bg-[#001017] hover:bg-[#00141e] hover:border-indigo-500/45 transition-all text-center cursor-pointer group"
    >
    <Plus size={ 16 } className = "text-indigo-400 group-hover:scale-110 transition-transform" />
        <span className="text-[10px] font-bold text-white" > Join Session </span>
            < span className = "text-[8px] text-slate-500 font-sans" > Connect to host address </span>
                </button>
                </div>
              )}

{
    collabError && (
        <div className="text-[9.5px] text-red-400 bg-red-950/20 border border-red-900/30 px-3 py-2 rounded-lg leading-relaxed" >
            { collabError }
            </div>
              )
}
</div>

    < div className = "flex justify-end pt-4 border-t border-slate-800/80 mt-4" >
        <button
                onClick={ () => setShowCollabModal(false) }
className = "px-4 py-1.5 bg-[#001017] hover:bg-slate-800 text-slate-400 hover:text-white text-[10px] font-bold rounded-lg cursor-pointer border border-slate-800/80 uppercase transition-all"
    >
    Close
    </button>
    </div>
    </div>
    </div>
      )}

{/* Real-time Collaboration Chatroom Sidebar */ }
{
    showChat && activeTab && (activeTab.isCollabHost || activeTab.isCollabGuest) && (
        <div className="absolute right-0 top-0 bottom-0 w-72 bg-[#001721] border-l border-slate-800 z-50 flex flex-col shadow-2xl animate-in slide-in-from-right duration-200" >
            <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-[#001e2b]" >
                <div className="flex items-center gap-2" >
                    <MessageSquare size={ 14 } className = "text-sky-400" />
                        <span className="font-bold text-slate-200 font-mono tracking-wide" > Co - Terminal Chat </span>
                            </div>
                            < button
    onClick = {() => setShowChat(false)
}
className = "p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800/50 border-none bg-transparent cursor-pointer"
    >
    <X size={ 14 } />
        </button>
        </div>

{/* Chat Messages */ }
<div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2 scrollbar-thin" >
    {(chatMessages[activeTab.id] || []).length === 0 ? (
        <div className= "text-center text-slate-500 font-mono text-[9px] my-auto" >
No messages yet.< br /> Type below to chat with peers!
</div>
) : (
    (chatMessages[activeTab.id] || []).map((msg, idx) => {
        const colors = ['text-rose-400', 'text-pink-400', 'text-fuchsia-400', 'text-purple-400', 'text-violet-400', 'text-indigo-400', 'text-blue-400', 'text-sky-400', 'text-cyan-400', 'text-teal-400', 'text-emerald-400', 'text-green-400'];
        const hash = msg.sender.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
        const nameColor = colors[hash % colors.length];
        const isSelf = msg.sender === collabUsername;

        return (
            <div key= { idx } className = {`flex flex-col gap-0.5 max-w-[90%] ${isSelf ? 'self-end items-end' : 'self-start items-start'}`
    }>
    <span className={`text-[8px] font-black uppercase ${nameColor}`}>
    { msg.sender }
    </span>
    < div className = {`px-2.5 py-1.5 rounded-lg text-slate-200 font-mono text-[10px] break-words ${isSelf ? 'bg-sky-600/20 border border-sky-500/30' : 'bg-slate-800/40 border border-slate-700/30'
        }`}>
        { msg.text }
        </div>
    </div>
    );
              })
            )}
</div>

{/* Input Panel */ }
<form
            onSubmit={
    (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const input = form.elements.namedItem('chatInput') as HTMLInputElement;
        const val = input.value.trim();
        if (!val) return;

        // Send over collab
        invoke('send_collab_msg', {
            tabId: activeTab.id,
            msg: {
                type: 'chat_msg',
                sender: collabUsername,
                text: val,
            },
        }).catch(() => { });

              // Append locally
              setChatMessages((prev) => ({ 
                ...prev,
                [activeTab.id]: [...(prev[activeTab.id] || []), { sender: collabUsername, text: val, timestamp: Date.now() }],
              }));

    input.value = '';
}}
className = "p-2 bg-[#00121a] border-t border-slate-800 flex gap-1.5"
    >
    <input
              name="chatInput"
type = "text"
placeholder = "Type message..."
autoComplete = "off"
className = "flex-1 px-2.5 py-1 bg-[#050b14] border border-slate-800 rounded text-slate-200 outline-none focus:border-sky-500 text-[10px]"
    />
    <button
              type="submit"
className = "px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded text-[10px] font-bold border-none cursor-pointer"
    >
    Send
    </button>
    </form>
    </div>
      )}


{/* Host Key Verification Modal */}
{
    tofuHostKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" >
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick = {() => setTofuHostKey(null)} />
            <div className = "relative w-full max-w-md bg-[#000e15] border border-amber-500/30 text-slate-100 rounded-xl shadow-2xl p-5 select-text font-sans" >
                <div className="flex items-center gap-2 text-amber-400 mb-3" >
                    <AlertTriangle size={ 18 } />
                    <h3 className = "text-xs font-black uppercase tracking-wider" > Host Key Verification Required </h3>
                </div>
                <p className = "text-[10px] text-slate-355 leading-relaxed mb-4" >
                    The authenticity of host <span className = "font-mono text-white font-bold bg-[#001721] px-1 py-0.5 rounded" > { tofuHostKey.host } </span> cannot be established. Please verify the host key fingerprint before connecting.
                </p>
                <div className = "bg-[#001721] border border-slate-800 rounded-lg p-3 space-y-2 mb-4 font-mono text-[9.5px]" >
                    <div>
                        <span className="text-slate-500 font-bold block" > HOST: </span>
                        <span className = "text-slate-200" > { tofuHostKey.host } </span>
                    </div>
                    <div>
                        <span className="text-slate-500 font-bold block" > SHA256 FINGERPRINT: </span>
                        <span className = "text-amber-300 font-bold select-all break-all" > { tofuHostKey.fingerprint } </span>
                    </div>
                </div>
                <div className = "flex items-center justify-between bg-amber-955/20 border border-amber-500/10 rounded-lg p-2.5 mb-4 text-[9.5px] leading-normal text-amber-200/80" >
                    <span>Are you sure you want to continue connecting and trust this key ? </span>
                </div>
                <div className = "flex justify-end gap-2.5" >
                    <button type="button" onClick = {() => setTofuHostKey(null)} className = "px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded text-[10px] font-bold cursor-pointer transition-colors" >
                        Cancel Connection
                    </button>
                    <button type = "button" onClick = {() => {
                        invoke('save_host_key', { host: tofuHostKey.host, fingerprint: tofuHostKey.fingerprint })
                            .then(() => {
                                const { paneId, tab } = tofuHostKey;
                                setTofuHostKey(null);
                                ensureTerminalConnected(paneId, tab);
                            })
                            .catch((err) => {
                                alert('Failed to save host key: ' + err);
                            });
                    }} className = "px-3.5 py-1.5 bg-amber-655 hover:bg-amber-555 text-white rounded text-[10px] font-bold cursor-pointer border-none shadow-md shadow-amber-500/10 transition-colors" >
                        Accept and Save
                    </button>
                </div>
            </div>
        </div>
    )
}

{/* Multi-Factor Authentication Modal */}
{
    mfaPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" >
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick = {() => setMfaPrompt(null)} />
            <form onSubmit = {(e) => {
                e.preventDefault();
                const { paneId, tab } = mfaPrompt;
                const code = mfaCode;
                setMfaPrompt(null);
                setMfaCode('');
                ensureTerminalConnected(paneId, tab, code);
            }} className = "relative w-full max-w-sm bg-[#000e15] border border-sky-500/30 text-slate-100 rounded-xl shadow-2xl p-5 select-text font-sans space-y-4" >
                <div className="flex items-center gap-2 text-sky-400" >
                    <ShieldAlert size={ 18 } />
                    <h3 className = "text-xs font-black uppercase tracking-wider" > Multi-Factor Authentication </h3>
                </div>
                <div className = "space-y-1" >
                    <span className="text-[10px] text-slate-355 block" >
                        MFA challenge requested by <span className = "font-mono text-white font-bold" > { mfaPrompt.host } </span>:
                    </span>
                    {
                        mfaPrompt.prompts.map((p, idx) => (
                            <div key= { idx } className = "text-xs font-bold text-slate-100 mt-1" >
                                { p }
                            </div>
                        ))
                    }
                </div>
                <input type = "text" autoFocus value = { mfaCode } onChange = {(e) => setMfaCode(e.target.value)} placeholder = "Enter verification code" className = "w-full px-3 py-2 bg-[#001721] border border-slate-800 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-sky-500 font-mono text-center tracking-widest font-bold shadow-inner" />
                <div className="flex justify-end gap-2.5 pt-1" >
                    <button type="button" onClick = {() => { setMfaPrompt(null); setMfaCode(''); }} className = "px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded text-[10px] font-bold cursor-pointer transition-colors" >
                        Cancel
                    </button>
                    <button type = "submit" className = "px-4 py-1.5 bg-sky-655 hover:bg-sky-555 text-white rounded text-[10px] font-bold cursor-pointer border-none shadow-md shadow-sky-500/10 transition-colors" >
                        Submit Response
                    </button>
                </div>
            </form>
        </div>
    )
}

{/* Replay Player Modal */}
{
    showReplayPaneId && (
        <ReplayPlayerComponent
          logs={ recordingLogs[showReplayPaneId] || [] }
          onClose = {() => setShowReplayPaneId(null)}
        />
    )
}

{/* Unified Layout Presets Modal Popup with Live CSS previews */}
{
    showLayoutPresets && activeTab && ( 
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in" >
            <div className="absolute inset-0" onClick={() => setShowLayoutPresets(false)} />
            <div className="relative w-full max-w-sm bg-[#001721] border border-slate-800 rounded-xl shadow-2xl p-5 z-50 animate-scale-in text-left select-none" >
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3" >
                    <span className="font-bold text-white uppercase tracking-wider text-[9px] flex items-center gap-1.5" >
                        <LayoutGrid size={12} className="text-[#00b857]" /> Split Layout & Snap Options
                    </span>
                    <button
                        type="button"
                        onClick={() => setShowLayoutPresets(false)}
                        className="p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
                    >
                        <X size={12} />
                    </button>
                </div>
                <div className="text-[10px] text-slate-404 font-sans mb-3.5 leading-normal">
                    Select a layout configuration below. Options are filtered to match the {activeTab.panes?.length || 0} open terminal{(activeTab.panes?.length || 0) > 1 ? 's' : ''}.
                </div>
                <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                    {activeTab.panes?.length === 1 && (
                        <>
                            <button
                                onClick={() => { handleApplyLayoutPreset('single'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'single' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('single')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Single Pane (1x1)</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Show a single terminal session full-width</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleApplyLayoutPreset('split-h'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'split-h' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('split-h')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Vertical Columns (2x1)</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Split screen vertically to open 2 terminals side-by-side</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleApplyLayoutPreset('split-v'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'split-v' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('split-v')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Horizontal Rows (1x2)</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Split screen horizontally to stack 2 terminals</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleApplyLayoutPreset('three-col'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'split-h' && (activeTab.panes?.length as any) === 3 ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('three-col')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Three Columns (3x1)</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Split screen to render 3 terminals side-by-side</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleApplyLayoutPreset('grid'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'grid-v' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('grid-v')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Grid Layout (2x2)</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Arrange 4 terminal sessions in a quad grid</div>
                                </div>
                            </button>
                        </>
                    )}
                    {activeTab.panes?.length === 2 && (
                        <>
                            <button
                                onClick={() => { handleSetLayout('split-h'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'split-h' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('split-h')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Side-by-side Columns</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Snap the 2 open terminals vertically</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleSetLayout('split-v'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'split-v' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('split-v')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Stacked Rows</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Snap the 2 open terminals horizontally</div>
                                </div>
                            </button>
                        </>
                    )}
                    {activeTab.panes?.length === 3 && (
                        <>
                            <button
                                onClick={() => { handleSetLayout('split-h'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'split-h' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('three-col')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Triple Columns</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Snap the 3 open terminals side-by-side</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleSetLayout('grid-h'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'grid-h' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('grid-h')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Grid Mixed Columns</div>
                                    <div className="text-[8px] text-slate-500 font-sans">1 main column on left, 2 rows on right</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleSetLayout('grid-v'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'grid-v' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('grid-v')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Grid Mixed Rows</div>
                                    <div className="text-[8px] text-slate-500 font-sans">1 main row on top, 2 columns on bottom</div>
                                </div>
                            </button>
                        </>
                    )}
                    {activeTab.panes?.length === 4 && (
                        <>
                            <button
                                onClick={() => { handleSetLayout('grid-v'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'grid-v' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('grid-v')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">Grid Quad Layout</div>
                                    <div className="text-[8px] text-slate-500 font-sans">Four terminal panels arranged 2x2</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleSetLayout('rows-3-1'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'rows-3-1' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('rows-3-1')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">3+1 Row Split</div>
                                    <div className="text-[8px] text-slate-500 font-sans">3 columns on top, 1 full-width row on bottom</div>
                                </div>
                            </button>
                            <button
                                onClick={() => { handleSetLayout('rows-1-3'); setShowLayoutPresets(false); }}
                                className={"w-full text-left px-3 py-2 text-slate-300 hover:text-white hover:bg-[#00b857]/10 transition-colors border " + (activeTab.layout === 'rows-1-3' ? 'border-[#00b857] bg-[#00b857]/5' : 'border-slate-800/80') + " rounded bg-transparent cursor-pointer font-semibold flex items-center gap-3 group"}
                            >
                                {renderLayoutPreview('rows-1-3')}
                                <div className="flex-1">
                                    <div className="font-bold text-[10px]">1+3 Row Split</div>
                                    <div className="text-[8px] text-slate-500 font-sans">1 full-width row on top, 3 columns on bottom</div>
                                </div>
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    )
}

{/* Premium Multiplayer Collaboration Settings Modal Popup Dashboard */}
{
    showCollabModal && activeTab && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in" >
            <div className="absolute inset-0" onClick={() => { setShowCollabModal(false); setIsJoiningMode(false); setCollabError(null); }} />
            <div className="relative w-full max-w-sm bg-[#001721] border border-slate-800 rounded-xl shadow-2xl p-5 z-50 animate-scale-in text-left select-none font-sans" >
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-4" >
                    <span className="font-bold text-white uppercase tracking-wider text-[9px] flex items-center gap-1.5">
                        <Users size={12} className="text-[#00b857]" /> Multiplayer Collaboration Co-Terminal
                    </span>
                    <button
                        type="button"
                        onClick={() => { setShowCollabModal(false); setIsJoiningMode(false); setCollabError(null); }}
                        className="p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-white border-none bg-transparent cursor-pointer flex items-center justify-center transition-all"
                    >
                        <X size={12} />
                    </button>
                </div>
                <div className="space-y-4">
                    <div className="flex flex-col gap-1.5">
                        <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider">Your Teammate Handle</label>
                        <input
                            type="text"
                            placeholder="e.g. Alice"
                            value={collabUsername}
                            onChange={(e) => setCollabUsername(e.target.value)}
                            className="w-full bg-[#001017] border border-slate-800 hover:border-slate-750 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-[#00b857] shadow-inner font-mono"
                        />
                    </div>
                    {activeTab.isCollabHost ? (
                        <div className="bg-emerald-950/15 border border-emerald-900/40 rounded-xl p-3.5 space-y-3 shadow-inner relative overflow-hidden">
                            <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 rounded-full blur-xl pointer-events-none" />
                            <div className="flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                                <span className="text-[10px] font-black text-emerald-450 uppercase tracking-widest">Active Host Server</span>
                            </div>
                            <div className="text-[9.5px] text-slate-400 leading-normal">
                                Share this address with other developers on your network to let them connect to your active shell session:
                            </div>
                            <div className="flex items-center gap-1.5 bg-[#001017] border border-slate-850 p-2 rounded-lg">
                                <code className="flex-1 text-[10.5px] font-mono text-emerald-400 truncate select-all">{activeTab.collabAddress || "Generating Address..."}</code>
                                <button
                                    onClick={() => {
                                        if (activeTab.collabAddress) {
                                            navigator.clipboard.writeText(activeTab.collabAddress);
                                            setCollabCopied(true);
                                            setTimeout(() => setCollabCopied(false), 2000);
                                        }
                                    }}
                                    className="p-1.5 rounded hover:bg-slate-805 text-slate-455 hover:text-white bg-transparent border-none cursor-pointer flex items-center justify-center transition-colors"
                                    title="Copy connection address"
                                >
                                    {collabCopied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                                </button>
                            </div>
                            {hostPasscode && (
                                <div className="text-[8.5px] font-mono text-slate-500 flex justify-between">
                                    <span>SESSION PASSCODE:</span>
                                    <span className="text-slate-350 font-bold select-all">{hostPasscode}</span>
                                </div>
                            )}
                            <div className="border-t border-slate-850 pt-2 flex items-center justify-between text-[8px] font-semibold text-slate-500 uppercase">
                                <span>Connected Peers:</span>
                                <span className="text-emerald-400 font-bold font-mono">{Object.keys(teammateCursors).length} Active</span>
                            </div>
                        </div>
                    ) : activeTab.isCollabGuest ? ( 
                        <div className="bg-indigo-955/15 border border-indigo-900/40 rounded-xl p-3.5 space-y-3 shadow-inner relative overflow-hidden">
                            <div className="absolute top-0 right-0 w-24 h-24 bg-indigo-500/5 rounded-full blur-xl pointer-events-none" />
                            <div className="flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                                <span className="text-[10px] font-black text-indigo-400 uppercase tracking-widest">Connected as Guest</span>
                            </div>
                            <div className="text-[9.5px] text-slate-450">
                                You are currently connected to host at:
                            </div>
                            <div className="bg-[#001017] border border-slate-850 p-2 rounded-lg">
                                <code className="text-[10.5px] font-mono text-indigo-400 select-all">{activeTab.collabAddress}</code>
                            </div>
                        </div>
                    ) : isJoiningMode ? ( 
                        <form
                            onSubmit={async (e) => {
                                e.preventDefault();
                                if (joinAddress.trim()) {
                                    await handleJoinCollab(joinAddress.trim(), joinPasscode.trim() || undefined);
                                    setIsJoiningMode(false);
                                }
                            }}
                            className="space-y-3.5"
                        >
                            <div className="flex flex-col gap-1.5">
                                <label className="text-[9px] font-extrabold text-slate-450 uppercase tracking-wider">Host Connection Address</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="e.g. 192.168.100.15:53241"
                                    value={joinAddress}
                                    onChange={(e) => setJoinAddress(e.target.value)}
                                    className="w-full bg-[#001017] border border-slate-800 hover:border-slate-750 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-indigo-500 shadow-inner font-mono"
                                />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label className="text-[9px] font-extrabold text-slate-455 uppercase tracking-wider">Passcode (Optional)</label>
                                <input
                                    type="password"
                                    placeholder="Enter session passcode"
                                    value={joinPasscode}
                                    onChange={(e) => setJoinPasscode(e.target.value)}
                                    className="w-full bg-[#001017] border border-slate-800 hover:border-slate-750 text-slate-200 px-3 py-2 rounded-lg text-xs focus:outline-none focus:border-indigo-500 shadow-inner font-mono"
                                />
                            </div>
                            <div className="flex gap-2 justify-end pt-1">
                                <button
                                    type="button"
                                    onClick={() => { setIsJoiningMode(false); setCollabError(null); }}
                                    className="px-3 py-1.5 bg-transparent hover:bg-slate-855 text-slate-400 hover:text-white text-[10px] font-bold rounded-lg cursor-pointer border border-slate-800 uppercase transition-all"
                                >
                                    Back
                                </button>
                                <button
                                    type="submit"
                                    className="px-4.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold rounded-lg cursor-pointer border-none uppercase transition-all shadow-md shadow-indigo-500/10"
                                >
                                    Connect Session
                                </button>
                            </div>
                        </form>
                    ) : ( 
                        <div className="grid grid-cols-2 gap-3.5 pt-1">
                            <button
                                onClick={async () => {
                                    setCollabError(null);
                                    try {
                                        const code = prompt("Create an optional Session Passcode (leave blank for none):");
                                        setHostPasscode(code || "");
                                        const sharingUrl = await invoke<string>("start_collab_host", { 
                                            hostTabId: activeTabId,
                                            password: code || undefined,
                                        });
                                        const port = parseInt(sharingUrl.split(":")[1]) || 0;
                                        setTabs((prev) =>
                                            prev.map((t) =>
                                                t.id === activeTabId
                                                    ? { ...t, isCollabHost: true, collabPort: port, collabAddress: sharingUrl }
                                                    : t
                                            )
                                        );
                                    } catch (err: any) {
                                        setCollabError(err.toString());
                                    }
                                }}
                                className="flex flex-col items-center justify-center gap-2.5 p-4.5 rounded-xl border border-slate-800 bg-[#001017] hover:bg-[#00141e] hover:border-[#00b857]/45 transition-all text-center cursor-pointer group shadow-sm"
                            >
                                <Users size={16} className="text-[#00b857] group-hover:scale-110 transition-transform" />
                                <div className="space-y-0.5">
                                    <span className="text-[10px] font-bold text-white block">Host Session</span>
                                    <span className="text-[7.5px] text-slate-500 font-sans block">Share terminal over local network</span>
                                </div>
                            </button>
                            <button
                                onClick={() => {
                                    setCollabError(null);
                                    setIsJoiningMode(true);
                                }}
                                className="flex flex-col items-center justify-center gap-2.5 p-4.5 rounded-xl border border-slate-800 bg-[#001017] hover:bg-[#00141e] hover:border-indigo-500/45 transition-all text-center cursor-pointer group shadow-sm"
                            >
                                <Plus size={16} className="text-indigo-400 group-hover:scale-110 transition-transform" />
                                <div className="space-y-0.5">
                                    <span className="text-[10px] font-bold text-white block">Join Session</span>
                                    <span className="text-[7.5px] text-slate-500 font-sans block">Connect to another active host</span>
                                </div>
                            </button>
                        </div>
                    )}
                    {collabError && (
                        <div className="text-[9.5px] text-red-400 bg-red-950/20 border border-red-900/30 px-3 py-2 rounded-lg leading-relaxed" >
                            {collabError}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}
</div>
  );
}