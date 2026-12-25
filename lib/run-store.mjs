// Persistent run store (~/.omp/agent/agy-omp-bridge-runs/) for live sidebar streaming & history.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getOmpAgentDir } from './constants.mjs';

const MAX_RUNS = 60;
const MAX_EVENTS_PER_RUN = 400;
const MAX_TEXT_PREVIEW = 128 * 1024;
const MAX_EVENT_TEXT = 128 * 1024;
const MAX_TOOL_RESULT_TEXT = 16 * 1024;
const MAX_TOOL_DIFF_TEXT = 24 * 1024;
const MAX_TOOL_ARG_PREVIEW = 1024;

const BTW_TERMINAL_STATUSES = new Set(['complete', 'cancelled', 'error', 'interrupted']);

function clip(s, max = MAX_TEXT_PREVIEW) {
  const text = String(s ?? '');
  return text.length <= max ? text : text.slice(0, max) + '…';
}

function normalizeBtwFollowUps(raw, now = Date.now()) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const createdAt =
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : now;
      const updatedAt =
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
          ? item.updatedAt
          : createdAt;
      return {
        question: clip(item.question ?? '', MAX_EVENT_TEXT),
        answer: clip(item.answer ?? '', MAX_EVENT_TEXT),
        status: typeof item.status === 'string' && item.status ? item.status : 'running',
        error:
          item.error === undefined || item.error === null || item.error === ''
            ? null
            : clip(item.error, 4000),
        createdAt,
        updatedAt,
      };
    });
}

function normalizeToolBreakdown(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const toCount = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  };
  return {
    read: toCount(src.read),
    write: toCount(src.write),
    other: toCount(src.other),
  };
}

function normalizeUsage(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const n = Number(src.contextTokens);
  return {
    ...src,
    contextTokens: Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0,
  };
}

function normalizeLiveActivity(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const phase = typeof raw.phase === 'string' && raw.phase ? raw.phase : 'starting';
  const toolName = typeof raw.toolName === 'string' && raw.toolName ? raw.toolName : null;
  const target = typeof raw.target === 'string' ? raw.target : '';
  const argBytesRaw = Number(raw.argBytes);
  const argBytes = Number.isFinite(argBytesRaw) && argBytesRaw > 0 ? Math.trunc(argBytesRaw) : 0;
  const lastActivityRaw = Number(raw.lastActivityAt);
  const lastActivityAt = Number.isFinite(lastActivityRaw) && lastActivityRaw > 0 ? lastActivityRaw : null;
  return { phase, toolName, target, argBytes, lastActivityAt };
}

function formatCompactCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatByteSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0B';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)}MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${Math.round(n)}B`;
}

function formatRecentToolSteps(events) {
  if (!Array.isArray(events) || events.length === 0) return '';
  const steps = [];
  for (let i = events.length - 1; i >= 0 && steps.length < 3; i--) {
    const ev = events[i];
    if (!ev || (ev.type !== 'tool' && ev.kind !== 'tool')) continue;
    const name = String(ev.title || ev.toolName || ev.name || 'tool').trim() || 'tool';
    const rawTarget = ev.target || ev.filePath || ev.command || ev.text || '';
    const target = String(rawTarget).replace(/\s+/g, ' ').trim();
    const clipped = target.length > 40 ? `${target.slice(0, 39)}…` : target;
    steps.push(clipped ? `${name} ${clipped}` : name);
  }
  return steps.reverse().join(', ');
}

