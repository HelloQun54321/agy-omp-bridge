import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBatchProgressMessage,
  formatRunText,
  formatSingleProgressMessage,
  formatWaitProgressMessage,
  resolveRunTimeout,
  shortModelLabel,
} from '../lib/omp-runner.mjs';

test('formatRunText: 超时中断附带续跑提示、最近步骤、部分输出与思考尾部', () => {
  const text = formatRunText({
    ok: false,
    terminationReason: 'timed_out',
    error: 'omp terminated (timed_out) after 30.0s.',
    sessionId: 'sess_abc',
    toolCount: 3,
    model: 'prov/model',
    durationMs: 30000,
    answer: '我先排查一下...',
    answerFromStream: false,
    recentTools: [
      { name: 'read', target: 'src/app.js', status: 'ok' },
      { name: 'bash', target: 'npm test', status: 'running' },
      { name: 'edit', target: 'src/app.js', status: 'error' },
    ],
    lastThinkingTail: '根因在 src/app.js 的初始化逻辑',
  });

  assert.ok(text.includes('status=timed_out'));
  assert.ok(text.includes('ERROR: omp terminated (timed_out) after 30.0s.'));
  assert.ok(
    text.includes(
      'HINT: Session sess_abc is saved (3 tool calls completed). Pass session_id="sess_abc" with the same cwd to resume and finish instead of restarting.'
    )
  );
  assert.ok(
    text.includes(
      'Recent steps: read(src/app.js) -> bash(npm test) [in-progress] -> edit(src/app.js) [err]'
    )
  );
  assert.ok(text.includes('Partial output:\n我先排查一下...'));
  assert.ok(text.includes('Latest thinking tail:\n...根因在 src/app.js 的初始化逻辑'));
});

test('formatRunText: 流式结论/长答案不附 thinking tail，非可续跑中止不附 HINT', () => {
  const streamed = formatRunText({
    ok: false,
    terminationReason: 'cancelled',
    sessionId: 'sess_stream',
    toolCount: 1,
    answer: '短结论',
    answerFromStream: true,
    lastThinkingTail: 'thinking...',
  });
  assert.ok(streamed.includes('HINT: Session sess_stream is saved (1 tool calls completed).'));
  assert.ok(streamed.includes('Partial output:\n短结论'));
  assert.equal(streamed.includes('Latest thinking tail:'), false);

  const longAnswer = formatRunText({
    ok: false,
    terminationReason: 'idle_timeout',
    sessionId: 'sess_long',
    answer: 'A'.repeat(240),
    answerFromStream: false,
    lastThinkingTail: 'thinking...',
  });
  assert.ok(longAnswer.includes('HINT: Session sess_long is saved (0 tool calls completed).'));
  assert.equal(longAnswer.includes('Latest thinking tail:'), false);

  const startup = formatRunText({
    ok: false,
    terminationReason: 'startup_timeout',
    sessionId: 'sess_startup',
    answer: '',
    recentTools: [],
  });
  assert.equal(startup.includes('HINT:'), false);
  assert.ok(startup.includes('status=startup_timeout'));

  const okText = formatRunText({ ok: true, answer: 'done', sessionId: 'sess_ok' }, 'job1');
  assert.equal(okText, '[job1] | status=ok | session_id=sess_ok\n\ndone');
});

test('resolveRunTimeout: allowCallerOverride 关闭时忽略调用方短 timeout', () => {
  assert.equal(resolveRunTimeout(180, { canOverride: false, defaultTimeout: 900 }), 900);
  assert.equal(resolveRunTimeout(180, { canOverride: true, defaultTimeout: 900 }), 180);
  assert.equal(resolveRunTimeout(undefined, { canOverride: true, defaultTimeout: 900 }), 900);
  assert.equal(resolveRunTimeout(5, { canOverride: true, defaultTimeout: 900 }), 10);
  assert.equal(resolveRunTimeout(9999, { canOverride: true, defaultTimeout: 900 }), 1800);
});

function assertMonoProgress(text) {
  assert.equal(/\p{Emoji_Presentation}/u.test(text), false, `unexpected color emoji in: ${text}`);
  assert.equal(text.includes('\uFE0F'), false, `unexpected emoji variation selector in: ${text}`);
  assert.match(text, /[◌▸✓✕]/u);
}

test('shortModelLabel: 去掉 provider 前缀并处理空值', () => {
  assert.equal(shortModelLabel('opencode-go/deepseek-v4.1-flash'), 'deepseek-v4.1-flash');
  assert.equal(shortModelLabel('deepseek-v4.1-flash'), 'deepseek-v4.1-flash');
  assert.equal(shortModelLabel('  provider/model:high  '), 'model:high');
  assert.equal(shortModelLabel(''), '');
  assert.equal(shortModelLabel(null), '');
  assert.equal(shortModelLabel(undefined), '');
  assert.equal(shortModelLabel('provider/'), '');
});

