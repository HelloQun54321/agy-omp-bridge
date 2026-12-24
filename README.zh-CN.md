<p align="center">
  <a href="./README.md">English</a> &nbsp;·&nbsp; <strong>简体中文</strong>
</p>

<p align="center">
  <img src="./assets/logo.svg" width="76" alt="agy-omp-bridge logo" />
</p>

<h1 align="center">agy-omp-bridge</h1>

<p align="center">
  <strong>零运行时依赖的 MCP 桥接器与 Antigravity 侧边栏插件（MCP App）</strong><br />
  把规划、架构决策与最终验收留在 Antigravity，将重度代码调研、常规编码、多路并行与独立 Review 交给本地 <code>oh-my-pi</code>（<code>omp</code>）子代理执行。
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

## 核心特性

- **通用多 Provider，零重复配置 Key** — 只要在本地 `omp` 完成登录或配置（`omp login`、环境变量或 `~/.omp/agent/models.yml`），Anthropic Claude、OpenAI Codex、GitHub Copilot、OpenCode Go、DeepSeek、Gemini、OpenRouter、本地 Ollama 等均会自动识别；插件本身不保存任何明文 API Key。
- **原生 `omp --mode rpc`：运行中 `steer` 纠偏与 `/btw` 旁路提问** — 基于 `omp --mode rpc` 与 2 分钟短保活会话池，无论从侧边栏还是主模型侧，都可以在运行中实时插话纠偏（`steer`），或以 Tern 框式无边框卡片发起 `/btw` 旁路提问，复用当前上下文与 Prompt Cache，不打扰主任务也不污染主会话。
- **非阻塞批量派发与零额度自动唤醒** — `omp_run`、`omp_run_parallel`、批量 `omp_start` 与侧栏直发共享同一套全局并发池（默认 `16`）。长任务用 `omp_start` 配合后台终端 `wait-run.mjs` 等待，期间不锁死 Antigravity 对话框、主模型零额度休眠，任务完成即自动唤醒汇报。
- **无边框时间轴、行内红绿 Diff 与自动起名** — 在侧边栏实时查看流式斜体 Markdown 思考过程与跳秒计时、工具图标聚合条、`edit`/`write` 行内红绿 Diff、单次遥测数据（`in / out / cache / ttft / tok/s`），并由轻量模型在后台异步生成简洁对话标题。
- **实时模型回退与中断保护** — 运行中若触发 `omp` 自动回退切换模型，侧边栏实时刷新并标注 `回退` 标签与居中切换胶囊；若遇超时或中断，自动保留最后一轮半篇流式结论、最近工具步骤与可续跑 `session_id` 提示。
- **一键 Tern 接管 & AGY 主题壁纸同步** — 自动探测本机 [Tern](https://github.com/stencil-hq/tern) 并直接开新标签页或窗口接管当前会话（未安装时自动走三层兜底复制 `omp --resume` 命令）；同时自动汇总多套餐额度并同步当前 Antigravity 主题配色与壁纸。
- **Prompt Cache 友好 · 零运行时依赖** — 纯外部 CLI 进程桥，不修改 `omp` 底层与请求前缀；服务端仅使用 Node.js 内置模块（含 `node:sqlite`），安装目录无需 `node_modules`。

---

## 快速开始

### 前置条件

- **Node.js ≥ 22.5**（需使用内置 `node:sqlite`）
- **[oh-my-pi（`omp`）](https://omp.sh)** 已安装并在本机完成认证
- **Google Antigravity**

### 安装

克隆仓库后，在 **Windows / macOS / Linux** 根目录执行相同的三条命令：

```bash
npm install        # 仅安装构建侧栏 UI 所需的 devDependencies（esbuild + MCP Apps SDK）
npm run build:ui   # 将 ui-src/ 打包为单文件 ui/panel.html
npm run setup      # 安装插件到 ~/.gemini/config/plugins/agy-omp-bridge/
```

重启 Antigravity（或在 **Installed Plugins** 中刷新插件），即可从左侧边栏或右侧辅助面板 `+` 菜单打开 **OMP Bridge**。

- **更新：** `git pull` 后重新执行上述三条命令。
- **卸载：** `npm run uninstall-bridge`。

---

## 使用方法

### 1. 在 `omp` 侧登录或配置模型（自动识别）

所有账号与模型均在 `omp` 侧管理，无需在插件中重复填 Key：

```bash
omp login          # 登录订阅/OAuth 账号（Claude、Codex、Copilot、OpenCode Go 等）
```

你在 `~/.omp/agent/models.yml` 中配置的自定义 OpenAI 兼容渠道或环境变量 API Key 同样会被自动发现。打开 **OMP Bridge** 后，模型列表、角色与受支持的订阅额度会自动就位；如果你仅使用按量 API 或本地 Ollama，额度区域会自动隐藏，不会弹出报错。

### 2. 在侧边栏设置默认策略

进入 **OMP Bridge → 设置**，集中管理子代理行为：

- **默认模型与思考深度** — 支持搜索过滤全部可用模型，思考深度可在 `off` 到 `max` 间切换。
- **权限模式** — 按信任边界控制子代理工具集：

| 模式 | 工具能力 |
| :--- | :--- |
| `read-only` *（默认）* | 仅限读取、搜索、定位与网页搜索（适合调研与审查）。 |
| `workspace-write` | 在工作区内读写文件、执行 shell 命令与管理任务。 |
| `full` | 完整继承 `omp` 默认工具集与本机已配置的 MCP。 |

- **允许调用方覆盖** *（默认关闭）* — 关闭时严格锁定你的侧边栏设置，防止调用方擅自覆盖模型、思考深度、权限模式、工具白名单或超时时长；开启后允许按需传参覆盖。
- **自动生成对话标题** *（默认开启）* — 新任务发起时在后台由轻量角色（`tiny` → `commit` → `smol`）或你指定的标题模型异步生成简洁标题，不阻塞主任务。
- **并发数、超时及 Extensions / Skills / Rules 开关** — 持久化至 `~/.omp/agent/agy-omp-bridge.json`。

### 3. 在对话中委派，或在侧边栏 0-Token 直发

- **在 Antigravity 对话中委派**：让主模型把代码检索、多文件改动或独立 Review 交给 `omp`（短任务用同步 `omp_run`/`omp_run_parallel`，长任务用 `omp_start` 配合 `wait-run.mjs` 不锁对话、零额度自动唤醒）。任务运行中，主模型还可通过 `omp_steer` 中途改需求，或用 `omp_btw` 零污染旁路核实细节。
- **在侧边栏直接发起**：点 **+ 新建** 可绕过 Antigravity 主模型直接驱动 `omp`（不消耗 AGY 额度）；详情页可实时看思考过程与红绿 Diff，**运行中直接发文字即可 `steer` 实时纠偏，输入 `/btw <问题>` 或点亮 `btw` 胶囊可随时发起旁路提问**，也可随时停止或一键在 Tern 中接管当前会话（未检测到 Tern 时自动复制 `omp --resume <session_id>` 命令，支持 `TERN_BIN` 自定义路径）。

<details>
<summary><strong>可选：让 Antigravity 主动委派的全局规则模板（<code>~/.gemini/config/AGENTS.md</code>）</strong></summary>

插件默认遵循被动触发（仅在你主动提及 `omp` 时调用）。如果希望主模型自动把编码、查仓等重 I/O 任务分流给 `omp`，可在 `~/.gemini/config/AGENTS.md` 中加入类似约束：

```markdown
- 凡涉及大范围代码库检索、常规多文件编码与重构、单测编写或独立 Code Review，优先委派给 `agy-omp-bridge_omp-bridge`。
- 预计短耗时任务用 `omp_run` / `omp_run_parallel`；预计耗时较长的任务优先用 `omp_start`（支持单任务或 `tasks[]` 批量），再用后台 `run_command`（`WaitMsBeforeAsync: 500`）执行其返回的 `wait_command` 后结束回合休眠，等待完成自动唤醒。
- 需求中途变化时用 `omp_steer` 纠偏；需要零污染核实细节时用 `omp_btw`（不要用它轮询进度）。
- 始终传入项目绝对路径 `cwd`，并省略 `model`、`thinking`、`permission_mode` 参数，完全遵循侧边栏 Settings 配置。
- 主模型保留架构规划、视觉审图、关键决策与最终 diff/测试验收。
```

</details>

---

## MCP 工具

桥接器向 Antigravity 模型暴露 8 个工具（侧边栏内部交互工具均标记为 `_meta.ui.visibility: ["app"]`，对模型隐藏）：

| 工具 | 常用参数 | 用途 |
| :--- | :--- | :--- |
| `omp_list_models` | `include_quota?` | 列出已认证与自定义 `omp` 模型、角色、当前默认设置，可选附带多套餐实时额度摘要。 |
| `omp_run` | `task`, `cwd`, `session_id?`, `timeout?` | 同步执行单个无头 `omp` 任务，返回结果、可续聊的 `session_id`、用量与费用。 |
| `omp_run_parallel` | `tasks[]`, 默认 `cwd` | 在一次 MCP 调用内真正并行运行 2+ 个独立子任务，共享全局并发池。 |
| `omp_start` | `task` / `tasks[]`, `cwd`, `session_id?`, `timeout?` | 立即在后台启动单个或批量任务，返回 `job_id`/`job_ids` 与 `wait_command`（配合 `wait-run.mjs` 实现不锁对话、零额度自动唤醒）。 |
| `omp_wait` | `job_id` / `job_ids[]`, `wait_timeout?` | 等待后台任务完成或查看当前内存进度（工具次数与耗时），等待超时不会取消正在运行的任务。 |
| `omp_cancel` | `job_id` / `run_id` | 优先通过 RPC `abort` 优雅取消运行中的任务，超时兜底终止整棵子进程树。 |
| `omp_steer` | `job_id` / `run_id`, `message` | 向运行中的任务注入实时纠偏指令，不中断当前进程。 |
| `omp_btw` | `job_id` / `run_id` / `session_id?`, `cwd?`, `question`, `record_id?` | 发起原生 `/btw` 旁路提问，复用会话上下文与 prompt cache，不打断任务也不污染主会话历史（勿用于轮询进度）。 |

*（`model`、`thinking`、`permission_mode`、`tools` 与 `timeout` 参数仅在设置页开启 **允许调用方覆盖** 后生效。）*

---

## 架构概览

```mermaid
flowchart LR
    subgraph HOST["Google Antigravity"]
        AI["主对话<br/>MCP 客户端"]
        BG["后台终端进程<br/>wait-run.mjs 自动唤醒"]
        PANEL["OMP Bridge 侧边栏<br/>MCP App UI"]
    end

    subgraph BRIDGE["agy-omp-bridge（零运行时依赖）"]
        MCP["omp-mcp.mjs<br/>MCP stdio 服务"]
        POOL["并发池与 RPC 会话池<br/>排队 · 2 分钟短保活"]
        STORE["模型目录 · 设置 · 自动起名<br/>多套餐额度 · 运行记录"]
        THEME["agy-theme.mjs<br/>主题与壁纸同步"]
    end

    subgraph LOCAL["本机环境"]
        OMP["omp RPC 工作进程<br/>omp --mode=rpc --no-pty"]
        AGENT["~/.omp/agent<br/>config · models · runs"]
        USAGE["omp usage --json --redact"]
        AGYCFG["~/.gemini/config<br/>当前激活主题插件"]
        TERM["Tern / 外部终端<br/>omp --resume session_id"]
    end

    AI -->|"8 个 MCP 工具"| MCP
    PANEL -->|"App-only 工具"| MCP
    BG -.->|"fs.watch *.result.json"| AGENT
    BG -.->|"退出自动唤醒"| AI
    MCP --> POOL
    MCP --> STORE
    MCP --> THEME
    STORE --> AGENT
    STORE --> USAGE
    THEME --> AGYCFG
    POOL -->|"NDJSON RPC (prompt / steer / btw)"| OMP
    OMP -.->|"session_id"| PANEL
    PANEL -.->|"一键接管 / 剪贴板回退"| TERM
```

---

## 高级配置与开发

<details>
<summary><strong>环境变量（可选覆盖默认值）</strong></summary>

侧边栏保存的设置优先级始终高于以下 `OMP_BRIDGE_*` 默认环境变量。

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `OMP_BIN` | 自动探测 | 指定 `omp` 可执行文件路径（未设置时自动探测常见路径与 `PATH`）。 |
| `TERN_BIN` | 自动探测 | 指定用于一键接管的 `tern` 可执行文件路径（未设置时自动探测 `PATH`、Windows 卸载注册表与常见目录）。 |
| `OMP_AGENT_DIR` | `~/.omp/agent` | 本地 `omp` 数据目录（`config.yml`、`models.yml`、`models.db`、`agent.db`、桥接设置与运行历史）。 |
| `AGY_CONFIG_DIR` | `~/.gemini/config` | Antigravity 配置目录（插件安装位置与激活主题解析）。 |
| `OMP_BRIDGE_SETTINGS` | `$OMP_AGENT_DIR/agy-omp-bridge.json` | 侧边栏持久化设置 JSON 路径。 |
| `OMP_BRIDGE_RUNS_DIR` | `$OMP_AGENT_DIR/agy-omp-bridge-runs` | 持久化运行历史目录。 |
| `OMP_BRIDGE_MODEL` | 未设置（跟随 `omp`） | 默认模型兜底。 |
| `OMP_BRIDGE_THINKING` | `high` | 默认思考深度（`off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`）。 |
| `OMP_BRIDGE_PERMISSION_MODE` | `read-only` | 默认权限预设（`read-only` / `workspace-write` / `full`）。 |
| `OMP_BRIDGE_MAX_CONCURRENT` | `16` | 全局并发池上限。 |
| `OMP_BRIDGE_TIMEOUT` | `900` | 单任务墙钟超时（秒，`10`–`1800`）。 |
| `OMP_BRIDGE_STARTUP_TIMEOUT` | `120` | 启动看门狗超时（秒，`10`–`600`）。 |
| `OMP_BRIDGE_IDLE_TIMEOUT` | `300` | 空闲看门狗超时（秒，`30`–`3600`）。 |
| `OMP_BRIDGE_RPC_KEEPALIVE_SEC` | `120` | 已完成 RPC 进程的空闲保活秒数（`0` 表示跑完立即关闭）。 |
| `OMP_BRIDGE_EXTENSIONS` | `false` | 是否启用 `omp` 扩展（`false` 时附带 `--no-extensions`）。 |
| `OMP_BRIDGE_SKILLS` | `true` | 是否启用 `omp` skills（`false` 时附带 `--no-skills`）。 |
| `OMP_BRIDGE_RULES` | `true` | 是否启用 `omp` rules（`false` 时附带 `--no-rules`）。 |
| `OMP_BRIDGE_ALLOW_CALLER_OVERRIDE` | `false` | 是否允许 MCP 调用方覆盖侧边栏保存的模型、思考深度、权限模式、工具白名单与超时设置。 |
| `OMP_BRIDGE_AUTO_TITLE` | `true` | 是否在后台异步自动生成简洁对话标题。 |
| `OMP_BRIDGE_TITLE_MODEL` | 未设置（跟随轻量角色） | 生成对话标题所用的模型。 |

</details>

```bash
npm run check             # 语法检查全部 ESM 模块
npm test                  # 离线单元测试（零外部调用）
npm run build:ui          # 修改 ui-src/ 后重新打包单文件 ui/panel.html
npm run selftest          # 端到端真实 MCP + omp 验证（会发起真实模型调用）
npm run uninstall-bridge  # 卸载已安装插件
```

目录结构与开发约束详见 [AGENTS.md](./AGENTS.md)。

---

## 致谢与声明

- **[agy-dsh-bridge](./THIRD-PARTY-NOTICES.md)**（MIT，Copyright (c) 2026 agy-dsh-bridge contributors）—— 本项目的侧栏 MCP App UI 骨架（`ui-src/*`）受其启发并基于其改写，完整 MIT 许可与原版权声明保留在 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
- **[oh-my-pi（`omp`）](https://omp.sh)** —— 底层无头 coding agent，负责实际模型执行与统一多套餐额度查询（`omp usage`）。
- **[Tern](https://github.com/stencil-hq/tern)**（MIT）—— 无边框时间轴与行内 Diff 的视觉排版灵感来源，以及外部终端续聊接管的命名参考。本项目为独立非官方项目，与 Tern 无隶属或背书关系，不包含其任何源码或素材。
- **MCP Apps SDK 与打包依赖** —— 打包进 `ui/panel.html` 的 `@modelcontextprotocol/ext-apps`、`zod` 等前端依赖许可均记录于 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。

## 开源许可

本项目基于 [MIT License](./LICENSE) 开源。

---

<p align="center">
  <a href="./README.md">English README</a> &nbsp;·&nbsp; <a href="./LICENSE">MIT License</a> &nbsp;·&nbsp; <a href="./THIRD-PARTY-NOTICES.md">Third-Party Notices</a>
</p>
