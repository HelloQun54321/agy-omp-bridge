<p align="center">
  <a href="./README.md">English</a> | <strong>简体中文</strong>
</p>

<p align="center">
  <img src="./assets/logo.svg" width="72" alt="agy-omp-bridge logo" />
</p>

<h1 align="center">agy-omp-bridge</h1>

<p align="center">
  <strong>零运行时依赖的 MCP 桥接器与 Antigravity 侧边栏插件（MCP App）</strong><br />
  将 Google Antigravity（<code>agy</code>）中的编码与推理子任务委派给本地 <code>oh-my-pi</code>（<code>omp</code>）无头工作进程。<br />
  兼容所有 <code>omp</code> Provider —— Anthropic Claude、OpenAI Codex、GitHub Copilot、OpenCode Go、DeepSeek、Gemini、OpenRouter、本地 Ollama 与自定义 <code>models.yml</code>。
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <img alt="Node.js 22.5+" src="https://img.shields.io/badge/Node.js-%E2%89%A5%2022.5-3C873A?logo=node.js&amp;logoColor=white" />
  <img alt="Zero runtime dependencies" src="https://img.shields.io/badge/Zero%20Runtime%20Deps-0-brightgreen" />
  <img alt="MCP App" src="https://img.shields.io/badge/MCP-App-6E56CF" />
  <img alt="oh-my-pi worker" src="https://img.shields.io/badge/worker-oh--my--pi-FF9E44" />
</p>

---

## 功能亮点

| 能力 | 说明 |
| --- | --- |
| **零运行时依赖** | `omp-mcp.mjs` 与 `lib/*.mjs` 仅使用 Node.js ≥ 22.5 内置模块，包括用于读取本地 omp 数据的 `node:sqlite`。安装后的插件目录无需 `node_modules`。 |
| **统一并发池与排队控制** | `omp_run`、`omp_run_parallel`、`omp_start` 以及侧边栏发起的运行共享同一个全局并发池（`maxConcurrent`，默认 `16`）。超额任务自动排队；`omp_wait` 等待后台任务，`omp_cancel` 终止整棵进程树。 |
| **严格 Settings 管控与可选 Caller Overrides** | 默认模型、思考深度、权限模式、并发数、超时以及 Extensions/Skills/Rules 开关由侧边栏 Settings 管理，并持久化到 `~/.omp/agent/agy-omp-bridge.json`。除非开启 **允许调用方覆盖（Allow caller overrides）**，否则忽略调用方传入的 `model`、`thinking`、`permission_mode` 与 `tools`。 |
| **实时模型同步与自动 Fallback 回退感知** | 按需从 `~/.omp/agent/` 下的本地文件（`config.yml`、`models.yml`、`models.db`、`agent.db`）读取 omp 模型目录。运行过程中发生模型回退时，以“请求模型 → 实际模型”展示并附行内 `fallback` 回退标签；模型切换与重试事件以居中事件胶囊呈现。 |
| **Tern 风格无边框排版时间轴** | 流式斜体 Markdown 思考块并带思考计时、步骤组内的工具图标聚合条、行内红绿 Diff 代码对比（支持 `omp` 原生 diff 输出），以及遥测底栏（`in / out / cache / ttft / tok/s`）。 |
| **自动同步 Antigravity 激活主题壁纸** | 运行时解析当前激活的 Antigravity 插件主题，并将其壁纸内联为 CSP 兼容的 `data:` URI。主题资源纯本地读取，本仓库不随仓库分发任何壁纸文件。 |
| **Prompt Cache 友好** | 纯 CLI 进程桥：直接启动 `omp` 进程，不修改 omp 底层实现，也不改写请求前缀，保留 omp 自身的 prompt cache 行为。 |
| **一键复制 `omp --resume <session_id>`** | 每次运行都会返回可续聊的 `session_id`；侧边栏可一键复制 `omp --resume <session_id>` 命令，交接至外部终端或 Tern。 |
| **通用多 Provider 与订阅额度** | 自动识别所有已认证的 `omp` Provider（Anthropic Claude、OpenAI Codex、GitHub Copilot、OpenCode Go、DeepSeek、Gemini、OpenRouter、本地 Ollama 与自定义 `models.yml`），并通过 `omp usage --json --redact` 展示所有受支持的订阅额度窗口。纯按量 API 或本地模型环境会自动隐藏额度 UI；运行历史持久化在 `~/.omp/agent/agy-omp-bridge-runs/`。 |
| **0-AGY-Token 侧栏快捷发起** | 直接在 OMP Bridge 侧边栏发起 omp 任务，不消耗 AGY 模型 Token（`omp_ui_run_send`）。 |

