// Headless `omp -p --mode=json` runner with NDJSON streaming, watchdogs, and clean process-tree kill.

import { execFile, spawn } from 'node:child_process';
import {
  HIGH_EFFORT_MIN_IDLE_TIMEOUT,
  READ_ONLY_TOOLS,
  WORKSPACE_WRITE_TOOLS,
} from './constants.mjs';
import { sanitizeError } from './catalog.mjs';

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

  const state = {
    sessionId: sessionId || null,
    provider: null,
    model: model || null,
    answer: '',
    streamedText: '',
    toolCount: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, reasoningTokens: 0 },
    costUsd: 0,
    stderr: '',
  };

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

    switch (ev.type) {
      case 'session':
        if (typeof ev.id === 'string' && ev.id) {
          state.sessionId = ev.id;
          onEvent({ kind: 'session', title: 'Session', text: ev.id });
        }
        break;

      case 'message_update': {
        const ame = ev.assistantMessageEvent;
        if (!ame || typeof ame !== 'object') break;
        if (ame.type === 'text_delta' && typeof ame.delta === 'string') {
          state.streamedText += ame.delta;
          onEvent({ kind: 'text', text: sanitizeError(ame.delta, secrets) });
        } else if (ame.type === 'thinking_delta' && typeof ame.delta === 'string') {
          onEvent({ kind: 'thinking', text: sanitizeError(ame.delta, secrets) });
        } else if (ame.type === 'toolcall_end' && ame.toolCall) {
          state.toolCount += 1;
          const tName = ame.toolCall.name || 'tool';
          const callId = ame.toolCall.id || ame.toolCall.toolCallId || null;
          const summary = summarizeArgs(ame.toolCall.arguments, secrets);
          let rawInput = '';
          try {
            rawInput = sanitizeError(JSON.stringify(ame.toolCall.arguments ?? {}, null, 2), secrets).slice(0, 4000);
          } catch {
            rawInput = summary;
          }
          onEvent({ kind: 'tool', callId, title: tName, text: summary, input: rawInput });
          onProgress(`tool:${tName}${summary ? ` (${summary.slice(0, 60)})` : ''}`);
        }
        break;
      }

      case 'message_end': {
        const msg = ev.message;
        if (msg && msg.role === 'assistant') {
          if (msg.provider) state.provider = msg.provider;
          if (msg.model) state.model = msg.provider ? `${msg.provider}/${msg.model}` : msg.model;
          const txt = extractTextFromContent(msg.content);
          if (txt) state.answer = txt;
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
        }
        break;
      }

      case 'turn_end': {
        if (Array.isArray(ev.toolResults)) {
          for (const tr of ev.toolResults) {
            const preview = extractTextFromContent(tr?.content).slice(0, 8000);
            onEvent({
              kind: tr.isError ? 'tool_error' : 'tool_result',
              callId: tr.toolCallId || tr.id || null,
              title: tr.toolName || 'tool',
              text: sanitizeError(preview || '(empty output)', secrets),
            });
          }
        }
        break;
      }

      case 'agent_end': {
        if (Array.isArray(ev.messages)) {
          for (let i = ev.messages.length - 1; i >= 0; i--) {
            const m = ev.messages[i];
            if (m && m.role === 'assistant') {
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

      const finalAnswer = sanitizeError(
        (state.answer || state.streamedText || nonJsonLines.join('\n')).trim(),
        secrets
      );
      const cleanStderr = sanitizeError(state.stderr.trim(), secrets);
      const durationMs = Date.now() - startedAt;

      if (cancelled) {
        finishOnce({
          ...state,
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
          ...state,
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
        ...state,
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
