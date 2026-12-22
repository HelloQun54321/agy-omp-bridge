<p align="center">
  <strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="./assets/logo.svg" width="72" alt="agy-omp-bridge logo" />
</p>

<h1 align="center">agy-omp-bridge</h1>

<p align="center">
  <strong>Zero-runtime-dependency MCP bridge &amp; Antigravity sidebar plugin (MCP App)</strong><br />
  Delegate coding and reasoning subtasks from Google Antigravity (<code>agy</code>) to local <code>oh-my-pi</code> (<code>omp</code>) headless workers.<br />
  Works with every <code>omp</code> provider — Anthropic Claude, OpenAI Codex, GitHub Copilot, OpenCode Go, DeepSeek, Gemini, OpenRouter, local Ollama, and custom <code>models.yml</code>.
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <img alt="Node.js 22.5+" src="https://img.shields.io/badge/Node.js-%E2%89%A5%2022.5-3C873A?logo=node.js&amp;logoColor=white" />
  <img alt="Zero runtime dependencies" src="https://img.shields.io/badge/Zero%20Runtime%20Deps-0-brightgreen" />
  <img alt="MCP App" src="https://img.shields.io/badge/MCP-App-6E56CF" />
  <img alt="oh-my-pi worker" src="https://img.shields.io/badge/worker-oh--my--pi-FF9E44" />
</p>

---

## Highlights

| Capability | What you get |
| --- | --- |
| **Zero runtime dependencies** | `omp-mcp.mjs` and `lib/*.mjs` use only Node.js ≥ 22.5 built-in modules, including `node:sqlite` for reading local omp data. The installed plugin directory needs no `node_modules`. |
| **Unified concurrency pool & queueing** | `omp_run`, `omp_run_parallel`, `omp_start`, and sidebar-launched runs share one global concurrency pool (`maxConcurrent`, default `16`). Extra work waits in a queue; `omp_wait` observes background jobs and `omp_cancel` terminates the full process tree. |
| **Strict Settings, optional Caller Overrides** | Default model, thinking depth, permission mode, concurrency, timeouts, and Extensions/Skills/Rules switches are managed from the sidebar Settings and persisted to `~/.omp/agent/agy-omp-bridge.json`. Caller-supplied `model`, `thinking`, `permission_mode`, and `tools` are ignored unless **Allow caller overrides** is enabled. |
| **Live model sync & fallback awareness** | Reads the local omp catalog on demand from `~/.omp/agent/` (`config.yml`, `models.yml`, `models.db`, and `agent.db`). During runs, fallback model switches are shown as requested → actual with an inline `fallback` tag, alongside centered event pills for model and retry events. |
| **Tern-style borderless timeline** | Streaming italic Markdown thinking blocks with an elapsed timer, an aggregated tool-icon strip per step group, inline red/green diff code comparison (including native `omp` diff output), and a telemetry footer (`in / out / cache / ttft / tok/s`). |
| **Antigravity theme & wallpaper sync** | Resolves the active Antigravity plugin theme at runtime and inlines its wallpaper as a CSP-compatible `data:` URI. Theme assets are read locally; no wallpaper files are distributed in this repository. |
| **Prompt-cache friendly** | A pure CLI process bridge: it spawns `omp` directly, does not modify omp internals, and does not rewrite request prefixes, keeping omp's own prompt-cache behavior intact. |
| **One-click resume handoff** | Runs expose a resumable `session_id`; the sidebar copies `omp --resume <session_id>` for handoff to an external terminal or Tern. |
| **Universal provider & subscription quotas** | Auto-discovers every authenticated `omp` provider (Anthropic Claude, OpenAI Codex, GitHub Copilot, OpenCode Go, DeepSeek, Gemini, OpenRouter, local Ollama, and custom `models.yml`) and displays all supported subscription quota windows from `omp usage --json --redact`. Pure metered-API or local-model setups hide the quota UI automatically. Run history persists under `~/.omp/agent/agy-omp-bridge-runs/`. |
| **0-AGY-token sidebar launcher** | Start omp tasks directly from the OMP Bridge sidebar without spending AGY model tokens (`omp_ui_run_send`). |

## Architecture

