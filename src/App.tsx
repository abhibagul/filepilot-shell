import { useEffect } from 'react';
import { useFileSystemStore } from './stores/fileSystemStore';
import { useConnectionStore } from './stores/connectionStore';
import { usePluginStore } from './stores/pluginStore';
import { useMacroStore } from './stores/macroStore';
import { useShortcutStore } from './stores/shortcutStore';
import { runMacroInSandbox } from './lib/macroSandbox';
import { AppShell } from './components/layout/AppShell';
import './index.css';

import { CustomModalContainer } from './components/layout/CustomModalContainer';

export default function App() {
  const navigateLocal = useFileSystemStore((s) => s.navigateLocal);
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);

  useEffect(() => {
    // Initialize Plugin system
    usePluginStore.getState().initializePlugins();

    // Load initial local directory
    const defaultPath = navigator.userAgent.includes('Windows') ? 'C:\\' : '/';
    navigateLocal(defaultPath);

    // Load saved profiles
    useShortcutStore.getState().loadShortcuts();

    const isMainWindow = !window.location.search.includes('tabId=');

    if (isMainWindow) {
      // Load saved profiles and check CLI args
      loadProfiles().then(async () => {
        // Check CLI arguments for --profile or -p
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const args: string[] = await invoke('get_cli_args');
          console.log('[CLI Debug] Received system launch arguments:', args);
          
          let profileTarget: string | null = null;
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if ((arg === '--profile' || arg === '-p') && i + 1 < args.length) {
              profileTarget = args[i + 1];
              break;
            }
          }
          
          if (profileTarget) {
            const profiles = useConnectionStore.getState().profiles;
            const target = profiles.find(
              (p) => p.id === profileTarget || p.name.toLowerCase() === profileTarget!.toLowerCase()
            );
            
            if (target) {
              console.log(`[CLI Launch] Automatically connecting to profile: "${target.name}"`);
              const termProtocol = target.options?.terminal_protocol || (['ssh', 'telnet', 'rlogin', 'raw', 'serial', 'local'].includes(target.protocol) ? target.protocol : null);
              if (termProtocol) {
                useConnectionStore.setState({
                  lastConnectRequest: {
                    protocol: termProtocol as any,
                    host: target.host,
                    port: target.port,
                    username: target.username,
                    password: target.credential_id || undefined,
                    options: target.options,
                    requestId: crypto.randomUUID(),
                  }
                });
              } else {
                // SFTP connection type
                await useConnectionStore.getState().connect({
                  protocol: target.protocol,
                  host: target.host,
                  port: target.port,
                  username: target.username,
                  password: target.credential_id || undefined,
                  options: target.options,
                }, target.id);
              }
            } else {
              console.warn(`[CLI Launch] Saved connection profile matching "${profileTarget}" was not found.`);
            }
          }
        } catch (err) {
          console.error('[CLI Launch] Failed to process auto-connect arguments:', err);
        }
      });

      // Load macros and trigger startup automation hooks
      const macroStore = useMacroStore.getState();
      macroStore.loadScripts();
      setTimeout(() => {
        const startupScripts = useMacroStore.getState().scripts.filter(s => s.triggerEvent === 'on_startup');
        for (const script of startupScripts) {
          runMacroInSandbox(script.code).catch(err => {
            console.error(`Failed to run startup macro "${script.name}":`, err);
          });
        }
      }, 1000);

      // Close splashscreen and show main window after dependencies are initialized
      setTimeout(async () => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('close_splashscreen');
        } catch (err) {
          console.error('Failed to transition from splashscreen to main window:', err);
        }
      }, 2500);
    } else {
      // Just load profiles for secondary windows to resolve connections
      loadProfiles();
    }

  }, []);

  return (
    <>
      <AppShell />
      <CustomModalContainer />
    </>
  );
}