## 架构

```mermaid
flowchart LR
    subgraph HOST["Google Antigravity"]
        AI["Agent 对话<br/>MCP 客户端"]
        PANEL["OMP Bridge 侧边栏<br/>MCP App UI"]
    end

    subgraph BRIDGE["agy-omp-bridge · 零运行时依赖"]
        MCP["omp-mcp.mjs<br/>MCP stdio 服务"]
        POOL["全局并发池<br/>排队与并发上限"]
        STORE["Settings · 模型目录<br/>额度 · 运行记录"]
        THEME["agy-theme.mjs<br/>主题与壁纸解析"]
        UI["App-only UI 工具<br/>设置 · 运行 · 快捷发起"]
    end

    subgraph LOCAL["本地环境"]
        OMP["无头 omp 工作进程<br/>omp -p --mode=json --no-pty"]
        CATALOG["~/.omp/agent<br/>config.yml · models.yml · models.db · agent.db"]
        QUOTA["omp usage --json --redact"]
        AGYCFG["~/.gemini/config<br/>激活主题插件与壁纸"]
        OUT["外部终端 / Tern<br/>omp --resume session_id"]
    end

    AI -->|"6 个面向模型的 MCP 工具"| MCP
    PANEL -->|"仅 App 可见的 MCP 工具"| MCP
    MCP --> POOL
    MCP --> STORE
    MCP --> UI
    STORE --> CATALOG
    STORE --> QUOTA
    UI --> THEME
    THEME --> AGYCFG
    POOL -->|"stdin 传入 prompt + NDJSON 流"| OMP
    OMP -.->|"session_id"| PANEL
    PANEL -.->|"复制命令"| OUT
```

## Quick Start

### 前置条件

- **Node.js ≥ 22.5**（使用内置 `node:sqlite` 模块）。
- **oh-my-pi（`omp`）CLI** 已安装并在本地完成登录认证（`omp login`、环境变量或 `~/.omp/agent/models.yml`；也可通过 `OMP_BIN` 指定路径）。
- **Google Antigravity** 已安装；插件与 OMP Bridge 侧边栏运行在 Antigravity 中。

### 安装与更新

在 Windows、macOS、Linux 上，于仓库根目录执行相同的命令：

```bash
npm install        # 安装构建侧栏 UI 所需的 devDependencies
npm run build:ui   # 将 ui-src/ 打包为 ui/panel.html
npm run setup      # 安装插件到 ~/.gemini/config/plugins/agy-omp-bridge/
```

| 命令 | 作用 |
| --- | --- |
| `npm install` | 安装构建期 devDependencies（`esbuild`、`@modelcontextprotocol/ext-apps`）。运行时代码只使用 Node.js 内置模块。 |
| `npm run build:ui` | 将 `ui-src/` 打包为单文件 MCP App：`ui/panel.html`。 |
| `npm run setup` | 运行 `install.mjs`：把 `omp-mcp.mjs`、`plugin.json`、`README.md`、`lib/`、`ui/` 与 `assets/` 复制到 `~/.gemini/config/plugins/agy-omp-bridge/`（或 `$AGY_CONFIG_DIR/plugins/agy-omp-bridge/`），并生成 `mcp_config.json`。 |

安装完成后重启 Antigravity（或刷新已安装插件），然后在侧边栏或辅助面板打开 **OMP Bridge**。更新时拉取最新代码并重复上述三条命令即可；卸载已安装插件可运行 `npm run uninstall-bridge`。

> **注意：** `npm run selftest` 会执行真实的端到端 MCP 会话，并发起真实的无头 `omp` 调用（需要可用的、已认证的 `omp` 环境，且可能消耗你所配置 Provider 的额度）。仅在你确实希望执行真实调用时运行。

### 环境变量

**核心变量**

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `OMP_BIN` | 自动探测 | `omp` 可执行文件路径。未设置时会探测常见安装位置与 `PATH`（`where.exe omp` / `which omp`）。 |
| `OMP_AGENT_DIR` | `~/.omp/agent` | omp 数据目录，用于读取 `config.yml`、`models.yml`、`models.db`、`agent.db`，以及保存设置与运行历史。 |
| `AGY_CONFIG_DIR` | `~/.gemini/config` | Antigravity 配置目录，用于插件安装路径与激活主题/壁纸解析。 |

Provider 凭据、自定义模型与订阅额度数据均由 `omp` 自身管理（`omp login`、环境变量或 `~/.omp/agent/models.yml`）。插件仅在本地读取，不保存 API Key；额度跟踪通过 `omp usage --json --redact` 完成。

