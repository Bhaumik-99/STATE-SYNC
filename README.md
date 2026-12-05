# StateSync Web — Websites That Resume Themselves

> Reconstruct a user's **complete operational state** — not just saved database records — across devices, offline drops, browser crashes, tab closes, and multi-day absences.

![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-111113?style=flat-square)
![Dependencies: Zero](https://img.shields.io/badge/Dependencies-Zero-15803d?style=flat-square)
![Offline Ready: PWA](https://img.shields.io/badge/Offline-PWA%20%2B%20IndexedDB-2563eb?style=flat-square)
![License: MIT](https://img.shields.io/badge/License-MIT-454545?style=flat-square)

---

## Problem Statement

Modern web applications lose working context whenever users switch devices, lose connectivity, close tabs, experience crashes, or return days later — because traditional apps persist only saved data.

**StateSync Web** solves this by continuously capturing, synchronizing, and reconstructing the user's exact working session (workflow stage, unsaved drafts, selected components, temporary scratchpad calculations, viewport scroll/zoom, text caret position, permissions, and unfinished dialogs or drags) across any device, free and with zero external runtime dependencies.

---

## System Architecture

```mermaid
flowchart LR
  subgraph DeviceA["Device A (Laptop / Primary Browser)"]
    UI_A["Designer UI & Keyed DOM Morph"]
    Store_A["State Engine (HLC LWW Registers + Session)"]
    IDB_A["IndexedDB Snapshot & Durable Outbox"]
    SW_A["Service Worker (Offline App Shell)"]
    UI_A <--> Store_A
    Store_A <--> IDB_A
  end

  subgraph Server["StateSync Sync Server (Node.js · Zero Dependencies)"]
    API["POST /api/spaces/:id/sync"]
    RBAC["Permission Guard (Owner / Editor / Viewer)"]
    Merge["HLC LWW Merge & Conflict Detector"]
    SSE["SSE Realtime Broker (/events)"]
    Disk["Atomic JSON Space Store (data/*.json)"]
    API --> RBAC --> Merge
    Merge --> Disk
    Merge --> SSE
  end

  subgraph DeviceB["Device B (Tablet / Second Browser / Window)"]
    UI_B["Resume Sheet & State Reconstruction"]
    Store_B["State Engine (HLC LWW Registers + Session)"]
    IDB_B["IndexedDB Snapshot & Durable Outbox"]
    UI_B <--> Store_B
    Store_B <--> IDB_B
  end

  Store_A -- "Queued Ops + Live Session + Beacon" --> API
  SSE -- "Realtime Ops, Conflicts, Presence, Sessions" --> Store_A
  Store_B -- "Queued Ops + Live Session + Beacon" --> API
  SSE -- "Realtime Ops, Conflicts, Presence, Sessions" --> Store_B
  Store_A <-. "BroadcastChannel (Same-Browser Fast Sync)" .-> Store_B
```

### Cross-Device Handoff & Conflict Resolution Flow

```mermaid
sequenceDiagram
  autonumber
  participant A as Device A (Laptop)
  participant S as StateSync Server
  participant B as Device B (Tablet)

  A->>A: Edit dashboard, open wizard Step 2, run scratchpad math
  A->>A: Persist operational state & outbox to IndexedDB (~120 ms)
  A->>S: POST /sync (HLC ops + live operational session)
  B->>S: POST /sync (since: 0) via 6-char code or share link
  S-->>B: Full register snapshot + Device A operational session
  B->>B: Prompt "You were editing X at Build stage with N unsaved changes"
  B->>B: Reconstruct stage, selection, scroll, caret & Step 2 wizard

  Note over A,B: Both devices go offline and edit the same field concurrently
  A->>S: Reconnect → POST /sync (opA, seen: seq0)
  B->>S: Reconnect → POST /sync (opB, seen: seq0)
  S->>S: HLC LWW auto-merge + record concurrent conflict
  S-->>A: SSE broadcast (merged ops + conflict record)
  S-->>B: SSE broadcast (merged ops + conflict record)
  A->>S: Resolve conflict (keep A / keep B / combine both)
  S-->>B: SSE broadcast → both devices converge deterministically
```

---

## Operational State Captured & Reconstructed

| State Dimension | What StateSync Captures & Restores |
| --- | --- |
| **Navigation & UI position** | Active route, dashboard, canvas zoom level, and scroll position of every scrollable pane (`data-scroll-id`) |
| **Unsaved work** | Field-level draft edits synced live and diffed per stage against the published snapshot or initial template baseline |
| **Workflow stage** | 4-stage dashboard workflow (`Setup → Build → Data → Publish`) with per-stage unsaved badges, pre-flight checklist, and release notes |
| **Selected components** | Active widget selection plus live multi-device presence tags on the canvas |
| **Temporary calculations** | Safe expression evaluator (`sum`, `avg`, `growth`, `pct`, `[Widget]` refs) with scratchpad draft and history |
| **Partially completed actions** | Open multi-step wizards (`Guided add`, `New dashboard`), bulk data editors, delete confirmations, text caret selection, and mid-drag/mid-resize moves |
| **Permissions** | Device-scoped `owner`, `editor`, and `viewer` roles enforced server-side on every write; locked read-only layout mirrors the editor view |

---

## Core Engineering Highlights

- **Hybrid Logical Clocks (HLC) & Field-Level LWW Registers:** Every field carries a lexicographically sortable HLC timestamp (`time:counter:deviceId`) for causal ordering across skewed clocks without centralized locks.
- **Dual Conflict Detection:** Detects both **concurrent offline field edits** and **edit-vs-delete** collisions (e.g., one offline device deletes a widget while another edits it) and resolves them side-by-side in the **Conflict Center**.
- **Crash & Offline Resilience:** Continuous IndexedDB journaling (~120 ms debounce), `visibilitychange`/`pagehide` `sendBeacon` flushing, PWA Service Worker shell caching (`sw.js`), persistent local outbox, and an SSE staleness watchdog.
- **Tab-Safe Multi-Device Identity:** Active-tab lease (`sessionStorage` + `localStorage` heartbeat) preserves identity across reloads/crashes while automatically minting a distinct device identity when pasting a share link into a second tab or window.
- **Undo / Redo & Self-Healing Persistence:** `Ctrl+Z` / `Ctrl+Y` undo/redo synchronized across all connected devices, plus automatic client-to-server re-seeding for free hosting tiers with ephemeral disks.
- **Zero External Dependencies:** Pure Node.js `http`/`fs`/`crypto` backend + vanilla ES Modules frontend with a custom keyed DOM morpher (`morph.js`).

---

## Project Structure

```text
.
├── server.js                  # Zero-dependency HTTP, static & SSE sync server
├── package.json               # Scripts (start, dev, test) — zero dependencies
├── test/
│   └── sync.test.js           # 10 end-to-end integration & unit tests
└── public/
    ├── landing.html           # Editorial landing page (served at /)
    ├── landing.css            # Monochrome Swiss-editorial design system & motion
    ├── landing.js             # Scroll reveals, parallax, recovery card replay
    ├── index.html             # StateSync Workspace app shell (served at /app)
    ├── styles.css             # Workspace UI styles (light editorial + dark theme)
    ├── sw.js                  # Offline-first PWA Service Worker
    ├── manifest.webmanifest   # Installable PWA manifest
    ├── assets/landing/        # Monochrome editorial photography assets
    └── js/
        ├── app.js             # Controller, drag/resize, caret/scroll, tab lease
        ├── store.js           # HLC clock, LWW register store, outbox, undo/redo
        ├── sync.js            # HTTP sync, SSE client, BroadcastChannel, watchdog
        ├── model.js           # Templates, per-stage diffing, session descriptions
        ├── views.js           # Pure view templates (Home, 4 stages, X-ray, modals)
        ├── charts.js          # Dependency-free KPI, bar, line, donut & progress charts
        ├── expr.js            # Safe recursive-descent formula & scratchpad parser
        ├── morph.js           # Keyed DOM patcher (preserves focus, caret, scroll)
        ├── persist.js         # IndexedDB key-value persistence with fallback
        └── util.js            # Helpers, device detection, SVG icons
```

---

## Quick Start

Requires **Node.js 18+**. No `npm install` needed.

```bash
git clone https://github.com/Bhaumik-99/STATE-SYNC.git
cd STATE-SYNC
npm start
```

- **Landing Page:** `http://localhost:3000/`
- **Workspace App:** `http://localhost:3000/app`

### Run Automated Tests

```bash
npm test
```

Verifies space creation, cross-device snapshot & session handoff, offline concurrent conflict detection & resolution, edit-vs-delete conflicts, server-enforced viewer permissions, ephemeral-disk re-seeding, expression evaluation, real-time SSE broadcast, and per-stage unsaved-diff tracking.

---

## 60-Second Interactive Demo

1. Open `http://localhost:3000/` and click **Launch StateSync** to create a space.
2. Open **Q4 Sales Command Center**, rename a widget in **Build**, run `sum([Monthly revenue]) * 1.1` in **Data → Scratchpad**, and open **Guided add…** to **Step 2** without finishing.
3. Open **State X-ray** (top right) to inspect the live operational state JSON.
4. Click **Share → Open a simulated tablet** (or paste the copied link into another tab/browser) and click **Resume session** to watch the exact stage, unsaved work, and Step 2 modal reconstruct.
5. Toggle **Simulate offline** on both devices, edit the same field differently, reconnect, and resolve the surfaced conflict in the **Conflict Center**.
6. Use **State X-ray → Tools → Simulate crash** to verify zero-loss local crash recovery, and test **Devices → Viewer** for server-enforced read-only access.

---

## API Overview

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | `GET` | Health status, active space count, server timestamp |
| `/api/spaces/:code` | `GET` | Validate a 6-character space code and fetch metadata |
| `/api/spaces/:code/sync` | `POST` | Push queued HLC ops, conflict acks, and live session; pull snapshot or incremental ops |
| `/api/spaces/:code/events` | `GET` | Server-Sent Events stream for real-time ops, sessions, conflicts, presence, and keepalive pings |

---

## Free Self-Hosting

StateSync Web runs on any free Node.js host with zero database setup:

- **Render:** New Web Service → Build Command: *(empty)* → Start Command: `node server.js`
- **Railway / Fly.io / Glitch:** Auto-detects `package.json` and runs `npm start`
- **Environment variables:** `PORT` (default `3000`), `DATA_DIR` (default `./data`)

---

## License

MIT © 2026 StateSync Web
