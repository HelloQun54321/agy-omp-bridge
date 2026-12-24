<p align="center">
  <strong>English</strong> &nbsp;·&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="./assets/logo.svg" width="76" alt="agy-omp-bridge logo" />
</p>

<h1 align="center">agy-omp-bridge</h1>

<p align="center">
  <strong>Zero-runtime-dependency MCP bridge &amp; sidebar plugin connecting Google Antigravity to local <code>oh-my-pi</code> (<code>omp</code>) workers.</strong><br />
  Keep planning, review, and high-level judgment in Antigravity — offload heavy codebase exploration, routine coding, and parallel reviews to any model authenticated in <code>omp</code>.
</p>

<p align="center">
  <a href="https://github.com/HelloQun54321/agy-omp-bridge/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/HelloQun54321/agy-omp-bridge/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-F59E0B?style=flat-square" /></a>
  <img alt="Node.js 22.5+" src="https://img.shields.io/badge/Node.js-22.5%2B-3C873A?style=flat-square&amp;logo=node.js&amp;logoColor=white" />
  <img alt="Zero Runtime Deps" src="https://img.shields.io/badge/Runtime%20Deps-0-10B981?style=flat-square" />
  <img alt="MCP App" src="https://img.shields.io/badge/MCP-App-6366F1?style=flat-square" />
  <img alt="oh-my-pi" src="https://img.shields.io/badge/Worker-oh--my--pi-FF8C2B?style=flat-square" />
</p>

---

## Why `agy-omp-bridge`?

- **Works with any `omp` provider, zero duplicate keys** — Authenticate once in `omp` (`omp login`, env vars, or `~/.omp/agent/models.yml`) for Anthropic Claude, OpenAI Codex, GitHub Copilot, OpenCode Go, DeepSeek, Gemini, OpenRouter, or local Ollama. The bridge auto-discovers your models, roles, and supported subscription quotas without ever storing API keys.
- **Unified concurrency pool** — `omp_run`, `omp_run_parallel`, `omp_start`, and sidebar-launched runs share one global slot pool (default `16`) with automatic queueing, wait/cancel controls, and full process-tree cleanup.
- **Borderless timeline & inline diffs** — Watch workers live in the Antigravity sidebar with streaming italic Markdown thinking blocks, elapsed timers, aggregated tool-icon strips, native red/green inline diffs, and per-run telemetry (`in / out / cache / ttft / tok/s`).
- **Live steering & `/btw` side questions** — Runs natively on `omp --mode rpc`: redirect a running worker with a live `steer` interjection, or ask a Tern-style borderless `/btw` side question that never interrupts or pollutes the main session.
- **Live fallback awareness** — If `omp` automatically falls back to another model mid-run (e.g., rate limit or region error), the sidebar updates the active model in real time with a `fallback` tag and an inline model-switch pill.
- **Native theme & wallpaper sync** — Reads your active Antigravity theme plugin locally at runtime (including wallpapers as CSP-safe `data:` URIs) so the sidebar blends seamlessly into your workspace.
- **Prompt-cache friendly & zero runtime deps** — Spawns your local `omp` binary directly over stdio without modifying `omp` internals or rewriting request prefixes. Uses only Node.js built-ins (including `node:sqlite`); the installed plugin needs no `node_modules`.

---

## Quick Start

### Prerequisites

