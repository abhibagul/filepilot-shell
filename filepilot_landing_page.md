---
title: "FilePilot Shell — Premium Multi-Tab Terminal Emulator"
description: "Accelerate your command line workflow with a lightning-fast, secure, and customizable terminal emulator built on Tauri and Rust."
tags:
  - Terminal
  - SSH Client
  - Tauri
  - Rust
  - Developer Tools
---

# FilePilot Shell

> **Accelerate Your Shell Workflow with FilePilot.**  
> A premium, lightning-fast multi-tab terminal emulator. Run local shells and manage stateful SSH connections with beautiful fonts, Nerd ligatures, and built-in automation.

---

## Key Highlights

* **Multi-Group Sync**: Broadcast inputs across splits and tabs simultaneously.
* **PTY session recording**: Frame-by-frame stdout terminal replay.
* **Startup Automation**: Custom macros that initialize environments automatically.
* **Classic Paste Protection**: Native copy-on-select and right-click paste config switches.
* **Multi-Tag Sidebar**: Filter connection profiles with tag intersection and auto-folder expansion.
* **Enterprise Vault**: HashiCorp Vault credential integration behind a secure lock overlay.

---

## Features

### 1. Unified Sync Manager
Broadcasting commands to multiple hosts can be complex. FilePilot Shell introduces a dropdown Sync Manager directly on each split pane, enabling partial and cross-tab synchronization.
* **Sync Groups**: Group splits into `Group A`, `Group B`, `Group C`, or create named custom groups on the fly.
* **Real-time broadcast**: Direct terminal data forwarding with ultra-low latency (<0.2ms).
* **Color-Coded Status**: The sync button reflects your active sync group dynamically.

### 2. Session Replay & Recording Logs
Analyze terminal outputs post-connection. FilePilot continuously gathers stdout streams when active.
* **One-Click Playback**: Click the green `PLAY` button next to the `REC` badge to replay stdout history frame-by-frame.
* **Standard Logging**: Save complete transcripts to local log files automatically.

### 3. Startup Automation Macros
Save time typing the same setups on connection startup.
* **Sandbox Editor**: Write custom JavaScript/Shell macro snippets.
* **Startup trigger**: Bind macros to run automatically during the `on_startup` connection event.
* **Local Profiles**: Sync personal aliases and commands seamlessly.

### 4. Advanced Connection Customizations
Quickly connect and configure SSH sessions with modern dashboard switch cards.
* **Agent Forwarding**: Forward ssh-agent credentials securely.
* **Skip Verification**: Speed up connection testing in internal subnets.
* **Proxy Routing**: Seamlessly route SSH traffic over SOCKS5 or HTTP proxies.
* **Keepalive Interval**: Set precise keepalive thresholds to prevent connection drops.

### 5. Nerd Fonts & Ligature Rendering
* **Nerd Fonts stack**: Built-in support for `JetBrains Mono Nerd Font` and `Fira Code Nerd Font`.
* **Deferred Ligature Loading**: Renders complex programming ligatures (like `->` to `→` or `!=` to `≠`) on mount.

---

## Technical Specifications

| Parameter | Specification | Details |
| :--- | :--- | :--- |
| **Backend Engine** | Tauri & Rust | Native OS execution, no heavy VM wrappers. |
| **PTY allocation** | `portable-pty` | Low memory footprint (<45 MB idle). |
| **Renderer** | WebGL / Canvas | Fast stdout text layout rendering. |
| **Encryptions** | AES-256-GCM | Zero-knowledge client-side encryption. |
| **Database** | SQLite | Saved profiles and configs stored locally. |
| **SSH Standard** | SSH-2 (RFC 4251) | Universal compatibility with remote servers. |

---

## OS Compatibility

* **Windows**: PowerShell Core, CMD, and Windows Subsystem for Linux (WSL).
* **macOS**: native zsh, bash, fish, and custom remote connections.
* **Linux**: Native terminal execution (bash, sh) and remote server tunnels.
* **Serial Comm**: Direct COM/SerialPort communication.

---

## Frequently Asked Questions

### How do I zoom in and out on individual terminal splits?
FilePilot Shell supports independent pane zooming. Focus on a specific split pane and press:
* `Ctrl` + `+` (or `=`) to zoom in (up to size 36).
* `Ctrl` + `-` to zoom out (down to size 6).
* `Ctrl` + `0` to reset to the default font size.

### What is the advantage of HashiCorp Vault in FilePilot?
Corporate vaults allow teams to share connection profiles and SSH keys without sharing credentials in plain text configuration files. The client fetches keys dynamically over E2EE API channels and clears them from memory immediately when closed.

### How does tab rearranging work?
FilePilot implements HTML5 Drag and Drop triggers, allowing you to drag and reorder terminal tab headers dynamically.

---

## Installation & Getting Started

### CLI Launch
You can launch FilePilot Shell directly from your terminal and auto-connect to any saved profile by name or ID:

```bash
# Auto-connect to a saved connection profile named "production-db"
filepilot-shell --profile "production-db"

# Or using shorthand arguments
filepilot-shell -p "prod-vault-node"
```

### Building From Source
If you wish to build FilePilot Shell locally, ensure you have Rust, Node.js, and npm installed:

```bash
# Clone the repository
git clone https://github.com/filepilot/filepilot-shell.git
cd filepilot-shell

# Install frontend dependencies
npm install

# Run the developer version (launches Tauri window)
npm run dev

# Compile production binary bundles
npm run build
```
