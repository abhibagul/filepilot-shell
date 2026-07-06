import * as api from './tauri-api';
import { useMacroStore } from '../stores/macroStore';
import { useAlertStore } from '../stores/alertStore';

export const createSandboxApi = () => {
  const addLog = useMacroStore.getState().addLog;

  return {
    // 1. List directory entries
    list: async (connectionId: string | null, path: string) => {
      addLog(`[API] Listing: ${connectionId || 'local'} -> ${path}`);
      if (connectionId) {
        const res = await api.listDirectory(connectionId, path);
        return res.entries.map(e => ({
          name: e.name,
          path: e.path,
          isDir: e.entry_type === 'directory',
          size: e.size || 0,
        }));
      } else {
        const res = await api.listLocalDirectory(path);
        return res.entries.map(e => ({
          name: e.name,
          path: e.path,
          isDir: e.entry_type === 'directory',
          size: e.size || 0,
        }));
      }
    },

    // 2. Copy folders/files using multi-cloud pipeline engine
    copy: async (srcConnId: string | null, srcPath: string, destConnId: string | null, destPath: string) => {
      addLog(`[API] Copying: ${srcConnId || 'local'}:${srcPath} -> ${destConnId || 'local'}:${destPath}`);
      return api.migrateFolders(srcConnId, srcPath, destConnId, destPath, false);
    },

    // 3. Move folders/files (pipelined transfer with source deletion)
    move: async (srcConnId: string | null, srcPath: string, destConnId: string | null, destPath: string) => {
      addLog(`[API] Moving: ${srcConnId || 'local'}:${srcPath} -> ${destConnId || 'local'}:${destPath}`);
      return api.migrateFolders(srcConnId, srcPath, destConnId, destPath, true);
    },

    // 4. Delete a file or folder
    delete: async (connectionId: string | null, path: string) => {
      addLog(`[API] Deleting: ${connectionId || 'local'} -> ${path}`);
      const isDir = !path.includes('.') || path.endsWith('/') || path.endsWith('\\');
      return api.deleteEntry(connectionId || 'local', path, isDir);
    },

    // 5. Rename a file or folder
    rename: async (connectionId: string | null, oldPath: string, newName: string) => {
      addLog(`[API] Renaming: ${connectionId || 'local'} -> ${oldPath} to ${newName}`);
      const lastSlash = Math.max(oldPath.lastIndexOf('/'), oldPath.lastIndexOf('\\'));
      const parent = lastSlash >= 0 ? oldPath.substring(0, lastSlash + 1) : '';
      const newPath = parent + newName;
      return api.renameEntry(connectionId || 'local', oldPath, newPath);
    },

    // 6. Direct script logging
    log: (msg: string) => {
      addLog(`[SCRIPT] ${msg}`);
    },

    // 7. Trigger Slack / Discord webhook alerts
    notify: async (webhookUrl: string, message: string) => {
      addLog(`[API] Sending webhook notification...`);
      const payload = {
        content: message,
        text: message,
      };
      try {
        const response = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          throw new Error(`Webhook failed: ${response.statusText}`);
        }
        addLog(`[API] Webhook sent successfully!`);
      } catch (err: any) {
        addLog(`[API] Webhook failed: ${err.message}`);
        throw err;
      }
    },

    // 8. Sleep utility
    sleep: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),

    // 9. Download URL directly to active directory
    downloadUrl: async (url: string, destConnId: string | null, destPath: string) => {
      addLog(`[API] Downloading URL: ${url} -> ${destConnId || 'local'}:${destPath}`);
      return api.downloadUrlToPath(url, destConnId, destPath);
    },

    // 10. Create a directory
    mkdir: async (connectionId: string | null, path: string, recursive: boolean = true) => {
      addLog(`[API] Creating directory: ${connectionId || 'local'} -> ${path}`);
      return api.createDirectory(connectionId || 'local', path, recursive);
    },

    // 11. Set permissions on file/directory
    chmod: async (connectionId: string | null, path: string, permissions: string) => {
      addLog(`[API] Chmod permissions: ${connectionId || 'local'} -> ${path} to ${permissions}`);
      return api.setPermissions(connectionId || 'local', path, permissions);
    },

    // 12. Encrypt a file using E2EE
    encrypt: async (srcPath: string, destPath: string, password?: string) => {
      addLog(`[API] Encrypting file: ${srcPath} -> ${destPath}`);
      return api.encryptFile(srcPath, destPath, password || '');
    },

    // 13. Decrypt a file using E2EE
    decrypt: async (srcPath: string, destPath: string, password?: string) => {
      addLog(`[API] Decrypting file: ${srcPath} -> ${destPath}`);
      return api.decryptFile(srcPath, destPath, password || '');
    },

    // 14. Execute SSH terminal commands
    ssh: async (credentials: any, command: string) => {
      addLog(`[API] Executing SSH command on host: ${credentials?.host || 'remote'}`);
      return api.executeSshCommand(credentials, command);
    },

    // 15. Trigger premium toast alert notification in UI
    toast: (message: string, type: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      addLog(`[API] Toast [${type}]: ${message}`);
      useAlertStore.getState().addAlert(message, type);
    },
  };
};

export const runMacroInSandbox = async (code: string) => {
  const sandbox = createSandboxApi();
  
  // Wrap code inside async function and pass sandbox
  const scriptFunction = new Function('fp', `
    return (async () => {
      ${code}
    })();
  `);

  return scriptFunction(sandbox);
};
