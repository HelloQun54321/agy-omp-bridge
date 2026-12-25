import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formatRunningWaitLine, RunStore } from '../lib/run-store.mjs';
import { createOmpEventProcessor } from '../lib/omp-runner.mjs';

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

test('RunStore: 同 callId 的 tool 事件 generating→running→done 原地合并且增量轮询可见', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-tool', task: 'tool task', status: 'running' });
    const baseRev = store.getDetail('run-tool').rev;

    // 仅传 type: 'tool' 也应识别为 tool 事件
    store.appendEvent('run-tool', {
      type: 'tool',
      callId: 'call-1',
      title: 'write',
      target: 'a.ts',
      status: 'generating',
      argBytes: 100,
      ts: 1000,
    });

    let detail = store.getDetail('run-tool');
    let toolEvents = detail.events.filter((e) => e.kind === 'tool');
    assert.equal(toolEvents.length, 1);
    const firstTs = toolEvents[0].ts;
    assert.equal(firstTs, 1000);
    assert.equal(toolEvents[0].status, 'generating');
    assert.equal(toolEvents[0].argBytes, 100);
    assert.equal(toolEvents[0].target, 'a.ts');
    const revAfterFirst = detail.rev;
    assert.equal(revAfterFirst, baseRev + 1);

    // 多次 argBytes 增长：原地更新，不新增事件行，保留首次 ts
    store.appendEvent('run-tool', {
      kind: 'tool',
      callId: 'call-1',
      title: 'write',
      target: 'a.ts',
      status: 'generating',
      argBytes: 500,
      ts: 2000,
    });
    store.appendEvent('run-tool', {
      kind: 'tool',
      callId: 'call-1',
      title: 'write',
      target: 'a.ts',
      status: 'generating',
      argBytes: 12698,
      ts: 3000,
    });
    detail = store.getDetail('run-tool');
    toolEvents = detail.events.filter((e) => e.kind === 'tool');
    assert.equal(toolEvents.length, 1);
    assert.equal(toolEvents[0].ts, firstTs);
    assert.equal(toolEvents[0].argBytes, 12698);
    assert.equal(toolEvents[0].status, 'generating');
    assert.equal(toolEvents[0].rev, detail.rev);

    // 增量轮询拿到更新后的 argBytes
    const deltaGenerating = store.getDetail('run-tool', { sinceRev: revAfterFirst });
    assert.equal(deltaGenerating.mode, 'delta');
    assert.equal(deltaGenerating.events.length, 1);
    assert.equal(deltaGenerating.events[0].kind, 'tool');
    assert.equal(deltaGenerating.events[0].argBytes, 12698);
    assert.equal(deltaGenerating.events[0].rev, detail.rev);

    // running：合并 status / durationMs / summary
    const revBeforeRunning = detail.rev;
    store.appendEvent('run-tool', {
      kind: 'tool',
      callId: 'call-1',
      title: 'write',
      target: 'a.ts',
      status: 'running',
      argBytes: 12698,
      durationMs: 50,
      summary: 'writing a.ts',
    });
    detail = store.getDetail('run-tool');
    toolEvents = detail.events.filter((e) => e.kind === 'tool');
    assert.equal(toolEvents.length, 1);
    assert.equal(toolEvents[0].status, 'running');
    assert.equal(toolEvents[0].durationMs, 50);
    assert.equal(toolEvents[0].summary, 'writing a.ts');
    assert.equal(toolEvents[0].ts, firstTs);
    const deltaRunning = store.getDetail('run-tool', { sinceRev: revBeforeRunning });
    assert.equal(deltaRunning.mode, 'delta');
    assert.equal(deltaRunning.events.length, 1);
    assert.equal(deltaRunning.events[0].status, 'running');

    // done：合并 status / durationMs / summary / diff
    const revBeforeDone = detail.rev;
    store.appendEvent('run-tool', {
      kind: 'tool',
      callId: 'call-1',
      title: 'write',
      target: 'a.ts',
      status: 'done',
      argBytes: 12698,
      durationMs: 120,
      summary: 'wrote a.ts',
      diff: '+line',
    });
    detail = store.getDetail('run-tool');
    toolEvents = detail.events.filter((e) => e.kind === 'tool');
    assert.equal(toolEvents.length, 1);
    assert.equal(toolEvents[0].status, 'done');
    assert.equal(toolEvents[0].durationMs, 120);
    assert.equal(toolEvents[0].summary, 'wrote a.ts');
    assert.equal(toolEvents[0].diff, '+line');
    assert.equal(toolEvents[0].ts, firstTs);
    const deltaDone = store.getDetail('run-tool', { sinceRev: revBeforeDone });
    assert.equal(deltaDone.mode, 'delta');
    assert.equal(deltaDone.events.length, 1);
    assert.equal(deltaDone.events[0].status, 'done');
    assert.equal(deltaDone.events[0].diff, '+line');

    // 不同 callId 正常追加
    store.appendEvent('run-tool', {
      kind: 'tool',
      callId: 'call-2',
      title: 'read',
      target: 'b.ts',
      status: 'running',
    });
    detail = store.getDetail('run-tool');
    assert.equal(detail.events.filter((e) => e.kind === 'tool').length, 2);
  });
});

