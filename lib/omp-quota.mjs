// Zero-dependency omp usage quota fetcher for agy-omp-bridge.
// Runs `omp usage --json --redact`, normalizes all provider subscription reports
// into a unified multi-provider contract, and caches successes/failures.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sanitizeError } from './catalog.mjs';
import { getOmpBinInfo } from './omp-bin.mjs';

const execFileAsync = promisify(execFile);
const SOURCE = 'omp usage';
const COMMAND_TIMEOUT_MS = 12_000;
const SUCCESS_CACHE_TTL_MS = 60_000;
const ERROR_CACHE_TTL_MS = 5_000;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const USAGE_ARGS = ['usage', '--json', '--redact'];
const INVALIDATE_ARGS = ['usage', 'invalidate'];

const PROVIDER_TITLES = new Map([
  ['opencode-go', 'OpenCode Go'],
  ['openai-codex', 'OpenAI Codex'],
  ['github-copilot', 'GitHub Copilot'],
  ['anthropic', 'Claude'],
  ['claude', 'Claude'],
  ['openai', 'OpenAI'],
  ['google', 'Google AI'],
  ['google-ai', 'Google AI'],
  ['google-ai-ultra', 'Google AI Ultra'],
  ['gemini', 'Gemini'],
  ['openrouter', 'OpenRouter'],
]);

let quotaCache = null;
let quotaCacheAt = 0;
let quotaCacheTtl = SUCCESS_CACHE_TTL_MS;
let inflight = null;

