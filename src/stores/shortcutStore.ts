import { create } from 'zustand';
import { getSetting, saveSetting } from '../lib/tauri-api';

export interface KeyboardShortcut {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export interface ShortcutConfig {
  toggleMacros: KeyboardShortcut;
  splitHorizontal: KeyboardShortcut;
  splitVertical: KeyboardShortcut;
  focusNextPane: KeyboardShortcut;
  focusPrevPane: KeyboardShortcut;
  toggleZoomPane: KeyboardShortcut;
  searchHistory: KeyboardShortcut;
  askAi: KeyboardShortcut;
  newTab: KeyboardShortcut;
  closeTab: KeyboardShortcut;
}

interface ShortcutStoreState {
  shortcuts: ShortcutConfig;
  updateShortcut: (action: keyof ShortcutConfig, shortcut: KeyboardShortcut) => void;
  loadShortcuts: () => Promise<void>;
  saveShortcuts: () => Promise<void>;
}

const DEFAULT_SHORTCUTS: ShortcutConfig = {
  toggleMacros: { key: 'm', ctrlKey: true, altKey: true, shiftKey: false },
  splitHorizontal: { key: 'e', ctrlKey: true, altKey: true, shiftKey: false },
  splitVertical: { key: 'o', ctrlKey: true, altKey: true, shiftKey: false },
  focusNextPane: { key: 'n', ctrlKey: true, altKey: true, shiftKey: false },
  focusPrevPane: { key: 'p', ctrlKey: true, altKey: true, shiftKey: false },
  toggleZoomPane: { key: 'z', ctrlKey: true, altKey: true, shiftKey: false },
  searchHistory: { key: 'h', ctrlKey: true, altKey: true, shiftKey: false },
  askAi: { key: 'a', ctrlKey: true, altKey: true, shiftKey: false },
  newTab: { key: 't', ctrlKey: true, altKey: true, shiftKey: false },
  closeTab: { key: 'w', ctrlKey: true, altKey: true, shiftKey: false },
};

export const matchShortcut = (
  e: KeyboardEvent | React.KeyboardEvent,
  s?: KeyboardShortcut
): boolean => {
  if (!s) return false;

  const targetKey = s.key.toLowerCase();
  const eKey = e.key.toLowerCase();
  
  const keyMatch = 
    eKey === targetKey ||
    (targetKey === 'a' && ('code' in e) && e.code === 'KeyA') ||
    (targetKey === 't' && ('code' in e) && e.code === 'KeyT') ||
    (targetKey === 'w' && ('code' in e) && e.code === 'KeyW') ||
    (targetKey === 'e' && ('code' in e) && e.code === 'KeyE') ||
    (targetKey === 'o' && ('code' in e) && e.code === 'KeyO') ||
    (targetKey === 'n' && ('code' in e) && e.code === 'KeyN') ||
    (targetKey === 'p' && ('code' in e) && e.code === 'KeyP') ||
    (targetKey === 'z' && ('code' in e) && e.code === 'KeyZ') ||
    (targetKey === 'h' && ('code' in e) && e.code === 'KeyH') ||
    (targetKey === 'm' && ('code' in e) && e.code === 'KeyM');

  return (
    keyMatch &&
    e.ctrlKey === s.ctrlKey &&
    (e.metaKey || e.altKey) === s.altKey &&
    e.shiftKey === s.shiftKey
  );
};

export const serializeShortcut = (s: KeyboardShortcut): string => {
  const parts: string[] = [];
  if (s.ctrlKey) parts.push('Ctrl');
  if (s.altKey) parts.push('Alt');
  if (s.shiftKey) parts.push('Shift');
  parts.push(s.key.toUpperCase());
  return parts.join('+');
};

export const useShortcutStore = create<ShortcutStoreState>((set, get) => ({
  shortcuts: { ...DEFAULT_SHORTCUTS },

  updateShortcut: (action, shortcut) => {
    set((state) => ({
      shortcuts: {
        ...state.shortcuts,
        [action]: shortcut,
      },
    }));
  },

  loadShortcuts: async () => {
    try {
      const keys: (keyof ShortcutConfig)[] = [
        'toggleMacros',
        'splitHorizontal',
        'splitVertical',
        'focusNextPane',
        'focusPrevPane',
        'toggleZoomPane',
        'searchHistory',
        'askAi',
        'newTab',
        'closeTab',
      ];

      const loadedShortcuts = { ...get().shortcuts };
      let updated = false;

      for (const k of keys) {
        const val = await getSetting(`shortcut:${k}`);
        if (val) {
          try {
            loadedShortcuts[k] = JSON.parse(val);
            updated = true;
          } catch (_) {}
        }
      }

      if (updated) {
        set({ shortcuts: loadedShortcuts });
      }
    } catch (e) {
      console.error('Failed to load keyboard shortcuts:', e);
    }
  },

  saveShortcuts: async () => {
    const shortcuts = get().shortcuts;
    try {
      for (const [k, v] of Object.entries(shortcuts)) {
        await saveSetting(`shortcut:${k}`, JSON.stringify(v));
      }
    } catch (e) {
      console.error('Failed to save keyboard shortcuts:', e);
    }
  },
}));
