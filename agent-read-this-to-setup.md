# Agent Setup Guide — GraceAttend (`agent-read-this-to-setup.md`)

> Read this file first when cloning **GraceAttend** onto a fresh machine to install dependencies, verify the environment, launch the server, and start operating it.

---

## 1. Project Overview

**GraceAttend** is a lightweight LAN attendance & check-in web system for groups, sessions, and courses (by **Sue Enthear**, powered by Gemini).

- **Runtime**: Python `>= 3.13` managed via [`uv`](https://docs.astral.sh/uv/)
- **Backend**: FastAPI + Uvicorn (zero external database required)
- **Frontend**: Self-hosted static SPA (zero external CDN dependencies; works offline on LAN)
- **Storage**: Plain-text UTF-8 JSON files under `Data/` (1 file per group, 1 file per course, plus `Data/settings.json`)
- **Main Routes**:
  - `/admin` — Admin console (Overview, Courses, Groups & Members, App Settings)
  - `/attend` — Gathering check-in page (enter course Key to open roster check-in)

---

## 2. Prerequisites

Only **Git** and **`uv`** are required (`uv` automatically downloads and manages Python 3.13 if not installed).

If `uv` is not installed yet:

- **Windows (PowerShell)**:
  ```powershell
  powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
  ```
- **macOS / Linux**:
  ```bash
  curl -LsSf https://astral.sh/uv/install.sh | sh
  ```

---

## 3. Quick Setup (Copy & Run)

```bash
# 1. Clone the repository (skip if already inside the repo)
git clone https://github.com/sueenthear/GraceAttend.git
cd GraceAttend

# 2. Install Python 3.13 (if needed) and sync all dependencies into .venv
uv sync

# 3. Run the automated test suite to verify everything works
uv run pytest -v

# 4. Start the server (listens on 0.0.0.0:8000 by default)
uv run graceattend
# Or use the quick launcher:
# - Windows: double-click start.bat
# - macOS:   double-click start.command (or run ./start.command)
```

Optional CLI flags & environment variables:

```bash
# Custom host / port / dev auto-reload
uv run graceattend --host 0.0.0.0 --port 8000
uv run graceattend --reload
```

| Environment Variable | Default | Description |
| --- | --- | --- |
| `GRACEATTEND_HOST` | `0.0.0.0` | Server bind address |
| `GRACEATTEND_PORT` | `8000` | Server listen port |
| `GRACEATTEND_DATA_DIR` | `<repo>/Data` | Plain-text JSON storage directory |

---

## 4. Access URLs & Security Policy

After starting `uv run graceattend`, the console prints the local and LAN URLs:

- **Admin Console**: `http://127.0.0.1:8000/admin` (default: **localhost only**; LAN clients receive `403`)
- **LAN Check-in Page**: `http://<LAN-IP>:8000/attend` (default: **open to LAN**)

> Both route access scopes (`admin_access` and `attend_access`) can be switched live between `localhost` and `lan` in `/admin` -> **应用设置 -> 连接与权限** (or via `PUT /api/system/settings`), persisted in `Data/settings.json` with zero restart required.

---

## 5. Data Storage Layout (`Data/`)

The `Data/` directory is created automatically at startup and ignored by Git (`.gitignore`):

```text
Data/
├── settings.json           # Live route access settings (admin_access / attend_access)
├── groups/
│   └── group_<id>.json     # One plain-text JSON file per group (metadata + members)
└── courses/
    └── course_<id>.json    # One plain-text JSON file per course (metadata + Key + attendance_records)
```

---

## 6. Windows Firewall & Multi-IP Notes (LAN Access)

1. **Multiple Network Adapters / Proxy TUN (`198.18.x.x`)**:
   - The system automatically discovers all IPv4 interfaces and prioritizes physical LAN adapters (`以太网` / `WLAN` / `192.168.x.x`) over VPN/proxy TUN interfaces.
   - You can expand the topbar LAN IP switcher in `/admin` (or open **应用设置 -> 连接与权限**) to switch among all detected LAN IPs.
2. **If LAN phones/tablets cannot reach `http://<LAN-IP>:8000/attend` on Windows**:
   - Ensure the Windows network profile is set to **Private** (专用网络), or allow TCP port `8000` in Windows Defender Firewall (Administrator PowerShell):
     ```powershell
     New-NetFirewallRule -DisplayName "GraceAttend 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow
     ```

---

## 7. Next Step for Agents: Batch Operations & API Reference

Once the server is running on `http://127.0.0.1:8000`, read **[agentuse.md](./agentuse.md)** for the full REST API specification and Python batch workflows (batch creating groups/members/courses, manual start/end, time-partition overview analytics, storage inspection, and remote update checks).

---

## 8. Updating an Existing Installation

Either click **检查远程更新 -> 拉取并更新** inside `/admin` -> **应用设置 -> 应用更新**, or run:

```bash
git pull --ff-only origin master
uv sync
```

Then restart `uv run graceattend`.