function num(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function str(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function toEpochMs(value, fallback) {
  const n = num(value);
  if (n !== null && n > 0) return n;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

function clampPercent(value) {
  const n = num(value);
  if (n === null) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function percentFromAmount(amount, limit) {
  if (amount && typeof amount === 'object') {
    const usedFraction = num(amount.usedFraction);
    if (usedFraction !== null) return clampPercent(usedFraction * 100);
    const used = num(amount.used);
    if (used !== null) return clampPercent((used / 100) * 100);
  }
  const directFraction = num(limit?.usedFraction);
  if (directFraction !== null) return clampPercent(directFraction * 100);
  const directUsed = num(limit?.used);
  if (directUsed !== null) return clampPercent(directUsed);
  return clampPercent(limit?.percent);
}

function normalizeResetsAt(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.trim() ? value.trim() : null;
  return null;
}

const SHORT_LABEL_OVERRIDES = new Map([
  ['5h', '5h'],
  ['7d', '7d'],
  ['monthly', 'Mo'],
  ['month', 'Mo'],
  ['weekly', 'Wk'],
  ['week', 'Wk'],
  ['daily', 'D'],
  ['day', 'D'],
  ['hourly', 'H'],
  ['hour', 'H'],
  ['rolling', 'H'],
]);

function compactWindowLabel(windowId, label) {
  const id = str(windowId);
  const lbl = str(label);
  for (const candidate of [id, lbl]) {
    if (!candidate) continue;
    const override = SHORT_LABEL_OVERRIDES.get(candidate.toLowerCase());
    if (override) return override;
    const hours = /^(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)$/i.exec(candidate);
    if (hours) return `${hours[1]}h`;
    const days = /^(\d+(?:\.\d+)?)\s*(?:days?|d)$/i.exec(candidate);
    if (days) return `${days[1]}d`;
    const weeks = /^(\d+(?:\.\d+)?)\s*(?:weeks?|wks?|w)$/i.exec(candidate);
    if (weeks) return `${weeks[1]}w`;
  }
  if (lbl) {
    if (/month/i.test(lbl)) return 'Mo';
    if (/week/i.test(lbl)) return 'Wk';
    if (/day/i.test(lbl)) return 'D';
    if (/hour|hr/i.test(lbl)) return 'H';
  }
  return (lbl || id || '?').slice(0, 4);
}

function providerTitle(provider, metadata) {
  const planType = str(metadata?.planType);
  if (planType) return planType;
  const id = str(provider) || 'unknown';
  const known = PROVIDER_TITLES.get(id.toLowerCase());
  if (known) return known;
  return id
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function maskEmail(value) {
  const email = str(value);
  if (!email) return null;
  const at = email.lastIndexOf('@');
  if (at <= 0) return maskToken(email);
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.includes('*')) return email;
  const keep = local.length <= 1 ? 1 : Math.min(2, local.length - 1);
  return `${local.slice(0, keep)}***@${domain}`;
}

function maskToken(value) {
  const s = str(value);
  if (!s) return null;
  if (s.includes('*')) return s;
  if (s.length <= 2) return `${s}***`;
  if (s.length <= 5) return `${s.slice(0, 1)}***${s.slice(-1)}`;
  return `${s.slice(0, 2)}***${s.slice(-2)}`;
}

function reportAccountIdentity(report, metadata) {
  const email =
    str(report?.email) ||
    str(report?.accountEmail) ||
    str(metadata?.email) ||
    str(metadata?.accountEmail) ||
    str(report?.account?.email);
  if (email) return maskEmail(email);

  const accountId =
    str(report?.accountId) ||
    str(report?.account?.accountId) ||
    str(report?.account?.id) ||
    str(metadata?.accountId) ||
    str(metadata?.account?.id);
  if (accountId) return maskToken(accountId);
  return null;
}

function normalizeLimit(limit) {
  if (!limit || typeof limit !== 'object') return null;
  const win = limit.window && typeof limit.window === 'object' ? limit.window : {};
  const id = str(win.id) || str(limit.id) || str(limit.key) || '';
  const label = str(win.label) || str(limit.label) || id || 'Usage';
  return {
    id,
    label,
    shortLabel: compactWindowLabel(id || label, label),
    percent: percentFromAmount(limit.amount, limit),
    status: str(limit.status) || 'ok',
    resetsAt: normalizeResetsAt(win.resetsAt ?? limit.resetsAt ?? null),
  };
}

function normalizeUsageBody(body) {
  const reports = Array.isArray(body?.reports) ? body.reports : [];
  const fetchedAt = toEpochMs(body?.generatedAt, Date.now());

  const providerCounts = new Map();
  for (const report of reports) {
    if (!report || typeof report !== 'object') continue;
    const key = str(report.provider) || str(report.metadata?.provider) || 'unknown';
    providerCounts.set(key, (providerCounts.get(key) || 0) + 1);
  }

  const seenByProvider = new Map();
  const usedLabelsByProvider = new Map();
  const providers = [];

  for (const report of reports) {
    if (!report || typeof report !== 'object') continue;
    const metadata = report.metadata && typeof report.metadata === 'object' ? report.metadata : {};
    const provider = str(report.provider) || str(metadata.provider) || 'unknown';
    const index = (seenByProvider.get(provider) || 0) + 1;
    seenByProvider.set(provider, index);
    const totalForProvider = providerCounts.get(provider) || 1;

    let accountLabel = reportAccountIdentity(report, metadata) || '';
    if (!accountLabel && totalForProvider > 1) accountLabel = `Account ${index}`;
    const usedLabels = usedLabelsByProvider.get(provider) || new Set();
    if (accountLabel && usedLabels.has(accountLabel)) accountLabel = `${accountLabel} #${index}`;
    if (accountLabel) usedLabels.add(accountLabel);
    usedLabelsByProvider.set(provider, usedLabels);

    const rawLimits = Array.isArray(report.limits)
      ? report.limits
      : Array.isArray(report.windows)
        ? report.windows
        : [];
    const windows = rawLimits.map(normalizeLimit).filter(Boolean);

    providers.push({
      provider,
      title: providerTitle(provider, metadata),
      accountLabel,
      fetchedAt: toEpochMs(report.fetchedAt, fetchedAt),
      windows,
    });
  }

  return {
    ok: true,
    configured: providers.length > 0,
    source: SOURCE,
    fetchedAt,
    error: null,
    providers,
    windows: providers.length > 0 ? providers[0].windows : [],
  };
}

function errorPayload(message) {
  return {
    ok: false,
    configured: false,
    source: SOURCE,
    fetchedAt: Date.now(),
    error: sanitizeError(message || 'omp usage failed.'),
    providers: [],
    windows: [],
  };
}

async function runOmp(binPath, args) {
  return execFileAsync(binPath, args, {
    encoding: 'utf8',
    timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
    windowsHide: true,
  });
}

function summarizeCommandError(err) {
  const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : '';
  const raw = stderr || (typeof err?.message === 'string' ? err.message : String(err || ''));
  const compact = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' | ');
  return compact || 'omp usage failed.';
}

function parseUsageOutput(stdout) {
  const raw = String(stdout ?? '').trim().replace(/^\uFEFF/, '');
  if (!raw) throw new Error('omp usage returned empty output.');
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(raw.slice(start, end + 1));
    }
    throw new Error('omp usage returned invalid JSON.');
  }
}

async function tryInvalidateUsageCache(binPath) {
  try {
    await runOmp(binPath, INVALIDATE_ARGS);
  } catch {
    // Best-effort cache invalidation; fall back to a direct usage read.
  }
}

async function fetchNormalizedUsage(refresh) {
  const bin = getOmpBinInfo();
  if (!bin?.ok || !bin.binPath) {
    return errorPayload(bin?.error || 'omp executable not found (set OMP_BIN or install omp).');
  }

  if (refresh) await tryInvalidateUsageCache(bin.binPath);

  let stdout;
  try {
    const res = await runOmp(bin.binPath, USAGE_ARGS);
    stdout = res.stdout;
  } catch (err) {
    return errorPayload(summarizeCommandError(err));
  }

  try {
    return normalizeUsageBody(parseUsageOutput(stdout));
  } catch (err) {
    return errorPayload(summarizeCommandError(err));
  }
}

export async function getOmpUsageQuota({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && quotaCache && now - quotaCacheAt < quotaCacheTtl) {
    return quotaCache;
  }
  if (inflight) return inflight;

  const promise = (async () => {
    const payload = await fetchNormalizedUsage(Boolean(refresh));
    quotaCache = payload;
    quotaCacheAt = Date.now();
    quotaCacheTtl = payload.ok ? SUCCESS_CACHE_TTL_MS : ERROR_CACHE_TTL_MS;
    return payload;
  })();

  inflight = promise;
  try {
    return await promise;
  } finally {
    if (inflight === promise) inflight = null;
  }
}

function formatPercent(percent) {
  const n = num(percent);
  return n === null ? '?' : `${clampPercent(n) ?? 0}%`;
}

function summaryWindowLabel(win) {
  const label = str(win?.label);
  if (label) {
    const hours = /^(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)$/i.exec(label);
    if (hours) return `${hours[1]}h`;
    const days = /^(\d+(?:\.\d+)?)\s*(?:days?|d)$/i.exec(label);
    if (days) return `${days[1]}d`;
    return label;
  }
  return str(win?.shortLabel) || str(win?.id) || '?';
}

function formatWindows(windows) {
  if (!Array.isArray(windows) || windows.length === 0) return '';
  return windows.map((w) => `${summaryWindowLabel(w)} ${formatPercent(w?.percent)}`).join(', ');
}

const PROVIDER_ALIASES = new Map([
  ['claude', 'anthropic'],
  ['anthropic', 'anthropic'],
  ['gemini', 'google'],
  ['google', 'google'],
  ['codex', 'openai-codex'],
  ['openai-codex', 'openai-codex'],
  ['copilot', 'github-copilot'],
  ['github-copilot', 'github-copilot'],
]);

export function normalizeProviderId(provider) {
  const id = str(provider)?.toLowerCase() || '';
  if (!id) return null;
  return PROVIDER_ALIASES.get(id) || id;
}

export function formatQuotaSummaryLine(quota, activeProvider = null) {
  if (!quota || quota.ok === false) return null;

  const providers = Array.isArray(quota.providers)
    ? quota.providers.filter((p) => p && Array.isArray(p.windows) && p.windows.length > 0)
    : [];

  if (providers.length > 0) {
    const normalizedActive = normalizeProviderId(activeProvider);
    let ordered = providers;
    if (normalizedActive) {
      const matchesActive = (p) =>
        [p.provider, p.title, p.accountLabel].some((value) => normalizeProviderId(value) === normalizedActive);
      ordered = [...providers.filter(matchesActive), ...providers.filter((p) => !matchesActive(p))];
    }
    const parts = ordered.map((p) => {
      const title = str(p.title) || str(p.provider) || 'Usage';
      const account = str(p.accountLabel);
      const head = account ? `${title} (${account})` : title;
      return `${head}: ${formatWindows(p.windows)}`;
    });
    return parts.join(' | ');
  }

  const topWindows = formatWindows(quota.windows);
  return topWindows || null;
}