test('formatSingleProgressMessage: 全部 phase 输出单色符号纯文本且无彩色 Emoji', () => {
  const queued = formatSingleProgressMessage({ phase: 'queued', activeSlots: 2, queuedSlots: 3 });
  assert.equal(queued, '◌ 排队中（2 运行 · 3 等待）');
  assertMonoProgress(queued);

  const startingWithModel = formatSingleProgressMessage({
    phase: 'starting',
    model: 'opencode-go/deepseek-v4.1-flash',
  });
  assert.equal(startingWithModel, '▸ deepseek-v4.1-flash · 启动中');
  assertMonoProgress(startingWithModel);

  const startingNoModel = formatSingleProgressMessage({ phase: 'starting' });
  assert.equal(startingNoModel, '▸ 启动中');
  assertMonoProgress(startingNoModel);

  const tool = formatSingleProgressMessage({
    phase: 'tool',
    model: 'opencode-go/deepseek-v4.1-flash',
    tool: 'read',
    target: '  src /\n app.js  ',
    toolCount: 2,
    elapsedMs: 3200,
  });
  assert.equal(tool, '▸ deepseek-v4.1-flash · read src / app.js · 2 步 · 3s');
  assertMonoProgress(tool);

  const longTargetTool = formatSingleProgressMessage({
    phase: 'tool',
    tool: 'bash',
    target: 'x'.repeat(40),
    toolCount: 0,
    elapsedMs: 800,
  });
  assert.equal(longTargetTool, `▸ bash ${'x'.repeat(31)}… · 1s`);
  assertMonoProgress(longTargetTool);

  const running = formatSingleProgressMessage({
    phase: 'running',
    model: 'opencode-go/deepseek-v4.1-flash',
    toolCount: 4,
    elapsedMs: 12300,
  });
  assert.equal(running, '▸ deepseek-v4.1-flash · 4 步 · 12s');
  assertMonoProgress(running);

  const thinking = formatSingleProgressMessage({ phase: 'running', toolCount: 0, elapsedMs: 5000 });
  assert.equal(thinking, '▸ 思考中 · 5s');
  assertMonoProgress(thinking);

  const done = formatSingleProgressMessage({
    phase: 'done',
    model: 'opencode-go/deepseek-v4.1-flash',
    toolCount: 3,
    elapsedMs: 12000,
  });
  assert.equal(done, '✓ deepseek-v4.1-flash · 3 步 · 12s');
  assertMonoProgress(done);

  const doneFast = formatSingleProgressMessage({ phase: 'done', toolCount: 0, elapsedMs: 400 });
  assert.equal(doneFast, '✓ 0s');
  assertMonoProgress(doneFast);

  const err = formatSingleProgressMessage({
    phase: 'error',
    model: 'opencode-go/deepseek-v4.1-flash',
    reason: '限流\n失败',
    elapsedMs: 2000,
  });
  assert.equal(err, '✕ deepseek-v4.1-flash · 限流 失败 · 2s');
  assertMonoProgress(err);

  const errDefault = formatSingleProgressMessage({ phase: 'error', elapsedMs: 0 });
  assert.equal(errDefault, '✕ 失败 · 0s');
  assertMonoProgress(errDefault);
});