- **Node.js ≥ 22.5** (required for built-in `node:sqlite`)
- **[oh-my-pi (`omp`)](https://omp.sh)** installed and authenticated locally
- **Google Antigravity**

### Install

Clone the repository and run the same three commands on **Windows, macOS, or Linux**:

```bash
npm install        # build-time devDependencies only (esbuild + MCP Apps SDK)
npm run build:ui   # bundle ui-src/ into single-file ui/panel.html
npm run setup      # install plugin to ~/.gemini/config/plugins/agy-omp-bridge/
```

Restart Antigravity (or refresh **Installed Plugins**), then open **OMP Bridge** from the left sidebar or side-pane `+` menu.

- **Update:** `git pull` and re-run the three commands above.
- **Uninstall:** `npm run uninstall-bridge`.

---

## How to Use

### 1. Authenticate in `omp` (auto-discovered)

Sign in or configure providers on the `omp` side — nothing needs to be re-entered in the bridge:

```bash
omp login          # OAuth / subscription providers (Claude, Codex, Copilot, OpenCode Go, etc.)
```

Custom OpenAI-compatible endpoints and API-key models in `~/.omp/agent/models.yml` or environment variables are picked up automatically as well. When you open **OMP Bridge**, your available models, roles, and supported subscription quotas (`omp usage --json --redact`) appear right away. If you only use metered APIs or local models, the quota section hides itself cleanly.

### 2. Configure defaults in the Sidebar

Open **OMP Bridge → Settings** to control:

- **Model & Thinking** — searchable model picker + thinking effort (`off` → `max`).
- **Permission Mode** — choose how much access workers get:

| Mode | Capabilities |
| :--- | :--- |
| `read-only` *(default)* | Read, search, glob, grep, and web search only. |
| `workspace-write` | Read/search + edit, write, bash, and todo in the workspace. |
| `full` | Inherits `omp`'s default tool set and configured MCP servers. |

- **Allow caller overrides** *(default: off)* — keeps your sidebar Settings strictly enforced unless you explicitly allow the calling model to override `model`, `thinking`, `permission_mode`, or `tools`.
- **Auto-generated titles** — lightweight-model titles for runs, optionally following a dedicated title model.
- **Concurrency, timeouts, and Extensions / Skills / Rules** — saved to `~/.omp/agent/agy-omp-bridge.json`.

### 3. Delegate from Chat — or launch with 0 AGY tokens

- **From Antigravity chat:** Ask Antigravity to offload research, coding, or review tasks to `omp` (single, parallel, or background).
- **From the OMP Bridge sidebar:** Click **+ New** to send prompts straight to `omp` without spending any Antigravity tokens. Watch live progress, inspect inline red/green diffs, send follow-ups in the same session, stop runaway jobs, or take over the current session in Tern with one click (auto-copies `omp --resume <session_id>` when Tern isn't detected; `TERN_BIN` overrides the path).

<details>
<summary><strong>Optional: Auto-delegation snippet for Antigravity global rules (<code>~/.gemini/config/AGENTS.md</code>)</strong></summary>

By default, the bridge's MCP instructions stay passive and only trigger when you mention `omp`. If you want Antigravity to offload heavy work automatically:

```markdown
- Delegate broad codebase research, routine multi-file coding/refactoring, unit tests, and independent code review to `agy-omp-bridge_omp-bridge` (`omp_run` for single tasks, `omp_run_parallel` for 2+ independent slices, `omp_start`/`omp_wait` for long background jobs).
- Always pass `cwd` (the active project path) and omit `model`, `thinking`, and `permission_mode` so the bridge's saved Settings stay in control.
- Keep planning, architectural decisions, visual review, and final diff/test verification in Antigravity.
```

</details>

---

## MCP Tools

The bridge exposes 8 tools to Antigravity (internal sidebar actions use `_meta.ui.visibility: ["app"]` and stay hidden from the model):

| Tool | Key Parameters | Purpose |
| :--- | :--- | :--- |
| `omp_list_models` | `include_quota?` | List authenticated/custom `omp` models, roles, bridge defaults, and optional live subscription quotas. |
| `omp_run` | `task`, `cwd`, `session_id?`, `timeout?` | Run a single synchronous headless `omp` worker and return its answer, `session_id`, usage, and cost. |
| `omp_run_parallel` | `tasks[]`, default `cwd` | Run 2+ independent workers concurrently in one MCP call, sharing the global slot pool. |
| `omp_start` | `task`, `cwd`, `session_id?`, `timeout?` | Launch a background worker and return a `job_id` immediately. |
| `omp_wait` | `job_id` / `job_ids[]`, `wait_timeout?` | Wait for one or more background jobs without cancelling them on wait timeout. |
| `omp_cancel` | `job_id` / `run_id` | Cancel a running job and terminate its entire process tree. |
| `omp_steer` | `job_id` / `run_id`, `message` | Inject mid-run corrective guidance into an active job without interrupting it. |
| `omp_btw` | `job_id` / `run_id` / `session_id?`, `cwd?`, `question`, `record_id?` | Ask a native `/btw` side question reusing the session's context and prompt cache, without interrupting or polluting main history (not for polling progress). |

`omp_start` supports both a single `task` and a batch `tasks` array for background dispatch. Pair it with `node wait-run.mjs <job_id...>` in a background terminal process to wait without blocking the chat, sleep at zero quota, and wake the main model automatically on completion.

*(Optional `model`, `thinking`, `permission_mode`, and `tools` overrides are accepted only when **Allow caller overrides** is enabled in Settings.)*

---

## Architecture

```mermaid
flowchart LR
    subgraph HOST["Google Antigravity"]
        AI["Agent Chat<br/>MCP Client"]
        PANEL["OMP Bridge Sidebar<br/>MCP App UI"]
    end

    subgraph BRIDGE["agy-omp-bridge (Zero Runtime Deps)"]
        MCP["omp-mcp.mjs<br/>MCP stdio Server"]
        POOL["Concurrency Pool<br/>Queue + Slot Cap"]
        STORE["Catalog · Settings<br/>Quota · RunStore"]
        THEME["agy-theme.mjs<br/>Theme &amp; Wallpaper Sync"]
    end

    subgraph LOCAL["Local Machine"]
        OMP["Headless omp Workers<br/>omp -p --mode=json --no-pty"]
        AGENT["~/.omp/agent<br/>config · models · db"]
        USAGE["omp usage --json --redact"]
        AGYCFG["~/.gemini/config<br/>Active Theme Plugin"]
        TERM["External Terminal / Tern<br/>omp --resume session_id"]
    end

    AI -->|"8 MCP tools"| MCP
    PANEL -->|"App-only tools"| MCP
    MCP --> POOL
    MCP --> STORE
    MCP --> THEME
    STORE --> AGENT
    STORE --> USAGE
    THEME --> AGYCFG
    POOL -->|"stdin + NDJSON"| OMP
    OMP -.->|"session_id"| PANEL
    PANEL -.->|"copy resume cmd"| TERM
```

---

## Configuration & Development

<details>
<summary><strong>Environment variables (optional overrides)</strong></summary>

Settings saved in the sidebar UI always take precedence over `OMP_BRIDGE_*` environment defaults.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `OMP_BIN` | auto-detected | Explicit path to the `omp` executable (otherwise probed from common paths and `PATH`). |
| `OMP_AGENT_DIR` | `~/.omp/agent` | Local `omp` data directory (`config.yml`, `models.yml`, `models.db`, `agent.db`, bridge settings & history). |
| `AGY_CONFIG_DIR` | `~/.gemini/config` | Antigravity config directory used for plugin installation and active theme lookup. |
| `OMP_BRIDGE_SETTINGS` | `$OMP_AGENT_DIR/agy-omp-bridge.json` | Persistent sidebar settings file path. |
| `OMP_BRIDGE_RUNS_DIR` | `$OMP_AGENT_DIR/agy-omp-bridge-runs` | Persistent run history directory. |
| `OMP_BRIDGE_MODEL` | unset (`omp` default) | Default model fallback. |
| `OMP_BRIDGE_THINKING` | `high` | Default thinking depth (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). |
| `OMP_BRIDGE_PERMISSION_MODE` | `read-only` | Default permission preset (`read-only`, `workspace-write`, `full`). |
| `OMP_BRIDGE_MAX_CONCURRENT` | `16` | Global concurrency pool size. |
| `OMP_BRIDGE_TIMEOUT` | `900` | Per-task wall timeout in seconds (`10`–`1800`). |
| `OMP_BRIDGE_STARTUP_TIMEOUT` | `120` | Startup watchdog timeout in seconds (`10`–`600`). |
| `OMP_BRIDGE_IDLE_TIMEOUT` | `300` | Idle watchdog timeout in seconds (`30`–`3600`). |
| `OMP_BRIDGE_EXTENSIONS` | `false` | Enable `omp` extensions (`false` passes `--no-extensions`). |
| `OMP_BRIDGE_SKILLS` | `true` | Enable `omp` skills (`false` passes `--no-skills`). |
| `OMP_BRIDGE_RULES` | `true` | Enable `omp` rules (`false` passes `--no-rules`). |
| `OMP_BRIDGE_ALLOW_CALLER_OVERRIDE` | `false` | Allow MCP callers to override saved model/thinking/permission settings. |
| `OMP_BRIDGE_AUTO_TITLE` | `true` | Auto-generate concise conversation titles. |
| `OMP_BRIDGE_TITLE_MODEL` | unset (lightweight role) | Model used to generate conversation titles. |

</details>

```bash
npm run check             # syntax-check all ESM modules
npm test                  # offline unit tests (zero external calls)
npm run build:ui          # rebuild single-file ui/panel.html after editing ui-src/
npm run selftest          # end-to-end live MCP + omp check (makes real model calls)
npm run uninstall-bridge  # remove installed plugin
```

See [AGENTS.md](./AGENTS.md) for codebase layout and contributor guidelines.

---

## Credits & Acknowledgments

- **[agy-dsh-bridge](./THIRD-PARTY-NOTICES.md)** (MIT, Copyright (c) 2026 agy-dsh-bridge contributors) — the sidebar MCP App UI skeleton (`ui-src/*`) was inspired by and adapted from `agy-dsh-bridge`. Its full MIT license and copyright notice are preserved in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
- **[oh-my-pi (`omp`)](https://omp.sh)** — the local headless coding agent powering worker execution and unified subscription quota reporting (`omp usage`).
- **[Tern](https://github.com/stencil-hq/tern)** (MIT) — visual inspiration for the borderless timeline and inline diff aesthetics, and external terminal handoff naming. Unofficial and unaffiliated; no Tern source code or assets are included in this repository.
- **MCP Apps SDK & bundled UI dependencies** — `@modelcontextprotocol/ext-apps`, `zod`, and transitive dependencies bundled into `ui/panel.html` are listed in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).

## License

Released under the [MIT License](./LICENSE).

---

<p align="center">
  <a href="./README.zh-CN.md">简体中文文档</a> &nbsp;·&nbsp; <a href="./LICENSE">MIT License</a> &nbsp;·&nbsp; <a href="./THIRD-PARTY-NOTICES.md">Third-Party Notices</a>
</p>
