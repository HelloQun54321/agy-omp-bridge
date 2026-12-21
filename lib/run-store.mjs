// Persistent run store (~/.omp/agent/agy-omp-bridge-runs/) for live sidebar streaming & history.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getOmpAgentDir } from './constants.mjs';

const MAX_RUNS = 60;
const MAX_EVENTS_PER_RUN = 400;
const MAX_TEXT_PREVIEW = 128 * 1024;
const MAX_EVENT_TEXT = 128 * 1024;
const MAX_TOOL_RESULT_TEXT = 16 * 1024;

function clip(s, max = MAX_TEXT_PREVIEW) {
  const text = String(s ?? '');
  return text.length <= max ? text : text.slice(0, max) + '…';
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
    this._seq = 0;
    this._load();
  }

  _nextEventId() {
    this._seq += 1;
    return `e${Date.now().toString(36)}_${this._seq}`;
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
        }
        this.runs.set(item.id, item);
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

  create(meta) {
    const now = Date.now();
    const taskText = clip(meta.task || '', 4000);
    const rec = {
      id: meta.id,
      source: meta.source || 'omp_run',
      status: meta.status || 'queued',
      task: taskText,
      cwd: meta.cwd || '',
      model: meta.model || '',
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
      usage: null,
      costUsd: null,
      toolCount: 0,
    };
    this.runs.set(rec.id, rec);
    this.events.set(rec.id, [
      { id: this._nextEventId(), ts: now, kind: 'user', title: '', text: taskText },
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
    const now = Date.now();
    const taskText = clip(meta.task || '', 4000);

    // Ensure existing events are loaded from disk before appending
    const detail = this.getDetail(runId);
    const list = detail ? detail.events : [];
    if (list.length === 0 || list[0].kind !== 'user') {
      list.unshift({ id: this._nextEventId(), ts: rec.createdAt || now, kind: 'user', title: '', text: rec.task || '' });
    }
    list.push({ id: this._nextEventId(), ts: now, kind: 'user', title: '', text: taskText });
    this.events.set(runId, list);

    rec.status = meta.status || 'queued';
    rec.updatedAt = now;
    rec.startedAt = null;
    rec.endedAt = null;
    rec.error = null;
    rec.turnCount = (rec.turnCount || 1) + 1;
    if (meta.model) rec.model = meta.model;
    if (meta.thinking) rec.thinking = meta.thinking;
    if (meta.permissionMode) rec.permissionMode = meta.permissionMode;

    this._persistEvents(runId);
    this._persistIndex();
    return rec;
  }

  update(runId, patch) {
    const rec = this.runs.get(runId);
    if (!rec) return null;
    Object.assign(rec, patch);
    rec.updatedAt = Date.now();
    if (patch.answer !== undefined) rec.answer = clip(patch.answer, MAX_TEXT_PREVIEW);
    if (patch.error !== undefined && patch.error !== null) rec.error = clip(patch.error, 4000);
    this._persistIndex();
    return rec;
  }

  appendEvent(runId, ev) {
    let list = this.events.get(runId);
    if (!list) {
      list = [];
      this.events.set(runId, list);
    }

    // Merge tool_result / tool_error directly into the matching tool event instead of emitting duplicate rows
    if (ev.kind === 'tool_result' || ev.kind === 'tool_error') {
      const resultText = ev.text ? clip(ev.text, MAX_TOOL_RESULT_TEXT) : '';
      const callId = ev.callId || null;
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
          if (list[i].kind === 'tool' && list[i].result === undefined && (!ev.title || list[i].title === ev.title)) {
            target = list[i];
            break;
          }
        }
      }
      if (target) {
        target.result = resultText;
        target.isError = ev.kind === 'tool_error';
        target.status = ev.kind === 'tool_error' ? 'error' : 'done';
        target.ts = Date.now();
        return;
      }
    }

    const item = {
      id: this._nextEventId(),
      ts: Date.now(),
      kind: ev.kind || 'info',
      title: ev.title ? clip(ev.title, 200) : '',
      text: ev.text ? clip(ev.text, MAX_EVENT_TEXT) : '',
    };
    if (ev.callId) item.callId = String(ev.callId);
    if (ev.input) item.input = clip(ev.input, 4000);
    if (item.kind === 'tool') item.status = 'running';

    // Coalesce consecutive delta events of same kind to keep log compact and streaming-friendly
    const last = list[list.length - 1];
    if (last && (item.kind === 'text' || item.kind === 'thinking') && last.kind === item.kind) {
      last.text = clip(last.text + item.text, MAX_EVENT_TEXT);
      last.ts = item.ts;
    } else {
      list.push(item);
      if (list.length > MAX_EVENTS_PER_RUN) list.shift();
    }
  }

  flushEvents(runId) {
    this._persistEvents(runId);
  }

  list(limit = 40) {
    return [...this.runs.values()]
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .slice(0, limit);
  }

  getDetail(runId) {
    const rec = this.runs.get(runId);
    if (!rec) return null;
    let evs = this.events.get(runId);
    if (!evs) {
      const p = path.join(this.dir, `${runId}.json`);
      if (existsSync(p)) {
        try {
          evs = JSON.parse(readFileSync(p, 'utf8'));
          this.events.set(runId, evs);
        } catch {
          evs = [];
        }
      } else {
        evs = [];
      }
    }
    return { run: rec, events: evs };
  }

  clearFinished() {
    for (const [id, rec] of this.runs.entries()) {
      if (rec.status === 'running' || rec.status === 'queued') continue;
      this.runs.delete(id);
      this.events.delete(id);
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
      const p = path.join(this.dir, `${old.id}.json`);
      if (existsSync(p)) rmSync(p, { force: true });
    }
  }
}
