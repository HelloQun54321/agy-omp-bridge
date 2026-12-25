import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { buildRpcArgs, OmpRpcClient, RpcSessionPool } from '../lib/omp-rpc.mjs';
import { formatRunText } from '../lib/omp-runner.mjs';

function tick(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = fn();
    if (value) return value;
    await tick(3);
  }
  throw new Error('waitFor timed out');
}

function createFakeChild({ onLine, onStdinEnd } = {}) {
  const child = new EventEmitter();
  child.pid = undefined; // keep killProcessTree away from real taskkill/PIDs in offline tests
  child.exitCode = null;
  child.killed = false;
  child.stdinEnded = false;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.lines = [];

  const stdin = new EventEmitter();
  let buf = '';
  stdin.write = (chunk) => {
    buf += String(chunk);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      child.lines.push(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        msg = line;
      }
      onLine?.(msg, child);
    }
    return true;
  };
  stdin.end = () => {
    if (child.stdinEnded) return;
    child.stdinEnded = true;
    onStdinEnd?.(child);
  };
  child.stdin = stdin;

  child.send = (frame) => {
    child.stdout.write(
      `${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n`,
      'utf8'
    );
  };
  child.sendRaw = (text) => child.stdout.write(text, 'utf8');
  child.sendChunks = (frame, count = 2) => {
    const buf = Buffer.from(JSON.stringify(frame), 'utf8');
    const chunkSize = Math.ceil(buf.length / count);
    let index = 0;
    for (let offset = 0; offset < buf.length; offset += chunkSize) {
      const part = buf.subarray(offset, Math.min(buf.length, offset + chunkSize));
      child.send({
        type: 'rpc_chunk',
        chunkId: 'chunk-1',
        index,
        count: Math.ceil(buf.length / chunkSize),
        byteLength: buf.length,
        data: part.toString('base64'),
      });
      index += 1;
    }
  };
  child.finish = (code = 0, signal = null) => {
    if (child.exitCode !== null) return;
    child.exitCode = code;
    child.emit('exit', code, signal);
    child.emit('close', code, signal);
  };
  child.kill = (signal) => {
    child.killed = true;
    child.finish(137, signal || 'SIGKILL');
    return true;
  };
  return child;
}

function createHarness({ onCommand, autoReady = true, exitOnStdinEnd = true } = {}) {
  const spawns = [];
  const spawn = (bin, args, options) => {
    const record = { bin, args: [...args], options, commands: [], child: null };
    const child = createFakeChild({
      onLine: (msg) => {
        record.commands.push(msg);
        onCommand?.(msg, child, record);
      },
      onStdinEnd: () => {
        if (exitOnStdinEnd) queueMicrotask(() => child.finish(0));
      },
    });
    record.child = child;
    spawns.push(record);
    if (autoReady) {
      setImmediate(() => {
        if (child.exitCode === null) child.send({ type: 'ready', protocolVersion: 1 });
      });
    }
    return child;
  };
  return { spawn, spawns, last: () => spawns.at(-1) };
}

function respondOk(cmd, child, data) {
  child.send({
    type: 'response',
    id: cmd.id,
    command: cmd.type,
    success: true,
    ...(data !== undefined ? { data } : {}),
  });
}

function completePrompt(child, promptCmd, text, { usage, model } = {}) {
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: model || 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: text },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: model || 'model',
      content: [{ type: 'text', text }],
      usage: usage || { input: 1, output: 2, totalTokens: 3 },
    },
  });
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });
}

test('buildRpcArgs: 不包含 -p，包含 --mode=rpc 等参数并保留权限/恢复配置', () => {
  const base = buildRpcArgs({
    cwd: '/work/dir',
    model: 'prov/model',
    thinking: 'high',
    permissionMode: 'read-only',
    enableExtensions: false,
    enableSkills: true,
    enableRules: true,
  });
  assert.equal(base.includes('-p'), false);
  assert.deepEqual(base.slice(0, 4), ['--mode=rpc', '--no-pty', '--no-title', '--no-ui']);
  assert.equal(base.includes('--no-extensions'), true);
  assert.equal(base.includes('--no-skills'), false);
  assert.equal(base.includes('--no-rules'), false);
  assert.equal(base.includes('--cwd=/work/dir'), true);
  assert.equal(base.includes('--model=prov/model'), true);
  assert.equal(base.includes('--thinking=high'), true);
  assert.equal(base.includes('--no-tools'), true);
  assert.equal(base.includes('--tools=read,glob,grep,find,web_search'), true);

  const ws = buildRpcArgs({
    permissionMode: 'workspace-write',
    enableExtensions: true,
    enableSkills: false,
    enableRules: false,
  });
  assert.equal(ws.includes('--no-extensions'), false);
  assert.equal(ws.includes('--no-skills'), true);
  assert.equal(ws.includes('--no-rules'), true);
  assert.equal(ws.includes('--no-tools'), false);
  assert.equal(ws.includes('--tools=read,glob,grep,find,edit,write,bash,todo,web_search'), true);

  const full = buildRpcArgs({ permissionMode: 'full' });
  assert.equal(full.some((a) => a === '--no-tools' || a.startsWith('--tools=')), false);

  const resume = buildRpcArgs({ sessionId: 'sess-123', ephemeral: true });
  assert.equal(resume.includes('--resume=sess-123'), true);
  assert.equal(resume.includes('--no-session'), false);

  const ephemeral = buildRpcArgs({ ephemeral: true });
  assert.equal(ephemeral.includes('--no-session'), true);

  const custom = buildRpcArgs({ customTools: '  my_tool,other_tool  ', permissionMode: 'read-only' });
  assert.equal(custom.includes('--tools=my_tool,other_tool'), true);
  assert.equal(custom.includes('--no-tools'), false);
});

