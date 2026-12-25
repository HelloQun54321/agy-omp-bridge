// `omp --mode=rpc` protocol client and short-keepalive session pool.
// Zero runtime dependencies: uses Node.js built-ins only.

import { spawn as spawnChildProcess } from 'node:child_process';
import path from 'node:path';
import {
  DEFAULT_IDLE_TIMEOUT,
  DEFAULT_TIMEOUT,
  HIGH_EFFORT_MIN_IDLE_TIMEOUT,
  READ_ONLY_TOOLS,
  WORKSPACE_WRITE_TOOLS,
} from './constants.mjs';
import { sanitizeError } from './catalog.mjs';
import {
  createOmpEventProcessor,
  extractInterruptProgress,
  extractTextFromContent,
  hasToolCallInContent,
  killProcessTree,
  resolveFinalAnswer,
} from './omp-runner.mjs';
import { resolveOmpBin } from './omp-bin.mjs';

const INTERACTIVE_UI_METHODS = new Set(['select', 'confirm', 'input', 'editor', 'ask', 'form']);
const BTW_TERMINAL_STATUSES = new Set(['complete', 'cancelled', 'error', 'interrupted']);
const DEFAULT_RPC_KEEPALIVE_MS = 120_000;
const DEFAULT_MAX_IDLE = 6;
const DEFAULT_ABORT_GRACE_MS = 1500;
const DEFAULT_CLOSE_GRACE_MS = 1000;
const KILL_SETTLE_GRACE_MS = 250;
const DEFAULT_RECONFIGURE_TIMEOUT_MS = 1500;
const PROMPT_RESULT_GRACE_MS = 250;
const PROMPT_RESULT_GRACE_MAX_MS = 1500;
const STALE_RPC_CHUNK_MS = 30000;
const PROTOCOL_FRAME_TYPES = new Set([
  'ready',
  'response',
  'prompt_result',
  'session_settled',
  'extension_ui_request',
  'extension_ui_response',
  'available_commands_update',
  'extension_error',
  'rpc_frame_error',
  'command_output',
  'session_info_update',
  'rpc_chunk',
]);

export function buildRpcArgs(options = {}) {
  const args = ['--mode=rpc', '--no-pty', '--no-title', '--no-ui'];

  if (!options.enableExtensions) args.push('--no-extensions');
  if (!options.enableSkills) args.push('--no-skills');
  if (!options.enableRules) args.push('--no-rules');

  if (options.cwd) args.push(`--cwd=${options.cwd}`);
  if (options.model) args.push(`--model=${options.model}`);
  if (options.thinking) args.push(`--thinking=${options.thinking}`);

  if (options.sessionId) {
    args.push(`--resume=${options.sessionId}`);
  } else if (options.ephemeral) {
    args.push('--no-session');
  }

  if (options.customTools && typeof options.customTools === 'string' && options.customTools.trim()) {
    args.push(`--tools=${options.customTools.trim()}`);
  } else if (options.permissionMode === 'read-only') {
    args.push('--no-tools', `--tools=${READ_ONLY_TOOLS}`);
  } else if (options.permissionMode === 'workspace-write') {
    args.push(`--tools=${WORKSPACE_WRITE_TOOLS}`);
  }
  // permissionMode === 'full' inherits omp's default tools & configured MCPs

  return args;
}

function extractModelName(value, providerHint = '') {
  if (!value) return '';
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return '';
    if (providerHint && !s.startsWith(`${providerHint}/`) && !s.includes('/')) {
      return `${providerHint}/${s}`;
    }
    return s;
  }
  if (typeof value === 'object') {
    const provider = value.provider || providerHint || '';
    const id = value.id ?? value.modelId ?? value.model ?? value.name ?? '';
    if (typeof id !== 'string' || !id.trim()) return '';
    const clean = id.trim();
    if (provider && !clean.startsWith(`${provider}/`)) return `${provider}/${clean}`;
    return clean;
  }
  return '';
}

function parseModelSpec(spec, fallbackProvider = '') {
  const text = String(spec ?? '').trim();
  if (!text) return null;
  const slash = text.indexOf('/');
  if (slash > 0 && slash < text.length - 1) {
    return { provider: text.slice(0, slash), modelId: text.slice(slash + 1) };
  }
  if (fallbackProvider) return { provider: fallbackProvider, modelId: text };
  return null;
}

function stripThinkingSuffix(m) {
  return String(m ?? '').trim().replace(/:(minimal|low|medium|high|xhigh|max)$/i, '');
}

function modelsEquivalent(a, b) {
  const na = stripThinkingSuffix(a);
  const nb = stripThinkingSuffix(b);
  if (!na || !nb) return true;
  if (na === nb) return true;
  if (!na.includes('/') && nb.endsWith(`/${na}`)) return true;
  if (!nb.includes('/') && na.endsWith(`/${nb}`)) return true;
  return false;
}

function normalizeCoreConfig(opts = {}) {
  const customTools =
    typeof opts.customTools === 'string' && opts.customTools.trim()
      ? opts.customTools.trim()
      : null;
  return JSON.stringify({
    cwd: opts.cwd ? path.resolve(String(opts.cwd)) : '',
    permissionMode: opts.permissionMode || 'read-only',
    customTools,
    enableExtensions: Boolean(opts.enableExtensions),
    enableSkills: opts.enableSkills !== undefined ? Boolean(opts.enableSkills) : true,
    enableRules: opts.enableRules !== undefined ? Boolean(opts.enableRules) : true,
  });
}

function resolveKeepaliveMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  const raw = process.env.OMP_BRIDGE_RPC_KEEPALIVE_SEC;
  if (raw !== undefined && String(raw).trim() !== '') {
    const sec = Number(raw);
    if (Number.isFinite(sec) && sec >= 0) return Math.round(sec * 1000);
  }
  return DEFAULT_RPC_KEEPALIVE_MS;
}

function nowMs() {
  return Date.now();
}

function extractFinalTextFromPromptResult(frame) {
  if (!frame || typeof frame !== 'object') return '';
  const textFromValue = (value) => {
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return extractTextFromContent(value);
    if (value && typeof value === 'object' && typeof value.text === 'string') {
      return value.text.trim();
    }
    return '';
  };
  const textFromMessage = (m) => {
    if (!m || typeof m !== 'object') return '';
    if (m.role && m.role !== 'assistant') return '';
    if (m.role === 'toolResult' || m.role === 'tool') return '';
    if (m.stopReason === 'error' || m.errorMessage) return '';
    if (m.stopReason === 'toolUse' || hasToolCallInContent(m.content)) return '';
    return extractTextFromContent(m.content) || (typeof m.text === 'string' ? m.text.trim() : '');
  };

  if (frame.message !== undefined) {
    if (typeof frame.message === 'string' || Array.isArray(frame.message)) {
      const text = textFromValue(frame.message);
      if (text) return text;
    } else if (frame.message && typeof frame.message === 'object') {
      const text = textFromMessage(frame.message);
      if (text) return text;
      if (!frame.message.role) {
        const looseText = textFromValue(frame.message);
        if (looseText) return looseText;
      }
    }
  }
  if (Array.isArray(frame.messages)) {
    for (let i = frame.messages.length - 1; i >= 0; i--) {
      const m = frame.messages[i];
      if (!m || typeof m !== 'object') continue;
      if (m.role === 'toolResult' || m.role === 'tool' || m.role === 'user') break;
      if (m.role !== 'assistant') continue;
      if (m.stopReason === 'error' || m.errorMessage) break;
      if (m.stopReason === 'toolUse' || hasToolCallInContent(m.content)) break;
      const text = extractTextFromContent(m.content);
      if (text) return text;
    }
  }
  for (const key of ['text', 'answer']) {
    const text = textFromValue(frame[key]);
    if (text) return text;
  }
  return '';
}