export function formatRunningWaitLine(id, run, now = Date.now()) {
  const rec = run && typeof run === 'object' ? run : {};
  const status = typeof rec.status === 'string' && rec.status ? rec.status : 'running';
  const startedAt =
    typeof rec.startedAt === 'number' && Number.isFinite(rec.startedAt) && rec.startedAt > 0
      ? rec.startedAt
      : typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) && rec.createdAt > 0
        ? rec.createdAt
        : now;
  const elapsedSec = Math.max(0, Math.round((now - startedAt) / 1000));
  const toolCountRaw = Number(rec.toolCount);
  const toolCount = Number.isFinite(toolCountRaw) && toolCountRaw > 0 ? Math.trunc(toolCountRaw) : 0;
  const breakdown = normalizeToolBreakdown(rec.toolBreakdown);
  let toolsPart = 'tools=0';
  if (toolCount > 0) {
    const parts = [];
    if (breakdown.read > 0) parts.push(`read:${breakdown.read}`);
    if (breakdown.write > 0) parts.push(`write:${breakdown.write}`);
    if (breakdown.other > 0) parts.push(`other:${breakdown.other}`);
    toolsPart = parts.length > 0 ? `tools=${toolCount} (${parts.join(', ')})` : `tools=${toolCount}`;
  }

  const fields = [`${elapsedSec}s`, toolsPart];
  const contextTokens = Number(rec.usage?.contextTokens);
  if (Number.isFinite(contextTokens) && contextTokens > 0) {
    fields.push(`ctx=${formatCompactCount(contextTokens)}`);
  }

  const live = normalizeLiveActivity(rec.liveActivity);
  if (live) {
    if (live.phase === 'writing_tool_args') {
      const detail = [live.toolName, live.target].filter(Boolean).join(' ');
      const bytes = formatByteSize(live.argBytes);
      fields.push(`phase=writing_tool_args(${detail ? `${detail}, ${bytes}` : bytes})`);
    } else if (live.phase === 'running_tool') {
      const detail = [live.toolName, live.target].filter(Boolean).join(' ') || 'tool';
      fields.push(`phase=running_tool(${detail})`);
    } else {
      fields.push(`phase=${live.phase}`);
    }
    if (typeof live.lastActivityAt === 'number' && Number.isFinite(live.lastActivityAt)) {
      const agoSec = Math.max(0, Math.round((now - live.lastActivityAt) / 1000));
      fields.push(`last_activity=${agoSec}s ago`);
    }
  }

  const recent = formatRecentToolSteps(rec.events);
  if (recent) fields.push(`recent=[${recent}]`);

  return `[${id}] still ${status} (${fields.join(', ')})`;
}

export function isSafeRunId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9._-]+$/.test(id);
}

export class RunStore {
  constructor(ompAgentDir = getOmpAgentDir()) {
    this.dir =
      process.env.OMP_BRIDGE_RUNS_DIR && process.env.OMP_BRIDGE_RUNS_DIR.trim()
        ? path.resolve(process.env.OMP_BRIDGE_RUNS_DIR.trim())
        : path.join(ompAgentDir, 'agy-omp-bridge-runs');
    this.indexPath = path.join(this.dir, 'index.json');
    this.runs = new Map();
    this.events = new Map();
    this.revs = new Map();
    this.prunedAtRevs = new Map();
    this._seq = 0;
    this._load();
  }

  _nextEventId() {
    this._seq += 1;
    return `e${Date.now().toString(36)}_${this._seq}`;
  }

  isSafeRunId(id) {
    return isSafeRunId(id);
  }

  getResultPath(runId) {
    if (!isSafeRunId(runId)) return null;
    return path.join(this.dir, `${runId}.result.json`);
  }