test('OmpRpcClient: ready → get_state → prompt 流式事件 → tool diff/durationMs 补齐 → prompt_result', async () => {
  const events = [];
  const stats = [];
  const modelChanges = [];
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, {
          sessionId: 'sess-full',
          model: { provider: 'prov', id: 'model' },
          isStreaming: false,
        });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    cwd: '/work',
    model: 'prov/model',
    thinking: 'high',
    permissionMode: 'read-only',
    spawn: harness.spawn,
  });
  const ready = await client.waitReady(1000);
  assert.equal(ready.type, 'ready');
  assert.equal(harness.last().args.includes('-p'), false);

  const run = client.runPrompt('stream full', {
    requestedModel: 'prov/model',
    onEvent: (ev) => events.push(ev),
    onStatsUpdate: (s) => stats.push(s),
    onModelChange: (info) => modelChanges.push(info),
  });
  const promptRec = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  assert.equal(promptRec.message, 'stream full');
  const child = harness.last().child;

  // get_state 补发的 session 事件应已到达
  await waitFor(() => events.some((e) => e.kind === 'session' && e.text === 'sess-full'));

  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_start', contentIndex: 0 },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'pondering' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_end', contentIndex: 0, duration: 50 },
  });
  child.send({
    type: 'tool_execution_start',
    toolCallId: 'call-1',
    toolName: 'edit',
    args: { path: 'src/a.js', line: 3 },
  });
  await tick(12);
  // RPC tool_execution_end 不带 args/durationMs，diff 在 result.details 中
  child.send({
    type: 'tool_execution_end',
    toolCallId: 'call-1',
    toolName: 'edit',
    result: {
      content: [{ type: 'text', text: 'patched' }],
      details: { diff: '@@ -1 +1 @@\n-old\n+new', path: 'src/a.js', firstChangedLine: 3 },
    },
  });
  // 工具执行后是新的 assistant 消息轮次，必须由 message_start 重置本轮工具标记
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'Hello ' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'world' },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [{ type: 'text', text: 'Hello world' }],
      usage: {
        input: 5,
        output: 10,
        cacheRead: 1,
        cacheWrite: 2,
        totalTokens: 18,
        reasoningTokens: 0,
        cost: { total: 0.02 },
      },
      duration: 100,
    },
  });
  child.send({
    type: 'prompt_result',
    id: promptRec.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });

  const res = await run;
  assert.equal(res.ok, true);
  assert.equal(res.terminationReason, 'completed');
  assert.equal(res.cancelled, false);
  assert.equal(res.answer, 'Hello world');
  assert.equal(res.sessionId, 'sess-full');
  assert.equal(res.model, 'prov/model');
  assert.equal(res.requestedModel, 'prov/model');
  assert.equal(res.fallback, false);
  assert.equal(res.exitCode, null);
  assert.equal(res.toolCount, 1);
  assert.equal(res.diffAdded, 1);
  assert.equal(res.diffRemoved, 1);
  assert.equal(res.costUsd, 0.02);
  assert.equal(res.usage.totalTokens, 18);
  assert.equal(typeof res.ttftMs, 'number');
  assert.equal(typeof res.durationMs, 'number');
  assert.equal(res.answerFromStream, false);
  assert.ok(res.ttftMs >= 0);
  assert.ok(stats.length > 0);
  assert.ok(Array.isArray(res.recentTools));

  const sessionEv = events.find((e) => e.kind === 'session');
  assert.equal(sessionEv.text, 'sess-full');
  assert.ok(events.find((e) => e.kind === 'thinking_start'));
  assert.ok(events.find((e) => e.kind === 'thinking' && e.text === 'pondering'));
  assert.equal(
    events.filter((e) => e.kind === 'text').map((e) => e.text).join(''),
    'Hello world'
  );
  const toolEv = events.find((e) => e.kind === 'tool' && e.callId === 'call-1');
  assert.ok(toolEv);
  assert.equal(toolEv.toolKind, 'edit');
  assert.equal(toolEv.filePath, 'src/a.js');
  assert.equal(toolEv.startedAt >= 0, true);

  const toolResult = events.find((e) => e.kind === 'tool_result' && e.callId === 'call-1');
  assert.ok(toolResult);
  assert.equal(toolResult.filePath, 'src/a.js');
  assert.equal(toolResult.firstLine, 3);
  assert.equal(toolResult.added, 1);
  assert.equal(toolResult.removed, 1);
  assert.equal(typeof toolResult.durationMs, 'number');
  assert.ok(toolResult.durationMs >= 0);
  assert.match(toolResult.diff, /\+new/);
  assert.equal(res.lastThinkingTail.includes('pondering'), true);

  await client.close();
});

test('OmpRpcClient: model_changed 缺模型名时由 message_start/end 同步 fallback', async () => {
  const events = [];
  const modelChanges = [];
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-fb', model: 'prov/req', isStreaming: false });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      }
    },
  });
  const client = new OmpRpcClient({ binPath: '/fake/omp', model: 'prov/req', spawn: harness.spawn });
  await client.waitReady(1000);
  const run = client.runPrompt('fallback task', {
    requestedModel: 'prov/req',
    onEvent: (ev) => events.push(ev),
    onModelChange: (info) => modelChanges.push(info),
  });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;
  // 真实协议中 model_changed 不带模型名
  child.send({ type: 'model_changed' });
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'fallback-model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'fallback answer' },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'fallback-model',
      content: [{ type: 'text', text: 'fallback answer' }],
    },
  });
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });

  const result = await run;
  assert.equal(result.ok, true);
  assert.equal(result.model, 'prov/fallback-model');
  assert.equal(result.requestedModel, 'prov/req');
  assert.equal(result.fallback, true);
  assert.equal(result.answer, 'fallback answer');
  const modelEv = events.find((e) => e.kind === 'model');
  assert.ok(modelEv);
  assert.equal(modelEv.from, 'prov/req');
  assert.equal(modelEv.to, 'prov/fallback-model');
  assert.equal(modelEv.fallback, true);
  assert.equal(modelChanges.at(-1).model, 'prov/fallback-model');
  await client.close();
});

