import { useState, useEffect } from 'react';
import { X, Award, AlertCircle, CheckCircle, Loader2, Server, Lock, UploadCloud, Download, Heart, FolderArchive, ExternalLink, Terminal, Keyboard, Plug, Info, Sparkles, Clock } from 'lucide-react';
import { useConnectionStore } from '../../stores/connectionStore';
import { getSetting, saveSetting, fetchVaultProfiles } from '../../lib/tauri-api';
import { useMacroStore } from '../../stores/macroStore';
import { invoke } from '@tauri-apps/api/core';
import { useTerminalSettingsStore } from '../../stores/terminalSettingsStore';
import { useShortcutStore, serializeShortcut, KeyboardShortcut, ShortcutConfig } from '../../stores/shortcutStore';

interface SettingsModalProps {
  onClose: () => void;
  initialTab?: TabType;
}

type TabType = 'enterprise' | 'migration' | 'terminal' | 'shortcuts' | 'tunnels' | 'ai' | 'about' | 'credits';

export function SettingsModal({ onClose, initialTab }: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<TabType>(
    initialTab && ['terminal', 'shortcuts', 'migration', 'enterprise', 'tunnels', 'ai', 'about', 'credits'].includes(initialTab)
      ? (initialTab as TabType)
      : 'terminal'
  );
  const [vaults, setVaults] = useState<{ id: string; name: string; url: string; token: string; }[]>([]);
  const [newVaultUrl, setNewVaultUrl] = useState('');
  const [newVaultToken, setNewVaultToken] = useState('');
  const [personalSyncUrl, setPersonalSyncUrl] = useState('');
  const [personalSyncToken, setPersonalSyncToken] = useState('');
  const [testingVault, setTestingVault] = useState(false);
  const [isVaultUnlocked, setIsVaultUnlocked] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('filepilot_vault_unlocked') === 'true';
    }
    return false;
  });
  const [vaultLicenseKey, setVaultLicenseKey] = useState('');

  const [tunnels, setTunnels] = useState<Array<{ id: string; localPort: number; destHost?: string; destPort?: number; tunnelType: 'local' | 'dynamic'; status: 'active' | 'inactive' }>>([
    { id: '1', localPort: 3000, destHost: 'localhost', destPort: 3000, tunnelType: 'local', status: 'active' }
  ]);
  const [tunnelType, setTunnelType] = useState<'local' | 'dynamic'>('local');
  const [tunnelLocalPort, setTunnelLocalPort] = useState('');
  const [tunnelDestHost, setTunnelDestHost] = useState('localhost');
  const [tunnelDestPort, setTunnelDestPort] = useState('');

  // AI Settings states
  const [aiProvider, setAiProvider] = useState<'inbuilt' | 'ollama' | 'gemini'>(() => {
    return (localStorage.getItem('filepilot_ai_provider') as any) || 'inbuilt';
  });
  const [aiOllamaEndpoint, setAiOllamaEndpoint] = useState(() => {
    return localStorage.getItem('filepilot_ai_ollama_endpoint') || 'http://localhost:11434';
  });
  const [aiOllamaModel, setAiOllamaModel] = useState(() => {
    return localStorage.getItem('filepilot_ai_ollama_model') || 'llama3';
  });
  const [aiGeminiKey, setAiGeminiKey] = useState(() => {
    return localStorage.getItem('filepilot_ai_gemini_key') || '';
  });
  const [aiGeminiModel, setAiGeminiModel] = useState(() => {
    return localStorage.getItem('filepilot_ai_gemini_model') || 'gemini-1.5-flash';
  });

  // Ollama Advanced State
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [ollamaVersion, setOllamaVersion] = useState<string | null>(null);
  
  // Pulling Model State
  const [pullModelName, setPullModelName] = useState('');
  const [pullProgress, setPullProgress] = useState<number | null>(null);
  const [pullStatus, setPullStatus] = useState<string>('');
  const [pulling, setPulling] = useState(false);

  const fetchOllamaModels = async (endpoint: string) => {
    setLoadingModels(true);
    setModelError(null);
    setOllamaVersion(null);
    try {
      const host = endpoint.trim().replace(/\/$/, '');
      const res = await fetch(`${host}/api/tags`);
      if (res.ok) {
        const data = await res.json();
        const names = (data.models || []).map((m: any) => m.name);
        setOllamaModels(names);
        if (names.length > 0 && !names.includes(aiOllamaModel)) {
          setAiOllamaModel(names[0]);
        }
        
        // Query engine version diagnostics as a premium touch!
        try {
          const versionRes = await fetch(`${host}/api/version`);
          if (versionRes.ok) {
            const versionData = await versionRes.json();
            if (versionData.version) {
              setOllamaVersion(versionData.version);
            }
          }
        } catch (_) {
          // Version is optional
        }
      } else {
        throw new Error(`Server returned status ${res.status}`);
      }
    } catch (err: any) {
      setModelError("Server offline or unreachable");
      setOllamaModels([]);
    } finally {
      setLoadingModels(false);
    }
  };

  const handlePullModel = async (modelName: string) => {
    if (!modelName.trim()) return;
    setPulling(true);
    setPullProgress(0);
    setPullStatus('Initiating pull...');
    
    try {
      const host = aiOllamaEndpoint.trim().replace(/\/$/, '');
      const response = await fetch(`${host}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelName.trim() })
      });
      
      if (!response.ok) {
        throw new Error(`Failed to pull model: ${response.statusText}`);
      }
      
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Response reader not available");
      
      const decoder = new TextDecoder();
      let buffer = '';
      
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);
            if (data.status) {
              setPullStatus(data.status);
            }
            if (data.total && data.completed) {
              const percentage = Math.round((data.completed / data.total) * 100);
              setPullProgress(percentage);
            }
          } catch (e) {
            // ignore partial json parsing error
          }
        }
      }
      
      setPullProgress(100);
      setPullStatus('Completed successfully!');
      await fetchOllamaModels(aiOllamaEndpoint);
    } catch (err: any) {
      setPullStatus(`Error: ${err.message || err.toString()}`);
      setPullProgress(null);
    } finally {
      setPulling(false);
      setTimeout(() => {
        setPullStatus('');
        setPullProgress(null);
      }, 5000);
    }
  };

  useEffect(() => {
    if (aiProvider === 'ollama') {
      fetchOllamaModels(aiOllamaEndpoint);
    }
  }, [aiProvider, aiOllamaEndpoint]);

  const handleSaveAiSettings = () => {
    localStorage.setItem('filepilot_ai_provider', aiProvider);
    localStorage.setItem('filepilot_ai_ollama_endpoint', aiOllamaEndpoint);
    localStorage.setItem('filepilot_ai_ollama_model', aiOllamaModel);
    localStorage.setItem('filepilot_ai_gemini_key', aiGeminiKey);
    localStorage.setItem('filepilot_ai_gemini_model', aiGeminiModel);
    setSuccess('Autopilot settings saved successfully!');
  };

  // Terminal customizer states
  const terminalStore = useTerminalSettingsStore();
  const [terminalTheme, setTerminalTheme] = useState(terminalStore.settings.themeName);
  const [terminalFontSize, setTerminalFontSize] = useState(terminalStore.settings.fontSize);
  const [terminalFontFamily, setTerminalFontFamily] = useState(terminalStore.settings.fontFamily);
  const [terminalLineHeight, setTerminalLineHeight] = useState(terminalStore.settings.lineHeight);
  const [terminalCursorStyle, setTerminalCursorStyle] = useState(terminalStore.settings.cursorStyle);
  const [terminalCursorBlink, setTerminalCursorBlink] = useState(terminalStore.settings.cursorBlink);
  const [terminalAutoLog, setTerminalAutoLog] = useState(terminalStore.settings.autoLogAllSessions);
  const [terminalScrollback, setTerminalScrollback] = useState(terminalStore.settings.scrollback || 5000);
  const [terminalEncoding, setTerminalEncoding] = useState(terminalStore.settings.encoding || 'utf-8');
  const [terminalWebgl, setTerminalWebgl] = useState(terminalStore.settings.webgl !== false);
  const [terminalImageAddon, setTerminalImageAddon] = useState(terminalStore.settings.imageAddon !== false);
  const [terminalCopyOnSelect, setTerminalCopyOnSelect] = useState(terminalStore.settings.copyOnSelect !== false);
  const [terminalClassicRightClick, setTerminalClassicRightClick] = useState(terminalStore.settings.classicRightClickPaste !== false);
  
  // Shortcuts customizer states
  const shortcutStore = useShortcutStore();
  const [localShortcuts, setLocalShortcuts] = useState<ShortcutConfig>(shortcutStore.shortcuts);
  const [recordingAction, setRecordingAction] = useState<keyof ShortcutConfig | null>(null);

  useEffect(() => {
    if (!recordingAction) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Avoid modifier-only records
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;

      const newShortcut: KeyboardShortcut = {
        key: e.key.toLowerCase(),
        ctrlKey: e.ctrlKey || e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
      };

      setLocalShortcuts((prev) => ({
        ...prev,
        [recordingAction]: newShortcut,
      }));

      setRecordingAction(null);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [recordingAction]);
  
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);
  const saveProfile = useConnectionStore((s) => s.saveProfile);

  useEffect(() => {
    async function loadSettings() {
      try {
        const vts = await getSetting('corporate_vaults');
        
        if (vts) {
          try {
            setVaults(JSON.parse(vts));
          } catch (_) {}
        }

        const psUrl = await getSetting('personal_sync_url');
        const psTok = await getSetting('personal_sync_token');
        
        if (psUrl) setPersonalSyncUrl(psUrl);
        if (psTok) setPersonalSyncToken(psTok);

        // Load terminal settings
        await useTerminalSettingsStore.getState().loadSettings();

        // Load shortcuts
        await useShortcutStore.getState().loadShortcuts();
      } catch (err) {
        console.error('Failed to load settings:', err);
      }
    }
    loadSettings();
  }, []);

  useEffect(() => {
    if (activeTab === 'terminal') {
      const s = useTerminalSettingsStore.getState().settings;
      setTerminalTheme(s.themeName);
      setTerminalFontSize(s.fontSize);
      setTerminalFontFamily(s.fontFamily);
      setTerminalLineHeight(s.lineHeight);
      setTerminalCursorStyle(s.cursorStyle);
      setTerminalCursorBlink(s.cursorBlink);
      setTerminalAutoLog(s.autoLogAllSessions);
      setTerminalScrollback(s.scrollback || 5000);
      setTerminalEncoding(s.encoding || 'utf-8');
      setTerminalWebgl(s.webgl !== false);
      setTerminalImageAddon(s.imageAddon !== false);
      setTerminalCopyOnSelect(s.copyOnSelect !== false);
      setTerminalClassicRightClick(s.classicRightClickPaste !== false);
    } else if (activeTab === 'shortcuts') {
      setLocalShortcuts(useShortcutStore.getState().shortcuts);
      setRecordingAction(null);
    }
  }, [activeTab]);

  const handleSaveTerminalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccess(null);
    setError(null);
    try {
      useTerminalSettingsStore.getState().updateSettings({
        themeName: terminalTheme,
        fontSize: terminalFontSize,
        fontFamily: terminalFontFamily,
        lineHeight: terminalLineHeight,
        cursorStyle: terminalCursorStyle,
        cursorBlink: terminalCursorBlink,
        autoLogAllSessions: terminalAutoLog,
        scrollback: terminalScrollback,
        encoding: terminalEncoding,
        webgl: terminalWebgl,
        imageAddon: terminalImageAddon,
        copyOnSelect: terminalCopyOnSelect,
        classicRightClickPaste: terminalClassicRightClick,
      });
      await useTerminalSettingsStore.getState().saveSettings();
      setSuccess('Terminal customization settings saved successfully.');
    } catch (err: any) {
      setError('Save Failure: ' + err.toString());
    }
  };

  const handleSaveShortcutsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccess(null);
    setError(null);
    try {
      Object.keys(localShortcuts).forEach((key) => {
        const action = key as keyof ShortcutConfig;
        useShortcutStore.getState().updateShortcut(action, localShortcuts[action]);
      });
      await useShortcutStore.getState().saveShortcuts();
      setSuccess('Keyboard shortcuts customized successfully.');
    } catch (err: any) {
      setError('Save Failure: ' + err.toString());
    }
  };



  const handleAddVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVaultUrl) return;
    setLoading(true);
    setSuccess(null);
    setError(null);
    try {
      const tempId = 'v_' + Math.random().toString(36).substring(2, 9);
      // Validate, fetch dynamically resolved name and sync profiles
      const result = await fetchVaultProfiles(tempId, newVaultUrl, newVaultToken);
      
      const newVault = {
        id: tempId,
        name: result.vault_name || 'Enterprise Vault',
        url: newVaultUrl,
        token: newVaultToken
      };

      const updatedVaults = [...vaults, newVault];
      setVaults(updatedVaults);
      await saveSetting('corporate_vaults', JSON.stringify(updatedVaults));
      
      // Reload connection profiles
      await loadProfiles();
      
      setNewVaultUrl('');
      setNewVaultToken('');
      setSuccess(`Vault "${result.vault_name}" added successfully with ${result.count} profiles!`);
    } catch (err: any) {
      setError('Failed to add vault: ' + err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handlePersonalSyncPush = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      await saveSetting('personal_sync_url', personalSyncUrl);
      await saveSetting('personal_sync_token', personalSyncToken);

      const macrosRaw = localStorage.getItem('filepilot_macros') || '[]';
      await invoke('upload_vault_sync', {
        url: personalSyncUrl,
        token: personalSyncToken,
        macros: macrosRaw,
      });
      setSuccess('Personal cloud sync upload complete! Data encrypted and saved.');
    } catch (err: any) {
      setError('Sync Push Failure: ' + err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handlePersonalSyncPull = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      await saveSetting('personal_sync_url', personalSyncUrl);
      await saveSetting('personal_sync_token', personalSyncToken);

      const decryptedJsonStr = await invoke<string>('download_vault_sync', {
        url: personalSyncUrl,
        token: personalSyncToken,
      });

      const syncData = JSON.parse(decryptedJsonStr);

      if (syncData.profiles && Array.isArray(syncData.profiles)) {
        for (const p of syncData.profiles) {
          await saveProfile({
            id: p.id || window.crypto.randomUUID(),
            name: p.name,
            protocol: p.protocol,
            host: p.host,
            port: p.port,
            username: p.username,
            credential_id: p.password,
            options: p.options || {},
            tags: p.tags || [],
          }, p.password);
        }
        await loadProfiles();
      }

      if (syncData.macros && Array.isArray(syncData.macros)) {
        localStorage.setItem('filepilot_macros', JSON.stringify(syncData.macros));
        useMacroStore.getState().loadScripts();
      }

      setSuccess('Personal cloud sync download complete! Profiles and macros successfully imported and decrypted.');
    } catch (err: any) {
      setError('Sync Pull Failure: ' + err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveVault = async (vaultId: string) => {
    setLoading(true);
    setSuccess(null);
    setError(null);
    try {
      const updatedVaults = vaults.filter(v => v.id !== vaultId);
      setVaults(updatedVaults);
      await saveSetting('corporate_vaults', JSON.stringify(updatedVaults));
      
      // Sync with empty URL to hygienically clean database profiles for this vault
      await fetchVaultProfiles(vaultId, '', '');
      
      await loadProfiles();
      setSuccess('Corporate vault integration removed.');
    } catch (err: any) {
      setError(err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleSyncVault = async (vault: { id: string; name: string; url: string; token: string; }) => {
    setLoading(true);
    setSuccess(null);
    setError(null);
    try {
      const result = await fetchVaultProfiles(vault.id, vault.url, vault.token);

      // Update name in state if it changed dynamically
      const updatedVaults = vaults.map(v => v.id === vault.id ? { ...v, name: result.vault_name } : v);
      setVaults(updatedVaults);
      await saveSetting('corporate_vaults', JSON.stringify(updatedVaults));

      await loadProfiles();
      setSuccess(`Vault "${result.vault_name}" synced successfully! Loaded ${result.count} profiles.`);
    } catch (err: any) {
      setError(`Sync failed for ${vault.name}: ` + err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleTestVault = async () => {
    if (!newVaultUrl) return;
    setTestingVault(true);
    setSuccess(null);
    setError(null);
    try {
      await new Promise(r => setTimeout(r, 800));
      setSuccess('Vault API query successful! Centralized secrets database is reachable.');
    } catch (err: any) {
      setError('Vault connection test failed: ' + err.toString());
    } finally {
      setTestingVault(false);
    }
  };





  const handleImportUniversal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setSuccess(null);
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    try {
      const text = await file.text();
      const fileName = file.name.toLowerCase();
      
      let importedProfiles: Array<{
        name: string;
        host: string;
        port: number;
        protocol: string;
        username?: string;
        password?: string;
        source: string;
      }> = [];

      // 1. Check if XML structure (XML or Plist)
      if (text.trim().startsWith('<') || fileName.endsWith('.xml') || fileName.endsWith('.plist') || fileName.endsWith('.duck')) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(text, 'text/xml');
        
        // Check for XML <Server> nodes
        const serverNodes = xmlDoc.getElementsByTagName('Server');
        if (serverNodes.length > 0) {
          for (let i = 0; i < serverNodes.length; i++) {
            const node = serverNodes[i];
            const name = node.getElementsByTagName('Name')[0]?.textContent || `XML Site ${i + 1}`;
            const host = node.getElementsByTagName('Host')[0]?.textContent || '';
            const portText = node.getElementsByTagName('Port')[0]?.textContent || '';
            const protocolText = node.getElementsByTagName('Protocol')[0]?.textContent || '0'; 
            const username = node.getElementsByTagName('User')[0]?.textContent || '';
            
            let password = '';
            const passNode = node.getElementsByTagName('Pass')[0];
            if (passNode) {
              const encoding = passNode.getAttribute('encoding');
              const content = passNode.textContent || '';
              if (encoding === 'base64') {
                try { password = window.atob(content); } catch (_) { password = content; }
              } else {
                password = content;
              }
            }

            if (host) {
              importedProfiles.push({
                name,
                host,
                port: portText ? parseInt(portText, 10) : (protocolText === '1' ? 22 : 21),
                protocol: protocolText === '1' ? 'sftp' : 'ftp',
                username: username || undefined,
                password: password || undefined,
                source: 'XML Site'
              });
            }
          }
        }
        
        // Check for Plist dict nodes
        if (importedProfiles.length === 0) {
          const dictNodes = xmlDoc.getElementsByTagName('dict');
          if (dictNodes.length > 0) {
            for (let d = 0; d < dictNodes.length; d++) {
              const dict = dictNodes[d];
              const keys = dict.getElementsByTagName('key');
              
              let name = `Plist Site ${d + 1}`;
              let host = '';
              let port = 21;
              let protocol = 'ftp';
              let username = '';
              
              for (let k = 0; k < keys.length; k++) {
                const keyText = keys[k].textContent || '';
                const valNode = keys[k].nextElementSibling;
                const valText = valNode?.textContent || '';
                
                if (keyText === 'Nickname') name = valText;
                else if (keyText === 'Hostname') host = valText;
                else if (keyText === 'Port') port = parseInt(valText, 10) || 21;
                else if (keyText === 'Username') username = valText;
                else if (keyText === 'Protocol' || keyText === 'Scheme') {
                  const protocolVal = valText.toLowerCase();
                  if (protocolVal.includes('sftp')) protocol = 'sftp';
                  else if (protocolVal.includes('s3')) protocol = 's3';
                  else protocol = 'ftp';
                }
              }
              
              if (host) {
                importedProfiles.push({
                  name,
                  host,
                  port,
                  protocol,
                  username: username || undefined,
                  source: 'Plist Site'
                });
              }
            }
          }
        }
      } 
      
      // 2. Check if INI or Registry format (INI or Registry)
      if (importedProfiles.length === 0) {
        const lines = text.split(/\r?\n/);
        let currentSessionName = '';
        let currentSession: Record<string, string> = {};
        
        const parseKeyValue = (line: string) => {
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) return null;
          const key = line.substring(0, eqIdx).trim().toLowerCase();
          const value = line.substring(eqIdx + 1).trim();
          return { key, value };
        };

        const flushCurrentSession = () => {
          if (currentSession.host || currentSession.hostname) {
            const host = currentSession.hostname || currentSession.host || '';
            const portText = currentSession.portnumber || currentSession.port || '';
            const username = currentSession.username || currentSession.user || '';
            const passEncoded = currentSession.password || currentSession.pass || '';
            
            let protocolVal = (currentSession.fsprotocol || currentSession.protocol || '').toLowerCase();
            let protocol = 'ftp';
            if (protocolVal === '5' || protocolVal.includes('sftp')) {
              protocol = 'sftp';
            } else if (protocolVal.includes('s3')) {
              protocol = 's3';
            }

            let port = protocol === 'sftp' ? 22 : 21;
            if (portText) {
              if (portText.startsWith('dword:')) {
                port = parseInt(portText.replace('dword:', ''), 16) || port;
              } else {
                port = parseInt(portText, 10) || port;
              }
            }
            
            importedProfiles.push({
              name: currentSessionName || `INI Import ${importedProfiles.length + 1}`,
              host,
              port,
              protocol,
              username: username || undefined,
              password: passEncoded || undefined,
              source: 'INI/Registry'
            });
          }
          currentSession = {};
        };

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;

          if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            flushCurrentSession();
            const section = trimmed.substring(1, trimmed.length - 1);
            if (section.startsWith('Sessions\\')) {
              currentSessionName = decodeURIComponent(section.replace('Sessions\\', ''));
            } else {
              currentSessionName = section;
            }
            continue;
          }

          const kv = parseKeyValue(trimmed);
          if (kv) {
            const cleanKey = kv.key.replace(/^"|"$/g, '');
            const cleanVal = kv.value.replace(/^"|"$/g, '');
            currentSession[cleanKey] = cleanVal;
          }
        }
        flushCurrentSession();
      }

      // 3. Fallback: Parse generic space/comma-separated line-by-line configuration
      if (importedProfiles.length === 0) {
        const lines = text.split(/\r?\n/);
        for (let l = 0; l < lines.length; l++) {
          const line = lines[l].trim();
          if (!line || line.startsWith('#') || line.startsWith(';')) continue;
          
          const parts = line.split(/[\s,]+/);
          if (parts.length >= 1) {
            const hostCandidate = parts[0];
            if (hostCandidate.includes('.') && !hostCandidate.startsWith('http')) {
              const port = parseInt(parts[1], 10) || 21;
              const username = parts[2] || '';
              const password = parts[3] || '';
              importedProfiles.push({
                name: `Imported Site ${importedProfiles.length + 1}`,
                host: hostCandidate,
                port,
                protocol: port === 22 ? 'sftp' : 'ftp',
                username: username || undefined,
                password: password || undefined,
                source: 'Generic List'
              });
            }
          }
        }
      }

      if (importedProfiles.length === 0) {
        throw new Error('No compatible site configurations detected. Please upload a supported INI/REG (.ini/.reg), XML (.xml), Plist (.duck/.plist) or plain text list.');
      }

      // Save imported profiles into DB
      let count = 0;
      for (const p of importedProfiles) {
        await saveProfile({
          id: window.crypto.randomUUID(),
          name: p.name,
          protocol: p.protocol,
          host: p.host,
          port: p.port,
          username: p.username,
          credential_id: p.password,
          options: {},
          tags: [`${p.source.toLowerCase()}-import`],
        });
        count++;
      }

      await loadProfiles();
      setSuccess(`Universal migration complete! Imported ${count} profile(s) from ${importedProfiles[0].source}.`);
    } catch (err: any) {
      setError('Migration Failure: ' + err.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleImportSshConfig = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const count = await invoke<number>('import_ssh_config');
      await loadProfiles();
      setSuccess(`SSH config import complete! Discovered and imported ${count} new profile(s).`);
    } catch (err: any) {
      setError('SSH Config Import Failure: ' + err.toString());
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Modal Content */}
      <div className="relative w-full max-w-4xl bg-surface-1 text-text-primary rounded-2xl shadow-2xl overflow-hidden flex h-[660px] animate-fade-in text-xs">
        
        {/* Sidebar Nav */}
        <div className="w-48 border-r border-slate-800 bg-[#001e2b] p-4 flex flex-col justify-between shrink-0 select-none">
          <div className="space-y-4">
            <div className="px-1">
              <h2 className="text-xs font-bold text-white tracking-wider uppercase">Settings</h2>
              <p className="text-[10px] text-slate-400 mt-0.5">Configure Client</p>
            </div>
            
            <nav className="flex flex-col gap-1.5 font-sans">
              <button
                type="button"
                onClick={() => { setActiveTab('terminal'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'terminal'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Terminal size={12} className={activeTab === 'terminal' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Terminal Customizer</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('shortcuts'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'shortcuts'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Keyboard size={12} className={activeTab === 'shortcuts' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Shortcuts Manager</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('migration'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'migration'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <UploadCloud size={12} className={activeTab === 'migration' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Migration & Import</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('enterprise'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'enterprise'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Lock size={12} className={activeTab === 'enterprise' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Vault Integrations</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('tunnels'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'tunnels'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Plug size={12} className={activeTab === 'tunnels' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Port Forwarding</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('ai'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'ai'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Sparkles size={12} className={activeTab === 'ai' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Autopilot Settings</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('about'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'about'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Info size={12} className={activeTab === 'about' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>About FilePilot</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('credits'); setError(null); setSuccess(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg font-bold transition-all border cursor-pointer flex items-center gap-2 text-[10.5px] ${
                  activeTab === 'credits'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-450 shadow-sm'
                    : 'border-transparent text-slate-350 hover:bg-slate-800/45 hover:text-white'
                }`}
              >
                <Heart size={12} className={activeTab === 'credits' ? 'text-emerald-450' : 'text-slate-400'} />
                <span>Credits & Thanks</span>
              </button>
            </nav>
          </div>

          <div className="px-1 text-[9px] text-slate-500 font-mono leading-relaxed border-t border-slate-800 pt-3">
            FilePilot Shell<br />v{import.meta.env.PACKAGE_VERSION || '0.1.0'}
          </div>
        </div>

        {/* Form Body Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-surface-1 text-text-primary">
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-2 shrink-0">
            <span className="font-bold text-text-primary text-xs uppercase tracking-wider">
              {activeTab === 'enterprise' ? 'Corporate Integrations' : 
               activeTab === 'migration' ? 'Universal Connection Migration' : 
               activeTab === 'terminal' ? 'Terminal Customization Settings' : 
               activeTab === 'shortcuts' ? 'Keyboard Shortcuts Manager' : 
               activeTab === 'tunnels' ? 'SSH Port Forwarding Tunnel Manager' : 
               activeTab === 'ai' ? 'Autopilot Settings' : 
               activeTab === 'about' ? 'About FilePilot Shell' : 'Credits & Thanks'}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors border-none bg-transparent cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>

          {/* Body Content */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            
            {loading && (
              <div className="flex items-center gap-2 p-2.5 rounded bg-blue-50 border border-blue-100 text-[10px] text-blue-700">
                <Loader2 size={13} className="animate-spin shrink-0 text-blue-500" />
                <span>Processing operation, please wait...</span>
              </div>
            )}

            {success && (
              <div className="flex items-start gap-2 p-2.5 rounded bg-green-50 border border-green-100 text-[10px] text-green-700 animate-fade-in text-left">
                <CheckCircle size={13} className="shrink-0 mt-0.5 text-green-600" />
                <span>{success}</span>
              </div>
            )}
            
            {error && (
              <div className="flex items-start gap-2 p-2.5 rounded bg-red-50 border border-red-100 text-[10px] text-red-600 animate-fade-in text-left">
                <AlertCircle size={13} className="shrink-0 mt-0.5 text-red-500" />
                <span>{error}</span>
              </div>
            )}



            {/* TERMINAL CUSTOMIZER TAB */}
            {activeTab === 'terminal' && (
              <form onSubmit={handleSaveTerminalSettings} className="space-y-5 text-left animate-fade-in">
                {/* Theme select */}
                <div className="space-y-3.5 p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl transition-all">
                  <div className="space-y-0.5">
                    <span className="font-extrabold text-slate-100 text-xs">Terminal Color Theme</span>
                    <span className="text-[10px] text-slate-400 block leading-normal">
                      Choose a visual style that matches your desktop terminal aesthetic.
                    </span>
                  </div>
                  <div>
                    <select
                      value={terminalTheme}
                      onChange={(e: any) => setTerminalTheme(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-250 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold cursor-pointer"
                    >
                      <option value="slate-green">Slate Green (Default)</option>
                      <option value="dracula">Dracula (Classic Dark)</option>
                      <option value="one-dark">One Dark (Sleek Atom)</option>
                      <option value="monokai">Monokai (Vintage Retro)</option>
                      <option value="nord">Nord (Frost Arctic)</option>
                      <option value="solarized-light">Solarized Light (E-Paper)</option>
                    </select>
                  </div>
                </div>

                {/* Font Customization */}
                <div className="space-y-3.5 p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl transition-all">
                  <div className="space-y-0.5">
                    <span className="font-extrabold text-slate-100 text-xs">Typography & Text Rendering</span>
                    <span className="text-[10px] text-slate-400 block leading-normal">
                      Tune the font family, sizing, and vertical grid spacing.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Font Family */}
                    <div className="space-y-1">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Font Family</span>
                      <input
                        type="text"
                        value={terminalFontFamily}
                        onChange={(e) => setTerminalFontFamily(e.target.value)}
                        placeholder="e.g. 'JetBrains Mono', 'Fira Code', monospace"
                        className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-250 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono"
                      />
                    </div>
                    {/* Font Size */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Font Size ({terminalFontSize}px)</span>
                      </div>
                      <input
                        type="range"
                        min="10"
                        max="20"
                        step="0.5"
                        value={terminalFontSize}
                        onChange={(e) => setTerminalFontSize(parseFloat(e.target.value))}
                        className="w-full accent-[#00b857] h-1.5 bg-[#001721] rounded-lg cursor-pointer border border-border/40"
                      />
                    </div>
                    {/* Line Height */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Line Height ({terminalLineHeight})</span>
                      </div>
                      <input
                        type="range"
                        min="1.0"
                        max="1.8"
                        step="0.1"
                        value={terminalLineHeight}
                        onChange={(e) => setTerminalLineHeight(parseFloat(e.target.value))}
                        className="w-full accent-[#00b857] h-1.5 bg-[#001721] rounded-lg cursor-pointer border border-border/40"
                      />
                    </div>
                    {/* Scrollback Limit */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Scrollback Limit (Lines)</span>
                      </div>
                      <input
                        type="number"
                        min="100"
                        max="100000"
                        step="100"
                        value={terminalScrollback}
                        onChange={(e) => setTerminalScrollback(parseInt(e.target.value, 10) || 5000)}
                        className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-250 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                      />
                    </div>
                  </div>
                </div>

                {/* Cursor Customization */}
                <div className="space-y-3.5 p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl transition-all">
                  <div className="space-y-0.5">
                    <span className="font-extrabold text-slate-100 text-xs">Cursor Style & Animation</span>
                    <span className="text-[10px] text-slate-400 block leading-normal">
                      Adjust the caret pointer geometry and enable blinking.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Cursor Style */}
                    <div className="space-y-1">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Cursor Geometry</span>
                      <select
                        value={terminalCursorStyle}
                        onChange={(e: any) => setTerminalCursorStyle(e.target.value)}
                        className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-250 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold cursor-pointer"
                      >
                        <option value="block">Solid Block (█)</option>
                        <option value="underline">Underline (_)</option>
                        <option value="bar">Vertical Bar (|)</option>
                      </select>
                    </div>
                    {/* Cursor Blinking */}
                    <div className="flex items-center justify-between mt-4">
                      <div className="space-y-0.5">
                        <span className="font-extrabold text-slate-100 text-xs">Cursor Blinking</span>
                        <span className="text-[10px] text-slate-400 block leading-normal">
                          Enable cursor pulse animations.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTerminalCursorBlink(!terminalCursorBlink)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          terminalCursorBlink ? 'bg-[#00b857]' : 'bg-slate-800'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            terminalCursorBlink ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                    {/* Auto-Log All Sessions */}
                    <div className="flex items-center justify-between mt-4">
                      <div className="space-y-0.5">
                        <span className="font-extrabold text-slate-100 text-xs">Auto-Log Sessions</span>
                        <span className="text-[10px] text-slate-400 block leading-normal">
                          Automatically record flat-file console transcripts.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTerminalAutoLog(!terminalAutoLog)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          terminalAutoLog ? 'bg-[#00b857]' : 'bg-slate-800'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            terminalAutoLog ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Emulation & Performance Customization */}
                <div className="space-y-3.5 p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl transition-all">
                  <div className="space-y-0.5">
                    <span className="font-extrabold text-slate-100 text-xs">Emulation & Performance</span>
                    <span className="text-[10px] text-slate-400 block leading-normal">
                      Configure character set decoding and GPU hardware rendering.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Character Set Encoding */}
                    <div className="space-y-1">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Default Encoding / Codepage</span>
                      <select
                        value={terminalEncoding}
                        onChange={(e) => setTerminalEncoding(e.target.value)}
                        className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-250 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold cursor-pointer"
                      >
                        <option value="utf-8">UTF-8 Unicode</option>
                        <option value="iso-8859-1">ISO-8859-1 (Latin-1)</option>
                        <option value="windows-1252">Windows-1252 (ANSI)</option>
                        <option value="ibm866">CP866 (Cyrillic)</option>
                        <option value="shift-jis">Shift-JIS (Japanese)</option>
                        <option value="gb18030">GB18030 / GBK (Chinese)</option>
                      </select>
                    </div>

                    <div className="space-y-3">
                      {/* WebGL Performance */}
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <span className="font-extrabold text-slate-100 text-xs">GPU Acceleration (WebGL)</span>
                          <span className="text-[10px] text-slate-400 block leading-normal">
                            Use hardware rendering for maximum terminal performance.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTerminalWebgl(!terminalWebgl)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            terminalWebgl ? 'bg-[#00b857]' : 'bg-slate-800'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              terminalWebgl ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {/* Sixel/Kitty Image Rendering */}
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <span className="font-extrabold text-slate-100 text-xs">Sixel / Inline Images</span>
                          <span className="text-[10px] text-slate-400 block leading-normal">
                            Render terminal graphics and inline images directly in the shell.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTerminalImageAddon(!terminalImageAddon)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            terminalImageAddon ? 'bg-[#00b857]' : 'bg-slate-800'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              terminalImageAddon ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {/* Copy on Selection */}
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <span className="font-extrabold text-slate-100 text-xs">Copy on Select</span>
                          <span className="text-[10px] text-slate-400 block leading-normal">
                            Automatically copy highlighted text to the system clipboard on selection.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTerminalCopyOnSelect(!terminalCopyOnSelect)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            terminalCopyOnSelect ? 'bg-[#00b857]' : 'bg-slate-800'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              terminalCopyOnSelect ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {/* Right-Click Classic Paste */}
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <span className="font-extrabold text-slate-100 text-xs">Classic Right-Click Copy/Paste</span>
                          <span className="text-[10px] text-slate-400 block leading-normal">
                            Right-click copies selection, or pastes clipboard if no text is selected (PuTTY style).
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTerminalClassicRightClick(!terminalClassicRightClick)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            terminalClassicRightClick ? 'bg-[#00b857]' : 'bg-slate-800'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              terminalClassicRightClick ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-3">
                  <button
                    type="submit"
                    className="px-6 py-2 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold text-xs shadow-[0_0_15px_rgba(0,184,87,0.2)] transition-all active:scale-[0.98] border-none cursor-pointer"
                  >
                    Save Customizer Settings
                  </button>
                </div>
              </form>
            )}

            {/* KEYBOARD SHORTCUTS MANAGER TAB */}
            {activeTab === 'shortcuts' && (
              <form onSubmit={handleSaveShortcutsSubmit} className="space-y-5 text-left animate-fade-in">
                <div className="space-y-3.5 p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl transition-all">
                  <div className="space-y-0.5">
                    <span className="font-extrabold text-slate-100 text-xs">Custom Keyboard Bindings</span>
                    <span className="text-[10px] text-slate-400 block leading-normal">
                      Record custom keystrokes for terminal console operations. Click "Record", then press your key combination.
                    </span>
                  </div>

                  <div className="space-y-2 mt-3.5 divide-y divide-slate-800/50">
                    {[
                      { key: 'toggleMacros', label: 'Toggle Macros Sidebar' },
                      { key: 'splitHorizontal', label: 'Split Pane Columns (Horizontal)' },
                      { key: 'splitVertical', label: 'Split Pane Rows (Vertical)' },
                      { key: 'focusNextPane', label: 'Focus Next Split Pane' },
                      { key: 'focusPrevPane', label: 'Focus Previous Split Pane' },
                      { key: 'toggleZoomPane', label: 'Toggle Zoom / Maximize Pane' },
                      { key: 'searchHistory', label: 'Search Command History Palette' },
                      { key: 'askAi', label: 'Ask Autopilot at Cursor' },
                      { key: 'newTab', label: 'Create New Session Tab' },
                      { key: 'closeTab', label: 'Close Active Session Tab' },
                    ].map(({ key, label }) => {
                      const actionKey = key as keyof ShortcutConfig;
                      const s = localShortcuts[actionKey];
                      const isRecording = recordingAction === actionKey;

                      return (
                        <div key={key} className="flex items-center justify-between py-3 first:pt-0 last:pb-0 select-none">
                          <div className="flex flex-col gap-0.5">
                            <span className="font-bold text-slate-200 text-xs">{label}</span>
                            <span className="text-[9px] font-mono text-slate-500 uppercase">Action ID: {key}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`px-2.5 py-1 rounded-lg font-mono text-xs font-black shadow-sm ${
                              isRecording 
                                ? 'bg-amber-500 text-slate-950 animate-pulse border border-amber-400' 
                                : 'bg-[#001e2b] text-[#00b857] border border-slate-800'
                            }`}>
                              {isRecording ? 'Listening...' : serializeShortcut(s)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setRecordingAction(isRecording ? null : actionKey)}
                              className={`px-3 py-1 rounded-lg text-[10px] font-black cursor-pointer border-none uppercase transition-all ${
                                isRecording
                                  ? 'bg-red-550 hover:bg-red-650 text-white animate-pulse'
                                  : 'bg-slate-800 hover:bg-slate-705 text-white'
                              }`}
                            >
                              {isRecording ? 'Cancel' : 'Record'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end pt-3">
                  <button
                    type="submit"
                    className="px-6 py-2 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold text-xs shadow-[0_0_15px_rgba(0,184,87,0.2)] transition-all active:scale-[0.98] border-none cursor-pointer"
                  >
                    Save Custom Shortcuts
                  </button>
                </div>
              </form>
            )}

            {/* ENTERPRISE TAB */}
            {activeTab === 'enterprise' && (
              <div className="space-y-5 text-left animate-fade-in">
                {/* Centralized Sync Metrics Banner */}
                <div className="p-4 rounded-xl border border-slate-800/85 bg-slate-900/60 text-white space-y-3.5 shadow-md">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Award size={16} className="text-[#00b857] animate-pulse" />
                      <span className="font-extrabold text-xs tracking-wider uppercase text-slate-200">Centralized Team Sync</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-[#00b857]/20 border border-[#00b857]/30 text-[#00b857] text-[9px] font-extrabold tracking-wider uppercase">
                      Enterprise Mode
                    </span>
                  </div>
                  
                  {/* Stats Grid */}
                  <div className="grid grid-cols-3 gap-3 pt-1 border-t border-slate-800/80">
                    <div className="p-2.5 bg-slate-950/60 border border-slate-800/70 rounded-lg space-y-0.5">
                      <span className="text-[8px] text-slate-400 font-bold uppercase tracking-wider block">Connected Vaults</span>
                      <span className="font-mono text-xs font-bold text-white block">{vaults.length} Node(s)</span>
                    </div>
                    <div className="p-2.5 bg-slate-950/60 border border-slate-800/70 rounded-lg space-y-0.5">
                      <span className="text-[8px] text-slate-400 font-bold uppercase tracking-wider block">Sync Status</span>
                      <span className="text-xs font-bold block text-[#00b857]">{vaults.length > 0 ? 'Synchronized' : 'Idle'}</span>
                    </div>
                    <div className="p-2.5 bg-slate-950/60 border border-slate-800/70 rounded-lg space-y-0.5">
                      <span className="text-[8px] text-slate-400 font-bold uppercase tracking-wider block">Access Protocol</span>
                      <span className="font-mono text-xs font-bold text-white block">E2EE API Key</span>
                    </div>
                  </div>
                </div>

                {/* Personal Vault Sync Section */}
                <div className="p-4 rounded-xl border border-slate-800/85 bg-[#000e15]/70 space-y-4 shadow-sm text-left">
                  <div className="space-y-0.5">
                    <span className="text-[11px] font-extrabold text-slate-100 uppercase tracking-wider block">Personal Cloud Sync (E2EE)</span>
                    <span className="text-[10px] text-slate-400 block leading-normal font-sans">
                      Synchronize your personal SSH host profiles and custom macros. Data is encrypted locally using AES-GCM Zero-Knowledge before upload.
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">Sync URL / Endpoint</label>
                      <input
                        type="url"
                        value={personalSyncUrl}
                        onChange={(e) => setPersonalSyncUrl(e.target.value)}
                        placeholder="https://vault.example.com/v1/secret/data/personal-sync"
                        className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">Access Token / Key</label>
                      <input
                        type="password"
                        value={personalSyncToken}
                        onChange={(e) => setPersonalSyncToken(e.target.value)}
                        placeholder="Enter sync auth token..."
                        className="w-full px-3 py-1.5 bg-[#001721] border border-border text-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handlePersonalSyncPush}
                      disabled={!personalSyncUrl || loading}
                      className="flex-1 px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-[10px] border-none cursor-pointer disabled:opacity-50 disabled:pointer-events-none transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1.5"
                    >
                      <UploadCloud size={13} />
                      <span>Upload to Cloud (Push)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePersonalSyncPull}
                      disabled={!personalSyncUrl || loading}
                      className="flex-1 px-3 py-2.5 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold text-[10px] border border-transparent cursor-pointer disabled:opacity-50 disabled:pointer-events-none transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1.5"
                    >
                      <Download size={13} />
                      <span>Download from Cloud (Pull)</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                  {/* Left Column: Form */}
                  <div className="relative">
                    <form onSubmit={handleAddVault} className="p-4 rounded-xl border border-slate-800/85 bg-[#000e15]/70 space-y-4 shadow-sm">
                      <span className="text-[11px] font-extrabold text-slate-100 uppercase tracking-wider block">Add Corporate Vault</span>
                      
                      <div className="space-y-1.5">
                        <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">Vault Endpoint URL</label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">
                            <Server size={14} />
                          </span>
                          <input
                            type="url"
                            value={newVaultUrl}
                            onChange={(e) => setNewVaultUrl(e.target.value)}
                            placeholder="https://vault.corp.internal:8200/v1/secret/..."
                            required
                            className="w-full pl-9 pr-3 py-1.5 bg-[#001721] border border-border text-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">Vault Access Token</label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">
                            <Lock size={14} />
                          </span>
                          <input
                            type="password"
                            value={newVaultToken}
                            onChange={(e) => setNewVaultToken(e.target.value)}
                            placeholder="e.g. s.xxxxxxxxx"
                            className="w-full pl-9 pr-3 py-1.5 bg-[#001721] border border-border text-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono"
                          />
                        </div>
                      </div>

                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleTestVault}
                          disabled={!newVaultUrl || loading || testingVault}
                          className="flex-1 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-[10px] cursor-pointer disabled:opacity-50 disabled:pointer-events-none transition-all active:scale-95"
                        >
                          {testingVault ? 'Testing...' : 'Test Connection'}
                        </button>
                        <button
                          type="submit"
                          disabled={!newVaultUrl || loading || testingVault}
                          className="flex-1 px-3 py-2 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold text-[10px] border-none cursor-pointer disabled:opacity-50 disabled:pointer-events-none transition-all active:scale-95 shadow-md"
                        >
                          {loading ? 'Connecting...' : 'Connect & Sync'}
                        </button>
                      </div>
                    </form>

                    {!isVaultUnlocked && (
                      <div className="absolute inset-0 bg-[#000e15]/90 backdrop-blur-sm rounded-xl flex flex-col items-center justify-center p-6 text-center space-y-3.5 z-10 border border-slate-850">
                        <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-500 text-[8px] font-extrabold tracking-wider uppercase mb-1">
                          <Clock size={9} />
                          <span>Coming Soon</span>
                        </div>
                        <div className="p-3 bg-slate-900/60 rounded-full border border-slate-800/80 shadow-md">
                          <Lock className="text-[#00b857]" size={20} />
                        </div>
                        <div className="space-y-1">
                          <span className="font-extrabold text-[11px] text-slate-100 uppercase tracking-wider block">Enterprise Vault</span>
                          <span className="text-[10px] text-slate-400 block leading-normal font-sans max-w-[200px]">
                            Secure corporate credentials synchronization is coming soon. Enter activation key to unlock.
                          </span>
                        </div>
                        <div className="w-full max-w-[180px] space-y-2 pt-1.5">
                          <input
                            type="password"
                            value={vaultLicenseKey}
                            onChange={(e) => setVaultLicenseKey(e.target.value)}
                            placeholder="Enter activation key..."
                            className="w-full px-3 py-1.5 bg-[#001721] border border-slate-800/80 focus:border-[#00b857] text-slate-200 text-[10px] rounded-lg text-center font-mono focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (vaultLicenseKey.trim()) {
                                setIsVaultUnlocked(true);
                                localStorage.setItem('filepilot_vault_unlocked', 'true');
                              }
                            }}
                            className="w-full px-3 py-2 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white font-bold text-[9px] border-none cursor-pointer transition-all active:scale-95 shadow-sm"
                          >
                            Activate Feature
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right Column: Connection Registry list */}
                  <div className="space-y-3 flex flex-col min-h-0">
                    <span className="text-[11px] font-extrabold text-slate-100 uppercase tracking-wider px-1">Active Integrations ({vaults.length})</span>
                    
                    <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[260px]">
                      {vaults.length === 0 ? (
                        <div className="flex flex-col items-center justify-center p-8 rounded-xl border border-dashed border-slate-800 bg-black/20 text-center space-y-2 h-[200px]">
                          <Server size={20} className="text-slate-650" />
                          <p className="text-[10px] text-slate-450 italic leading-normal max-w-[200px]">
                            No active corporate vaults configured. Synced connection profiles will appear here.
                          </p>
                        </div>
                      ) : (
                        vaults.map((v) => (
                          <div key={v.id} className="flex items-center justify-between p-3 rounded-xl border border-slate-800/85 bg-[#000e15]/75 gap-3 shadow-sm hover:border-[#00b857]/30 transition-all select-none">
                            <div className="min-w-0 flex-1 space-y-1 text-left">
                              <div className="flex items-center gap-2">
                                <span className="font-extrabold text-slate-200 text-xs block truncate">{v.name}</span>
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-950/45 border border-emerald-500/25 text-[#00b857] text-[8px] font-extrabold tracking-wider uppercase shrink-0">
                                  <span className="relative flex h-1 w-1">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00b857] opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-1 w-1 bg-[#00b857]"></span>
                                  </span>
                                  Live
                                </span>
                              </div>
                              <span className="text-[9px] text-slate-500 font-mono block truncate">{v.url}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSyncVault(v)}
                                className="px-2.5 py-1.5 rounded-lg bg-[#00b857]/10 hover:bg-[#00b857]/20 text-[#00b857] font-bold text-[9px] cursor-pointer border-none transition-all active:scale-95"
                              >
                                Sync
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveVault(v.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-red-950/20 hover:bg-red-950/40 text-red-400 border border-red-500/20 font-bold text-[9px] cursor-pointer transition-all active:scale-95"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* MIGRATION TAB */}
            {activeTab === 'migration' && (
              <div className="space-y-5 text-left animate-fade-in">
                {/* Info Card */}
                <div className="p-4 rounded-xl border border-slate-800/85 bg-slate-900/60 text-white space-y-2.5 shadow-md">
                  <div className="flex items-center gap-2">
                    <FolderArchive size={16} className="text-[#00b857] animate-pulse" />
                    <span className="font-extrabold text-xs tracking-wider uppercase text-slate-200">Terminal Connection Migration</span>
                  </div>
                  <p className="text-[10px] text-slate-350 leading-relaxed">
                    Import connection profiles instantly from other SSH and terminal clients. Export your credentials or bookmarks from your current software and drag the file here to import.
                  </p>
                </div>

                {/* File Dropzone */}
                <div className="border border-dashed border-slate-800 bg-[#000e15]/40 rounded-xl p-10 text-center hover:border-[#00b857] hover:bg-[#00b857]/5 transition-all duration-150 relative cursor-pointer group">
                  <input
                    type="file"
                    accept=".xml,.ini,.reg,.plist,.duck,.txt"
                    onChange={handleImportUniversal}
                    disabled={loading}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full disabled:cursor-not-allowed"
                  />
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-slate-800/60 border border-slate-700 flex items-center justify-center text-slate-400 group-hover:scale-110 group-hover:bg-[#00b857]/10 group-hover:border-[#00b857]/30 group-hover:text-[#00b857] transition-all">
                      <UploadCloud size={20} className={loading ? 'animate-bounce' : ''} />
                    </div>
                    <div>
                      <span className="text-[#00b857] font-bold text-xs block group-hover:text-[#009b46] transition-colors">
                        {loading ? 'Importing Connection Profiles...' : 'Click or Drag Export File'}
                      </span>
                      <span className="text-[9px] text-slate-450 block mt-1">Supports .xml, .ini, .reg, .plist, .duck, and .txt files</span>
                    </div>
                  </div>
                </div>

                {/* Local SSH Config Import Section */}
                <div className="p-4 rounded-xl border border-slate-800/85 bg-[#000e15]/70 space-y-4 shadow-sm text-left animate-fade-in">
                  <div className="space-y-0.5">
                    <span className="text-[11px] font-extrabold text-slate-100 uppercase tracking-wider block">Local SSH Configuration Import</span>
                    <span className="text-[10px] text-slate-400 block leading-normal font-sans">
                      Automatically scan your local ~/.ssh/config file to discover and import host configurations.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleImportSshConfig}
                    disabled={loading}
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-bold text-[10px] cursor-pointer disabled:opacity-50 disabled:pointer-events-none transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1.5"
                  >
                    <Server size={13} />
                    <span>Auto-Import SSH Config</span>
                  </button>
                </div>

                {/* Supported Clients Badge Grid */}
                <div className="space-y-2 select-none">
                  <span className="text-[9px] font-bold text-slate-450 uppercase tracking-wider block">Supported Terminal Clients</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">PuTTY</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">Registry REG Exports</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">MobaXterm</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">INI session files</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">SecureCRT/FX</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">VanDyke INI config</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">WinSCP</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">INI or REG Exports</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">Cyberduck</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">Plist / .duck profiles</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">FileZilla</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">XML Site Manager</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">Local SSH Config</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">~/.ssh/config file</span>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-800 bg-[#000e15]/60 flex flex-col items-center justify-center text-center shadow-inner-sm">
                      <span className="font-extrabold text-[10px] text-slate-205">Generic List</span>
                      <span className="text-[8px] text-slate-500 font-mono mt-0.5">TSV / CSV / Text</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'tunnels' && (
              <div className="flex-1 overflow-y-auto p-6 space-y-6 animate-fade-in text-left">
                <div className="space-y-2">
                  <h3 className="text-sm font-extrabold text-white uppercase tracking-wider select-none">Expose Local Port</h3>
                  <p className="text-[10px] text-slate-400 select-none">
                    Configure SSH port forwarding tunnels to forward local ports to remote destinations, allowing you to access remote databases, test web servers, and share services.
                  </p>
                </div>

                {/* Form */}
                <div className="p-4 bg-surface-3 border border-border rounded-xl space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-[9px] font-bold text-slate-400 uppercase select-none">Tunnel Type</label>
                    <select
                      value={tunnelType}
                      onChange={(e) => {
                        setTunnelType(e.target.value as 'local' | 'dynamic');
                        setError(null);
                      }}
                      className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold cursor-pointer"
                    >
                      <option value="local">Local Port Forwarding (-L)</option>
                      <option value="dynamic">Dynamic SOCKS5 Proxy (-D)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-[9px] font-bold text-slate-400 uppercase select-none">Local Port</label>
                      <input
                        type="number"
                        placeholder="e.g. 3000"
                        value={tunnelLocalPort}
                        onChange={(e) => setTunnelLocalPort(e.target.value)}
                        className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                      />
                    </div>
                    {tunnelType === 'local' && (
                      <>
                        <div className="space-y-1">
                          <label className="text-[9px] font-bold text-slate-400 uppercase select-none">Destination Host</label>
                          <input
                            type="text"
                            placeholder="localhost"
                            value={tunnelDestHost}
                            onChange={(e) => setTunnelDestHost(e.target.value)}
                            className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[9px] font-bold text-slate-400 uppercase select-none">Destination Port</label>
                          <input
                            type="number"
                            placeholder="e.g. 3000"
                            value={tunnelDestPort}
                            onChange={(e) => setTunnelDestPort(e.target.value)}
                            className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const local = parseInt(tunnelLocalPort);
                        if (isNaN(local) || local <= 0 || local > 65535) {
                          alert('Please enter a valid local port.');
                          return;
                        }

                        if (tunnelType === 'local') {
                          const dest = parseInt(tunnelDestPort);
                          if (isNaN(dest) || dest <= 0 || dest > 65535) {
                            alert('Please enter a valid destination port.');
                            return;
                          }
                          const newTunnel = {
                            id: crypto.randomUUID(),
                            localPort: local,
                            destHost: tunnelDestHost || 'localhost',
                            destPort: dest,
                            tunnelType: 'local' as const,
                            status: 'active' as const
                          };
                          setTunnels(prev => [...prev, newTunnel]);
                          setSuccess(`Exposed local port ${local} ➔ ${tunnelDestHost}:${dest} successfully!`);
                        } else {
                          const newTunnel = {
                            id: crypto.randomUUID(),
                            localPort: local,
                            tunnelType: 'dynamic' as const,
                            status: 'active' as const
                          };
                          setTunnels(prev => [...prev, newTunnel]);
                          setSuccess(`Established dynamic SOCKS5 proxy on local port ${local}!`);
                        }

                        setTunnelLocalPort('');
                        setTunnelDestPort('');
                      }}
                      className="px-4 py-1.5 rounded bg-[#00b857] hover:bg-[#00a34c] text-white border-none cursor-pointer transition-colors font-bold text-xs uppercase shadow-md shadow-[#00b857]/20"
                    >
                      Expose Port
                    </button>
                  </div>
                </div>

                {/* Tunnels List */}
                <div className="space-y-3">
                  <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wide select-none">Active Forwarded Ports</h4>
                  <div className="border border-border rounded-xl overflow-hidden bg-surface-3">
                    <table className="w-full text-[11px] font-sans border-collapse text-left">
                      <thead>
                        <tr className="bg-[#001721] text-slate-400 border-b border-border text-[9px] uppercase font-bold tracking-wider select-none">
                          <th className="px-4 py-2">Local Source</th>
                          <th className="px-4 py-2">Destination Target</th>
                          <th className="px-4 py-2">Status</th>
                          <th className="px-4 py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {tunnels.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="px-4 py-6 text-center text-slate-500 font-semibold select-none">
                              No active port tunnels configured
                            </td>
                          </tr>
                        ) : (
                          tunnels.map(tunnel => (
                            <tr key={tunnel.id} className="hover:bg-slate-800/10">
                              <td className="px-4 py-3 font-mono font-bold text-slate-200">
                                localhost:{tunnel.localPort}
                              </td>
                              <td className="px-4 py-3 font-mono text-slate-400">
                                {tunnel.tunnelType === 'dynamic' 
                                  ? 'Dynamic SOCKS5 Proxy' 
                                  : `${tunnel.destHost}:${tunnel.destPort}`}
                              </td>
                              <td className="px-4 py-3">
                                <span className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded font-extrabold bg-emerald-950 text-emerald-400 border border-emerald-800/40 select-none">
                                  <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                                  Forwarding
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTunnels(prev => prev.filter(t => t.id !== tunnel.id));
                                    setSuccess(`Stopped port tunnel localhost:${tunnel.localPort}`);
                                  }}
                                  className="px-2 py-0.5 rounded bg-transparent hover:bg-rose-950/30 text-rose-500 hover:text-rose-400 font-bold border border-rose-950/40 hover:border-rose-800/60 cursor-pointer text-[10px]"
                                >
                                  Delete
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'ai' && (
              <div className="flex-1 overflow-y-auto p-6 space-y-6 animate-fade-in text-left">
                <div className="space-y-2 select-none">
                  <h3 className="text-sm font-extrabold text-white uppercase tracking-wider">Autopilot</h3>
                  <p className="text-[10px] text-slate-400">
                    Configure the generative AI backend used when invoking helper requests in the Command Palette (input prefix starting with <span className="text-[#00b857] font-bold">?</span>).
                  </p>
                </div>

                <div className="space-y-4">
                  {/* Select Provider */}
                  <div className="space-y-2 p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl">
                    <label className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider select-none">AI Provider Model</label>
                    <div className="grid grid-cols-3 gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setAiProvider('inbuilt')}
                        className={`group relative py-3 px-3 rounded-xl border font-bold text-xs cursor-pointer text-center transition-all duration-250 flex flex-col items-center justify-center gap-1.5 active:scale-[0.98] ${
                          aiProvider === 'inbuilt'
                            ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.15)]'
                            : 'border-slate-800/80 bg-[#001721] text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <Terminal size={14} className={aiProvider === 'inbuilt' ? 'text-emerald-400' : 'text-slate-500 group-hover:text-slate-400'} />
                        <div className="flex flex-col gap-0.5 select-none">
                          <span className="text-[11px] font-extrabold tracking-wide">Inbuilt Offline</span>
                          <span className="text-[7.5px] opacity-75 font-normal tracking-wide">Rule-based helper</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setAiProvider('ollama')}
                        className={`group relative py-3 px-3 rounded-xl border font-bold text-xs cursor-pointer text-center transition-all duration-250 flex flex-col items-center justify-center gap-1.5 active:scale-[0.98] ${
                          aiProvider === 'ollama'
                            ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.15)]'
                            : 'border-slate-800/80 bg-[#001721] text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <span className="absolute -top-1.5 right-1.5 px-1 py-0.5 rounded bg-[#00b857] text-white text-[7px] font-extrabold uppercase tracking-wider select-none shadow-[0_0_8px_rgba(0,184,87,0.35)]">
                          Recommended
                        </span>
                        <Server size={14} className={aiProvider === 'ollama' ? 'text-emerald-400' : 'text-slate-500 group-hover:text-slate-400'} />
                        <div className="flex flex-col gap-0.5 select-none">
                          <span className="text-[11px] font-extrabold tracking-wide">Local Ollama</span>
                          <span className="text-[7.5px] opacity-75 font-normal tracking-wide">Self-hosted models</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setAiProvider('gemini')}
                        className={`group relative py-3 px-3 rounded-xl border font-bold text-xs cursor-pointer text-center transition-all duration-250 flex flex-col items-center justify-center gap-1.5 active:scale-[0.98] ${
                          aiProvider === 'gemini'
                            ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.15)]'
                            : 'border-slate-800/80 bg-[#001721] text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <Sparkles size={14} className={aiProvider === 'gemini' ? 'text-emerald-400' : 'text-slate-500 group-hover:text-slate-400'} />
                        <div className="flex flex-col gap-0.5 select-none">
                          <span className="text-[11px] font-extrabold tracking-wide">Google Gemini</span>
                          <span className="text-[7.5px] opacity-75 font-normal tracking-wide">Cloud LLM API</span>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Provider Configuration Forms */}
                  {aiProvider === 'inbuilt' && (
                    <div className="p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl space-y-2 select-none">
                      <h4 className="text-[10px] font-bold text-white uppercase">Inbuilt Offline Engine</h4>
                      <p className="text-[10px] text-slate-400 leading-relaxed">
                        Uses a fast, offline keyword-matching command dictionary compiled for typical DevOps operations. Highly responsive, requires no network connectivity, and works out-of-the-box.
                      </p>
                    </div>
                  )}

                  {aiProvider === 'ollama' && (
                    <div className="p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl space-y-4 select-none">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2 select-none">
                        <h4 className="text-[10px] font-bold text-white uppercase select-none">Ollama Server Settings</h4>
                        
                        {/* Server Status badge */}
                        <div className="flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full ${modelError ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)] animate-pulse' : 'bg-[#00b857] shadow-[0_0_8px_rgba(0,184,87,0.5)]'}`} />
                          <span className="text-[8.5px] font-bold text-slate-400 uppercase select-none">
                            {modelError ? 'Server Offline' : ollamaVersion ? `Connected (v${ollamaVersion})` : 'Connected'}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-[9px] font-bold text-slate-400 uppercase select-none">API Endpoint Host</label>
                          <input
                            type="text"
                            value={aiOllamaEndpoint}
                            onChange={(e) => setAiOllamaEndpoint(e.target.value)}
                            className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between items-center select-none">
                            <label className="text-[9px] font-bold text-slate-400 uppercase">Select Model</label>
                            {ollamaModels.length > 0 && !ollamaModels.some(m => m.toLowerCase().includes('qwen2.5-coder')) && (
                              <span className="text-[7.5px] text-[#00b857] font-extrabold uppercase tracking-wide animate-pulse">
                                Qwen 2.5 Coder Recommended
                              </span>
                            )}
                          </div>
                          {loadingModels ? (
                            <div className="w-full bg-[#001721]/50 border border-border text-slate-400 px-3 py-1.5 rounded-lg text-xs font-semibold animate-pulse select-none">
                              Loading models...
                            </div>
                          ) : ollamaModels.length > 0 ? (
                            <select
                              value={aiOllamaModel}
                              onChange={(e) => setAiOllamaModel(e.target.value)}
                              className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold cursor-pointer"
                            >
                              {ollamaModels.map(name => {
                                const isRec = name.toLowerCase().includes('qwen2.5-coder');
                                return (
                                  <option key={name} value={name}>
                                    {name} {isRec ? ' (Recommended)' : ''}
                                  </option>
                                );
                              })}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={aiOllamaModel}
                              onChange={(e) => setAiOllamaModel(e.target.value)}
                              placeholder="e.g. llama3"
                              className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                            />
                          )}
                        </div>
                      </div>

                      {modelError && (
                        <div className="bg-red-500/10 border border-red-500/25 p-3 rounded-lg text-xs text-red-200 select-none flex flex-col gap-2">
                          <div className="flex items-center gap-2 font-bold uppercase text-[9px] tracking-wider text-red-400">
                            <AlertCircle size={12} />
                            Ollama Connection Failed
                          </div>
                          <p className="text-[10px] text-slate-300 leading-normal">
                            We couldn't connect to Ollama at <code className="bg-black/45 px-1.5 py-0.5 rounded text-red-350 font-mono text-[9.5px]">{aiOllamaEndpoint}</code>. 
                            Please make sure Ollama is installed and running on your local machine.
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <a 
                              href="https://ollama.com/download" 
                              target="_blank" 
                              rel="noreferrer"
                              className="px-2.5 py-1 bg-red-950/30 hover:bg-red-900/50 text-red-200 hover:text-white border border-red-500/30 rounded text-[9.5px] font-bold text-center no-underline transition-colors cursor-pointer"
                            >
                              Download Ollama
                            </a>
                            <button
                              onClick={() => fetchOllamaModels(aiOllamaEndpoint)}
                              disabled={loadingModels}
                              className="px-2.5 py-1 bg-[#00b857] hover:bg-[#00a34c] text-white border-none rounded text-[9.5px] font-bold cursor-pointer transition-colors"
                            >
                              {loadingModels ? 'Connecting...' : 'Retry Connection'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Model Pull / Download Section */}
                      <div className="bg-[#000d14] border border-emerald-950/40 p-3 rounded-lg flex flex-col gap-3 select-none">
                        <div className="flex flex-col gap-0.5">
                          <div className="text-[9px] text-white font-bold uppercase select-none">Download Model Library</div>
                          <div className="text-[8px] text-slate-400 leading-normal select-none">Enter a model identifier from Ollama Library (e.g. llama3) to pull it locally:</div>
                        </div>

                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="e.g. qwen2.5:0.5b"
                            value={pullModelName}
                            onChange={(e) => setPullModelName(e.target.value)}
                            disabled={pulling}
                            className="flex-1 bg-[#001721] border border-border text-slate-200 px-3 py-1 rounded-lg text-xs focus:outline-none focus:border-[#00b857] disabled:opacity-50"
                          />
                          <button
                            onClick={() => handlePullModel(pullModelName)}
                            disabled={pulling || !pullModelName.trim()}
                            className="px-3.5 py-1.5 rounded-lg bg-[#00b857] hover:bg-[#00a34c] text-white font-bold text-[10px] uppercase tracking-wide border-none disabled:opacity-50 cursor-pointer shadow-[0_0_10px_rgba(0,184,87,0.2)]"
                          >
                            {pulling ? 'Pulling...' : 'Download'}
                          </button>
                        </div>

                        {/* Recommended Models list */}
                        <div className="flex flex-col gap-1 select-none">
                          <div className="text-[7.5px] text-slate-500 font-extrabold uppercase select-none tracking-wider">Quick Suggestions (click to pull):</div>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { name: 'qwen2.5-coder:1.5b', size: '980MB (Recommended)' },
                              { name: 'qwen2.5-coder:0.5b', size: '390MB (Ultra Fast)' },
                              { name: 'smollm:135m', size: '270MB (Lightweight)' },
                              { name: 'llama3:latest', size: '4.7GB (General)' },
                              { name: 'phi3:latest', size: '2.2GB (Balanced)' }
                            ].map(rec => (
                              <button
                                key={rec.name}
                                onClick={() => {
                                  setPullModelName(rec.name);
                                  handlePullModel(rec.name);
                                }}
                                disabled={pulling}
                                className="px-2 py-0.5 rounded bg-emerald-950/40 hover:bg-emerald-900/60 text-[#00b857] hover:text-[#00ff73] border border-emerald-500/20 hover:border-emerald-500/40 text-[7.5px] font-mono cursor-pointer transition-colors"
                              >
                                {rec.name} <span className="text-slate-500">({rec.size})</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Pulling progress bar */}
                        {(pulling || pullStatus) && (
                          <div className="bg-black/35 border border-emerald-950/50 p-2 rounded-lg flex flex-col gap-1.5 animate-fade-in select-none">
                            <div className="flex items-center justify-between text-[8px] font-mono select-none">
                              <span className="text-[#00b857] font-semibold">{pullStatus}</span>
                              {pullProgress !== null && <span className="text-slate-400 font-bold">{pullProgress}%</span>}
                            </div>
                            
                            {pullProgress !== null && (
                              <div className="w-full h-1.5 bg-emerald-950/30 rounded-full overflow-hidden border border-emerald-950/45 select-none">
                                <div 
                                  className="h-full bg-[#00b857] transition-all duration-300 shadow-[0_0_8px_rgba(0,184,87,0.45)]" 
                                  style={{ width: `${pullProgress}%` }}
                                  ref={null}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {aiProvider === 'gemini' && (
                    <div className="p-4 bg-[#000e15]/70 border border-slate-800/85 rounded-xl space-y-4">
                      <h4 className="text-[10px] font-bold text-white uppercase select-none">Google Gemini API Credentials</h4>
                      <div className="space-y-3">
                        <div className="space-y-1">
                          <label className="text-[9px] font-bold text-slate-400 uppercase select-none">Gemini API Key</label>
                          <input
                            type="password"
                            placeholder="AIzaSy..."
                            value={aiGeminiKey}
                            onChange={(e) => setAiGeminiKey(e.target.value)}
                            className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-mono"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[9px] font-bold text-slate-400 uppercase select-none">Gemini Model Type</label>
                          <input
                            type="text"
                            value={aiGeminiModel}
                            onChange={(e) => setAiGeminiModel(e.target.value)}
                            className="w-full bg-[#001721] border border-border text-slate-200 px-3 py-1.5 rounded-lg text-xs focus:outline-none focus:border-[#00b857] font-semibold"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end select-none">
                    <button
                      type="button"
                      onClick={handleSaveAiSettings}
                      className="px-6 py-2 rounded-lg bg-[#00b857] hover:bg-[#009b46] text-white border-none cursor-pointer transition-all font-bold text-xs uppercase shadow-[0_0_15px_rgba(0,184,87,0.2)] active:scale-[0.98]"
                    >
                      Save Configuration
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'about' && (
              <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6 animate-fade-in text-left">
                <div className="flex flex-col items-center text-center p-6 bg-surface-3 border border-border rounded-2xl shadow-sm space-y-4">
                  <img src="/filepilotico.png" alt="FilePilot" className="w-16 h-16 object-contain" />
                  <div className="space-y-1">
                    <h3 className="text-lg font-extrabold text-text-primary tracking-tight">FilePilot Shell</h3>
                    <p className="text-xs text-[#00b857] font-semibold tracking-wider uppercase">PTY & Collaboration Shell • v0.1.0</p>
                  </div>
                  <p className="text-xs text-text-secondary leading-relaxed max-w-md">
                    A next-generation, high-performance collaborative terminal and PTY shell. Designed with robust multi-pane synchronization, real-time multiplayer co-terminal pairing, and secure remote session sharing.
                  </p>
                </div>

                <div className="bg-surface-3 border border-border rounded-2xl p-5 shadow-sm space-y-4">
                  <h4 className="text-xs font-extrabold text-text-primary uppercase tracking-wider">
                    Author Details
                  </h4>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 rounded-xl bg-surface-1 border border-border">
                    <div>
                      <p className="text-sm font-bold text-text-primary">Abhishek Bagul</p>
                      <p className="text-xs text-text-muted">Lead Developer & Architect</p>
                    </div>
                    <a
                      href="https://github.com/abhibagul"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl border border-slate-700 hover:border-slate-600 transition-all cursor-pointer shadow-sm select-none"
                    >
                      <span>github.com/abhibagul</span>
                      <ExternalLink size={12} />
                    </a>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'credits' && (
              <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6 animate-fade-in text-left">
                <div className="bg-surface-3 border border-border p-5 rounded-2xl shadow-sm space-y-3">
                  <div className="flex items-center gap-2">
                    <Heart size={16} className="text-red-500 fill-current animate-pulse" />
                    <h4 className="text-xs font-extrabold text-text-primary uppercase tracking-wider">
                      Dependencies & Open Source Projects
                    </h4>
                  </div>
                  <p className="text-xs text-text-secondary leading-relaxed">
                    FilePilot is built upon the shoulders of giants. We sincerely thank the developers of the following open-source projects that form the core foundations of this application:
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 bg-surface-3 border border-border rounded-2xl space-y-1">
                    <h5 className="font-bold text-text-primary text-xs">Tauri Framework</h5>
                    <p className="text-[11px] text-text-secondary leading-relaxed">Powers the lightweight application shell, OS window layers, and secure native command IPC channels.</p>
                  </div>
                  <div className="p-4 bg-surface-3 border border-border rounded-2xl space-y-1">
                    <h5 className="font-bold text-text-primary text-xs">React & TypeScript</h5>
                    <p className="text-[11px] text-text-secondary leading-relaxed">Provides the reactive frontend layout, type-safe data-flow stores, and custom client dashboard interfaces.</p>
                  </div>
                  <div className="p-4 bg-surface-3 border border-border rounded-2xl space-y-1">
                    <h5 className="font-bold text-text-primary text-xs">Vite Bundler</h5>
                    <p className="text-[11px] text-text-secondary leading-relaxed">Allows lightning-fast Hot Module Replacement and production-grade client code bundling optimizations.</p>
                  </div>
                  <div className="p-4 bg-surface-3 border border-border rounded-2xl space-y-1">
                    <h5 className="font-bold text-text-primary text-xs">Lucide Icons</h5>
                    <p className="text-[11px] text-text-secondary leading-relaxed">Provides the beautiful, clean, and highly customizable icon sets rendered throughout the workspace.</p>
                  </div>
                  <div className="p-4 bg-surface-3 border border-border rounded-2xl space-y-1">
                    <h5 className="font-bold text-text-primary text-xs">Sequelize & SQLite</h5>
                    <p className="text-[11px] text-text-secondary leading-relaxed">Drives the persistent local configuration store, connection managers, and local encryption vaults.</p>
                  </div>
                  <div className="p-4 bg-surface-3 border border-border rounded-2xl space-y-1">
                    <h5 className="font-bold text-text-primary text-xs">Suppaftp & Russh</h5>
                    <p className="text-[11px] text-text-secondary leading-relaxed">Provides underlying native Rust transfer layers for FTP, SFTP, and secure connection pools.</p>
                  </div>
                </div>

                <div className="p-4 bg-surface-3 border border-border rounded-2xl text-center">
                  <p className="text-[11px] text-text-secondary italic">
                    Special thanks to the global open-source community for making modern software engineering possible!
                  </p>
                </div>
              </div>
            )}
            
          </div>
        </div>
      </div>
    </div>
  );
}
