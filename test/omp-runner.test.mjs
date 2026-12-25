import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOmpEventProcessor,
  extractInterruptProgress,
  extractTextFromContent,
  extractToolArgPreview,
  hasToolCallInContent,
  resolveFinalAnswer,
} from '../lib/omp-runner.mjs';

function tick(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
    contextTokens: 13,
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
    contextTokens: 13,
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
  assert.equal(proc.state.liveActivity.phase, 'responding');
  assert.equal(stats.length, 1);
  assert.equal(stats[0].liveActivity.phase, 'responding');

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
  assert.equal(stats.length, 2);
  const lastStats = stats.at(-1);
  assert.equal(lastStats.ttftMs, proc.state.ttftMs);
  assert.equal(lastStats.tokPerSec, 20);
  assert.equal(lastStats.usage.output, 30);
  assert.equal(lastStats.liveActivity.phase, 'idle');
});

test('createOmpEventProcessor + resolveFinalAnswer: 中断时保留最新轮半篇结论', () => {
  const proc = createOmpEventProcessor({ model: 'prov/model' });

  // Turn 1: 完整开场白
  proc.handleJsonEvent({ type: 'turn_start' });
  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '我先排查一下...' },
  });
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '我先排查一下...' }],
      usage: { input: 1, output: 2 },
      duration: 100,
    },
  });
  assert.equal(proc.state.answer, '我先排查一下...');
  assert.equal(proc.state.currentTurnText, '');

  // 多条工具调用
  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'call-1',
    toolName: 'read',
    args: { path: 'src/app.js' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 'call-1',
    toolName: 'read',
    result: { content: 'file content' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'call-2',
    toolName: 'bash',
    args: { command: 'npm test' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 'call-2',
    toolName: 'bash',
    isError: true,
    result: { content: 'failed' },
  });

  // Turn 2: 流式输出半篇结论，尚未收到 message_end 即中断
  proc.handleJsonEvent({ type: 'turn_start' });
  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '## 结论\n1. 根因在' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: ' src/app.js 的初始化逻辑。' },
  });

  assert.equal(proc.state.currentTurnText, '## 结论\n1. 根因在 src/app.js 的初始化逻辑。');
  const interruptedAnswer = resolveFinalAnswer(proc.state, { interrupted: true });
  assert.equal(interruptedAnswer, '## 结论\n1. 根因在 src/app.js 的初始化逻辑。');
  assert.notEqual(interruptedAnswer, '我先排查一下...');

  // 正常完成收到 message_end 后，答案优先级仍为完整 answer
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '## 结论\n1. 根因在 src/app.js 的初始化逻辑。\n2. 已修复。' }],
      usage: { input: 2, output: 10 },
      duration: 200,
    },
  });
  assert.equal(proc.state.currentTurnText, '');
  assert.equal(
    resolveFinalAnswer(proc.state, { interrupted: false }),
    '## 结论\n1. 根因在 src/app.js 的初始化逻辑。\n2. 已修复。'
  );
});

test('resolveFinalAnswer: 正常/中断优先级、回退与脱敏', () => {
  const secret = 'secret_answer_token_123456';
  const state = {
    answer: 'old answer',
    currentTurnText: 'partial answer',
    streamedText: 'streamed answer',
  };

  assert.equal(resolveFinalAnswer(state, { interrupted: false }), 'old answer');
  assert.equal(resolveFinalAnswer(state, { interrupted: true }), 'partial answer');
  assert.equal(
    resolveFinalAnswer(
      { answer: 'old answer', currentTurnText: '   ', streamedText: 'streamed answer' },
      { interrupted: true }
    ),
    'old answer'
  );
  assert.equal(
    resolveFinalAnswer(
      { answer: '', currentTurnText: '', streamedText: 'streamed answer' },
      { interrupted: true, nonJsonLines: ['plain'] }
    ),
    'streamed answer'
  );
  assert.equal(
    resolveFinalAnswer(
      { answer: '', currentTurnText: '', streamedText: '' },
      { interrupted: true, nonJsonLines: ['line1', 'line2'] }
    ),
    'line1\nline2'
  );
  assert.equal(
    resolveFinalAnswer(
      { answer: '', currentTurnText: `prefix ${secret} suffix`, streamedText: '' },
      { interrupted: true, secrets: [secret] }
    ),
    'prefix [REDACTED] suffix'
  );
});

