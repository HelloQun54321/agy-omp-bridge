import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RunStore } from '../lib/run-store.mjs';

async function withTempRunStore(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-omp-test-'));
  const previous = process.env.OMP_BRIDGE_RUNS_DIR;
  delete process.env.OMP_BRIDGE_RUNS_DIR;
  try {
    return await fn(dir);
  } finally {
    if (previous === undefined) delete process.env.OMP_BRIDGE_RUNS_DIR;
    else process.env.OMP_BRIDGE_RUNS_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('RunStore: create 与 beginTurn 重置并追加 user 事件', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    const created = store.create({
      id: 'run-1',
      source: 'omp_run',
      task: 'first task',
      cwd: '/tmp/work',
      model: 'prov/a',
      thinking: 'high',
      permissionMode: 'workspace-write',
    });

    assert.equal(created.id, 'run-1');
    assert.equal(created.status, 'queued');
    assert.equal(created.turnCount, 1);
    assert.equal(created.model, 'prov/a');

    let detail = store.getDetail('run-1');
    assert.equal(detail.mode, 'full');
    assert.equal(detail.rev, 1);
    assert.equal(detail.events.length, 1);
    assert.equal(detail.events[0].kind, 'user');
    assert.equal(detail.events[0].text, 'first task');
    assert.equal(detail.events[0].rev, 1);

    store.update('run-1', {
      status: 'running',
      startedAt: 100,
      endedAt: 200,
      error: 'boom',
      ttftMs: 5,
      tokPerSec: 2,
      diffAdded: 3,
      diffRemoved: 4,
      fallback: true,
    });

    const updated = store.beginTurn('run-1', {
      task: 'second task',
      status: 'queued',
      model: 'prov/b',
      thinking: 'low',
      permissionMode: 'read-only',
    });

    assert.equal(updated.turnCount, 2);
    assert.equal(updated.status, 'queued');
    assert.equal(updated.startedAt, null);
    assert.equal(updated.endedAt, null);
    assert.equal(updated.error, null);
    assert.equal(updated.ttftMs, null);
    assert.equal(updated.tokPerSec, null);
    assert.equal(updated.diffAdded, 0);
    assert.equal(updated.diffRemoved, 0);
    assert.equal(updated.fallback, false);
    assert.equal(updated.model, 'prov/b');
    assert.equal(updated.requestedModel, 'prov/b');
    assert.equal(updated.thinking, 'low');
    assert.equal(updated.permissionMode, 'read-only');

    detail = store.getDetail('run-1');
    assert.equal(detail.mode, 'full');
    assert.equal(detail.rev, 3);
    assert.equal(detail.events.length, 2);
    assert.equal(detail.events[0].kind, 'user');
    assert.equal(detail.events[0].text, 'first task');
    assert.equal(detail.events[1].kind, 'user');
    assert.equal(detail.events[1].text, 'second task');
    assert.equal(detail.events[1].rev, 3);
    assert.equal(detail.run.turnCount, 2);
    assert.equal(existsSync(path.join(store.dir, 'run-1.json')), true);
  });
});

test('RunStore: title 初始为 null，update 持久化并递增 rev', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    const created = store.create({ id: 'run-title', task: '生成标题任务', status: 'queued' });

    assert.equal(created.title, null);
    assert.equal(store.getDetail('run-title').run.title, null);
    assert.equal(store.list(10)[0].title, null);

    const updated = store.update('run-title', { title: '修复构建错误' }, { persist: true });
    assert.equal(updated.title, '修复构建错误');
    assert.equal(store.getDetail('run-title').run.title, '修复构建错误');
    assert.equal(store.getDetail('run-title').rev, 2);
    assert.equal(store.list(10)[0].title, '修复构建错误');

    const persisted = JSON.parse(readFileSync(store.indexPath, 'utf8'));
    assert.equal(persisted[0].title, '修复构建错误');

    // 已有 title 不覆盖（调用方仅在尚无 title 时更新）
    const titleFromMeta = store.create({ id: 'run-meta', task: 'meta title', status: 'queued', title: '已有标题' });
    assert.equal(titleFromMeta.title, '已有标题');

    // 重新加载后 title 保持，历史 index.json 缺省 title 视为 null
    const reloaded = new RunStore(dir);
    assert.equal(reloaded.getDetail('run-title').run.title, '修复构建错误');
    assert.equal(reloaded.list(10).find((r) => r.id === 'run-meta').title, '已有标题');

    const legacyIndex = JSON.parse(readFileSync(store.indexPath, 'utf8')).map((r) => {
      const { title, ...rest } = r;
      return rest;
    });
    writeFileSync(store.indexPath, JSON.stringify(legacyIndex), 'utf8');
    const legacyStore = new RunStore(dir);
    assert.equal(legacyStore.getDetail('run-title').run.title, null);
    assert.equal(legacyStore.list(10).find((r) => r.id === 'run-title').title, null);
  });
});

