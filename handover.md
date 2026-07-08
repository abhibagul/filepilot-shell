# Handover: FilePilot Shell Standalone Terminal

This document outlines the current state, modifications, and immediate roadmap for **FilePilot Shell**, a standalone, lightweight SSH terminal manager cloned and extracted from the main FilePilot codebase.

---

## 1. Project Context & Current State
* **Parent Origin:** Cloned from `d:\personalproj\filepilot-ftp-client`.
* **Primary Objective:** Deliver a dedicated, lightning-fast terminal manager without graphic FTP/SFTP file browser UI panels.
* **Branding & Package Configuration:** 
  * App name set to **"filepilot-shell"** in `package.json`.
  * Tauri productName set to `"FilePilot Shell"`, window title to `"FilePilot Shell"`, and bundle identifier to `com.filepilot.shell` in `src-tauri/tauri.conf.json`.
* **Main UI Viewport:** Refactored [AppShell.tsx](file:///d:/personalproj/filepilot-shell/src/components/layout/AppShell.tsx) to directly render [SshTerminalPanel](file:///d:/personalproj/filepilot-shell/src/components/layout/SshTerminalPanel.tsx) full-screen as the primary viewport component, bypassing the dual-pane file lists and transfer drawer.
* **Build Integrity:** Compiles cleanly with zero TypeScript compiler errors/warnings (`npx tsc --noEmit` passes 100%).

---

## 2. Shared Assets & Features Inherited
1. **Interactive Multi-Pane Workspaces:** Supports splitting screens up to 4 consoles with custom snappable grid templates (Columns, Rows, Grid H, Grid V, Quad, 3-top/1-bottom, 1-top/3-bottom).
2. **Visual Snap Layouts Selector:** Windows 11-style snap mockup popover with hover zone styling.
3. **Drag-and-Drop Rearranging:** Swapping terminal pane ordering with custom badge ghost previews and drop zones.
4. **Focused Macro Execution:** Custom Quick Macros sidebar and Code Monaco Editor macro executing directly on the active focused console split pane.
5. **Right-Click Copy/Paste:** Clipboard interactions tailored to terminal selections.

---

## 3. Recommended Next Phase Actions

When initiating the next agent session inside the `filepilot-shell` directory:

### Task A: Connection Modal Cleanup
* Customize the SSH connection modal to focus solely on SSH connections (removing tabs for FTP/FTPS/Cloud S3 since they are irrelevant to a pure terminal app).

### Task B: Secure Vault Sync Integration
* Integrate cloud syncing for SSH host profiles and custom macros.
* Credentials must be encrypted locally (AES-GCM Zero-Knowledge) using a key derived from the user's Master Password before uploading/syncing.

### Task C: local ssh config Imports
* Add auto-discovery/parsing for `~/.ssh/config` files to auto-populate the host profiles dashboard.

### Task D: Local Shell Sessions
* Allow users to open a local terminal (Powershell on Windows, Bash/Zsh on Mac/Linux) in the split-grids alongside remote SSH consoles.

---

## 4. Development Commands
* **Install dependencies:** `npm install`
* **Run in Dev Mode:** `npm run tauri dev`
* **Check compile status:** `npx tsc --noEmit`
