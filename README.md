# agy-omp-bridge

Zero-runtime-dependency MCP bridge and Antigravity sidebar plugin (MCP App) for delegating coding & reasoning subtasks from **Google Antigravity (`agy`)** to local **`oh-my-pi` (`omp`)** headless workers — with unified **OpenCode Go** concurrency throttling, live quota monitoring, streaming sidebar dashboard, and seamless `omp --resume` handoff into Tern.

## Features

- **Zero Runtime Dependencies**: Runs purely on Node.js (`>= 22.5`, tested on `v24.19.0` with built-in `node:sqlite`).
- **Focused AI Tool Surface (6 Tools)**:
  - `omp_list_models`: Discovers authenticated & custom `omp` models (e.g., `opencode-go/deepseek-v4.1-flash`, `opencode-go/muse-ember-1.1`) plus configured `config.yml` roles.
  - `omp_run`: Single synchronous headless `omp` execution with `model`, `thinking`, `permission_mode`, `cwd`, and `session_id` resume.
  - `omp_run_parallel`: Run 2+ independent tasks truly in parallel within a single MCP call (even mixing models like DeepSeek + Muse Ember 1.1) behind one shared concurrency pool to protect OpenCode Go from 429 rate limits.
  - `omp_start` / `omp_wait` / `omp_cancel`: Async background jobs with progress notifications and full process-tree cancellation.
- **Antigravity Sidebar MCP App (`OMP Bridge`)**:
  - Live & historical run viewer with thinking/tool-call timeline, one-click Stop, and `omp --resume <session_id>` copy button for taking over sessions in Tern.
  - Direct **0-AGY-Token** quick prompt launcher right inside the sidebar.
  - Real-time **OpenCode Go** 5h / weekly / monthly quota dashboard.
  - Persistent settings editor (default model, thinking effort, permission mode, concurrency cap, timeouts).

## Quick Start

```bash
npm install
npm run build:ui
npm run selftest
npm run setup
```

See [AGENTS.md](AGENTS.md) for architecture boundaries and maintenance rules.