test('RunStore: liveActivity、toolBreakdown 与 usage.contextTokens 在 create/beginTurn/getListItem/getDetail 透传', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    const created = store.create({ id: 'run-live', task: 'live task', status: 'running' });
    assert.equal(created.liveActivity, null);
    assert.deepEqual(created.toolBreakdown, { read: 0, write: 0, other: 0 });
    assert.equal(created.usage.contextTokens, 0);

    const liveActivity = {
      phase: 'writing_tool_args',
      toolName: 'write',
      target: 'a.ts',
      argBytes: 12698,
      lastActivityAt: 5000,
    };
    store.update('run-live', {
      liveActivity,
      toolBreakdown: { read: 16, write: 2, other: 0 },
      usage: { contextTokens: 48200, totalTokens: 100000 },
    });

    let item = store.getListItem('run-live');
    assert.deepEqual(item.liveActivity, liveActivity);
    assert.deepEqual(item.toolBreakdown, { read: 16, write: 2, other: 0 });
    assert.equal(item.usage.contextTokens, 48200);
    assert.equal(item.usage.totalTokens, 100000);

    let detail = store.getDetail('run-live');
    assert.deepEqual(detail.run.liveActivity, liveActivity);
    assert.deepEqual(detail.run.toolBreakdown, { read: 16, write: 2, other: 0 });
    assert.equal(detail.run.usage.contextTokens, 48200);
    assert.deepEqual(store.list(10)[0].liveActivity, liveActivity);
    assert.deepEqual(store.list(10)[0].toolBreakdown, { read: 16, write: 2, other: 0 });

    // beginTurn 重置 liveActivity / toolBreakdown / usage.contextTokens
    store.beginTurn('run-live', { task: 'next task', status: 'queued' });
    item = store.getListItem('run-live');
    assert.equal(item.liveActivity, null);
    assert.deepEqual(item.toolBreakdown, { read: 0, write: 0, other: 0 });
    assert.equal(item.usage.contextTokens, 0);
    detail = store.getDetail('run-live');
    assert.equal(detail.run.liveActivity, null);
    assert.deepEqual(detail.run.toolBreakdown, { read: 0, write: 0, other: 0 });
    assert.equal(detail.run.usage.contextTokens, 0);

    // 重启加载兼容旧 index（缺省字段补齐）
    const reloaded = new RunStore(dir);
    const reloadedItem = reloaded.getListItem('run-live');
    assert.equal(reloadedItem.liveActivity, null);
    assert.deepEqual(reloadedItem.toolBreakdown, { read: 0, write: 0, other: 0 });
    assert.equal(reloadedItem.usage.contextTokens, 0);
  });
});