test('formatBatchProgressMessage: 全部 phase 输出单色符号纯文本且无彩色 Emoji', () => {
  const starting = formatBatchProgressMessage({ phase: 'starting', total: 3 });
  assert.equal(starting, '[0/3] ▸ 3 路启动中');
  assertMonoProgress(starting);

  const itemDoneWithQueue = formatBatchProgressMessage({
    phase: 'item_done',
    doneOk: 1,
    doneErr: 0,
    running: 1,
    queued: 1,
    total: 3,
    totalTools: 2,
    elapsedMs: 4500,
    lastLabel: 'task_a',
    lastOk: true,
  });
  assert.equal(itemDoneWithQueue, '[1/3] ✓ task_a · ▸ 1 运行中 · 1 排队 · 5s');
  assertMonoProgress(itemDoneWithQueue);

  const itemDoneErrNoQueue = formatBatchProgressMessage({
    phase: 'item_done',
    doneOk: 1,
    doneErr: 1,
    running: 2,
    queued: 0,
    total: 4,
    totalTools: 0,
    elapsedMs: 6400,
    lastLabel: 'task_b',
    lastOk: false,
  });
  assert.equal(itemDoneErrNoQueue, '[2/4] ✕ task_b · ▸ 2 运行中 · 6s');
  assertMonoProgress(itemDoneErrNoQueue);

  const lastItem = formatBatchProgressMessage({
    phase: 'item_done',
    doneOk: 1,
    doneErr: 1,
    total: 2,
    totalTools: 1,
    elapsedMs: 2000,
  });
  assert.equal(lastItem, '[2/2] ✓ 1 · ✕ 1 · 1 步 · 2s');
  assertMonoProgress(lastItem);

  const running = formatBatchProgressMessage({
    phase: 'running',
    doneOk: 1,
    doneErr: 0,
    running: 2,
    queued: 1,
    total: 4,
    totalTools: 5,
    elapsedMs: 12300,
  });
  assert.equal(running, '[1/4] ▸ 2 运行中 · 1 排队 · 5 步 · 12s');
  assertMonoProgress(running);

  const runningNoQueuedNoTools = formatBatchProgressMessage({
    phase: 'running',
    doneOk: 0,
    doneErr: 0,
    running: 2,
    queued: 0,
    total: 2,
    totalTools: 0,
    elapsedMs: 5000,
  });
  assert.equal(runningNoQueuedNoTools, '[0/2] ▸ 2 运行中 · 5s');
  assertMonoProgress(runningNoQueuedNoTools);

  const doneAllOk = formatBatchProgressMessage({
    phase: 'done',
    doneOk: 3,
    doneErr: 0,
    total: 3,
    totalTools: 7,
    elapsedMs: 30000,
  });
  assert.equal(doneAllOk, '[3/3] ✓ 全部完成 · 7 步 · 30s');
  assertMonoProgress(doneAllOk);

  const doneWithErr = formatBatchProgressMessage({
    phase: 'done',
    doneOk: 2,
    doneErr: 1,
    total: 3,
    totalTools: 0,
    elapsedMs: 15000,
  });
  assert.equal(doneWithErr, '[3/3] ✓ 2 · ✕ 1 · 15s');
  assertMonoProgress(doneWithErr);
});

test('formatWaitProgressMessage: 等待、完成与仍在运行收尾文案', () => {
  const waiting = formatWaitProgressMessage({ done: 1, total: 3, elapsedMs: 5200, finished: false });
  assert.equal(waiting, '[1/3] ▸ 等待子代理 · 5s');
  assertMonoProgress(waiting);

  const finishedAll = formatWaitProgressMessage({ done: 3, total: 3, elapsedMs: 22000, finished: true });
  assert.equal(finishedAll, '[3/3] ✓ 已完成 · 22s');
  assertMonoProgress(finishedAll);

  const finishedPartial = formatWaitProgressMessage({ done: 1, total: 3, elapsedMs: 60000, finished: true });
  assert.equal(finishedPartial, '[1/3] ▸ 仍在运行 · 60s');
  assertMonoProgress(finishedPartial);
});

test('formatRunText: ok 且 answerMissing / toolCount>0 无正文时输出明确提示，不冒充正文', () => {
  const text = formatRunText({
    ok: true,
    toolCount: 3,
    answer: '',
    answerMissing: true,
    recentTools: [
      { name: 'read', target: 'src/a.js', status: 'ok' },
      { name: 'edit', target: 'src/a.js', status: 'ok' },
      { name: 'bash', target: 'npm test', status: 'running' },
    ],
    lastNarration: '我先看一下项目结构。',
  });

  assert.ok(
    text.includes(
      '[NOTE] Subagent finished after 3 tool calls without a final summary message. Use omp_btw or inspect git diff / files directly.'
    )
  );
  assert.ok(
    text.includes('Recent steps: read(src/a.js) -> edit(src/a.js) -> bash(npm test) [in-progress]')
  );
  assert.ok(text.includes('Last pre-tool narration'));
  assert.ok(text.includes('我先看一下项目结构。'));
  assert.equal(text.includes('(empty response)'), false);

  const inferred = formatRunText({ ok: true, toolCount: 2, answer: '' });
  assert.ok(
    inferred.includes(
      '[NOTE] Subagent finished after 2 tool calls without a final summary message.'
    )
  );
  assert.equal(inferred.includes('Last pre-tool narration'), false);
});

test('formatRunText: usage.contextTokens 输出 ctx= 且保留 tokens=', () => {
  const text = formatRunText({
    ok: true,
    answer: 'done',
    usage: { contextTokens: 48200, totalTokens: 1302165 },
  });
  assert.ok(text.includes('ctx=48.2K | tokens=1302165'));
  assert.ok(text.startsWith('status=ok | ctx=48.2K | tokens=1302165'));
});
