# FilePilot Shell — Collaborative Terminal & PTY Console

[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri-blue.svg?logo=tauri)](https://tauri.app/)
[![React](https://img.shields.io/badge/UI-React%20%26%20TypeScript-emerald.svg?logo=react)](https://react.dev/)
[![Rust](https://img.shields.io/badge/Core-Rust-brown.svg?logo=rust)](https://www.rust-lang.org/)

**FilePilot Shell** is a modern, high-performance, strictly shell-only terminal emulator and collaborative PTY pairing platform. Colored in theme emerald green (`#00b857`), it delivers a premium, low-latency, multiplayer-enabled terminal experience designed for developers who do not need a visual file explorer.

---

## ✨ Key Features

* **Real-time Multiplayer Co-Terminal Pairing:** Host or join collaborative terminal sessions. Sync cursors, highlights, comments, and commands in real time.
* **Alt-Click Multiplayer Ping Overlay:** Alt-click the terminal screen to render concentric ring ripple animations on teammates' canvases.
* **Asciinema-Style Session Recorder:** Capture terminal stdin/stdout streams and download raw `.cast` files conforming to the Asciinema v2 specification.
* **WebRTC Voice Chat Popover:** Integrated voice connection controls including mute toggles, volume sliders, and speaking peer indicators.
* **Layout Grid Presets:** Instantly arrange split panes with presets (1x1, 1x2, 2x1, 3x1, 2x2 grid).
* **Command Palette AI Copilot:** Trigger the helper with `?` to query an offline dictionary of common system, Git, Docker, and tar commands, with a local Ollama fallback.
* **SSH Port Forwarding Manager:** Settings tab to configure, expose, and manage local-to-remote SSH port tunnels.

---

## 🛠️ Project Structure

* **`/src`**: React + TypeScript frontend codebase (styled in emerald dark mode).
* **`/src-tauri`**: Tauri-Rust integration layer managing native windows, process spawns, SSH transport, and collab relay.
* **`/core`**: Rust workspace crate containing protocol providers, connection database bookmarks, and SSH transport layers.

---

## 🚀 Getting Started

### Prerequisites
* **Node.js** (v18+) & `npm`
* **Rust** & `cargo` (v1.75+)
* Standard platform compilers (MSVC for Windows, Xcode Tools for macOS).

### Dev Mode
1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Start developer environment:**
   ```bash
   npm run tauri dev
   ```

### Compile Installer
To bundle a production client installer:
```bash
npm run tauri build
```
The compiled setup will output to `src-tauri/target/release/bundle/`.

---

## 🔒 Enterprise Vault Profile Sync
Synchronize connection profiles directly from your company's Vault service:
1. Navigate to **Settings** -> **Vault Integrations**.
2. Input the intranet Vault API endpoint and auth token.
3. Sync bookmarks securely.