**桥接调优变量**（侧边栏保存的设置优先于这些默认值）

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `OMP_BRIDGE_SETTINGS` | `$OMP_AGENT_DIR/agy-omp-bridge.json` | 侧边栏持久化设置 JSON 路径。 |
| `OMP_BRIDGE_MODEL` | 未设置（跟随 omp 默认） | 默认模型覆盖。 |
| `OMP_BRIDGE_THINKING` | `high` | 默认思考深度：`off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`。 |
| `OMP_BRIDGE_PERMISSION_MODE` | `read-only` | 默认权限预设：`read-only`、`workspace-write`、`full`。 |
| `OMP_BRIDGE_MAX_CONCURRENT` | `16` | 全局并发池大小。 |
| `OMP_BRIDGE_TIMEOUT` | `900` | 默认单任务墙钟超时（秒，`10`–`1800`）。 |
| `OMP_BRIDGE_STARTUP_TIMEOUT` | `120` | 启动看门狗超时（秒，`10`–`600`）。 |
| `OMP_BRIDGE_IDLE_TIMEOUT` | `300` | 空闲看门狗超时（秒，`30`–`3600`）。 |
| `OMP_BRIDGE_EXTENSIONS` | `false` | 是否启用 omp extensions（`false` 时附加 `--no-extensions`）。 |
| `OMP_BRIDGE_SKILLS` | `true` | 是否启用 omp skills（`false` 时附加 `--no-skills`）。 |
| `OMP_BRIDGE_RULES` | `true` | 是否启用 omp rules（`false` 时附加 `--no-rules`）。 |
| `OMP_BRIDGE_ALLOW_CALLER_OVERRIDE` | `false` | 是否允许 MCP 调用方覆盖设置（`model`、`thinking`、`permission_mode`、`tools`）。 |
| `OMP_BRIDGE_RUNS_DIR` | `$OMP_AGENT_DIR/agy-omp-bridge-runs` | 持久化运行历史目录。 |

### 设置与权限模式

侧边栏设置保存在 `~/.omp/agent/agy-omp-bridge.json`（可用 `OMP_BRIDGE_SETTINGS` 覆盖），并优先于环境变量默认值。设置页可编辑：默认模型（可搜索选择器）、思考深度、权限模式、**允许调用方覆盖**、全局并发数、单任务/空闲超时，以及 Extensions / Skills / Rules 开关。

除非开启 **允许调用方覆盖**（默认关闭），否则 MCP 调用方无法覆盖 `model`、`thinking`、`permission_mode` 或 `tools`，始终执行已保存的设置。

| `permission_mode` | `omp` 参数 | 能力 |
| --- | --- | --- |
| `read-only` *（默认）* | `--no-tools --tools=read,glob,grep,find,web_search` | 只读研究、审查与网页搜索。 |
| `workspace-write` | `--tools=read,glob,grep,find,edit,write,bash,todo,web_search` | 可编辑工作区文件并执行 shell 命令。 |
| `full` | 继承 `omp` 默认 | 继承 `omp` 默认工具集及已配置的 MCP。 |

## 使用方法

1. **在 `omp` 侧登录或配置模型（自动识别）**：在终端运行 `omp login`，或配置环境变量 / `~/.omp/agent/models.yml`。`agy-omp-bridge` 会自动读取 `omp` 已认证的模型、角色与受支持的订阅额度，无需在插件里重复填写 API Key。
2. **在 Antigravity 对话中委派**：可以直接要求主模型用 `omp` 委派子任务，也可以在 Antigravity 全局规则（`~/.gemini/config/AGENTS.md`）中配置主从分工规则，让主模型主动把编码/研究任务交给 `omp`。例如：
   ```text
   编码、重构与仓库调研类子任务优先通过 omp_run / omp_start 委派给 omp；规划与最终审阅留在 Antigravity。
   ```
3. **在侧边栏监控与 0-Token 发起**：顶部多套餐额度条会跟随默认模型所属 Provider 展示各订阅窗口（悬停可看重置时间）；详情页实时流式展示思考、工具调用与红绿 Diff；Settings 页集中管理默认模型、权限模式、并发与超时；运行结束可一键复制 `omp --resume <session_id>` 交接外部终端或 Tern。

## MCP Tools 速查表

桥接器向模型暴露 6 个 MCP 工具。侧边栏另外使用 `_meta.ui.visibility: ["app"]` 标记的 App-only 工具，这些工具对 AI 模型隐藏。