test('OmpRpcClient: rpc_chunk 重组响应', async () => {
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        child.sendChunks(
          {
            type: 'response',
            id: cmd.id,
            command: 'get_state',
            success: true,
            data: { sessionId: 'sess-chunked', model: 'prov/model', isStreaming: false },
          },
          2
        );
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    model: 'prov/model',
    spawn: harness.spawn,
  });
  await client.waitReady(1000);
  const state = await client.getState();
  assert.equal(state.sessionId, 'sess-chunked');
  await client.close();
});

test('OmpRpcClient: 运行中并发 steer 与 btw 流式更新到 complete，且绝不污染主 answer', async () => {
  const events = [];
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-btw', model: 'prov/model', isStreaming: false });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      } else if (cmd.type === 'steer') {
        respondOk(cmd, child, {});
      } else if (cmd.type === 'btw') {
        respondOk(cmd, child, {
          record: {
            id: 'btw-1',
            question: cmd.question,
            answer: '',
            status: 'running',
            createdAt: 1,
            updatedAt: 1,
          },
        });
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    model: 'prov/model',
    spawn: harness.spawn,
  });
  await client.waitReady(1000);

  const run = client.runPrompt('main task', {
    requestedModel: 'prov/model',
    onEvent: (ev) => events.push(ev),
  });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;

  // 并发 steer
  const steerPromise = client.steer('focus on tests');
  const steerCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'steer'));
  assert.equal(steerCmd.message, 'focus on tests');
  await steerPromise;

  // 并发 btw：初始 running → delta → complete
  const updates = [];
  const btwPromise = client.askBtw({
    question: 'side question?',
    onBtwUpdate: (record) => updates.push({ ...record }),
  });
  const btwCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'btw'));
  assert.equal(btwCmd.question, 'side question?');
  await waitFor(() => updates.length >= 1);
  assert.equal(updates[0].status, 'running');
  assert.equal(updates[0].id, 'btw-1');

  child.send({ type: 'btw_delta', recordId: 'btw-1', delta: 'side ' });
  child.send({ type: 'btw_delta', recordId: 'btw-1', delta: 'answer' });
  await waitFor(() => updates.some((r) => r.answer === 'side answer'));
  assert.equal(updates.at(-1).status, 'running');

  const finalRecordFrame = {
    id: 'btw-1',
    question: 'side question?',
    answer: 'side answer final',
    status: 'complete',
    createdAt: 1,
    updatedAt: 9,
  };
  child.send({ type: 'btw_record', record: finalRecordFrame });
  const finalRecord = await btwPromise;
  assert.equal(finalRecord.id, 'btw-1');
  assert.equal(finalRecord.status, 'complete');
  assert.equal(finalRecord.answer, 'side answer final');
  assert.equal(updates.at(-1).status, 'complete');
  assert.equal(updates.at(-1).answer, 'side answer final');

  // 主运行继续输出并完成
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'MAIN answer' },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [{ type: 'text', text: 'MAIN answer' }],
    },
  });
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });

  const result = await run;
  assert.equal(result.ok, true);
  assert.equal(result.answer, 'MAIN answer');
  assert.equal(result.answer.includes('side'), false);
  assert.equal(result.currentTurnText, '');
  assert.equal(result.streamedText.includes('side'), false);
  assert.equal(
    events
      .filter((e) => e.kind === 'text')
      .map((e) => e.text)
      .join('')
      .includes('side'),
    false
  );
  await client.close();
});

test('OmpRpcClient: extension_ui_request 自动回复 cancelled:true 不挂起', async () => {
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') respondOk(cmd, child, { sessionId: 'sess-ui' });
    },
  });
  const client = new OmpRpcClient({ binPath: '/fake/omp', spawn: harness.spawn });
  await client.waitReady(1000);

  const statePromise = client.getState();
  const getStateCmd = await waitFor(() =>
    harness.last().commands.find((c) => c.type === 'get_state')
  );
  const child = harness.last().child;

  child.send({
    type: 'extension_ui_request',
    id: 'ui-1',
    method: 'confirm',
    title: 'Allow?',
    message: 'Proceed?',
  });
  child.send({
    type: 'extension_ui_request',
    id: 'ui-2',
    method: 'notify',
    message: 'just info',
  });
  child.send({
    type: 'extension_ui_request',
    id: 'ui-3',
    method: 'unknown_dialog',
    message: 'blocked?',
  });

  const replyLine = await waitFor(() =>
    harness
      .last()
      .commands.find((c) => c.type === 'extension_ui_response' && c.id === 'ui-1')
  );
  assert.deepEqual(replyLine, {
    type: 'extension_ui_response',
    id: 'ui-1',
    cancelled: true,
    timedOut: false,
  });
  const replyUi2 = await waitFor(() =>
    harness
      .last()
      .commands.find((c) => c.type === 'extension_ui_response' && c.id === 'ui-2')
  );
  assert.deepEqual(replyUi2, {
    type: 'extension_ui_response',
    id: 'ui-2',
    cancelled: true,
  });
  const replyUi3 = await waitFor(() =>
    harness
      .last()
      .commands.find((c) => c.type === 'extension_ui_response' && c.id === 'ui-3')
  );
  assert.deepEqual(replyUi3, {
    type: 'extension_ui_response',
    id: 'ui-3',
    cancelled: true,
  });

  respondOk(getStateCmd, child, { sessionId: 'sess-ui' });
  const state = await statePromise;
  assert.equal(state.sessionId, 'sess-ui');
  await client.close();
});

