import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  formatWaitOutput,
  isValidRunId,
  parseWaitArgs,
  readFallbackFromIndex,
  readRunResult,
  waitForRuns,
} from '../wait-run.mjs';

async function withTempDir(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-omp-wait-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeResult(dir, runId, overrides = {}) {
  const body = {
    runId,
    label: runId,
    ok: true,
    status: 'completed',
    formattedText: `[${runId}] status=ok\n\nanswer ${runId}`,
    finishedAt: Date.now(),
    ...overrides,
  };
  writeFileSync(path.join(dir, `${runId}.result.json`), JSON.stringify(body), 'utf8');
  return body;
}

function writeIndex(dir, items) {
  writeFileSync(path.join(dir, 'index.json'), JSON.stringify(items), 'utf8');
}

test('parseWaitArgs: 单/多 ID、去重保序与默认值', () => {
  const single = parseWaitArgs(['run_a']);
  assert.equal(single.help, false);
  assert.deepEqual(single.jobIds, ['run_a']);
  assert.equal(single.dir, null);
  assert.equal(single.mode, 'all');
  assert.equal(single.timeoutSec, 1860);
  assert.equal(single.pollMs, 400);
  assert.equal(single.missingGraceMs, 10000);

  const multi = parseWaitArgs(['run_a', 'run_b', 'run_a', 'run_c']);
  assert.deepEqual(multi.jobIds, ['run_a', 'run_b', 'run_c']);
});

test('parseWaitArgs: --dir/--mode/--timeout/--poll/--missing-grace 两种写法', () => {
  const dir = path.join(tmpdir(), 'agy-omp-wait-dir');
  const a = parseWaitArgs([
    `--dir=${dir}`,
    '--mode=any',
    '--timeout=0',
    '--poll=50',
    '--missing-grace=250',
    'run_a',
  ]);
  assert.equal(a.dir, path.resolve(dir));
  assert.equal(a.mode, 'any');
  assert.equal(a.timeoutSec, 0);
  assert.equal(a.pollMs, 50);
  assert.equal(a.missingGraceMs, 250);
  assert.deepEqual(a.jobIds, ['run_a']);

  const b = parseWaitArgs([
    '--dir',
    dir,
    '--mode',
    'any',
    '--timeout',
    '12.5',
    '--poll',
    '60',
    '--missing-grace',
    '300',
    'run_b',
  ]);
  assert.equal(b.dir, path.resolve(dir));
  assert.equal(b.mode, 'any');
  assert.equal(b.timeoutSec, 12.5);
  assert.equal(b.pollMs, 60);
  assert.equal(b.missingGraceMs, 300);

  assert.equal(parseWaitArgs(['--help']).help, true);
  assert.equal(parseWaitArgs(['-h']).help, true);
});

test('parseWaitArgs: 非法 ID、未知参数、缺值与非法数值抛出清晰错误', () => {
  assert.throws(() => parseWaitArgs(['../evil']), /Invalid job_id/);
  assert.throws(() => parseWaitArgs(['a/b']), /Invalid job_id/);
  assert.throws(() => parseWaitArgs(['bad id']), /Invalid job_id/);
  assert.throws(() => parseWaitArgs(['--unknown', 'run_a']), /Unknown option/);
  assert.throws(() => parseWaitArgs(['--mode=some', 'run_a']), /Invalid --mode/);
  assert.throws(() => parseWaitArgs(['--timeout', '-1', 'run_a']), /--timeout/);
  assert.throws(() => parseWaitArgs(['--poll', '0', 'run_a']), /--poll/);
  assert.throws(() => parseWaitArgs(['--poll=abc', 'run_a']), /Invalid --poll/);
  assert.throws(() => parseWaitArgs(['--missing-grace', '-5', 'run_a']), /--missing-grace/);
  assert.throws(() => parseWaitArgs(['--dir']), /requires a value/);
  assert.throws(() => parseWaitArgs(['--mode=']), /requires a value/);
  assert.throws(() => parseWaitArgs([]), /at least one job_id/);
  assert.throws(() => parseWaitArgs(['--dir', 'run_a']), /at least one job_id/);
});

test('isValidRunId: 严格校验路径安全字符', () => {
  assert.equal(isValidRunId('run_abc-123.x'), true);
  assert.equal(isValidRunId('A1_b-c.d'), true);
  assert.equal(isValidRunId(''), false);
  assert.equal(isValidRunId('../etc'), false);
  assert.equal(isValidRunId('a/b'), false);
  assert.equal(isValidRunId('a\\b'), false);
  assert.equal(isValidRunId('a b'), false);
  assert.equal(isValidRunId(null), false);
  assert.equal(isValidRunId(42), false);
});

test('readRunResult 与 readFallbackFromIndex: 安全读取及 index 终态/进行中/缺失', async () => {
  await withTempDir(async (dir) => {
    writeResult(dir, 'run_one', { formattedText: 'hello one' });
    assert.equal(readRunResult(dir, 'run_one').formattedText, 'hello one');
    assert.equal(readRunResult(dir, 'run_none'), null);
    assert.equal(readRunResult(dir, '../evil'), null);

    writeFileSync(path.join(dir, 'run_bad.result.json'), '{not json', 'utf8');
    assert.equal(readRunResult(dir, 'run_bad'), null);

    writeIndex(dir, [
      {
        id: 'run_done',
        status: 'completed',
        model: 'p/m',
        sessionId: 's1',
        durationMs: 1200,
        toolCount: 2,
        answer: 'final answer',
        error: null,
      },
      { id: 'run_err', status: 'error', model: 'p/m', answer: '', error: 'boom' },
      { id: 'run_int', status: 'interrupted', model: 'p/m', answer: 'partial', error: null },
      { id: 'run_live', status: 'running' },
      { id: 'run_q', status: 'queued' },
    ]);

    const done = readFallbackFromIndex(dir, 'run_done');
    assert.equal(done.runId, 'run_done');
    assert.equal(done.label, null);
    assert.equal(done.ok, true);
    assert.equal(done.status, 'completed');
    assert.match(done.formattedText, /final answer/);

    const err = readFallbackFromIndex(dir, 'run_err');
    assert.equal(err.ok, false);
    assert.equal(err.status, 'error');
    assert.match(err.formattedText, /boom/);

    const interrupted = readFallbackFromIndex(dir, 'run_int');
    assert.equal(interrupted.ok, false);
    assert.equal(interrupted.status, 'interrupted');
    assert.match(interrupted.formattedText, /partial/);

    assert.deepEqual(readFallbackFromIndex(dir, 'run_live'), { pending: true });
    assert.deepEqual(readFallbackFromIndex(dir, 'run_q'), { pending: true });
    assert.deepEqual(readFallbackFromIndex(dir, 'run_ghost'), { missing: true });
  });
});

test('formatWaitOutput: 单任务直出 formattedText，多任务按序拼接并标注 pending', () => {
  const single = formatWaitOutput({
    jobIds: ['run_a'],
    resultsMap: new Map([['run_a', { ok: true, formattedText: 'RAW_FORMATTED' }]]),
  });
  assert.equal(single, 'RAW_FORMATTED');

  const finished = formatWaitOutput({
    jobIds: ['run_a', 'run_b'],
    resultsMap: new Map([
      ['run_a', { ok: true, formattedText: 'TEXT_A' }],
      ['run_b', { ok: true, formattedText: 'TEXT_B' }],
    ]),
    mode: 'all',
  });
  assert.match(finished, /^Background batch finished: 2\/2 succeeded\./);
  assert.equal(finished.includes('TEXT_A\n\n---\nTEXT_B'), true);

  const partial = formatWaitOutput({
    jobIds: ['run_a', 'run_b', 'run_c'],
    resultsMap: new Map([
      ['run_a', { ok: true, formattedText: 'TEXT_A' }],
      ['run_c', { ok: false, status: 'error', formattedText: 'TEXT_C' }],
    ]),
    timedOut: true,
    mode: 'all',
  });
  assert.match(partial, /^Background wait \(all\): 2\/3 finished \(1 ok\); still running: run_b/);
  assert.equal(
    partial.includes('TEXT_A\n\n---\n[run_b] still running\n\n---\nTEXT_C'),
    true
  );
});

test('waitForRuns: 已完成 result.json 立即返回（单任务直出 formattedText）', async () => {
  await withTempDir(async (dir) => {
    const body = writeResult(dir, 'run_solo', { formattedText: 'solo formatted output' });
    const t0 = Date.now();
    const res = await waitForRuns({
      jobIds: ['run_solo'],
      runsDir: dir,
      timeoutSec: 5,
      pollMs: 1000,
    });
    assert.equal(Date.now() - t0 < 500, true);
    assert.equal(res.ok, true);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 0);
    assert.equal(res.text, body.formattedText);
    assert.deepEqual(res.pendingIds, []);
    assert.equal(res.resultsMap.get('run_solo').formattedText, body.formattedText);
  });
});