| 工具 | 类别 | 关键参数 | 主要能力 |
| --- | --- | --- | --- |
| `omp_list_models` | 面向模型 | `include_quota?` | 列出已认证及自定义 `omp` 模型、`config.yml` roles 与桥接默认值；可选附带通过 `omp usage --json --redact` 获取的实时多 Provider 订阅额度摘要。 |
| `omp_run` | 面向模型 | `task`、`cwd`、`model?`、`thinking?`、`permission_mode?`、`session_id?`、`tools?`、`timeout?` | 执行单个同步无头 `omp` 任务；返回最终答案、可续聊的 `session_id`、用量与费用。 |
| `omp_run_parallel` | 面向模型 | `tasks[]`、默认可选 `cwd`/`model`/`thinking`/`permission_mode` | 在一次 MCP 调用内真正并行运行 2+ 个独立任务（支持逐项覆盖），共享同一并发池。 |
| `omp_start` | 面向模型 | `task`、`cwd`、`model?`、`thinking?`、`permission_mode?`、`session_id?`、`tools?`、`timeout?` | 启动异步后台任务并立即返回 `job_id`。 |
| `omp_wait` | 面向模型 | `job_id` 或 `job_ids[]`、`wait_timeout?` | 等待一个或多个后台任务；等待超时不会取消正在运行的任务。 |
| `omp_cancel` | 面向模型 | `job_id`（或 `run_id`） | 取消正在运行的任务，并终止其整棵进程树。 |

## OMP Bridge 侧边栏

- **子代理 / 运行记录：** 实时与历史运行查看器，带流式时间轴、一键停止、追问输入框，以及一键复制 `omp --resume <session_id>`。
- **新建任务：** 0-AGY-Token 的侧栏快捷发起，可选择模型、权限模式与工作目录。
- **设置：** 默认模型选择器、思考深度、权限模式、调用方覆盖开关、并发数、超时、Extensions / Skills / Rules 开关、恢复默认；展示环境与渠道发现结果，并附本地 `omp` 账号管理提示。
- **订阅额度：** 通过 `omp usage --json --redact` 发现所有受支持的订阅 Provider，在设置页分套餐展示全部额度窗口与重置时间，并在顶栏保留跟随默认模型 Provider 的紧凑芯片。纯按量 API 或本地 Ollama 环境会自动隐藏额度 UI。
- **主题同步：** 本地运行时解析当前 Antigravity 主题种子与可选壁纸（CSP 兼容的 `data:` URI）。
- **中文 / 英文界面：** 侧边栏内置语言切换。

## 开发

```bash
npm run check             # 语法检查全部 ESM 模块
npm run build:ui          # 修改 ui-src/ 后重新构建 ui/panel.html
npm run selftest          # 真实 MCP + omp 端到端验证（会执行真实 omp 调用）
npm run uninstall-bridge  # 移除已安装的插件目录
```

架构边界与维护约束见 [AGENTS.md](./AGENTS.md)。

## 致谢与开源声明

- **[agy-dsh-bridge](./THIRD-PARTY-NOTICES.md)**（MIT，Copyright (c) 2026 agy-dsh-bridge contributors）——本项目的侧栏 MCP App UI 骨架（`ui-src/*`）受其启发并基于其改写。额度跟踪现已完全改由原生 `omp usage --json --redact` 实现，不再源自 `agy-dsh-bridge`。其 MIT 许可全文与原始版权声明已完整保留在 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) 中。
- **oh-my-pi（`omp`）**——执行实际模型推理的本地无头 coding agent。本仓库仅通过外部 CLI 调用 `omp`，不打包其源码。
- **Tern**（[github.com/stencil-hq/tern](https://github.com/stencil-hq/tern)，MIT）——时间轴与行内 Diff 视觉美学以及外部终端接管命名的灵感来源。本项目为独立非官方项目，与 Tern 无隶属、赞助或背书关系；本仓库不包含 Tern 的任何源码或素材。
- **MCP Apps SDK 与打包的前端依赖**——`@modelcontextprotocol/ext-apps`、`zod` 及其传递依赖被打包进 `ui/panel.html`，其许可与声明记录在 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) 中。

Google Antigravity 及其他产品名称、徽标与商标均归其各自所有者所有。

## 开源许可

本项目基于 [MIT License](./LICENSE) 开源。第三方组件与灵感来源声明见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。

---

<p align="center">
  <a href="./README.md">English README</a> · <a href="./LICENSE">MIT License</a> · <a href="./THIRD-PARTY-NOTICES.md">Third-Party Notices</a>
</p>