test('RunStore: update persist:false 不写 index.json', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'persist-1', task: 'persist check', status: 'running' });

    const before = readFileSync(store.indexPath, 'utf8');
    const updated = store.update(
      'persist-1',
      { status: 'completed', answer: '', error: 'oops' },
      { persist: false },
    );

    assert.equal(updated.status, 'completed');
    assert.equal(updated.answer, '');
    assert.equal(updated.error, 'oops');
    assert.equal(readFileSync(store.indexPath, 'utf8'), before);
    assert.equal(store.getDetail('persist-1').run.status, 'completed');

    store.update('persist-1', { status: 'completed', answer: 'done' });
    assert.notEqual(readFileSync(store.indexPath, 'utf8'), before);
  });
});

test('RunStore: getDetail 增量 full/unchanged/delta 与裁剪回退', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'inc', task: 'stream test', status: 'running' });

    const full = store.getDetail('inc');
    assert.equal(full.mode, 'full');
    assert.equal(full.rev, 1);
    assert.deepEqual(store.getDetail('inc', { sinceRev: full.rev }), {
      mode: 'unchanged',
      rev: 1,
      unchanged: true,
      runId: 'inc',
    });

    store.appendEvent('inc', { kind: 'thinking_start', contentIndex: 0, startedAt: 1000 });
    const revStart = store.getDetail('inc').rev;
    assert.equal(revStart, 2);

    let delta = store.getDetail('inc', { sinceRev: 1 });
    assert.equal(delta.mode, 'delta');
    assert.equal(delta.rev, 2);
    assert.equal(delta.events.length, 1);
    assert.equal(delta.events[0].kind, 'thinking');
    assert.equal(delta.events[0].text, '');
    assert.equal(delta.events[0].done, false);
    assert.equal(delta.events[0].startedAt, 1000);
    assert.equal(delta.events[0].contentIndex, 0);

    store.appendEvent('inc', { kind: 'thinking', contentIndex: 0, text: 'Hel' });
    store.appendEvent('inc', { kind: 'thinking', contentIndex: 0, text: 'lo' });
    const revAfterDeltas = store.getDetail('inc').rev;
    assert.equal(revAfterDeltas, 4);

    delta = store.getDetail('inc', { sinceRev: revStart });
    assert.equal(delta.mode, 'delta');
    assert.equal(delta.events.length, 1);
    assert.equal(delta.events[0].text, 'Hello');
    assert.equal(delta.events[0].rev, revAfterDeltas);
    assert.equal(store.getDetail('inc', { sinceRev: revAfterDeltas }).mode, 'unchanged');

    store.appendEvent('inc', {
      kind: 'tool',
      callId: 'c1',
      title: 'edit',
      text: 'a.txt',
      toolKind: 'edit',
      filePath: 'a.txt',
      status: 'running',
      startedAt: 2000,
    });
    const revToolStart = store.getDetail('inc').rev;

    delta = store.getDetail('inc', { sinceRev: revAfterDeltas });
    assert.equal(delta.mode, 'delta');
    assert.equal(delta.events.length, 1);
    assert.equal(delta.events[0].kind, 'tool');
    assert.equal(delta.events[0].status, 'running');
    assert.equal(delta.events[0].callId, 'c1');
    assert.equal(delta.events[0].startedAt, 2000);

    store.appendEvent('inc', {
      kind: 'tool_result',
      callId: 'c1',
      title: 'edit',
      text: 'ok result',
      diff: '@@ -1 +1 @@\n-a\n+b',
      added: 1,
      removed: 1,
      toolKind: 'edit',
      filePath: 'a.txt',
      firstLine: 7,
      durationMs: 88,
    });
    const revAfterResult = store.getDetail('inc').rev;

    delta = store.getDetail('inc', { sinceRev: revToolStart });
    assert.equal(delta.mode, 'delta');
    assert.equal(delta.events.length, 1);
    const tool = delta.events[0];
    assert.equal(tool.kind, 'tool');
    assert.equal(tool.callId, 'c1');
    assert.equal(tool.title, 'edit');
    assert.equal(tool.status, 'done');
    assert.equal(tool.isError, false);
    assert.equal(tool.result, 'ok result');
    assert.equal(tool.diff, '@@ -1 +1 @@\n-a\n+b');
    assert.equal(tool.added, 1);
    assert.equal(tool.removed, 1);
    assert.equal(tool.filePath, 'a.txt');
    assert.equal(tool.firstLine, 7);
    assert.equal(tool.durationMs, 88);
    assert.equal(tool.rev, revAfterResult);
    assert.equal(store.getDetail('inc').events.filter((e) => e.kind === 'tool').length, 1);

    // 重复 tool_result 幂等：不覆盖既有结果和计数
    store.appendEvent('inc', {
      kind: 'tool_result',
      callId: 'c1',
      title: 'edit',
      text: 'SHOULD NOT OVERWRITE',
      added: 99,
      removed: 99,
      durationMs: 999,
    });
    const toolAfterDup = store.getDetail('inc').events.find((e) => e.kind === 'tool');
    assert.equal(toolAfterDup.result, 'ok result');
    assert.equal(toolAfterDup.added, 1);
    assert.equal(toolAfterDup.removed, 1);
    assert.equal(toolAfterDup.durationMs, 88);

    // 超过 400 条事件后裁剪，prunedAtRev 使旧 sinceRev 自动回退 full
    for (let i = 0; i < 410; i += 1) {
      store.appendEvent('inc', { kind: 'info', text: `bulk ${i}` });
    }
    const pruned = store.getDetail('inc', { sinceRev: 1 });
    assert.equal(pruned.mode, 'full');
    assert.equal(pruned.events.length, 400);
    assert.equal(pruned.totalEvents, 400);
    assert.equal(pruned.rev > 1, true);
    assert.equal(store.getDetail('inc', { sinceRev: pruned.rev }).mode, 'unchanged');
  });
});

