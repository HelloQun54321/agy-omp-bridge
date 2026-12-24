// Headless `omp -p --mode=json` runner with NDJSON streaming, watchdogs, and clean process-tree kill.

import { execFile, spawn } from 'node:child_process';
import {
  HIGH_EFFORT_MIN_IDLE_TIMEOUT,
  MAX_TIMEOUT,
  MIN_TIMEOUT,
  READ_ONLY_TOOLS,
  WORKSPACE_WRITE_TOOLS,
} from './constants.mjs';
import { sanitizeError } from './catalog.mjs';
import { clampInt } from './settings.mjs';

const MAX_TOOL_DIFF_TEXT = 24 * 1024;
const MAX_SYNTH_WRITE_DIFF_TEXT = 12 * 1024;
const SYNTH_WRITE_DIFF_MAX_LINES = 120;

export function killProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
  }
}

export function buildOmpArgs(options) {
  const args = ['-p', '--mode=json', '--no-pty', '--no-title'];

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

function summarizeArgs(argsObj, secrets) {
  if (!argsObj || typeof argsObj !== 'object') return '';
  for (const k of ['path', 'file_path', 'query', 'pattern', 'command', 'url', 'glob']) {
    if (typeof argsObj[k] === 'string' && argsObj[k].trim()) {
      return sanitizeError(argsObj[k].replace(/\s+/g, ' ').trim(), secrets).slice(0, 120);
    }
  }
  try {
    const s = sanitizeError(JSON.stringify(argsObj), secrets);
    return s === '{}' ? '' : s.slice(0, 120);
  } catch {
    return '';
  }
}

function extractTextFromContent(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

const THINKING_SUFFIX_RE = /:(minimal|low|medium|high|xhigh|max)$/i;

function stripThinkingSuffix(m) {
  if (typeof m !== 'string') return '';
  return m.trim().replace(THINKING_SUFFIX_RE, '');
}

function modelDisplay(provider, model) {
  if (!model) return '';
  if (provider && !model.startsWith(`${provider}/`)) return `${provider}/${model}`;
  return model;
}

function modelsEquivalent(a, b) {
  const na = stripThinkingSuffix(a || '');
  const nb = stripThinkingSuffix(b || '');
  if (!na || !nb) return true;
  if (na === nb) return true;
  if (!na.includes('/') && nb.endsWith(`/${na}`)) return true;
  if (!nb.includes('/') && na.endsWith(`/${nb}`)) return true;
  return false;
}

function isErrorAssistantMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;
  return msg.stopReason === 'error' || Boolean(msg.errorMessage);
}

function normalizeCallId(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

function parseArgsObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return {};
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      /* ignore non-JSON args */
    }
  }
  return {};
}

function mergeArgsObjects(base, next) {
  if (!next || typeof next !== 'object') return base || {};
  const baseKeys = base && typeof base === 'object' ? Object.keys(base).length : 0;
  const nextKeys = Object.keys(next).length;
  if (!nextKeys) return base || {};
  if (!baseKeys || nextKeys >= baseKeys) return { ...(base || {}), ...next };
  return { ...next, ...base };
}

function deriveToolKind(toolName) {
  const n = String(toolName || '').toLowerCase();
  if (!n) return 'other';
  if (n.includes('todo')) return 'other';
  if (/web|fetch|browser|http|url/.test(n)) return 'web';
  if (/edit|patch|replace|modify/.test(n)) return 'edit';
  if (/write|create|save/.test(n)) return 'write';
  if (/read|view|cat|open/.test(n)) return 'read';
  if (/grep|glob|find|search|list|(^|\W)ls(\W|$)|ripgrep|(^|\W)rg(\W|$)/.test(n)) return 'search';
  if (/bash|shell|exec|command|terminal|run/.test(n)) return 'bash';
  return 'other';
}