```mermaid
flowchart LR
    subgraph HOST["Google Antigravity"]
        AI["Agent chat<br/>MCP client"]
        PANEL["OMP Bridge sidebar<br/>MCP App UI"]
    end

    subgraph BRIDGE["agy-omp-bridge · zero runtime dependencies"]
        MCP["omp-mcp.mjs<br/>MCP stdio server"]
        POOL["Global concurrency pool<br/>queue + concurrency cap"]
        STORE["Settings · model catalog<br/>quota · run store"]
        THEME["agy-theme.mjs<br/>theme + wallpaper resolver"]
        UI["App-only UI tools<br/>settings · runs · prompt launcher"]
    end

    subgraph LOCAL["Local machine"]
        OMP["Headless omp workers<br/>omp -p --mode=json --no-pty"]
        CATALOG["~/.omp/agent<br/>config.yml · models.yml · models.db · agent.db"]
        QUOTA["omp usage --json --redact"]
        AGYCFG["~/.gemini/config<br/>active theme plugin + wallpaper"]
        OUT["External terminal / Tern<br/>omp --resume session_id"]
    end

    AI -->|"6 model-facing MCP tools"| MCP
    PANEL -->|"app-only MCP tools"| MCP
    MCP --> POOL
    MCP --> STORE
    MCP --> UI
    STORE --> CATALOG
    STORE --> QUOTA
    UI --> THEME
    THEME --> AGYCFG
    POOL -->|"stdin prompt + NDJSON stream"| OMP
    OMP -.->|"session_id"| PANEL
    PANEL -.->|"copy command"| OUT
```

## Quick Start

### Prerequisites

- **Node.js ≥ 22.5** (uses the built-in `node:sqlite` module).
- **oh-my-pi (`omp`) CLI** installed and authenticated locally (`omp login`, environment variables, or `~/.omp/agent/models.yml`; `OMP_BIN` can point to the binary).
- **Google Antigravity** installed; it hosts the plugin and the OMP Bridge sidebar.

### Install and update

Run the same commands from the repository root on Windows, macOS, or Linux:

```bash
npm install        # install devDependencies for building the sidebar UI
npm run build:ui   # bundle ui-src/ into ui/panel.html
npm run setup      # install the plugin into ~/.gemini/config/plugins/agy-omp-bridge/
```

| Command | What it does |
| --- | --- |
| `npm install` | Installs build-time devDependencies (`esbuild`, `@modelcontextprotocol/ext-apps`). Runtime code uses only Node.js built-ins. |
| `npm run build:ui` | Bundles `ui-src/` into the single-file MCP App `ui/panel.html`. |
| `npm run setup` | Runs `install.mjs`: copies `omp-mcp.mjs`, `plugin.json`, `README.md`, `lib/`, `ui/`, and `assets/` into `~/.gemini/config/plugins/agy-omp-bridge/` (or `$AGY_CONFIG_DIR/plugins/agy-omp-bridge/`) and writes `mcp_config.json`. |

Restart Antigravity (or refresh Installed Plugins), then open **OMP Bridge** from the sidebar or auxiliary pane. To update, pull the latest changes and repeat the same three commands. To remove the installed plugin, run `npm run uninstall-bridge`.

> **Heads-up:** `npm run selftest` executes a real end-to-end MCP session and performs live headless `omp` calls (it expects a working, authenticated `omp` setup and may consume quota on your configured providers). Run it only when live calls are acceptable.

### Environment variables

**Core**

| Variable | Default | Description |
| --- | --- | --- |
| `OMP_BIN` | auto-detected | Path to the `omp` executable. When unset, the bridge probes common install locations and `PATH` (`where.exe omp` / `which omp`). |
| `OMP_AGENT_DIR` | `~/.omp/agent` | omp data directory used for `config.yml`, `models.yml`, `models.db`, `agent.db`, settings, and run history. |
| `AGY_CONFIG_DIR` | `~/.gemini/config` | Antigravity config directory used for plugin installation and active-theme/wallpaper lookup. |

Provider credentials, custom models, and subscription quota data are managed by `omp` itself (`omp login`, environment variables, or `~/.omp/agent/models.yml`). The bridge reads them locally and never stores API keys; quota tracking runs `omp usage --json --redact`.

