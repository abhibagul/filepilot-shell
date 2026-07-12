import { create } from 'zustand';
import type { ConnectionInfo, ConnectionProfile, ConnectRequest } from '../types/connection';
import * as api from '../lib/tauri-api';
import { useMacroStore } from './macroStore';
import { runMacroInSandbox } from '../lib/macroSandbox';

interface ConnectionState {
  // Active connection
  activeConnection: ConnectionInfo | null;
  activeProfileId: string | null;
  lastConnectRequest: ConnectRequest | null;
  isConnecting: boolean;
  connectionError: string | null;

  // Saved profiles
  profiles: ConnectionProfile[];
  profilesLoaded: boolean;

  // Actions
  connect: (request: ConnectRequest, profileId?: string) => Promise<void>;
  disconnect: () => Promise<void>;
  loadProfiles: () => Promise<void>;
  saveProfile: (profile: ConnectionProfile, password?: string) => Promise<void>;
  deleteProfile: (id: string) => Promise<void>;
  clearError: () => void;
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  activeConnection: null,
  activeProfileId: null,
  lastConnectRequest: null,
  isConnecting: false,
  connectionError: null,
  profiles: [],
  profilesLoaded: false,

  connect: async (request: ConnectRequest, profileId?: string) => {
    set({ isConnecting: true, connectionError: null });
    try {
      const info = await api.connectToServer({
        ...request,
        profile_id: profileId,
      });
      const requestWithId = {
        ...request,
        requestId: crypto.randomUUID(),
      };
      set({ activeConnection: info, activeProfileId: profileId || null, lastConnectRequest: requestWithId, isConnecting: false });

      // Trigger macro automation events
      setTimeout(() => {
        const { scripts } = useMacroStore.getState();
        const connectScripts = scripts.filter(s => s.triggerEvent === 'on_connect');
        for (const script of connectScripts) {
          runMacroInSandbox(script.code).catch(err => {
            console.error(`Failed to run on_connect macro "${script.name}":`, err);
          });
        }
      }, 500);
    } catch (error) {
      set({ isConnecting: false, connectionError: String(error) });
      throw error;
    }
  },

  disconnect: async () => {
    const { activeConnection } = get();
    if (activeConnection) {
      try {
        await api.disconnectFromServer(activeConnection.connection_id);
      } catch {
        // Best-effort disconnect
      }
      set({ activeConnection: null, activeProfileId: null, lastConnectRequest: null });

      // Trigger macro automation events
      setTimeout(() => {
        const { scripts } = useMacroStore.getState();
        const disconnectScripts = scripts.filter(s => s.triggerEvent === 'on_disconnect');
        for (const script of disconnectScripts) {
          runMacroInSandbox(script.code).catch(err => {
            console.error(`Failed to run on_disconnect macro "${script.name}":`, err);
          });
        }
      }, 500);
    }
  },

  loadProfiles: async () => {
    try {
      const profiles = await api.listProfiles();
      set({ profiles, profilesLoaded: true });
    } catch (error) {
      console.error('Failed to load profiles:', error);
      set({ profilesLoaded: true });
    }
  },

  saveProfile: async (profile: ConnectionProfile, password?: string) => {
    await api.saveProfile(profile, password);
    await get().loadProfiles();
  },

  deleteProfile: async (id: string) => {
    await api.deleteProfile(id);
    await get().loadProfiles();
  },

  clearError: () => set({ connectionError: null }),
}));
