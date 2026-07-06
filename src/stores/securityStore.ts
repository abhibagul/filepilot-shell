import { create } from 'zustand';
import * as api from '../lib/tauri-api';

interface SecurityState {
  isMasterSet: boolean;
  isUnlocked: boolean;
  checking: boolean;
  
  checkStatus: () => Promise<void>;
  setupMaster: (password: string) => Promise<void>;
  unlock: (password: string) => Promise<boolean>;
  lock: () => Promise<void>;
}

export const useSecurityStore = create<SecurityState>((set) => ({
  isMasterSet: false,
  isUnlocked: false,
  checking: true,

  checkStatus: async () => {
    try {
      const isMasterSet = await api.isMasterPasswordSet();
      const isUnlocked = await api.isCredentialsUnlocked();
      set({ isMasterSet, isUnlocked, checking: false });
    } catch (e) {
      console.error(e);
      set({ checking: false });
    }
  },

  setupMaster: async (password: string) => {
    await api.setupMasterPassword(password);
    set({ isMasterSet: true, isUnlocked: true });
  },

  unlock: async (password: string) => {
    const success = await api.unlockCredentials(password);
    if (success) {
      set({ isUnlocked: true });
    }
    return success;
  },

  lock: async () => {
    await api.lockCredentials();
    set({ isUnlocked: false });
  },
}));
