import { create } from 'zustand';

type Theme = 'dark' | 'light';

interface ThemeState {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const getInitialTheme = (): Theme => {
  const saved = localStorage.getItem('filepilot-theme');
  if (saved === 'dark' || saved === 'light') {
    document.documentElement.setAttribute('data-theme', saved);
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.classList.add(saved);
    return saved;
  }
  document.documentElement.setAttribute('data-theme', 'dark');
  document.documentElement.classList.remove('light');
  document.documentElement.classList.add('dark');
  return 'dark';
};

export const useThemeStore = create<ThemeState>((set) => ({
  theme: getInitialTheme(),

  toggleTheme: () => {
    set((state) => {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      document.documentElement.classList.remove('dark', 'light');
      document.documentElement.classList.add(next);
      localStorage.setItem('filepilot-theme', next);
      return { theme: next };
    });
  },

  setTheme: (theme: Theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.classList.add(theme);
    localStorage.setItem('filepilot-theme', theme);
    set({ theme });
  },
}));
