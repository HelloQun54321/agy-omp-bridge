import test from 'node:test';
import assert from 'node:assert/strict';
import { createOmpEventProcessor } from '../lib/omp-runner.mjs';

test('createOmpEventProcessor: thinking 计时与 message_end 校准', () => {
  const events = [];
  const stats = [];
  const startedAt = Date.now() - 100;

  const proc = createOmpEventProcessor({
    model: 'prov/model',
    startedAt,
    onEvent: (ev) => events.push(ev),
    onStatsUpdate: (s) => stats.push(s),
  });

  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_start', contentIndex: 0 },
  });
  const startEv = events.find((e) => e.kind === 'thinking_start');
  assert.ok(startEv);
  assert.equal(startEv.contentIndex, 0);
  assert.equal(typeof startEv.startedAt, 'number');

  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'step 1' },
  });
  const deltaEv = events.find((e) => e.kind === 'thinking');
  assert.ok(deltaEv);
  assert.equal(deltaEv.text, 'step 1');
  assert.equal(deltaEv.contentIndex, 0);
  assert.equal(deltaEv.startedAt, startEv.startedAt);

  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_end', contentIndex: 0, duration: 1234 },
  });
  const firstEnd = events.find((e) => e.kind === 'thinking_end');
  assert.ok(firstEnd);
  assert.equal(firstEnd.contentIndex, 0);
  assert.equal(firstEnd.durationMs, 1234);

  // message_end 里的 thinking block duration 会再次校准并发出 thinking_end
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [
        { type: 'thinking', duration: 777 },
        { type: 'text', text: 'final answer' },
      ],
      usage: {
        input: 10,
        output: 20,
        cacheRead: 2,
        cacheWrite: 1,
        totalTokens: 33,
        reasoningTokens: 5,
        cost: { total: 0.01 },
      },
      duration: 1000,
    },
  });

  const thinkingEnds = events.filter((e) => e.kind === 'thinking_end');
  assert.equal(thinkingEnds.length, 2);
  assert.deepEqual(
    { contentIndex: thinkingEnds[1].contentIndex, durationMs: thinkingEnds[1].durationMs },
    { contentIndex: 0, durationMs: 777 },
  );
  assert.equal(proc.state.model, 'prov/model');
  assert.equal(proc.state.answer, 'final answer');
  assert.equal(proc.state.ttftMs >= 100, true);
  assert.equal(proc.state.tokPerSec, 25);
  assert.equal(proc.state.costUsd, 0.01);
  assert.deepEqual(proc.state.usage, {
    input: 10,
    output: 20,
    cacheRead: 2,
    cacheWrite: 1,
    totalTokens: 33,
    reasoningTokens: 5,
  });

  const lastStats = stats.at(-1);
  assert.ok(lastStats);
  assert.equal(lastStats.ttftMs, proc.state.ttftMs);
  assert.equal(lastStats.tokPerSec, 25);
  assert.deepEqual(lastStats.usage, {
    input: 10,
    output: 20,
    cacheRead: 2,
    cacheWrite: 1,
    totalTokens: 33,
    reasoningTokens: 5,
  });
});

test('createOmpEventProcessor: retry_fallback_applied 后迟到的 403 error 不覆写模型', () => {
  const events = [];
  const modelChanges = [];
  const proc = createOmpEventProcessor({
    model: 'anthropic/claude-big',
    onEvent: (ev) => events.push(ev),
    onModelChange: (c) => modelChanges.push(c),
  });

  proc.handleJsonEvent({
    type: 'retry_fallback_applied',
    role: 'default',
    from: 'anthropic/claude-big',
    to: 'openai-codex/gpt-fallback',
    reason: 'rate_limit',
  });

  assert.equal(proc.state.model, 'openai-codex/gpt-fallback');
  assert.equal(proc.state.fallback, true);
  assert.deepEqual(proc.state.fallbackInfo, {
    from: 'anthropic/claude-big',
    to: 'openai-codex/gpt-fallback',
    reason: 'rate_limit',
  });
  const modelEv = events.find((e) => e.kind === 'model');
  assert.ok(modelEv);
  assert.equal(modelEv.from, 'anthropic/claude-big');
  assert.equal(modelEv.to, 'openai-codex/gpt-fallback');
  assert.equal(modelEv.fallback, true);
  assert.equal(modelChanges.length, 1);

  // 迟到的 403 错误消息（message_start / message_end）不得回退或覆写模型
  proc.handleJsonEvent({
    type: 'message_start',
    message: {
      role: 'assistant',
      provider: 'anthropic',
      model: 'claude-big',
      stopReason: 'error',
    },
  });
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'anthropic',
      model: 'claude-big',
      stopReason: 'error',
      errorMessage: '403 Forbidden',
      content: [{ type: 'text', text: '403 error body' }],
      usage: { input: 1, output: 2 },
    },
  });

  assert.equal(proc.state.model, 'openai-codex/gpt-fallback');
  assert.equal(proc.state.fallback, true);
  assert.equal(proc.state.answer, '');
  assert.equal(modelChanges.length, 1);
  assert.equal(events.filter((e) => e.kind === 'model').length, 1);
});