function extractFilePath(args) {
  if (!args || typeof args !== 'object') return '';
  for (const key of ['path', 'file_path', 'filePath', 'file', 'filename', 'target_file', 'abs_path', 'resolvedPath', 'resolved_path']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function extractFirstLine(args) {
  if (!args || typeof args !== 'object') return null;
  for (const key of ['line', 'line_number', 'lineNumber', 'startLine', 'start_line', 'offset', 'firstLine', 'first_line']) {
    const value = args[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function extractCommand(args) {
  if (!args || typeof args !== 'object') return '';
  for (const key of ['command', 'cmd', 'script']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function extractContentIndex(ame) {
  if (!ame || typeof ame !== 'object') return null;
  if (typeof ame.contentIndex === 'number' && Number.isFinite(ame.contentIndex)) return ame.contentIndex;
  if (typeof ame.index === 'number' && Number.isFinite(ame.index)) return ame.index;
  return null;
}

function countDiffLines(diffText) {
  let added = 0;
  let removed = 0;
  if (typeof diffText !== 'string' || !diffText) return { added, removed };
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
  }
  return { added, removed };
}

function estimateAddedLines(content) {
  if (typeof content !== 'string' || content.length === 0) return 0;
  const normalized = content.endsWith('\n') ? content.slice(0, -1) : content;
  return normalized.split(/\r?\n/).length;
}

function sanitizeToolDiff(diffText, secrets, max = MAX_TOOL_DIFF_TEXT) {
  if (typeof diffText !== 'string' || !diffText.trim()) return '';
  const cleaned = sanitizeError(diffText, secrets);
  return cleaned.length <= max ? cleaned : cleaned.slice(0, max);
}

function buildSynthWriteDiff(content, secrets) {
  if (typeof content !== 'string' || content.length === 0) return '';
  const normalized = content.endsWith('\n') ? content.slice(0, -1) : content;
  if (!normalized) return '';
  const lines = sanitizeError(normalized, secrets).split(/\r?\n/).slice(0, SYNTH_WRITE_DIFF_MAX_LINES);
  const diff = lines.map((line) => `+${line}`).join('\n');
  return diff.length <= MAX_SYNTH_WRITE_DIFF_TEXT ? diff : diff.slice(0, MAX_SYNTH_WRITE_DIFF_TEXT);
}

function extractToolResultText(result) {
  if (result === undefined || result === null) return '';
  if (typeof result === 'string') return result;
  if (typeof result !== 'object') return String(result);
  if (typeof result.content === 'string') return result.content;
  const fromContent = extractTextFromContent(result.content);
  if (fromContent) return fromContent;
  if (typeof result.text === 'string') return result.text;
  if (typeof result.output === 'string') return result.output;
  return '';
}

// Pure NDJSON event processor shared by spawnOmpRun and unit tests.
export function createOmpEventProcessor({
  model = null,
  sessionId = null,
  secrets = [],
  startedAt = Date.now(),
  onEvent = () => {},
  onProgress = () => {},
  onModelChange = () => {},
  onStatsUpdate = () => {},
} = {}) {
  const requestedModel = model || null;
  const runStartedAt = typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : Date.now();
  const state = {
    sessionId: sessionId || null,
    provider: null,
    model: model || null,
    requestedModel,
    fallback: false,
    fallbackInfo: null,
    answer: '',
    streamedText: '',
    currentTurnText: '',
    currentTurnThinking: '',
    lastThinkingTail: '',
    recentTools: [],
    toolCount: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, reasoningTokens: 0 },
    costUsd: 0,
    stderr: '',
    startedAt: runStartedAt,
    ttftMs: null,
    tokPerSec: null,
    diffAdded: 0,
    diffRemoved: 0,
  };

  let firstTokenAt = null;
  let generationMs = 0;
  let lastGenerationAt = null;
  let activeThinking = null;
  const toolRecords = new Map();
  const recentToolCallIds = [];
  let anonymousToolSeq = 0;

  const buildRecentToolTarget = (rec) => {
    const raw = rec.filePath || rec.command || summarizeArgs(rec.args, secrets) || rec.intent || '';
    return sanitizeError(String(raw).replace(/\s+/g, ' ').trim(), secrets).slice(0, 80);
  };

  const pushRecentTool = (callId, name, target) => {
    state.recentTools.push({ name, target, status: 'running' });
    recentToolCallIds.push(callId || null);
    if (state.recentTools.length > 6) {
      state.recentTools.shift();
      recentToolCallIds.shift();
    }
  };

  const updateRecentToolStatus = (callId, name, status) => {
    let idx = -1;
    if (callId) {
      for (let i = recentToolCallIds.length - 1; i >= 0; i--) {
        if (recentToolCallIds[i] === callId) {
          idx = i;
          break;
        }
      }
    }
    if (idx < 0) {
      for (let i = state.recentTools.length - 1; i >= 0; i--) {
        const item = state.recentTools[i];
        if (item.name === name && item.status === 'running') {
          idx = i;
          break;
        }
      }
    }
    if (idx >= 0) state.recentTools[idx].status = status;
  };

  const recordFirstToken = () => {
    if (firstTokenAt !== null) return;
    firstTokenAt = Date.now();
    state.ttftMs = Math.max(0, firstTokenAt - runStartedAt);
  };

  const emitStats = () => {
    onStatsUpdate({
      usage: { ...state.usage },
      costUsd: state.costUsd,
      ttftMs: state.ttftMs,
      tokPerSec: state.tokPerSec,
      diffAdded: state.diffAdded,
      diffRemoved: state.diffRemoved,
      toolCount: state.toolCount,
    });
  };

  const refreshToolMetadata = (rec) => {
    rec.toolKind = deriveToolKind(rec.name);
    const args = rec.args || {};
    const argsPath = extractFilePath(args);
    if (argsPath && !rec.filePath) rec.filePath = sanitizeError(argsPath, secrets);
    const argsLine = extractFirstLine(args);
    if (argsLine !== null && rec.firstLine === null) rec.firstLine = argsLine;
    const command = extractCommand(args);
    if (command) rec.command = sanitizeError(command, secrets);
  };

  const countToolOnce = (rec) => {
    if (rec.counted) return;
    rec.counted = true;
    state.toolCount += 1;
  };

  const getOrCreateToolRecord = (callId, toolName) => {
    const normalizedId = normalizeCallId(callId);
    const name = toolName || 'tool';
    if (normalizedId) {
      let rec = toolRecords.get(normalizedId);
      if (!rec) {
        rec = {
          callId: normalizedId,
          name,
          args: {},
          startedAt: null,
          toolKind: 'other',
          filePath: '',
          firstLine: null,
          command: '',
          intent: '',
          counted: false,
          hasExecStart: false,
          diffCounted: false,
          added: undefined,
          removed: undefined,
          durationMs: null,
        };
        toolRecords.set(normalizedId, rec);
      }
      return rec;
    }

    let match = null;
    for (const rec of toolRecords.values()) {
      if (!rec.callId && rec.name === name && rec.durationMs === null) match = rec;
    }
    if (match) return match;

    anonymousToolSeq += 1;
    const rec = {
      callId: null,
      name,
      args: {},
      startedAt: null,
      toolKind: 'other',
      filePath: '',
      firstLine: null,
      command: '',
      intent: '',
      counted: false,
      hasExecStart: false,
      diffCounted: false,
      added: undefined,
      removed: undefined,
      durationMs: null,
    };
    toolRecords.set(`__anon_${anonymousToolSeq}`, rec);
    return rec;
  };

  const emitToolEvent = (rec) => {
    const summary = summarizeArgs(rec.args, secrets) || (rec.intent ? sanitizeError(rec.intent, secrets).slice(0, 120) : '');
    let rawInput = '';
    try {
      rawInput = sanitizeError(JSON.stringify(rec.args ?? {}, null, 2), secrets).slice(0, 4000);
    } catch {
      rawInput = summary;
    }
    onEvent({
      kind: 'tool',
      callId: rec.callId,
      title: rec.name,
      text: summary,
      input: rawInput,
      toolKind: rec.toolKind,
      filePath: rec.filePath || '',
      firstLine: rec.firstLine,
      command: rec.command || '',
      ...(rec.hasExecStart && rec.startedAt !== null ? { startedAt: rec.startedAt } : {}),
      ...(rec.intent ? { intent: rec.intent } : {}),
    });
  };

  const updateToolRecord = (rec, { toolName, args, intent, isExecStart }) => {
    if (toolName) rec.name = toolName;
    if (args && typeof args === 'object' && Object.keys(args).length) {
      rec.args = mergeArgsObjects(rec.args, args);
    }
    if (typeof intent === 'string' && intent.trim()) {
      rec.intent = sanitizeError(intent.trim(), secrets);
    }
    const now = Date.now();
    if (isExecStart) {
      if (!rec.hasExecStart) {
        rec.startedAt = now;
        rec.hasExecStart = true;
      }
    } else if (rec.startedAt === null) {
      rec.startedAt = now;
    }
    refreshToolMetadata(rec);
    countToolOnce(rec);
  };

  const setModel = (rawModel, opts = {}) => {
    const next = stripThinkingSuffix(rawModel);
    if (!next) return false;
    const { fallbackSignal = false, reason = '', from = '' } = opts;
    const prev = state.model;
    const wasFallback = state.fallback;
    const differsFromRequested = Boolean(state.requestedModel) && !modelsEquivalent(state.requestedModel, next);
    const nextFallback = wasFallback || fallbackSignal || differsFromRequested;
    if (prev === next && wasFallback === nextFallback) return false;

    state.model = next;
    state.fallback = nextFallback;
    if (nextFallback) {
      state.fallbackInfo = {
        from: from || state.fallbackInfo?.from || state.requestedModel || prev || '',
        to: next,
        reason: reason || state.fallbackInfo?.reason || '',
      };
    }

    const fromLabel = prev || from || '';
    const reasonText = String(reason || state.fallbackInfo?.reason || '').slice(0, 160);
    if (fromLabel && fromLabel !== next) {
      const switchLine = `model switched: ${fromLabel} -> ${next}${reasonText ? ` (${reasonText})` : ''}`;
      onEvent({
        kind: 'model',
        title: 'Model',
        text: sanitizeError(switchLine, secrets),
        from: fromLabel,
        to: next,
        reason: reasonText,
        fallback: Boolean(state.fallback),
      });
    }
    onModelChange({
      model: state.model,
      requestedModel: state.requestedModel,
      fallback: state.fallback,
      previousModel: prev,
      from: from || prev || '',
      reason: reason || '',
      fallbackInfo: state.fallbackInfo,
    });
    return true;
  };

  const handleJsonEvent = (ev) => {
    if (!ev || typeof ev !== 'object') return;

    switch (ev.type) {
      case 'session':
        if (typeof ev.id === 'string' && ev.id) {
          state.sessionId = ev.id;
          onEvent({ kind: 'session', title: 'Session', text: ev.id });
        }
        break;

      case 'turn_start':
        state.currentTurnText = '';
        break;

      case 'model_change': {
        if (typeof ev.model === 'string' && ev.model) {
          setModel(ev.model, {
            fallbackSignal: Boolean(ev.resolvedModelIsFallback),
            reason: ev.fallback?.reason || ev.reason || '',
            from: stripThinkingSuffix(ev.fallback?.from || ev.from || ''),
          });
        }
        break;
      }

      case 'model_changed': {
        if (typeof ev.model === 'string' && ev.model) {
          setModel(ev.model, {
            fallbackSignal: Boolean(ev.resolvedModelIsFallback),
            reason: ev.reason || '',
            from: stripThinkingSuffix(ev.from || ''),
          });
        }
        break;
      }

      case 'retry_fallback_applied': {
        if (!ev.role || ev.role === 'default') {
          const to = stripThinkingSuffix(ev.to || ev.model || '');
          if (to) {
            setModel(to, {
              fallbackSignal: true,
              reason: ev.reason || ev.fallback?.reason || '',
              from: stripThinkingSuffix(ev.from || ev.fallback?.from || ''),
            });
          }
        }
        break;
      }

      case 'auto_retry_start': {
        const attempt = Number.isFinite(Number(ev.attempt)) ? Number(ev.attempt) : 1;
        const maxAttempts = Number.isFinite(Number(ev.maxAttempts)) ? Number(ev.maxAttempts) : null;
        const delayMs = Number.isFinite(Number(ev.delayMs)) ? Number(ev.delayMs) : null;
        const detail = ev.errorMessage || ev.error || ev.reason || '';
        const detailText = detail ? `: ${sanitizeError(detail, secrets).slice(0, 200)}` : '';
        const text = `Retrying (${attempt}${maxAttempts != null ? `/${maxAttempts}` : ''})${
          delayMs != null ? ` in ${delayMs}ms` : ''
        }${detailText}`;
        onEvent({ kind: 'retry', status: 'retrying', attempt, maxAttempts, delayMs, text });
        break;
      }

      case 'auto_retry_end': {
        const attempt = Number.isFinite(Number(ev.attempt)) ? Number(ev.attempt) : 1;
        const success = Boolean(ev.success);
        onEvent({
          kind: 'retry',
          status: success ? 'recovered' : 'failed',
          attempt,
          text: success
            ? `Recovered after ${attempt} ${attempt === 1 ? 'retry' : 'retries'}`
            : sanitizeError(ev.finalError || 'Retry failed', secrets),
        });
        break;
      }

      case 'message_start': {
        const msg = ev.message;
        if (msg && msg.role === 'assistant' && !isErrorAssistantMessage(msg)) {
          state.currentTurnText = '';
          state.currentTurnThinking = '';
          if (msg.provider) state.provider = msg.provider;
          if (msg.model) setModel(modelDisplay(msg.provider || state.provider, msg.model));
        }
        break;
      }

      case 'message_update': {
        const ame = ev.assistantMessageEvent;
        if (!ame || typeof ame !== 'object') break;
        if (ame.type === 'text_delta' && typeof ame.delta === 'string') {
          recordFirstToken();
          state.streamedText += ame.delta;
          state.currentTurnText += ame.delta;
          onEvent({ kind: 'text', text: sanitizeError(ame.delta, secrets) });
        } else if (ame.type === 'thinking_start') {
          state.currentTurnThinking = '';
          const contentIndex = extractContentIndex(ame);
          const thinkingStartedAt = Date.now();
          activeThinking = { contentIndex, startedAt: thinkingStartedAt };
          onEvent({ kind: 'thinking_start', contentIndex, startedAt: thinkingStartedAt });
        } else if (ame.type === 'thinking_delta' && typeof ame.delta === 'string') {
          recordFirstToken();
          state.currentTurnThinking += ame.delta;
          if (state.currentTurnThinking.length > 1200) {
            state.currentTurnThinking = state.currentTurnThinking.slice(-1200);
          }
          const contentIndex = extractContentIndex(ame) ?? activeThinking?.contentIndex ?? null;
          const thinkingStartedAt = activeThinking?.startedAt ?? Date.now();
          if (!activeThinking) activeThinking = { contentIndex, startedAt: thinkingStartedAt };
          onEvent({
            kind: 'thinking',
            text: sanitizeError(ame.delta, secrets),
            contentIndex,
            startedAt: thinkingStartedAt,
          });
        } else if (ame.type === 'thinking_end') {
          const contentIndex = extractContentIndex(ame) ?? activeThinking?.contentIndex ?? null;
          const now = Date.now();
          const thinkingStartedAt =
            activeThinking?.startedAt ?? (typeof ame.startedAt === 'number' ? ame.startedAt : now);
          const durationMs =
            typeof ame.duration === 'number' && Number.isFinite(ame.duration)
              ? Math.max(0, ame.duration)
              : Math.max(0, now - thinkingStartedAt);
          if (state.currentTurnThinking.trim()) {
            state.lastThinkingTail = state.currentTurnThinking.trim().slice(-600);
          }
          activeThinking = null;
          onEvent({ kind: 'thinking_end', contentIndex, durationMs });
        } else if (ame.type === 'toolcall_end' && ame.toolCall) {
          const tName = ame.toolCall.name || 'tool';
          const callId = normalizeCallId(ame.toolCall.id || ame.toolCall.toolCallId);
          const args = parseArgsObject(ame.toolCall.arguments);
          const rec = getOrCreateToolRecord(callId, tName);
          updateToolRecord(rec, { toolName: tName, args, intent: '', isExecStart: false });
          emitToolEvent(rec);
          onProgress({
            tool: tName,
            target: summarizeArgs(rec.args, secrets) || rec.intent || '',
            toolCount: state.toolCount,
          });
        }
        break;
      }

      case 'tool_execution_start': {
        const callId = normalizeCallId(
          ev.toolCallId ?? ev.tool_call_id ?? ev.callId ?? ev.toolCall?.id ?? null
        );
        const tName = ev.toolName || ev.tool_name || ev.name || ev.toolCall?.name || 'tool';
        const args = parseArgsObject(ev.args ?? ev.arguments ?? ev.input ?? ev.toolCall?.arguments);
        const rec = getOrCreateToolRecord(callId, tName);
        updateToolRecord(rec, {
          toolName: tName,
          args,
          intent: ev.intent || ev.toolCall?.intent || '',
          isExecStart: true,
        });
        emitToolEvent(rec);
        pushRecentTool(rec.callId || callId, rec.name || tName || 'tool', buildRecentToolTarget(rec));
        break;
      }

      case 'tool_execution_end': {
        const callId = normalizeCallId(
          ev.toolCallId ?? ev.tool_call_id ?? ev.callId ?? ev.toolCall?.id ?? null
        );
        const tName = ev.toolName || ev.tool_name || ev.name || ev.toolCall?.name || 'tool';
        const endArgs = parseArgsObject(ev.args ?? ev.arguments ?? ev.toolCall?.arguments);
        const rec = getOrCreateToolRecord(callId, tName);
        updateToolRecord(rec, { toolName: tName, args: endArgs, intent: '', isExecStart: false });

        const now = Date.now();
        const details =
          ev.result && typeof ev.result === 'object' && ev.result.details && typeof ev.result.details === 'object'
            ? ev.result.details
            : ev.details && typeof ev.details === 'object'
              ? ev.details
              : null;
        const isError = Boolean(ev.isError || ev.error || (ev.result && ev.result.isError));
        updateRecentToolStatus(rec.callId || callId, rec.name || tName || 'tool', isError ? 'error' : 'ok');

        let added = 0;
        let removed = 0;
        let diffChanged = false;
        let filePath = rec.filePath;
        let firstLine = rec.firstLine;

        if (!rec.diffCounted) {
          rec.diffCounted = true;
          if (rec.toolKind === 'edit') {
            if (details) {
              if (typeof details.diff === 'string') {
                const counts = countDiffLines(details.diff);
                added = counts.added;
                removed = counts.removed;
              }
              if (typeof details.path === 'string' && details.path.trim()) {
                filePath = sanitizeError(details.path.trim(), secrets);
              } else if (typeof details.resolvedPath === 'string' && details.resolvedPath.trim()) {
                filePath = sanitizeError(details.resolvedPath.trim(), secrets);
              }
              if (typeof details.firstChangedLine === 'number' && Number.isFinite(details.firstChangedLine)) {
                firstLine = details.firstChangedLine;
              }
            }
          } else if (rec.toolKind === 'write') {
            const content = rec.args && typeof rec.args.content === 'string' ? rec.args.content : null;
            if (content !== null) added = estimateAddedLines(content);
            if (details) {
              if (typeof details.resolvedPath === 'string' && details.resolvedPath.trim()) {
                filePath = sanitizeError(details.resolvedPath.trim(), secrets);
              } else if (typeof details.path === 'string' && details.path.trim()) {
                filePath = sanitizeError(details.path.trim(), secrets);
              }
              if (typeof details.firstChangedLine === 'number' && Number.isFinite(details.firstChangedLine)) {
                firstLine = details.firstChangedLine;
              }
            }
          }

          if (added || removed) {
            state.diffAdded += added;
            state.diffRemoved += removed;
            diffChanged = true;
          }
          rec.added = added;
          rec.removed = removed;
          if (filePath) rec.filePath = filePath;
          if (firstLine !== null && firstLine !== undefined) rec.firstLine = firstLine;
          rec.durationMs =
            typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)
              ? Math.max(0, ev.durationMs)
              : rec.startedAt !== null
                ? Math.max(0, now - rec.startedAt)
                : null;
        }

        if (diffChanged) emitStats();

        const detailsDiff = details && typeof details.diff === 'string' ? details.diff : '';
        let emittedDiff = sanitizeToolDiff(detailsDiff, secrets);
        if (!emittedDiff && rec.toolKind === 'write') {
          const cachedContent = rec.args && typeof rec.args.content === 'string' ? rec.args.content : '';
          emittedDiff = buildSynthWriteDiff(cachedContent, secrets);
        }

        const resultText = extractToolResultText(ev.result);
        const preview = sanitizeError(resultText.slice(0, 8000) || '(empty output)', secrets);
        onEvent({
          kind: isError ? 'tool_error' : 'tool_result',
          callId: rec.callId,
          title: rec.name || tName || 'tool',
          text: preview,
          added: rec.added ?? added,
          removed: rec.removed ?? removed,
          filePath: rec.filePath || filePath || '',
          firstLine: rec.firstLine ?? firstLine ?? null,
          durationMs: rec.durationMs,
          toolKind: rec.toolKind,
          ...(emittedDiff ? { diff: emittedDiff } : {}),
        });
        break;
      }

      case 'message_end': {
        const msg = ev.message;
        if (msg && msg.role === 'assistant') {
          const isError = isErrorAssistantMessage(msg);
          if (!isError) {
            if (msg.provider) state.provider = msg.provider;
            if (msg.model) setModel(modelDisplay(msg.provider || state.provider, msg.model));
          }
          const txt = extractTextFromContent(msg.content);
          if (txt && !isError) {
            state.answer = txt;
            state.currentTurnText = '';
          }
          if (msg.usage && typeof msg.usage === 'object') {
            state.usage.input += Number(msg.usage.input || 0);
            state.usage.output += Number(msg.usage.output || 0);
            state.usage.cacheRead += Number(msg.usage.cacheRead || 0);
            state.usage.cacheWrite += Number(msg.usage.cacheWrite || 0);
            state.usage.totalTokens += Number(msg.usage.totalTokens || 0);
            state.usage.reasoningTokens += Number(msg.usage.reasoningTokens || 0);
            if (msg.usage.cost && typeof msg.usage.cost.total === 'number') {
              state.costUsd += msg.usage.cost.total;
            }
          }

          if (Array.isArray(msg.content)) {
            for (let i = 0; i < msg.content.length; i++) {
              const block = msg.content[i];
              if (block && block.type === 'thinking' && typeof block.duration === 'number' && Number.isFinite(block.duration)) {
                onEvent({
                  kind: 'thinking_end',
                  contentIndex: i,
                  durationMs: Math.max(0, block.duration),
                });
              }
            }
          }
          activeThinking = null;

          const now = Date.now();
          if (typeof msg.duration === 'number' && Number.isFinite(msg.duration) && msg.duration > 0) {
            generationMs += msg.duration;
            lastGenerationAt = now;
          } else if (firstTokenAt !== null) {
            const from = lastGenerationAt !== null && lastGenerationAt >= firstTokenAt ? lastGenerationAt : firstTokenAt;
            generationMs += Math.max(0, now - from);
            lastGenerationAt = now;
          }
          const combinedTokens = state.usage.output + (state.usage.reasoningTokens || 0);
          const effectiveTokens = combinedTokens > 0 ? combinedTokens : state.usage.output;
          if (generationMs > 0) {
            state.tokPerSec = Number(((effectiveTokens || 0) / (generationMs / 1000)).toFixed(1));
          }
          emitStats();
        }
        break;
      }

      case 'turn_end': {
        if (Array.isArray(ev.toolResults)) {
          for (const tr of ev.toolResults) {
            const trCallId = normalizeCallId(tr?.toolCallId || tr?.id || null);
            const rec = trCallId ? toolRecords.get(trCallId) : null;
            const preview = extractTextFromContent(tr?.content).slice(0, 8000);
            const trDetails =
              tr?.details && typeof tr.details === 'object'
                ? tr.details
                : tr?.result?.details && typeof tr.result.details === 'object'
                  ? tr.result.details
                  : null;
            let trDiff = sanitizeToolDiff(
              trDetails && typeof trDetails.diff === 'string' ? trDetails.diff : '',
              secrets
            );
            if (
              !trDiff &&
              (rec?.toolKind === 'write' || deriveToolKind(tr?.toolName || '') === 'write')
            ) {
              const cachedContent = rec?.args && typeof rec.args.content === 'string' ? rec.args.content : '';
              trDiff = buildSynthWriteDiff(cachedContent, secrets);
            }
            onEvent({
              kind: tr.isError ? 'tool_error' : 'tool_result',
              callId: trCallId,
              title: tr.toolName || rec?.name || 'tool',
              text: sanitizeError(preview || '(empty output)', secrets),
              ...(rec
                ? {
                    added: rec.added,
                    removed: rec.removed,
                    filePath: rec.filePath || '',
                    firstLine: rec.firstLine,
                    durationMs: rec.durationMs,
                  }
                : {}),
              ...(trDiff ? { diff: trDiff } : {}),
            });
          }
        }
        break;
      }

      case 'agent_end': {
        if (Array.isArray(ev.messages)) {
          for (let i = ev.messages.length - 1; i >= 0; i--) {
            const m = ev.messages[i];
            if (m && m.role === 'assistant' && !isErrorAssistantMessage(m)) {
              const txt = extractTextFromContent(m.content);
              if (txt) {
                state.answer = txt;
                break;
              }
            }
          }
        }
        break;
      }
    }
  };

  return { state, handleJsonEvent };
}

export function resolveFinalAnswer(
  state,
  { interrupted = false, nonJsonLines = [], secrets = [] } = {}
) {
  const s = state || {};
  const fallbackLines = Array.isArray(nonJsonLines) ? nonJsonLines.join('\n') : '';
  const candidates = interrupted
    ? [s.currentTurnText, s.answer, s.streamedText, fallbackLines]
    : [s.answer, s.currentTurnText, s.streamedText, fallbackLines];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return sanitizeError(candidate.trim(), secrets);
    }
  }
  return '';
}

export function extractInterruptProgress(state, { secrets = [] } = {}) {
  const s = state || {};
  const recentTools = Array.isArray(s.recentTools)
    ? s.recentTools.slice(-5).map(({ name, target, status }) => ({ name, target, status }))
    : [];
  const rawTail = String(s.currentTurnThinking || s.lastThinkingTail || '').trim().slice(-400);
  const lastThinkingTail = rawTail ? sanitizeError(rawTail, secrets) : '';
  return { recentTools, lastThinkingTail };
}

export function formatRunText(res, label = null) {
  const modelLabel = res.model
    ? `model=${res.model}${
        res.fallback && res.requestedModel && res.requestedModel !== res.model
          ? ` (fallback from ${res.requestedModel})`
          : ''
      }`
    : null;
  const header = [
    label ? `[${label}]` : null,
    `status=${res.ok ? 'ok' : res.terminationReason || 'error'}`,
    modelLabel,
    res.sessionId ? `session_id=${res.sessionId}` : null,
    typeof res.durationMs === 'number' ? `duration=${(res.durationMs / 1000).toFixed(1)}s` : null,
    res.toolCount ? `tools=${res.toolCount}` : null,
    res.usage?.totalTokens ? `tokens=${res.usage.totalTokens}` : null,
    typeof res.costUsd === 'number' && res.costUsd > 0 ? `cost=$${res.costUsd.toFixed(4)}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  if (!res.ok) {
    const lines = [`${header}\nERROR: ${res.error || 'Unknown error'}`];
    const resumable =
      res.terminationReason === 'timed_out' ||
      res.terminationReason === 'idle_timeout' ||
      res.terminationReason === 'cancelled';
    if (res.sessionId && resumable) {
      lines.push(
        `HINT: Session ${res.sessionId} is saved (${res.toolCount || 0} tool calls completed). Pass session_id="${res.sessionId}" with the same cwd to resume and finish instead of restarting.`
      );
    }
    if (Array.isArray(res.recentTools) && res.recentTools.length > 0) {
      const steps = res.recentTools
        .map((t) => {
          const base = t.target ? `${t.name}(${t.target})` : t.name;
          if (t.status === 'running') return `${base} [in-progress]`;
          if (t.status === 'error') return `${base} [err]`;
          return base;
        })
        .join(' -> ');
      lines.push(`Recent steps: ${steps}`);
    }
    let text = lines.join('\n');
    if (res.answer) text += `\n\nPartial output:\n${res.answer}`;
    if (!res.answerFromStream && (!res.answer || res.answer.length < 240) && res.lastThinkingTail) {
      text += `\n\nLatest thinking tail:\n...${res.lastThinkingTail}`;
    }
    return text;
  }
  return `${header}\n\n${res.answer || '(empty response)'}`;
}

function formatProgressElapsedSec(elapsedMs) {
  const ms = Number(elapsedMs);
  const sec = Number.isFinite(ms) && ms > 0 ? Math.max(0, Math.round(ms / 1000)) : 0;
  return `${sec}s`;
}

function clipProgressTarget(raw, max = 32) {
  const flat = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
}

export function shortModelLabel(model) {
  const raw = String(model ?? '').trim();
  if (!raw) return '';
  const slash = raw.lastIndexOf('/');
  return (slash >= 0 ? raw.slice(slash + 1) : raw).trim();
}

export function formatSingleProgressMessage({
  phase,
  model,
  tool,
  target,
  toolCount = 0,
  elapsedMs = 0,
  activeSlots = 0,
  queuedSlots = 0,
  reason,
} = {}) {
  const m = shortModelLabel(model);
  const prefix = m ? `${m} · ` : '';
  const sec = formatProgressElapsedSec(elapsedMs);
  const count = Number(toolCount) || 0;

  switch (phase) {
    case 'queued':
      return `◌ 排队中（${Number(activeSlots) || 0} 运行 · ${Number(queuedSlots) || 0} 等待）`;
    case 'starting':
      return `▸ ${prefix}启动中`;
    case 'tool': {
      const toolName = String(tool ?? '').trim() || 'tool';
      const cleanTarget = clipProgressTarget(target);
      return `▸ ${prefix}${toolName}${cleanTarget ? ` ${cleanTarget}` : ''}${count > 0 ? ` · ${count} 步` : ''} · ${sec}`;
    }
    case 'running':
      return `▸ ${prefix}${count > 0 ? `${count} 步` : '思考中'} · ${sec}`;
    case 'done':
      return `✓ ${prefix}${count > 0 ? `${count} 步 · ` : ''}${sec}`;
    case 'error': {
      const why = String(reason ?? '').replace(/\s+/g, ' ').trim() || '失败';
      return `✕ ${prefix}${why} · ${sec}`;
    }
    default:
      return '';
  }
}

export function formatBatchProgressMessage({
  phase,
  doneOk = 0,
  doneErr = 0,
  running = 0,
  queued = 0,
  total = 0,
  totalTools = 0,
  elapsedMs = 0,
  lastLabel,
  lastOk,
} = {}) {
  const ok = Number(doneOk) || 0;
  const err = Number(doneErr) || 0;
  const done = ok + err;
  const totalN = Number(total) || 0;
  const runningN = Number(running) || 0;
  const queuedN = Number(queued) || 0;
  const tools = Number(totalTools) || 0;
  const sec = formatProgressElapsedSec(elapsedMs);

  if (phase === 'starting') {
    return `[0/${totalN}] ▸ ${totalN} 路启动中`;
  }
  if (phase === 'item_done' && done < totalN) {
    const label = String(lastLabel ?? '');
    return `[${done}/${totalN}] ${lastOk ? '✓' : '✕'} ${label} · ▸ ${runningN} 运行中${queuedN > 0 ? ` · ${queuedN} 排队` : ''} · ${sec}`;
  }
  if (phase === 'done' || phase === 'item_done') {
    const status = err > 0 ? `✓ ${ok} · ✕ ${err}` : '✓ 全部完成';
    return `[${totalN}/${totalN}] ${status}${tools > 0 ? ` · ${tools} 步` : ''} · ${sec}`;
  }
  return `[${done}/${totalN}] ▸ ${runningN} 运行中${queuedN > 0 ? ` · ${queuedN} 排队` : ''}${tools > 0 ? ` · ${tools} 步` : ''} · ${sec}`;
}

export function formatWaitProgressMessage({ done = 0, total = 0, elapsedMs = 0, finished = false } = {}) {
  const doneN = Number(done) || 0;
  const totalN = Number(total) || 0;
  const sec = formatProgressElapsedSec(elapsedMs);
  if (!finished) {
    return `[${doneN}/${totalN}] ▸ 等待子代理 · ${sec}`;
  }
  return `[${doneN}/${totalN}] ${doneN >= totalN ? '✓ 已完成' : '▸ 仍在运行'} · ${sec}`;
}

export function resolveRunTimeout(
  argsTimeout,
  { canOverride = false, defaultTimeout = 900, min = MIN_TIMEOUT, max = MAX_TIMEOUT } = {}
) {
  return clampInt(canOverride ? argsTimeout : undefined, defaultTimeout, min, max);
}

export function spawnOmpRun({
  runId,
  binPath,
  task,
  cwd,
  model,
  thinking,
  permissionMode = 'read-only',
  sessionId = null,
  ephemeral = false,
  customTools = null,
  enableExtensions = false,
  enableSkills = true,
  enableRules = true,
  timeoutSec = 900,
  startupTimeoutSec = 120,
  idleTimeoutSec = 300,
  secrets = [],
  onProgress = () => {},
  onEvent = () => {},
  onModelChange = () => {},
  onStatsUpdate = () => {},
}) {
  const args = buildOmpArgs({
    cwd,
    model,
    thinking,
    permissionMode,
    sessionId,
    ephemeral,
    customTools,
    enableExtensions,
    enableSkills,
    enableRules,
  });

  const startedAt = Date.now();
  let child = null;
  let cancelled = false;
  let terminationReason = null;

  const processor = createOmpEventProcessor({
    model,
    sessionId: sessionId || null,
    secrets,
    startedAt,
    onEvent,
    onProgress,
    onModelChange,
    onStatsUpdate,
  });
  const state = processor.state;

  let wallTimer = null;
  let startupTimer = null;
  let idleTimer = null;
  let gotFirstEvent = false;

  const effectiveIdleSec =
    idleTimeoutSec > 0 && (thinking === 'xhigh' || thinking === 'max')
      ? Math.max(idleTimeoutSec, HIGH_EFFORT_MIN_IDLE_TIMEOUT)
      : idleTimeoutSec;

  const clearTimers = () => {
    if (wallTimer) clearTimeout(wallTimer);
    if (startupTimer) clearTimeout(startupTimer);
    if (idleTimer) clearTimeout(idleTimer);
    wallTimer = startupTimer = idleTimer = null;
  };

  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (effectiveIdleSec > 0 && effectiveIdleSec < timeoutSec) {
      idleTimer = setTimeout(() => {
        terminationReason = 'idle_timeout';
        killProcessTree(child);
      }, effectiveIdleSec * 1000);
    }
  };

  const handleJsonEvent = (ev) => {
    if (!ev || typeof ev !== 'object') return;
    if (!gotFirstEvent) {
      gotFirstEvent = true;
      if (startupTimer) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
    }
    resetIdle();
    processor.handleJsonEvent(ev);
  };

  const promise = new Promise((resolve) => {
    let settled = false;
    const finishOnce = (payload) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve(payload);
    };

    try {
      child = spawn(binPath, args, {
        cwd: cwd || process.cwd(),
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env },
      });
    } catch (err) {
      finishOnce({
        ok: false,
        runId,
        error: sanitizeError(`Failed to spawn omp: ${err?.message || String(err)}`, secrets),
        terminationReason: 'spawn_error',
        durationMs: Date.now() - startedAt,
        ...state,
      });
      return;
    }

    if (timeoutSec > 0) {
      wallTimer = setTimeout(() => {
        terminationReason = 'timed_out';
        killProcessTree(child);
      }, timeoutSec * 1000);
    }
    if (startupTimeoutSec > 0 && startupTimeoutSec < timeoutSec) {
      startupTimer = setTimeout(() => {
        if (!gotFirstEvent) {
          terminationReason = 'startup_timeout';
          killProcessTree(child);
        }
      }, startupTimeoutSec * 1000);
    }
    resetIdle();

    let stdoutBuf = '';
    const nonJsonLines = [];

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      let nl;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        if (line.startsWith('{')) {
          try {
            handleJsonEvent(JSON.parse(line));
            continue;
          } catch {
            /* fall through */
          }
        }
        nonJsonLines.push(line);
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      resetIdle();
      if (state.stderr.length < 16384) state.stderr += chunk;
    });

    child.on('error', (err) => {
      finishOnce({
        ok: false,
        runId,
        error: sanitizeError(`omp process error: ${err?.message || String(err)}`, secrets),
        terminationReason: terminationReason || 'error',
        durationMs: Date.now() - startedAt,
        ...state,
      });
    });

    child.on('close', (code) => {
      clearTimers();
      if (stdoutBuf.trim()) {
        const tail = stdoutBuf.trim();
        if (tail.startsWith('{')) {
          try {
            handleJsonEvent(JSON.parse(tail));
          } catch {
            nonJsonLines.push(tail);
          }
        } else {
          nonJsonLines.push(tail);
        }
      }

      const interrupted = Boolean(terminationReason) || code !== 0;
      const finalAnswer = resolveFinalAnswer(state, { interrupted, nonJsonLines, secrets });
      const answerFromStream = interrupted && Boolean(state.currentTurnText.trim());
      const progress = interrupted ? extractInterruptProgress(state, { secrets }) : null;
      const interruptFields = interrupted
        ? {
            recentTools: progress.recentTools,
            lastThinkingTail: progress.lastThinkingTail,
            answerFromStream,
          }
        : {};
      const cleanStderr = sanitizeError(state.stderr.trim(), secrets);
      const safeState = {
        ...state,
        stderr: cleanStderr,
        streamedText: sanitizeError(state.streamedText, secrets),
        currentTurnText: sanitizeError(state.currentTurnText, secrets),
        currentTurnThinking: sanitizeError(state.currentTurnThinking, secrets),
        lastThinkingTail: sanitizeError(
          String(state.lastThinkingTail || '').trim().slice(-600),
          secrets
        ),
      };
      const durationMs = Date.now() - startedAt;

      if (cancelled) {
        finishOnce({
          ...safeState,
          ...interruptFields,
          ok: false,
          runId,
          answer: finalAnswer,
          error: 'Cancelled by caller.',
          terminationReason: 'cancelled',
          exitCode: code,
          durationMs,
        });
        return;
      }

      if (terminationReason) {
        finishOnce({
          ...safeState,
          ...interruptFields,
          ok: false,
          runId,
          answer: finalAnswer,
          error: `omp terminated (${terminationReason}) after ${(durationMs / 1000).toFixed(1)}s.${cleanStderr ? `\n${cleanStderr}` : ''}`,
          terminationReason,
          exitCode: code,
          durationMs,
        });
        return;
      }

      const ok = code === 0 && (finalAnswer.length > 0 || state.toolCount > 0);
      finishOnce({
        ...safeState,
        ...interruptFields,
        ok,
        runId,
        answer: finalAnswer,
        error: ok ? null : cleanStderr || finalAnswer || `omp exited with code ${code}`,
        terminationReason: ok ? 'completed' : 'error',
        exitCode: code,
        durationMs,
      });
    });

    try {
      child.stdin.end(String(task || '') + '\n', 'utf8');
    } catch {
      /* ignore broken pipe */
    }
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      terminationReason = 'cancelled';
      clearTimers();
      killProcessTree(child);
    },
  };
}