test('OmpRpcClient: prompt_result 早于尾轮 message_end/agent_end 到达时不丢尾帧总结', async () => {
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-grace', model: 'prov/model', isStreaming: false });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    model: 'prov/model',
    spawn: harness.spawn,
  });
  await client.waitReady(1000);
  let settled = false;
  const run = client.runPrompt('grace test', { requestedModel: 'prov/model' });
  run.then(() => {
    settled = true;
  });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;

  // 第 1 轮：开场白 + 工具调用
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '我先检查一下代码。' },
  });
  child.send({
    type: 'tool_execution_start',
    toolCallId: 'c1',
    toolName: 'read',
    args: { path: 'src/a.js' },
  });
  child.send({
    type: 'tool_execution_end',
    toolCallId: 'c1',
    toolName: 'read',
    result: { content: [{ type: 'text', text: 'ok' }] },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [
        { type: 'text', text: '我先检查一下代码。' },
        { type: 'toolCall', id: 'c1', name: 'read', arguments: '{}' },
      ],
      stopReason: 'toolUse',
    },
  });
  // prompt_result 提前到达（无尾轮总结、无 agent_end）→ 应进入 250ms 宽限
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });
  await tick(25);
  assert.equal(settled, false);

  // 尾轮总结在宽限内到达
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '最终总结：问题在 src/a.js。' },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [{ type: 'text', text: '最终总结：问题在 src/a.js。' }],
      usage: { input: 10, output: 20, cacheRead: 3, cacheWrite: 0, totalTokens: 33 },
    },
  });

  const res = await run;
  assert.equal(res.ok, true);
  assert.equal(res.terminationReason, 'completed');
  assert.equal(res.answer, '最终总结：问题在 src/a.js。');
  assert.equal(res.answer.includes('我先检查'), false);
  assert.equal(res.lastNarration, '我先检查一下代码。');
  assert.equal(res.answerMissing, false);
  assert.equal(res.usage.contextTokens, 13);
  assert.equal(res.liveActivity.phase, 'idle');
  await client.close();
});

test('OmpRpcClient: prompt_result 自带终局文本时直接写入 answer 并立即结算', async () => {
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-rpc-text', model: 'prov/model', isStreaming: false });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    model: 'prov/model',
    spawn: harness.spawn,
  });
  await client.waitReady(1000);
  const run = client.runPrompt('rpc text result', { requestedModel: 'prov/model' });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;

  child.send({
    type: 'tool_execution_start',
    toolCallId: 'c1',
    toolName: 'read',
    args: { path: 'src/a.js' },
  });
  child.send({
    type: 'tool_execution_end',
    toolCallId: 'c1',
    toolName: 'read',
    result: { content: [{ type: 'text', text: 'ok' }] },
  });
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
    text: 'RPC 自带终局总结',
  });

  const res = await run;
  assert.equal(res.ok, true);
  assert.equal(res.answer, 'RPC 自带终局总结');
  assert.equal(res.answerMissing, false);
  assert.equal(res.toolCount, 1);
  await client.close();
});

test('OmpRpcClient: 多轮工具后无终局总结返回 answerMissing 且 formatRunText 输出 NOTE', async () => {
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-missing', model: 'prov/model', isStreaming: false });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    model: 'prov/model',
    spawn: harness.spawn,
  });
  await client.waitReady(1000);
  const run = client.runPrompt('missing final summary', { requestedModel: 'prov/model' });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;

  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '我先看看项目结构。' },
  });
  child.send({
    type: 'tool_execution_start',
    toolCallId: 'c1',
    toolName: 'read',
    args: { path: 'src/a.js' },
  });
  child.send({
    type: 'tool_execution_end',
    toolCallId: 'c1',
    toolName: 'read',
    result: { content: [{ type: 'text', text: 'ok' }] },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [
        { type: 'text', text: '我先看看项目结构。' },
        { type: 'toolCall', id: 'c1', name: 'read', arguments: '{"path":"src/a.js"}' },
      ],
      stopReason: 'toolUse',
    },
  });
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });
  await tick(20);
  child.send({
    type: 'agent_end',
    messages: [
      { role: 'user', content: 'inspect repo' },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '我先看看项目结构。' }],
        stopReason: 'toolUse',
      },
      { role: 'toolResult', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'c1', name: 'read', arguments: '{"path":"src/a.js"}' }],
        stopReason: 'toolUse',
      },
      { role: 'toolResult', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
    ],
  });

  const res = await run;
  assert.equal(res.ok, true);
  assert.equal(res.answer, '');
  assert.equal(res.answerMissing, true);
  assert.equal(res.lastNarration, '我先看看项目结构。');
  assert.equal(res.toolCount, 1);
  assert.deepEqual(res.toolBreakdown, { read: 1, write: 0, other: 0 });
  const formatted = formatRunText(res);
  assert.ok(
    formatted.includes(
      '[NOTE] Subagent finished after 1 tool calls without a final summary message. Use omp_btw or inspect git diff / files directly.'
    )
  );
  assert.ok(formatted.includes('Recent steps: read(src/a.js)'));
  assert.ok(formatted.includes('Last pre-tool narration'));
  assert.equal(formatted.includes('\n\n我先看看项目结构。'), false);
  await client.close();
});

