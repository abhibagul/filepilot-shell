import { create } from 'zustand';
import { getSetting, saveSetting } from '../lib/tauri-api';

export type TerminalThemeName = 'slate-green' | 'dracula' | 'one-dark' | 'monokai' | 'nord' | 'solarized-light';

export interface TerminalThemeConfig {
  background: string;
  foreground: string;
  cursor: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
}

export const TERMINAL_THEMES: Record<TerminalThemeName, TerminalThemeConfig> = {
  'slate-green': {
    background: '#050b14',
    foreground: '#e2e8f0',
    cursor: '#00b857',
    black: '#0f172a',
    red: '#f87171',
    green: '#00b857',
    yellow: '#facc15',
    blue: '#60a5fa',
    magenta: '#c084fc',
    cyan: '#2dd4bf',
    white: '#cbd5e1',
  },
  'dracula': {
    background: '#282a36',
    foreground: '#f8f8f2',
    cursor: '#50fa7b',
    black: '#21222c',
    red: '#ff5555',
    green: '#50fa7b',
    yellow: '#f1fa8c',
    blue: '#bd93f9',
    magenta: '#ff79c6',
    cyan: '#8be9fd',
    white: '#f8f8f2',
  },
  'one-dark': {
    background: '#282c34',
    foreground: '#abb2bf',
    cursor: '#528bff',
    black: '#1e2127',
    red: '#e06c75',
    green: '#98c379',
    yellow: '#d19a66',
    blue: '#61afef',
    magenta: '#c678dd',
    cyan: '#56b6c2',
    white: '#abb2bf',
  },
  'monokai': {
    background: '#272822',
    foreground: '#f8f8f2',
    cursor: '#f8f8f0',
    black: '#272822',
    red: '#f92672',
    green: '#a6e22e',
    yellow: '#f4bf75',
    blue: '#66d9ef',
    magenta: '#ae81ff',
    cyan: '#a1efe4',
    white: '#f8f8f2',
  },
  'nord': {
    background: '#2e3440',
    foreground: '#d8dee9',
    cursor: '#88c0d0',
    black: '#3b4252',
    red: '#bf616a',
    green: '#a3be8c',
    yellow: '#ebcb8b',
    blue: '#81a1c1',
    magenta: '#b48ead',
    cyan: '#88c0d0',
    white: '#e5e9f0',
  },
  'solarized-light': {
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#586e75',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
  },
};

export interface TerminalSettings {
  themeName: TerminalThemeName;
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  cursorStyle: 'block' | 'underline' | 'bar';
  cursorBlink: boolean;
  autoLogAllSessions: boolean;
  scrollback: number;
  encoding: string;
  webgl: boolean;
  imageAddon: boolean;
  copyOnSelect: boolean;
  classicRightClickPaste: boolean;
}

interface TerminalSettingsState {
  settings: TerminalSettings;
  updateSettings: (settings: Partial<TerminalSettings>) => void;
  loadSettings: () => Promise<void>;
  saveSettings: () => Promise<void>;
}

const DEFAULT_SETTINGS: TerminalSettings = {
  themeName: 'slate-green',
  fontSize: 12.5,
  fontFamily: "'JetBrainsMono Nerd Font', 'FiraCode Nerd Font', 'JetBrains Mono', 'Fira Code', monospace",
  lineHeight: 1.2,
  cursorStyle: 'block',
  cursorBlink: true,
  autoLogAllSessions: false,
  scrollback: 5000,
  encoding: 'utf-8',
  webgl: true,
  imageAddon: true,
  copyOnSelect: true,
  classicRightClickPaste: true,
};

export const useTerminalSettingsStore = create<TerminalSettingsState>((set, get) => ({
  settings: { ...DEFAULT_SETTINGS },

  updateSettings: (updates) => {
    set((state) => ({
      settings: { ...state.settings, ...updates },
    }));
  },

  loadSettings: async () => {
    try {
      const theme = await getSetting('terminal_theme') as TerminalThemeName;
      const size = await getSetting('terminal_font_size');
      const family = await getSetting('terminal_font_family');
      const height = await getSetting('terminal_line_height');
      const style = await getSetting('terminal_cursor_style') as any;
      const blink = await getSetting('terminal_cursor_blink');
      const autoLog = await getSetting('terminal_auto_log_all_sessions');
      const scrollback = await getSetting('terminal_scrollback');
      const encoding = await getSetting('terminal_encoding');
      const webgl = await getSetting('terminal_webgl');
      const imageAddon = await getSetting('terminal_image_addon');
      const copyOnSelect = await getSetting('terminal_copy_on_select');
      const classicRightClick = await getSetting('terminal_classic_right_click_paste');

      set((state) => ({
        settings: {
          themeName: theme || state.settings.themeName,
          fontSize: size ? parseFloat(size) || state.settings.fontSize : state.settings.fontSize,
          fontFamily: family || state.settings.fontFamily,
          lineHeight: height ? parseFloat(height) || state.settings.lineHeight : state.settings.lineHeight,
          cursorStyle: style || state.settings.cursorStyle,
          cursorBlink: blink ? blink === 'true' : state.settings.cursorBlink,
          autoLogAllSessions: autoLog ? autoLog === 'true' : state.settings.autoLogAllSessions,
          scrollback: scrollback ? parseInt(scrollback, 10) || state.settings.scrollback : state.settings.scrollback,
          encoding: encoding || state.settings.encoding,
          webgl: webgl ? webgl === 'true' : state.settings.webgl,
          imageAddon: imageAddon ? imageAddon === 'true' : state.settings.imageAddon,
          copyOnSelect: copyOnSelect ? copyOnSelect === 'true' : state.settings.copyOnSelect,
          classicRightClickPaste: classicRightClick ? classicRightClick === 'true' : state.settings.classicRightClickPaste,
        },
      }));
    } catch (e) {
      console.error('Failed to load terminal settings:', e);
    }
  },

  saveSettings: async () => {
    const s = get().settings;
    try {
      await saveSetting('terminal_theme', s.themeName);
      await saveSetting('terminal_font_size', String(s.fontSize));
      await saveSetting('terminal_font_family', s.fontFamily);
      await saveSetting('terminal_line_height', String(s.lineHeight));
      await saveSetting('terminal_cursor_style', s.cursorStyle);
      await saveSetting('terminal_cursor_blink', String(s.cursorBlink));
      await saveSetting('terminal_auto_log_all_sessions', String(s.autoLogAllSessions));
      await saveSetting('terminal_scrollback', String(s.scrollback));
      await saveSetting('terminal_encoding', s.encoding);
      await saveSetting('terminal_webgl', String(s.webgl));
      await saveSetting('terminal_image_addon', String(s.imageAddon));
      await saveSetting('terminal_copy_on_select', String(s.copyOnSelect));
      await saveSetting('terminal_classic_right_click_paste', String(s.classicRightClickPaste));
    } catch (e) {
      console.error('Failed to save terminal settings:', e);
    }
  },
}));