test('RunStore: 缺失 rev 的历史事件文件兼容加载为 rev=1', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'legacy', task: 'legacy task', status: 'completed' });
    store.flushEvents('legacy');

    const eventPath = path.join(store.dir, 'legacy.json');
    writeFileSync(
      eventPath,
      JSON.stringify([
        { id: 'old-1', ts: 111, kind: 'user', title: '', text: 'legacy task' },
        { id: 'old-2', ts: 222, kind: 'info', title: '', text: 'no rev here' },
      ]),
      'utf8',
    );

    const reloaded = new RunStore(dir);
    const detail = reloaded.getDetail('legacy');
    assert.equal(detail.mode, 'full');
    assert.equal(detail.rev, 1);
    assert.equal(detail.events.length, 2);
    assert.equal(detail.events.every((ev) => ev.rev === 1), true);

    assert.equal(reloaded.getDetail('legacy', { sinceRev: detail.rev }).mode, 'unchanged');
    const sinceZero = reloaded.getDetail('legacy', { sinceRev: 0 });
    assert.equal(sinceZero.mode, 'full');
    assert.equal(sinceZero.events.length, 2);
  });
});

test('RunStore: clearFinished 清理已完成/失败任务并保留运行中/排队任务', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-old', task: 'old', status: 'completed' });
    store.create({ id: 'run-err', task: 'err', status: 'error' });
    store.create({ id: 'run-live', task: 'live', status: 'running' });
    store.create({ id: 'run-queue', task: 'queue', status: 'queued' });
    for (const id of ['run-old', 'run-err', 'run-live', 'run-queue']) store.flushEvents(id);

    assert.equal(existsSync(path.join(store.dir, 'run-old.json')), true);

    store.clearFinished();

    assert.equal(store.getDetail('run-old'), null);
    assert.equal(store.getDetail('run-err'), null);
    assert.ok(store.getDetail('run-live'));
    assert.ok(store.getDetail('run-queue'));
    assert.equal(existsSync(path.join(store.dir, 'run-old.json')), false);
    assert.equal(existsSync(path.join(store.dir, 'run-err.json')), false);
    assert.equal(existsSync(path.join(store.dir, 'run-live.json')), true);
    assert.equal(existsSync(path.join(store.dir, 'run-queue.json')), true);
    assert.deepEqual(store.list(10).map((r) => r.id).sort(), ['run-live', 'run-queue']);

    const reloaded = new RunStore(dir);
    assert.deepEqual(reloaded.list(10).map((r) => r.id).sort(), ['run-live', 'run-queue']);
    assert.equal(reloaded.getDetail('run-live').run.status, 'interrupted');
  });
});