test('OmpRpcClient: rpc_chunk 与未知 extension_ui_request 重置 idle 并自动取消 UI', async () => {
  const harness = createHarness({
    onCommand(cmd, child) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-chunk-idle', model: 'prov/model', isStreaming: false });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    model: 'prov/model',
    spawn: harness.spawn,
  });
  await client.waitReady(1000);
  let settled = false;
  const run = client.runPrompt('chunk stream keeps idle alive', {
    requestedModel: 'prov/model',
    timeoutSec: 5,
    idleTimeoutSec: 0.2,
  });
  run.then(() => {
    settled = true;
  });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;
  const hasAbort = () => harness.last().commands.some((c) => c.type === 'abort');

  // 大帧分片未完成，每次到达都应重置 idle（200ms）
  await tick(100);
  child.send({
    type: 'rpc_chunk',
    chunkId: 'big-frame',
    index: 0,
    count: 4,
    data: Buffer.from('{"part":').toString('base64'),
  });
  await tick(110); // ~210ms > 原始 200ms
  assert.equal(settled, false);
  assert.equal(hasAbort(), false);

  // 未知 UI 请求：自动取消并重置 idle
  child.send({
    type: 'extension_ui_request',
    id: 'ui-unknown',
    method: 'mystery_prompt',
    message: 'blocked?',
  });
  const uiReply = await waitFor(() =>
    harness
      .last()
      .commands.find((c) => c.type === 'extension_ui_response' && c.id === 'ui-unknown')
  );
  assert.deepEqual(uiReply, {
    type: 'extension_ui_response',
    id: 'ui-unknown',
    cancelled: true,
  });
  await tick(110); // ~320ms：若 UI 请求未重置 idle 会在 ~300ms 超时
  assert.equal(settled, false);
  assert.equal(hasAbort(), false);

  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_end',
    message: {
      role: 'assistant',
      provider: 'prov',
      model: 'model',
      content: [{ type: 'text', text: 'chunk transfer done' }],
      usage: { input: 1, output: 1, totalTokens: 2 },
    },
  });
  child.send({
    type: 'prompt_result',
    id: promptCmd.id,
    agentInvoked: true,
    status: 'completed',
    sessionSettled: true,
  });

  const res = await run;
  assert.equal(res.ok, true);
  assert.equal(res.terminationReason, 'completed');
  assert.equal(res.answer, 'chunk transfer done');
  await client.close();
});

test('OmpRpcClient: abort 优雅取消保留半篇流式结论', async () => {
  const harness = createHarness({
    onCommand(cmd, child, record) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-abort' });
      } else if (cmd.type === 'prompt') {
        record.promptId = cmd.id;
        respondOk(cmd, child, { agentInvoked: true });
      } else if (cmd.type === 'abort') {
        respondOk(cmd, child, {});
        queueMicrotask(() => {
          child.send({
            type: 'prompt_result',
            id: record.promptId,
            agentInvoked: true,
            status: 'aborted',
            sessionSettled: true,
          });
        });
      }
    },
  });
  const client = new OmpRpcClient({ binPath: '/fake/omp', spawn: harness.spawn });
  await client.waitReady(1000);
  const run = client.runPrompt('abort me', { timeoutSec: 30, idleTimeoutSec: 30 });
  const promptCmd = await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '半篇结论：根因在' },
  });
  await tick(5);

  run.cancel();
  const result = await run;
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.terminationReason, 'cancelled');
  assert.equal(result.error, 'Cancelled by caller.');
  assert.equal(result.answer, '半篇结论：根因在');
  assert.equal(result.answerFromStream, true);
  assert.equal(result.exitCode, null);
  assert.ok(result.recentTools);
  assert.equal(
    harness.last().commands.some((c) => c.type === 'abort' && c.id !== promptCmd.id),
    true
  );
  assert.equal(child.killed, false);
  assert.equal(client.isAlive(), true);
  await client.close();
});

test('OmpRpcClient: 总超时先 abort，未归则 kill 且保留半篇流式结论', async () => {
  const harness = createHarness({
    onCommand(cmd, child, record) {
      if (cmd.type === 'get_state') {
        respondOk(cmd, child, { sessionId: 'sess-timeout' });
      } else if (cmd.type === 'prompt') {
        respondOk(cmd, child, { agentInvoked: true });
      } else if (cmd.type === 'abort') {
        record.aborted = true;
        // 故意不发送 prompt_result，触发 abort 宽限后强杀
      }
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    spawn: harness.spawn,
    abortGraceMs: 25,
    closeGraceMs: 30,
  });
  await client.waitReady(1000);
  const run = client.runPrompt('timeout me', { timeoutSec: 0.06, idleTimeoutSec: 0 });
  await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '半篇结论保留' },
  });
  await waitFor(() => harness.last().commands.some((c) => c.type === 'abort'));

  const result = await run;
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, false);
  assert.equal(result.terminationReason, 'timed_out');
  assert.match(result.error, /timed_out/);
  assert.equal(result.answer, '半篇结论保留');
  assert.equal(result.answerFromStream, true);
  assert.equal(child.killed, true);
  assert.equal(client.isAlive(), false);
});

test('OmpRpcClient: idleTimeoutSec 触发 idle_timeout 并保留半篇结论', async () => {
  const harness = createHarness({
    onCommand(cmd, child, record) {
      if (cmd.type === 'get_state') respondOk(cmd, child, { sessionId: 'sess-idle' });
      else if (cmd.type === 'prompt') respondOk(cmd, child, { agentInvoked: true });
      else if (cmd.type === 'abort') record.aborted = true;
    },
  });
  const client = new OmpRpcClient({
    binPath: '/fake/omp',
    spawn: harness.spawn,
    abortGraceMs: 20,
  });
  await client.waitReady(1000);
  const run = client.runPrompt('idle me', { timeoutSec: 5, idleTimeoutSec: 0.05 });
  await waitFor(() => harness.last().commands.find((c) => c.type === 'prompt'));
  const child = harness.last().child;
  child.send({
    type: 'message_start',
    message: { role: 'assistant', provider: 'prov', model: 'model' },
  });
  child.send({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '空闲中的半篇' },
  });
  const result = await run;
  assert.equal(result.terminationReason, 'idle_timeout');
  assert.equal(result.ok, false);
  assert.equal(result.answer, '空闲中的半篇');
  assert.equal(result.answerFromStream, true);
  assert.equal(child.killed, true);
});

