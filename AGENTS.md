# AGENTS.md — agy-omp-bridge

Zero-runtime-dependency MCP bridge and Antigravity sidebar plugin (MCP App) connecting Google Antigravity (`agy`) to local `oh-my-pi` (`omp`) headless workers, with unified multi-provider concurrency control and subscription quota tracking via `omp usage --json --redact`.

## 这是什么

- 英文主文档：[README.md](README.md)
- 简体中文文档：[README.zh-CN.md](README.zh-CN.md)
- 开源许可：[LICENSE](LICENSE)（MIT）与 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
- 状态：活跃
- 安装目标：`~/.gemini/config/plugins/agy-omp-bridge/`（可用 `AGY_CONFIG_DIR` 覆盖 Antigravity 配置根目录）

## 边界

- 本项目自包含：只读写本目录（构建安装产物由 `install.mjs` 复制到 `~/.gemini/config/plugins/agy-omp-bridge/`），不跨项目引用、修改或依赖其他本地项目文件。
- 严禁在仓库或日志中输出任何明文 API Key / Token；所有凭据仅在内存中按需读取并在日志与返回值中脱敏。
- 临时文件放本目录 `tmp/`，任务结束清理。
- 运行时零第三方依赖：`omp-mcp.mjs` 与 `lib/*.mjs` 只使用 Node.js 内置模块；`node_modules` 仅用于构建 `ui/panel.html`。

## 目录结构

```
agy-omp-bridge/
├─ LICENSE                  # MIT License
├─ .github/
│  └─ workflows/
│     └─ ci.yml             # GitHub Actions CI (check + test + build:ui on Linux/Windows)
├─ THIRD-PARTY-NOTICES.md   # 第三方组件、灵感来源与许可声明
├─ README.md                # 英文主文档
├─ README.zh-CN.md          # 简体中文文档
├─ AGENTS.md
├─ package.json
├─ package-lock.json
├─ plugin.json
├─ omp-mcp.mjs              # MCP stdio server + MCP App resource host
├─ install.mjs              # Copy & register plugin into ~/.gemini/config/plugins/agy-omp-bridge
├─ uninstall.mjs            # Clean uninstall
├─ selftest.mjs             # End-to-end MCP & live omp verification
├─ assets/
│  └─ logo.svg
├─ lib/
│  ├─ constants.mjs
│  ├─ omp-bin.mjs           # Locate omp executable & version
│  ├─ settings.mjs          # Persistent settings (~/.omp/agent/agy-omp-bridge.json)
│  ├─ catalog.mjs           # Read ~/.omp/agent/{config.yml,models.yml,models.db,agent.db}
│  ├─ omp-quota.mjs         # Universal multi-provider quota fetcher via omp usage --json --redact
│  ├─ agy-theme.mjs         # Resolve active Antigravity theme & CSP-safe wallpaper data URL
│  ├─ run-store.mjs         # Persistent run history & live event log
│  └─ omp-runner.mjs        # Headless omp --mode=json spawner, NDJSON parser & watchdogs
├─ ui-src/
│  ├─ index.html
│  ├─ styles.css
│  └─ app.ts                # MCP App sidebar UI (@modelcontextprotocol/ext-apps)
├─ ui/
│  └─ panel.html            # Single-file bundled MCP App output
├─ test/                    # Offline unit tests (node --test test/*.test.mjs)
└─ scripts/
   └─ build-ui.mjs          # esbuild single-HTML bundler
```

## 常用命令

```bash
npm run check             # Syntax-check all ESM modules
npm test                  # Run offline unit tests (zero external calls)
npm run build:ui          # Bundle ui-src/ into ui/panel.html
npm run selftest          # Run end-to-end MCP + live omp tests (makes real omp calls)
npm run setup             # Install plugin into ~/.gemini/config/plugins/agy-omp-bridge
npm run uninstall-bridge  # Remove the installed plugin directory
```

## 关键约束（改动前必读）

- **零运行时依赖**：`omp-mcp.mjs` 与 `lib/*.mjs` 仅使用 Node.js >= 22.5 内置模块（含 `node:sqlite`），部署目录无需 `node_modules`。
- **无头避坑参数**：调用 `omp.exe` 时默认带 `-p --mode=json --no-pty --no-title`（默认带 `--no-extensions`，避免触发交互式/视觉扩展），prompt 统一经 `stdin` 写入，避免 Windows 32KB 命令行上限。
- **权限映射**：`read-only` 映射为 `--no-tools --tools=read,glob,grep,find,web_search`；`workspace-write` 映射为 `--tools=read,glob,grep,find,edit,write,bash,todo,web_search`；`full` 继承用户默认工具。
- **进程树清理**：Windows 下取消或超时必须用 `taskkill /PID <pid> /T /F` 杀整棵子进程树，避免 `omp` 派生子进程残留。
- **文档与代码一致**：功能、环境变量、MCP 工具或界面行为变化时，同步更新 `README.md`、`README.zh-CN.md` 与 `THIRD-PARTY-NOTICES.md`。

## 记录

- 2026-12-21：新建项目并完成初版开发、自测与插件安装。
- 2026-12-22：补充开源许可与中英双语文档（`LICENSE`、`THIRD-PARTY-NOTICES.md`、`README.md`、`README.zh-CN.md`）。