test('RunStore: writeResult 原子落盘、拒绝非法 runId 且异常不崩溃', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    assert.equal(store.isSafeRunId('run_1.a-b'), true);
    assert.equal(store.isSafeRunId('../bad'), false);
    assert.equal(store.getResultPath('../bad'), null);
    assert.equal(store.writeResult('../bad', { runId: '../bad' }), false);

    const payload = {
      runId: 'run-atomic',
      label: 'task_1',
      ok: true,
      status: 'completed',
      formattedText: 'done',
      finishedAt: 123,
    };
    assert.equal(store.writeResult('run-atomic', payload), true);
    const resultPath = store.getResultPath('run-atomic');
    assert.equal(resultPath, path.join(store.dir, 'run-atomic.result.json'));
    assert.deepEqual(JSON.parse(readFileSync(resultPath, 'utf8')), payload);
    assert.equal(readdirSync(store.dir).some((name) => name.endsWith('.tmp')), false);

    store.writeResult('run-atomic', { ...payload, formattedText: 'updated', finishedAt: 456 });
    assert.deepEqual(JSON.parse(readFileSync(resultPath, 'utf8')), {
      ...payload,
      formattedText: 'updated',
      finishedAt: 456,
    });
    assert.equal(readdirSync(store.dir).some((name) => name.endsWith('.tmp')), false);

    store.removeResult('run-atomic');
    assert.equal(existsSync(resultPath), false);
    store.removeResult('run-atomic');

    const blockedDir = path.join(dir, 'not-a-directory');
    writeFileSync(blockedDir, 'blocked', 'utf8');
    const blockedStore = new RunStore(blockedDir);
    assert.equal(blockedStore.writeResult('run-blocked', { runId: 'run-blocked' }), false);
  });
});

test('RunStore: beginTurn 清除上一轮 .result.json', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-turn', task: 'first', status: 'completed' });
    const resultPath = store.getResultPath('run-turn');
    store.writeResult('run-turn', {
      runId: 'run-turn',
      label: null,
      ok: true,
      status: 'completed',
      formattedText: 'done',
      finishedAt: 1,
    });
    assert.equal(existsSync(resultPath), true);

    store.beginTurn('run-turn', { task: 'second', status: 'queued' });
    assert.equal(existsSync(resultPath), false);
  });
});

test('RunStore: clearFinished 同步清理已完成任务的 .result.json', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-done', task: 'done', status: 'completed' });
    store.create({ id: 'run-live', task: 'live', status: 'running' });
    for (const id of ['run-done', 'run-live']) {
      store.writeResult(id, {
        runId: id,
        label: null,
        ok: id === 'run-done',
        status: id === 'run-done' ? 'completed' : 'running',
        formattedText: id,
        finishedAt: 1,
      });
    }

    store.clearFinished();
    assert.equal(existsSync(store.getResultPath('run-done')), false);
    assert.equal(existsSync(store.getResultPath('run-live')), true);
  });
});