export class OmpRpcClient {
  constructor(options = {}) {
    this.options = { ...options };
    this.binPath =
      options.binPath ||
      (typeof options.spawn === 'function' ? 'omp' : resolveOmpBin()) ||
      'omp';
    this.cwd = options.cwd || null;
    this.model = options.model || null;
    this.currentModel = options.model || null;
    this.provider = '';
    this.thinking = options.thinking || null;
    this.currentThinking = options.thinking || null;
    this.permissionMode = options.permissionMode || 'read-only';
    this.sessionId = options.sessionId || null;
    this.ephemeral = Boolean(options.ephemeral);
    this.customTools = options.customTools ?? null;
    this.enableExtensions = Boolean(options.enableExtensions);
    this.enableSkills = options.enableSkills !== undefined ? Boolean(options.enableSkills) : true;
    this.enableRules = options.enableRules !== undefined ? Boolean(options.enableRules) : true;
    this.secrets = Array.isArray(options.secrets) ? options.secrets : [];
    this._spawn = typeof options.spawn === 'function' ? options.spawn : spawnChildProcess;
    this.startupTimeoutMs =
      typeof options.startupTimeoutMs === 'number' && Number.isFinite(options.startupTimeoutMs)
        ? options.startupTimeoutMs
        : 30000;
    this.abortGraceMs =
      typeof options.abortGraceMs === 'number' && Number.isFinite(options.abortGraceMs)
        ? Math.max(0, options.abortGraceMs)
        : DEFAULT_ABORT_GRACE_MS;
    this.closeGraceMs =
      typeof options.closeGraceMs === 'number' && Number.isFinite(options.closeGraceMs)
        ? Math.max(0, options.closeGraceMs)
        : DEFAULT_CLOSE_GRACE_MS;

    this.args = buildRpcArgs({
      cwd: this.cwd,
      model: this.model,
      thinking: this.thinking,
      permissionMode: this.permissionMode,
      sessionId: this.sessionId,
      ephemeral: this.ephemeral,
      customTools: this.customTools,
      enableExtensions: this.enableExtensions,
      enableSkills: this.enableSkills,
      enableRules: this.enableRules,
    });

    this.child = null;
    this._cmdSeq = 0;
    this._pending = new Map();
    this._listeners = new Set();
    this._exitListeners = new Set();
    this._chunks = new Map();
    this._chunkActivityListeners = new Set();
    this._stdoutBuf = '';
    this._ready = false;
    this._readyFrame = null;
    this._readySettled = false;
    this._exited = false;
    this._exitCode = null;
    this._spawnError = null;
    this._closing = false;
    this._closed = false;
    this._closePromise = null;
    this._stderr = '';
    this._nonJsonLines = [];
    this._activeRun = null;
    this._activeRunStderrTarget = null;

    this._readyPromise = new Promise((resolve, reject) => {
      this._resolveReady = (frame) => {
        if (this._readySettled) return;
        this._readySettled = true;
        resolve(frame);
      };
      this._rejectReady = (err) => {
        if (this._readySettled) return;
        this._readySettled = true;
        reject(err);
      };
    });
    // Prevent unhandled rejections when nobody waits eagerly; waitReady still observes the rejection.
    this._readyPromise.catch(() => {});

    this._start();
  }

  _start() {
    let child;
    try {
      child = this._spawn(this.binPath, this.args, {
        cwd: this.cwd || process.cwd(),
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...(this.options.env || {}) },
      });
    } catch (err) {
      const error = new Error(
        sanitizeError(`Failed to spawn omp RPC: ${err?.message || String(err)}`, this.secrets)
      );
      this._spawnError = error;
      this._exited = true;
      this._rejectReady(error);
      return;
    }

    this.child = child;
    if (!child) {
      const error = new Error('Failed to spawn omp RPC: spawn returned no child process.');
      this._spawnError = error;
      this._exited = true;
      this._rejectReady(error);
      return;
    }

    try {
      if (typeof child.exitCode === 'number') {
        this._exitCode = child.exitCode;
      }
    } catch {
      /* ignore */
    }

    const stdout = child.stdout;
    if (stdout) {
      try {
        stdout.setEncoding?.('utf8');
      } catch {
        /* ignore */
      }
      stdout.on?.('data', (chunk) => {
        this._onStdoutData(typeof chunk === 'string' ? chunk : String(chunk));
      });
      stdout.on?.('end', () => this._flushStdoutRemainder());
      stdout.on?.('error', () => {});
    }
    const stderr = child.stderr;
    if (stderr) {
      try {
        stderr.setEncoding?.('utf8');
      } catch {
        /* ignore */
      }
      stderr.on?.('data', (chunk) => {
        this._onStderrData(typeof chunk === 'string' ? chunk : String(chunk));
      });
      stderr.on?.('error', () => {});
    }
    const stdin = child.stdin;
    if (stdin) stdin.on?.('error', () => {});

