import { create } from 'zustand';

export interface MacroScript {
  id: string;
  name: string;
  code: string;
  lastRun?: string;
  triggerEvent?: 'on_startup' | 'on_connect' | 'on_disconnect' | null;
}

interface MacroState {
  scripts: MacroScript[];
  logs: string[];
  isRunning: boolean;
  addLog: (msg: string) => void;
  clearLogs: () => void;
  loadScripts: () => void;
  saveScript: (script: MacroScript) => void;
  deleteScript: (id: string) => void;
  setRunning: (running: boolean) => void;
}

const DEFAULT_TEMPLATES: MacroScript[] = [
  {
    id: 'tpl-backup-notify',
    name: 'Backup Folder & Send Webhook',
    code: `// 🚀 Backup Folder & Alert Slack/Discord
async function run() {
  const srcConn = null; // null represents Local Drive
  const srcPath = 'C:\\\\Users\\\\Public\\\\Documents';
  
  const destConn = 'replace-with-active-conn-id'; // Switch in connections dropdown
  const destPath = '/backups/documents';
  
  fp.log('Starting directory backup...');
  try {
    // Pipeline files directly from source to destination
    await fp.copy(srcConn, srcPath, destConn, destPath);
    fp.log('Backup finished successfully!');
    
    // Fire Webhook
    const webhook = 'https://discord.com/api/webhooks/your-mock-id';
    await fp.notify(webhook, '✅ FilePilot automated backup completed successfully!');
  } catch (err) {
    fp.log('Backup failed: ' + err);
  }
}

run();`,
  },
  {
    id: 'tpl-suffix-renamer',
    name: 'Auto Suffix Remote Files',
    code: `// 🚀 Append Timestamp Suffix to Remote Files
async function run() {
  const connId = 'replace-with-active-conn-id';
  const folderPath = '/logs';
  
  fp.log('Fetching files in folder...');
  const files = await fp.list(connId, folderPath);
  
  const time = new Date().toISOString().slice(0, 10);
  fp.log('Found ' + files.length + ' files. Renaming items...');
  
  for (const f of files) {
    if (!f.isDir && !f.name.includes('_archived')) {
      const extIndex = f.name.lastIndexOf('.');
      const base = extIndex > 0 ? f.name.slice(0, extIndex) : f.name;
      const ext = extIndex > 0 ? f.name.slice(extIndex) : '';
      
      const newName = base + '_archived_' + time + ext;
      fp.log('Renaming ' + f.name + ' -> ' + newName);
      await fp.rename(connId, f.path, newName);
    }
  }
  fp.log('All matching files renamed!');
}

run();`,
  },
  {
    id: 'tpl-clean-tmp',
    name: 'Clean Local Temp Files',
    code: `// 🚀 Clean local .tmp files
async function run() {
  const folder = 'C:\\\\temp';
  fp.log('Scanning ' + folder + ' for temporary files...');
  
  const files = await fp.list(null, folder);
  let count = 0;
  
  for (const f of files) {
    if (!f.isDir && f.name.endsWith('.tmp')) {
      fp.log('Deleting temporary file: ' + f.name);
      await fp.delete(null, f.path);
      count++;
    }
  }
  fp.log('Cleanup finished! Deleted ' + count + ' files.');
}

run();`,
  }
];

export const useMacroStore = create<MacroState>((set, get) => ({
  scripts: [],
  logs: [],
  isRunning: false,

  addLog: (msg) => {
    const timestamp = new Date().toLocaleTimeString();
    set((state) => ({ logs: [...state.logs, `[${timestamp}] ${msg}`] }));
  },

  clearLogs: () => set({ logs: [] }),

  loadScripts: () => {
    const raw = localStorage.getItem('filepilot_macros');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        set({ scripts: parsed });
        return;
      } catch (_) {}
    }
    // Seed default templates if empty
    localStorage.setItem('filepilot_macros', JSON.stringify(DEFAULT_TEMPLATES));
    set({ scripts: DEFAULT_TEMPLATES });
  },

  saveScript: (script) => {
    const { scripts } = get();
    const existing = scripts.find(s => s.id === script.id);
    let updated;
    if (existing) {
      updated = scripts.map(s => s.id === script.id ? { ...script, lastRun: new Date().toISOString() } : s);
    } else {
      updated = [...scripts, script];
    }
    localStorage.setItem('filepilot_macros', JSON.stringify(updated));
    set({ scripts: updated });
  },

  deleteScript: (id) => {
    const { scripts } = get();
    const updated = scripts.filter(s => s.id !== id);
    localStorage.setItem('filepilot_macros', JSON.stringify(updated));
    set({ scripts: updated });
  },

  setRunning: (running) => set({ isRunning: running }),
}));