test('RunStore: _prune 清理被裁剪旧任务的 .result.json', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    const base = Date.now() - 100_000;
    for (let i = 0; i < 66; i += 1) {
      const id = `prune-${i}`;
      store.create({ id, task: `task ${i}`, status: 'completed' });
      store.runs.get(id).createdAt = base + i;
      store.runs.get(id).updatedAt = base + i;
      store.writeResult(id, {
        runId: id,
        label: null,
        ok: true,
        status: 'completed',
        formattedText: `ok ${i}`,
        finishedAt: base + i,
      });
    }

    assert.equal(store.runs.size, 60);
    for (const removed of ['prune-0', 'prune-5']) {
      assert.equal(store.runs.has(removed), false);
      assert.equal(existsSync(store.getResultPath(removed)), false);
    }
    for (const kept of ['prune-6', 'prune-65']) {
      assert.equal(store.runs.has(kept), true);
      assert.equal(existsSync(store.getResultPath(kept)), true);
    }
  });
});

test('RunStore: 重启加载将 running/queued 标记 interrupted 并补写结果文件', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-restart', task: 'restart me', status: 'running', model: 'prov/a' });
    store.update('run-restart', { startedAt: Date.now() - 5000 }, { persist: true });
    store.create({ id: 'run-queue-restart', task: 'queued me', status: 'queued', model: 'prov/b' });
    const restartPath = store.getResultPath('run-restart');
    assert.equal(existsSync(restartPath), false);

    const queuedPath = store.getResultPath('run-queue-restart');
    const existing = {
      runId: 'run-queue-restart',
      label: null,
      ok: true,
      status: 'completed',
      formattedText: 'existing',
      finishedAt: 1,
    };
    store.writeResult('run-queue-restart', existing);

    const reloaded = new RunStore(dir);
    assert.equal(reloaded.getDetail('run-restart').run.status, 'interrupted');
    assert.equal(reloaded.getDetail('run-queue-restart').run.status, 'interrupted');
    assert.equal(existsSync(restartPath), true);

    const payload = JSON.parse(readFileSync(restartPath, 'utf8'));
    assert.equal(payload.runId, 'run-restart');
    assert.equal(payload.label, null);
    assert.equal(payload.ok, false);
    assert.equal(payload.status, 'interrupted');
    assert.match(payload.formattedText, /^status=interrupted \| /);
    assert.match(payload.formattedText, /\nERROR: Interrupted by MCP server restart\.$/);
    assert.equal(typeof payload.finishedAt, 'number');

    assert.deepEqual(JSON.parse(readFileSync(queuedPath, 'utf8')), existing);
  });
});

test('RunStore: steer 事件追加并递增 rev', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-steer', task: 'main task', status: 'running' });
    store.update('run-steer', { answer: 'original answer' });
    const before = store.getDetail('run-steer').rev;

    const longText = 'a'.repeat(140000);
    store.appendEvent('run-steer', { kind: 'steer', text: longText });

    const detail = store.getDetail('run-steer');
    assert.equal(detail.rev, before + 1);
    const steer = detail.events.find((e) => e.kind === 'steer');
    assert.ok(steer);
    assert.equal(steer.title, 'Steer');
    assert.equal(steer.kind, 'steer');
    assert.equal(steer.rev, before + 1);
    assert.equal(steer.text.length, 128 * 1024 + 1);
    assert.equal(steer.text.endsWith('…'), true);
    assert.equal(typeof steer.id, 'string');
    assert.equal(typeof steer.ts, 'number');
    assert.equal(detail.run.answer, 'original answer');
  });
});

