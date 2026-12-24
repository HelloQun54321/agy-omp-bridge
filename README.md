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
- **Native `omp --mode rpc` with live `steer` & `/btw`** — Runs workers over `omp --mode rpc` with short idle keepalive (default 2 min). Redirect a running worker mid-flight with `steer`, or ask Tern-style borderless `/btw` side questions (from either the sidebar or the main model) reusing live context and prompt cache without interrupting or polluting the main session.
- **Non-blocking batch dispatch & auto-wakeup** — `omp_run`, `omp_run_parallel`, batch `omp_start`, and sidebar runs share one global concurrency pool (default `16`). Pair `omp_start` with `wait-run.mjs` in a background terminal to keep Antigravity chat unlocked at zero idle tokens and wake the lead model automatically on completion.
- **Borderless timeline, inline diffs & smart titles** — Watch workers live in the sidebar with streaming italic Markdown thinking, elapsed timers, aggregated tool strips, red/green inline diffs, per-run telemetry (`in / out / cache / ttft / tok/s`), and async lightweight-model conversation titles.
- **Resilient execution & live fallback awareness** — Tracks real-time model fallbacks with a `fallback` tag and switch pill; on timeout or interruption, preserves the latest streaming partial output, recent steps, and an actionable `session_id` resume hint.
- **One-click Tern takeover & theme sync** — Open any session directly in [Tern](https://github.com/stencil-hq/tern) (new tab or window, falling back to a 3-layer system clipboard copy). Locally syncs your active Antigravity theme and wallpaper into the sidebar as CSP-safe `data:` URIs.
- **Prompt-cache friendly & zero runtime deps** — Drives your local `omp` binary directly over stdio without modifying `omp` internals or rewriting request prefixes. Uses only Node.js built-ins (including `node:sqlite`); the installed plugin needs no `node_modules`.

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

- **Allow caller overrides** *(default: off)* — keeps your sidebar Settings strictly enforced unless you explicitly allow the calling model to override `model`, `thinking`, `permission_mode`, `tools`, or `timeout`.
- **Auto-generated titles** *(default: on)* — asynchronously names each new run using a lightweight `omp` role (`tiny` → `commit` → `smol`) or a dedicated title model you choose.
- **Concurrency, timeouts, and Extensions / Skills / Rules** — saved to `~/.omp/agent/agy-omp-bridge.json`.

### 3. Delegate from Chat — or launch with 0 AGY tokens

- **From Antigravity chat:** Offload research, coding, or review to `omp` (sync `omp_run` / `omp_run_parallel`, or non-blocking `omp_start` + `wait-run.mjs` for long jobs). While a job is running, Antigravity can redirect it with `omp_steer` or query its context cleanly with `omp_btw`.
- **From the OMP Bridge sidebar:** Click **+ New** to send prompts straight to `omp` without spending any Antigravity tokens. Watch live thinking and red/green diffs, type directly while running to `steer` or prefix `/btw` (or toggle the `btw` pill) for non-intrusive side questions, stop runaway jobs, or click **Tern** to take over the session directly in Tern (auto-copies `omp --resume <session_id>` when Tern isn't installed; `TERN_BIN` overrides detection).

<details>
<summary><strong>Optional: Auto-delegation snippet for Antigravity global rules (<code>~/.gemini/config/AGENTS.md</code>)</strong></summary>

By default, the bridge's MCP instructions stay passive and only trigger when you mention `omp`. If you want Antigravity to offload heavy work automatically:

```markdown
- Delegate codebase exploration, routine multi-file coding/refactoring, unit tests, and independent code review to `agy-omp-bridge_omp-bridge`.
- Use `omp_run` / `omp_run_parallel` for short tasks; for longer work, use `omp_start` (single or `tasks[]` batch), run its returned `wait_command` in a background terminal (`WaitMsBeforeAsync: 500`), and end your turn to sleep at zero tokens until automatic wakeup.
- Use `omp_steer` only to redirect an active job when requirements change, and `omp_btw` for quick side clarifications without polluting the worker's main session.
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
| `omp_start` | `task` / `tasks[]`, `cwd`, `session_id?`, `timeout?` | Launch one or more background workers immediately and return `job_id`/`job_ids` plus a `wait_command` (`wait-run.mjs`) for non-blocking zero-token wakeup. |
| `omp_wait` | `job_id` / `job_ids[]`, `wait_timeout?` | Wait for background jobs or peek at live progress (`toolCount` + elapsed time) without cancelling running jobs on wait timeout. |
| `omp_cancel` | `job_id` / `run_id` | Cancel a running job via RPC `abort` with process-tree cleanup fallback. |
| `omp_steer` | `job_id` / `run_id`, `message` | Inject live corrective guidance into an active job without interrupting it. |
| `omp_btw` | `job_id` / `run_id` / `session_id?`, `cwd?`, `question`, `record_id?` | Ask a native `/btw` side question reusing the session's context and prompt cache, without interrupting or polluting main history (not for polling progress). |

*(Optional `model`, `thinking`, `permission_mode`, `tools`, and `timeout` overrides are accepted only when **Allow caller overrides** is enabled in Settings.)*

---

## Architecture

```mermaid
flowchart LR
    subgraph HOST["Google Antigravity"]
        AI["Agent Chat<br/>MCP Client"]
        BG["Background Terminal<br/>wait-run.mjs Wakeup"]
        PANEL["OMP Bridge Sidebar<br/>MCP App UI"]
    end

    subgraph BRIDGE["agy-omp-bridge (Zero Runtime Deps)"]
        MCP["omp-mcp.mjs<br/>MCP stdio Server"]
        POOL["Concurrency &amp; RPC Pool<br/>Queue + 2m Keepalive"]
        STORE["Catalog · Settings · Titles<br/>Quota · RunStore"]
        THEME["agy-theme.mjs<br/>Theme &amp; Wallpaper Sync"]
    end

    subgraph LOCAL["Local Machine"]
        OMP["omp RPC Workers<br/>omp --mode=rpc --no-pty"]
        AGENT["~/.omp/agent<br/>config · models · runs"]
        USAGE["omp usage --json --redact"]
        AGYCFG["~/.gemini/config<br/>Active Theme Plugin"]
        TERM["Tern / External Terminal<br/>omp --resume session_id"]
    end

    AI -->|"8 MCP tools"| MCP
    PANEL -->|"App-only tools"| MCP
    BG -.->|"fs.watch *.result.json"| AGENT
    BG -.->|"auto-wakeup on exit"| AI
    MCP --> POOL
    MCP --> STORE
    MCP --> THEME
    STORE --> AGENT
    STORE --> USAGE
    THEME --> AGYCFG
    POOL -->|"NDJSON RPC (prompt / steer / btw)"| OMP
    OMP -.->|"session_id"| PANEL
    PANEL -.->|"one-click takeover / copy"| TERM
```

---

## Configuration & Development

<details>
<summary><strong>Environment variables (optional overrides)</strong></summary>

Settings saved in the sidebar UI always take precedence over `OMP_BRIDGE_*` environment defaults.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `OMP_BIN` | auto-detected | Explicit path to the `omp` executable (otherwise probed from common paths and `PATH`). |
| `TERN_BIN` | auto-detected | Explicit path to the `tern` executable for one-click session takeover (otherwise probed from `PATH`, Windows Uninstall registry, and common paths). |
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
| `OMP_BRIDGE_RPC_KEEPALIVE_SEC` | `120` | Idle keepalive seconds for finished RPC workers before auto-exit (`0` disables keepalive). |
| `OMP_BRIDGE_EXTENSIONS` | `false` | Enable `omp` extensions (`false` passes `--no-extensions`). |
| `OMP_BRIDGE_SKILLS` | `true` | Enable `omp` skills (`false` passes `--no-skills`). |
| `OMP_BRIDGE_RULES` | `true` | Enable `omp` rules (`false` passes `--no-rules`). |
| `OMP_BRIDGE_ALLOW_CALLER_OVERRIDE` | `false` | Allow MCP callers to override saved model, thinking, permission, tools, and timeout settings. |
| `OMP_BRIDGE_AUTO_TITLE` | `true` | Auto-generate concise conversation titles asynchronously. |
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