test('formatRunningWaitLine: 输出工具拆分、ctx、writing_tool_args、last_activity 与 recent', () => {
  const now = 1_000_000;
  const run = {
    status: 'running',
    startedAt: now - 18_000,
    toolCount: 18,
    toolBreakdown: { read: 16, write: 2, other: 0 },
    usage: { contextTokens: 48200 },
    liveActivity: {
      phase: 'writing_tool_args',
      toolName: 'write',
      target: 'comicPageEngine.ts',
      argBytes: 12698,
      lastActivityAt: now - 2_000,
    },
    events: [
      { kind: 'tool', title: 'read', target: 'a.ts' },
      { kind: 'tool', title: 'grep', target: 'foo' },
      { kind: 'tool', title: 'write', target: 'b.ts' },
      { kind: 'text', text: 'ignored' },
    ],
  };
  const line = formatRunningWaitLine('job_1', run, now);
  assert.equal(
    line,
    '[job_1] still running (18s, tools=18 (read:16, write:2), ctx=48.2K, phase=writing_tool_args(write comicPageEngine.ts, 12.4KB), last_activity=2s ago, recent=[read a.ts, grep foo, write b.ts])'
  );
});

test('formatRunningWaitLine: tools=0、running_tool、thinking 与无 target 省略', () => {
  const now = 1_000_000;
  const base = {
    status: 'running',
    startedAt: now - 5000,
    toolCount: 0,
    toolBreakdown: { read: 0, write: 0, other: 0 },
    usage: { contextTokens: 0 },
    events: [],
  };
  assert.equal(
    formatRunningWaitLine(
      'job_0',
      {
        ...base,
        liveActivity: {
          phase: 'thinking',
          toolName: null,
          target: '',
          argBytes: 0,
          lastActivityAt: now - 1000,
        },
      },
      now
    ),
    '[job_0] still running (5s, tools=0, phase=thinking, last_activity=1s ago)'
  );
  assert.equal(
    formatRunningWaitLine(
      'job_2',
      {
        ...base,
        toolCount: 3,
        toolBreakdown: { read: 0, write: 0, other: 3 },
        liveActivity: {
          phase: 'running_tool',
          toolName: 'bash',
          target: 'npm test',
          argBytes: 0,
          lastActivityAt: now,
        },
      },
      now
    ),
    '[job_2] still running (5s, tools=3 (other:3), phase=running_tool(bash npm test), last_activity=0s ago)'
  );
  assert.equal(
    formatRunningWaitLine(
      'job_3',
      {
        ...base,
        liveActivity: {
          phase: 'writing_tool_args',
          toolName: 'write',
          target: '',
          argBytes: 2048,
          lastActivityAt: now,
        },
      },
      now
    ),
    '[job_3] still running (5s, tools=0, phase=writing_tool_args(write, 2.0KB), last_activity=0s ago)'
  );
});

test('RunStore + createOmpEventProcessor: 带 callId tool 串联 generating→running→done 原地合并', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-e2e', task: 'tool e2e', status: 'running' });

    const events = [];
    const proc = createOmpEventProcessor({
      model: 'prov/model',
      onEvent: (ev) => events.push(ev),
    });
    const drain = () => {
      for (const ev of events.splice(0)) store.appendEvent('run-e2e', ev);
    };
    const toolEvents = () => store.getDetail('run-e2e').events.filter((e) => e.kind === 'tool');
    const statuses = [];

    // toolcall_start 仅知道 id，名称还是 'tool' 占位
    proc.handleJsonEvent({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_start',
        contentIndex: 0,
        toolCall: { id: 'call-1', arguments: '' },
      },
    });
    drain();
    statuses.push(toolEvents()[0]?.status);
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].callId, 'call-1');
    assert.equal(toolEvents()[0].title, 'tool');
    assert.equal(toolEvents()[0].status, 'generating');

    // toolcall_delta 补全 name 与 args（节流窗口内不会发新 generating 事件）
    proc.handleJsonEvent({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_delta',
        contentIndex: 0,
        delta: '{"path":"src/a.ts"}',
        partial: {
          content: [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: '{"path":"src/a.ts"}' }],
        },
      },
    });
    drain();
    statuses.push(toolEvents()[0]?.status);
    assert.equal(toolEvents().length, 1);

    // tool_execution_start：emitToolEvent 发 running + target，占位 'tool' 被 'read' 覆盖
    proc.handleJsonEvent({
      type: 'tool_execution_start',
      toolCallId: 'call-1',
      toolName: 'read',
      args: { path: 'src/a.ts' },
    });
    drain();
    statuses.push(toolEvents()[0]?.status);
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].status, 'running');
    assert.equal(toolEvents()[0].title, 'read');
    assert.equal(toolEvents()[0].target, 'src/a.ts');

    // tool_execution_end：tool_result 原地收尾
    proc.handleJsonEvent({
      type: 'tool_execution_end',
      toolCallId: 'call-1',
      toolName: 'read',
      result: { content: [{ type: 'text', text: 'ok' }] },
    });
    drain();
    statuses.push(toolEvents()[0]?.status);
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].status, 'done');
    assert.equal(toolEvents()[0].title, 'read');
    assert.equal(toolEvents()[0].target, 'src/a.ts');
    assert.equal(toolEvents()[0].result, 'ok');
    assert.deepEqual(statuses, ['generating', 'generating', 'running', 'done']);
  });
});