test('createOmpEventProcessor + extractInterruptProgress: recentTools 裁剪、状态与 thinking 尾部脱敏', () => {
  const secret = 'secret_thinking_token_123456';
  const proc = createOmpEventProcessor({ secrets: [secret] });

  proc.handleJsonEvent({ type: 'turn_start' });
  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_start', contentIndex: 0 },
  });
  const longThinking = `${'思考'.repeat(600)}最终结论在 ${secret}`;
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: longThinking },
  });
  assert.equal(proc.state.currentTurnThinking.length, 1200);
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_end', contentIndex: 0, duration: 50 },
  });
  assert.ok(proc.state.lastThinkingTail.length <= 600);
  assert.ok(proc.state.lastThinkingTail.endsWith(secret));

  const longPath = `src/${'nested/'.repeat(15)}file.js`;
  const starts = [
    ['t1', 'read', { path: 'first.txt' }],
    ['t2', 'bash', { command: 'echo first' }],
    ['t3', 'grep', { pattern: 'needle' }],
    ['t4', 'read', { path: longPath }],
    ['t5', 'edit', { path: 'src/a.js' }],
    ['t6', 'bash', { command: 'npm test' }],
    ['t7', 'write', { path: 'out.txt' }],
  ];
  for (const [toolCallId, toolName, args] of starts) {
    proc.handleJsonEvent({ type: 'tool_execution_start', toolCallId, toolName, args });
  }
  assert.equal(proc.state.recentTools.length, 6);
  assert.equal(proc.state.recentTools[0].name, 'bash');
  assert.equal(proc.state.recentTools[2].target.length, 80);

  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 't2',
    toolName: 'bash',
    isError: true,
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 't3',
    toolName: 'grep',
    result: { content: 'ok' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 't4',
    toolName: 'read',
    result: { content: 'ok' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 't5',
    toolName: 'edit',
    result: { content: 'ok' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 't6',
    toolName: 'bash',
    isError: true,
  });
  assert.equal(proc.state.recentTools[0].status, 'error');
  assert.equal(proc.state.recentTools[5].status, 'running');

  const progress = extractInterruptProgress(proc.state, { secrets: [secret] });
  assert.deepEqual(
    progress.recentTools.map((t) => [t.name, t.status]),
    [
      ['grep', 'ok'],
      ['read', 'ok'],
      ['edit', 'ok'],
      ['bash', 'error'],
      ['write', 'running'],
    ]
  );
  assert.equal(progress.recentTools[0].target, 'needle');
  assert.equal(progress.recentTools[1].target.length, 80);
  assert.equal(progress.recentTools[4].target, 'out.txt');
  assert.deepEqual(Object.keys(progress.recentTools[0]).sort(), ['name', 'status', 'target']);

  assert.ok(progress.lastThinkingTail.length <= 400);
  assert.equal(progress.lastThinkingTail.includes(secret), false);
  assert.ok(progress.lastThinkingTail.includes('[REDACTED]'));

  assert.equal(extractTextFromContent('plain string'), 'plain string');
  assert.equal(
    extractTextFromContent([
      { type: 'output_text', text: 'a' },
      'b',
      { type: 'text', text: 'c' },
    ]),
    'a\nb\nc'
  );
  assert.equal(hasToolCallInContent([{ type: 'toolCall' }]), true);
  assert.equal(hasToolCallInContent([{ type: 'tool_use' }]), true);
  assert.equal(hasToolCallInContent([{ type: 'toolUse' }]), true);
  assert.equal(hasToolCallInContent([{ type: 'text', text: 'x' }]), false);
});