**Bridge tuning** (saved sidebar settings override these defaults)

| Variable | Default | Description |
| --- | --- | --- |
| `OMP_BRIDGE_SETTINGS` | `$OMP_AGENT_DIR/agy-omp-bridge.json` | Persistent sidebar settings JSON path. |
| `OMP_BRIDGE_MODEL` | unset (omp default) | Default model override. |
| `OMP_BRIDGE_THINKING` | `high` | Default thinking level: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. |
| `OMP_BRIDGE_PERMISSION_MODE` | `read-only` | Default permission preset: `read-only`, `workspace-write`, `full`. |
| `OMP_BRIDGE_MAX_CONCURRENT` | `16` | Global concurrency pool size. |
| `OMP_BRIDGE_TIMEOUT` | `900` | Default per-task wall timeout in seconds (`10`–`1800`). |
| `OMP_BRIDGE_STARTUP_TIMEOUT` | `120` | Startup watchdog timeout in seconds (`10`–`600`). |
| `OMP_BRIDGE_IDLE_TIMEOUT` | `300` | Idle watchdog timeout in seconds (`30`–`3600`). |
| `OMP_BRIDGE_EXTENSIONS` | `false` | Enable omp extensions (`false` passes `--no-extensions`). |
| `OMP_BRIDGE_SKILLS` | `true` | Enable omp skills (`false` passes `--no-skills`). |
| `OMP_BRIDGE_RULES` | `true` | Enable omp rules (`false` passes `--no-rules`). |
| `OMP_BRIDGE_ALLOW_CALLER_OVERRIDE` | `false` | Allow MCP callers to override settings (`model`, `thinking`, `permission_mode`, `tools`). |
| `OMP_BRIDGE_RUNS_DIR` | `$OMP_AGENT_DIR/agy-omp-bridge-runs` | Persistent run-history directory. |

### Settings and permission modes

Sidebar settings are stored in `~/.omp/agent/agy-omp-bridge.json` (override with `OMP_BRIDGE_SETTINGS`) and take precedence over environment defaults. The Settings tab edits the default model (with a searchable picker), thinking depth, permission mode, **Allow caller overrides**, global concurrency, default/idle timeouts, and the Extensions / Skills / Rules switches.

Unless **Allow caller overrides** is enabled (default off), MCP callers cannot override `model`, `thinking`, `permission_mode`, or `tools`; the saved settings are enforced.

| `permission_mode` | `omp` flags | Capabilities |
| --- | --- | --- |
| `read-only` *(default)* | `--no-tools --tools=read,glob,grep,find,web_search` | Read-only research, review, and web search. |
| `workspace-write` | `--tools=read,glob,grep,find,edit,write,bash,todo,web_search` | Edit files and run shell commands in the workspace. |
| `full` | inherits `omp` defaults | Inherits `omp`'s default tool set and configured MCPs. |

## How to Use

1. **Sign in or configure models on the `omp` side (auto-discovered).** Run `omp login` in a terminal, or configure environment variables / `~/.omp/agent/models.yml`. `agy-omp-bridge` automatically reads `omp`'s authenticated models, roles, and supported subscription quotas — there is no need to re-enter API keys inside the plugin.
2. **Delegate from Antigravity chat.** Ask the primary model to delegate a subtask to `omp`, or add a short primary/secondary routing rule to your Antigravity global rules (`~/.gemini/config/AGENTS.md`) so it hands off proactively. For example:
   ```text
   For coding, refactoring, and repository research subtasks, prefer delegating to omp via omp_run / omp_start; keep planning and final review in Antigravity.
   ```
3. **Monitor and launch with 0 AGY tokens from the sidebar.** The top-bar quota chip follows the default model's provider and shows each subscription window (hover for reset times); the detail view streams thinking, live tool calls, and red/green diffs; Settings holds the default model, permission mode, concurrency, and timeouts; one click copies `omp --resume <session_id>` for handoff to an external terminal or Tern.

## MCP Tools

The bridge exposes six model-facing MCP tools. The sidebar additionally uses app-only tools marked `_meta.ui.visibility: ["app"]`, which are hidden from the AI model.