test('RunStore + createOmpEventProcessor: 匿名 tool 与晚补 callId 原地合并', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-anon', task: 'anon tool', status: 'running' });
    store.create({ id: 'run-late', task: 'late callId tool', status: 'running' });

    // 场景 A：全程匿名（无 callId）
    {
      const events = [];
      const proc = createOmpEventProcessor({
        model: 'prov/model',
        onEvent: (ev) => events.push(ev),
      });
      const drain = () => {
        for (const ev of events.splice(0)) store.appendEvent('run-anon', ev);
      };
      const toolEvents = () => store.getDetail('run-anon').events.filter((e) => e.kind === 'tool');
      const statuses = [];

      proc.handleJsonEvent({
        type: 'message_update',
        assistantMessageEvent: {
          type: 'toolcall_start',
          contentIndex: 0,
          toolCall: { arguments: '' },
        },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);
      assert.equal(toolEvents()[0].title, 'tool');
      assert.equal(toolEvents()[0].status, 'generating');

      proc.handleJsonEvent({
        type: 'tool_execution_start',
        toolName: 'bash',
        args: { command: 'npm test' },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);
      assert.equal(toolEvents()[0].status, 'running');
      assert.equal(toolEvents()[0].title, 'bash');
      assert.equal(toolEvents()[0].target, 'npm test');

      proc.handleJsonEvent({
        type: 'tool_execution_end',
        toolName: 'bash',
        result: { content: [{ type: 'text', text: 'pass' }] },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);
      assert.equal(toolEvents()[0].status, 'done');
      assert.equal(toolEvents()[0].title, 'bash');
      assert.equal(toolEvents()[0].target, 'npm test');
      assert.deepEqual(statuses, ['generating', 'running', 'done']);
    }

    // 场景 B：generating 匿名，tool_execution_start 才带 callId（晚补）
    {
      const events = [];
      const proc = createOmpEventProcessor({
        model: 'prov/model',
        onEvent: (ev) => events.push(ev),
      });
      const drain = () => {
        for (const ev of events.splice(0)) store.appendEvent('run-late', ev);
      };
      const toolEvents = () => store.getDetail('run-late').events.filter((e) => e.kind === 'tool');
      const statuses = [];

      proc.handleJsonEvent({
        type: 'message_update',
        assistantMessageEvent: {
          type: 'toolcall_start',
          contentIndex: 0,
          toolCall: { arguments: '' },
        },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);
      assert.equal(toolEvents()[0].title, 'tool');
      assert.equal(toolEvents()[0].status, 'generating');

      proc.handleJsonEvent({
        type: 'message_update',
        assistantMessageEvent: {
          type: 'toolcall_delta',
          contentIndex: 0,
          delta: '{"path":"src/late.ts"}',
          partial: {
            content: [{ type: 'toolCall', id: 'late-1', name: 'read', arguments: '{"path":"src/late.ts"}' }],
          },
        },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);

      proc.handleJsonEvent({
        type: 'tool_execution_start',
        toolCallId: 'late-1',
        toolName: 'read',
        args: { path: 'src/late.ts' },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);
      assert.equal(toolEvents()[0].callId, 'late-1');
      assert.equal(toolEvents()[0].status, 'running');
      assert.equal(toolEvents()[0].title, 'read');
      assert.equal(toolEvents()[0].target, 'src/late.ts');

      proc.handleJsonEvent({
        type: 'tool_execution_end',
        toolCallId: 'late-1',
        toolName: 'read',
        result: { content: [{ type: 'text', text: 'done' }] },
      });
      drain();
      statuses.push(toolEvents()[0]?.status);
      assert.equal(toolEvents().length, 1);
      assert.equal(toolEvents()[0].status, 'done');
      assert.equal(toolEvents()[0].title, 'read');
      assert.equal(toolEvents()[0].target, 'src/late.ts');
      assert.deepEqual(statuses, ['generating', 'generating', 'running', 'done']);
    }
  });
});

test('RunStore + createOmpEventProcessor: toolcall_delta argPreview 随流更新并在 done/error 后清理', async () => {
  await withTempRunStore(async (dir) => {
    const store = new RunStore(dir);
    store.create({ id: 'run-preview', task: 'preview task', status: 'running' });
    store.create({ id: 'run-preview-err', task: 'preview error task', status: 'running' });

    const events = [];
    const proc = createOmpEventProcessor({
      model: 'prov/model',
      onEvent: (ev) => events.push(ev),
    });
    const drain = () => {
      for (const ev of events.splice(0)) store.appendEvent('run-preview', ev);
    };
    const toolEvents = () => store.getDetail('run-preview').events.filter((e) => e.kind === 'tool');
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    proc.handleJsonEvent({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_start',
        contentIndex: 0,
        toolCall: { id: 'call-preview', name: 'bash', arguments: '' },
      },
    });
    drain();
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].status, 'generating');
    assert.equal('argPreview' in toolEvents()[0], false);

    await sleep(650);
    proc.handleJsonEvent({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_delta',
        contentIndex: 0,
        delta: '{"command":"echo first',
      },
    });
    drain();
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].status, 'generating');
    assert.equal(toolEvents()[0].argPreview, 'echo first');

    await sleep(650);
    proc.handleJsonEvent({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_delta',
        contentIndex: 0,
        delta: '\\necho second',
      },
    });
    drain();
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].status, 'generating');
    assert.equal(toolEvents()[0].argPreview, 'echo first\necho second');

    // 进入 running 仍保留草稿，tool_execution_end 合并结果后清理
    proc.handleJsonEvent({
      type: 'tool_execution_start',
      toolCallId: 'call-preview',
      toolName: 'bash',
      args: { command: 'echo first\necho second' },
    });
    drain();
    assert.equal(toolEvents().length, 1);
    assert.equal(toolEvents()[0].status, 'running');
    assert.equal(toolEvents()[0].argPreview, 'echo first\necho second');

    proc.handleJsonEvent({
      type: 'tool_execution_end',
      toolCallId: 'call-preview',
      toolName: 'bash',
      result: { content: [{ type: 'text', text: 'ok' }] },
    });
    drain();
    const finished = toolEvents();
    assert.equal(finished.length, 1);
    assert.equal(finished[0].status, 'done');
    assert.equal('argPreview' in finished[0], false);

    // 落盘历史不残留临时 argPreview
    store.flushEvents('run-preview');
    const persisted = JSON.parse(readFileSync(path.join(store.dir, 'run-preview.json'), 'utf8'));
    const persistedTool = persisted.find((e) => e.kind === 'tool');
    assert.equal(persistedTool.status, 'done');
    assert.equal('argPreview' in persistedTool, false);

    // 直接 appendEvent：generating 更新预览，空预览不覆盖，error 清理
    store.appendEvent('run-preview-err', {
      kind: 'tool',
      callId: 'call-err',
      title: 'bash',
      status: 'generating',
      argPreview: 'rm -rf tmp',
    });
    let errTool = store.getDetail('run-preview-err').events.filter((e) => e.kind === 'tool');
    assert.equal(errTool.length, 1);
    assert.equal(errTool[0].argPreview, 'rm -rf tmp');

    store.appendEvent('run-preview-err', {
      kind: 'tool',
      callId: 'call-err',
      title: 'bash',
      status: 'generating',
      argPreview: '',
    });
    errTool = store.getDetail('run-preview-err').events.filter((e) => e.kind === 'tool');
    assert.equal(errTool[0].argPreview, 'rm -rf tmp');

    store.appendEvent('run-preview-err', {
      kind: 'tool',
      callId: 'call-err',
      title: 'bash',
      status: 'error',
    });
    errTool = store.getDetail('run-preview-err').events.filter((e) => e.kind === 'tool');
    assert.equal(errTool.length, 1);
    assert.equal('argPreview' in errTool[0], false);
  });
});