test('createOmpEventProcessor + resolveFinalAnswer: 多轮工具后尾轮无总结，绝不返回第 1 轮开场白', () => {
  const proc = createOmpEventProcessor({ model: 'prov/model' });

  // Turn 1：开场白 + 工具调用
  proc.handleJsonEvent({ type: 'turn_start' });
  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '我先检查一下项目结构。' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'toolcall_start',
      contentIndex: 0,
      toolCall: { id: 'c1', name: 'read' },
    },
  });
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [
        { type: 'text', text: '我先检查一下项目结构。' },
        { type: 'toolCall', id: 'c1', name: 'read', arguments: '{"path":"a.js"}' },
      ],
      stopReason: 'toolUse',
      usage: { input: 10, output: 5 },
    },
  });
  assert.equal(proc.state.answer, '');
  assert.equal(proc.state.lastNarration, '我先检查一下项目结构。');
  assert.equal(proc.state.answerStale, true);
  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'c1',
    toolName: 'read',
    args: { path: 'a.js' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 'c1',
    toolName: 'read',
    result: { content: [{ type: 'text', text: 'ok' }] },
  });

  // Turn 2：只有 tool_call，没有总结文本
  proc.handleJsonEvent({ type: 'turn_start' });
  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'toolcall_start',
      contentIndex: 0,
      toolCall: { id: 'c2', name: 'read' },
    },
  });
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'c2', name: 'read', arguments: '{"path":"b.js"}' }],
      stopReason: 'toolUse',
      usage: { input: 10, output: 5, cacheRead: 2 },
    },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'c2',
    toolName: 'read',
    args: { path: 'b.js' },
  });
  proc.handleJsonEvent({
    type: 'tool_execution_end',
    toolCallId: 'c2',
    toolName: 'read',
    result: { content: [{ type: 'text', text: 'ok' }] },
  });

  // agent_end 绝不跨过工具记录/带工具 assistant 回溯去捞第 1 轮开场白
  proc.handleJsonEvent({
    type: 'agent_end',
    messages: [
      { role: 'user', content: 'check project' },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '我先检查一下项目结构。' }],
        stopReason: 'toolUse',
      },
      { role: 'toolResult', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'c2', name: 'read', arguments: '{"path":"b.js"}' }],
        stopReason: 'toolUse',
      },
      { role: 'toolResult', toolCallId: 'c2', content: [{ type: 'text', text: 'ok' }] },
    ],
  });
  assert.equal(proc.state.agentEnded, true);
  assert.equal(proc.state.answer, '');
  assert.equal(proc.state.lastNarration, '我先检查一下项目结构。');
  assert.equal(resolveFinalAnswer(proc.state, { interrupted: false }), '');
  assert.equal(proc.state.toolCount, 2);
  assert.equal(proc.state.usage.contextTokens, 12);
});