| Tool | Mode | Key parameters | Capability |
| --- | --- | --- | --- |
| `omp_list_models` | Model-facing | `include_quota?` | Lists authenticated and custom `omp` models plus `config.yml` roles and bridge defaults; optionally includes a live multi-provider subscription quota summary from `omp usage --json --redact`. |
| `omp_run` | Model-facing | `task`, `cwd`, `model?`, `thinking?`, `permission_mode?`, `session_id?`, `tools?`, `timeout?` | Runs one synchronous headless `omp` task; returns the final answer, resumable `session_id`, usage, and cost. |
| `omp_run_parallel` | Model-facing | `tasks[]`, default `cwd`/`model`/`thinking`/`permission_mode` | Runs 2+ independent tasks truly in parallel within one MCP call (per-item overrides supported) behind the shared concurrency pool. |
| `omp_start` | Model-facing | `task`, `cwd`, `model?`, `thinking?`, `permission_mode?`, `session_id?`, `tools?`, `timeout?` | Starts an asynchronous background task and immediately returns a `job_id`. |
| `omp_wait` | Model-facing | `job_id` or `job_ids[]`, `wait_timeout?` | Waits for one or more background jobs; a wait timeout does not cancel running jobs. |
| `omp_cancel` | Model-facing | `job_id` (or `run_id`) | Cancels a running job and terminates its full process tree. |

## OMP Bridge Sidebar

- **Subagents / Runs:** live and historical run viewer with streaming timeline, one-click Stop, follow-up prompts, and a one-click `omp --resume <session_id>` copy button.
- **New run:** direct 0-AGY-token prompt launcher with model, permission, and working-directory selection.
- **Settings:** default model picker, thinking depth, permission mode, caller-override switch, concurrency, timeouts, Extensions / Skills / Rules switches, resume default; shows environment/provider discovery and a short pointer to local `omp` account management.
- **Subscription quotas:** finds every supported subscription provider through `omp usage --json --redact`, renders each provider's quota windows with reset times in Settings, and keeps a compact top-bar chip that follows the default model's provider. Pure metered-API or local Ollama setups hide the quota UI automatically.
- **Theme sync:** active Antigravity theme seeds and optional wallpaper (CSP-safe `data:` URI) resolved locally at runtime.
- **Chinese / English UI:** the sidebar itself supports an in-panel language toggle.

## Development

```bash
npm run check             # syntax-check all ESM modules
npm run build:ui          # rebuild ui/panel.html after editing ui-src/
npm run selftest          # live MCP + omp verification (real omp calls)
npm run uninstall-bridge  # remove the installed plugin directory
```

See [AGENTS.md](./AGENTS.md) for architecture boundaries and maintenance rules.

## Credits & Acknowledgments

- **[agy-dsh-bridge](./THIRD-PARTY-NOTICES.md)** (MIT, Copyright (c) 2026 agy-dsh-bridge contributors) — the sidebar MCP App UI skeleton (`ui-src/*`) was inspired by and adapted from `agy-dsh-bridge`. Quota tracking is now implemented natively from `omp usage --json --redact` and is not derived from `agy-dsh-bridge`. Its MIT license is preserved in full in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
- **oh-my-pi (`omp`)** — the local headless coding agent that performs the actual model execution. This repository invokes `omp` as an external CLI and does not bundle its source code.
- **Tern** ([github.com/stencil-hq/tern](https://github.com/stencil-hq/tern), MIT) — inspiration for the timeline and inline-diff visual aesthetics and for external terminal handoff naming. This project is unofficial and has no affiliation with, sponsorship from, or endorsement by Tern; no Tern source code or assets are included in this repository.
- **MCP Apps SDK & bundled front-end dependencies** — `@modelcontextprotocol/ext-apps`, `zod`, and their transitive dependencies are bundled into `ui/panel.html`; their notices and licenses are recorded in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).

Google Antigravity and all other product names, logos, and trademarks are the property of their respective owners.

## License

This project is licensed under the [MIT License](./LICENSE). Third-party components and inspiration sources are documented in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).

---

<p align="center">
  <a href="./README.zh-CN.md">简体中文文档</a> · <a href="./LICENSE">MIT License</a> · <a href="./THIRD-PARTY-NOTICES.md">Third-Party Notices</a>
</p>
