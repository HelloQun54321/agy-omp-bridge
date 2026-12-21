// Zero-dependency OpenCode Go quota resolver & fetcher for agy-omp-bridge.
// Resolves OpenCode Go API key strictly in memory from:
//   1. OPENCODE_GO_API_KEY env var
//   2. ~/.omp/agent/agent.db (auth_credentials where provider='opencode-go')
//   3. ~/.local/share/opencode/auth.json
// Queries https://opencode.ai/zen/go/v1/usage with 60s caching.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sanitizeError } from './catalog.mjs';
import { getOmpAgentDir } from './constants.mjs';

const USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const KEY_ENV = 'OPENCODE_GO_API_KEY';
const KEY_CACHE_TTL_MS = 30_000;
const USAGE_CACHE_TTL_MS = 60_000;
const ERROR_CACHE_TTL_MS = 5_000;
const FETCH_TIMEOUT_MS = 12_000;

let keyCache = null;
let usageCache = null;
let usageCacheAt = 0;
let usageCacheTtl = USAGE_CACHE_TTL_MS;
let inflight = null;

function readKeyFromOmpDb(ompAgentDir) {
  const dbPath = path.join(ompAgentDir, 'agent.db');
  if (!existsSync(dbPath)) return '';
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db
      .prepare(
        "SELECT data FROM auth_credentials WHERE provider = 'opencode-go' AND disabled_cause IS NULL ORDER BY updated_at DESC LIMIT 1"
      )
      .get();
    if (!row || typeof row.data !== 'string') return '';
    const parsed = JSON.parse(row.data);
    return typeof parsed?.key === 'string' ? parsed.key.trim() : '';
  } catch {
    return '';
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

export function resolveOpenCodeKey(ompAgentDir = getOmpAgentDir()) {
  if (process.env[KEY_ENV]?.trim()) {
    return { key: process.env[KEY_ENV].trim(), source: `env:${KEY_ENV}` };
  }

  const dbKey = readKeyFromOmpDb(ompAgentDir);
  if (dbKey) {
    return { key: dbKey, source: 'omp-agent-db:opencode-go' };
  }

  try {
    const authPath = path.join(homedir(), '.local', 'share', 'opencode', 'auth.json');
    if (existsSync(authPath)) {
      const auth = JSON.parse(readFileSync(authPath, 'utf8').replace(/^\uFEFF/, ''));
      const k = auth?.['opencode-go']?.key;
      if (typeof k === 'string' && k.trim()) {
        return { key: k.trim(), source: 'opencode-cli' };
      }
    }
  } catch {
    /* ignore */
  }

  return { key: '', source: '' };
}

function resolveKeyCached(ompAgentDir) {
  const now = Date.now();
  if (keyCache && keyCache.ompAgentDir === ompAgentDir && now - keyCache.at < KEY_CACHE_TTL_MS) {
    return keyCache.value;
  }
  const value = resolveOpenCodeKey(ompAgentDir);
  keyCache = { ompAgentDir, value, at: now };
  return value;
}

function num(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

async function fetchLiveUsage(ompAgentDir) {
  const { key, source } = resolveKeyCached(ompAgentDir);
  if (!key) {
    return {
      ok: false,
      configured: false,
      keySource: null,
      error: '未检测到 OpenCode Go 凭据（omp agent.db / OPENCODE_GO_API_KEY / ~/.local/share/opencode/auth.json）。',
      windows: [],
    };
  }

  let res;
  try {
    res = await fetch(USAGE_URL, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      ok: false,
      configured: true,
      keySource: source,
      error: `无法连接 OpenCode Go 额度接口：${sanitizeError(err?.message || String(err), [key])}`,
      windows: [],
    };
  }

  let body = null;
  try {
    body = JSON.parse(await res.text());
  } catch {
    body = null;
  }

  if (res.status === 401 || res.status === 403) {
    keyCache = null;
    const msg = sanitizeError(body?.error?.message || '', [key]);
    return {
      ok: false,
      configured: true,
      keySource: source,
      error: `OpenCode Go 凭据被拒绝（HTTP ${res.status}${msg ? `：${msg}` : ''}）。`,
      windows: [],
    };
  }

  if (!res.ok || !body?.usage || typeof body.usage !== 'object') {
    return {
      ok: false,
      configured: true,
      keySource: source,
      error: `查询 OpenCode Go 额度失败（HTTP ${res.status}）。`,
      windows: [],
    };
  }

  const usage = body.usage;
  return {
    ok: true,
    configured: true,
    keySource: source,
    error: null,
    windows: [
      { key: 'rolling', label: '5h', percent: num(usage.rolling?.percent), resetsAt: str(usage.rolling?.resetsAt) },
      { key: 'weekly', label: 'Weekly', percent: num(usage.weekly?.percent), resetsAt: str(usage.weekly?.resetsAt) },
      { key: 'monthly', label: 'Monthly', percent: num(usage.monthly?.percent), resetsAt: str(usage.monthly?.resetsAt) },
    ],
  };
}

export async function getOpenCodeGoQuota({ ompAgentDir = getOmpAgentDir(), refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && usageCache && now - usageCacheAt < usageCacheTtl) {
    return usageCache;
  }
  if (refresh) keyCache = null;
  if (inflight) return inflight;

  const promise = (async () => {
    const fresh = await fetchLiveUsage(ompAgentDir);
    const payload = { ...fresh, fetchedAt: Date.now() };
    usageCache = payload;
    usageCacheAt = Date.now();
    usageCacheTtl = fresh.ok ? USAGE_CACHE_TTL_MS : ERROR_CACHE_TTL_MS;
    return payload;
  })();

  inflight = promise;
  try {
    return await promise;
  } finally {
    if (inflight === promise) inflight = null;
  }
}

export function formatQuotaSummaryLine(quota) {
  if (!quota?.ok || !Array.isArray(quota.windows) || quota.windows.length === 0) return null;
  const parts = quota.windows.map((w) => {
    const pct = w.percent === null || w.percent === undefined ? '?' : `${Math.round(w.percent)}%`;
    return `${w.label || w.key} ${pct}`;
  });
  return `OpenCode Go quota: ${parts.join(' · ')}`;
}