test('waitForRuns: 多任务已完成结果按传入顺序汇总', async () => {
  await withTempDir(async (dir) => {
    writeResult(dir, 'run_a', { formattedText: 'RESULT_A' });
    writeResult(dir, 'run_b', { ok: false, status: 'error', formattedText: 'RESULT_B_ERR' });

    const res = await waitForRuns({
      jobIds: ['run_a', 'run_b'],
      runsDir: dir,
      timeoutSec: 5,
      pollMs: 1000,
    });
    assert.equal(res.ok, false);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 1);
    assert.deepEqual(res.pendingIds, []);
    assert.match(res.text, /^Background batch finished: 1\/2 succeeded\./);
    assert.equal(res.text.includes('RESULT_A\n\n---\nRESULT_B_ERR'), true);
  });
});

test('waitForRuns: 异步延迟写入 result.json 后由 fs.watch 快速唤醒', async () => {
  await withTempDir(async (dir) => {
    const t0 = Date.now();
    const pending = waitForRuns({
      jobIds: ['run_late'],
      runsDir: dir,
      timeoutSec: 3,
      pollMs: 4000, // 远大于唤醒时间，验证依赖 fs.watch
      missingGraceMs: 10000,
    });
    setTimeout(() => {
      writeResult(dir, 'run_late', { formattedText: 'late but done' });
    }, 100);

    const res = await pending;
    const elapsed = Date.now() - t0;
    assert.equal(res.ok, true);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 0);
    assert.equal(res.text, 'late but done');
    assert.equal(elapsed < 1500, true);
  });
});

