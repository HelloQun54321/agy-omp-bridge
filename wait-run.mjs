#!/usr/bin/env node
// Zero-runtime-dependency async wake-up waiter for background omp runs.
// Watches <runsDir>/<runId>.result.json (with index.json fallback) via fs.watch + polling.

import { existsSync, readFileSync, watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getOmpAgentDir } from './lib/constants.mjs';

const TERMINAL_STATUSES = new Set(['completed', 'error', 'cancelled', 'interrupted']);
const PENDING_STATUSES = new Set(['queued', 'running']);
const DEFAULTS = { mode: 'all', timeoutSec: 1860, pollMs: 400, missingGraceMs: 10000 };

const USAGE = [
  'Usage: node wait-run.mjs [options] <job_id...>',
  '',
  'Wait for background omp runs to finish, then print their results.',
  '',
  'Options:',
  '  --dir <path>           Runs directory (default: $OMP_BRIDGE_RUNS_DIR or ~/.omp/agent/agy-omp-bridge-runs)',
  '  --mode <all|any>       all: wait for every job (default); any: return after the first job',
  '  --timeout <sec>        Max wait in seconds; 0 disables the timeout (default: 1860)',
  '  --poll <ms>            Fallback polling interval in ms (default: 400)',
  '  --missing-grace <ms>   Grace period before unknown job_id errors (default: 10000)',
  '  -h, --help             Show this help',
].join('\n');

function resolveRunsDir(explicitDir) {
  if (typeof explicitDir === 'string' && explicitDir.trim()) return path.resolve(explicitDir.trim());
  const envDir = process.env.OMP_BRIDGE_RUNS_DIR;
  if (typeof envDir === 'string' && envDir.trim()) return path.resolve(envDir.trim());
  return path.join(getOmpAgentDir(), 'agy-omp-bridge-runs');
}

export function isValidRunId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9._-]+$/.test(id);
}

function parseNumericOption(flag, raw, { min, integer = false }) {
  const text = String(raw ?? '').trim();
  const value = Number(text);
  if (text === '' || !Number.isFinite(value)) {
    throw new Error(`Invalid ${flag} value: "${raw}".`);
  }
  if (integer && !Number.isInteger(value)) {
    throw new Error(`${flag} must be an integer: "${raw}".`);
  }
  if (value < min) {
    throw new Error(`${flag} must be >= ${min}: "${raw}".`);
  }
  return value;
}

export function parseWaitArgs(argv = []) {
  if (!Array.isArray(argv)) throw new Error('argv must be an array.');
  const jobIds = [];
  const seen = new Set();
  let dir = null;
  let mode = DEFAULTS.mode;
  let timeoutSec = DEFAULTS.timeoutSec;
  let pollMs = DEFAULTS.pollMs;
  let missingGraceMs = DEFAULTS.missingGraceMs;

  const addJobId = (raw) => {
    if (!isValidRunId(raw)) throw new Error(`Invalid job_id: "${raw}".`);
    if (!seen.has(raw)) {
      seen.add(raw);
      jobIds.push(raw);
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i]);
    if (arg === '-h' || arg === '--help') {
      return { help: true, jobIds: [], dir: null, mode, timeoutSec, pollMs, missingGraceMs };
    }
    if (arg === '--') {
      for (let j = i + 1; j < argv.length; j++) addJobId(String(argv[j]));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      addJobId(arg);
      continue;
    }

    let flag = arg;
    let inline;
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flag = arg.slice(0, eq);
      inline = arg.slice(eq + 1);
    }

    const takeValue = () => {
      if (inline !== undefined) {
        if (inline.trim() === '') throw new Error(`Option ${flag} requires a value.`);
        return inline;
      }
      const next = argv[i + 1];
      if (next === undefined || String(next).startsWith('--')) {
        throw new Error(`Option ${flag} requires a value.`);
      }
      i += 1;
      return String(next);
    };

    switch (flag) {
      case '--dir': {
        dir = path.resolve(takeValue().trim());
        break;
      }
      case '--mode': {
        const value = takeValue().trim();
        if (value !== 'all' && value !== 'any') {
          throw new Error(`Invalid --mode "${value}". Expected "all" or "any".`);
        }
        mode = value;
        break;
      }
      case '--timeout':
        timeoutSec = parseNumericOption(flag, takeValue(), { min: 0 });
        break;
      case '--poll':
        pollMs = parseNumericOption(flag, takeValue(), { min: 1, integer: true });
        break;
      case '--missing-grace':
        missingGraceMs = parseNumericOption(flag, takeValue(), { min: 0, integer: true });
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (jobIds.length === 0) throw new Error('Provide at least one job_id.');
  return { help: false, jobIds, dir, mode, timeoutSec, pollMs, missingGraceMs };
}