test('createOmpEventProcessor: auto_retry_start/end 恢复与失败', () => {
  const events = [];
  const proc = createOmpEventProcessor({
    model: 'prov/model',
    onEvent: (ev) => events.push(ev),
  });

  proc.handleJsonEvent({
    type: 'auto_retry_start',
    attempt: 2,
    maxAttempts: 5,
    delayMs: 1500,
    errorMessage: 'overloaded error',
  });
  const startEv = events.at(-1);
  assert.deepEqual(startEv, {
    kind: 'retry',
    status: 'retrying',
    attempt: 2,
    maxAttempts: 5,
    delayMs: 1500,
    text: 'Retrying (2/5) in 1500ms: overloaded error',
  });

  proc.handleJsonEvent({ type: 'auto_retry_end', attempt: 2, success: true });
  assert.deepEqual(events.at(-1), {
    kind: 'retry',
    status: 'recovered',
    attempt: 2,
    text: 'Recovered after 2 retries',
  });

  proc.handleJsonEvent({ type: 'auto_retry_end', attempt: 1, success: true });
  assert.deepEqual(events.at(-1), {
    kind: 'retry',
    status: 'recovered',
    attempt: 1,
    text: 'Recovered after 1 retry',
  });

  proc.handleJsonEvent({
    type: 'auto_retry_end',
    attempt: 3,
    success: false,
    finalError: 'still failing',
  });
  assert.deepEqual(events.at(-1), {
    kind: 'retry',
    status: 'failed',
    attempt: 3,
    text: 'still failing',
  });
});

test('createOmpEventProcessor: edit diff 解析、原文透传与 turn_end 幂等', () => {
  const events = [];
  const stats = [];
  const diff =
    '--- a/src/file.txt\n' +
    '+++ b/src/file.txt\n' +
    '@@ -1,2 +1,3 @@\n' +
    '-old line\n' +
    '+new line\n' +
    '+added line\n' +
    ' context\n';

  const proc = createOmpEventProcessor({
    model: 'prov/model',
    onEvent: (ev) => events.push(ev),
    onStatsUpdate: (s) => stats.push(s),
  });

  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'call-1',
    toolName: 'edit',
    args: { path: 'src/file.txt', oldText: 'old line', newText: 'new line\nadded line' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 'call-1',
    toolName: 'edit',
    details: { diff, path: 'src/file.txt', firstChangedLine: 12 },
    result: { content: [{ type: 'text', text: 'Applied edit' }] },
    durationMs: 34,
  });

  const resultEv = events.find((e) => e.kind === 'tool_result');
  assert.ok(resultEv);
  assert.equal(resultEv.callId, 'call-1');
  assert.equal(resultEv.title, 'edit');
  assert.equal(resultEv.added, 2);
  assert.equal(resultEv.removed, 1);
  assert.equal(resultEv.diff, diff);
  assert.equal(resultEv.filePath, 'src/file.txt');
  assert.equal(resultEv.firstLine, 12);
  assert.equal(resultEv.durationMs, 34);
  assert.equal(resultEv.text, 'Applied edit');
  assert.equal(proc.state.toolCount, 1);
  assert.equal(proc.state.diffAdded, 2);
  assert.equal(proc.state.diffRemoved, 1);
  assert.equal(stats.at(-1).diffAdded, 2);
  assert.equal(stats.at(-1).diffRemoved, 1);

  const statsCountBefore = stats.length;

  // turn_end 重复携带同一 toolResults.diff，不应再次累加计数
  proc.handleJsonEvent({
    type: 'turn_end',
    toolResults: [
      {
        toolCallId: 'call-1',
        toolName: 'edit',
        content: [{ type: 'text', text: 'Applied edit again' }],
        details: { diff },
      },
    ],
  });

  assert.equal(proc.state.diffAdded, 2);
  assert.equal(proc.state.diffRemoved, 1);
  assert.equal(proc.state.toolCount, 1);
  assert.equal(stats.length, statsCountBefore);
  const repeated = events.filter((e) => e.kind === 'tool_result').at(-1);
  assert.equal(repeated.added, 2);
  assert.equal(repeated.removed, 1);
  assert.equal(repeated.diff, diff);
});

test('createOmpEventProcessor: write 合成 diff', () => {
  const events = [];
  const proc = createOmpEventProcessor({
    onEvent: (ev) => events.push(ev),
  });

  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'write-1',
    toolName: 'write',
    args: { path: 'out.txt', content: 'alpha\nbeta\n' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 'write-1',
    toolName: 'write',
    result: { content: 'Wrote 2 lines' },
  });

  const resultEv = events.find((e) => e.kind === 'tool_result');
  assert.ok(resultEv);
  assert.equal(resultEv.added, 2);
  assert.equal(resultEv.removed, 0);
  assert.equal(resultEv.diff, '+alpha\n+beta');
  assert.equal(resultEv.filePath, 'out.txt');
  assert.equal(proc.state.diffAdded, 2);
  assert.equal(proc.state.diffRemoved, 0);
});

test('createOmpEventProcessor: ttftMs / tokPerSec 与 onStatsUpdate', () => {
  const stats = [];
  const startedAt = Date.now() - 1000;
  const proc = createOmpEventProcessor({
    startedAt,
    onStatsUpdate: (s) => stats.push(s),
  });

  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'Hello' },
  });
  assert.equal(proc.state.streamedText, 'Hello');
  assert.equal(proc.state.ttftMs >= 1000, true);
  assert.equal(stats.length, 0);

  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'Hello world' }],
      usage: { input: 5, output: 30, reasoningTokens: 10 },
      duration: 2000,
    },
  });

  assert.equal(proc.state.answer, 'Hello world');
  assert.equal(proc.state.tokPerSec, 20);
  assert.equal(stats.length, 1);
  assert.equal(stats[0].ttftMs, proc.state.ttftMs);
  assert.equal(stats[0].tokPerSec, 20);
  assert.equal(stats[0].usage.output, 30);
});