test('createOmpEventProcessor: toolcall_start/delta 节流 generating、argBytes、target 与 liveActivity', async () => {
  const events = [];
  const stats = [];
  const proc = createOmpEventProcessor({
    model: 'prov/model',
    onEvent: (ev) => events.push(ev),
    onStatsUpdate: (s) => stats.push(s),
  });

  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'toolcall_start',
      contentIndex: 0,
      toolCall: { id: 'call-stream', name: 'read', arguments: '' },
      partial: {
        content: [{ type: 'toolCall', id: 'call-stream', name: 'read', arguments: '' }],
      },
    },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'toolcall_delta', contentIndex: 0, delta: '{"pa' },
  });
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'toolcall_delta',
      contentIndex: 0,
      delta: 'th":"src/app.js"}',
    },
  });

  const generatingAtStart = events.filter((e) => e.kind === 'tool' && e.status === 'generating');
  assert.equal(generatingAtStart.length, 1);
  assert.equal(generatingAtStart[0].type, 'tool');
  assert.equal(generatingAtStart[0].callId, 'call-stream');
  assert.equal(generatingAtStart[0].name, 'read');
  assert.equal(generatingAtStart[0].status, 'generating');
  assert.equal(typeof generatingAtStart[0].ts, 'number');
  assert.equal(proc.state.currentTurnHasToolCall, true);
  assert.equal(proc.state.phase, 'writing_tool_args');
  assert.equal(proc.state.liveActivity.phase, 'writing_tool_args');
  assert.equal(proc.state.liveActivity.toolName, 'read');
  assert.equal(proc.state.liveActivity.target, 'src/app.js');
  assert.equal(proc.state.activeToolStream.target, 'src/app.js');

  const fastArgBytes = Buffer.byteLength('{"pa' + 'th":"src/app.js"}', 'utf8');
  assert.equal(proc.state.liveActivity.argBytes, fastArgBytes);
  assert.equal(stats.at(-1).liveActivity.phase, 'writing_tool_args');
  assert.deepEqual(stats.at(-1).toolBreakdown, { read: 0, write: 0, other: 0 });

  // 节流窗口内多次 delta 不重复发射 generating 事件
  await tick(1550);
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'toolcall_delta', contentIndex: 0, delta: ' ' },
  });
  const generatingAfter = events.filter((e) => e.kind === 'tool' && e.status === 'generating');
  assert.equal(generatingAfter.length, 2);
  const fullArgBytes = fastArgBytes + Buffer.byteLength(' ', 'utf8');
  assert.equal(generatingAfter[1].argBytes, fullArgBytes);
  assert.equal(generatingAfter[1].target, 'src/app.js');
  assert.equal(generatingAfter[1].argBytes > generatingAfter[0].argBytes, true);
  assert.equal(stats.at(-1).liveActivity.phase, 'writing_tool_args');
  assert.equal(stats.at(-1).liveActivity.argBytes, fullArgBytes);
});

test('extractToolArgPreview: 半截 JSON 提取 command/content、反转义与尾部裁剪', () => {
  // 未闭合引号的 command 片段，反转义 \" \n \t
  assert.equal(
    extractToolArgPreview('{"command":"echo \\"hi\\"\\nprintf\\tline', 'bash'),
    'echo "hi"\nprintf  line'
  );
  // 未闭合的 content 片段
  assert.equal(
    extractToolArgPreview('{"path":"a.md","content":"hello\\nworld', 'write'),
    'hello\nworld'
  );
  // 键名优先级：command 在 content 之前
  assert.equal(extractToolArgPreview('{"content":"body","command":"ls -la"}', 'bash'), 'ls -la');
  // new_string / newText / replacement / text / code / script 均可命中
  assert.equal(extractToolArgPreview('{"new_string":"a\\nb', 'edit'), 'a\nb');
  assert.equal(extractToolArgPreview('{"newText":"changed', 'edit'), 'changed');
  assert.equal(extractToolArgPreview('{"replacement":"patched', 'edit'), 'patched');
  assert.equal(extractToolArgPreview('{"text":"plain text', 'todo'), 'plain text');
  assert.equal(extractToolArgPreview('{"code":"const x = 1;', 'write'), 'const x = 1;');
  assert.equal(extractToolArgPreview('{"script":"#!/bin/bash', 'bash'), '#!/bin/bash');

  // 多行：首尾空行去除，超过 8 行只保留尾部 8 行
  const twelve = Array.from({ length: 12 }, (_, i) => `line-${i + 1}`);
  const rawMulti = '{"content":"\\n' + twelve.join('\\n') + '\\n\\n';
  assert.equal(extractToolArgPreview(rawMulti, 'write'), twelve.slice(-8).join('\n'));

  // 超长单行：总长 ≤ 600 且保留尾部
  const longLine = 'x'.repeat(1000);
  const previewLong = extractToolArgPreview(`{"content":"${longLine}`, 'write');
  assert.equal(previewLong.length, 600);
  assert.equal(previewLong, longLine.slice(-600));

  // 尾部残缺反斜杠与残缺 \u 转义不崩溃
  assert.equal(
    extractToolArgPreview('{"command":"echo' + String.fromCharCode(92), 'bash'),
    'echo'
  );
  const partialUnicode = extractToolArgPreview('{"content":"ab\\u12', 'write');
  assert.equal(typeof partialUnicode, 'string');
  assert.equal(partialUnicode.startsWith('ab'), true);

  // 兜底：非 JSON / 未命中键，去除明显开头 { 噪音并 trim
  assert.equal(extractToolArgPreview('  { const a = 1;  ', ''), 'const a = 1;');
  assert.equal(extractToolArgPreview('  plain text line  ', ''), 'plain text line');
  assert.equal(extractToolArgPreview('{"path":"src/a.js"}', 'read'), '"path":"src/a.js"}');
  assert.equal(extractToolArgPreview('', 'bash'), '');
  assert.equal(extractToolArgPreview('   ', 'bash'), '');
});

