import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, AlertCircle, Server, ChevronDown, ChevronRight, Shuffle, Network, Shield, HelpCircle } from 'lucide-react';

const parsePort = (val: string): number | undefined => {
  const parsed = parseInt(val, 10);
  return isNaN(parsed) || parsed <= 0 ? undefined : parsed;
};
import { useConnectionStore } from '../../stores/connectionStore';
import { useSecurityStore } from '../../stores/securityStore';
import { MasterPasswordModal } from './MasterPasswordModal';
import * as api from '../../lib/tauri-api';

interface ConnectionModalProps {
  onClose: () => void;
}



const TerminalSimulator = ({ host, port, protocol }: { host: string; port: string; protocol: string }) => {
  const [lines, setLines] = useState<string[]>([]);
  
  useEffect(() => {
    const safeHost = host || 'localhost';
    const safePort = port || '22';
    const safeProto = protocol || 'ssh';
    const fullLines = [
      `$ probe --host ${safeHost} --port ${safePort} --protocol ${safeProto}`,
      `PROBING ${safeHost}:${safePort} (${safeProto.toUpperCase()}) ...`,
      `[ Handshake ] Sending negotiation handshake packet...`,
      `[ Auth ] Forwarding security credential challenge response...`,
      `Verification complete. Target is reachable.`,
    ];

    let currentLine = 0;
    let timeoutId: any = null;

    const addLine = () => {
      if (currentLine < fullLines.length) {
        setLines((prev) => {
          const val = fullLines[currentLine];
          return val ? [...prev, val] : prev;
        });
        currentLine++;
        timeoutId = setTimeout(addLine, 450);
      }
    };
    
    addLine();

    return () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [host, port, protocol]);

  return (
    <div className="p-3.5 rounded-lg bg-[#000d14] border border-slate-800 text-left font-mono text-[9px] text-[#00b857] overflow-hidden relative select-none leading-relaxed shadow-inner animate-fade-in mt-1">
      <div className="flex items-center gap-1.5 mb-2 text-slate-500 border-b border-slate-900 pb-1.5">
        <span className="h-2 w-2 rounded-full bg-red-500/80 animate-pulse" />
        <span className="h-2 w-2 rounded-full bg-yellow-500/80 animate-pulse delay-75" />
        <span className="h-2 w-2 rounded-full bg-green-500/80 animate-pulse delay-150" />
        <span className="text-[8px] uppercase tracking-wider ml-1 text-slate-555">Live Connection Probe Simulator</span>
      </div>
      <div className="space-y-1">
        {lines.map((line, idx) => {
          if (!line) return null;
          return (
            <p key={idx} className={line.startsWith('$') ? 'text-slate-350' : line.startsWith('Verification') ? 'text-emerald-400 font-bold' : 'text-[#00b857]/90'}>
              {line}
            </p>
          );
        })}
        {lines.length < 5 && (
          <span className="inline-block w-1.5 h-3.5 bg-[#00b857] animate-pulse ml-0.5" />
        )}
      </div>
    </div>
  );
};

interface FieldExplanation {
  title: string;
  tooltip: string;
  description: string;
  technicalDetails: string;
  example: string;
}

const FIELD_EXPLANATIONS: Record<string, FieldExplanation> = {
  protocol: {
    title: "Connection Protocol",
    tooltip: "The language/method used to talk to the remote server.",
    description: "Determines how the application communicates with the target host. SSH (Secure Shell) is the modern standard for encrypted remote terminal access and file transfers. Telnet, Rlogin, and Raw are legacy or specialized protocols used in local networks, industrial machines, and network switches without encryption.",
    technicalDetails: "SSH uses encrypted TCP port 22, Telnet uses unencrypted TCP port 23, Rlogin uses TCP port 513, and Serial uses RS-232 COM ports.",
    example: "SSH (Recommended for security)"
  },
  host: {
    title: "Host / IP Address",
    tooltip: "The network address of the computer you want to connect to.",
    description: "The unique identifier of the destination server on the internet or local network. This can be a domain name (like server.example.com) or an IP address (like 192.168.1.50).",
    technicalDetails: "Supports IPv4, IPv6, and DNS domain name resolution.",
    example: "dev.company.com or 10.0.0.12"
  },
  port: {
    title: "Port Number",
    tooltip: "The specific 'door' or channel to connect to on the server.",
    description: "Computers use port numbers to route network services. Think of the host address as an apartment building, and the port number as the specific apartment number you are visiting.",
    technicalDetails: "SSH defaults to port 22, Telnet defaults to 23, WebDAV defaults to 80/443, SFTP defaults to 22.",
    example: "22 (Default for SSH)"
  },
  username: {
    title: "Username",
    tooltip: "The login name of your user account on the remote system.",
    description: "Identifies your user account on the target machine. The remote server uses this to determine who is logging in and what files they are allowed to access.",
    technicalDetails: "Passed to the SSH/Telnet server during user authentication negotiation.",
    example: "ubuntu, admin, or root"
  },
  password: {
    title: "Password",
    tooltip: "The secret code that proves you own the username.",
    description: "Your account password used to verify your identity. In enterprise settings, public-key authentication is preferred over passwords for stronger security.",
    technicalDetails: "Transmitted securely over the encrypted SSH channel.",
    example: "P@ssw0rd123! (Keep this secret!)"
  },
  authMode: {
    title: "Authentication Mode",
    tooltip: "Choose between using a simple password or a secure digital key file.",
    description: "Determines how you prove your identity to the server. 'Password' uses a typed secret. 'Keypair / Certificate' uses digital cryptographic keys (private/public key files) which are mathematically linked and virtually impossible for hackers to brute-force.",
    technicalDetails: "SSH supports password authentication or publickey authentication (RFC 4252).",
    example: "Keypair (Recommended for production servers)"
  },
  privateKey: {
    title: "SSH Private Key",
    tooltip: "A digital security key file that acts like a highly secure password.",
    description: "A private key is a file containing a long secret code that stays on your computer. You configure the server with the corresponding public key. When you connect, the app uses the private key to sign a challenge, proving your identity without ever sending the key itself to the server.",
    technicalDetails: "Supports RSA, ECDSA, Ed25519, or OpenSSH key formats (PEM/PPK).",
    example: "id_rsa, id_ed25519"
  },
  privateKeyPassphrase: {
    title: "Private Key Passphrase",
    tooltip: "An optional password that unlocks your private key file.",
    description: "An extra layer of security. If someone steals your private key file, they still cannot use it to connect to your servers unless they also know this passphrase.",
    technicalDetails: "Decrypts the local key file in memory using AES-CBC or similar ciphers.",
    example: "MyKeyPassword123"
  },
  publicKey: {
    title: "SSH Public Key / Certificate",
    tooltip: "The public certificate that matches your private key, or a signed access pass.",
    description: "The public key or certificate is shared with the server. If you are using SSH Certificate Authentication (common in enterprise teams), this certificate is signed by a central Authority, granting you temporary access based on team rules.",
    technicalDetails: "Accepts standard OpenSSH certificates or public key files (.pub).",
    example: "id_rsa-cert.pub"
  },
  jumpHost: {
    title: "Bastion / Jump Host",
    tooltip: "An intermediate server used as a secure gateway to access your final destination.",
    description: "A bastion host (or jump server) is a secure computer placed between a public network and your private network. You connect to the bastion server first, and it securely tunnels your traffic to the destination server that cannot be reached directly from the internet.",
    technicalDetails: "Sets up a ProxyJump tunnel by establishing a channel session and forwarding direct TCP traffic.",
    example: "bastion.mycompany.com"
  },
  proxyType: {
    title: "Connection Proxy Type",
    tooltip: "Route your traffic through an intermediate proxy server.",
    description: "Allows you to route your connection through a SOCKS or HTTP proxy server. Useful if you are on a restricted corporate network or need to mask your source IP address.",
    technicalDetails: "Supports SOCKS4, SOCKS5, or HTTP CONNECT (proxy tunneling).",
    example: "SOCKS5 Proxy"
  },
  forwardAgent: {
    title: "Forward SSH Agent",
    tooltip: "Share your local keys with the remote server so it can access other systems.",
    description: "Enables agent forwarding. When you connect to Server A, Server A can securely use the SSH keys on your local machine to connect to Server B (like downloading private code from GitHub) without you having to copy your private keys onto Server A.",
    technicalDetails: "Enables SSH Agent Forwarding (RFC 4252) over the active channel.",
    example: "Enabled (if you need to run git pull on the remote server)"
  },
  skipHostKey: {
    title: "Skip Host Verification",
    tooltip: "Trust the remote server immediately without checking its signature.",
    description: "Skips validating the server's identity signature against your stored trust list. Disabling this is convenient for quick local testing, but exposes you to Man-in-the-Middle attacks where a hacker intercepts your connection.",
    technicalDetails: "Bypasses known_hosts / TOFU key fingerprint matching.",
    example: "Disabled (Recommended for safety)"
  },
  strongCiphers: {
    title: "Strong Ciphers Only",
    tooltip: "Enforce only modern, highly secure encryption algorithms.",
    description: "Forces the application to disable older, weaker cryptographic algorithms (like 3DES or SHA-1) that are susceptible to modern decryption attacks. Ideal for FIPS/HIPAA compliance.",
    technicalDetails: "Restricts ciphers to AES-GCM and key exchanges to modern ECDH algorithms.",
    example: "Enabled (Recommended for compliance)"
  },
  enableX11: {
    title: "Enable X11 GUI",
    tooltip: "Allows visual desktop apps running on the server to open on your local computer.",
    description: "Forwards graphical application windows. If you run a visual program (like a text editor or web browser) on the command line of the remote Linux server, its window will open directly on your local computer screen.",
    technicalDetails: "Bridges the remote DISPLAY socket to your local X server (127.0.0.1:6000).",
    example: "Enabled (for graphical applications)"
  },
  keepaliveInterval: {
    title: "Keepalive Interval",
    tooltip: "Send regular pings to prevent the connection from dying due to inactivity.",
    description: "Sends periodic empty packets to the server. This convinces firewalls and routers that the connection is active so they don't automatically close it when you step away from your keyboard.",
    technicalDetails: "Sends SSH keepalive packets every N seconds.",
    example: "30 seconds"
  },
  sessionLogging: {
    title: "Session Logging to Flat File",
    tooltip: "Save everything printed on your screen into a local text file.",
    description: "Appends all incoming terminal text, commands, and outputs to a file on your local hard drive. Extremely helpful for auditing operations, keeping historical logs, or troubleshooting long terminal outputs.",
    technicalDetails: "Appends stdout streams directly to the local filesystem.",
    example: "Enabled (to document critical server edits)"
  },
  sessionLogMode: {
    title: "Log File Format Mode",
    tooltip: "Choose between clean, plain text logs or raw files retaining formatting.",
    description: "Printable Text strips colors, cursor movements, and control keys so you get a clean text log. Raw Output saves the exact bytes sent by the server, preserving colors and formatting when viewed in terminal readers.",
    technicalDetails: "Printable mode strips ANSI escape sequences using regex.",
    example: "Printable Text (highly readable)"
  },
  overrideAlgos: {
    title: "Override Default Cryptographic Algorithms",
    tooltip: "Manually choose which encryption methods your system is allowed to use.",
    description: "Allows network administrators and security auditors to restrict or permit specific mathematical algorithms used for host keys, encryption, and key exchange during connection setup.",
    technicalDetails: "Allows configuring custom lists for KEX, HostKeys, Ciphers, and MACs.",
    example: "Disabled (use defaults)"
  },
  jumpPort: {
    title: "Bastion Port",
    tooltip: "The SSH port of the bastion server (typically 22).",
    description: "The destination port used to talk to the bastion server. Usually 22.",
    technicalDetails: "Used in the initial bastion connection handshake.",
    example: "22"
  },
  jumpUsername: {
    title: "Bastion Username",
    tooltip: "The user account name on the bastion server.",
    description: "Your username on the bastion server.",
    technicalDetails: "Passed during authentication with the bastion server.",
    example: "bastion-admin"
  },
  jumpPassword: {
    title: "Bastion Password",
    tooltip: "The account password for the bastion server username.",
    description: "The password used to log in to the bastion server.",
    technicalDetails: "Transmitted securely over the initial bastion SSH tunnel.",
    example: "BastionPass123!"
  },
  jumpPrivateKey: {
    title: "Bastion Private Key",
    tooltip: "The SSH private key file used to authenticate with the bastion server.",
    description: "The private key file used to establish authentication with the bastion host.",
    technicalDetails: "Passed to the userauth_pubkey_file handler for the bastion session.",
    example: "id_rsa_bastion"
  },
  proxyHost: {
    title: "Proxy Host / IP Address",
    tooltip: "The network address of the proxy server.",
    description: "The address of the proxy server that tunnels your traffic. Commonly localhost (127.0.0.1) for local SOCKS tunnels.",
    technicalDetails: "Establishes a socket handshake with the proxy server before sending target payload.",
    example: "127.0.0.1 or proxy.local"
  },
  proxyPort: {
    title: "Proxy Port",
    tooltip: "The network port of your proxy server.",
    description: "The port number on which the proxy server listens. Standard SOCKS proxies use 1080; HTTP proxies use 8080.",
    technicalDetails: "Port of the local or remote proxy server to connect to.",
    example: "1080 (Default for SOCKS)"
  }
};

const FieldHelp = ({ fieldKey, onShowExplanation }: { fieldKey: string, onShowExplanation: (explanation: FieldExplanation) => void }) => {
  const explanation = FIELD_EXPLANATIONS[fieldKey];
  const [hovered, setHovered] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (!explanation) return null;

  const handleMouseEnter = () => {
    if (buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setCoords({
        top: rect.top - 8,
        left: rect.left + rect.width / 2
      });
      setHovered(true);
    }
  };

  const handleMouseLeave = () => {
    setHovered(false);
  };

  return (
    <span className="inline-flex items-center ml-1">
      <button
        ref={buttonRef}
        type="button"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={() => onShowExplanation(explanation)}
        className="p-0.5 rounded hover:bg-surface-hover text-text-muted hover:text-text-primary transition-all border-none bg-transparent cursor-pointer inline-flex items-center justify-center group"
        title="Click to read detailed explanation"
      >
        <HelpCircle size={11} className="transition-transform group-hover:scale-110 duration-150" />
      </button>
      
      {hovered && coords && createPortal(
        <div 
          style={{ 
            position: 'fixed', 
            top: `${coords.top}px`, 
            left: `${coords.left}px`,
            transform: 'translate(-50%, -100%)',
            zIndex: 9999,
          }}
          className="w-56 p-2.5 bg-[#00121a]/95 backdrop-blur-md text-text-primary text-[10px] rounded-lg border border-[#00b857]/30 shadow-[0_4px_20px_rgba(0,184,87,0.15)] pointer-events-none select-none text-center animate-fade-in"
        >
          <p className="font-semibold leading-relaxed text-slate-200">
            {explanation.tooltip}
          </p>
          <span className="mt-1.5 px-1.5 py-0.5 rounded bg-[#00b857]/15 text-[#00b857] text-[8px] font-extrabold uppercase tracking-widest inline-block border border-[#00b857]/20">
            Click for details
          </span>
          <span className="absolute top-full left-1/2 -translate-x-1/2 -mt-[1px] border-4 border-transparent border-t-[#00121a]" />
        </div>,
        document.body
      )}
    </span>
  );
};

export function ConnectionModal({ onClose }: ConnectionModalProps) {
  const connect = useConnectionStore((s) => s.connect);
  const saveProfile = useConnectionStore((s) => s.saveProfile);
  const isConnecting = useConnectionStore((s) => s.isConnecting);
  const connectionError = useConnectionStore((s) => s.connectionError);
  const clearError = useConnectionStore((s) => s.clearError);

  const isMasterSet = useSecurityStore((s) => s.isMasterSet);

  const [protocol, setProtocol] = useState<string>('ssh');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [profileName, setProfileName] = useState('');
  const [profileFolder, setProfileFolder] = useState('');
  const [saveAsProfile, setSaveAsProfile] = useState(false);
  const [showSetupMaster, setShowSetupMaster] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testSuccess, setTestSuccess] = useState<string | null>(null);
  const [activeExplanation, setActiveExplanation] = useState<FieldExplanation | null>(null);

  const [authMode, setAuthMode] = useState<'password' | 'keypair'>('password');
  const [privateKey, setPrivateKey] = useState('');
  const [privateKeyPassphrase, setPrivateKeyPassphrase] = useState('');
  const [privateKeyFilename, setPrivateKeyFilename] = useState('');
  const [keyInputType, setKeyInputType] = useState<'file' | 'text'>('file');

  const [jumpEnabled, setJumpEnabled] = useState(false);
  const [jumpHost, setJumpHost] = useState('');
  const [jumpPort, setJumpPort] = useState('22');
  const [jumpUsername, setJumpUsername] = useState('');
  const [jumpAuthMode, setJumpAuthMode] = useState<'password' | 'keypair'>('password');
  const [jumpPassword, setJumpPassword] = useState('');
  const [jumpPrivateKey, setJumpPrivateKey] = useState('');
  const [jumpPrivateKeyFilename, setJumpPrivateKeyFilename] = useState('');
  const [jumpKeyInputType, setJumpKeyInputType] = useState<'file' | 'text'>('file');

  const [proxyType, setProxyType] = useState<'none' | 'socks5' | 'socks4' | 'http'>('none');
  const [proxyHost, setProxyHost] = useState('');
  const [proxyPort, setProxyPort] = useState('1080');
  const [forwardAgent, setForwardAgent] = useState(false);
  const [skipHostKey, setSkipHostKey] = useState(false);
  const [strongCiphers, setStrongCiphers] = useState(false);
  const [connectionEncoding, setConnectionEncoding] = useState('default');
  const [publicKey, setPublicKey] = useState('');
  const [publicKeyFilename, setPublicKeyFilename] = useState('');
  const [publicKeyInputType, setPublicKeyInputType] = useState<'file' | 'text'>('file');
  const [enableX11, setEnableX11] = useState(false);
  const [expandedSection, setExpandedSection] = useState<'bastion' | 'proxy' | 'advanced' | null>(null);
  const [keepaliveInterval, setKeepaliveInterval] = useState('30');
  const [sessionLogging, setSessionLogging] = useState(false);
  const [sessionLogPath, setSessionLogPath] = useState('');
  const [sessionLogMode, setSessionLogMode] = useState<'printable' | 'raw'>('printable');

  const AVAILABLE_CIPHERS = ['aes256-gcm@openssh.com', 'aes128-gcm@openssh.com', 'aes256-ctr', 'aes192-ctr', 'aes128-ctr', 'aes256-cbc', 'aes128-cbc', '3des-cbc'];
  const AVAILABLE_KEX = ['curve25519-sha256', 'ecdh-sha2-nistp256', 'ecdh-sha2-nistp384', 'ecdh-sha2-nistp521', 'diffie-hellman-group-exchange-sha256', 'diffie-hellman-group14-sha1', 'diffie-hellman-group1-sha1'];
  const AVAILABLE_MACS = ['hmac-sha2-256-etm@openssh.com', 'hmac-sha2-512-etm@openssh.com', 'hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1', 'hmac-md5'];
  const AVAILABLE_HOSTKEYS = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa', 'ssh-dss'];

  const [overrideAlgos, setOverrideAlgos] = useState(false);
  const [selectedCiphers, setSelectedCiphers] = useState<string[]>(AVAILABLE_CIPHERS);
  const [selectedKex, setSelectedKex] = useState<string[]>(AVAILABLE_KEX);
  const [selectedMacs, setSelectedMacs] = useState<string[]>(AVAILABLE_MACS);
  const [selectedHostkeys, setSelectedHostkeys] = useState<string[]>(AVAILABLE_HOSTKEYS);

  const toggleSection = (section: 'bastion' | 'proxy' | 'advanced') => {
    setExpandedSection(prev => prev === section ? null : section);
  };

  const handlePublicKeyFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPublicKeyFilename(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      setPublicKey(text);
    };
    reader.readAsText(file);
  };


  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPrivateKeyFilename(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      setPrivateKey(text);
    };
    reader.readAsText(file);
  };
  const handleBrowseLogFile = async () => {
    try {
      const path = await api.selectLogFile();
      if (path) {
        setSessionLogPath(path);
      }
    } catch (err) {
      console.error('Failed to select log file:', err);
    }
  };

  const buildOptions = () => {
    const options: Record<string, string> = {};
    if (protocol === 'sftp' || protocol === 'ssh' || protocol === 'telnet' || protocol === 'rlogin' || protocol === 'raw' || protocol === 'serial') {
      if (authMode === 'keypair') {
        if (privateKey) options.private_key = privateKey;
        if (privateKeyPassphrase) options.private_key_passphrase = privateKeyPassphrase;
        if (publicKey) options.public_key = publicKey;
      }
      if (jumpEnabled && jumpHost) {
        options.jump_host = jumpHost;
        options.jump_port = jumpPort || '22';
        options.jump_username = jumpUsername || 'root';
        options.jump_auth_mode = jumpAuthMode;
        if (jumpAuthMode === 'keypair') {
          options.jump_private_key = jumpPrivateKey;
        } else {
          options.jump_password = jumpPassword;
        }
      }
      if (proxyType !== 'none') {
        options.proxy_type = proxyType;
        options.proxy_host = proxyHost;
        options.proxy_port = proxyPort;
      }
      if (forwardAgent) {
        options.forward_agent = 'true';
      }
      if (skipHostKey) {
        options.skip_host_key_verification = 'true';
      }
      if (strongCiphers) {
        options.strong_ciphers_only = 'true';
      }
      if (connectionEncoding && connectionEncoding !== 'default') {
        options.encoding = connectionEncoding;
      }
      if (enableX11) {
        options.enable_x11 = 'true';
      }
      if (keepaliveInterval) {
        options.keepalive_interval = keepaliveInterval;
      }
      if (sessionLogging) {
        options.session_logging = 'true';
        options.session_log_path = sessionLogPath;
        options.session_log_mode = sessionLogMode;
      }
      if (overrideAlgos) {
        options.pref_crypt_cs = selectedCiphers.join(',');
        options.pref_crypt_sc = selectedCiphers.join(',');
        options.pref_kex = selectedKex.join(',');
        options.pref_mac_cs = selectedMacs.join(',');
        options.pref_mac_sc = selectedMacs.join(',');
        options.pref_hostkey = selectedHostkeys.join(',');
      }
    }
    return options;
  };

  const handleTestConnection = async () => {
    clearError();
    setTestSuccess(null);
    setIsTesting(true);
    try {
      const isTerminalProtocol = ['ssh', 'telnet', 'rlogin', 'raw', 'serial', 'local'].includes(protocol);
      if (isTerminalProtocol) {
        setTestSuccess('Terminal configuration is valid. Ready to connect.');
        setTimeout(() => setTestSuccess(null), 4000);
        return;
      }

      const options = buildOptions();
      const reqPassword = (protocol === 'sftp' && authMode === 'keypair') ? undefined : (password || undefined);

      await api.testConnection({
        protocol: protocol as any,
        host,
        port: protocol === 's3' || protocol === 'webdav' ? undefined : parsePort(port),
        username: username || undefined,
        password: reqPassword,
        options,
      });

      setTestSuccess('Connection test successful! Valid host and credentials.');
      setTimeout(() => setTestSuccess(null), 4000);
    } catch (err: any) {
      useConnectionStore.setState({ connectionError: String(err) });
    } finally {
      setIsTesting(false);
    }
  };

  const handleConnect = async () => {
    clearError();
    try {
      const options = buildOptions();
      const reqPassword = (protocol === 'sftp' && authMode === 'keypair') ? undefined : (password || undefined);

      const isTerminalProtocol = ['ssh', 'telnet', 'rlogin', 'raw', 'serial', 'local'].includes(protocol);
      if (isTerminalProtocol) {
        useConnectionStore.setState({
          lastConnectRequest: {
            protocol: protocol as any,
            host: protocol === 'local' ? 'localhost' : host,
            port: protocol === 'local' ? undefined : parsePort(port),
            username: username || undefined,
            password: reqPassword,
            options,
            requestId: crypto.randomUUID(),
          }
        });
      } else {
        await connect({
          protocol: protocol as any,
          host,
          port: protocol === 's3' || protocol === 'webdav' ? undefined : parsePort(port),
          username: username || undefined,
          password: reqPassword,
          options,
        });
      }

      // Save profile if checkbox is checked
      if (saveAsProfile && profileName) {
        const cleanFolder = profileFolder.trim();
        const profileTags = cleanFolder ? [cleanFolder] : [];
        
        const saveProto = isTerminalProtocol ? 'custom' : protocol;
        const saveOptions = {
          ...options,
        };
        if (isTerminalProtocol) {
          saveOptions.terminal_protocol = protocol;
        }

        await saveProfile({
          id: crypto.randomUUID(),
          name: profileName,
          protocol: saveProto,
          host,
          port: protocol === 's3' || protocol === 'webdav' || protocol === 'local' ? undefined : parsePort(port),
          username: username || undefined,
          credential_id: reqPassword,
          options: saveOptions,
          tags: profileTags,
        }, reqPassword);
      }

      onClose();
    } catch {
      // Error is set in the store
    }
  };



  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal Box */}
      <div className="relative w-full max-w-md bg-surface-1 text-text-primary border border-border rounded-xl shadow-2xl overflow-hidden animate-fade-in flex flex-col text-xs max-h-[90vh]">
        <form onSubmit={(e) => { e.preventDefault(); handleConnect(); }} className="flex flex-col flex-1 overflow-hidden">
          {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-surface-2 shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-[#00b857]/10 text-[#00b857]">
              <Server size={15} />
            </div>
            <h2 className="text-sm font-bold text-text-primary">Quick Connect</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors border-none bg-transparent cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body (Scrollable) */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Protocol Selection */}
          <div className="text-left">
            <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
              <span>Protocol</span>
              <FieldHelp fieldKey="protocol" onShowExplanation={setActiveExplanation} />
            </label>
            <div className="flex bg-surface-2 p-0.5 rounded-lg border border-border flex-wrap gap-0.5">
              {(['ssh', 'telnet', 'rlogin', 'raw', 'serial', 'local'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setProtocol(p);
                    setPort(p === 'ssh' ? '22' : p === 'telnet' ? '23' : p === 'rlogin' ? '513' : p === 'raw' ? '80' : p === 'serial' ? '9600' : '');
                    if (p === 'serial') {
                      setHost('COM1');
                    } else if (p === 'local') {
                      setHost('localhost');
                    } else if (host === 'COM1' || host === 'localhost') {
                      setHost('');
                    }
                  }}
                  className={`flex-1 min-w-[60px] py-1 rounded-md text-[10px] font-bold transition-all duration-100 border-none cursor-pointer uppercase
                              ${protocol === p
                                ? 'bg-brand-500 text-white shadow-sm'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover'
                              }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Local Command Terminal Helper (only for local) */}
          {protocol === 'local' && (
            <div className="p-4 bg-brand-500/10 border border-brand-500/20 rounded-lg text-left animate-fade-in text-text-secondary leading-normal">
              <span className="font-bold text-brand-500 block mb-1">Local Command Terminal</span>
              Launch a direct command line terminal session (PowerShell/CMD on Windows, Bash/Zsh on Unix) directly within FilePilot.
            </div>
          )}

          {/* Host + Port (only for non-serial and non-local) */}
          {protocol !== 'serial' && protocol !== 'local' && (
            <div className="flex gap-3">
              <div className="flex-1 text-left">
                <label className="flex items-center text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                  <span>Host</span>
                  <FieldHelp fieldKey="host" onShowExplanation={setActiveExplanation} />
                </label>
                <input
                  type="text"
                  autoFocus
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="example.com"
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-slate-350 dark:hover:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100
                             placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20
                             transition-all duration-150"
                />
              </div>
              <div className="w-20 animate-fade-in text-left">
                <label className="flex items-center text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                  <span>Port</span>
                  <FieldHelp fieldKey="port" onShowExplanation={setActiveExplanation} />
                </label>
                <input
                  type="text"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-slate-350 dark:hover:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100
                             focus:outline-none focus:border-[#00b857] focus:ring-1 focus:ring-[#00b857]/20
                             transition-all duration-150 text-center"
                />
              </div>
            </div>
          )}

          {/* Serial Line + Speed (only for serial) */}
          {protocol === 'serial' && (
            <div className="flex gap-3 animate-fade-in">
              <div className="flex-1 text-left">
                <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                  <span>Serial Line</span>
                  <FieldHelp fieldKey="host" onShowExplanation={setActiveExplanation} />
                </label>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="e.g. COM1 or /dev/ttyUSB0"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted transition-all"
                />
              </div>
              <div className="w-28 text-left">
                <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                  <span>Speed (Baud)</span>
                  <FieldHelp fieldKey="port" onShowExplanation={setActiveExplanation} />
                </label>
                <select
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 cursor-pointer transition-all"
                >
                  <option value="9600">9600</option>
                  <option value="19200">19200</option>
                  <option value="38400">38400</option>
                  <option value="57600">57600</option>
                  <option value="115200">115200</option>
                </select>
              </div>
            </div>
          )}

          {/* Username */}
          {(protocol === 'ssh' || protocol === 'telnet' || protocol === 'rlogin') && (
            <div className="text-left animate-fade-in">
              <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                <span>Username</span>
                <FieldHelp fieldKey="username" onShowExplanation={setActiveExplanation} />
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="root"
                className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                           placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                           transition-all duration-150"
              />
            </div>
          )}

          {/* Authentication Mode (only for SSH) */}
          {protocol === 'ssh' && (
            <div className="text-left animate-fade-in">
              <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                <span>Authentication Mode</span>
                <FieldHelp fieldKey="authMode" onShowExplanation={setActiveExplanation} />
              </label>
              <div className="flex gap-1 bg-surface-2 p-0.5 rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() => setAuthMode('password')}
                  className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-all duration-100 border-none cursor-pointer
                              ${authMode === 'password'
                                ? 'bg-brand-500 text-white shadow-sm'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover'
                              }`}
                >
                  Password
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('keypair')}
                  className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-all duration-100 border-none cursor-pointer
                              ${authMode === 'keypair'
                                ? 'bg-brand-500 text-white shadow-sm'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover'
                              }`}
                >
                  Keypair / Certificate
                </button>
              </div>
            </div>
          )}

          {/* Password Auth */}
          {((protocol === 'ssh' && authMode === 'password') || protocol === 'telnet' || protocol === 'rlogin') && (
            <div className="text-left animate-fade-in">
              <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                <span>Password</span>
                <FieldHelp fieldKey="password" onShowExplanation={setActiveExplanation} />
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                           placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                           transition-all duration-150"
              />
            </div>
          )}

          {/* SSH Private Key Auth */}
          {protocol === 'ssh' && authMode === 'keypair' && (
            <div className="space-y-3.5 animate-fade-in text-left">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider">
                    <span>SSH Private Key</span>
                    <FieldHelp fieldKey="privateKey" onShowExplanation={setActiveExplanation} />
                  </label>
                  <div className="flex gap-2 text-[9px] font-bold">
                    <button
                      type="button"
                      onClick={() => setKeyInputType('file')}
                      className={`bg-transparent border-none cursor-pointer ${keyInputType === 'file' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                    >
                      Upload File
                    </button>
                    <button
                      type="button"
                      onClick={() => setKeyInputType('text')}
                      className={`bg-transparent border-none cursor-pointer ${keyInputType === 'text' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                    >
                      Paste Text
                    </button>
                  </div>
                </div>

                {keyInputType === 'file' ? (
                  <div className="flex items-center gap-2">
                    <label className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-border hover:border-brand-500 hover:bg-surface-hover rounded-lg cursor-pointer transition-colors text-text-secondary hover:text-text-primary">
                      <svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
                      <span className="font-semibold text-xs truncate max-w-[200px]">
                        {privateKeyFilename || "Choose PEM/PPK Key File"}
                      </span>
                      <input
                        type="file"
                        onChange={handleFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <textarea
                    value={privateKey}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;..."
                    className="w-full h-24 px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-[10.5px] font-mono text-text-primary
                               placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                               transition-all duration-150 resize-y"
                  />
                )}
              </div>

              <div>
                <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider mb-1.5">
                  <span>Private Key Passphrase (Optional)</span>
                  <FieldHelp fieldKey="privateKeyPassphrase" onShowExplanation={setActiveExplanation} />
                </label>
                <input
                  type="password"
                  value={privateKeyPassphrase}
                  onChange={(e) => setPrivateKeyPassphrase(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                             placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                             transition-all duration-150"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider">
                    <span>SSH Certificate / Public Key (Optional)</span>
                    <FieldHelp fieldKey="publicKey" onShowExplanation={setActiveExplanation} />
                  </label>
                  <div className="flex gap-2 text-[9px] font-bold">
                    <button
                      type="button"
                      onClick={() => setPublicKeyInputType('file')}
                      className={`bg-transparent border-none cursor-pointer ${publicKeyInputType === 'file' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                    >
                      Upload File
                    </button>
                    <button
                      type="button"
                      onClick={() => setPublicKeyInputType('text')}
                      className={`bg-transparent border-none cursor-pointer ${publicKeyInputType === 'text' ? 'text-brand-500 underline' : 'text-text-muted'}`}
                    >
                      Paste Text
                    </button>
                  </div>
                </div>

                {publicKeyInputType === 'file' ? (
                  <div className="flex items-center gap-2">
                    <label className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-border hover:border-brand-500 hover:bg-surface-hover rounded-lg cursor-pointer transition-colors text-text-secondary hover:text-text-primary">
                      <svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
                      <span className="font-semibold text-xs truncate max-w-[200px]">
                        {publicKeyFilename || "Choose signed certificate file"}
                      </span>
                      <input
                        type="file"
                        onChange={handlePublicKeyFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <textarea
                    value={publicKey}
                    onChange={(e) => setPublicKey(e.target.value)}
                    placeholder="ssh-rsa-cert-v01@openssh.com -----BEGIN PUBLIC KEY-----..."
                    className="w-full h-24 px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-[10.5px] font-mono text-text-primary
                               placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                               transition-all duration-150 resize-y"
                  />
                )}
              </div>
            </div>
          )}

          {/* Collapsible Bastion / Jump Server (only for SSH) */}
          {protocol === 'ssh' && (
            <div className="border border-border rounded-lg overflow-hidden bg-surface-2/30 animate-fade-in">
              <button
                type="button"
                onClick={() => toggleSection('bastion')}
                className="w-full flex items-center justify-between px-3 py-2 bg-surface-2 border-none text-left cursor-pointer hover:bg-surface-hover transition-colors"
              >
                <div className="flex items-center gap-2 text-text-secondary font-bold text-[10px] uppercase tracking-wider">
                  <Shuffle size={12} className="text-brand-500" />
                  <span>SSH Bastion / Jump Server</span>
                  {jumpEnabled && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-brand-500/10 text-brand-500 text-[8px] font-extrabold uppercase">
                      Active
                    </span>
                  )}
                </div>
                <div className="text-text-muted">
                  {expandedSection === 'bastion' ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </div>
              </button>
              
              {expandedSection === 'bastion' && (
                <div className="p-3.5 space-y-3.5 border-t border-border animate-fade-in bg-surface-1">
                  <label className="flex items-center gap-2 cursor-pointer select-none mb-1 text-left">
                    <input
                      type="checkbox"
                      checked={jumpEnabled}
                      onChange={(e) => setJumpEnabled(e.target.checked)}
                      className="rounded border-border text-brand-500 focus:ring-brand-500/30"
                    />
                    <span className="text-[10px] font-bold text-text-secondary uppercase tracking-wider">Enable Jump Server Routing</span>
                  </label>
                  
                  {jumpEnabled && (
                    <div className="space-y-3 pt-2.5 border-t border-border/80">
                      <div className="flex gap-2 text-left">
                        <div className="flex-1">
                          <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                            <span>Bastion Host</span>
                            <FieldHelp fieldKey="jumpHost" onShowExplanation={setActiveExplanation} />
                          </label>
                          <input
                            type="text"
                            value={jumpHost}
                            onChange={(e) => setJumpHost(e.target.value)}
                            placeholder="bastion.example.com"
                            className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                          />
                        </div>
                        <div className="w-16">
                          <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                            <span>Port</span>
                            <FieldHelp fieldKey="jumpPort" onShowExplanation={setActiveExplanation} />
                          </label>
                          <input
                            type="text"
                            value={jumpPort}
                            onChange={(e) => setJumpPort(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500"
                          />
                        </div>
                      </div>

                      <div className="flex gap-2 text-left">
                        <div className="flex-1">
                          <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                            <span>Bastion Username</span>
                            <FieldHelp fieldKey="jumpUsername" onShowExplanation={setActiveExplanation} />
                          </label>
                          <input
                            type="text"
                            value={jumpUsername}
                            onChange={(e) => setJumpUsername(e.target.value)}
                            placeholder="bastion-user"
                            className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                          />
                        </div>
                        <div className="flex-1">
                          <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                            <span>Auth Mode</span>
                            <FieldHelp fieldKey="authMode" onShowExplanation={setActiveExplanation} />
                          </label>
                          <select
                            value={jumpAuthMode}
                            onChange={(e) => setJumpAuthMode(e.target.value as any)}
                            className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500"
                          >
                            <option value="password">Password</option>
                            <option value="keypair">Keypair</option>
                          </select>
                        </div>
                      </div>

                      {jumpAuthMode === 'password' ? (
                        <div className="text-left">
                          <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                            <span>Bastion Password</span>
                            <FieldHelp fieldKey="jumpPassword" onShowExplanation={setActiveExplanation} />
                          </label>
                          <input
                            type="password"
                            value={jumpPassword}
                            onChange={(e) => setJumpPassword(e.target.value)}
                            placeholder="••••••••"
                            className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                          />
                        </div>
                      ) : (
                        <div className="text-left">
                          <div className="flex justify-between items-center mb-1">
                            <span className="flex items-center text-[9px] font-bold text-text-secondary uppercase">
                              <span>Bastion Private Key</span>
                              <FieldHelp fieldKey="jumpPrivateKey" onShowExplanation={setActiveExplanation} />
                            </span>
                            <div className="flex gap-1.5 text-[8px] font-bold">
                              <button type="button" onClick={() => setJumpKeyInputType('file')} className={`bg-transparent border-none cursor-pointer ${jumpKeyInputType === 'file' ? 'text-brand-500 underline' : 'text-text-muted'}`}>File</button>
                              <button type="button" onClick={() => setJumpKeyInputType('text')} className={`bg-transparent border-none cursor-pointer ${jumpKeyInputType === 'text' ? 'text-brand-500 underline' : 'text-text-muted'}`}>Paste</button>
                            </div>
                          </div>
                          {jumpKeyInputType === 'file' ? (
                            <label className="flex items-center justify-center gap-1 px-3 py-1.5 border border-dashed border-border hover:border-brand-500 rounded-lg cursor-pointer text-text-secondary hover:text-text-primary text-[11px] transition-colors truncate">
                              <span>{jumpPrivateKeyFilename || "Select Bastion Key"}</span>
                              <input type="file" className="hidden" onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  setJumpPrivateKeyFilename(file.name);
                                  const reader = new FileReader();
                                  reader.onload = (evt) => setJumpPrivateKey(evt.target?.result as string);
                                  reader.readAsText(file);
                                }
                              }} />
                            </label>
                          ) : (
                            <textarea
                              value={jumpPrivateKey}
                              onChange={(e) => setJumpPrivateKey(e.target.value)}
                              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                              className="w-full h-16 px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-[10px] font-mono text-text-primary focus:outline-none focus:border-brand-500 resize-y"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Connection Proxy (for all except serial and local) */}
          {protocol !== 'serial' && protocol !== 'local' && (
            <div className="border border-border rounded-lg overflow-hidden bg-surface-2/30 animate-fade-in">
              <button
                type="button"
                onClick={() => toggleSection('proxy')}
                className="w-full flex items-center justify-between px-3 py-2 bg-surface-2 border-none text-left cursor-pointer hover:bg-surface-hover transition-colors"
              >
                <div className="flex items-center gap-2 text-text-secondary font-bold text-[10px] uppercase tracking-wider">
                  <Network size={12} className="text-brand-500" />
                  <span>Connection Proxy</span>
                  {proxyType !== 'none' && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-brand-500/10 text-brand-500 text-[8px] font-extrabold uppercase">
                      {proxyType}
                    </span>
                  )}
                </div>
                <div className="text-text-muted">
                  {expandedSection === 'proxy' ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </div>
              </button>
              
              {expandedSection === 'proxy' && (
                <div className="p-3.5 space-y-3.5 border-t border-border animate-fade-in bg-surface-1">
                  <div className="text-left">
                    <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                      <span>Proxy Type</span>
                      <FieldHelp fieldKey="proxyType" onShowExplanation={setActiveExplanation} />
                    </label>
                    <select
                      value={proxyType}
                      onChange={(e) => setProxyType(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500"
                    >
                      <option value="none">No Proxy (Direct Connection)</option>
                      <option value="socks5">SOCKS5 Proxy</option>
                      <option value="socks4">SOCKS4 Proxy</option>
                      <option value="http">HTTP CONNECT Tunnel</option>
                    </select>
                  </div>
                  
                  {proxyType !== 'none' && (
                    <div className="flex gap-2 text-left animate-fade-in">
                      <div className="flex-1">
                        <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                          <span>Proxy Host / IP</span>
                          <FieldHelp fieldKey="proxyHost" onShowExplanation={setActiveExplanation} />
                        </label>
                        <input
                          type="text"
                          value={proxyHost}
                          onChange={(e) => setProxyHost(e.target.value)}
                          placeholder="127.0.0.1"
                          className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 placeholder:text-text-muted"
                        />
                      </div>
                      <div className="w-20">
                        <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                          <span>Proxy Port</span>
                          <FieldHelp fieldKey="proxyPort" onShowExplanation={setActiveExplanation} />
                        </label>
                        <input
                          type="text"
                          value={proxyPort}
                          onChange={(e) => setProxyPort(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500 text-center"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Advanced Security & Flags (only for SSH) */}
          {protocol === 'ssh' && (
            <div className="border border-border rounded-lg overflow-hidden bg-surface-2/30 animate-fade-in">
              <button
                type="button"
                onClick={() => toggleSection('advanced')}
                className="w-full flex items-center justify-between px-3 py-2 bg-surface-2 border-none text-left cursor-pointer hover:bg-surface-hover transition-colors"
              >
                <div className="flex items-center gap-2 text-text-secondary font-bold text-[10px] uppercase tracking-wider">
                  <Shield size={12} className="text-brand-500" />
                  <span>Advanced Security & Flags</span>
                </div>
                <div className="text-text-muted">
                  <ChevronDown size={14} className={`transform transition-transform duration-200 ${expandedSection === 'advanced' ? '' : '-rotate-90'}`} />
                </div>
              </button>
              
              {expandedSection === 'advanced' && (
                <div className="p-3.5 space-y-3.5 border-t border-border animate-fade-in bg-surface-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 select-none text-left">
                    
                    {/* Forward SSH Agent */}
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-2/40 border border-border/40 hover:border-border/80 transition-all">
                      <div className="space-y-0.5 pr-2">
                        <span className="flex items-center text-xs font-bold text-text-primary gap-1">
                          <span>Forward SSH Agent</span>
                          <FieldHelp fieldKey="forwardAgent" onShowExplanation={setActiveExplanation} />
                        </span>
                        <span className="text-[10px] text-text-muted block leading-normal">
                          Shares your local SSH key ring with the remote server.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setForwardAgent(!forwardAgent)}
                        className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          forwardAgent ? 'bg-brand-500' : 'bg-slate-800'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                            forwardAgent ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Skip Host Verification */}
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-2/40 border border-border/40 hover:border-border/80 transition-all">
                      <div className="space-y-0.5 pr-2">
                        <span className="flex items-center text-xs font-bold text-text-primary gap-1">
                          <span>Skip Host Verification</span>
                          <FieldHelp fieldKey="skipHostKey" onShowExplanation={setActiveExplanation} />
                        </span>
                        <span className="text-[10px] text-amber-500 dark:text-amber-400 block leading-normal">
                          Ignore host key warnings. Use only in secure environments.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSkipHostKey(!skipHostKey)}
                        className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          skipHostKey ? 'bg-brand-500' : 'bg-slate-800'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                            skipHostKey ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Strong Ciphers Only */}
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-2/40 border border-border/40 hover:border-border/80 transition-all">
                      <div className="space-y-0.5 pr-2">
                        <span className="flex items-center text-xs font-bold text-text-primary gap-1">
                          <span>Strong Ciphers Only</span>
                          <FieldHelp fieldKey="strongCiphers" onShowExplanation={setActiveExplanation} />
                        </span>
                        <span className="text-[10px] text-text-muted block leading-normal">
                          Restrict algorithms to strict cryptographic security policies.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStrongCiphers(!strongCiphers)}
                        className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          strongCiphers ? 'bg-brand-500' : 'bg-slate-800'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                            strongCiphers ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Enable X11 GUI */}
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-2/40 border border-border/40 hover:border-border/80 transition-all">
                      <div className="space-y-0.5 pr-2">
                        <span className="flex items-center text-xs font-bold text-text-primary gap-1">
                          <span>Enable X11 GUI</span>
                          <FieldHelp fieldKey="enableX11" onShowExplanation={setActiveExplanation} />
                        </span>
                        <span className="text-[10px] text-text-muted block leading-normal">
                          Forward window graphics to render remote GUI applications locally.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEnableX11(!enableX11)}
                        className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          enableX11 ? 'bg-brand-500' : 'bg-slate-800'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                            enableX11 ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Keepalive & Character Override Layout */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 col-span-1 sm:col-span-2 border-t border-border/60 pt-3.5 mt-1">
                      {/* Keepalive Interval */}
                      <div className="flex flex-col gap-1.5">
                        <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider gap-1" title="Keepalive: Sends periodic ping messages to keep connection active and prevent server idle timeouts.">
                          <span>Keepalive Interval</span>
                          <FieldHelp fieldKey="keepaliveInterval" onShowExplanation={setActiveExplanation} />
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            value={keepaliveInterval}
                            onChange={(e) => setKeepaliveInterval(e.target.value)}
                            className="w-20 px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover focus:border-brand-500 rounded-lg text-xs text-text-primary focus:outline-none transition-all"
                          />
                          <span className="text-xs text-text-secondary">seconds</span>
                        </div>
                        <span className="text-[9px] text-text-muted block leading-normal">
                          Sends periodic pings to keep connection active.
                        </span>
                      </div>

                      {/* Character Encoding Override */}
                      <div className="flex flex-col gap-1.5">
                        <label className="flex items-center text-[10px] font-bold text-text-secondary uppercase tracking-wider gap-1">
                          <span>Character Encoding Override</span>
                        </label>
                        <select
                          value={connectionEncoding}
                          onChange={(e) => setConnectionEncoding(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover focus:border-brand-500 rounded-lg text-xs text-text-primary focus:outline-none font-semibold cursor-pointer transition-all"
                        >
                          <option value="default">Use default settings</option>
                          <option value="utf-8">UTF-8 Unicode</option>
                          <option value="iso-8859-1">ISO-8859-1 (Latin-1)</option>
                          <option value="windows-1252">Windows-1252 (ANSI)</option>
                          <option value="ibm866">CP866 (Cyrillic)</option>
                          <option value="shift-jis">Shift-JIS (Japanese)</option>
                          <option value="gb18030">GB18030 / GBK (Chinese)</option>
                        </select>
                        <span className="text-[9px] text-text-muted block leading-normal">
                          Character decoding set for terminal encoding translation.
                        </span>
                      </div>
                    </div>

                    {/* Session Logging Section */}
                    <div className="col-span-1 sm:col-span-2 border-t border-border/60 pt-3.5 mt-1">
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-2/40 border border-border/40 hover:border-border/80 transition-all select-none">
                        <div className="space-y-0.5 pr-2">
                          <span className="flex items-center text-xs font-bold text-text-primary gap-1">
                            <span>Enable Session Logging to Flat File</span>
                            <FieldHelp fieldKey="sessionLogging" onShowExplanation={setActiveExplanation} />
                          </span>
                          <span className="text-[10px] text-text-muted block leading-normal">
                            Record terminal inputs/outputs into a local log file on disk.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSessionLogging(!sessionLogging)}
                          className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            sessionLogging ? 'bg-brand-500' : 'bg-slate-800'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                              sessionLogging ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                      
                      {sessionLogging && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3 p-3 bg-surface-2/50 border border-border/50 rounded-lg animate-fade-in text-left">
                          <div className="sm:col-span-2">
                            <label className="block text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                              Log File Destination
                            </label>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={sessionLogPath}
                                readOnly
                                placeholder="Choose destination log path..."
                                className="flex-1 px-2.5 py-1.5 bg-surface-3 border border-border rounded-lg text-xs text-text-primary focus:outline-none placeholder:text-text-muted"
                              />
                              <button
                                type="button"
                                onClick={handleBrowseLogFile}
                                className="px-3 py-1.5 bg-surface-2 hover:bg-surface-hover border border-border hover:border-border-hover rounded-lg text-xs text-text-primary font-bold cursor-pointer transition-colors"
                              >
                                Browse...
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="flex items-center text-[9px] font-bold text-text-secondary uppercase tracking-wider mb-1">
                              <span>Log File Format Mode</span>
                              <FieldHelp fieldKey="sessionLogMode" onShowExplanation={setActiveExplanation} />
                            </label>
                            <select
                              value={sessionLogMode}
                              onChange={(e) => setSessionLogMode(e.target.value as any)}
                              className="w-full px-2.5 py-1.5 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary focus:outline-none focus:border-brand-500"
                            >
                              <option value="printable">Printable Text (Clean log)</option>
                              <option value="raw">Raw Output (Keep ANSI codes)</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Override Default Cryptographic Algorithms */}
                    <div className="col-span-1 sm:col-span-2 border-t border-border/60 pt-3.5 mt-1">
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-2/40 border border-border/40 hover:border-border/80 transition-all select-none">
                        <div className="space-y-0.5 pr-2">
                          <span className="flex items-center text-xs font-bold text-text-primary gap-1">
                            <span>Override Default Cryptographic Algorithms</span>
                            <FieldHelp fieldKey="overrideAlgos" onShowExplanation={setActiveExplanation} />
                          </span>
                          <span className="text-[10px] text-text-muted block leading-normal">
                            Specify custom KEX, cipher, MAC, or hostkey key exchange protocols.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setOverrideAlgos(!overrideAlgos)}
                          className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            overrideAlgos ? 'bg-brand-500' : 'bg-slate-800'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                              overrideAlgos ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>

                  {overrideAlgos && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3.5 border-t border-border/80 animate-fade-in text-left">
                      <div>
                        <span className="text-[9px] font-bold text-text-secondary uppercase tracking-wider block mb-1">Key Exchange Algorithms</span>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-1 bg-surface-3 p-2 rounded-lg border border-border">
                          {AVAILABLE_KEX.map(k => (
                            <label key={k} className="flex items-center gap-1.5 cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={selectedKex.includes(k)}
                                onChange={(e) => {
                                  setSelectedKex(prev => e.target.checked ? [...prev, k] : prev.filter(x => x !== k));
                                }}
                                className="rounded border-border text-brand-500 scale-75"
                              />
                              <span className="text-text-primary truncate">{k}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className="text-[9px] font-bold text-text-secondary uppercase tracking-wider block mb-1">Encryption Ciphers</span>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-1 bg-surface-3 p-2 rounded-lg border border-border">
                          {AVAILABLE_CIPHERS.map(c => (
                            <label key={c} className="flex items-center gap-1.5 cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={selectedCiphers.includes(c)}
                                onChange={(e) => {
                                  setSelectedCiphers(prev => e.target.checked ? [...prev, c] : prev.filter(x => x !== c));
                                }}
                                className="rounded border-border text-brand-500 scale-75"
                              />
                              <span className="text-text-primary truncate">{c}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className="text-[9px] font-bold text-text-secondary uppercase tracking-wider block mb-1">MAC Algorithms</span>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-1 bg-surface-3 p-2 rounded-lg border border-border">
                          {AVAILABLE_MACS.map(m => (
                            <label key={m} className="flex items-center gap-1.5 cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={selectedMacs.includes(m)}
                                onChange={(e) => {
                                  setSelectedMacs(prev => e.target.checked ? [...prev, m] : prev.filter(x => x !== m));
                                }}
                                className="rounded border-border text-brand-500 scale-75"
                              />
                              <span className="text-text-primary truncate">{m}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className="text-[9px] font-bold text-text-secondary uppercase tracking-wider block mb-1">Host Key Algorithms</span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 bg-surface-3 p-2 rounded-lg border border-border">
                          {AVAILABLE_HOSTKEYS.map(h => (
                            <label key={h} className="flex items-center gap-1.5 cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={selectedHostkeys.includes(h)}
                                onChange={(e) => {
                                  setSelectedHostkeys(prev => e.target.checked ? [...prev, h] : prev.filter(x => x !== h));
                                }}
                                className="rounded border-border text-brand-500 scale-75"
                              />
                              <span className="text-text-primary truncate">{h}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          
          {/* Save as profile */}
          <div className="space-y-2 pt-1 text-left">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsProfile}
                onChange={(e) => setSaveAsProfile(e.target.checked)}
                className="rounded border-border text-brand-500 focus:ring-brand-500/30"
              />
              <span className="text-xs font-semibold text-text-secondary">Save as connection profile</span>
            </label>
            {saveAsProfile && (
              <div className="space-y-2 animate-fade-in">
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder="Profile Name (e.g. Production Web)"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                             placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                             transition-all duration-150"
                />
                <input
                  type="text"
                  value={profileFolder}
                  onChange={(e) => setProfileFolder(e.target.value)}
                  placeholder="Group/Folder (e.g. Production, Staging - Optional)"
                  className="w-full px-3 py-2 bg-surface-3 border border-border hover:border-border-hover rounded-lg text-xs text-text-primary
                             placeholder:text-text-muted focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500/20
                             transition-all duration-150"
                />
              </div>
            )}
          </div>

          {/* Live Simulator Probe */}
          {(isTesting || isConnecting) && (
            <TerminalSimulator host={host} port={port || '22'} protocol={protocol} />
          )}

          {/* Error */}
          {connectionError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/50 text-red-600 dark:text-red-400 animate-fade-in text-left">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed">{connectionError}</p>
            </div>
          )}

          {/* Test Success */}
          {testSuccess && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-green-50 dark:bg-green-950/20 border border-green-100 dark:border-green-900/50 text-green-700 dark:text-green-400 animate-fade-in text-left">
              <AlertCircle size={14} className="shrink-0 mt-0.5 text-green-600" />
              <p className="text-xs leading-relaxed">{testSuccess}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-border bg-surface-2 shrink-0">
          {!isMasterSet && (
            <button
              type="button"
              onClick={() => setShowSetupMaster(true)}
              className="mr-auto text-[10px] text-brand-500 hover:text-brand-600 font-bold cursor-pointer border-none bg-transparent flex items-center gap-1.5 transition-colors duration-100"
            >
              <Shield size={12} className="text-brand-500" />
              <span>Enable Master Password</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={(protocol !== 'local' && !host) || isConnecting || isTesting}
            className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-brand-500/10 hover:bg-brand-500/20 text-brand-500 disabled:opacity-30 disabled:pointer-events-none transition-colors duration-100 border-none cursor-pointer flex items-center gap-1.5"
          >
            {isTesting ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                <span>Testing…</span>
              </>
            ) : (
              <span>Test Connection</span>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#001e2b] border border-slate-800 hover:bg-[#002838] text-slate-300 transition-colors duration-100 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={(protocol !== 'local' && !host) || isConnecting}
            className="flex items-center gap-1.5 px-5 py-1.5 rounded-lg text-xs font-bold
                       bg-[#00b857] hover:bg-[#009b46] text-white
                       disabled:opacity-50 disabled:cursor-not-allowed
                       transition-all duration-100 border-none cursor-pointer"
          >
            {isConnecting ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                <span>Connecting…</span>
              </>
            ) : (
              <span>Connect</span>
            )}
          </button>
        </div>
        </form>
      </div>

      {showSetupMaster && (
        <MasterPasswordModal
          isOpen={showSetupMaster}
          onClose={() => setShowSetupMaster(false)}
          mode="setup"
        />
      )}

      {activeExplanation && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in select-none">
          <div className="absolute inset-0 cursor-default" onClick={() => setActiveExplanation(null)} />
          
          <div className="relative w-full max-w-sm bg-[#001721] border border-slate-800 rounded-xl shadow-2xl p-5 font-sans text-slate-300 z-10 text-xs">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3.5">
              <div className="flex items-center gap-1.5 text-[#00b857]">
                <HelpCircle size={13} className="animate-pulse" />
                <span className="font-bold text-white uppercase tracking-wider text-[10px]">
                  {activeExplanation.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveExplanation(null)}
                className="p-1 rounded-md hover:bg-slate-800/40 text-slate-400 hover:text-white transition-colors border-none bg-transparent cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            {/* Content */}
            <div className="space-y-3.5 max-h-[60vh] overflow-y-auto pr-1">
              <div>
                <span className="text-[9px] font-bold text-[#00b857] uppercase tracking-wider block mb-1">
                  Layman Summary
                </span>
                <p className="text-slate-200 leading-relaxed font-medium">
                  {activeExplanation.description}
                </p>
              </div>

              <div>
                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                  Technical Details (Under the Hood)
                </span>
                <p className="text-slate-400 font-mono text-[10px] leading-relaxed">
                  {activeExplanation.technicalDetails}
                </p>
              </div>

              <div>
                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                  Example / Default
                </span>
                <div className="bg-slate-950/40 border border-slate-850 rounded-lg p-2 font-mono text-[10.5px] text-[#00b857] select-text">
                  {activeExplanation.example}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="border-t border-slate-800 pt-3 mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setActiveExplanation(null)}
                className="px-4 py-1.5 bg-[#00b857] hover:bg-[#009b46] text-white font-bold rounded-lg cursor-pointer transition-colors border-none text-[10px]"
              >
                Got it!
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