    child.on?.('error', (err) => this._onChildError(err));
    child.on?.('exit', (code, signal) => this._finalizeExit(code, signal));
    child.on?.('close', (code, signal) => this._finalizeExit(code, signal));
  }

  _onStdoutData(chunk) {
    this._stdoutBuf += chunk;
    let nl;
    while ((nl = this._stdoutBuf.indexOf('\n')) >= 0) {
      const line = this._stdoutBuf.slice(0, nl).replace(/\r$/, '').trim();
      this._stdoutBuf = this._stdoutBuf.slice(nl + 1);
      if (!line) continue;
      this._handleLine(line);
    }
  }

  _flushStdoutRemainder() {
    const tail = this._stdoutBuf.trim();
    this._stdoutBuf = '';
    if (tail) this._handleLine(tail);
  }

  _handleLine(line) {
    if (line.startsWith('{')) {
      try {
        const msg = JSON.parse(line);
        if (msg && typeof msg === 'object') {
          this._handleMessage(msg);
          return;
        }
      } catch {
        /* fall through: non-json line */
      }
    }
    this._nonJsonLines.push(line);
    if (this._nonJsonLines.length > 200) this._nonJsonLines.shift();
  }

  _notifyChunkActivity(msg) {
    for (const listener of [...this._chunkActivityListeners]) {
      try {
        listener(msg);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  _addChunkActivityListener(fn) {
    this._chunkActivityListeners.add(fn);
    return () => this._chunkActivityListeners.delete(fn);
  }

  _pruneStaleChunks(maxAgeMs = STALE_RPC_CHUNK_MS) {
    const now = Date.now();
    for (const [chunkId, seq] of this._chunks) {
      const updatedAt = typeof seq?.updatedAt === 'number' ? seq.updatedAt : 0;
      if (!updatedAt || now - updatedAt > maxAgeMs) this._chunks.delete(chunkId);
    }
  }

  _reassembleChunk(msg) {
    this._notifyChunkActivity(msg);
    const { chunkId, index, count, data } = msg;
    if (typeof chunkId !== 'string' || !chunkId) return null;
    if (!Number.isInteger(count) || count < 1) return null;
    if (!Number.isInteger(index) || index < 0 || index >= count) return null;
    if (typeof data !== 'string') return null;

    const now = Date.now();
    let seq = this._chunks.get(chunkId);
    if (!seq || seq.count !== count) {
      seq = { count, parts: new Array(count), received: 0, createdAt: now, updatedAt: now };
      this._chunks.set(chunkId, seq);
    } else {
      seq.updatedAt = now;
    }
    if (seq.parts[index] === undefined) {
      let buf;
      try {
        buf = Buffer.from(data, 'base64');
      } catch {
        return null;
      }
      seq.parts[index] = buf;
      seq.received += 1;
    }
    if (seq.received < seq.count) return null;
    this._chunks.delete(chunkId);
    try {
      const text = Buffer.concat(seq.parts).toString('utf8');
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'rpc_chunk') {
      const assembled = this._reassembleChunk(msg);
      if (assembled) this._handleMessage(assembled);
      return;
    }

    if (msg.type === 'ready') {
      this._ready = true;
      this._readyFrame = msg;
      if (typeof msg.sessionId === 'string' && msg.sessionId) this.sessionId = msg.sessionId;
      this._resolveReady(msg);
    } else if (msg.type === 'extension_ui_request') {
      this._maybeAutoReplyUi(msg);
    } else if (msg.type === 'response') {
      this._handleResponse(msg);
    }

    this._notifyFrame(msg);
  }

  _maybeAutoReplyUi(msg) {
    if (msg.id === undefined || msg.id === null || msg.id === '') return;
    const method = msg.method ?? msg.request?.method;
    const known = INTERACTIVE_UI_METHODS.has(method);
    try {
      this._writeJson(
        known
          ? {
              type: 'extension_ui_response',
              id: msg.id,
              cancelled: true,
              timedOut: false,
            }
          : {
              type: 'extension_ui_response',
              id: msg.id,
              cancelled: true,
            }
      );
    } catch {
      /* ignore write failure: process may be exiting */
    }
  }

  _handleResponse(msg) {
    if (typeof msg.id !== 'string' || !msg.id) return;
    const pending = this._pending.get(msg.id);
    if (!pending) return;
    if (pending.done) return;
    pending.done = true;
    clearTimeout(pending.timer);
    this._pending.delete(msg.id);
    if (msg.success === true) {
      pending.resolve(msg.data);
    } else {
      const reason = msg.error || `omp RPC command '${msg.command || pending.type}' failed`;
      pending.reject(new Error(sanitizeError(String(reason), this.secrets)));
    }
  }

  _discardPending(id) {
    const pending = this._pending.get(id);
    if (!pending) return;
    pending.done = true;
    clearTimeout(pending.timer);
    this._pending.delete(id);
  }

  _notifyFrame(msg) {
    for (const listener of [...this._listeners]) {
      try {
        listener(msg);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  _notifyExit(info) {
    for (const listener of [...this._exitListeners]) {
      try {
        listener(info);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  _addFrameListener(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _addExitListener(fn) {
    this._exitListeners.add(fn);
    return () => this._exitListeners.delete(fn);
  }

  _onStderrData(chunk) {
    this._stderr += chunk;
    if (this._stderr.length > 65536) this._stderr = this._stderr.slice(-65536);
    const target = this._activeRunStderrTarget;
    if (target && typeof target.stderr === 'string' && target.stderr.length < 16384) {
      target.stderr += chunk.slice(0, 16384 - target.stderr.length);
    }
  }

  _onChildError(err) {
    const error = new Error(
      sanitizeError(`omp RPC process error: ${err?.message || String(err)}`, this.secrets)
    );
    this._spawnError = this._spawnError || error;
    if (!this._ready) this._rejectReady(error);
    this._finalizeExit(
      typeof this.child?.exitCode === 'number' ? this.child.exitCode : null,
      null,
      error
    );
  }

  _finalizeExit(code, signal, cause = null) {
    if (this._exited) return;
    this._exited = true;
    if (typeof code === 'number') this._exitCode = code;
    else if (typeof this.child?.exitCode === 'number') this._exitCode = this.child.exitCode;
    this._closing = true;
    this._flushStdoutRemainder();

    const causeText = this._spawnError?.message || cause?.message || '';
    if (!this._ready) {
      this._rejectReady(
        new Error(
          sanitizeError(
            `omp RPC exited before ready${this._exitCode !== null ? ` (code ${this._exitCode})` : ''}${
              causeText ? `: ${causeText}` : ''
            }${this._stderr ? `\n${this._stderr.slice(-2000)}` : ''}`,
            this.secrets
          )
        )
      );
    }

    const exitError = new Error(
      sanitizeError(
        `omp RPC process exited${
          this._exitCode !== null ? ` with code ${this._exitCode}` : ''
        }${causeText ? `: ${causeText}` : ''}${
          this._stderr ? `\n${this._stderr.slice(-2000)}` : ''
        }`,
        this.secrets
      )
    );
    for (const [id, pending] of this._pending) {
      if (pending.done) continue;
      pending.done = true;
      clearTimeout(pending.timer);
      this._pending.delete(id);
      pending.reject(exitError);
    }
    this._pending.clear();
    this._chunks.clear();
    this._chunkActivityListeners.clear();
    this._notifyExit({
      code: this._exitCode,
      signal: signal || null,
      error: exitError,
    });
  }

  _writeJson(obj) {
    const stdin = this.child?.stdin;
    if (!stdin) throw new Error('omp RPC stdin is unavailable');
    stdin.write(`${JSON.stringify(obj)}\n`);
  }

  _allocateCommandId() {
    this._cmdSeq += 1;
    return `rpc_${this._cmdSeq}`;
  }

  _sendCommand(type, payload = {}, { timeoutMs = 30000, id } = {}) {
    if (this._exited || this._closing || !this.child) {
      return Promise.reject(
        new Error(`omp RPC client is not running (cannot send '${type}')`)
      );
    }
    const commandId = id || this._allocateCommandId();
    const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const pending = this._pending.get(commandId);
        if (!pending || pending.done) return;
        pending.done = true;
        this._pending.delete(commandId);
        reject(
          new Error(
            sanitizeError(
              `RPC command '${type}' timed out after ${ms}ms${
                this._stderr ? `\n${this._stderr.slice(-1000)}` : ''
              }`,
              this.secrets
            )
          )
        );
      }, ms);
      const pending = { type, timer, resolve, reject, done: false };
      this._pending.set(commandId, pending);
      try {
        this._writeJson({ ...(payload || {}), type, id: commandId });
      } catch (err) {
        if (!pending.done) {
          pending.done = true;
          clearTimeout(timer);
          this._pending.delete(commandId);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });
  }

  waitReady(startupTimeoutMs) {
    if (this._ready) return Promise.resolve(this._readyFrame);
    if (this._exited && this._spawnError) return Promise.reject(this._spawnError);
    const ms =
      typeof startupTimeoutMs === 'number' && Number.isFinite(startupTimeoutMs) && startupTimeoutMs > 0
        ? startupTimeoutMs
        : this.startupTimeoutMs;
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(
          new Error(
            sanitizeError(
              `Timeout waiting for omp RPC ready after ${ms}ms${
                this._stderr ? `: ${this._stderr.slice(-1000)}` : ''
              }`,
              this.secrets
            )
          )
        );
      }, ms);
      this._readyPromise.then(
        (frame) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(frame);
        },
        (err) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  isReady() {
    return this._ready && this.isAlive();
  }

  isAlive() {
    return Boolean(this.child) && !this._exited && !this._closing;
  }

  _inferProvider() {
    if (this.provider) return this.provider;
    const src = this.currentModel || this.model || '';
    const slash = src.indexOf('/');
    if (slash > 0) return src.slice(0, slash);
    return '';
  }

  async sendCommand(type, payload = {}, opts = {}) {
    return this._sendCommand(type, payload, opts);
  }

  async getState() {
    const data = await this._sendCommand('get_state', {}, { timeoutMs: 30000 });
    const state = data && typeof data === 'object' ? data : {};
    if (typeof state.sessionId === 'string' && state.sessionId) this.sessionId = state.sessionId;
    const modelName = extractModelName(state.model);
    if (modelName) {
      this.currentModel = modelName;
      if (typeof state.model === 'object' && state.model?.provider) {
        this.provider = state.model.provider;
      } else {
        const slash = modelName.indexOf('/');
        if (slash > 0) this.provider = modelName.slice(0, slash);
      }
    }
    return state;
  }

  async setModel(model, { thinking = null, timeoutMs = 3000 } = {}) {
    const spec = parseModelSpec(model, this._inferProvider());
    if (!spec) return false;
    const payload = { provider: spec.provider, modelId: spec.modelId };
    if (thinking) payload.thinkingLevel = thinking;
    await this._sendCommand('set_model', payload, {
      timeoutMs:
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
          ? timeoutMs
          : 3000,
    });
    this.model = String(model).trim();
    this.currentModel = this.model;
    this.provider = spec.provider;
    if (thinking) this.thinking = thinking;
    return true;
  }

  async setThinkingLevel(level, { timeoutMs = 3000 } = {}) {
    if (!level) return false;
    await this._sendCommand('set_thinking_level', { level }, {
      timeoutMs:
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
          ? timeoutMs
          : 3000,
    });
    this.thinking = level;
    this.currentThinking = level;
    return true;
  }

  runPrompt(task, opts = {}) {
    if (this._activeRun) {
      const rejected = Promise.reject(
        new Error('A prompt is already running on this omp RPC client')
      );
      rejected.catch(() => {});
      return rejected;
    }

    const startedAt = nowMs();
    const requestedModel = opts.requestedModel ?? opts.model ?? this.model ?? null;
    const effectiveThinking = opts.thinking ?? this.thinking ?? null;
    const secrets = Array.isArray(opts.secrets) && opts.secrets.length ? opts.secrets : this.secrets;
    const timeoutSec = Number.isFinite(Number(opts.timeoutSec))
      ? Math.max(0, Number(opts.timeoutSec))
      : DEFAULT_TIMEOUT;
    const idleTimeoutSec = Number.isFinite(Number(opts.idleTimeoutSec))
      ? Math.max(0, Number(opts.idleTimeoutSec))
      : DEFAULT_IDLE_TIMEOUT;
    const effectiveIdleSec =
      idleTimeoutSec > 0 && (effectiveThinking === 'xhigh' || effectiveThinking === 'max')
        ? Math.max(idleTimeoutSec, HIGH_EFFORT_MIN_IDLE_TIMEOUT)
        : idleTimeoutSec;

    const processor = createOmpEventProcessor({
      model: requestedModel,
      sessionId: this.sessionId || null,
      secrets,
      startedAt,
      onEvent: opts.onEvent,
      onProgress: opts.onProgress,
      onModelChange: (info) => {
        if (info?.model) this.currentModel = info.model;
        try {
          opts.onModelChange?.(info);
        } catch {
          /* ignore */
        }
      },
      onStatsUpdate: opts.onStatsUpdate,
    });
    const state = processor.state;
    state.requestedModel = requestedModel;
    state.model = state.model || requestedModel;

    const nonJsonStart = this._nonJsonLines.length;
    const toolStarts = new Map();
    let settled = false;
    let terminationReason = null;
    let finalError = null;
    let abortRequested = false;
    let abortTimer = null;
    let abortKillTimer = null;
    let wallTimer = null;
    let idleTimer = null;
    let promptId = null;
    let localAck = false;
    let removeFrameListener = null;
    let removeExitListener = null;
    let removeChunkActivityListener = null;
    let promptResultGraceTimer = null;
    let promptResultGracePending = false;
    let promptResultGraceStartedAt = 0;
    let resolveRun;
    const promise = new Promise((resolve) => {
      resolveRun = resolve;
    });

    const clearTimers = () => {
      if (wallTimer) {
        clearTimeout(wallTimer);
        wallTimer = null;
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (abortTimer) {
        clearTimeout(abortTimer);
        abortTimer = null;
      }
      if (abortKillTimer) {
        clearTimeout(abortKillTimer);
        abortKillTimer = null;
      }
      if (promptResultGraceTimer) {
        clearTimeout(promptResultGraceTimer);
        promptResultGraceTimer = null;
      }
      promptResultGracePending = false;
      promptResultGraceStartedAt = 0;
    };

    const finalize = ({ status = 'completed' } = {}) => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (removeFrameListener) {
        removeFrameListener();
        removeFrameListener = null;
      }
      if (removeExitListener) {
        removeExitListener();
        removeExitListener = null;
      }
      if (removeChunkActivityListener) {
        removeChunkActivityListener();
        removeChunkActivityListener = null;
      }
      if (promptId) this._discardPending(promptId);
      if (this._activeRun && this._activeRun.state === state) this._activeRun = null;
      if (this._activeRunStderrTarget === state) this._activeRunStderrTarget = null;
      this._pruneStaleChunks();
      toolStarts.clear();

      const reason = terminationReason || (status === 'completed' ? 'completed' : 'error');
      const interrupted = reason !== 'completed';
      const nonJsonLines = this._nonJsonLines.slice(nonJsonStart);
      const finalAnswer = resolveFinalAnswer(state, { interrupted, nonJsonLines, secrets });
      const answerMissing = Boolean(
        status === 'completed' &&
          !localAck &&
          state.toolCount > 0 &&
          !finalAnswer
      );
      const answerFromStream = interrupted && Boolean(state.currentTurnText.trim());
      const progress = interrupted ? extractInterruptProgress(state, { secrets }) : null;
      const interruptFields = interrupted
        ? {
            recentTools: progress.recentTools,
            lastThinkingTail: progress.lastThinkingTail,
            answerFromStream,
          }
        : { answerFromStream: false };
      const cleanStderr = sanitizeError(String(state.stderr || '').trim(), secrets);
      const safeState = {
        ...state,
        usage: { ...state.usage },
        toolBreakdown: { ...state.toolBreakdown },
        liveActivity: { ...state.liveActivity },
        lastNarration: sanitizeError(state.lastNarration || '', secrets),
        stderr: cleanStderr,
        streamedText: sanitizeError(state.streamedText, secrets),
        currentTurnText: sanitizeError(state.currentTurnText, secrets),
        currentTurnThinking: sanitizeError(state.currentTurnThinking, secrets),
        lastThinkingTail: sanitizeError(
          String(state.lastThinkingTail || '').trim().slice(-600),
          secrets
        ),
      };
      const durationMs = nowMs() - startedAt;
      const exitCode =
        typeof this._exitCode === 'number'
          ? this._exitCode
          : typeof this.child?.exitCode === 'number'
            ? this.child.exitCode
            : null;
      const base = {
        ...safeState,
        ...interruptFields,
        runId: opts.runId ?? null,
        exitCode,
        cancelled: reason === 'cancelled',
        terminationReason: reason,
        durationMs,
        answer: finalAnswer,
        answerMissing,
      };

      if (reason === 'cancelled') {
        resolveRun({
          ...base,
          ok: false,
          error: 'Cancelled by caller.',
        });
        return;
      }
      if (reason === 'timed_out' || reason === 'idle_timeout') {
        resolveRun({
          ...base,
          ok: false,
          error: `omp RPC terminated (${reason}) after ${(durationMs / 1000).toFixed(1)}s.${
            cleanStderr ? `\n${cleanStderr}` : ''
          }`,
        });
        return;
      }
      if (reason === 'error') {
        resolveRun({
          ...base,
          ok: false,
          error: sanitizeError(
            finalError || cleanStderr || 'omp RPC prompt failed.',
            secrets
          ),
        });
        return;
      }
      const ok =
        status === 'completed' &&
        (localAck || finalAnswer.length > 0 || state.toolCount > 0);
      resolveRun({
        ...base,
        ok,
        error: ok ? null : cleanStderr || 'omp RPC completed without output.',
        ...(ok ? {} : { terminationReason: 'error', cancelled: false }),
      });
    };

    const resetIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (effectiveIdleSec > 0 && effectiveIdleSec < timeoutSec) {
        idleTimer = setTimeout(() => requestAbort('idle_timeout'), effectiveIdleSec * 1000);
      }
    };

    const armPromptResultGrace = () => {
      if (promptResultGraceTimer || settled) return;
      promptResultGracePending = true;
      promptResultGraceStartedAt = nowMs();
      promptResultGraceTimer = setTimeout(() => {
        promptResultGraceTimer = null;
        promptResultGracePending = false;
        promptResultGraceStartedAt = 0;
        finalize({ status: 'completed' });
      }, PROMPT_RESULT_GRACE_MS);
    };

    const resetPromptResultGrace = () => {
      if (!promptResultGracePending || settled) return;
      const elapsed = Math.max(0, nowMs() - promptResultGraceStartedAt);
      const remaining = PROMPT_RESULT_GRACE_MAX_MS - elapsed;
      if (remaining <= 0) {
        finishPromptResultGrace();
        return;
      }
      if (promptResultGraceTimer) {
        clearTimeout(promptResultGraceTimer);
        promptResultGraceTimer = null;
      }
      promptResultGraceTimer = setTimeout(() => {
        promptResultGraceTimer = null;
        promptResultGracePending = false;
        promptResultGraceStartedAt = 0;
        finalize({ status: 'completed' });
      }, Math.min(PROMPT_RESULT_GRACE_MS, remaining));
    };

    const finishPromptResultGrace = () => {
      if (!promptResultGracePending || settled) return;
      promptResultGracePending = false;
      promptResultGraceStartedAt = 0;
      if (promptResultGraceTimer) {
        clearTimeout(promptResultGraceTimer);
        promptResultGraceTimer = null;
      }
      finalize({ status: 'completed' });
    };

    const requestAbort = (reason) => {
      if (settled) return Promise.resolve();
      if (!terminationReason) terminationReason = reason;
      if (abortRequested) return Promise.resolve();
      abortRequested = true;
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (wallTimer) {
        clearTimeout(wallTimer);
        wallTimer = null;
      }
      let abortPromise;
      try {
        abortPromise = this._sendCommand('abort', {}, {
          timeoutMs: Math.max(1000, this.abortGraceMs),
        });
      } catch {
        abortPromise = Promise.resolve();
      }
      abortPromise.catch(() => {});
      abortTimer = setTimeout(() => {
        abortTimer = null;
        if (settled) return;
        this._forceKill();
        if (settled) return;
        abortKillTimer = setTimeout(() => {
          abortKillTimer = null;
          if (settled) return;
          this._finalizeExit(
            typeof this.child?.exitCode === 'number' ? this.child.exitCode : null,
            null,
            new Error('omp RPC killed after abort grace period')
          );
          if (!settled) {
            finalError = 'omp RPC process did not exit after abort.';
            finalize({ status: 'error' });
          }
        }, KILL_SETTLE_GRACE_MS);
      }, this.abortGraceMs);
      return abortPromise;
    };

    const onExit = () => {
      if (settled) return;
      if (terminationReason) {
        finalize({ status: 'error' });
        return;
      }
      const code =
        typeof this._exitCode === 'number'
          ? this._exitCode
          : typeof this.child?.exitCode === 'number'
            ? this.child.exitCode
            : null;
      finalError = sanitizeError(
        `omp RPC process exited${code !== null ? ` with code ${code}` : ''} before prompt_result.${
          this._stderr ? `\n${this._stderr.slice(-2000)}` : ''
        }`,
        secrets
      );
      terminationReason = 'error';
      finalize({ status: 'error' });
    };

    const handlePromptResult = (frame) => {
      if (frame.id && promptId && frame.id !== promptId) return;
      const status = typeof frame.status === 'string' ? frame.status : 'completed';
      if (status === 'error') {
        const raw =
          frame.error && typeof frame.error === 'object'
            ? frame.error.message || frame.error.error || JSON.stringify(frame.error)
            : frame.error;
        finalError = sanitizeError(String(raw || 'Prompt failed'), secrets);
        if (!terminationReason) terminationReason = 'error';
        finalize({ status: 'error' });
        return;
      }
      if (status === 'aborted') {
        if (!terminationReason) {
          terminationReason = 'error';
          finalError = 'Prompt aborted.';
        }
        finalize({ status: 'aborted' });
        return;
      }
      const rpcFinalText = extractFinalTextFromPromptResult(frame);
      if (rpcFinalText) {
        state.answer = rpcFinalText;
        state.answerStale = false;
      }
      if (!state.agentEnded && (!state.answer || state.answerStale)) {
        armPromptResultGrace();
        return;
      }
      finalize({ status: 'completed' });
    };

    const onFrame = (frame) => {
      if (!frame || typeof frame !== 'object') return;
      const type = frame.type;
      if (type === 'prompt_result') {
        handlePromptResult(frame);
        return;
      }
      if (type === 'btw_delta' || type === 'btw_record') return;
      if (PROTOCOL_FRAME_TYPES.has(type)) {
        if (type === 'response' || type === 'extension_ui_request') resetIdle();
        return;
      }
      resetIdle();

      if (type === 'config_update') {
        const m = extractModelName(frame.model);
        if (m) {
          this.currentModel = m;
          processor.handleJsonEvent({ type: 'model_changed', model: m });
        }
        if (typeof frame.thinkingLevel === 'string' && frame.thinkingLevel) {
          this.currentThinking = frame.thinkingLevel;
        }
        return;
      }

      if (type === 'model_changed') {
        const m =
          extractModelName(frame.model) ||
          extractModelName(frame.modelInfo) ||
          extractModelName(frame.to) ||
          extractModelName(frame.currentModel);
        if (m) {
          processor.handleJsonEvent(frame.model ? frame : { ...frame, model: m });
        } else {
          // Older/newer servers may omit the model here; message_start / message_end / config_update
          // keep the processor state synchronized. Forward the event for compatibility.
          processor.handleJsonEvent(frame);
        }
        return;
      }

      if (type === 'tool_execution_start') {
        const callId =
          frame.toolCallId ?? frame.tool_call_id ?? frame.callId ?? frame.toolCall?.id;
        const toolName =
          frame.toolName ?? frame.tool_name ?? frame.name ?? frame.toolCall?.name ?? 'tool';
        const key =
          callId !== undefined && callId !== null && callId !== ''
            ? String(callId)
            : `name:${toolName}`;
        let args =
          frame.args ?? frame.arguments ?? frame.input ?? frame.toolCall?.arguments;
        if (typeof args === 'string') {
          try {
            const parsed = JSON.parse(args);
            if (parsed && typeof parsed === 'object') args = parsed;
          } catch {
            /* keep raw string */
          }
        }
        toolStarts.set(key, { startedAt: nowMs(), args, toolName });
        processor.handleJsonEvent(frame);
        return;
      }

      if (type === 'tool_execution_end') {
        const callId =
          frame.toolCallId ?? frame.tool_call_id ?? frame.callId ?? frame.toolCall?.id;
        const toolName =
          frame.toolName ?? frame.tool_name ?? frame.name ?? frame.toolCall?.name;
        const key =
          callId !== undefined && callId !== null && callId !== ''
            ? String(callId)
            : `name:${toolName || 'tool'}`;
        let start = toolStarts.get(key);
        if (!start && !callId) {
          for (const [k, v] of toolStarts) {
            if (k.startsWith('name:') && v.toolName === toolName) {
              start = v;
              break;
            }
          }
        }
        const patched = { ...frame };
        if (patched.toolName === undefined && start?.toolName) patched.toolName = start.toolName;
        if (patched.args === undefined && start?.args !== undefined) patched.args = start.args;
        if (typeof patched.durationMs !== 'number' || !Number.isFinite(patched.durationMs)) {
          if (start) patched.durationMs = Math.max(0, nowMs() - start.startedAt);
        }
        const resultDetails =
          patched.result && typeof patched.result === 'object'
            ? patched.result.details
            : undefined;
        if (patched.details === undefined && resultDetails && typeof resultDetails === 'object') {
          patched.details = resultDetails;
        }
        if (start) toolStarts.delete(key);
        processor.handleJsonEvent(patched);
        return;
      }

      if (type === 'session' && !frame.id && typeof frame.sessionId === 'string') {
        processor.handleJsonEvent({ ...frame, id: frame.sessionId });
        return;
      }

      processor.handleJsonEvent(frame);
      if (promptResultGracePending) {
        if (type === 'message_update') resetPromptResultGrace();
        if (promptResultGracePending) {
          const gotFinalSummary =
            (type === 'agent_end' && state.agentEnded) ||
            (type === 'message_end' &&
              !state.answerStale &&
              typeof state.answer === 'string' &&
              state.answer.trim().length > 0);
          if (gotFinalSummary) finishPromptResultGrace();
        }
      }
    };

    const runAsync = async () => {
      try {
        if (!this._ready) await this.waitReady(this.startupTimeoutMs);
        if (settled) return;
        if (terminationReason) {
          finalize({ status: 'error' });
          return;
        }

        let st = null;
        try {
          st = await this.getState();
        } catch (err) {
          if (this._exited || this._closing) {
            finalError = sanitizeError(err?.message || String(err), secrets);
            if (!terminationReason) terminationReason = 'error';
            finalize({ status: 'error' });
            return;
          }
        }
        if (settled) return;
        if (terminationReason) {
          finalize({ status: 'error' });
          return;
        }
        if (st && typeof st === 'object') {
          const sid =
            typeof st.sessionId === 'string' && st.sessionId ? st.sessionId : this.sessionId;
          if (sid) {
            this.sessionId = sid;
            state.sessionId = sid;
            processor.handleJsonEvent({ type: 'session', id: sid });
          }
          const stModel = extractModelName(st.model);
          if (stModel) {
            this.currentModel = stModel;
            if (state.model !== stModel) {
              processor.handleJsonEvent({ type: 'model_changed', model: stModel });
            }
          }
        }

        removeFrameListener = this._addFrameListener(onFrame);
        removeExitListener = this._addExitListener(onExit);
        removeChunkActivityListener = this._addChunkActivityListener(() => {
          if (!settled) resetIdle();
        });

        if (timeoutSec > 0) {
          wallTimer = setTimeout(() => requestAbort('timed_out'), timeoutSec * 1000);
        }
        resetIdle();

        promptId = this._allocateCommandId();
        const ackPromise = this._sendCommand(
          'prompt',
          { message: String(task ?? '') },
          { timeoutMs: opts.promptAckTimeoutMs ?? 30000, id: promptId }
        );
        ackPromise.then(
          (data) => {
            if (settled) return;
            if (data && typeof data === 'object' && data.agentInvoked === false) {
              localAck = true;
              finalize({ status: 'completed' });
            }
          },
          (err) => {
            if (settled) return;
            finalError = sanitizeError(err?.message || String(err), secrets);
            if (!terminationReason) terminationReason = 'error';
            finalize({ status: 'error' });
          }
        );
      } catch (err) {
        if (settled) return;
        finalError = sanitizeError(err?.message || String(err), secrets);
        if (!terminationReason) terminationReason = 'error';
        finalize({ status: 'error' });
      }
    };

    this._activeRunStderrTarget = state;
    this._activeRun = {
      state,
      cancel: () => requestAbort('cancelled'),
    };
    promise.cancel = () => requestAbort('cancelled');
    promise.abort = promise.cancel;

    runAsync();
    return promise;
  }

  cancelActiveRun() {
    if (this._activeRun?.cancel) return this._activeRun.cancel();
    return this.abort();
  }

  async steer(message) {
    return this._sendCommand('steer', { message: String(message ?? '') });
  }

  async abort() {
    if (this._activeRun?.cancel) return this._activeRun.cancel();
    return this._sendCommand('abort', {});
  }

  askBtw({ question, recordId, inject, onBtwUpdate } = {}) {
    if (typeof question !== 'string' || !question.trim()) {
      return Promise.reject(new Error('askBtw requires a non-empty question'));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let initialSeen = false;
      let targetId = recordId !== undefined && recordId !== null && recordId !== '' ? String(recordId) : null;
      let latestRecord = null;
      const records = new Map();
      const pendingDeltas = new Map();
      let removeFrameListener = null;
      let removeExitListener = null;

      const cleanup = () => {
        if (removeFrameListener) {
          removeFrameListener();
          removeFrameListener = null;
        }
        if (removeExitListener) {
          removeExitListener();
          removeExitListener = null;
        }
      };
      const finish = (record) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(record);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const notify = (record) => {
        if (typeof onBtwUpdate !== 'function') return;
        try {
          onBtwUpdate(record);
        } catch {
          /* ignore callback errors */
        }
      };
      const offer = (record) => {
        if (!record || typeof record !== 'object') return;
        const id = record.id !== undefined && record.id !== null ? String(record.id) : targetId;
        if (!id) return;
        if (targetId && id !== targetId) return;
        if (!initialSeen || !targetId) {
          // 初始响应到达前的帧仅缓存，等初始回调返回后再按顺序派发
          records.set(id, record);
          return;
        }
        records.set(id, record);
        latestRecord = record;
        notify(record);
        if (BTW_TERMINAL_STATUSES.has(record.status)) finish(record);
      };
      const applyDelta = (id, delta) => {
        if (!id || typeof delta !== 'string' || !delta) return;
        const base = records.get(id);
        if (!base) {
          pendingDeltas.set(id, (pendingDeltas.get(id) || '') + delta);
          return;
        }
        const next = {
          ...base,
          answer: String(base.answer || '') + delta,
          updatedAt: nowMs(),
        };
        offer(next);
      };

      const onFrame = (frame) => {
        if (!frame || typeof frame !== 'object') return;
        if (frame.type === 'btw_delta') {
          const id =
            frame.recordId !== undefined && frame.recordId !== null ? String(frame.recordId) : '';
          if (id) applyDelta(id, frame.delta);
          return;
        }
        if (frame.type === 'btw_record') {
          const record = frame.record;
          if (!record || typeof record !== 'object') return;
          const id = record.id !== undefined && record.id !== null ? String(record.id) : targetId;
          if (!id) return;
          if (targetId && id !== targetId) return;
          const pending = pendingDeltas.get(id);
          if (pending) {
            pendingDeltas.delete(id);
            if (!record.answer) {
              records.set(id, { ...record, answer: pending });
              offer(records.get(id));
              return;
            }
          }
          offer(record);
        }
      };
      const onExit = () => {
        if (settled) return;
        if (latestRecord) {
          if (latestRecord.status === 'running') {
            finish({
              ...latestRecord,
              status: 'interrupted',
              error: latestRecord.error || 'omp RPC process exited while BTW was running.',
              updatedAt: nowMs(),
            });
          } else {
            finish(latestRecord);
          }
          return;
        }
        finish({
          id: targetId,
          question,
          answer: '',
          status: 'interrupted',
          error: 'omp RPC process exited before BTW started.',
          createdAt: nowMs(),
          updatedAt: nowMs(),
        });
      };

      removeFrameListener = this._addFrameListener(onFrame);
      removeExitListener = this._addExitListener(onExit);

      const payload = { question };
      if (targetId) payload.recordId = targetId;
      if (inject) payload.inject = true;

      this._sendCommand('btw', payload)
        .then(
          (data) => {
            try {
              if (settled) return;
              const initial = data && typeof data === 'object' && data.record ? data.record : data;
              if (!initial || typeof initial !== 'object') {
                throw new Error('Invalid btw response: missing record.');
              }
              const initialId =
                initial.id !== undefined && initial.id !== null ? String(initial.id) : targetId;
              if (!initialId) throw new Error('Invalid btw response: missing record id.');
              targetId = initialId;
              let chosen = initial;
              const pending = pendingDeltas.get(initialId);
              if (pending) {
                pendingDeltas.delete(initialId);
                chosen = {
                  ...chosen,
                  answer: String(chosen.answer || '') + pending,
                  updatedAt: nowMs(),
                };
              }
              const cached = records.get(initialId);
              records.set(initialId, chosen);
              latestRecord = chosen;
              initialSeen = true;
              // 契约：拿到初始 { record } 立即回调一次
              notify(chosen);
              if (BTW_TERMINAL_STATUSES.has(chosen.status)) {
                finish(chosen);
                return;
              }
              if (
                cached &&
                (cached.answer !== chosen.answer ||
                  cached.status !== chosen.status ||
                  (typeof cached.updatedAt === 'number' &&
                    typeof chosen.updatedAt === 'number' &&
                    cached.updatedAt > chosen.updatedAt))
              ) {
                // 初始响应到达前已缓存的更新帧（如 btw_record 终态）在初始回调之后补齐
                offer(cached);
              }
            } catch (err) {
              fail(err);
            }
          },
          (err) => fail(err)
        );
    });
  }

  async cancelBtw(recordId) {
    const payload =
      recordId !== undefined && recordId !== null && recordId !== ''
        ? { recordId: String(recordId) }
        : {};
    return this._sendCommand('btw_cancel', payload);
  }

  async getBtwHistory() {
    return this._sendCommand('get_btw_history', {});
  }

  _forceKill() {
    if (!this.child) return;
    try {
      killProcessTree(this.child);
    } catch {
      /* ignore */
    }
    try {
      const code = this.child.exitCode;
      if ((code === null || code === undefined) && typeof this.child.kill === 'function') {
        this.child.kill('SIGKILL');
      }
    } catch {
      /* ignore */
    }
  }

  _waitForExit(ms) {
    if (this._exited) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const remove = this._addExitListener(() => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        remove();
        resolve(true);
      });
      timer = setTimeout(() => {
        if (done) return;
        done = true;
        remove();
        resolve(false);
      }, Math.max(1, Number.isFinite(ms) ? ms : 0));
    });
  }

  close(graceMs) {
    if (this._closePromise) return this._closePromise;
    const ms =
      typeof graceMs === 'number' && Number.isFinite(graceMs) && graceMs >= 0
        ? graceMs
        : this.closeGraceMs;
    this._closing = true;
    this._closePromise = (async () => {
      try {
        this.child?.stdin?.end();
      } catch {
        /* ignore */
      }
      let exited = await this._waitForExit(ms);
      if (!exited && !this._exited) {
        this._forceKill();
        exited = await this._waitForExit(KILL_SETTLE_GRACE_MS);
      }
      if (!exited && !this._exited) {
        this._finalizeExit(
          typeof this.child?.exitCode === 'number' ? this.child.exitCode : null,
          null,
          new Error('omp RPC process did not exit after close')
        );
      }
      this._closed = true;
    })();
    return this._closePromise;
  }
}

export class RpcSessionPool {
  constructor(options = {}) {
    this.spawn = typeof options.spawn === 'function' ? options.spawn : undefined;
    this.binPath = options.binPath;
    this.keepaliveMs = resolveKeepaliveMs(options.keepaliveMs);
    this.maxIdle =
      typeof options.maxIdle === 'number' && Number.isFinite(options.maxIdle)
        ? Math.max(0, Math.floor(options.maxIdle))
        : DEFAULT_MAX_IDLE;
    this.startupTimeoutMs =
      typeof options.startupTimeoutMs === 'number' && Number.isFinite(options.startupTimeoutMs)
        ? options.startupTimeoutMs
        : 30000;
    this.reconfigureTimeoutMs =
      typeof options.reconfigureTimeoutMs === 'number' &&
      Number.isFinite(options.reconfigureTimeoutMs)
        ? Math.max(0, options.reconfigureTimeoutMs)
        : DEFAULT_RECONFIGURE_TIMEOUT_MS;
    this.entries = new Map();
    this._idleSeq = 0;
    this._pendingCloses = new Set();
  }

  getEntry(runId) {
    return this.entries.get(runId) || null;
  }

  findBySessionId(sessionId) {
    if (!sessionId) return null;
    let match = null;
    for (const entry of this.entries.values()) {
      if (entry.sessionId !== sessionId) continue;
      if (!entry.client?.isAlive?.()) continue;
      if (!match || (entry.lastUsedAt || 0) > (match.lastUsedAt || 0)) match = entry;
    }
    return match;
  }

  _makeEntry({ key, runId, opts, client, status }) {
    return {
      key,
      runId: runId || null,
      client,
      status,
      configKey: normalizeCoreConfig(opts),
      opts,
      sessionId: opts.sessionId || client.sessionId || null,
      keepaliveTimer: null,
      idleSince: 0,
      idleSeq: 0,
      btwActive: 0,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
      cancelRequested: false,
      currentTurn: null,
      activePromptCancel: null,
      readyPromise: null,
    };
  }

  _spawnEntry({ key, runId, opts = {}, sessionIdOverride, status }) {
    const effective = {
      binPath: opts.binPath ?? this.binPath,
      cwd: opts.cwd ?? null,
      model: opts.model ?? null,
      thinking: opts.thinking ?? null,
      permissionMode: opts.permissionMode ?? 'read-only',
      sessionId: sessionIdOverride !== undefined ? sessionIdOverride : opts.sessionId ?? null,
      ephemeral: opts.ephemeral ?? false,
      customTools: opts.customTools ?? null,
      enableExtensions: opts.enableExtensions ?? false,
      enableSkills: opts.enableSkills ?? true,
      enableRules: opts.enableRules ?? true,
      secrets: opts.secrets ?? [],
      env: opts.env,
      spawn: this.spawn || opts.spawn || undefined,
      startupTimeoutMs:
        typeof opts.startupTimeoutMs === 'number' && Number.isFinite(opts.startupTimeoutMs)
          ? opts.startupTimeoutMs
          : typeof opts.startupTimeoutSec === 'number' &&
              Number.isFinite(opts.startupTimeoutSec) &&
              opts.startupTimeoutSec > 0
            ? opts.startupTimeoutSec * 1000
            : this.startupTimeoutMs,
      abortGraceMs: opts.abortGraceMs,
      closeGraceMs: opts.closeGraceMs,
    };
    const client = new OmpRpcClient(effective);
    const entry = this._makeEntry({
      key,
      runId,
      opts: effective,
      client,
      status,
    });
    entry.readyPromise = client.waitReady(effective.startupTimeoutMs);
    entry.readyPromise.catch(() => {});
    return entry;
  }

  _clearKeepalive(entry) {
    if (entry?.keepaliveTimer) {
      clearTimeout(entry.keepaliveTimer);
      entry.keepaliveTimer = null;
    }
  }

  _armKeepalive(entry) {
    if (!entry) return;
    this._clearKeepalive(entry);
    if (this.entries.get(entry.key) !== entry) return;
    if (entry.status !== 'idle' || entry.btwActive > 0) return;
    if (this.keepaliveMs <= 0) {
      this._removeEntry(entry);
      this._closeClientAsync(entry.client);
      return;
    }
    const timer = setTimeout(() => {
      entry.keepaliveTimer = null;
      if (this.entries.get(entry.key) !== entry) return;
      if (entry.status !== 'idle' || entry.btwActive > 0) return;
      this._removeEntry(entry);
      this._closeClientAsync(entry.client);
    }, this.keepaliveMs);
    if (typeof timer.unref === 'function') timer.unref();
    entry.keepaliveTimer = timer;
  }

  _removeEntry(entry) {
    if (!entry) return;
    this._clearKeepalive(entry);
    entry.activePromptCancel = null;
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
  }

  _closeClientAsync(client) {
    if (!client) return Promise.resolve();
    const p = Promise.resolve()
      .then(() => client.close())
      .catch(() => {});
    this._pendingCloses.add(p);
    p.then(() => this._pendingCloses.delete(p));
    return p;
  }

  _enforceMaxIdle() {
    const idle = [...this.entries.values()].filter((entry) => entry.status === 'idle');
    if (idle.length <= this.maxIdle) return;
    idle.sort((a, b) => a.idleSince - b.idleSince || a.idleSeq - b.idleSeq);
    let excess = idle.length - this.maxIdle;
    for (const entry of idle) {
      if (excess <= 0) break;
      if (this.entries.get(entry.key) !== entry) continue;
      this._removeEntry(entry);
      this._closeClientAsync(entry.client);
      excess -= 1;
    }
  }

  _enterIdle(entry) {
    if (!entry) return;
    if (this.entries.get(entry.key) !== entry) return;
    entry.status = 'idle';
    entry.currentTurn = null;
    entry.cancelRequested = false;
    entry.activePromptCancel = null;
    entry.idleSince = Date.now();
    entry.idleSeq = ++this._idleSeq;
    entry.lastUsedAt = Date.now();
    if (this.keepaliveMs <= 0 || this.maxIdle <= 0 || !entry.client?.isAlive?.()) {
      this._removeEntry(entry);
      this._closeClientAsync(entry.client);
      return;
    }
    if (entry.btwActive === 0) this._armKeepalive(entry);
    this._enforceMaxIdle();
  }

  async _applyModelThinking(entry, client, runOpts) {
    const desiredModel = runOpts.model ?? null;
    const desiredThinking = runOpts.thinking ?? null;
    let needModel = Boolean(desiredModel) && !modelsEquivalent(desiredModel, client.model);
    let needThinking = Boolean(desiredThinking) && desiredThinking !== client.thinking;
    if (!needModel && !needThinking) return true;
    try {
      if (needModel) {
        const ok = await client.setModel(desiredModel, {
          thinking: needThinking ? desiredThinking : null,
          timeoutMs: this.reconfigureTimeoutMs,
        });
        if (!ok) return false;
        needThinking = false;
      }
      if (needThinking) {
        const ok = await client.setThinkingLevel(desiredThinking, {
          timeoutMs: this.reconfigureTimeoutMs,
        });
        if (!ok) return false;
      }
      if (this.entries.get(entry.key) === entry) entry.lastUsedAt = Date.now();
      return true;
    } catch {
      return false;
    }
  }

  _makeCancelledResult(runId, runOpts, client, startedAt = Date.now()) {
    const model = runOpts.requestedModel || runOpts.model || client?.model || null;
    return {
      ok: false,
      runId: runId ?? null,
      cancelled: true,
      exitCode: null,
      terminationReason: 'cancelled',
      durationMs: Math.max(0, Date.now() - startedAt),
      sessionId: client?.sessionId || runOpts.sessionId || null,
      provider: null,
      model,
      requestedModel: model,
      fallback: false,
      fallbackInfo: null,
      answer: '',
      answerMissing: false,
      lastNarration: '',
      streamedText: '',
      currentTurnText: '',
      currentTurnThinking: '',
      lastThinkingTail: '',
      recentTools: [],
      toolCount: 0,
      toolBreakdown: { read: 0, write: 0, other: 0 },
      liveActivity: {
        phase: 'idle',
        toolName: null,
        target: '',
        argBytes: 0,
        lastActivityAt: startedAt,
      },
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        reasoningTokens: 0,
        contextTokens: 0,
      },
      costUsd: 0,
      stderr: '',
      error: 'Cancelled by caller.',
      startedAt,
      ttftMs: null,
      tokPerSec: null,
      diffAdded: 0,
      diffRemoved: 0,
      answerFromStream: false,
    };
  }

  _isCurrentTurn(runId, entry, turnToken) {
    return (
      this.entries.get(runId) === entry &&
      entry.currentTurn === turnToken &&
      entry.status === 'running'
    );
  }

  async _runTurnOnEntry({ runId, entry, turnToken, runOpts, reused, startedAt }) {
    let currentEntry = entry;
    let client = currentEntry.client;
    try {
      await currentEntry.readyPromise;
      if (!this._isCurrentTurn(runId, currentEntry, turnToken)) {
        throw new Error('RPC turn was cancelled before start.');
      }
      if (currentEntry.cancelRequested) {
        const result = this._makeCancelledResult(runId, runOpts, client, startedAt);
        this._removeEntry(currentEntry);
        this._closeClientAsync(client);
        return result;
      }

      if (reused) {
        const ok = await this._applyModelThinking(currentEntry, client, runOpts);
        if (!this._isCurrentTurn(runId, currentEntry, turnToken)) {
          throw new Error('RPC turn was cancelled before start.');
        }
        if (currentEntry.cancelRequested) {
          const result = this._makeCancelledResult(runId, runOpts, client, startedAt);
          this._removeEntry(currentEntry);
          this._closeClientAsync(client);
          return result;
        }
        if (!ok) {
          const resumeSession =
            runOpts.sessionId ||
            (!client.ephemeral ? client.sessionId || currentEntry.sessionId : null) ||
            null;
          const oldEntry = currentEntry;
          this._removeEntry(oldEntry);
          this._closeClientAsync(oldEntry.client);
          const nextEntry = this._spawnEntry({
            key: runId,
            runId,
            opts: runOpts,
            sessionIdOverride: runOpts.ephemeral ? null : resumeSession,
            status: 'running',
          });
          nextEntry.currentTurn = turnToken;
          nextEntry.cancelRequested = oldEntry.cancelRequested;
          this.entries.set(runId, nextEntry);
          currentEntry = nextEntry;
          client = nextEntry.client;
          await currentEntry.readyPromise;
          if (!this._isCurrentTurn(runId, currentEntry, turnToken)) {
            throw new Error('RPC turn was cancelled before start.');
          }
          if (currentEntry.cancelRequested) {
            const result = this._makeCancelledResult(runId, runOpts, client, startedAt);
            this._removeEntry(currentEntry);
            this._closeClientAsync(client);
            return result;
          }
        }
      }

      if (!client.isAlive()) {
        throw new Error('omp RPC process exited before the turn started.');
      }

      const promptPromise = client.runPrompt(runOpts.task ?? '', {
        ...runOpts,
        runId,
        requestedModel: runOpts.requestedModel ?? runOpts.model ?? client.model ?? null,
        model: runOpts.model ?? client.model ?? null,
      });
      currentEntry.activePromptCancel = () => {
        try {
          promptPromise.cancel?.();
        } catch {
          /* ignore */
        }
      };
      if (currentEntry.cancelRequested) currentEntry.activePromptCancel();

      let result;
      try {
        result = await promptPromise;
      } finally {
        currentEntry.activePromptCancel = null;
      }

      currentEntry.sessionId =
        result?.sessionId || currentEntry.sessionId || client.sessionId || null;
      currentEntry.lastUsedAt = Date.now();

      if (this.entries.get(runId) !== currentEntry) {
        if (!client.isAlive()) this._closeClientAsync(client);
        return result;
      }

      const forceCleanup =
        !client.isAlive() ||
        result?.terminationReason === 'timed_out' ||
        result?.terminationReason === 'idle_timeout';
      if (forceCleanup) {
        this._removeEntry(currentEntry);
        this._closeClientAsync(client);
      } else {
        this._enterIdle(currentEntry);
      }
      return result;
    } catch (err) {
      if (currentEntry && this.entries.get(currentEntry.key) === currentEntry) {
        this._removeEntry(currentEntry);
        this._closeClientAsync(currentEntry.client);
      }
      throw err;
    }
  }

  executeTurn({ runId, ...runOpts } = {}) {
    if (!runId) throw new Error('executeTurn requires a runId');
    const existing = this.entries.get(runId);
    if (existing && (existing.status === 'running' || existing.status === 'starting')) {
      throw new Error(`Run ${runId} already has an active RPC turn.`);
    }

    const incomingConfig = normalizeCoreConfig(runOpts);
    let reused = false;
    let entry = null;
    const sessionMismatch =
      Boolean(runOpts.sessionId) && existing && existing.sessionId !== runOpts.sessionId;

    if (
      existing &&
      existing.status === 'idle' &&
      existing.client?.isAlive?.() &&
      existing.client?.isReady?.() !== false &&
      existing.configKey === incomingConfig &&
      !sessionMismatch
    ) {
      reused = true;
      entry = existing;
      this._clearKeepalive(entry);
      entry.status = 'running';
      entry.lastUsedAt = Date.now();
    } else {
      const resumeSession =
        runOpts.sessionId ||
        (existing && !runOpts.ephemeral && !existing.client?.ephemeral
          ? existing.sessionId
          : null) ||
        null;
      if (existing) {
        this._removeEntry(existing);
        this._closeClientAsync(existing.client);
      }
      entry = this._spawnEntry({
        key: runId,
        runId,
        opts: runOpts,
        sessionIdOverride: resumeSession,
        status: 'running',
      });
      this.entries.set(runId, entry);
    }

    const turnToken = Symbol(`turn:${runId}`);
    entry.currentTurn = turnToken;
    entry.cancelRequested = false;
    entry.activePromptCancel = null;
    const startedAt = Date.now();
    let lastSessionId = runOpts.sessionId || null;

    const promise = this._runTurnOnEntry({
      runId,
      entry,
      turnToken,
      runOpts,
      reused,
      startedAt,
    }).then(
      (result) => {
        if (result?.sessionId) lastSessionId = result.sessionId;
        const cur = this.entries.get(runId);
        if (cur?.sessionId) lastSessionId = cur.sessionId;
        return result;
      },
      (err) => {
        const cur = this.entries.get(runId);
        if (cur?.sessionId) lastSessionId = cur.sessionId;
        throw err;
      }
    );

    return {
      promise,
      cancel: () => {
        const cur = this.entries.get(runId);
        if (!cur || cur.currentTurn !== turnToken) return;
        cur.cancelRequested = true;
        if (typeof cur.activePromptCancel === 'function') {
          try {
            cur.activePromptCancel();
          } catch {
            /* ignore */
          }
        }
      },
      steer: (message) => this.steer(runId, message),
      askBtw: (btwOpts = {}) => {
        const cur = this.entries.get(runId);
        const baseOpts = cur?.opts || runOpts;
        return this.askBtw({
          runId,
          sessionId:
            btwOpts.sessionId ??
            cur?.sessionId ??
            lastSessionId ??
            runOpts.sessionId ??
            baseOpts.sessionId ??
            null,
          cwd: btwOpts.cwd ?? baseOpts.cwd ?? runOpts.cwd,
          model: btwOpts.model ?? cur?.client?.model ?? runOpts.model ?? baseOpts.model,
          thinking: btwOpts.thinking ?? runOpts.thinking ?? baseOpts.thinking,
          permissionMode: btwOpts.permissionMode ?? runOpts.permissionMode ?? baseOpts.permissionMode,
          customTools: btwOpts.customTools ?? runOpts.customTools ?? baseOpts.customTools,
          enableExtensions:
            btwOpts.enableExtensions ?? runOpts.enableExtensions ?? baseOpts.enableExtensions,
          enableSkills: btwOpts.enableSkills ?? runOpts.enableSkills ?? baseOpts.enableSkills,
          enableRules: btwOpts.enableRules ?? runOpts.enableRules ?? baseOpts.enableRules,
          binPath: btwOpts.binPath ?? runOpts.binPath ?? baseOpts.binPath ?? this.binPath,
          startupTimeoutMs: btwOpts.startupTimeoutMs ?? runOpts.startupTimeoutMs,
          ...btwOpts,
          runId,
        });
      },
      cancelBtw: (recordId) => this.cancelBtw(runId, recordId),
    };
  }

  async steer(runId, message) {
    const entry = this.entries.get(runId);
    if (
      !entry ||
      !entry.client ||
      !entry.client.isAlive() ||
      entry.status !== 'running'
    ) {
      throw new Error(`Run ${runId} is not currently running on an RPC session.`);
    }
    entry.lastUsedAt = Date.now();
    return entry.client.steer(message);
  }

  async askBtw(opts = {}) {
    const { runId, sessionId, question, recordId, inject, onBtwUpdate } = opts;
    if (typeof question !== 'string' || !question.trim()) {
      throw new Error('askBtw requires a non-empty question.');
    }

    let entry = runId ? this.entries.get(runId) : null;
    if (entry && !entry.client?.isAlive?.()) {
      this._removeEntry(entry);
      entry = null;
    }
    if (!entry && sessionId) {
      entry = this.findBySessionId(sessionId);
    }

    let createdTemp = false;
    if (!entry) {
      if (!sessionId) {
        throw new Error(
          `No live RPC session for run ${runId || '(unknown)'} and no sessionId to resume.`
        );
      }
      const key = runId || `btw:${sessionId}`;
      const stale = this.entries.get(key);
      if (stale) {
        this._removeEntry(stale);
        this._closeClientAsync(stale.client);
      }
      const resumeOpts = {
        cwd: opts.cwd ?? null,
        model: opts.model ?? null,
        thinking: opts.thinking ?? null,
        permissionMode: opts.permissionMode ?? 'read-only',
        customTools: opts.customTools ?? null,
        enableExtensions: opts.enableExtensions ?? false,
        enableSkills: opts.enableSkills ?? true,
        enableRules: opts.enableRules ?? true,
        ephemeral: false,
        sessionId,
        binPath: opts.binPath ?? this.binPath,
        env: opts.env,
        secrets: opts.secrets ?? [],
        startupTimeoutMs: opts.startupTimeoutMs,
        startupTimeoutSec: opts.startupTimeoutSec,
        abortGraceMs: opts.abortGraceMs,
        closeGraceMs: opts.closeGraceMs,
      };
      entry = this._spawnEntry({
        key,
        runId: runId || null,
        opts: resumeOpts,
        sessionIdOverride: sessionId,
        status: 'starting',
      });
      this.entries.set(key, entry);
      createdTemp = true;
    }

    const activeEntry = entry;
    activeEntry.btwActive = (activeEntry.btwActive || 0) + 1;
    this._clearKeepalive(activeEntry);
    activeEntry.lastUsedAt = Date.now();

    const touch = () => {
      activeEntry.lastUsedAt = Date.now();
      if (activeEntry.status === 'idle' && activeEntry.btwActive === 0) {
        this._armKeepalive(activeEntry);
      }
    };

    try {
      if (activeEntry.readyPromise) await activeEntry.readyPromise;
      if (!activeEntry.client?.isAlive?.()) {
        throw new Error('omp RPC client is not running.');
      }
      const wrappedUpdate = (record) => {
        activeEntry.lastUsedAt = Date.now();
        if (activeEntry.status === 'idle' && activeEntry.btwActive === 0) {
          this._armKeepalive(activeEntry);
        }
        if (typeof onBtwUpdate === 'function') {
          try {
            onBtwUpdate(record);
          } catch {
            /* ignore */
          }
        }
      };
      const finalRecord = await activeEntry.client.askBtw({
        question,
        recordId,
        inject: inject === true,
        onBtwUpdate: wrappedUpdate,
      });
      activeEntry.sessionId =
        activeEntry.sessionId || activeEntry.client.sessionId || sessionId || null;
      return finalRecord;
    } catch (err) {
      if (createdTemp || !activeEntry.client?.isAlive?.()) {
        if (this.entries.get(activeEntry.key) === activeEntry) {
          this._removeEntry(activeEntry);
          this._closeClientAsync(activeEntry.client);
        }
      }
      throw err;
    } finally {
      activeEntry.btwActive = Math.max(0, (activeEntry.btwActive || 1) - 1);
      if (this.entries.get(activeEntry.key) === activeEntry) {
        if (!activeEntry.client?.isAlive?.()) {
          this._removeEntry(activeEntry);
          this._closeClientAsync(activeEntry.client);
        } else if (createdTemp) {
          this._enterIdle(activeEntry);
        } else if (activeEntry.status === 'idle' && activeEntry.btwActive === 0) {
          touch();
        }
      }
    }
  }

  async cancelBtw(runId, recordId) {
    const entry = this.entries.get(runId);
    if (!entry || !entry.client?.isAlive?.()) {
      throw new Error(`No live RPC session for run ${runId}.`);
    }
    entry.lastUsedAt = Date.now();
    entry.btwActive = (entry.btwActive || 0) + 1;
    this._clearKeepalive(entry);
    try {
      return await entry.client.cancelBtw(recordId);
    } finally {
      entry.btwActive = Math.max(0, (entry.btwActive || 1) - 1);
      if (this.entries.get(runId) === entry) {
        if (!entry.client?.isAlive?.()) {
          this._removeEntry(entry);
          this._closeClientAsync(entry.client);
        } else if (entry.status === 'idle' && entry.btwActive === 0) {
          this._armKeepalive(entry);
        }
      }
    }
  }

  async disposeAll() {
    const entries = [...this.entries.values()];
    this.entries.clear();
    const closes = [];
    for (const entry of entries) {
      this._clearKeepalive(entry);
      entry.status = 'closed';
      entry.currentTurn = null;
      entry.activePromptCancel = null;
      if (entry.client) closes.push(this._closeClientAsync(entry.client));
    }
    await Promise.allSettled([...closes, ...this._pendingCloses]);
    const pending = [...this._pendingCloses];
    if (pending.length > 0) await Promise.allSettled(pending);
  }
}
