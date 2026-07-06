import { create } from 'zustand';

export interface AlertMessage {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

interface AlertState {
  alerts: AlertMessage[];
  currentAlert: AlertMessage | null;
  addAlert: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  dismissAlert: () => void;
}

export const useAlertStore = create<AlertState>((set) => ({
  alerts: [],
  currentAlert: null,
  addAlert: (message, type = 'info') => {
    const id = Math.random().toString(36).substring(2, 9);
    const newAlert: AlertMessage = { id, message, type };
    
    set((state) => {
      const alerts = [...state.alerts, newAlert];
      return {
        alerts,
        currentAlert: state.currentAlert ? state.currentAlert : newAlert,
      };
    });
  },
  dismissAlert: () => {
    set((state) => {
      const remaining = state.alerts.slice(1);
      return {
        alerts: remaining,
        currentAlert: remaining.length > 0 ? remaining[0] : null,
      };
    });
  },
}));
