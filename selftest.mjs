#!/usr/bin/env node
// End-to-end self-test for agy-omp-bridge over real MCP stdio JSON-RPC.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, 'omp-mcp.mjs');

class McpClient {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
    this.progress = [];
    this.proc = spawn(process.execPath, [SERVER], {
      cwd: HERE,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc.stderr.on('data', (d) => process.stderr.write(d));
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.method === 'notifications/progress') {
        this.progress.push(msg.params);
        return;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  close() {
    try {
      this.proc.stdin.end();
      this.proc.kill();
    } catch {
      /* ignore */
    }
  }
}

const client = new McpClient();
try {
  console.log('1. Testing initialize & tools/list...');
  const init = await client.request('initialize', {
    protocolVersion: '2025-03-26',
    clientInfo: { name: 'selftest', version: '1.0' },
  });
  assert.equal(init.serverInfo.name, 'agy-omp-bridge');

  const { tools } = await client.request('tools/list');
  const names = tools.map((t) => t.name);
  for (const req of ['omp_list_models', 'omp_run', 'omp_run_parallel', 'omp_start', 'omp_wait', 'omp_cancel', 'omp_open_panel']) {
    assert(names.includes(req), `Missing tool ${req}`);
  }
  console.log(`   OK (${tools.length} tools registered)`);

  console.log('2. Testing MCP App resource ui://omp-bridge/panel.html...');
  const resRead = await client.request('resources/read', { uri: 'ui://omp-bridge/panel.html' });
  const html = resRead.contents[0].text;
  assert(html.length > 5000, 'Bundled UI HTML looks too small');
  assert(!html.includes('/*__INLINE_JS__*/'), 'Unreplaced JS placeholder');
  assert(!html.includes('/*__INLINE_CSS__*/'), 'Unreplaced CSS placeholder');
  console.log(`   OK (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB self-contained HTML)`);

  console.log('3. Testing omp_list_models + live OpenCode Go quota...');
  const listRes = await client.request('tools/call', {
    name: 'omp_list_models',
    arguments: { include_quota: true },
  });
  assert(!listRes.isError, 'omp_list_models returned error');
  const ocgo = listRes.structuredContent.providers.find((p) => p.id === 'opencode-go');
  assert(ocgo, 'opencode-go provider not discovered');
  const ocgoIds = ocgo.models.map((m) => m.id);
  assert(ocgoIds.includes('deepseek-v4.1-flash'), 'deepseek-v4.1-flash missing');
  assert(ocgoIds.includes('muse-ember-1.1'), 'muse-ember-1.1 missing');
  console.log(`   OK (opencode-go: ${ocgo.models.length} models; quota.ok=${listRes.structuredContent.quota?.ok})`);

  console.log('4. Testing omp_run_parallel with DeepSeek V4.1 Flash + Muse Ember 1.1 simultaneously...');
  const parRes = await client.request('tools/call', {
    name: 'omp_run_parallel',
    arguments: {
      cwd: HERE,
      thinking: 'off',
      permission_mode: 'read-only',
      tasks: [
        {
          id: 'ds_check',
          model: 'opencode-go/deepseek-v4.1-flash',
          task: 'Reply with exactly: DS_OK',
        },
        {
          id: 'muse_check',
          model: 'opencode-go/muse-ember-1.1',
          task: 'Reply with exactly: MUSE_OK',
        },
      ],
    },
  });
  assert(!parRes.isError, `omp_run_parallel failed: ${parRes.content[0]?.text}`);
  assert.equal(parRes.structuredContent.succeeded, 2, 'Expected both parallel models to succeed');
  for (const r of parRes.structuredContent.results) {
    assert(r.sessionId, `Missing sessionId for ${r.id}`);
    console.log(`   -> ${r.id}: model=${r.model}, dur=${(r.durationMs / 1000).toFixed(1)}s, ans=${JSON.stringify(r.answer)}, session=${r.sessionId}`);
  }

  console.log('5. Testing omp_start + omp_wait async background job...');
  const startRes = await client.request('tools/call', {
    name: 'omp_start',
    arguments: {
      cwd: HERE,
      model: 'opencode-go/muse-ember-1.1',
      thinking: 'off',
      permission_mode: 'read-only',
      task: 'Reply with exactly: ASYNC_OK',
    },
  });
  assert(!startRes.isError, 'omp_start failed');
  const jobId = startRes.structuredContent.job_id;
  const waitRes = await client.request('tools/call', {
    name: 'omp_wait',
    arguments: { job_id: jobId },
  });
  assert(!waitRes.isError, 'omp_wait failed');
  assert.equal(waitRes.structuredContent.jobs[0].ok, true, 'Async job did not succeed');
  console.log(`   -> ${jobId}: ans=${JSON.stringify(waitRes.structuredContent.jobs[0].answer)}`);

  console.log('\nALL SELFTESTS PASSED!');
} finally {
  client.close();
}