test('RunStore: btw 事件首次追加、同 recordId 原地增量更新、递增 rev 且终态落盘', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-btw', task: 'main task', status: 'running' });
    store.update('run-btw', { answer: '主答案不可污染' });
    const baseRev = store.getDetail('run-btw').rev;
    const eventPath = path.join(store.dir, 'run-btw.json');

    store.appendEvent('run-btw', {
      kind: 'btw',
      recordId: 'rec-1',
      question: '为什么？',
      answer: '',
      status: 'running',
      followUps: [],
    });

    let detail = store.getDetail('run-btw');
    const revRunning = baseRev + 1;
    assert.equal(detail.rev, revRunning);
    assert.equal(existsSync(eventPath), false);
    let btwEvents = detail.events.filter((e) => e.kind === 'btw');
    assert.equal(btwEvents.length, 1);
    const first = btwEvents[0];
    assert.equal(first.recordId, 'rec-1');
    assert.equal(first.question, '为什么？');
    assert.equal(first.answer, '');
    assert.equal(first.status, 'running');
    assert.equal(first.error, null);
    assert.deepEqual(first.followUps, []);
    assert.equal(first.rev, revRunning);
    assert.equal(detail.run.answer, '主答案不可污染');

    // 追加式 delta 且无全量 answer：原地合并，不新增第二张卡片
    store.appendEvent('run-btw', { kind: 'btw', recordId: 'rec-1', delta: '因为 ' });
    store.appendEvent('run-btw', { kind: 'btw', recordId: 'rec-1', delta: '依赖版本不匹配。' });
    detail = store.getDetail('run-btw');
    const revAfterDelta = revRunning + 2;
    assert.equal(detail.rev, revAfterDelta);
    btwEvents = detail.events.filter((e) => e.kind === 'btw');
    assert.equal(btwEvents.length, 1);
    assert.equal(btwEvents[0].answer, '因为 依赖版本不匹配。');
    assert.equal(btwEvents[0].question, '为什么？');
    assert.equal(btwEvents[0].status, 'running');
    assert.equal(btwEvents[0].rev, revAfterDelta);
    assert.equal(existsSync(eventPath), false);

    // 增量轮询只回传被原地更新的 btw 卡片（rev 提升）
    const deltaDetail = store.getDetail('run-btw', { sinceRev: revRunning });
    assert.equal(deltaDetail.mode, 'delta');
    assert.equal(deltaDetail.events.length, 1);
    assert.equal(deltaDetail.events[0].kind, 'btw');
    assert.equal(deltaDetail.events[0].answer, '因为 依赖版本不匹配。');
    assert.equal(deltaDetail.events[0].rev, revAfterDelta);

    // 全量 answer 覆盖 delta，写入 followUps，终态 complete 触发落盘
    const followUps = [
      {
        question: '还有呢？',
        answer: '补充说明',
        status: 'complete',
        error: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ];
    store.appendEvent('run-btw', {
      kind: 'btw',
      recordId: 'rec-1',
      answer: '完整回答',
      status: 'complete',
      followUps,
      updatedAt: 123456,
    });
    detail = store.getDetail('run-btw');
    const revComplete = revAfterDelta + 1;
    assert.equal(detail.rev, revComplete);
    btwEvents = detail.events.filter((e) => e.kind === 'btw');
    assert.equal(btwEvents.length, 1);
    assert.equal(btwEvents[0].answer, '完整回答');
    assert.equal(btwEvents[0].status, 'complete');
    assert.equal(btwEvents[0].updatedAt, 123456);
    assert.equal(btwEvents[0].rev, revComplete);
    assert.deepEqual(btwEvents[0].followUps, followUps);
    assert.equal(detail.run.answer, '主答案不可污染');
    assert.equal(existsSync(eventPath), true);
    const persisted = JSON.parse(readFileSync(eventPath, 'utf8'));
    const persistedBtw = persisted.filter((e) => e.kind === 'btw');
    assert.equal(persistedBtw.length, 1);
    assert.equal(persistedBtw[0].answer, '完整回答');
    assert.equal(persistedBtw[0].status, 'complete');

    // 不同 recordId 追加为新卡片；error 终态同样原地更新并落盘
    store.appendEvent('run-btw', {
      kind: 'btw',
      recordId: 'rec-2',
      question: '第二个问题',
      answer: '',
      status: 'running',
    });
    store.appendEvent('run-btw', {
      kind: 'btw',
      recordId: 'rec-2',
      status: 'error',
      error: 'provider failed',
    });
    detail = store.getDetail('run-btw');
    const allBtw = detail.events.filter((e) => e.kind === 'btw');
    assert.equal(allBtw.length, 2);
    const second = allBtw.find((e) => e.recordId === 'rec-2');
    assert.equal(second.status, 'error');
    assert.equal(second.error, 'provider failed');
    assert.equal(second.rev, detail.rev);
    assert.equal(detail.run.answer, '主答案不可污染');
    const persistedAgain = JSON.parse(readFileSync(eventPath, 'utf8'));
    assert.equal(
      persistedAgain.find((e) => e.kind === 'btw' && e.recordId === 'rec-2').status,
      'error'
    );
  });
});
