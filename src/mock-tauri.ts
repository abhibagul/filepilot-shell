// Tauri Browser Mock
if (typeof window !== 'undefined' && !(window as any).__TAURI_INTERNALS__) {
  console.log("Injecting Tauri Browser Mock...");
  
  (window as any).__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main' }
    },
    transformCallback: (_callback: any) => {
      return Promise.resolve(Math.floor(Math.random() * 1000000));
    },
    invoke: async (cmd: string, args?: any) => {
      console.log("[Tauri Mock Invoke]", cmd, args);
      if (cmd === 'get_system_drives') {
        return ['C:\\', 'D:\\'];
      }
      if (cmd === 'list_plugins') {
        return [
          {
            enabled: true,
            manifest: {
              id: 'mock-vault',
              name: 'Mock Vault',
              version: '1.0.0',
              description: 'Simulates a vault storage protocol. Reads and writes files to a mock in-memory database.',
              entry: 'index.js',
              protocol: {
                scheme: 'mockvault',
                name: 'Mock Vault'
              },
              settings: [
                {
                  key: 'endpoint',
                  label: 'Endpoint URL',
                  type: 'text',
                  default: 'https://vault.mock.internal'
                },
                {
                  key: 'mock_token',
                  label: 'Security Token',
                  type: 'password',
                  default: 'hvs.dummy_vault_token'
                }
              ],
              panels: [
                {
                  id: 'vault-stats',
                  title: 'Mock Vault Stats',
                  icon: 'Shield'
                }
              ]
            }
          }
        ];
      }
      if (cmd === 'load_plugin_script') {
        return `
FilePilotAPI.registerProtocol("mockvault", {
  connect: async (config) => {
    FilePilotAPI.log("info", "MockVault connected!");
    return { capabilities: {} };
  },
  listDir: async (path) => {
    return [
      { name: "mock-secrets.txt", path: "/mock-secrets.txt", entry_type: "file", size: 1024 }
    ];
  }
});
FilePilotAPI.registerPanel("vault-stats", {
  title: "Mock Vault Stats",
  icon: "Shield",
  render: (container) => {
    container.innerHTML = \`
      <div style="padding: 16px; color: #1e293b; text-align: left;">
        <h3 style="font-size: 14px; font-weight: bold; margin: 0 0 8px 0;">Mock Vault Stats</h3>
        <p style="font-size: 12px; color: #64748b; margin: 0 0 12px 0;">Running inside Browser Mock Mode</p>
        <div style="background: #f1f5f9; padding: 8px; border-radius: 6px; font-size: 11px; margin-bottom: 12px;">
          Files: 1 | Folders: 0
        </div>
        <button style="border: none; background: #ef4444; color: white; padding: 6px 12px; border-radius: 4px; font-size: 11px; cursor: pointer;">Reset Vault Database</button>
      </div>
    \`;
  }
});
        `;
      }
      if (cmd === 'list_profiles') {
        return [];
      }
      if (cmd === 'get_app_info') {
        return { name: "FilePilot Browser", version: "0.1.0", supported_protocols: ["local", "sftp", "mockvault"] };
      }
      if (cmd === 'list_local_directory') {
        return { resolved_path: 'C:\\', entries: [{ name: 'TestFolder', path: 'C:\\TestFolder', entry_type: 'directory' }] };
      }
      if (cmd === 'get_setting') {
        return null;
      }
      if (cmd === 'backup_revert_file') {
        return `.filepilot-sync-backups/revert/${args.path.replace(/[\/\\:*?"<>|]/g, '_')}_mock.bak`;
      }
      return [];
    }
  };

  (window as any).__TAURI__ = {
    core: {
      invoke: (window as any).__TAURI_INTERNALS__.invoke
    },
    event: {
      listen: async (event: string, handler: any) => {
        const id = await (window as any).__TAURI_INTERNALS__.transformCallback(handler);
        return () => console.log("[Tauri Mock Unlisten]", event, id);
      }
    }
  };
}
export {};