function createPoolHarness(config = {}) {
  const spawns = [];
  const spawn = (bin, args, options) => {
    const index = spawns.length;
    const sessionId =
      typeof config.sessionIdFor === 'function'
        ? config.sessionIdFor(index)
        : config.sessionId || `sess-${index + 1}`;
    const record = {
      bin,
      args: [...args],
      options,
      commands: [],
      prompts: [],
      steers: [],
      btwQuestions: [],
      child: null,
      sessionId,
    };
    const child = createFakeChild({
      onLine: (cmd) => {
        record.commands.push(cmd);
        if (cmd.type === 'get_state') {
          respondOk(cmd, child, {
            sessionId,
            model: 'prov/model',
            isStreaming: false,
          });
        } else if (cmd.type === 'prompt') {
          record.prompts.push(cmd);
          respondOk(cmd, child, { agentInvoked: true });
          if (config.onPrompt) {
            config.onPrompt(cmd, child, record);
          } else if (config.autoCompletePrompt !== false) {
            queueMicrotask(() => {
              if (child.exitCode !== null) return;
              const text =
                typeof config.promptAnswer === 'function'
                  ? config.promptAnswer(cmd, record)
                  : config.promptAnswer || `answer:${cmd.message}`;
              completePrompt(child, cmd, text);
            });
          }
        } else if (cmd.type === 'steer') {
          record.steers.push(cmd.message);
          respondOk(cmd, child, {});
        } else if (cmd.type === 'abort') {
          respondOk(cmd, child, {});
        } else if (cmd.type === 'btw') {
          record.btwQuestions.push(cmd.question);
          const recordId =
            cmd.recordId || `btw-${index + 1}-${record.btwQuestions.length}`;
          const initial = {
            id: recordId,
            question: cmd.question,
            answer: '',
            status: 'running',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          respondOk(cmd, child, { record: initial });
          const finalAnswer =
            typeof config.btwAnswer === 'function'
              ? config.btwAnswer(cmd, record)
              : config.btwAnswer || `btw:${cmd.question}`;
          queueMicrotask(() => {
            if (child.exitCode !== null) return;
            child.send({ type: 'btw_delta', recordId, delta: finalAnswer });
            child.send({
              type: 'btw_record',
              record: { ...initial, answer: finalAnswer, status: 'complete', updatedAt: Date.now() },
            });
          });
        } else if (cmd.type === 'btw_cancel') {
          respondOk(cmd, child, { cancelled: true });
        } else if (cmd.type === 'set_model') {
          respondOk(cmd, child, { provider: cmd.provider, id: cmd.modelId });
        } else if (cmd.type === 'set_thinking_level') {
          respondOk(cmd, child, {});
        } else if (typeof config.onCommand === 'function') {
          config.onCommand(cmd, child, record);
        }
      },
      onStdinEnd: () => {
        if (config.autoExitOnStdinEnd !== false) {
          queueMicrotask(() => child.finish(0));
        }
      },
    });
    record.child = child;
    spawns.push(record);
    setImmediate(() => {
      if (child.exitCode === null) child.send({ type: 'ready', protocolVersion: 1 });
    });
    return child;
  };
  return { spawn, spawns };
}

const CORE_TURN_OPTS = {
  cwd: '/work/pool',
  model: 'prov/model',
  thinking: 'high',
  permissionMode: 'read-only',
  enableExtensions: false,
  enableSkills: true,
  enableRules: true,
};

test('RpcSessionPool: 保活期内复用活进程发 btw 与下一轮 prompt，不重复 spawn；disposeAll 清理', async () => {
  const harness = createPoolHarness({
    promptAnswer: (cmd) => `ans:${cmd.message}`,
    btwAnswer: (cmd) => `side:${cmd.question}`,
  });
  const pool = new RpcSessionPool({ spawn: harness.spawn, keepaliveMs: 5000, maxIdle: 6 });

  const turn1 = pool.executeTurn({ runId: 'r1', task: 'first', ...CORE_TURN_OPTS });
  const res1 = await turn1.promise;
  assert.equal(res1.ok, true);
  assert.equal(res1.answer, 'ans:first');
  assert.equal(res1.sessionId, 'sess-1');
  assert.equal(harness.spawns.length, 1);
  assert.equal(pool.entries.get('r1').status, 'idle');
  assert.equal(pool.findBySessionId('sess-1'), pool.entries.get('r1'));

  // 保活期内 btw 直接复用活进程（零冷启动）
  const updates = [];
  const btwRecord = await turn1.askBtw({
    question: 'why?',
    onBtwUpdate: (record) => updates.push({ ...record }),
  });
  assert.equal(harness.spawns.length, 1);
  assert.equal(btwRecord.status, 'complete');
  assert.equal(btwRecord.answer, 'side:why?');
  assert.equal(updates[0].status, 'running');
  assert.equal(updates.at(-1).status, 'complete');
  assert.equal(harness.spawns[0].btwQuestions.includes('why?'), true);
  assert.equal(pool.entries.get('r1').status, 'idle');

  // 下一轮 prompt 同样复用同一活进程
  const turn2 = pool.executeTurn({ runId: 'r1', task: 'second', ...CORE_TURN_OPTS });
  const res2 = await turn2.promise;
  assert.equal(res2.ok, true);
  assert.equal(res2.answer, 'ans:second');
  assert.equal(harness.spawns.length, 1);
  assert.equal(harness.spawns[0].prompts.length, 2);
  assert.equal(pool.entries.get('r1').status, 'idle');

  await pool.disposeAll();
  assert.equal(pool.entries.size, 0);
  await waitFor(() => harness.spawns[0].child.stdinEnded === true);
});

test('RpcSessionPool: 运行中可 steer 与 busy 中复用发起 btw', async () => {
  const harness = createPoolHarness({ autoCompletePrompt: false });
  const pool = new RpcSessionPool({ spawn: harness.spawn, keepaliveMs: 5000, maxIdle: 6 });

  const turn = pool.executeTurn({ runId: 'r-busy', task: 'work', ...CORE_TURN_OPTS });
  const promptCmd = await waitFor(() =>
    harness.spawns[0].commands.find((c) => c.type === 'prompt')
  );
  assert.ok(promptCmd);

  const steerPromise = turn.steer('change direction');
  await waitFor(() => harness.spawns[0].commands.some((c) => c.type === 'steer'));
  await steerPromise;
  assert.deepEqual(harness.spawns[0].steers, ['change direction']);

  // busy 运行中 askBtw 复用同一活客户端
  const btwRecord = await turn.askBtw({ question: 'busy side question' });
  assert.equal(harness.spawns.length, 1);
  assert.equal(btwRecord.status, 'complete');
  assert.equal(btwRecord.answer, 'btw:busy side question');
  assert.equal(pool.entries.get('r-busy').status, 'running');

  completePrompt(harness.spawns[0].child, promptCmd, 'final main answer');
  const res = await turn.promise;
  assert.equal(res.ok, true);
  assert.equal(res.answer, 'final main answer');
  assert.equal(pool.entries.get('r-busy').status, 'idle');

  await assert.rejects(() => pool.steer('r-busy', 'too late'), /not currently running/);
  await pool.disposeAll();
});

test('RpcSessionPool: 保活超时后自动关闭并清理条目；keepalive 支持环境变量覆盖', async () => {
  const previous = process.env.OMP_BRIDGE_RPC_KEEPALIVE_SEC;
  process.env.OMP_BRIDGE_RPC_KEEPALIVE_SEC = '0.08';
  try {
    const harness = createPoolHarness({});
    const pool = new RpcSessionPool({ spawn: harness.spawn, maxIdle: 2 });
    assert.equal(pool.keepaliveMs, 80);

    const turn = pool.executeTurn({ runId: 'r-expire', task: 'hi', ...CORE_TURN_OPTS });
    const res = await turn.promise;
    assert.equal(res.ok, true);
    assert.equal(pool.entries.get('r-expire').status, 'idle');

    await waitFor(() => !pool.entries.has('r-expire'), 1000);
    await waitFor(() => harness.spawns[0].child.stdinEnded === true, 1000);
    assert.equal(pool.entries.size, 0);
    await pool.disposeAll();
  } finally {
    if (previous === undefined) delete process.env.OMP_BRIDGE_RPC_KEEPALIVE_SEC;
    else process.env.OMP_BRIDGE_RPC_KEEPALIVE_SEC = previous;
  }
});

test('RpcSessionPool: 超过 maxIdle 时 LRU 淘汰最老空闲进程', async () => {
  const harness = createPoolHarness({});
  const pool = new RpcSessionPool({ spawn: harness.spawn, keepaliveMs: 60000, maxIdle: 2 });

  for (const id of ['r1', 'r2', 'r3']) {
    const turn = pool.executeTurn({ runId: id, task: `task ${id}`, ...CORE_TURN_OPTS });
    const res = await turn.promise;
    assert.equal(res.ok, true);
    await tick(2);
  }

  assert.deepEqual([...pool.entries.keys()].sort(), ['r2', 'r3']);
  assert.equal(pool.entries.has('r1'), false);
  await waitFor(() => harness.spawns[0].child.stdinEnded === true, 1000);
  assert.equal(harness.spawns[1].child.stdinEnded, false);
  assert.equal(harness.spawns[2].child.stdinEnded, false);
  await pool.disposeAll();
});

test('RpcSessionPool: 过期后 askBtw 自动带 --resume 拉起新进程并转入短保活', async () => {
  const harness = createPoolHarness({ sessionId: 'sess-resume' });
  const pool = new RpcSessionPool({ spawn: harness.spawn, keepaliveMs: 40, maxIdle: 2 });

  const turn = pool.executeTurn({ runId: 'r-resume', task: 'first', ...CORE_TURN_OPTS });
  const res = await turn.promise;
  assert.equal(res.sessionId, 'sess-resume');
  await waitFor(() => !pool.entries.has('r-resume'), 1000);
  assert.equal(harness.spawns.length, 1);

  // 过期后通过同一 run 的 handle 发起 btw：应记住 sessionId 自动 --resume
  const record = await turn.askBtw({ question: 'after expiry?' });
  assert.equal(record.status, 'complete');
  assert.equal(record.answer, 'btw:after expiry?');
  assert.equal(harness.spawns.length, 2);
  assert.equal(harness.spawns[1].args.includes('--resume=sess-resume'), true);
  assert.equal(harness.spawns[1].args.includes('-p'), false);
  assert.equal(pool.entries.get('r-resume').status, 'idle');

  await pool.disposeAll();
  await waitFor(() => harness.spawns.every((s) => s.child.stdinEnded === true), 1000);
});

test('RpcSessionPool: disposeAll 优雅清理活跃与保活进程', async () => {
  const harness = createPoolHarness({ autoCompletePrompt: false });
  const pool = new RpcSessionPool({ spawn: harness.spawn, keepaliveMs: 5000, maxIdle: 6 });

  const idleTurn = pool.executeTurn({ runId: 'r-idle', task: 'idle first', ...CORE_TURN_OPTS });
  const idlePrompt = await waitFor(() =>
    harness.spawns[0].commands.find((c) => c.type === 'prompt')
  );
  completePrompt(harness.spawns[0].child, idlePrompt, 'idle done');
  const idleRes = await idleTurn.promise;
  assert.equal(idleRes.ok, true);
  assert.equal(pool.entries.get('r-idle').status, 'idle');

  const activeTurn = pool.executeTurn({ runId: 'r-active', task: 'active now', ...CORE_TURN_OPTS });
  await waitFor(() => harness.spawns[1]?.commands.some((c) => c.type === 'prompt'));
  assert.equal(harness.spawns.length, 2);

  await pool.disposeAll();
  assert.equal(pool.entries.size, 0);
  await waitFor(() => harness.spawns.every((s) => s.child.stdinEnded === true), 1000);
  const activeRes = await activeTurn.promise;
  assert.equal(activeRes.ok, false);
  await assert.rejects(() => pool.askBtw({ runId: 'r-idle', question: 'no client' }), /No live RPC session/);
});

test('MCP stdio: omp_steer/omp_btw 对模型可见、UI 工具保持 app-only、错误调用优雅返回且干净退出', async () => {
  const mcpPath = fileURLToPath(new URL('../omp-mcp.mjs', import.meta.url));
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'omp-mcp-smoke-'));
  const child = spawn(process.execPath, [mcpPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      OMP_BRIDGE_RUNS_DIR: path.join(tmpDir, 'runs'),
      OMP_AGENT_DIR: path.join(tmpDir, 'agent'),
    },
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  let buf = '';
  let nextId = 0;
  const pending = new Map();
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg?.id === undefined || !pending.has(msg.id)) continue;
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`RPC error ${msg.error.code}: ${msg.error.message}\n${stderr}`));
      else resolve(msg.result);
    }
  });

  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  const request = (method, params) => {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP ${method} timed out\n${stderr}`));
      }, 5000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };

  try {
    const init = await request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'omp-rpc-test', version: '0.0.0' },
    });
    assert.equal(init.serverInfo.name, 'agy-omp-bridge');
    assert.match(init.instructions, /omp_steer/);
    assert.match(init.instructions, /omp_btw/);

    const { tools } = await request('tools/list', {});
    const byName = new Map(tools.map((t) => [t.name, t]));
    const appVisibility = (tool) => tool?._meta?.ui?.visibility;
    const isAppOnly = (tool) => Array.isArray(appVisibility(tool)) && appVisibility(tool).includes('app');

    const steer = byName.get('omp_steer');
    const btw = byName.get('omp_btw');
    assert.ok(steer, 'omp_steer should be listed');
    assert.ok(btw, 'omp_btw should be listed');
    assert.equal(isAppOnly(steer), false, 'omp_steer must be model-visible');
    assert.equal(isAppOnly(btw), false, 'omp_btw must be model-visible');
    assert.deepEqual(steer.inputSchema.required, ['message']);
    assert.deepEqual(Object.keys(steer.inputSchema.properties).sort(), ['job_id', 'message', 'run_id']);
    assert.deepEqual(btw.inputSchema.required, ['question']);
    assert.deepEqual(
      Object.keys(btw.inputSchema.properties).sort(),
      ['cwd', 'job_id', 'question', 'record_id', 'run_id', 'session_id']
    );
    for (const name of ['omp_ui_run_steer', 'omp_ui_run_btw', 'omp_ui_run_btw_cancel']) {
      const tool = byName.get(name);
      assert.ok(tool, `${name} should be listed`);
      assert.deepEqual(appVisibility(tool), ['app'], `${name} must stay app-only`);
    }

    const callTool = (name, args) => request('tools/call', { name, arguments: args });

    const steerMissingMessage = await callTool('omp_steer', { job_id: 'omp_missing' });
    assert.equal(steerMissingMessage.isError, true);
    assert.equal(steerMissingMessage.structuredContent.ok, false);
    assert.equal(steerMissingMessage.structuredContent.job_id, 'omp_missing');

    const steerMissingId = await callTool('omp_steer', { message: 'tighten scope' });
    assert.equal(steerMissingId.isError, true);
    assert.equal(steerMissingId.structuredContent.ok, false);

    const steerUnknown = await callTool('omp_steer', { job_id: 'omp_does_not_exist', message: 'tighten scope' });
    assert.equal(steerUnknown.isError, true);
    assert.equal(steerUnknown.structuredContent.ok, false);
    assert.equal(steerUnknown.structuredContent.job_id, 'omp_does_not_exist');
    assert.match(steerUnknown.structuredContent.error, /not currently running/);

    const btwMissingQuestion = await callTool('omp_btw', { job_id: 'omp_missing' });
    assert.equal(btwMissingQuestion.isError, true);
    assert.equal(btwMissingQuestion.structuredContent.ok, false);

    const btwMissingTarget = await callTool('omp_btw', { question: 'what changed?' });
    assert.equal(btwMissingTarget.isError, true);
    assert.equal(btwMissingTarget.structuredContent.ok, false);

    const btwUnknownRun = await callTool('omp_btw', { job_id: 'omp_does_not_exist', question: 'what changed?' });
    assert.equal(btwUnknownRun.isError, true);
    assert.equal(btwUnknownRun.structuredContent.ok, false);
    assert.match(btwUnknownRun.structuredContent.error, /not found/i);

    assert.deepEqual(await request('ping', {}), {}, 'server must stay alive after error tool calls');
  } finally {
    child.stdin.end();
    let killTimer = null;
    const exit = await Promise.race([
      exited,
      new Promise((resolve) => {
        killTimer = setTimeout(() => {
          child.kill();
          resolve({ code: null, signal: 'killed' });
        }, 5000);
      }),
    ]);
    clearTimeout(killTimer);
    rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(exit.code, 0, `expected clean exit 0, got ${JSON.stringify(exit)}\n${stderr}`);
  }
});