test('waitForRuns: --mode=any 首个完成后立刻返回并标出剩余 pending', async () => {
  await withTempDir(async (dir) => {
    writeResult(dir, 'run_second', { formattedText: 'SECOND_DONE' });
    const t0 = Date.now();
    const res = await waitForRuns({
      jobIds: ['run_first', 'run_second'],
      runsDir: dir,
      mode: 'any',
      timeoutSec: 5,
      pollMs: 5000,
      missingGraceMs: 10000,
    });
    assert.equal(Date.now() - t0 < 500, true);
    assert.equal(res.ok, true);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 0);
    assert.deepEqual(res.pendingIds, ['run_first']);
    assert.match(res.text, /^Background wait \(any\): 1\/2 finished \(1 ok\); still running: run_first/);
    assert.match(res.text, /\[run_first\] still running/);
    assert.match(res.text, /SECOND_DONE/);
  });
});

test('waitForRuns: 无 result.json 时从 index.json 终态兜底退出', async () => {
  await withTempDir(async (dir) => {
    writeIndex(dir, [
      {
        id: 'run_interrupted',
        status: 'interrupted',
        model: 'p/m',
        answer: 'partial work',
        error: null,
        durationMs: 500,
        toolCount: 1,
        sessionId: 's-int',
      },
      {
        id: 'run_completed',
        status: 'completed',
        model: 'p/m',
        answer: 'index answer',
        error: null,
        durationMs: 900,
        toolCount: 2,
        sessionId: 's-ok',
      },
    ]);

    const t0 = Date.now();
    const interrupted = await waitForRuns({
      jobIds: ['run_interrupted'],
      runsDir: dir,
      timeoutSec: 5,
      pollMs: 1000,
    });
    assert.equal(Date.now() - t0 < 500, true);
    assert.equal(interrupted.ok, false);
    assert.equal(interrupted.timedOut, false);
    assert.equal(interrupted.exitCode, 1);
    assert.equal(interrupted.resultsMap.get('run_interrupted').status, 'interrupted');
    assert.match(interrupted.text, /ERROR:/);
    assert.match(interrupted.text, /partial work/);

    const t1 = Date.now();
    const completed = await waitForRuns({
      jobIds: ['run_completed'],
      runsDir: dir,
      timeoutSec: 5,
      pollMs: 1000,
    });
    assert.equal(Date.now() - t1 < 500, true);
    assert.equal(completed.ok, true);
    assert.equal(completed.timedOut, false);
    assert.equal(completed.exitCode, 0);
    assert.equal(completed.resultsMap.get('run_completed').status, 'completed');
    assert.match(completed.text, /status=ok/);
    assert.match(completed.text, /index answer/);
  });
});

test('waitForRuns: 不存在的 job_id 超过 missingGraceMs 报错退出不死等', async () => {
  await withTempDir(async (dir) => {
    const t0 = Date.now();
    const res = await waitForRuns({
      jobIds: ['run_ghost'],
      runsDir: dir,
      timeoutSec: 30,
      pollMs: 20,
      missingGraceMs: 80,
    });
    const elapsed = Date.now() - t0;
    assert.equal(res.ok, false);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 1);
    assert.equal(res.error, 'Unknown job_id(s): run_ghost');
    assert.equal(elapsed >= 70, true);
    assert.equal(elapsed < 2000, true);
  });
});