test('createOmpEventProcessor: usage.contextTokens 取最新单轮上下文且 toolBreakdown 分类', () => {
  const proc = createOmpEventProcessor({ model: 'prov/model' });

  for (const [toolCallId, toolName, args] of [
    ['r1', 'read', { path: 'a.js' }],
    ['g1', 'grep', { pattern: 'needle' }],
    ['w1', 'edit', { path: 'a.js' }],
    ['b1', 'bash', { command: 'npm test' }],
    ['o1', 'todo', {}],
  ]) {
    proc.handleJsonEvent({ type: 'tool_execution_start', toolCallId, toolName, args });
  }
  assert.equal(proc.state.toolCount, 5);
  assert.deepEqual(proc.state.toolBreakdown, { read: 2, write: 2, other: 1 });

  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'turn1' }],
      usage: { input: 1000, output: 10, cacheRead: 500, cacheWrite: 200, totalTokens: 1710 },
    },
  });
  assert.equal(proc.state.answer, 'turn1');
  assert.equal(proc.state.usage.contextTokens, 1700);
  assert.equal(proc.state.usage.input, 1000);

  proc.handleJsonEvent({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  proc.handleJsonEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'turn2' }],
      usage: { input: 300, output: 5, cacheRead: 100, cacheWrite: 0, totalTokens: 405 },
    },
  });
  assert.equal(proc.state.answer, 'turn2');
  assert.equal(proc.state.usage.contextTokens, 400);
  assert.equal(proc.state.usage.input, 1300);
  assert.equal(proc.state.usage.totalTokens, 2115);
});

test('createOmpEventProcessor: emitToolEvent 发射 running 与 target（tool_execution_start / toolcall_end）', () => {
  const events = [];
  const proc = createOmpEventProcessor({
    model: 'prov/model',
    onEvent: (ev) => events.push(ev),
  });

  proc.handleJsonEvent({
    type: 'tool_execution_start',
    toolCallId: 'c-start',
    toolName: 'bash',
    args: { command: 'npm test' },
  });
  let toolEv = events.find((e) => e.kind === 'tool');
  assert.ok(toolEv);
  assert.equal(toolEv.callId, 'c-start');
  assert.equal(toolEv.title, 'bash');
  assert.equal(toolEv.status, 'running');
  assert.equal(toolEv.target, 'npm test');

  events.length = 0;
  proc.handleJsonEvent({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'toolcall_end',
      toolCall: { id: 'c-end', name: 'read', arguments: '{"path":"src/a.ts"}' },
    },
  });
  toolEv = events.find((e) => e.kind === 'tool');
  assert.ok(toolEv);
  assert.equal(toolEv.callId, 'c-end');
  assert.equal(toolEv.title, 'read');
  assert.equal(toolEv.status, 'running');
  assert.equal(toolEv.target, 'src/a.ts');
});
