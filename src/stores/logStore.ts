import { create } from 'zustand';

export interface LogEntry {
  timestamp: string;
  level: 'status' | 'command' | 'response' | 'error';
  message: string;
}

interface LogState {
  logs: LogEntry[];
  addLog: (entry: LogEntry) => void;
  clearLogs: () => void;
}

export const useLogStore = create<LogState>((set) => ({
  logs: [],
  addLog: (entry) => set((state) => ({ logs: [...state.logs.slice(-499), entry] })), // Cap at 500 logs for performance
  clearLogs: () => set({ logs: [] }),
}));