test('waitForRuns: 短 timeout 返回已有结果与 pending 列表', async () => {
  await withTempDir(async (dir) => {
    writeResult(dir, 'run_ready', { formattedText: 'READY_RESULT' });
    writeIndex(dir, [{ id: 'run_slow', status: 'running' }]);

    const t0 = Date.now();
    const res = await waitForRuns({
      jobIds: ['run_ready', 'run_slow'],
      runsDir: dir,
      timeoutSec: 0.15,
      pollMs: 30,
      missingGraceMs: 10000,
    });
    const elapsed = Date.now() - t0;
    assert.equal(res.ok, false);
    assert.equal(res.timedOut, true);
    assert.equal(res.exitCode, 124);
    assert.deepEqual(res.pendingIds, ['run_slow']);
    assert.equal(res.resultsMap.has('run_ready'), true);
    assert.equal(res.resultsMap.has('run_slow'), false);
    assert.match(res.text, /^Background wait \(all\): 1\/2 finished \(1 ok\); still running: run_slow/);
    assert.match(res.text, /READY_RESULT/);
    assert.match(res.text, /\[run_slow\] still running/);
    assert.equal(elapsed >= 100, true);
    assert.equal(elapsed < 2000, true);
  });
});

test('waitForRuns: 校验空 jobIds、非法 job_id 与非法选项', async () => {
  const dir = tmpdir();
  await assert.rejects(() => waitForRuns({ jobIds: [], runsDir: dir }), /at least one job_id/);
  await assert.rejects(() => waitForRuns({ jobIds: ['../evil'], runsDir: dir }), /Invalid job_id/);
  await assert.rejects(
    () => waitForRuns({ jobIds: ['run_a'], runsDir: dir, mode: 'both' }),
    /Invalid mode/
  );
  await assert.rejects(
    () => waitForRuns({ jobIds: ['run_a'], runsDir: dir, pollMs: 0 }),
    /pollMs/
  );
  await assert.rejects(
    () => waitForRuns({ jobIds: ['run_a'], runsDir: dir, timeoutSec: -1 }),
    /timeoutSec/
  );
});

test('waitForRuns: timeoutSec=0 不超时，延迟写入后正常完成', async () => {
  await withTempDir(async (dir) => {
    const t0 = Date.now();
    const pending = waitForRuns({
      jobIds: ['run_zero'],
      runsDir: dir,
      timeoutSec: 0,
      pollMs: 4000,
      missingGraceMs: 1000,
    });
    setTimeout(() => {
      writeResult(dir, 'run_zero', { formattedText: 'ZERO_TIMEOUT_OK' });
    }, 80);

    const res = await pending;
    assert.equal(res.ok, true);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 0);
    assert.equal(res.text, 'ZERO_TIMEOUT_OK');
    assert.equal(Date.now() - t0 < 1500, true);
  });
});

test('waitForRuns: runsDir 优先级为显式参数高于 OMP_BRIDGE_RUNS_DIR', async () => {
  await withTempDir(async (envDir) => {
    await withTempDir(async (explicitDir) => {
      writeResult(envDir, 'run_env', { formattedText: 'FROM_ENV' });
      writeResult(explicitDir, 'run_explicit', { formattedText: 'FROM_EXPLICIT' });
      const previous = process.env.OMP_BRIDGE_RUNS_DIR;
      process.env.OMP_BRIDGE_RUNS_DIR = envDir;
      try {
        const fromEnv = await waitForRuns({
          jobIds: ['run_env'],
          timeoutSec: 1,
          pollMs: 1000,
          missingGraceMs: 250,
        });
        assert.equal(fromEnv.ok, true);
        assert.equal(fromEnv.text, 'FROM_ENV');

        const fromExplicit = await waitForRuns({
          jobIds: ['run_explicit'],
          runsDir: explicitDir,
          timeoutSec: 1,
          pollMs: 1000,
          missingGraceMs: 200,
        });
        assert.equal(fromExplicit.ok, true);
        assert.equal(fromExplicit.text, 'FROM_EXPLICIT');
      } finally {
        if (previous === undefined) delete process.env.OMP_BRIDGE_RUNS_DIR;
        else process.env.OMP_BRIDGE_RUNS_DIR = previous;
      }
    });
  });
});
