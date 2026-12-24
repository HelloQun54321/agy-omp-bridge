import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRunText, resolveRunTimeout } from '../lib/omp-runner.mjs';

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
