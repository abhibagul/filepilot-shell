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
    loadProfiles();

    // Load custom keyboard shortcuts
    useShortcutStore.getState().loadShortcuts();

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

  }, []);

  return (
    <>
      <AppShell />
      <CustomModalContainer />
    </>
  );
}