export function readRunResult(runsDir, runId) {
  if (!isValidRunId(runId)) return null;
  const dir = resolveRunsDir(runsDir);
  try {
    const raw = readFileSync(path.join(dir, `${runId}.result.json`), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readIndexEntries(dir) {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formatIndexResultText(item, runId) {
  const status = String(item.status || 'error');
  const header = [
    `[${runId}]`,
    `status=${status === 'completed' ? 'ok' : status}`,
    item.model ? `model=${item.model}` : null,
    item.sessionId ? `session_id=${item.sessionId}` : null,
    typeof item.durationMs === 'number' && Number.isFinite(item.durationMs)
      ? `duration=${(item.durationMs / 1000).toFixed(1)}s`
      : null,
    item.toolCount ? `tools=${item.toolCount}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  if (status === 'completed') return `${header}\n\n${item.answer || '(empty response)'}`;

  const error = item.error || `Run ${status} before a result file was written.`;
  let text = `${header}\nERROR: ${error}`;
  if (item.answer) text += `\n\nPartial output:\n${item.answer}`;
  return text;
}

function fallbackFromItem(item, runId) {
  if (!item || typeof item !== 'object') return { missing: true };
  const status = item.status;
  if (PENDING_STATUSES.has(status)) return { pending: true };
  if (!TERMINAL_STATUSES.has(status)) return { missing: true };
  return {
    runId,
    label: null,
    ok: status === 'completed',
    status,
    formattedText: formatIndexResultText(item, runId),
  };
}

export function readFallbackFromIndex(runsDir, runId) {
  if (!isValidRunId(runId)) return { missing: true };
  const dir = resolveRunsDir(runsDir);
  const list = readIndexEntries(dir);
  if (!list) return { missing: true };
  const item = list.find((entry) => entry && typeof entry === 'object' && entry.id === runId);
  if (!item) return { missing: true };
  return fallbackFromItem(item, runId);
}

function getResult(resultsMap, id) {
  if (!resultsMap) return null;
  if (resultsMap instanceof Map) return resultsMap.get(id) || null;
  if (typeof resultsMap === 'object' && Object.prototype.hasOwnProperty.call(resultsMap, id)) {
    return resultsMap[id] || null;
  }
  return null;
}

function isResultOk(result) {
  if (!result) return false;
  if (typeof result.ok === 'boolean') return result.ok;
  return result.status === 'completed';
}

function formatResultText(result, id) {
  if (result && typeof result.formattedText === 'string') return result.formattedText;
  const ok = isResultOk(result);
  const status = result?.status || (ok ? 'completed' : 'error');
  const header = `[${id}] | status=${ok ? 'ok' : status}`;
  const detail = result?.answer || result?.error || '';
  return detail ? `${header}\n\n${detail}` : header;
}

export function formatWaitOutput({ jobIds, resultsMap, timedOut = false, mode = 'all' } = {}) {
  const ids = Array.isArray(jobIds) ? jobIds.map((id) => String(id)) : [];
  if (ids.length === 0) return '';
  const entries = ids.map((id) => ({ id, result: getResult(resultsMap, id) }));

  if (entries.length === 1 && entries[0].result) {
    return formatResultText(entries[0].result, entries[0].id);
  }

  const doneCount = entries.filter((entry) => entry.result).length;
  const okCount = entries.filter((entry) => isResultOk(entry.result)).length;
  const pending = entries.filter((entry) => !entry.result).map((entry) => entry.id);

  const header =
    timedOut || pending.length > 0
      ? `Background wait (${mode}): ${doneCount}/${entries.length} finished (${okCount} ok); still running: ${pending.join(', ') || 'none'}`
      : `Background batch finished: ${okCount}/${entries.length} succeeded.`;

  const sections = entries.map((entry) =>
    entry.result ? formatResultText(entry.result, entry.id) : `[${entry.id}] still running`
  );

  return [header, ...sections].join('\n\n---\n');
}

export async function waitForRuns({
  jobIds,
  runsDir,
  mode = DEFAULTS.mode,
  timeoutSec = DEFAULTS.timeoutSec,
  pollMs = DEFAULTS.pollMs,
  missingGraceMs = DEFAULTS.missingGraceMs,
} = {}) {
  if (!Array.isArray(jobIds) || jobIds.length === 0) {
    throw new Error('Provide at least one job_id.');
  }
  const ids = [];
  const seen = new Set();
  const invalid = [];
  for (const raw of jobIds) {
    if (!isValidRunId(raw)) {
      invalid.push(String(raw));
      continue;
    }
    if (!seen.has(raw)) {
      seen.add(raw);
      ids.push(raw);
    }
  }
  if (invalid.length > 0) throw new Error(`Invalid job_id(s): ${invalid.join(', ')}`);
  if (mode !== 'all' && mode !== 'any') {
    throw new Error(`Invalid mode "${mode}". Expected "all" or "any".`);
  }
  if (typeof timeoutSec !== 'number' || !Number.isFinite(timeoutSec) || timeoutSec < 0) {
    throw new Error('timeoutSec must be a non-negative finite number.');
  }
  if (!Number.isInteger(pollMs) || pollMs < 1) {
    throw new Error('pollMs must be a positive integer.');
  }
  if (!Number.isInteger(missingGraceMs) || missingGraceMs < 0) {
    throw new Error('missingGraceMs must be a non-negative integer.');
  }

  const dir = resolveRunsDir(runsDir);
  const startedAt = Date.now();
  const timeoutAt = timeoutSec > 0 ? startedAt + timeoutSec * 1000 : Infinity;
  const resultsMap = new Map();
  const lastKnownAt = new Map(ids.map((id) => [id, startedAt]));
  const unknown = new Set();

  let watcher = null;
  let pollTimer = null;
  let timeoutTimer = null;
  let watchDebounceTimer = null;
  let settled = false;
  let resolvePromise = null;

  const cleanup = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    if (watchDebounceTimer) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = null;
    }
    if (watcher) {
      try {
        watcher.close();
      } catch {
        /* ignore */
      }
      watcher = null;
    }
  };

  const buildOutcome = (timedOut) => {
    const pendingIds = ids.filter((id) => !resultsMap.has(id));
    const doneCount = resultsMap.size;
    const okCount = [...resultsMap.values()].filter(isResultOk).length;
    const text = formatWaitOutput({ jobIds: ids, resultsMap, timedOut, mode });
    if (timedOut) {
      return { ok: false, timedOut: true, resultsMap, pendingIds, text, exitCode: 124 };
    }
    const ok = doneCount > 0 && (mode === 'any' ? okCount > 0 : okCount === ids.length);
    return { ok, timedOut: false, resultsMap, pendingIds, text, exitCode: ok ? 0 : 1 };
  };

  const finish = (payload) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolvePromise(payload);
  };

  const collect = () => {
    const now = Date.now();
    let indexLoaded = false;
    let indexList = null;
    const getIndexList = () => {
      if (!indexLoaded) {
        indexLoaded = true;
        indexList = readIndexEntries(dir);
      }
      return indexList;
    };

    for (const id of ids) {
      if (resultsMap.has(id)) continue;

      const direct = readRunResult(dir, id);
      if (direct) {
        resultsMap.set(id, direct);
        unknown.delete(id);
        continue;
      }

      const list = getIndexList();
      const item = list?.find((entry) => entry && typeof entry === 'object' && entry.id === id) || null;
      const fallback = item ? fallbackFromItem(item, id) : { missing: true };

      if (fallback.pending) {
        lastKnownAt.set(id, now);
        unknown.delete(id);
        continue;
      }
      if (!fallback.missing) {
        resultsMap.set(id, fallback);
        unknown.delete(id);
        continue;
      }

      if (now - (lastKnownAt.get(id) ?? startedAt) >= missingGraceMs) unknown.add(id);
      else unknown.delete(id);
    }
  };

  const evaluate = (forceTimeout = false) => {
    if (settled) return;
    collect();
    const pendingIds = ids.filter((id) => !resultsMap.has(id));
    const unknownIds = ids.filter((id) => unknown.has(id));
    const satisfied = mode === 'all' ? pendingIds.length === 0 : resultsMap.size > 0;

    if (satisfied) {
      finish(buildOutcome(false));
      return;
    }
    if (unknownIds.length > 0) {
      const error = `Unknown job_id(s): ${unknownIds.join(', ')}`;
      finish({
        ok: false,
        timedOut: false,
        error,
        text: error,
        resultsMap,
        pendingIds,
        exitCode: 1,
      });
      return;
    }
    if (forceTimeout || (timeoutAt !== Infinity && Date.now() >= timeoutAt)) {
      finish(buildOutcome(true));
    }
  };

  const attachWatcher = () => {
    if (watcher || settled || !existsSync(dir)) return;
    try {
      watcher = watch(dir, () => {
        if (settled || watchDebounceTimer) return;
        watchDebounceTimer = setTimeout(() => {
          watchDebounceTimer = null;
          evaluate(false);
        }, 10);
      });
      watcher.on('error', () => {
        if (watcher) {
          try {
            watcher.close();
          } catch {
            /* ignore */
          }
          watcher = null;
        }
        if (!settled) evaluate(false);
      });
    } catch {
      watcher = null;
    }
  };

  const schedulePoll = () => {
    if (settled) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (settled) return;
      attachWatcher();
      evaluate(false);
      schedulePoll();
    }, pollMs);
  };

  return await new Promise((resolve) => {
    resolvePromise = resolve;
    attachWatcher();
    evaluate(false);
    if (settled) return;
    if (timeoutSec > 0) {
      timeoutTimer = setTimeout(() => {
        timeoutTimer = null;
        if (!settled) evaluate(true);
      }, timeoutSec * 1000);
    }
    schedulePoll();
  });
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseWaitArgs(argv);
  } catch (err) {
    console.error(`wait-run: ${err?.message || String(err)}`);
    return 1;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const result = await waitForRuns({
      jobIds: opts.jobIds,
      runsDir: opts.dir || undefined,
      mode: opts.mode,
      timeoutSec: opts.timeoutSec,
      pollMs: opts.pollMs,
      missingGraceMs: opts.missingGraceMs,
    });
    if (result.error) console.error(result.error);
    if (result.text && result.text !== result.error) console.log(result.text);
    return result.exitCode;
  } catch (err) {
    console.error(`wait-run: ${err?.message || String(err)}`);
    return 1;
  }
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const a = path.resolve(entry);
    const b = fileURLToPath(import.meta.url);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main().then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (err) => {
      console.error(`wait-run: ${err?.message || String(err)}`);
      process.exitCode = 1;
    }
  );
}