  writeResult(runId, payload) {
    const resultPath = this.getResultPath(runId);
    if (!resultPath) return false;
    const tmpPath = `${resultPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      renameSync(tmpPath, resultPath);
      return true;
    } catch {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        /* ignore */
      }
      return false;
    }
  }

  removeResult(runId) {
    const resultPath = this.getResultPath(runId);
    if (!resultPath || !existsSync(resultPath)) return;
    try {
      rmSync(resultPath, { force: true });
    } catch {
      /* ignore */
    }
  }

  _load() {
    if (!existsSync(this.indexPath)) return;
    try {
      const list = JSON.parse(readFileSync(this.indexPath, 'utf8'));
      if (!Array.isArray(list)) return;
      for (const item of list.slice(0, MAX_RUNS)) {
        if (!item?.id) continue;
        // Mark any previously running entries as interrupted after restart
        if (item.status === 'running' || item.status === 'queued') {
          item.status = 'interrupted';
          item.endedAt = item.endedAt || Date.now();
          const resultPath = this.getResultPath(item.id);
          if (resultPath && !existsSync(resultPath)) {
            const endedAt = item.endedAt;
            const startedAt =
              typeof item.startedAt === 'number' && Number.isFinite(item.startedAt)
                ? item.startedAt
                : typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
                  ? item.createdAt
                  : endedAt;
            const durationSec = (Math.max(0, endedAt - startedAt) / 1000).toFixed(1);
            const header = [
              'status=interrupted',
              item.model ? `model=${item.model}` : null,
              `duration=${durationSec}s`,
              item.toolCount ? `tools=${item.toolCount}` : null,
            ]
              .filter(Boolean)
              .join(' | ');
            this.writeResult(item.id, {
              runId: item.id,
              label: item.label || null,
              ok: false,
              status: 'interrupted',
              formattedText: `${header}\nERROR: Interrupted by MCP server restart.`,
              finishedAt: endedAt,
            });
          }
        }
        if (item.ttftMs === undefined) item.ttftMs = null;
        if (item.tokPerSec === undefined) item.tokPerSec = null;
        if (item.diffAdded === undefined) item.diffAdded = 0;
        if (item.diffRemoved === undefined) item.diffRemoved = 0;
        if (item.title === undefined) item.title = null;
        if (item.liveActivity === undefined) item.liveActivity = null;
        item.toolBreakdown = normalizeToolBreakdown(item.toolBreakdown);
        item.usage = normalizeUsage(item.usage);
        this.runs.set(item.id, item);
        this.revs.set(item.id, 1);
        this.prunedAtRevs.set(item.id, 0);
      }
    } catch {
      /* ignore corrupt index */
    }
  }

  _persistIndex() {
    try {
      mkdirSync(this.dir, { recursive: true });
      const ordered = this.list(MAX_RUNS);
      writeFileSync(this.indexPath, JSON.stringify(ordered, null, 2), 'utf8');
    } catch {
      /* ignore disk errors */
    }
  }

  _persistEvents(runId) {
    try {
      mkdirSync(this.dir, { recursive: true });
      const evs = this.events.get(runId) || [];
      writeFileSync(path.join(this.dir, `${runId}.json`), JSON.stringify(evs), 'utf8');
    } catch {
      /* ignore */
    }
  }

  _getRev(runId) {
    const rev = this.revs.get(runId);
    return typeof rev === 'number' && Number.isFinite(rev) ? rev : 1;
  }

  _bumpRev(runId) {
    const next = this._getRev(runId) + 1;
    this.revs.set(runId, next);
    return next;
  }

  _trimEvents(runId, list, curRev) {
    if (list.length <= MAX_EVENTS_PER_RUN) return;
    while (list.length > MAX_EVENTS_PER_RUN) list.shift();
    this.prunedAtRevs.set(runId, curRev);
  }

  create(meta) {
    const now = Date.now();
    const taskText = clip(meta.task || '', 4000);
    const rec = {
      id: meta.id,
      source: meta.source || 'omp_run',
      status: meta.status || 'queued',
      task: taskText,
      title: meta.title || null,
      cwd: meta.cwd || '',
      model: meta.model || '',
      requestedModel: meta.requestedModel !== undefined ? meta.requestedModel || '' : meta.model || '',
      fallback: Boolean(meta.fallback),
      thinking: meta.thinking || '',
      permissionMode: meta.permissionMode || 'read-only',
      sessionId: meta.sessionId || null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      endedAt: null,
      durationMs: null,
      turnCount: 1,
      answer: '',
      error: null,
      usage: { contextTokens: 0 },
      costUsd: null,
      toolCount: 0,
      toolBreakdown: { read: 0, write: 0, other: 0 },
      liveActivity: null,
      ttftMs: null,
      tokPerSec: null,
      diffAdded: 0,
      diffRemoved: 0,
    };
    this.runs.set(rec.id, rec);
    this.revs.set(rec.id, 1);
    this.prunedAtRevs.set(rec.id, 0);
    this.events.set(rec.id, [
      { id: this._nextEventId(), ts: now, kind: 'user', title: '', text: taskText, rev: 1 },
    ]);
    this._prune();
    this._persistIndex();
    return rec;
  }

  findBySessionId(sessionId) {
    if (!sessionId) return null;
    let best = null;
    for (const rec of this.runs.values()) {
      if (rec.sessionId === sessionId) {
        if (!best || (rec.updatedAt || rec.createdAt || 0) > (best.updatedAt || best.createdAt || 0)) {
          best = rec;
        }
      }
    }
    return best;
  }

  beginTurn(runId, meta) {
    const rec = this.runs.get(runId);
    if (!rec) return null;
    this.removeResult(runId);
    const now = Date.now();
    const taskText = clip(meta.task || '', 4000);

    // Ensure existing events are loaded from disk before appending
    const detail = this.getDetail(runId);
    const list = detail ? detail.events : [];
    const curRev = this._bumpRev(runId);
    if (list.length === 0 || list[0].kind !== 'user') {
      list.unshift({
        id: this._nextEventId(),
        ts: rec.createdAt || now,
        kind: 'user',
        title: '',
        text: rec.task || '',
        rev: curRev,
      });
    }
    list.push({ id: this._nextEventId(), ts: now, kind: 'user', title: '', text: taskText, rev: curRev });
    this._trimEvents(runId, list, curRev);
    this.events.set(runId, list);

    rec.status = meta.status || 'queued';
    rec.updatedAt = now;
    rec.startedAt = null;
    rec.endedAt = null;
    rec.error = null;
    rec.ttftMs = null;
    rec.tokPerSec = null;
    rec.diffAdded = 0;
    rec.diffRemoved = 0;
    rec.toolBreakdown = { read: 0, write: 0, other: 0 };
    rec.liveActivity = null;
    rec.usage = { contextTokens: 0 };
    rec.turnCount = (rec.turnCount || 1) + 1;
    if (meta.model) rec.model = meta.model;
    if (meta.requestedModel !== undefined) rec.requestedModel = meta.requestedModel || '';
    else if (meta.model) rec.requestedModel = meta.model;
    rec.fallback = false;
    if (meta.thinking) rec.thinking = meta.thinking;
    if (meta.permissionMode) rec.permissionMode = meta.permissionMode;

    this._persistEvents(runId);
    this._persistIndex();
    return rec;
  }

  update(runId, patch, opts = {}) {
    const rec = this.runs.get(runId);
    if (!rec) return null;
    Object.assign(rec, patch);
    rec.updatedAt = Date.now();
    if (patch.answer !== undefined) rec.answer = clip(patch.answer, MAX_TEXT_PREVIEW);
    if (patch.error !== undefined && patch.error !== null) rec.error = clip(patch.error, 4000);
    this._bumpRev(runId);
    if (opts.persist !== false) this._persistIndex();
    return rec;
  }

  appendEvent(runId, ev) {
    let list = this.events.get(runId);
    if (!list) {
      list = [];
      this.events.set(runId, list);
    }

    const now = Date.now();
    const kind = ev.kind || (ev.type === 'tool' ? 'tool' : 'info');
    const contentIndex =
      ev.contentIndex !== undefined && ev.contentIndex !== null ? ev.contentIndex : undefined;

    if (kind === 'thinking_start') {
      let target = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const it = list[i];
        if (it.kind !== 'thinking') continue;
        if (it.done) break;
        if (contentIndex === undefined || it.contentIndex === undefined || it.contentIndex === contentIndex) {
          target = it;
        }
        break;
      }
      const isNew = !target;
      if (!target) {
        target = {
          id: this._nextEventId(),
          ts: now,
          kind: 'thinking',
          title: '',
          text: '',
          done: false,
        };
        if (contentIndex !== undefined) target.contentIndex = contentIndex;
      }
      target.startedAt =
        typeof ev.startedAt === 'number' && Number.isFinite(ev.startedAt)
          ? ev.startedAt
          : typeof target.startedAt === 'number'
            ? target.startedAt
            : now;
      target.done = false;
      if (contentIndex !== undefined) target.contentIndex = contentIndex;
      const curRev = this._bumpRev(runId);
      target.rev = curRev;
      if (isNew) {
        list.push(target);
        this._trimEvents(runId, list, curRev);
      }
      return;
    }

    if (kind === 'thinking') {
      const deltaText = ev.text ? clip(ev.text, MAX_EVENT_TEXT) : '';
      let target = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const it = list[i];
        if (it.kind !== 'thinking') continue;
        if (
          !it.done &&
          (contentIndex === undefined || it.contentIndex === undefined || it.contentIndex === contentIndex)
        ) {
          target = it;
        }
        break;
      }
      const curRev = this._bumpRev(runId);
      if (target) {
        target.text = clip((target.text || '') + deltaText, MAX_EVENT_TEXT);
        target.ts = now;
        if (typeof target.startedAt !== 'number') {
          target.startedAt =
            typeof ev.startedAt === 'number' && Number.isFinite(ev.startedAt) ? ev.startedAt : now;
        }
        if (contentIndex !== undefined && target.contentIndex === undefined) {
          target.contentIndex = contentIndex;
        }
        target.rev = curRev;
      } else {
        const item = {
          id: this._nextEventId(),
          ts: now,
          kind: 'thinking',
          title: '',
          text: deltaText,
          startedAt:
            typeof ev.startedAt === 'number' && Number.isFinite(ev.startedAt) ? ev.startedAt : now,
          done: false,
          rev: curRev,
        };
        if (contentIndex !== undefined) item.contentIndex = contentIndex;
        list.push(item);
        this._trimEvents(runId, list, curRev);
      }
      return;
    }

    if (kind === 'thinking_end') {
      let target = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const it = list[i];
        if (it.kind !== 'thinking') continue;
        if (contentIndex !== undefined && it.contentIndex !== undefined && it.contentIndex !== contentIndex) {
          continue;
        }
        target = it;
        break;
      }
      const durationMs =
        typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)
          ? Math.max(0, ev.durationMs)
          : undefined;
      const curRev = this._bumpRev(runId);
      if (target) {
        target.done = true;
        if (durationMs !== undefined) {
          target.durationMs = durationMs;
          if (typeof target.startedAt !== 'number') target.startedAt = Math.max(0, now - durationMs);
        }
        target.rev = curRev;
      } else {
        const item = {
          id: this._nextEventId(),
          ts: now,
          kind: 'thinking',
          title: '',
          text: ev.text ? clip(ev.text, MAX_EVENT_TEXT) : '',
          done: true,
          rev: curRev,
        };
        if (contentIndex !== undefined) item.contentIndex = contentIndex;
        if (durationMs !== undefined) {
          item.durationMs = durationMs;
          item.startedAt = Math.max(0, now - durationMs);
        }
        list.push(item);
        this._trimEvents(runId, list, curRev);
      }
      return;
    }

    if (kind === 'tool') {
      const callId =
        ev.callId !== undefined && ev.callId !== null && ev.callId !== '' ? String(ev.callId) : null;
      const evTitle = typeof ev.title === 'string' ? ev.title : '';
      let existing = null;
      // 当前轮（最后一个 turn_start 之后）优先按 callId 精确匹配
      if (callId) {
        for (let i = list.length - 1; i >= 0; i--) {
          const it = list[i];
          if (it.kind === 'turn_start') break;
          if (it.kind === 'tool' && it.callId === callId) {
            existing = it;
            break;
          }
        }
      }
      // 匿名事件或晚补 callId：回退匹配当前轮最新的匿名 generating/running tool
      if (!existing) {
        for (let i = list.length - 1; i >= 0; i--) {
          const it = list[i];
          if (it.kind === 'turn_start') break;
          if (
            it.kind === 'tool' &&
            !it.callId &&
            (it.status === 'generating' || it.status === 'running') &&
            (it.title === 'tool' || !evTitle || it.title === evTitle)
          ) {
            existing = it;
            break;
          }
        }
      }
      const metadataFields = ['toolKind', 'filePath', 'firstLine', 'command', 'intent', 'startedAt'];
      const curRev = this._bumpRev(runId);
      if (existing) {
        if (!existing.callId && callId) existing.callId = callId;
        if (typeof ev.status === 'string' && ev.status) existing.status = ev.status;
        if (
          evTitle &&
          evTitle !== 'tool' &&
          (!existing.title ||
            existing.title === 'tool' ||
            evTitle.length > existing.title.length)
        ) {
          existing.title = clip(evTitle, 200);
        }
        if (ev.target !== undefined && ev.target !== null && ev.target !== '') {
          existing.target = clip(String(ev.target), 4000);
        }
        if (typeof ev.argBytes === 'number' && Number.isFinite(ev.argBytes)) {
          const nextBytes = Math.max(0, Math.trunc(ev.argBytes));
          const prevBytes = Number.isFinite(existing.argBytes) ? existing.argBytes : 0;
          existing.argBytes = Math.max(prevBytes, nextBytes);
        }
        if (ev.status === 'generating') {
          if (typeof ev.argPreview === 'string' && ev.argPreview.length > 0) {
            existing.argPreview = clip(ev.argPreview, MAX_TOOL_ARG_PREVIEW);
          }
        } else if (ev.status === 'done' || ev.status === 'error') {
          delete existing.argPreview;
        }
        if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)) {
          existing.durationMs = Math.max(0, ev.durationMs);
        }
        if (ev.summary !== undefined && ev.summary !== null && ev.summary !== '') {
          existing.summary = clip(String(ev.summary), 4000);
        }
        if (typeof ev.diff === 'string' && ev.diff) {
          existing.diff = clip(ev.diff, MAX_TOOL_DIFF_TEXT);
        }
        if (ev.text && (!existing.text || ev.text.length >= existing.text.length)) {
          existing.text = clip(ev.text, MAX_EVENT_TEXT);
        }
        if (ev.input && (!existing.input || ev.input.length >= existing.input.length)) {
          existing.input = clip(ev.input, 4000);
        }
        for (const field of metadataFields) {
          const value = ev[field];
          if (value === undefined || value === null || value === '') continue;
          if (field === 'startedAt') {
            if (typeof existing.startedAt !== 'number' || value < existing.startedAt) {
              existing.startedAt = value;
            }
          } else if (existing[field] === undefined || existing[field] === null || existing[field] === '') {
            existing[field] = value;
          }
        }
        existing.rev = curRev;
        return;
      }
      const item = {
        id: this._nextEventId(),
        ts:
          typeof ev.ts === 'number' && Number.isFinite(ev.ts)
            ? ev.ts
            : typeof ev.startedAt === 'number' && Number.isFinite(ev.startedAt)
              ? ev.startedAt
              : now,
        kind: 'tool',
        title: ev.title ? clip(ev.title, 200) : '',
        text: ev.text ? clip(ev.text, MAX_EVENT_TEXT) : '',
        status: ev.status || 'running',
        rev: curRev,
      };
      if (callId) item.callId = callId;
      if (ev.input) item.input = clip(ev.input, 4000);
      if (ev.target !== undefined && ev.target !== null && ev.target !== '') {
        item.target = clip(String(ev.target), 4000);
      }
      if (typeof ev.argBytes === 'number' && Number.isFinite(ev.argBytes)) {
        item.argBytes = Math.max(0, Math.trunc(ev.argBytes));
      }
      if (ev.status === 'generating' && typeof ev.argPreview === 'string' && ev.argPreview) {
        item.argPreview = clip(ev.argPreview, MAX_TOOL_ARG_PREVIEW);
      }
      if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)) {
        item.durationMs = Math.max(0, ev.durationMs);
      }
      if (ev.summary !== undefined && ev.summary !== null && ev.summary !== '') {
        item.summary = clip(String(ev.summary), 4000);
      }
      if (typeof ev.diff === 'string' && ev.diff) item.diff = clip(ev.diff, MAX_TOOL_DIFF_TEXT);
      for (const field of metadataFields) {
        const value = ev[field];
        if (value !== undefined && value !== null && value !== '') item[field] = value;
      }
      list.push(item);
      this._trimEvents(runId, list, curRev);
      return;
    }

    if (kind === 'tool_result' || kind === 'tool_error') {
      const resultText = ev.text ? clip(ev.text, MAX_TOOL_RESULT_TEXT) : '';
      const callId =
        ev.callId !== undefined && ev.callId !== null && ev.callId !== '' ? String(ev.callId) : null;
      let target = null;
      if (callId) {
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].kind === 'tool' && list[i].callId === callId) {
            target = list[i];
            break;
          }
        }
      }
      if (!target) {
        for (let i = list.length - 1; i >= 0; i--) {
          if (
            list[i].kind === 'tool' &&
            list[i].result === undefined &&
            (!ev.title || list[i].title === ev.title)
          ) {
            target = list[i];
            break;
          }
        }
      }
      if (target) {
        delete target.argPreview;
        const isError = kind === 'tool_error';
        const hasResult = target.result !== undefined;
        if (typeof ev.diff === 'string' && ev.diff && !target.diff) {
          target.diff = clip(ev.diff, MAX_TOOL_DIFF_TEXT);
        }
        if (!hasResult) {
          target.result = resultText;
          target.isError = isError;
          target.status = isError ? 'error' : 'done';
          if (!target.startedAt && typeof target.ts === 'number') target.startedAt = target.ts;
          target.ts = now;
          target.endedAt = now;
          if (!target.title && ev.title) target.title = clip(ev.title, 200);
          if (ev.toolKind && !target.toolKind) target.toolKind = ev.toolKind;
          if (typeof ev.added === 'number' && Number.isFinite(ev.added)) target.added = ev.added;
          if (typeof ev.removed === 'number' && Number.isFinite(ev.removed)) target.removed = ev.removed;
          if (ev.filePath) target.filePath = ev.filePath;
          if (ev.firstLine !== undefined && ev.firstLine !== null) target.firstLine = ev.firstLine;
          if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)) {
            target.durationMs = ev.durationMs;
          }
        } else {
          // 幂等：不覆盖已记录的结果/状态，仅补全缺失的元数据
          if (!target.title && ev.title) target.title = clip(ev.title, 200);
          if (ev.toolKind && !target.toolKind) target.toolKind = ev.toolKind;
          if (typeof ev.added === 'number' && Number.isFinite(ev.added) && target.added === undefined) {
            target.added = ev.added;
          }
          if (typeof ev.removed === 'number' && Number.isFinite(ev.removed) && target.removed === undefined) {
            target.removed = ev.removed;
          }
          if (ev.filePath && !target.filePath) target.filePath = ev.filePath;
          if (
            ev.firstLine !== undefined &&
            ev.firstLine !== null &&
            (target.firstLine === undefined || target.firstLine === null)
          ) {
            target.firstLine = ev.firstLine;
          }
          if (
            typeof ev.durationMs === 'number' &&
            Number.isFinite(ev.durationMs) &&
            (target.durationMs === undefined || target.durationMs === null)
          ) {
            target.durationMs = ev.durationMs;
          }
        }
        const curRev = this._bumpRev(runId);
        target.rev = curRev;
        return;
      }
    }

    if (kind === 'steer') {
      const curRev = this._bumpRev(runId);
      const item = {
        id: this._nextEventId(),
        ts: now,
        kind: 'steer',
        title: 'Steer',
        text: clip(ev.text ?? '', MAX_EVENT_TEXT),
        rev: curRev,
      };
      list.push(item);
      this._trimEvents(runId, list, curRev);
      return;
    }

    if (kind === 'btw') {
      const recordId =
        ev.recordId !== undefined && ev.recordId !== null && ev.recordId !== ''
          ? String(ev.recordId)
          : null;
      let target = null;
      if (recordId !== null) {
        for (let i = list.length - 1; i >= 0; i--) {
          const it = list[i];
          if (it.kind === 'btw' && it.recordId !== undefined && String(it.recordId) === recordId) {
            target = it;
            break;
          }
        }
      }

      const curRev = this._bumpRev(runId);
      const status =
        typeof ev.status === 'string' && ev.status ? ev.status : target?.status || 'running';
      const question =
        ev.question !== undefined ? clip(ev.question ?? '', MAX_EVENT_TEXT) : target?.question || '';
      let answer;
      if (typeof ev.answer === 'string' && ev.answer.length > 0) {
        answer = clip(ev.answer, MAX_EVENT_TEXT);
      } else if (typeof ev.delta === 'string') {
        answer = clip((target?.answer || '') + ev.delta, MAX_EVENT_TEXT);
      } else if (typeof ev.answer === 'string') {
        answer = clip(ev.answer, MAX_EVENT_TEXT);
      } else {
        answer = target?.answer || '';
      }
      let nextError;
      if (ev.error !== undefined) {
        nextError = ev.error === null || ev.error === '' ? null : clip(ev.error, 4000);
      } else {
        nextError = target?.error ?? null;
      }
      const followUps =
        ev.followUps !== undefined ? normalizeBtwFollowUps(ev.followUps, now) : target?.followUps || [];
      const updatedAt =
        typeof ev.updatedAt === 'number' && Number.isFinite(ev.updatedAt) ? ev.updatedAt : now;

      if (target) {
        target.question = question;
        target.answer = answer;
        target.status = status;
        target.error = nextError;
        target.followUps = followUps;
        target.updatedAt = updatedAt;
        target.rev = curRev;
      } else {
        target = {
          id: this._nextEventId(),
          ts: now,
          kind: 'btw',
          recordId,
          question,
          answer,
          status,
          error: nextError,
          followUps,
          updatedAt,
          rev: curRev,
        };
        list.push(target);
        this._trimEvents(runId, list, curRev);
      }
      if (BTW_TERMINAL_STATUSES.has(status)) this.flushEvents(runId);
      return;
    }

    const curRev = this._bumpRev(runId);
    const item = {
      id: this._nextEventId(),
      ts: now,
      kind,
      title: ev.title ? clip(ev.title, 200) : kind === 'retry' ? 'Retry' : kind === 'model' ? 'Model' : '',
      text: ev.text ? clip(ev.text, MAX_EVENT_TEXT) : '',
      rev: curRev,
    };
    if (ev.callId !== undefined && ev.callId !== null && ev.callId !== '') item.callId = String(ev.callId);
    if (ev.input) item.input = clip(ev.input, 4000);
    if (kind === 'tool') item.status = ev.status || 'running';
    if (kind === 'retry') {
      if (ev.status !== undefined) item.status = ev.status;
      if (ev.attempt !== undefined) item.attempt = ev.attempt;
      if (ev.maxAttempts !== undefined) item.maxAttempts = ev.maxAttempts;
      if (ev.delayMs !== undefined) item.delayMs = ev.delayMs;
    }
    if (kind === 'model') {
      if (ev.from !== undefined) item.from = ev.from;
      if (ev.to !== undefined) item.to = ev.to;
      if (ev.reason !== undefined) item.reason = ev.reason;
      item.fallback = Boolean(ev.fallback);
    }
    if (kind === 'tool_result' || kind === 'tool_error') {
      item.isError = ev.isError !== undefined ? Boolean(ev.isError) : kind === 'tool_error';
      item.status = ev.status !== undefined ? ev.status : kind === 'tool_error' ? 'error' : 'done';
      if (ev.toolKind !== undefined) item.toolKind = ev.toolKind;
      if (ev.filePath !== undefined) item.filePath = ev.filePath;
      if (ev.firstLine !== undefined) item.firstLine = ev.firstLine;
      if (ev.added !== undefined) item.added = ev.added;
      if (ev.removed !== undefined) item.removed = ev.removed;
      if (ev.durationMs !== undefined) item.durationMs = ev.durationMs;
      if (typeof ev.diff === 'string' && ev.diff) item.diff = clip(ev.diff, MAX_TOOL_DIFF_TEXT);
    }
    if (kind === 'tool') {
      for (const field of ['toolKind', 'filePath', 'firstLine', 'command', 'intent', 'startedAt']) {
        if (ev[field] !== undefined && ev[field] !== null && ev[field] !== '') item[field] = ev[field];
      }
    }

    const last = list[list.length - 1];
    if (last && kind === 'text' && last.kind === 'text') {
      last.text = clip(last.text + item.text, MAX_EVENT_TEXT);
      last.ts = item.ts;
      last.rev = curRev;
    } else {
      list.push(item);
      this._trimEvents(runId, list, curRev);
    }
  }

  flushEvents(runId) {
    this._persistEvents(runId);
  }

  getListItem(runId) {
    const rec = this.runs.get(runId);
    if (!rec) return null;
    return {
      ...rec,
      liveActivity: normalizeLiveActivity(rec.liveActivity),
      toolBreakdown: normalizeToolBreakdown(rec.toolBreakdown),
      usage: normalizeUsage(rec.usage),
    };
  }

  list(limit = 40) {
    return [...this.runs.values()]
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .slice(0, limit)
      .map((rec) => this.getListItem(rec.id));
  }

  getDetail(runId, opts = {}) {
    const rec = this.runs.get(runId);
    if (!rec) return null;
    let evs = this.events.get(runId);
    if (!evs) {
      const p = path.join(this.dir, `${runId}.json`);
      if (existsSync(p)) {
        try {
          evs = JSON.parse(readFileSync(p, 'utf8'));
          if (!Array.isArray(evs)) evs = [];
          for (const ev of evs) {
            if (ev && !(typeof ev.rev === 'number' && Number.isFinite(ev.rev))) ev.rev = 1;
          }
          this.events.set(runId, evs);
        } catch {
          evs = [];
        }
      } else {
        evs = [];
      }
    }
    if (!this.revs.has(runId)) this.revs.set(runId, 1);
    if (!this.prunedAtRevs.has(runId)) this.prunedAtRevs.set(runId, 0);
    const curRev = this.revs.get(runId);
    const prunedAtRev = this.prunedAtRevs.get(runId);
    const since =
      typeof opts?.sinceRev === 'number' && Number.isFinite(opts.sinceRev) && opts.sinceRev >= 0
        ? Math.floor(opts.sinceRev)
        : null;

    if (since !== null && since === curRev && prunedAtRev <= since) {
      return { mode: 'unchanged', rev: curRev, unchanged: true, runId };
    }
    if (since !== null && since > 0 && since < curRev && prunedAtRev <= since) {
      const changedEvents = evs.filter((e) => (e.rev || 0) > since);
      return {
        mode: 'delta',
        rev: curRev,
        unchanged: false,
        run: this.getListItem(runId),
        events: changedEvents,
        totalEvents: evs.length,
      };
    }
    return {
      mode: 'full',
      rev: curRev,
      unchanged: false,
      run: this.getListItem(runId),
      events: [...evs],
      totalEvents: evs.length,
    };
  }

  clearFinished() {
    for (const [id, rec] of this.runs.entries()) {
      if (rec.status === 'running' || rec.status === 'queued') continue;
      this.runs.delete(id);
      this.events.delete(id);
      this.revs.delete(id);
      this.prunedAtRevs.delete(id);
      this.removeResult(id);
      const p = path.join(this.dir, `${id}.json`);
      if (existsSync(p)) rmSync(p, { force: true });
    }
    this._persistIndex();
  }

  _prune() {
    const ordered = this.list(MAX_RUNS + 50);
    if (ordered.length <= MAX_RUNS) return;
    for (const old of ordered.slice(MAX_RUNS)) {
      if (old.status === 'running' || old.status === 'queued') continue;
      this.runs.delete(old.id);
      this.events.delete(old.id);
      this.revs.delete(old.id);
      this.prunedAtRevs.delete(old.id);
      this.removeResult(old.id);
      const p = path.join(this.dir, `${old.id}.json`);
      if (existsSync(p)) rmSync(p, { force: true });
    }
  }
}
