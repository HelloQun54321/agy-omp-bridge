#!/usr/bin/env node
// Zero-runtime-dependency MCP bridge & Antigravity MCP App server for oh-my-pi (`omp`).

import { randomBytes, createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { getActiveAgyTheme } from './lib/agy-theme.mjs';
import { loadOmpCatalog, sanitizeError, stripThinkingSuffix } from './lib/catalog.mjs';
import {
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_MCP_SERVER_KEY,
  getOmpAgentDir,
  MAX_TIMEOUT,
  MIN_TIMEOUT,
  PERMISSION_MODES,
  SERVER_VERSION,
  THINKING_LEVELS,
} from './lib/constants.mjs';
import { formatQuotaSummaryLine, getOmpUsageQuota } from './lib/omp-quota.mjs';
import { getOmpBinInfo } from './lib/omp-bin.mjs';
import {
  formatBatchProgressMessage,
  formatRunText,
  formatSingleProgressMessage,
  formatWaitProgressMessage,
  resolveRunTimeout,
} from './lib/omp-runner.mjs';
import { RpcSessionPool } from './lib/omp-rpc.mjs';
import { formatRunningWaitLine, RunStore } from './lib/run-store.mjs';
import { clampInt, resetUserSettings, resolveEffectiveSettings, writeUserSettings } from './lib/settings.mjs';
import { launchTernResume, writeSystemClipboard } from './lib/tern-bin.mjs';
import { createTitleQueue, generateRunTitle, pickTitleModel } from './lib/title-gen.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_HTML_PATH = path.join(HERE, 'ui', 'panel.html');
const APP_URI = 'ui://omp-bridge/panel.html';
const APP_MIME = 'text/html;profile=mcp-app';

const SERVER_INSTRUCTIONS = [
  'agy-omp-bridge connects Antigravity to local oh-my-pi (omp) headless workers and its configured model providers.',
  'Only invoke omp_run, omp_run_parallel, omp_start, omp_wait, omp_cancel, omp_steer, omp_btw, or omp_list_models when the user asks to offload/delegate work to omp or cross-check with omp.',
  'Use omp_steer only to inject mid-run corrective guidance into a running background/active omp job without interrupting its process, and omp_btw only for a zero-pollution side question against a running or recently finished omp session (reusing its context and prompt cache); never use omp_btw to poll progress.',
  'Use omp_list_models to inspect authenticated omp models and configured roles.',
  'Prefer omp_start (single task or a tasks[] batch) and run its returned wait_command in the background (e.g. run_command with WaitMsBeforeAsync: 500) then end your turn for non-blocking zero-token sleep and automatic wakeup (use omp_wait / omp_cancel for status and cancellation). Use blocking omp_run / omp_run_parallel only when the host has no background terminal wakeup or synchronous blocking is explicitly required.',
  'All workers share a single global concurrency pool (default 16, user-configurable with no hard upper cap; excess tasks queue automatically).',
  'By default, OMP Bridge strictly enforces the user settings (model, thinking, permission_mode) and ignores caller overrides unless the user enables "Caller overrides" in Settings; omit model/thinking/permission_mode unless explicitly requested.',
  'Always pass cwd=<active workspace path> when working in a project. Pass session_id (from an earlier omp_run) with the same cwd to continue a session; returned session_id values can also be taken over in Tern from the sidebar (opens a tab or window, or copies `omp --resume <session_id>` to the clipboard as a fallback).',
  'Avoid parallel writes to the same files: use permission_mode="read-only" for audits/research or isolate parallel writers by disjoint folders or git worktrees.',
].join(' ');

const runStore = new RunStore();
const titleQueue = createTitleQueue({ maxConcurrent: 4 });
// Module-level RPC session pool (OMP_BRIDGE_RPC_KEEPALIVE_SEC is resolved inside the pool).
const rpcPool = new RpcSessionPool();

// Global concurrency pool shared across all omp_run, omp_run_parallel, omp_start, and UI runs
let activeSlots = 0;
const slotQueue = []; // Array<{ resolve: (acquired: boolean) => void }>
let lastWorkspaceCwd = null;

function getMaxConcurrent() {
  const { effective } = resolveEffectiveSettings();
  const n = Number(effective.maxConcurrent);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : DEFAULT_MAX_CONCURRENT;
}

function drainSlotQueue() {
  const limit = getMaxConcurrent();
  while (activeSlots < limit && slotQueue.length > 0) {
    const waiter = slotQueue.shift();
    activeSlots += 1;
    waiter.resolve(true);
  }
}

function acquireSlot() {
  const limit = getMaxConcurrent();
  if (activeSlots < limit) {
    activeSlots += 1;
    return { promise: Promise.resolve(true), cancelWait: () => {}, queued: false };
  }
  let waiter = null;
  const promise = new Promise((resolve) => {
    waiter = { resolve };
    slotQueue.push(waiter);
  });
  const cancelWait = () => {
    if (!waiter) return;
    const idx = slotQueue.indexOf(waiter);
    if (idx >= 0) {
      slotQueue.splice(idx, 1);
      const r = waiter.resolve;
      waiter = null;
      r(false);
    }
  };
  return { promise, cancelWait, queued: true };
}

function releaseSlot() {
  activeSlots = Math.max(0, activeSlots - 1);
  drainSlotQueue();
}

// Active handles, background jobs, and duplicate-flight locks
const activeHandles = new Map(); // runId -> { cancel, requestId }
const backgroundJobs = new Map(); // jobId -> { id, runId, promise, done, result, createdAt }
const lockedSessions = new Set();
const lockedFingerprints = new Set();

function makeId(prefix = 'omp') {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

function fingerprint(task, cwd, model) {
  return createHash('sha256')
    .update(`${cwd || ''}\0${model || ''}\0${String(task || '').trim()}`)
    .digest('hex')
    .slice(0, 16);
}

// ---------- MCP JSON-RPC transport ----------

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  send({ jsonrpc: '2.0', id, error: err });
}

function notifyProgress(progressToken, progress, message) {
  if (progressToken === undefined || progressToken === null) return;
  send({
    jsonrpc: '2.0',
    method: 'notifications/progress',
    params: { progressToken, progress, message },
  });
}

function shortProgressTarget(raw, cwd) {
  if (!raw) return '';
  let s = String(raw).replace(/\s+/g, ' ').trim();
  if (cwd) {
    const normCwd = String(cwd).replace(/[\\/]+$/, '');
    if (s.toLowerCase().startsWith(normCwd.toLowerCase())) {
      s = s.slice(normCwd.length).replace(/^[\\/]+/, '');
    }
  }
  s = s.replace(/\\/g, '/');
  return s.length > 48 ? `${s.slice(0, 47)}…` : s;
}

function logErr(line) {
  process.stderr.write(`[omp-bridge] ${sanitizeError(line, cachedSecrets)}\n`);
}

let cachedSecrets = [];
function refreshSecretsFromCatalog(catalog) {
  if (catalog && Array.isArray(catalog.secrets)) {
    cachedSecrets = catalog.secrets;
  }
}

// ---------- Tool definitions ----------

function buildToolsList() {
  return [
    {
      name: 'omp_list_models',
      description: 'List authenticated and custom models configured in local oh-my-pi (omp), plus config.yml roles and bridge defaults.',
      inputSchema: {
        type: 'object',
        properties: {
          include_quota: {
            type: 'boolean',
            description: 'Also include live omp usage subscription quota summary (default false).',
          },
        },
      },
    },
    {
      name: 'omp_run',
      description:
        'Run a single synchronous headless oh-my-pi (omp) worker task. Returns final answer, resumable session_id, usage, and cost.',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'Prompt / task description for omp.' },
          cwd: { type: 'string', description: 'Absolute working directory for omp (pass active workspace path).' },
          model: {
            type: 'string',
            description: 'Optional model ID (e.g. "provider/model-id"). Omit to use bridge/omp default.',
          },
          thinking: {
            type: 'string',
            enum: THINKING_LEVELS,
            description: 'Optional thinking level: off, minimal, low, medium, high, xhigh, max.',
          },
          permission_mode: {
            type: 'string',
            enum: PERMISSION_MODES,
            description: 'Tool access preset: "read-only" (default), "workspace-write", or "full".',
          },
          session_id: {
            type: 'string',
            description: 'Optional session_id from a previous omp_run to continue that conversation (cwd must match).',
          },
          tools: {
            type: 'string',
            description: 'Optional comma-separated omp built-in tool override (e.g. "read,grep,find,bash").',
          },
          timeout: {
            type: 'integer',
            minimum: MIN_TIMEOUT,
            maximum: MAX_TIMEOUT,
            description: 'Wall timeout in seconds (10-1800).',
          },
        },
        required: ['task'],
      },
    },
    {
      name: 'omp_run_parallel',
      description:
        'Run 2 or more independent headless omp tasks truly in parallel within a single MCP call, sharing the global omp concurrency pool.',
      inputSchema: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Optional caller label for this subtask.' },
                task: { type: 'string', description: 'Prompt / task description.' },
                cwd: { type: 'string' },
                model: { type: 'string' },
                thinking: { type: 'string', enum: THINKING_LEVELS },
                permission_mode: { type: 'string', enum: PERMISSION_MODES },
                session_id: { type: 'string' },
                tools: { type: 'string' },
                timeout: { type: 'integer', minimum: MIN_TIMEOUT, maximum: MAX_TIMEOUT },
              },
              required: ['task'],
            },
          },
          cwd: { type: 'string', description: 'Default working directory applied to items that omit cwd.' },
          model: { type: 'string', description: 'Default model applied to items that omit model.' },
          thinking: { type: 'string', enum: THINKING_LEVELS },
          permission_mode: { type: 'string', enum: PERMISSION_MODES },
        },
        required: ['tasks'],
      },
    },
    {
      name: 'omp_start',
      description:
        'Start one asynchronous background omp task or a batch via tasks[], returning job_id/job_ids and a wait_command. For long tasks, run the returned wait_command in the background (e.g. run_command with WaitMsBeforeAsync: 500) for non-blocking zero-token sleep and automatic wakeup; omp_wait and omp_cancel remain available.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Optional caller label for a single background task.' },
          task: { type: 'string', description: 'Single task prompt. Omit when providing tasks[].' },
          tasks: {
            type: 'array',
            minItems: 1,
            description: 'Optional batch of background tasks; each item has the same fields as omp_run_parallel items.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Optional caller label for this subtask.' },
                task: { type: 'string', description: 'Prompt / task description.' },
                cwd: { type: 'string' },
                model: { type: 'string' },
                thinking: { type: 'string', enum: THINKING_LEVELS },
                permission_mode: { type: 'string', enum: PERMISSION_MODES },
                session_id: { type: 'string' },
                tools: { type: 'string' },
                timeout: { type: 'integer', minimum: MIN_TIMEOUT, maximum: MAX_TIMEOUT },
              },
              required: ['task'],
            },
          },
          cwd: { type: 'string', description: 'Default working directory (single task or fallback for tasks[]).' },
          model: { type: 'string', description: 'Default model (single task or fallback for tasks[]).' },
          thinking: { type: 'string', enum: THINKING_LEVELS },
          permission_mode: { type: 'string', enum: PERMISSION_MODES },
          session_id: { type: 'string' },
          tools: { type: 'string' },
          timeout: { type: 'integer', minimum: MIN_TIMEOUT, maximum: MAX_TIMEOUT },
        },
      },
    },
    {
      name: 'omp_wait',
      description: 'Wait for one or more background omp jobs (started via omp_start) to complete.',
      inputSchema: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'Single job_id to wait on.' },
          job_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Multiple job_ids to wait on together.',
          },
          wait_timeout: {
            type: 'integer',
            minimum: 1,
            maximum: 1800,
            description: 'Optional max seconds to wait before returning current status (does not cancel running jobs).',
          },
        },
      },
    },
    {
      name: 'omp_cancel',
      description: 'Cancel a running background omp job (terminates its full process tree).',
      inputSchema: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'job_id (or run_id) to cancel.' },
        },
        required: ['job_id'],
      },
    },
    {
      name: 'omp_steer',
      description:
        'Inject a real-time steer message into a running background/active omp job without interrupting its process. Use when the user changes requirements mid-task.',
      inputSchema: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'job_id (or run_id) of the running omp job.' },
          run_id: { type: 'string', description: 'Optional alias for job_id.' },
          message: { type: 'string', description: 'Steer guidance to inject into the running task.' },
        },
        required: ['message'],
      },
    },
    {
      name: 'omp_btw',
      description:
        'Ask a native /btw side question against a running or recently finished omp session, reusing its context and prompt cache without interrupting the task or polluting main session history. Use for mid-task clarifications or acceptance checks; do not poll progress with it.',
      inputSchema: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'job_id (or run_id) of a running or recently finished omp job.' },
          run_id: { type: 'string', description: 'Optional alias for job_id.' },
          session_id: { type: 'string', description: 'omp session_id to ask against when no job_id/run_id is given.' },
          cwd: { type: 'string', description: 'Optional working directory when resuming a session by session_id.' },
          question: { type: 'string', description: 'Side question answered with the session context.' },
          record_id: { type: 'string', description: 'Optional existing btw record_id to continue with a follow-up.' },
        },
        required: ['question'],
      },
    },
    // ---------- App-only UI entrypoints & panel tools (hidden from AI model) ----------
    {
      name: 'omp_open_panel',
      description: 'Open the OMP Bridge sidebar & aux pane dashboard.',
      inputSchema: { type: 'object', properties: {} },
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'OMP Bridge', hideFloatingComposer: true },
            { type: 'global', title: 'OMP Bridge' },
          ],
        },
      },
    },
    {
      name: 'omp_ui_snapshot',
      description: 'Fetch bridge status, models, effective settings, quota, and recent runs.',
      inputSchema: {
        type: 'object',
        properties: { refresh_quota: { type: 'boolean' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_save_settings',
      description: 'Persist OMP Bridge settings patch.',
      inputSchema: { type: 'object', properties: { patch: { type: 'object' } }, required: ['patch'] },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_reset_settings',
      description: 'Reset OMP Bridge user settings to defaults.',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_quota',
      description: 'Fetch omp usage subscription quota status for configured providers.',
      inputSchema: { type: 'object', properties: { refresh: { type: 'boolean' } } },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_theme',
      description: 'Fetch the active Antigravity plugin theme (seeds and CSP-safe wallpaper data URL) for the sidebar UI.',
      inputSchema: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['dark', 'light'], description: 'Optional theme mode (default dark).' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_runs_list',
      description: 'List recent OMP Bridge runs.',
      inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_run_detail',
      description: 'Get full detail and streaming event timeline for a run.',
      inputSchema: {
        type: 'object',
        properties: {
          run_id: { type: 'string' },
          since_rev: {
            type: 'integer',
            minimum: 0,
            description: 'Optional last seen revision for incremental delta polling.',
          },
        },
        required: ['run_id'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_run_stop',
      description: 'Stop a running omp task from the UI.',
      inputSchema: { type: 'object', properties: { run_id: { type: 'string' } }, required: ['run_id'] },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_run_steer',
      description: 'Inject a steer message into a currently running omp task.',
      inputSchema: {
        type: 'object',
        properties: {
          run_id: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['run_id', 'message'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_run_btw',
      description: 'Ask a side (by-the-way) question about a run without interrupting its main answer.',
      inputSchema: {
        type: 'object',
        properties: {
          run_id: { type: 'string' },
          question: { type: 'string' },
          record_id: { type: 'string' },
        },
        required: ['run_id', 'question'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_run_btw_cancel',
      description: 'Cancel an in-flight by-the-way question for a run.',
      inputSchema: {
        type: 'object',
        properties: {
          run_id: { type: 'string' },
          record_id: { type: 'string' },
        },
        required: ['run_id'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_run_send',
      description: 'Launch a direct 0-AGY-token omp prompt from the sidebar UI.',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string' },
          cwd: { type: 'string' },
          model: { type: 'string' },
          thinking: { type: 'string' },
          permission_mode: { type: 'string' },
          session_id: { type: 'string' },
          run_id: { type: 'string' },
        },
        required: ['task'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_runs_clear',
      description: 'Clear completed/failed runs from history.',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_tern_resume',
      description:
        'Take over an omp session in Tern (new tab, then window), falling back to copying the resume command to the system clipboard.',
      inputSchema: {
        type: 'object',
        properties: {
          run_id: { type: 'string', description: 'Optional run_id to look up sessionId and cwd from.' },
          session_id: { type: 'string', description: 'Optional omp session_id override.' },
          cwd: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'omp_ui_clipboard_write',
      description: 'Write text to the system clipboard (max 1 MiB UTF-8).',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
        },
        required: ['text'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
  ];
}

// ---------- Core Execution Engine ----------

function resolveRunConfig(args, { isUi = false } = {}) {
  const { effective } = resolveEffectiveSettings();
  const catalog = loadOmpCatalog();
  refreshSecretsFromCatalog(catalog);
  const bin = getOmpBinInfo();
  if (!bin.ok) throw new Error(bin.error);

  const task = typeof args?.task === 'string' ? args.task.trim() : '';
  if (!task) throw new Error('Missing required non-empty "task" string.');

  const fallbackCwd =
    (lastWorkspaceCwd && existsSync(lastWorkspaceCwd) ? lastWorkspaceCwd : null) ||
    (process.cwd() !== HERE && existsSync(process.cwd()) ? process.cwd() : homedir());
  const cwd = typeof args?.cwd === 'string' && args.cwd.trim() ? path.resolve(args.cwd.trim()) : fallbackCwd;
  if (!existsSync(cwd)) throw new Error(`Working directory does not exist: ${cwd}`);
  if (typeof args?.cwd === 'string' && args.cwd.trim() && cwd !== HERE) {
    lastWorkspaceCwd = cwd;
  }

  const canOverride = isUi || Boolean(effective.allowCallerOverride);

  const rawModel =
    canOverride && typeof args?.model === 'string' && args.model.trim()
      ? args.model.trim()
      : effective.defaultModel || catalog.defaultRoleModel || null;
  const parsedModel = stripThinkingSuffix(rawModel);

  const thinking =
    canOverride && typeof args?.thinking === 'string' && THINKING_LEVELS.includes(args.thinking.trim())
      ? args.thinking.trim()
      : parsedModel.thinking || effective.defaultThinking || catalog.defaultRoleThinking || 'high';

  const permissionMode =
    canOverride && typeof args?.permission_mode === 'string' && PERMISSION_MODES.includes(args.permission_mode.trim())
      ? args.permission_mode.trim()
      : effective.defaultPermissionMode || 'read-only';

  const sessionId = typeof args?.session_id === 'string' && args.session_id.trim() ? args.session_id.trim() : null;
  const customTools =
    canOverride && typeof args?.tools === 'string' && args.tools.trim() ? args.tools.trim() : null;
  const timeoutSec = resolveRunTimeout(args?.timeout, {
    canOverride,
    defaultTimeout: effective.defaultTimeout,
    min: MIN_TIMEOUT,
    max: MAX_TIMEOUT,
  });

  return {
    binPath: bin.binPath,
    task,
    cwd,
    model: parsedModel.model,
    thinking,
    permissionMode,
    sessionId,
    customTools,
    timeoutSec,
    startupTimeoutSec: effective.startupTimeout,
    idleTimeoutSec: effective.idleTimeout,
    enableExtensions: effective.enableExtensions,
    enableSkills: effective.enableSkills,
    enableRules: effective.enableRules,
    secrets: catalog.secrets,
  };
}

function executeManagedRun(
  args,
  {
    source = 'omp_run',
    requestId = null,
    onBatchProgress = null,
    appendToRunId = null,
    onProgress = null,
    label = null,
  } = {}
) {
  const cfg = resolveRunConfig(args, { isUi: source === 'sidebar_ui' });
  const { effective: effectiveSettings } = resolveEffectiveSettings();
  const fp = fingerprint(cfg.task, cfg.cwd, cfg.model);

  if (cfg.sessionId && lockedSessions.has(cfg.sessionId)) {
    throw new Error(`Session "${cfg.sessionId}" already has an active run in progress.`);
  }
  if (lockedFingerprints.has(fp)) {
    throw new Error('An identical (task, cwd, model) run is already in progress. Wait for it to finish before re-submitting.');
  }

  // Reuse an existing conversation record when following up from UI or resuming the same session_id
  let existingRun = null;
  if (appendToRunId) {
    existingRun = runStore.runs.get(appendToRunId) || null;
  } else if (cfg.sessionId) {
    existingRun = runStore.findBySessionId(cfg.sessionId);
  }
  if (existingRun && (existingRun.status === 'running' || existingRun.status === 'queued' || activeHandles.has(existingRun.id))) {
    throw new Error('This conversation already has an active turn running.');
  }

  const runId = existingRun ? existingRun.id : makeId('run');
  if (existingRun && !cfg.sessionId && existingRun.sessionId) {
    cfg.sessionId = existingRun.sessionId;
  }
  if (cfg.sessionId) lockedSessions.add(cfg.sessionId);
  lockedFingerprints.add(fp);

  if (existingRun) {
    runStore.beginTurn(runId, {
      status: 'queued',
      task: cfg.task,
      model: cfg.model || existingRun.model || '(omp default)',
      requestedModel: cfg.model || '',
      fallback: false,
      thinking: cfg.thinking,
      permissionMode: cfg.permissionMode,
    });
  } else {
    runStore.create({
      id: runId,
      source,
      status: 'queued',
      task: cfg.task,
      cwd: cfg.cwd,
      model: cfg.model || '(omp default)',
      requestedModel: cfg.model || '',
      fallback: false,
      thinking: cfg.thinking,
      permissionMode: cfg.permissionMode,
      sessionId: cfg.sessionId,
    });
    if (!appendToRunId && effectiveSettings.autoTitle !== false) {
      const titleTask = cfg.task;
      const fallbackTitleModel = cfg.model || '';
      const configuredTitleModel = effectiveSettings.titleModel || '';
      titleQueue.enqueue(async () => {
        let titleCatalog = null;
        try {
          titleCatalog = loadOmpCatalog();
        } catch {
          titleCatalog = null;
        }
        const titleModel = pickTitleModel({
          titleModel: configuredTitleModel,
          catalog: titleCatalog,
          fallbackModel: fallbackTitleModel,
        });
        const title = await generateRunTitle({ task: titleTask, model: titleModel });
        if (!title) return;
        const current = runStore.getDetail(runId)?.run;
        if (!current || current.title) return;
        runStore.update(runId, { title }, { persist: true });
      });
    }
  }

  let handle = null;
  let cancelQueueWait = null;
  let preCancelled = false;

  const runStartedAt = Date.now();
  let progressModel = cfg.model || '';
  let latestToolCount = 0;
  let latestToolBreakdown = { read: 0, write: 0, other: 0 };
  let progressHeartbeat = null;
  let progressFinished = false;

  const emitProgress = (ev) => {
    if (!onProgress) return;
    try {
      onProgress(ev);
    } catch {
      // Progress notifications must never disrupt the run.
    }
  };

  const stopProgressHeartbeat = () => {
    clearInterval(progressHeartbeat);
    progressHeartbeat = null;
  };

  const emitFinalProgress = (res) => {
    if (!onProgress || progressFinished) return;
    progressFinished = true;
    stopProgressHeartbeat();
    const ok = Boolean(res?.ok);
    const reason = ok ? '' : res?.terminationReason === 'cancelled' ? '已取消' : res?.error || '失败';
    const finalTools = typeof res?.toolCount === 'number' ? res.toolCount : latestToolCount;
    emitProgress({
      phase: ok ? 'done' : 'error',
      model: progressModel || res?.model || cfg.model || '',
      toolCount: finalTools,
      elapsedMs: Date.now() - runStartedAt,
      reason,
    });
  };

  const cancel = () => {
    preCancelled = true;
    if (cancelQueueWait) cancelQueueWait();
    if (handle) handle.cancel();
  };
  activeHandles.set(runId, { cancel, requestId });

  const resultLabel = label || null;
  const writeRunResult = (result, status) => {
    runStore.writeResult(runId, {
      runId,
      label: resultLabel,
      ok: Boolean(result.ok),
      status,
      formattedText: formatRunText(result, resultLabel),
      finishedAt: Date.now(),
    });
  };

  const promise = (async () => {
    let slotAcquired = false;
    try {
      const waitHandle = acquireSlot();
      cancelQueueWait = waitHandle.cancelWait;
      if (waitHandle.queued) {
        emitProgress({
          phase: 'queued',
          activeSlots,
          queuedSlots: slotQueue.length,
          elapsedMs: Date.now() - runStartedAt,
        });
      }
      slotAcquired = await waitHandle.promise;
      cancelQueueWait = null;

      if (preCancelled || !slotAcquired) {
        const res = {
          ok: false,
          runId,
          answer: '',
          error: 'Cancelled while queued.',
          terminationReason: 'cancelled',
          durationMs: 0,
          model: cfg.model,
          requestedModel: cfg.model || null,
          fallback: false,
          sessionId: cfg.sessionId,
          usage: null,
          costUsd: 0,
          toolCount: 0,
        };
        runStore.update(runId, {
          status: 'cancelled',
          endedAt: Date.now(),
          error: res.error,
          durationMs: 0,
          usage: { contextTokens: 0 },
          toolBreakdown: { read: 0, write: 0, other: 0 },
          answerMissing: false,
          lastNarration: '',
          liveActivity: null,
        });
        writeRunResult(res, 'cancelled');
        emitFinalProgress(res);
        return res;
      }

      emitProgress({ phase: 'starting', model: progressModel, elapsedMs: Date.now() - runStartedAt });
      if (onProgress) {
        progressHeartbeat = setInterval(() => {
          if (progressFinished) return;
          emitProgress({
            phase: 'running',
            model: progressModel,
            toolCount: latestToolCount,
            elapsedMs: Date.now() - runStartedAt,
          });
        }, 5_000);
        if (typeof progressHeartbeat.unref === 'function') progressHeartbeat.unref();
      }
      runStore.update(runId, { status: 'running', startedAt: Date.now() });

      handle = rpcPool.executeTurn({
        ...cfg,
        runId,
        onProgress: (info) => {
          if (!info || typeof info !== 'object') return;
          latestToolCount = Math.max(latestToolCount, Number(info.toolCount) || 0);
          if (onBatchProgress) {
            const target = shortProgressTarget(info.target, cfg.cwd);
            const action = target ? `${info.tool} ${target}` : info.tool;
            onBatchProgress(action);
          }
          emitProgress({
            phase: 'tool',
            model: progressModel,
            tool: info.tool || 'tool',
            target: shortProgressTarget(info.target, cfg.cwd),
            toolCount: latestToolCount,
            elapsedMs: Date.now() - runStartedAt,
          });
        },
        onEvent: (ev) => {
          if (ev.kind === 'session' && ev.text) {
            runStore.update(runId, { sessionId: ev.text });
          }
          runStore.appendEvent(runId, ev);
          if (ev.kind === 'model') runStore.flushEvents(runId);
          if (ev.kind === 'retry' && (ev.status === 'recovered' || ev.status === 'failed')) {
            runStore.flushEvents(runId);
          }
        },
        onStatsUpdate: (stats) => {
          latestToolCount = Math.max(latestToolCount, Number(stats.toolCount) || 0);
          if (stats.toolBreakdown && typeof stats.toolBreakdown === 'object') {
            latestToolBreakdown = { ...latestToolBreakdown, ...stats.toolBreakdown };
          }
          runStore.update(
            runId,
            {
              usage: stats.usage,
              costUsd: stats.costUsd,
              ttftMs: stats.ttftMs,
              tokPerSec: stats.tokPerSec,
              diffAdded: stats.diffAdded,
              diffRemoved: stats.diffRemoved,
              toolCount: stats.toolCount,
              toolBreakdown: stats.toolBreakdown
                ? { ...stats.toolBreakdown }
                : { ...latestToolBreakdown },
              liveActivity: stats.liveActivity ? { ...stats.liveActivity } : null,
            },
            { persist: false }
          );
        },
        onModelChange: (info) => {
          progressModel = info.model || progressModel || cfg.model || '';
          runStore.update(runId, {
            model: info.model || cfg.model || '',
            requestedModel: info.requestedModel || cfg.model || '',
            fallback: Boolean(info.fallback),
          });
        },
      });

      let result;
      try {
        result = await handle.promise;
      } catch (rpcErr) {
        result = {
          ok: false,
          runId,
          answer: '',
          error: rpcErr?.message || String(rpcErr),
          terminationReason: 'error',
          durationMs: Math.max(0, Date.now() - runStartedAt),
          model: progressModel || cfg.model || '',
          requestedModel: cfg.model || null,
          fallback: false,
          sessionId: cfg.sessionId,
          usage: null,
          costUsd: 0,
          toolCount: latestToolCount,
        };
      }
      const status = result.ok ? 'completed' : result.terminationReason === 'cancelled' ? 'cancelled' : 'error';
      runStore.update(runId, {
        status,
        endedAt: Date.now(),
        durationMs: result.durationMs,
        model: result.model || cfg.model || '',
        requestedModel: result.requestedModel || cfg.model || '',
        fallback: Boolean(result.fallback),
        sessionId: result.sessionId || cfg.sessionId || null,
        answer: result.answer || '',
        error: result.error || null,
        usage: result.usage || null,
        costUsd: typeof result.costUsd === 'number' ? result.costUsd : null,
        toolCount: result.toolCount || 0,
        toolBreakdown: result.toolBreakdown
          ? { ...result.toolBreakdown }
          : { ...latestToolBreakdown },
        answerMissing: Boolean(result.answerMissing),
        lastNarration: result.lastNarration || '',
        liveActivity: null,
        ttftMs: result.ttftMs ?? null,
        tokPerSec: result.tokPerSec ?? null,
        diffAdded: result.diffAdded ?? 0,
        diffRemoved: result.diffRemoved ?? 0,
      });
      runStore.flushEvents(runId);
      writeRunResult(result, status);
      emitFinalProgress(result);
      return result;
    } catch (err) {
      const errorMessage = err?.message || String(err);
      const errorResult = {
        ok: false,
        runId,
        answer: '',
        error: errorMessage,
        terminationReason: 'error',
        durationMs: Math.max(0, Date.now() - runStartedAt),
        model: progressModel || cfg.model || '',
        requestedModel: cfg.model || null,
        fallback: false,
        sessionId: cfg.sessionId,
        usage: null,
        costUsd: 0,
        toolCount: latestToolCount,
      };
      runStore.update(runId, {
        status: 'error',
        endedAt: Date.now(),
        durationMs: errorResult.durationMs,
        error: errorMessage,
        toolCount: latestToolCount,
        toolBreakdown: { ...latestToolBreakdown },
        answerMissing: false,
        lastNarration: '',
        liveActivity: null,
      });
      runStore.flushEvents(runId);
      writeRunResult(errorResult, 'error');
      emitFinalProgress(errorResult);
      throw err;
    } finally {
      stopProgressHeartbeat();
      activeHandles.delete(runId);
      if (cfg.sessionId) lockedSessions.delete(cfg.sessionId);
      lockedFingerprints.delete(fp);
      if (slotAcquired) releaseSlot();
    }
  })();

  return { runId, promise, cancel };
}

function pruneFinishedBackgroundJobs() {
  if (backgroundJobs.size <= 40) return;
  const finished = [...backgroundJobs.values()]
    .filter((j) => j.done)
    .sort((a, b) => a.createdAt - b.createdAt);
  while (backgroundJobs.size > 40 && finished.length > 0) {
    backgroundJobs.delete(finished.shift().id);
  }
}

// ---------- Tool Handlers ----------

function providerFromModelSpec(modelSpec) {
  const { model } = stripThinkingSuffix(modelSpec || '');
  if (!model || !model.includes('/')) return null;
  const provider = model.slice(0, model.indexOf('/')).trim();
  return provider || null;
}

async function handleListModels(args) {
  const catalog = loadOmpCatalog();
  const { effective } = resolveEffectiveSettings();
  const bin = getOmpBinInfo();
  const effectiveDefaultModel = effective.defaultModel || catalog.defaultRoleModel || null;

  const lines = [];
  lines.push(`omp binary: ${bin.ok ? `${bin.binPath} (v${bin.version || '?'})` : `NOT FOUND (${bin.error})`}`);
  lines.push(
    `Bridge defaults: model=${effective.defaultModel || catalog.defaultRoleModel || '(omp default)'} | thinking=${effective.defaultThinking} | permission=${effective.defaultPermissionMode} | maxConcurrent=${effective.maxConcurrent} | allowCallerOverride=${effective.allowCallerOverride ? 'on' : 'off'}`
  );
  if (Object.keys(catalog.roles).length > 0) {
    const rolePairs = Object.entries(catalog.roles)
      .filter(([k]) => k !== 'web')
      .map(([k, v]) => `${k}=${v}`);
    if (rolePairs.length) lines.push(`config.yml roles: ${rolePairs.join(', ')}`);
  }

  for (const prov of catalog.providers) {
    lines.push(`\nProvider: ${prov.id} (${prov.models.length} models)`);
    for (const m of prov.models) {
      const ctx = m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : '?';
      lines.push(`  - ${m.fullId}  (${m.name}${m.reasoning ? ', reasoning' : ''}, ctx=${ctx})`);
    }
  }

  let quota = null;
  if (args?.include_quota) {
    quota = await getOmpUsageQuota();
    const activeProvider = providerFromModelSpec(effectiveDefaultModel);
    const qLine = formatQuotaSummaryLine(quota, activeProvider);
    if (qLine) lines.push(`\n${qLine}`);
  }

  return {
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent: {
      binary: bin,
      defaults: effective,
      roles: catalog.roles,
      providers: catalog.providers,
      quota,
    },
  };
}

async function handleRun(args, requestId, meta) {
  const progressToken = meta?.progressToken;
  const hasProgress = progressToken !== undefined && progressToken !== null;
  let seq = 0;
  let lastToolPushAt = 0;
  let lastToolName = '';

  const onProgress = hasProgress
    ? (ev) => {
        if (ev.phase === 'tool') {
          const toolName = ev.tool || 'tool';
          const now = Date.now();
          if (toolName === lastToolName && now - lastToolPushAt < 600) return;
          lastToolName = toolName;
          lastToolPushAt = now;
        }
        seq += 1;
        notifyProgress(progressToken, seq, formatSingleProgressMessage(ev));
      }
    : null;

  const { promise } = executeManagedRun(args, {
    source: 'omp_run',
    requestId,
    onProgress,
  });
  const res = await promise;
  return {
    isError: !res.ok,
    content: [{ type: 'text', text: formatRunText(res) }],
    structuredContent: res,
  };
}

async function handleRunParallel(args, requestId, meta) {
  const items = Array.isArray(args?.tasks) ? args.tasks : [];
  if (items.length === 0) throw new Error('tasks must be a non-empty array.');

  const total = items.length;
  const progressToken = meta?.progressToken;
  const hasProgress = progressToken !== undefined && progressToken !== null;
  const batchStartedAt = Date.now();
  let seq = 0;

  const emitBatch = (payload) => {
    if (!hasProgress) return;
    seq += 1;
    notifyProgress(progressToken, seq, formatBatchProgressMessage(payload));
  };

  const states = items.map(() => 'queued');
  const toolCounts = new Array(total).fill(0);
  let doneOk = 0;
  let doneErr = 0;
  let running = 0;
  let queued = total;
  let totalTools = 0;

  const updateToolCount = (idx, count) => {
    const prev = toolCounts[idx] || 0;
    const next = Math.max(prev, Number(count) || 0);
    if (next > prev) {
      totalTools += next - prev;
      toolCounts[idx] = next;
    }
  };

  const finishItem = (idx, label, res) => {
    const prev = states[idx];
    states[idx] = res.ok ? 'ok' : 'error';
    if (prev === 'running') running = Math.max(0, running - 1);
    else if (prev === 'queued') queued = Math.max(0, queued - 1);
    if (res.ok) doneOk += 1;
    else doneErr += 1;
    updateToolCount(idx, res.toolCount);

    const done = doneOk + doneErr;
    const elapsedMs = Date.now() - batchStartedAt;
    if (done >= total) {
      emitBatch({ phase: 'done', doneOk, doneErr, total, totalTools, elapsedMs });
    } else {
      emitBatch({
        phase: 'item_done',
        doneOk,
        doneErr,
        running,
        queued,
        total,
        totalTools,
        elapsedMs,
        lastLabel: label,
        lastOk: Boolean(res.ok),
      });
    }
  };

  emitBatch({ phase: 'starting', total, elapsedMs: 0 });

  let heartbeat = null;
  if (hasProgress) {
    heartbeat = setInterval(() => {
      emitBatch({
        phase: 'running',
        doneOk,
        doneErr,
        running,
        queued,
        total,
        totalTools,
        elapsedMs: Date.now() - batchStartedAt,
      });
    }, 5_000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
  }

  let results;
  try {
    const runs = items.map((item, idx) => {
      const label = item.id || `task_${idx + 1}`;
      const merged = {
        ...item,
        cwd: item.cwd || args.cwd,
        model: item.model || args.model,
        thinking: item.thinking || args.thinking,
        permission_mode: item.permission_mode || args.permission_mode,
      };
      const onItemProgress = hasProgress
        ? (ev) => {
            if (!ev || typeof ev !== 'object') return;
            if (ev.phase === 'starting' && states[idx] === 'queued') {
              states[idx] = 'running';
              queued = Math.max(0, queued - 1);
              running += 1;
            } else if (ev.phase === 'tool' || ev.phase === 'done' || ev.phase === 'error') {
              updateToolCount(idx, ev.toolCount);
            }
          }
        : null;
      try {
        const started = executeManagedRun(merged, {
          source: 'omp_run_parallel',
          requestId,
          onProgress: onItemProgress,
          label,
        });
        const tracked = started.promise.then((res) => {
          finishItem(idx, label, res);
          return res;
        });
        return { label, promise: tracked };
      } catch (err) {
        const res = {
          ok: false,
          error: err?.message || String(err),
          terminationReason: 'validation_error',
          answer: '',
          durationMs: 0,
        };
        finishItem(idx, label, res);
        return { label, promise: Promise.resolve(res) };
      }
    });

    results = await Promise.all(
      runs.map(async (r) => ({ id: r.label, ...(await r.promise) }))
    );
  } finally {
    clearInterval(heartbeat);
  }

  const okCount = results.filter((r) => r.ok).length;
  const text = [
    `Parallel batch finished: ${okCount}/${results.length} succeeded.`,
    ...results.map((r) => `\n---\n${formatRunText(r, r.id)}`),
  ].join('\n');

  return {
    isError: okCount === 0,
    content: [{ type: 'text', text }],
    structuredContent: { total: results.length, succeeded: okCount, results },
  };
}

function trackStartedJob(started) {
  const jobId = started.runId;
  const job = {
    id: jobId,
    runId: started.runId,
    promise: started.promise,
    done: false,
    result: null,
    createdAt: Date.now(),
  };
  backgroundJobs.set(jobId, job);
  started.promise.then(
    (res) => {
      job.done = true;
      job.result = res;
    },
    (err) => {
      const run = runStore.runs.get(started.runId) || null;
      job.done = true;
      job.result = {
        ok: false,
        runId: started.runId,
        answer: '',
        error: err?.message || String(err),
        terminationReason: 'error',
        durationMs: Math.max(0, Date.now() - job.createdAt),
        model: run?.model || '',
        requestedModel: run?.requestedModel || null,
        fallback: Boolean(run?.fallback),
        sessionId: run?.sessionId || null,
        usage: null,
        costUsd: 0,
        toolCount: run?.toolCount || 0,
      };
    }
  );
  return job;
}

function buildWaitCommand(jobIds) {
  const waitScript = path.join(HERE, 'wait-run.mjs').replace(/\\/g, '/');
  const runsDirEnv =
    typeof process.env.OMP_BRIDGE_RUNS_DIR === 'string' ? process.env.OMP_BRIDGE_RUNS_DIR.trim() : '';
  const dirArg = runsDirEnv ? ` --dir="${String(runStore.dir).replace(/\\/g, '/')}"` : '';
  return `node "${waitScript}"${dirArg} ${jobIds.join(' ')}`;
}

function handleStart(args) {
  pruneFinishedBackgroundJobs();

  const hasTask = typeof args?.task === 'string' && args.task.trim().length > 0;
  const batchItems = Array.isArray(args?.tasks) ? args.tasks : null;
  const isBatch = Array.isArray(batchItems) && batchItems.length > 0;

  if (!hasTask && !isBatch) {
    throw new Error('Provide a non-empty "task" string or a non-empty "tasks" array.');
  }

  if (!isBatch) {
    const label = typeof args?.id === 'string' && args.id.trim() ? args.id.trim() : null;
    const started = executeManagedRun(args, { source: 'omp_start', label });
    const jobId = started.runId;
    trackStartedJob(started);
    const waitCommand = buildWaitCommand([jobId]);
    const pool = { active: activeSlots, max: getMaxConcurrent(), queued: slotQueue.length };
    return {
      content: [
        {
          type: 'text',
          text: [
            `Started background omp job: \`${jobId}\`${label ? ` (id=${label})` : ''} (active=${pool.active}/${pool.max}, queued=${pool.queued}).`,
            '',
            'wait_command (run in background via `run_command` with `WaitMsBeforeAsync: 500`):',
            '```sh',
            waitCommand,
            '```',
            '',
            `Use \`omp_wait\` or \`omp_cancel\` with \`job_id=${jobId}\` for status or cancellation.`,
          ].join('\n'),
        },
      ],
      structuredContent: {
        job_id: jobId,
        run_id: jobId,
        job_ids: [jobId],
        status: 'started',
        wait_command: waitCommand,
        runs_dir: runStore.dir,
        pool,
      },
    };
  }

  for (let idx = 0; idx < batchItems.length; idx += 1) {
    const item = batchItems[idx];
    if (!item || typeof item.task !== 'string' || !item.task.trim()) {
      throw new Error(`tasks[${idx}] must include a non-empty "task" string.`);
    }
  }

  const jobs = [];
  const jobIds = [];
  for (let idx = 0; idx < batchItems.length; idx += 1) {
    const item = batchItems[idx];
    const label =
      typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `task_${idx + 1}`;
    const merged = {
      ...item,
      cwd: item.cwd || args.cwd,
      model: item.model || args.model,
      thinking: item.thinking || args.thinking,
      permission_mode: item.permission_mode || args.permission_mode,
    };
    try {
      const started = executeManagedRun(merged, { source: 'omp_start', label });
      trackStartedJob(started);
      jobIds.push(started.runId);
      jobs.push({ id: label, job_id: started.runId, run_id: started.runId, status: 'started' });
    } catch (err) {
      jobs.push({
        id: label,
        job_id: null,
        run_id: null,
        status: 'error',
        error: sanitizeError(err?.message || String(err), cachedSecrets),
      });
    }
  }

  const waitCommand = jobIds.length > 0 ? buildWaitCommand(jobIds) : '';
  const okCount = jobIds.length;
  const pool = { active: activeSlots, max: getMaxConcurrent(), queued: slotQueue.length };
  const lines = [
    `Started ${okCount}/${batchItems.length} background omp jobs (active=${pool.active}/${pool.max}, queued=${pool.queued}):`,
    '',
    ...jobs.map((j) =>
      j.status === 'started'
        ? `- \`${j.id}\`: \`${j.job_id}\` (started)`
        : `- \`${j.id}\`: error — ${j.error}`
    ),
  ];
  if (waitCommand) {
    lines.push('');
    lines.push('wait_command (run in background via `run_command` with `WaitMsBeforeAsync: 500`):');
    lines.push('```sh');
    lines.push(waitCommand);
    lines.push('```');
    lines.push('');
    lines.push(`Use \`omp_wait\` or \`omp_cancel\` with \`job_ids=${jobIds.join(',')}\` for status or cancellation.`);
  }
  return {
    isError: okCount === 0,
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent: {
      job_ids: jobIds,
      jobs,
      wait_command: waitCommand,
      runs_dir: runStore.dir,
      pool,
    },
  };
}

async function handleWait(args, _requestId, meta) {
  const ids = [];
  if (typeof args?.job_id === 'string' && args.job_id.trim()) ids.push(args.job_id.trim());
  if (Array.isArray(args?.job_ids)) {
    for (const id of args.job_ids) {
      if (typeof id === 'string' && id.trim() && !ids.includes(id.trim())) ids.push(id.trim());
    }
  }
  if (ids.length === 0) throw new Error('Provide job_id or job_ids.');

  const missing = ids.filter((id) => !backgroundJobs.has(id));
  if (missing.length > 0) throw new Error(`Unknown job_id(s): ${missing.join(', ')}`);

  const jobs = ids.map((id) => backgroundJobs.get(id));
  const waitMs = args?.wait_timeout ? clampInt(args.wait_timeout, 600, 1, 1800) * 1000 : 0;

  const waitStartedAt = Date.now();
  const progressToken = meta?.progressToken;
  const hasProgress = progressToken !== undefined && progressToken !== null;
  let seq = 0;

  const emitWaitProgress = (finished) => {
    if (!hasProgress) return;
    const doneCount = jobs.filter((j) => j.done).length;
    seq += 1;
    notifyProgress(
      progressToken,
      seq,
      formatWaitProgressMessage({
        done: doneCount,
        total: jobs.length,
        elapsedMs: Date.now() - waitStartedAt,
        finished,
      })
    );
  };

  emitWaitProgress(false);

  const hb = hasProgress ? setInterval(() => emitWaitProgress(false), 5_000) : null;
  if (typeof hb?.unref === 'function') hb.unref();

  let waitTimer = null;
  try {
    const allDone = Promise.all(jobs.map((j) => j.promise));
    if (waitMs > 0) {
      await Promise.race([
        allDone,
        new Promise((resolve) => {
          waitTimer = setTimeout(resolve, waitMs);
        }),
      ]);
    } else {
      await allDone;
    }
  } finally {
    clearTimeout(waitTimer);
    clearInterval(hb);
  }

  emitWaitProgress(true);

  const now = Date.now();
  const runningRuns = new Map();
  const summaries = jobs.map((j) => {
    if (j.done) return { job_id: j.id, done: true, ...j.result };
    // 纯读内存，避免未完成任务轮询触发磁盘事件读取
    const runId = j.runId || j.id;
    const rec = runStore.runs.get(runId) || null;
    if (rec) {
      runningRuns.set(j.id, {
        ...rec,
        events: runStore.events.get(runId) || [],
      });
    }
    const status = rec?.status || 'running';
    const toolCount = Number.isFinite(rec?.toolCount) ? Math.max(0, Math.trunc(rec.toolCount)) : 0;
    const startedAt =
      typeof rec?.startedAt === 'number' && Number.isFinite(rec.startedAt) && rec.startedAt > 0
        ? rec.startedAt
        : j.createdAt;
    const elapsedMs = Math.max(0, now - startedAt);
    return { job_id: j.id, done: false, status, toolCount, elapsedMs };
  });

  const text = summaries
    .map((s) => {
      if (s.done) return formatRunText(s, s.job_id);
      const run = runningRuns.get(s.job_id) || {
        status: s.status,
        toolCount: s.toolCount,
        startedAt: now - s.elapsedMs,
      };
      return formatRunningWaitLine(s.job_id, run, now);
    })
    .join('\n\n---\n\n');

  return {
    content: [{ type: 'text', text }],
    structuredContent: { jobs: summaries },
  };
}

function handleCancel(args) {
  const id = typeof args?.job_id === 'string' ? args.job_id.trim() : '';
  if (!id) throw new Error('Missing job_id.');
  const h = activeHandles.get(id);
  if (h) {
    h.cancel();
    return {
      content: [{ type: 'text', text: `Cancellation requested for ${id}.` }],
      structuredContent: { job_id: id, cancelled: true },
    };
  }
  const job = backgroundJobs.get(id);
  if (job?.done) {
    return {
      content: [{ type: 'text', text: `Job ${id} already finished.` }],
      structuredContent: { job_id: id, cancelled: false, alreadyFinished: true },
    };
  }
  return {
    isError: true,
    content: [{ type: 'text', text: `No active run found for ${id}.` }],
    structuredContent: { job_id: id, cancelled: false },
  };
}

// ---------- UI / App-only Handlers ----------

async function handleUiSaveSettings(args) {
  writeUserSettings(args?.patch || {});
  drainSlotQueue();
  const snap = await buildSnapshot(false);
  return { content: [{ type: 'text', text: 'saved' }], structuredContent: snap };
}

async function buildSnapshot(refreshQuota = false) {
  const bin = getOmpBinInfo({ refresh: refreshQuota });
  const catalog = loadOmpCatalog();
  const { settingsPath, overrides, effective } = resolveEffectiveSettings();
  const quota = await getOmpUsageQuota({ refresh: refreshQuota });
  return {
    version: SERVER_VERSION,
    serverName: process.env.OMP_BRIDGE_MCP_NAME || DEFAULT_MCP_SERVER_KEY,
    binary: bin,
    ompAgentDir: getOmpAgentDir(),
    settingsPath,
    overrides,
    effective,
    roles: catalog.roles,
    providers: catalog.providers,
    quota,
    pool: { active: activeSlots, max: getMaxConcurrent(), queued: slotQueue.length },
    runs: runStore.list(40),
  };
}

async function handleUiOpenPanel() {
  const snap = await buildSnapshot(false);
  return {
    content: [{ type: 'text', text: 'OMP Bridge panel opened.' }],
    structuredContent: snap,
  };
}

async function handleUiRunSend(args) {
  pruneFinishedBackgroundJobs();
  const appendToRunId = typeof args?.run_id === 'string' && args.run_id.trim() ? args.run_id.trim() : null;
  const started = executeManagedRun(args, { source: 'sidebar_ui', appendToRunId });
  const jobId = started.runId;
  trackStartedJob(started);
  return {
    content: [{ type: 'text', text: `Started run ${jobId}` }],
    structuredContent: { run_id: jobId, pool: { active: activeSlots, max: getMaxConcurrent(), queued: slotQueue.length } },
  };
}

async function sendRunSteer(runId, message) {
  try {
    await rpcPool.steer(runId, message);
    runStore.appendEvent(runId, { kind: 'steer', text: message });
    runStore.flushEvents(runId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: sanitizeError(err?.message || String(err), cachedSecrets) };
  }
}

async function handleSteer(args) {
  const runId =
    (typeof args?.job_id === 'string' && args.job_id.trim()) ||
    (typeof args?.run_id === 'string' && args.run_id.trim()) ||
    '';
  const message = typeof args?.message === 'string' ? args.message.trim() : '';
  const fail = (error) => ({
    isError: true,
    content: [{ type: 'text', text: error }],
    structuredContent: { ok: false, job_id: runId, error },
  });

  if (!runId) return fail('Provide a non-empty "job_id" or "run_id".');
  if (!message) return fail('Missing required non-empty "message" string.');

  const res = await sendRunSteer(runId, message);
  if (!res.ok) return fail(res.error);
  return {
    content: [{ type: 'text', text: `Steer sent to ${runId}.` }],
    structuredContent: { ok: true, job_id: runId, run_id: runId },
  };
}

async function handleUiRunSteer(args) {
  const runId = typeof args?.run_id === 'string' ? args.run_id.trim() : '';
  const message = typeof args?.message === 'string' ? args.message.trim() : '';
  if (!runId) {
    const error = 'Missing required non-empty "run_id" string.';
    return {
      content: [{ type: 'text', text: error }],
      structuredContent: { ok: false, run_id: runId, error },
    };
  }
  if (!message) {
    const error = 'Missing required non-empty "message" string.';
    return {
      content: [{ type: 'text', text: error }],
      structuredContent: { ok: false, run_id: runId, error },
    };
  }

  const res = await sendRunSteer(runId, message);
  if (!res.ok) {
    return {
      content: [{ type: 'text', text: res.error }],
      structuredContent: { ok: false, run_id: runId, error: res.error },
    };
  }
  return {
    content: [{ type: 'text', text: `Steer sent to ${runId}.` }],
    structuredContent: { ok: true, run_id: runId },
  };
}

// Launches a native /btw request and mirrors every update into runStore (when bound to a real run).
function startRunBtw({ runId, eventRunId, run, sessionId, cwd, question, requestedRecordId }) {
  const bin = getOmpBinInfo();
  if (!bin.ok) {
    return { ok: false, error: bin.error || 'omp binary not found.' };
  }
  const { effective } = resolveEffectiveSettings();
  const runModel =
    typeof run?.model === 'string' && run.model.trim() && !run.model.trim().startsWith('(')
      ? run.model.trim()
      : effective.defaultModel || null;
  const runThinking = run?.thinking || effective.defaultThinking;
  const runPermissionMode = run?.permissionMode || effective.defaultPermissionMode;

  let wroteRecord = false;
  let seenRecordId = requestedRecordId || null;
  let resolveFirstUpdate = null;
  const firstUpdate = new Promise((resolve) => {
    resolveFirstUpdate = resolve;
  });
  const settleFirstUpdate = (value) => {
    if (!resolveFirstUpdate) return;
    const fn = resolveFirstUpdate;
    resolveFirstUpdate = null;
    fn(value);
  };

  const btwPromise = rpcPool.askBtw({
    runId,
    sessionId,
    cwd: cwd ?? run?.cwd,
    model: runModel,
    thinking: runThinking,
    permissionMode: runPermissionMode,
    enableExtensions: effective.enableExtensions,
    enableSkills: effective.enableSkills,
    enableRules: effective.enableRules,
    binPath: bin.binPath,
    question,
    recordId: requestedRecordId,
    secrets: cachedSecrets,
    onBtwUpdate: (rec) => {
      wroteRecord = true;
      if (rec?.id !== undefined && rec?.id !== null) seenRecordId = String(rec.id);
      if (eventRunId) {
        try {
          runStore.appendEvent(eventRunId, {
            kind: 'btw',
            recordId: rec?.id ?? requestedRecordId ?? undefined,
            question: rec?.question ?? question,
            answer: rec?.answer ?? '',
            delta: rec?.delta,
            status: rec?.status || 'running',
            error: rec?.error || null,
            followUps: rec?.followUps,
            updatedAt: rec?.updatedAt || Date.now(),
          });
        } catch (storeErr) {
          logErr(`btw event append failed for run ${eventRunId}: ${storeErr?.message || String(storeErr)}`);
        }
      }
      settleFirstUpdate(seenRecordId);
    },
  });

  btwPromise.then(
    () => {},
    (err) => {
      try {
        const error = sanitizeError(err?.message || String(err), cachedSecrets);
        logErr(`btw failed for run ${eventRunId || runId || sessionId}: ${error}`);
        if (!wroteRecord && eventRunId) {
          runStore.appendEvent(eventRunId, {
            kind: 'btw',
            recordId: requestedRecordId ?? undefined,
            question,
            answer: '',
            status: 'error',
            error,
            updatedAt: Date.now(),
          });
          runStore.flushEvents(eventRunId);
        }
      } catch {
        /* never allow a background btw failure to become unhandled */
      } finally {
        settleFirstUpdate(null);
      }
    }
  );

  return {
    ok: true,
    btwPromise,
    firstUpdate,
    getSeenRecordId: () => seenRecordId,
  };
}

async function handleBtw(args) {
  const runIdArg =
    (typeof args?.job_id === 'string' && args.job_id.trim()) ||
    (typeof args?.run_id === 'string' && args.run_id.trim()) ||
    '';
  const explicitSessionId =
    typeof args?.session_id === 'string' && args.session_id.trim() ? args.session_id.trim() : null;
  const question = typeof args?.question === 'string' ? args.question.trim() : '';
  const requestedRecordId =
    typeof args?.record_id === 'string' && args.record_id.trim() ? args.record_id.trim() : undefined;
  const cwdArg = typeof args?.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : null;

  const fail = (error, extra = {}) => {
    const {
      jobId = runIdArg || null,
      sessionId = explicitSessionId,
      recordId = requestedRecordId ?? null,
      status = 'error',
      answer = '',
      displayQuestion = question,
    } = extra;
    return {
      isError: true,
      content: [{ type: 'text', text: error }],
      structuredContent: {
        ok: false,
        job_id: jobId,
        run_id: jobId,
        session_id: sessionId,
        record_id: recordId,
        status,
        question: displayQuestion,
        answer,
        error,
      },
    };
  };

  if (!question) return fail('Missing required non-empty "question" string.');
  if (!runIdArg && !explicitSessionId) {
    return fail('Provide a non-empty "job_id"/"run_id" or "session_id".');
  }

  let run = null;
  if (runIdArg) {
    run = runStore.getDetail(runIdArg)?.run || null;
    if (!run && !explicitSessionId) return fail(`Run not found: ${runIdArg}`);
  } else {
    run = runStore.findBySessionId(explicitSessionId);
  }

  const jobId = run?.id || runIdArg || null;
  const eventRunId = run?.id || null;
  // Only bind the pooled key to a known run; otherwise let the pool key by session_id.
  const pooledRunId = run?.id || (runIdArg && !explicitSessionId ? runIdArg : undefined);
  const sessionId =
    explicitSessionId || (typeof run?.sessionId === 'string' && run.sessionId.trim() ? run.sessionId.trim() : null);
  const liveEntry =
    (pooledRunId ? rpcPool.getEntry(pooledRunId) : null) ||
    (sessionId ? rpcPool.findBySessionId(sessionId) : null);
  const hasActiveRpc = Boolean(liveEntry && liveEntry.client?.isAlive?.());
  if (!hasActiveRpc && !sessionId) {
    return fail('Session not ready yet.', { jobId, sessionId });
  }

  const started = startRunBtw({
    runId: pooledRunId,
    eventRunId,
    run,
    sessionId,
    cwd: cwdArg || null,
    question,
    requestedRecordId,
  });
  if (!started.ok) {
    return fail(started.error, { jobId, sessionId });
  }

  let finalRecord = null;
  try {
    finalRecord = await started.btwPromise;
  } catch (err) {
    const error = sanitizeError(err?.message || String(err), cachedSecrets);
    const recordId = started.getSeenRecordId() || requestedRecordId || null;
    const status = 'error';
    const text = `[btw | job_id=${jobId ?? ''} | record_id=${recordId ?? ''} | status=${status}]\n\n${error}`;
    return {
      isError: true,
      content: [{ type: 'text', text }],
      structuredContent: {
        ok: false,
        job_id: jobId,
        run_id: jobId,
        session_id: sessionId,
        record_id: recordId,
        status,
        question,
        answer: '',
        error,
      },
    };
  }

  const recordId =
    finalRecord?.id !== undefined && finalRecord?.id !== null
      ? String(finalRecord.id)
      : started.getSeenRecordId() || requestedRecordId || null;
  const status =
    typeof finalRecord?.status === 'string' && finalRecord.status ? finalRecord.status : 'error';
  let answer = typeof finalRecord?.answer === 'string' ? finalRecord.answer : '';
  let error = finalRecord?.error ? sanitizeError(String(finalRecord.error), cachedSecrets) : null;
  let displayQuestion =
    typeof finalRecord?.question === 'string' && finalRecord.question ? finalRecord.question : question;

  if (requestedRecordId && Array.isArray(finalRecord?.followUps) && finalRecord.followUps.length > 0) {
    const latest = finalRecord.followUps[finalRecord.followUps.length - 1];
    if (latest && typeof latest === 'object') {
      if (typeof latest.answer === 'string' && latest.answer) answer = latest.answer;
      if (latest.question) displayQuestion = String(latest.question);
      if (latest.error) error = sanitizeError(String(latest.error), cachedSecrets);
    }
  }

  const ok = status === 'complete';
  const body = ok ? answer : error || answer || 'BTW did not complete.';
  return {
    isError: !ok,
    content: [{ type: 'text', text: `[btw | job_id=${jobId ?? ''} | record_id=${recordId ?? ''} | status=${status}]\n\n${body}` }],
    structuredContent: {
      ok,
      job_id: jobId,
      run_id: jobId,
      session_id: sessionId,
      record_id: recordId,
      status,
      question: displayQuestion,
      answer,
      error,
    },
  };
}

async function handleUiRunBtw(args) {
  const runId = typeof args?.run_id === 'string' ? args.run_id.trim() : '';
  const question = typeof args?.question === 'string' ? args.question.trim() : '';
  const requestedRecordId =
    typeof args?.record_id === 'string' && args.record_id.trim() ? args.record_id.trim() : undefined;

  if (!runId) {
    const error = 'Missing required non-empty "run_id" string.';
    return {
      content: [{ type: 'text', text: error }],
      structuredContent: { ok: false, error },
    };
  }
  if (!question) {
    const error = 'Missing required non-empty "question" string.';
    return {
      content: [{ type: 'text', text: error }],
      structuredContent: { ok: false, error },
    };
  }

  const detail = runStore.getDetail(runId);
  const run = detail?.run || null;
  if (!run) {
    return {
      content: [{ type: 'text', text: 'Run not found.' }],
      structuredContent: { ok: false, error: 'Run not found.' },
    };
  }

  const liveEntry = rpcPool.getEntry(runId);
  const hasActiveRpc = Boolean(liveEntry && liveEntry.client?.isAlive?.());
  const sessionId =
    typeof run.sessionId === 'string' && run.sessionId.trim() ? run.sessionId.trim() : null;
  if (!hasActiveRpc && !sessionId) {
    return {
      content: [{ type: 'text', text: 'Session not ready yet.' }],
      structuredContent: { ok: false, error: 'Session not ready yet.' },
    };
  }

  const started = startRunBtw({
    runId,
    eventRunId: runId,
    run,
    sessionId,
    question,
    requestedRecordId,
  });
  if (!started.ok) {
    return {
      content: [{ type: 'text', text: started.error }],
      structuredContent: { ok: false, error: started.error },
    };
  }

  let timer = null;
  await Promise.race([
    started.firstUpdate,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), 600);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]);
  clearTimeout(timer);

  const seenRecordId = started.getSeenRecordId();
  const structuredContent = { ok: true, run_id: runId, started: true };
  if (seenRecordId) structuredContent.record_id = seenRecordId;
  return {
    content: [
      {
        type: 'text',
        text: seenRecordId
          ? `BTW ${seenRecordId} started for ${runId}.`
          : `BTW started for ${runId}.`,
      },
    ],
    structuredContent,
  };
}

async function handleUiRunBtwCancel(args) {
  const runId = typeof args?.run_id === 'string' ? args.run_id.trim() : '';
  if (!runId) {
    const error = 'Missing required non-empty "run_id" string.';
    return {
      content: [{ type: 'text', text: error }],
      structuredContent: { ok: false, error },
    };
  }
  const recordId =
    typeof args?.record_id === 'string' && args.record_id.trim() ? args.record_id.trim() : undefined;

  try {
    const res = await rpcPool.cancelBtw(runId, recordId);
    const cancelled = Boolean(res?.cancelled);
    return {
      content: [{ type: 'text', text: cancelled ? 'BTW cancelled.' : 'BTW cancel requested.' }],
      structuredContent: { ok: true, cancelled },
    };
  } catch (err) {
    const error = sanitizeError(err?.message || String(err), cachedSecrets);
    return {
      content: [{ type: 'text', text: error }],
      structuredContent: { ok: false, error },
    };
  }
}

async function handleUiTernResume(args) {
  const runId = typeof args?.run_id === 'string' && args.run_id.trim() ? args.run_id.trim() : null;
  const detail = runId ? runStore.getDetail(runId) : null;
  const run = detail?.run || null;

  const sessionId =
    (typeof args?.session_id === 'string' && args.session_id.length > 0 ? args.session_id : null) ??
    (typeof run?.sessionId === 'string' && run.sessionId.length > 0 ? run.sessionId : null);

  if (!sessionId) {
    return {
      content: [{ type: 'text', text: 'missing_session_id' }],
      structuredContent: { opened: false, copied: false, reason: 'missing_session_id', command: '' },
    };
  }

  const cwd =
    (typeof args?.cwd === 'string' && args.cwd.trim().length > 0 ? args.cwd : null) ??
    (typeof run?.cwd === 'string' && run.cwd.trim().length > 0 ? run.cwd : undefined);

  const result = await launchTernResume({ cwd, sessionId });
  const summary = result.opened
    ? `opened Tern (${result.mode})`
    : `not opened: ${result.reason}${result.copied ? ' (command copied to clipboard)' : ''}`;
  return {
    content: [{ type: 'text', text: summary }],
    structuredContent: result,
  };
}

async function handleUiClipboardWrite(args) {
  const res = await writeSystemClipboard(args?.text);
  return {
    content: [{ type: 'text', text: res.ok ? 'copied' : res.error || 'clipboard write failed' }],
    structuredContent: res,
  };
}

// ---------- Dispatcher ----------

async function handleCall(params, requestId) {
  const name = params?.name;
  const args = params?.arguments || {};
  const meta = params?._meta || {};

  try {
    switch (name) {
      case 'omp_list_models':
        return await handleListModels(args);
      case 'omp_run':
        return await handleRun(args, requestId, meta);
      case 'omp_run_parallel':
        return await handleRunParallel(args, requestId, meta);
      case 'omp_start':
        return handleStart(args);
      case 'omp_wait':
        return await handleWait(args, requestId, meta);
      case 'omp_cancel':
        return handleCancel(args);
      case 'omp_steer':
        return await handleSteer(args);
      case 'omp_btw':
        return await handleBtw(args);
      case 'omp_open_panel':
        return await handleUiOpenPanel();
      case 'omp_ui_snapshot': {
        const snap = await buildSnapshot(Boolean(args?.refresh_quota));
        return { content: [{ type: 'text', text: 'ok' }], structuredContent: snap };
      }
      case 'omp_ui_save_settings':
        return await handleUiSaveSettings(args);
      case 'omp_ui_reset_settings': {
        resetUserSettings();
        drainSlotQueue();
        const snap = await buildSnapshot(false);
        return { content: [{ type: 'text', text: 'reset' }], structuredContent: snap };
      }
      case 'omp_ui_quota': {
        const quota = await getOmpUsageQuota({ refresh: Boolean(args?.refresh) });
        return { content: [{ type: 'text', text: formatQuotaSummaryLine(quota) || quota.error || 'ok' }], structuredContent: quota };
      }
      case 'omp_ui_theme': {
        const theme = getActiveAgyTheme({ mode: args?.mode });
        const wp = theme.wallpaper;
        const summary =
          `mode=${theme.mode} | theme=${theme.found ? theme.label || theme.themeId || 'unknown' : 'fallback'}` +
          ` | wallpaper=${wp ? `${wp.mime} (${wp.bytes} bytes)` : 'none'}`;
        return { content: [{ type: 'text', text: summary }], structuredContent: theme };
      }
      case 'omp_ui_runs_list': {
        const runs = runStore.list(clampInt(args?.limit, 40, 1, 60));
        return {
          content: [{ type: 'text', text: `${runs.length} runs` }],
          structuredContent: {
            runs,
            pool: { active: activeSlots, max: getMaxConcurrent(), queued: slotQueue.length },
          },
        };
      }
      case 'omp_ui_run_detail': {
        const sinceRev = typeof args?.since_rev === 'number' ? args.since_rev : null;
        const detail = runStore.getDetail(args.run_id, { sinceRev });
        if (!detail) return { isError: true, content: [{ type: 'text', text: 'Run not found' }] };
        const summary =
          detail.mode === 'unchanged'
            ? `unchanged rev=${detail.rev}`
            : detail.mode === 'delta'
              ? `delta rev=${detail.rev} events=${detail.events.length}/${detail.totalEvents}`
              : `${detail.run.status} rev=${detail.rev}`;
        return { content: [{ type: 'text', text: summary }], structuredContent: detail };
      }
      case 'omp_ui_run_stop': {
        return handleCancel({ job_id: args?.run_id });
      }
      case 'omp_ui_run_send':
        return await handleUiRunSend(args);
      case 'omp_ui_run_steer':
        return await handleUiRunSteer(args);
      case 'omp_ui_run_btw':
        return await handleUiRunBtw(args);
      case 'omp_ui_run_btw_cancel':
        return await handleUiRunBtwCancel(args);
      case 'omp_ui_runs_clear': {
        runStore.clearFinished();
        return { content: [{ type: 'text', text: 'cleared' }], structuredContent: { runs: runStore.list(40) } };
      }
      case 'omp_ui_tern_resume':
        return await handleUiTernResume(args);
      case 'omp_ui_clipboard_write':
        return await handleUiClipboardWrite(args);
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    const safeMsg = sanitizeError(err?.message || String(err), cachedSecrets);
    return {
      isError: true,
      content: [{ type: 'text', text: safeMsg }],
    };
  }
}

function handleResourcesList() {
  return {
    resources: [
      {
        uri: APP_URI,
        name: 'OMP Bridge Panel',
        description: 'Interactive sidebar & aux pane UI for OMP Bridge.',
        mimeType: APP_MIME,
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  };
}

function handleResourcesRead(params) {
  const uri = params?.uri;
  if (uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${uri}`);
  }
  const html = existsSync(UI_HTML_PATH)
    ? readFileSync(UI_HTML_PATH, 'utf8')
    : '<!doctype html><html><body style="font-family:sans-serif;padding:16px">OMP Bridge UI not built yet. Run <code>npm run build:ui</code>.</body></html>';
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: html,
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  };
}

function handleCancelled(params) {
  const targetId = params?.requestId;
  if (targetId === undefined || targetId === null) return;
  for (const [, entry] of activeHandles.entries()) {
    if (entry.requestId === targetId) entry.cancel();
  }
}

async function onLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = msg;

  // Notification (no id)
  if (id === undefined || id === null) {
    if (method === 'notifications/cancelled') handleCancelled(params);
    return;
  }

  try {
    switch (method) {
      case 'initialize': {
        const clientProto = params?.protocolVersion || '2025-03-26';
        reply(id, {
          protocolVersion: clientProto,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: { name: 'agy-omp-bridge', version: SERVER_VERSION },
          instructions: SERVER_INSTRUCTIONS,
        });
        break;
      }
      case 'ping':
        reply(id, {});
        break;
      case 'tools/list':
        reply(id, { tools: buildToolsList() });
        break;
      case 'tools/call': {
        const result = await handleCall(params, id);
        reply(id, result);
        break;
      }
      case 'resources/list':
        reply(id, handleResourcesList());
        break;
      case 'resources/read':
        reply(id, handleResourcesRead(params));
        break;
      default:
        replyError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    replyError(id, -32603, sanitizeError(err?.message || String(err), cachedSecrets));
  }
}

let shutdownStarted = false;
async function shutdown() {
  if (shutdownStarted) return;
  shutdownStarted = true;
  for (const [, entry] of activeHandles.entries()) {
    try {
      entry.cancel();
    } catch {
      /* ignore */
    }
  }
  try {
    await rpcPool.disposeAll();
  } catch {
    /* ignore cleanup failures during shutdown */
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  onLine(line).catch((err) => logErr(err?.stack || String(err)));
});
rl.on('close', shutdown);
