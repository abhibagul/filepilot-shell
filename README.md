# FilePilot — Multi-Protocol Desktop FTP/SFTP Client

[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri-blue.svg?logo=tauri)](https://tauri.app/)
[![React](https://img.shields.io/badge/UI-React%20%26%20TypeScript-blue.svg?logo=react)](https://react.dev/)
[![Rust](https://img.shields.io/badge/Core-Rust-brown.svg?logo=rust)](https://www.rust-lang.org/)

FilePilot is a modern, high-performance desktop file transfer client and CLI suite. Built on Tauri, React, and Rust, FilePilot delivers a secure and responsive split-pane file transfer experience for SFTP, FTP, FTPS, WebDAV, and S3 protocols.

---

## ✨ Features

* **Multi-Backend support:** Integrated support for **SFTP** (via `russh`), **FTP/FTPS** (via `suppaftp`), and **S3 / WebDAV** (via `opendal`).
* **High-Performance Transfer Queue:** Fully async, multi-threaded transfer scheduling, queuing, and background workers written in Rust.
* **Modern GUI:** Clean, responsive dual-pane interface built with React, TypeScript, Vite, and Tailwind CSS.
* **Enterprise Profile Sync:** Seamless synchronization with corporate Vault microservices (`filepilot-enterprise-vault`) to fetch Connection Profiles securely over the intranet.
* **Command Line Interface (CLI):** Companion CLI companion tool (`cli` crate) sharing the core configuration and profiles for headless environments.
* **Security & Encryption:** Local configuration and credentials stored with hardware-backed encryption using standard system keychains.

---

## 🛠️ Project Structure

The project is set up as a Cargo workspace:

* **`/src`**: React + TypeScript frontend application.
* **`/src-tauri`**: Tauri-Rust desktop application entry point, including system hooks and OS integration commands.
* **`/core`**: Rust workspace crate containing protocol providers, transfer scheduling, local SQLite profile database, and encryption algorithms.
* **`/cli`**: Rust command line utility for managing files and connection profiles from terminal environments.

---

## 🚀 Getting Started

### Prerequisites

Ensure you have the following installed on your machine:
* **Node.js** (v18+ recommended) & `npm`
* **Rust** compiler & `cargo` (v1.75+ recommended)
* Tauri pre-requisites:
  * *Windows:* Microsoft C++ Build Tools & WebView2.
  * *macOS:* Xcode command line tools.
  * *Linux:* `webkit2gtk`, `build-essential`, `curl`, `wget`, `libssl-dev`.

### Development Build

1. **Install Frontend Dependencies:**
   ```bash
   npm install
   ```

2. **Run in Development Mode (with hot-reload):**
   ```bash
   npm run tauri dev
   ```
   This command starts the Vite local server and compiles/opens the Tauri desktop app shell.

3. **Run the CLI Companion:**
   To run the CLI tool, invoke it through Cargo:
   ```bash
   cargo run --bin filepilot-cli -- --help
   ```

### Production Build

To compile a production installer for your platform, run:
```bash
npm run tauri build
```
The compiled bundles (MSI/EXE for Windows, DMG/APP for macOS, DEB/AppImage for Linux) will be located in:
`src-tauri/target/release/bundle/`

---

## 🔒 Enterprise Synchronization

FilePilot supports syncing connection profiles directly from your organization's Enterprise Vault:
1. Navigate to **Settings** -> **Enterprise Sync**.
2. Enter the host URL pointing to your deployment of the [FilePilot Enterprise Vault](https://github.com/abhibagul/filepilot-enterprise-vault).
3. Provide your secure authentication token.
4. Click **Sync Profiles Now** to update your connection bookmarks dynamically.
