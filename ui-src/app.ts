import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

interface QuotaWindow {
  key: string;
  label?: string;
  percent: number | null;
  resetsAt: string | null;
}

interface ModelItem {
  id: string;
  fullId: string;
  name: string;
  reasoning: boolean;
  contextWindow: number | null;
}

interface Snapshot {
  version: string;
  binary: { ok: boolean; binPath: string | null; version: string | null; error: string | null };
  effective: {
    defaultModel: string | null;
    defaultThinking: string;
    defaultPermissionMode: string;
    maxConcurrent: number;
    defaultTimeout: number;
    startupTimeout: number;
    idleTimeout: number;
    enableExtensions: boolean;
    enableSkills: boolean;
    enableRules: boolean;
  };
  roles: Record<string, string>;
  providers: Array<{ id: string; authenticated: boolean; models: ModelItem[] }>;
  quota: { ok: boolean; keySource: string | null; error: string | null; windows: QuotaWindow[] };
  pool: { active: number; max: number; queued: number; hardCap: number };
  runs: Array<any>;
}

const app = new App({ name: 'OMP Bridge', version: '0.1.0' });

let snapshot: Snapshot | null = null;
let selectedRunId: string | null = null;
let replySessionId: string | null = null;
let replyCwd: string | null = null;
let pollTimer: number | null = null;
let modelSearchQuery = '';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortModel(model: string | null | undefined): string {
  if (!model) return 'default';
  const idx = model.indexOf('/');
  return idx >= 0 ? model.slice(idx + 1) : model;
}

function fmtDur(ms: number | null | undefined): string {
  if (typeof ms !== 'number') return '';
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function fmtReset(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function isEmbeddingModel(id: string): boolean {
  return /embedding/i.test(id);
}

// Lightweight safe Markdown renderer for omp answers
function renderMarkdown(md: string): string {
  const src = String(md || '').replace(/\r\n/g, '\n');
  const codeBlocks: string[] = [];
  const placeholderText = src.replace(/```([A-Za-z0-9_-]*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000CODE_${idx}\u0000`;
  });

  const inline = (line: string) => {
    let out = esc(line);
    out = out.replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`);
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return out;
  };

  const lines = placeholderText.split('\n');
  const html: string[] = [];
  let inUl = false;
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) {
      html.push(`<p>${para.map(inline).join('<br/>')}</p>`);
      para = [];
    }
  };
  const closeUl = () => {
    if (inUl) {
      html.push('</ul>');
      inUl = false;
    }
  };

  for (const line of lines) {
    const codeMatch = /^\u0000CODE_(\d+)\u0000$/.exec(line.trim());
    if (codeMatch) {
      flushPara();
      closeUl();
      html.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }
    if (!line.trim()) {
      flushPara();
      closeUl();
      continue;
    }
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) {
      flushPara();
      closeUl();
      const lvl = h[1].length;
      html.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }
    const li = /^\s*[-*]\s+(.+)$/.exec(line);
    if (li) {
      flushPara();
      if (!inUl) {
        html.push('<ul>');
        inUl = true;
      }
      html.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    closeUl();
    para.push(line);
  }
  flushPara();
  closeUl();
  return html.join('');
}

async function callTool<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const txt = (res.content || []).map((c: any) => c.text || '').join('\n');
    throw new Error(txt || `Tool ${name} failed`);
  }
  return (res.structuredContent ?? null) as T;
}

function updatePoolBadge(pool: Snapshot['pool']) {
  const el = $('pool-pill');
  el.textContent = `${pool.active}/${pool.max}${pool.queued ? ` +${pool.queued}` : ''}`;
  el.classList.toggle('busy', pool.active > 0 || pool.queued > 0);
}

function renderQuota(quota: Snapshot['quota']) {
  const box = $('quota-inline');
  if (!quota || !quota.ok) {
    box.title = quota?.error || 'OpenCode Go 额度暂不可用';
    box.innerHTML = `<span class="muted-xs">ocgo 未连接</span>`;
    return;
  }
  const shortLabel: Record<string, string> = { rolling: '5h', weekly: '周', monthly: '月' };
  const tipLines = quota.windows.map(
    (w) => `${shortLabel[w.key] || w.key}: ${w.percent === null ? '?' : `${Math.round(w.percent)}%`}${w.resetsAt ? ` (重置 ${fmtReset(w.resetsAt)})` : ''}`
  );
  if (quota.keySource) tipLines.push(`来源: ${quota.keySource}`);
  box.title = tipLines.join('\n');

  box.innerHTML = quota.windows
    .map((w) => {
      const pct = w.percent === null || w.percent === undefined ? 0 : Math.min(100, Math.max(0, w.percent));
      return `
        <span class="q-chip">
          <span>${esc(shortLabel[w.key] || w.label || w.key)}</span>
          <span class="q-mini-bar"><span class="q-mini-fill ${pct >= 85 ? 'high' : ''}" style="width:${pct}%"></span></span>
          <strong>${w.percent === null ? '?' : `${Math.round(pct)}%`}</strong>
        </span>
      `;
    })
    .join('');
}

function populateModelSelects(snap: Snapshot) {
  const opts: string[] = ['<option value="">默认 (config.yml)</option>'];
  for (const prov of snap.providers) {
    const chatModels = prov.models.filter((m) => !isEmbeddingModel(m.id));
    if (chatModels.length === 0) continue;
    opts.push(`<optgroup label="${esc(prov.id)}">`);
    for (const m of chatModels) {
      opts.push(`<option value="${esc(m.fullId)}">${esc(m.fullId)}</option>`);
    }
    opts.push('</optgroup>');
  }
  const html = opts.join('');
  const directSel = $<HTMLSelectElement>('direct-model');
  const setSel = $<HTMLSelectElement>('set-model');
  const prevDirect = directSel.value;
  directSel.innerHTML = html;
  setSel.innerHTML = html;
  setSel.value = snap.effective.defaultModel || '';
  directSel.value = prevDirect || snap.effective.defaultModel || '';
}

function renderComposerContext() {
  const ctxEl = $('composer-ctx');
  if (replySessionId) {
    ctxEl.hidden = false;
    $('ctx-session-label').textContent = `续聊会话 ${replySessionId.slice(0, 12)}…`;
  } else {
    ctxEl.hidden = true;
  }
}

function renderWelcome() {
  $('ws-head').hidden = true;
  const activeModel = $<HTMLSelectElement>('direct-model').value || snapshot?.effective.defaultModel || '';
  const pinned = getPinnedModels(snapshot);

  $('run-detail').innerHTML = `
    <div class="welcome">
      <div class="welcome-mark">π</div>
      <h2>OMP 无头工作台</h2>
      <p>在下方输入任务直发本机 omp（0 AGY Token），或点击左侧查看 Antigravity 派发的子任务流。</p>
      <div class="quick-models">
        ${pinned
          .slice(0, 4)
          .map(
            (m) => `
          <button class="quick-chip ${activeModel === m.fullId ? 'active' : ''}" data-pick-model="${esc(m.fullId)}" type="button">
            ${esc(m.id)}
          </button>
        `
          )
          .join('')}
      </div>
    </div>
  `;

  $('run-detail').querySelectorAll<HTMLButtonElement>('[data-pick-model]').forEach((btn) => {
    btn.onclick = () => {
      const val = btn.dataset.pickModel || '';
      $<HTMLSelectElement>('direct-model').value = val;
      renderWelcome();
      $<HTMLTextAreaElement>('direct-task').focus();
    };
  });
}

function renderRunsList(runs: any[]) {
  const el = $('runs-list');
  if (!runs || runs.length === 0) {
    el.innerHTML = '<div class="empty-sm">暂无运行记录</div>';
    return;
  }
  el.innerHTML = runs
    .map(
      (r) => `
      <div class="run-row ${esc(r.status)} ${r.id === selectedRunId ? 'selected' : ''}" data-run-id="${esc(r.id)}">
        <div class="run-row-title">${esc(r.task)}</div>
        <div class="run-row-sub">
          <span class="run-row-model">${esc(shortModel(r.model))}</span>
          <span>${esc(fmtDur(r.durationMs) || r.status)}</span>
        </div>
      </div>
    `
    )
    .join('');

  el.querySelectorAll<HTMLElement>('.run-row').forEach((node) => {
    node.onclick = () => {
      selectedRunId = node.dataset.runId || null;
      renderRunsList(runs);
      if (selectedRunId) void loadRunDetail(selectedRunId);
    };
  });
}

async function loadRunDetail(runId: string) {
  const wsHead = $('ws-head');
  const box = $('run-detail');
  try {
    const detail = await callTool<{ run: any; events: any[] }>('omp_ui_run_detail', { run_id: runId });
    if (!detail?.run) return;
    const r = detail.run;
    const isLive = r.status === 'running' || r.status === 'queued';
    const resumeCmd = r.sessionId ? `omp --resume ${r.sessionId}` : '';

    // Bind bottom composer to continue this session if available
    replySessionId = r.sessionId || null;
    replyCwd = r.cwd || null;
    if (r.cwd && !$<HTMLInputElement>('direct-cwd').value.trim()) {
      $('cwd-chip-text').textContent = r.cwd.split(/[\\/]/).filter(Boolean).pop() || '目录';
    }
    renderComposerContext();

    wsHead.hidden = false;
    const metaBits = [
      r.thinking ? `thinking:${r.thinking}` : null,
      r.permissionMode || null,
      r.usage?.totalTokens ? `${r.usage.totalTokens.toLocaleString()} tok` : null,
      fmtDur(r.durationMs) || null,
    ].filter(Boolean);

    wsHead.innerHTML = `
      <div class="ws-meta">
        <span class="status-dot ${esc(r.status)}"></span>
        <span class="ws-model">${esc(r.model || 'default')}</span>
        <span class="ws-sub" title="${esc(r.cwd)}">${esc(metaBits.join(' · '))}</span>
      </div>
      <div class="ws-actions">
        ${isLive ? `<button class="btn-danger btn-sm" id="btn-stop-run" type="button">停止</button>` : ''}
        ${resumeCmd ? `<button class="btn-ghost btn-sm" id="btn-copy-resume" type="button" title="${esc(resumeCmd)}">复制 Tern 接管</button>` : ''}
      </div>
    `;

    // Filter trace events: keep thinking, tool, tool_result, tool_error (avoid duplicating final answer & session noise)
    const traceEvents = (detail.events || []).filter(
      (ev) => ev.kind === 'thinking' || ev.kind === 'tool' || ev.kind === 'tool_result' || ev.kind === 'tool_error'
    );
    const liveStreamText = isLive
      ? (detail.events || [])
          .filter((ev) => ev.kind === 'text')
          .map((ev) => ev.text)
          .join('')
      : '';

    const answerContent = r.answer || liveStreamText;
    const toolCount = traceEvents.filter((e) => e.kind === 'tool').length;

    const traceHtml = traceEvents.length
      ? `
        <details class="trace-details" ${isLive ? 'open' : ''}>
          <summary>
            <span>执行过程（${toolCount > 0 ? `${toolCount} 次工具调用 · ` : ''}${traceEvents.length} 条记录）</span>
            <span>展开/收起</span>
          </summary>
          <div class="trace-body">
            ${traceEvents
              .map(
                (ev) => `
              <div class="trace-item ${esc(ev.kind)}">
                ${ev.title ? `<div class="trace-item-head">${esc(ev.kind)} · ${esc(ev.title)}</div>` : ''}
                <div>${esc(ev.text)}</div>
              </div>
            `
              )
              .join('')}
          </div>
        </details>
      `
      : '';

    box.innerHTML = `
      <div class="msg-prompt">${esc(r.task)}</div>
      ${traceHtml}
      ${isLive ? `<div class="running-indicator"><span class="spinner"></span><span>omp 正在执行 (${esc(r.status)})…</span></div>` : ''}
      ${r.error ? `<div class="msg-error">${esc(r.error)}</div>` : ''}
      ${answerContent ? `<div class="msg-answer">${renderMarkdown(answerContent)}</div>` : ''}
    `;

    const stopBtn = document.getElementById('btn-stop-run');
    if (stopBtn) {
      stopBtn.onclick = async () => {
        await callTool('omp_ui_run_stop', { run_id: r.id });
        await refreshRuns();
        await loadRunDetail(r.id);
      };
    }
    const copyBtn = document.getElementById('btn-copy-resume');
    if (copyBtn && resumeCmd) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(resumeCmd);
          copyBtn.textContent = '已复制 ✓';
          setTimeout(() => (copyBtn.textContent = '复制 Tern 接管'), 1500);
        } catch {
          copyBtn.textContent = resumeCmd;
        }
      };
    }
  } catch (err: any) {
    box.innerHTML = `<div class="msg-error">${esc(err?.message || String(err))}</div>`;
  }
}

function getPinnedModels(snap: Snapshot | null): Array<ModelItem & { provider: string; roleTag?: string }> {
  if (!snap) return [];
  const all = new Map<string, ModelItem & { provider: string }>();
  for (const p of snap.providers) {
    for (const m of p.models) all.set(m.fullId, { ...m, provider: p.id });
  }
  const picked: Array<ModelItem & { provider: string; roleTag?: string }> = [];
  const seen = new Set<string>();
  const add = (fullId: string, roleTag?: string) => {
    const clean = fullId.replace(/:(off|minimal|low|medium|high|xhigh|max)$/i, '');
    if (seen.has(clean) || !all.has(clean)) return;
    seen.add(clean);
    picked.push({ ...all.get(clean)!, roleTag });
  };

  if (snap.roles?.default) add(snap.roles.default, 'default');
  if (snap.roles?.smol) add(snap.roles.smol, 'smol');
  add('opencode-go/deepseek-v4.1-flash', 'DS');
  add('opencode-go/muse-ember-1.1', 'Muse');
  add('opencode-go/deepseek-v4-pro');
  add('deepseek/deepseek-flash');
  return picked;
}

function renderSettingsCatalog(snap: Snapshot) {
  const currentDefault = snap.effective.defaultModel || '';
  const pinned = getPinnedModels(snap);

  $('pinned-models').innerHTML = pinned
    .map((m) => {
      const isActive = currentDefault === m.fullId;
      const ctx = m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : '';
      return `
        <button class="pinned-card ${isActive ? 'active' : ''}" data-set-default="${esc(m.fullId)}" type="button">
          <div class="pinned-top">
            <span class="pinned-id">${esc(m.id)}</span>
            <span class="pinned-tag">${isActive ? '当前默认 ✓' : esc(m.roleTag || m.provider)}</span>
          </div>
          <div class="pinned-meta">${esc(m.provider)}${ctx ? ` · ${ctx}` : ''}</div>
        </button>
      `;
    })
    .join('');

  $('pinned-models').querySelectorAll<HTMLButtonElement>('[data-set-default]').forEach((btn) => {
    btn.onclick = () => {
      $<HTMLSelectElement>('set-model').value = btn.dataset.setDefault || '';
      void saveSettings();
    };
  });

  const q = modelSearchQuery.trim().toLowerCase();
  const cat = $('catalog-list');
  cat.innerHTML = snap.providers
    .map((p) => {
      const filtered = p.models.filter((m) => {
        if (!q && isEmbeddingModel(m.id)) return false;
        if (!q) return true;
        return m.fullId.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
      });
      if (filtered.length === 0) return '';
      const openAttr = q ? 'open' : '';
      return `
        <details class="prov-details" ${openAttr}>
          <summary>
            <span>${esc(p.id)}</span>
            <span class="prov-count">${filtered.length} 个模型</span>
          </summary>
          <div class="prov-list">
            ${filtered
              .map((m) => {
                const isActive = currentDefault === m.fullId;
                const ctx = m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : '';
                return `
                  <div class="model-row ${isActive ? 'active' : ''}" data-set-default="${esc(m.fullId)}">
                    <span class="model-row-id">${esc(m.id)}</span>
                    <span class="model-row-meta">${isActive ? '默认 ✓ · ' : ''}${esc(ctx)}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
        </details>
      `;
    })
    .filter(Boolean)
    .join('') || '<div class="empty-sm">没有匹配的模型</div>';

  cat.querySelectorAll<HTMLElement>('[data-set-default]').forEach((row) => {
    row.onclick = () => {
      $<HTMLSelectElement>('set-model').value = row.dataset.setDefault || '';
      void saveSettings();
    };
  });
}

function renderSettings(snap: Snapshot) {
  $<HTMLSelectElement>('set-thinking').value = snap.effective.defaultThinking || 'high';
  $<HTMLSelectElement>('set-perm').value = snap.effective.defaultPermissionMode || 'read-only';
  $<HTMLInputElement>('set-concurrent').value = String(snap.effective.maxConcurrent || 4);
  $<HTMLInputElement>('set-timeout').value = String(snap.effective.defaultTimeout || 900);
  $<HTMLInputElement>('set-idle').value = String(snap.effective.idleTimeout ?? 300);
  $<HTMLInputElement>('set-ext').checked = Boolean(snap.effective.enableExtensions);
  $<HTMLInputElement>('set-skills').checked = Boolean(snap.effective.enableSkills);
  $<HTMLInputElement>('set-rules').checked = Boolean(snap.effective.enableRules);

  $<HTMLSelectElement>('direct-thinking').value = snap.effective.defaultThinking || 'high';
  $<HTMLSelectElement>('direct-perm').value = snap.effective.defaultPermissionMode || 'read-only';

  renderSettingsCatalog(snap);
}

function renderSnapshot(snap: Snapshot) {
  snapshot = snap;
  const binEl = $('bin-meta');
  binEl.classList.toggle('err', !snap.binary.ok);
  binEl.textContent = snap.binary.ok ? `v${snap.binary.version || '?'}` : '未找到 omp';
  binEl.title = snap.binary.ok ? snap.binary.binPath || '' : snap.binary.error || '';

  updatePoolBadge(snap.pool);
  renderQuota(snap.quota);
  populateModelSelects(snap);
  renderSettings(snap);
  renderRunsList(snap.runs);

  if (selectedRunId) {
    const stillExists = snap.runs.some((r) => r.id === selectedRunId);
    if (stillExists) {
      void loadRunDetail(selectedRunId);
    } else {
      selectedRunId = null;
      replySessionId = null;
      renderComposerContext();
      renderWelcome();
    }
  } else if (snap.runs.length > 0) {
    selectedRunId = snap.runs[0].id;
    renderRunsList(snap.runs);
    void loadRunDetail(selectedRunId);
  } else {
    renderWelcome();
  }
}

async function refreshSnapshot(refreshQuota = false) {
  const snap = await callTool<Snapshot>('omp_ui_snapshot', { refresh_quota: refreshQuota });
  if (snap) renderSnapshot(snap);
}

async function refreshRuns() {
  const data = await callTool<{ runs: any[]; pool: Snapshot['pool'] }>('omp_ui_runs_list', { limit: 40 });
  if (!data) return;
  updatePoolBadge(data.pool);
  renderRunsList(data.runs);
  if (selectedRunId) {
    const active = data.runs.find((r) => r.id === selectedRunId);
    if (active && (active.status === 'running' || active.status === 'queued')) {
      void loadRunDetail(selectedRunId);
    }
  }
}

async function saveSettings() {
  const status = $('save-status');
  status.textContent = '保存中…';
  try {
    const snap = await callTool<Snapshot>('omp_ui_save_settings', {
      patch: {
        defaultModel: $<HTMLSelectElement>('set-model').value || null,
        defaultThinking: $<HTMLSelectElement>('set-thinking').value,
        defaultPermissionMode: $<HTMLSelectElement>('set-perm').value,
        maxConcurrent: Number($<HTMLInputElement>('set-concurrent').value),
        defaultTimeout: Number($<HTMLInputElement>('set-timeout').value),
        idleTimeout: Number($<HTMLInputElement>('set-idle').value),
        enableExtensions: $<HTMLInputElement>('set-ext').checked,
        enableSkills: $<HTMLInputElement>('set-skills').checked,
        enableRules: $<HTMLInputElement>('set-rules').checked,
      },
    });
    if (snap) renderSnapshot(snap);
    status.textContent = '已保存 ✓';
    setTimeout(() => (status.textContent = ''), 2000);
  } catch (err: any) {
    status.textContent = err?.message || '保存失败';
  }
}

async function sendDirectPrompt() {
  const taskEl = $<HTMLTextAreaElement>('direct-task');
  const task = taskEl.value.trim();
  if (!task) return;
  const btn = $<HTMLButtonElement>('btn-send');
  btn.disabled = true;
  try {
    const manualCwd = $<HTMLInputElement>('direct-cwd').value.trim();
    const res = await callTool<{ run_id: string }>('omp_ui_run_send', {
      task,
      cwd: manualCwd || replyCwd || undefined,
      model: $<HTMLSelectElement>('direct-model').value || undefined,
      thinking: $<HTMLSelectElement>('direct-thinking').value || undefined,
      permission_mode: $<HTMLSelectElement>('direct-perm').value || undefined,
      session_id: replySessionId || undefined,
    });
    taskEl.value = '';
    selectedRunId = res.run_id;
    await refreshRuns();
    await loadRunDetail(res.run_id);
  } catch (err: any) {
    alert(err?.message || String(err));
  } finally {
    btn.disabled = false;
    taskEl.focus();
  }
}

// ---------- Wire events ----------

document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`pane-${btn.dataset.tab}`).classList.add('active');
  };
});

$('btn-refresh').onclick = () => void refreshSnapshot(true);

$('btn-new-run').onclick = () => {
  selectedRunId = null;
  replySessionId = null;
  replyCwd = null;
  renderComposerContext();
  if (snapshot) renderRunsList(snapshot.runs);
  renderWelcome();
  $<HTMLTextAreaElement>('direct-task').focus();
};

$('btn-detach-session').onclick = () => {
  replySessionId = null;
  renderComposerContext();
};

$('btn-toggle-cwd').onclick = () => {
  const bar = $('cwd-bar');
  bar.hidden = !bar.hidden;
  $('btn-toggle-cwd').classList.toggle('active', !bar.hidden);
  if (!bar.hidden) $<HTMLInputElement>('direct-cwd').focus();
};

$('direct-cwd').addEventListener('input', () => {
  const v = $<HTMLInputElement>('direct-cwd').value.trim();
  $('cwd-chip-text').textContent = v ? v.split(/[\\/]/).filter(Boolean).pop() || '目录' : '目录';
});

$('btn-send').onclick = () => void sendDirectPrompt();
$('direct-task').addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void sendDirectPrompt();
  }
});

$('btn-clear-runs').onclick = async () => {
  await callTool('omp_ui_runs_clear');
  selectedRunId = null;
  replySessionId = null;
  renderComposerContext();
  renderWelcome();
  await refreshRuns();
};

$('btn-save-settings').onclick = () => void saveSettings();
$('btn-reset-settings').onclick = async () => {
  const snap = await callTool<Snapshot>('omp_ui_reset_settings');
  if (snap) renderSnapshot(snap);
  $('save-status').textContent = '已恢复默认 ✓';
  setTimeout(() => ($('save-status').textContent = ''), 2000);
};

$('step-dec').onclick = () => {
  const el = $<HTMLInputElement>('set-concurrent');
  el.value = String(Math.max(1, (Number(el.value) || 4) - 1));
};
$('step-inc').onclick = () => {
  const el = $<HTMLInputElement>('set-concurrent');
  el.value = String(Math.min(8, (Number(el.value) || 4) + 1));
};

$('model-search').addEventListener('input', () => {
  modelSearchQuery = $<HTMLInputElement>('model-search').value;
  if (snapshot) renderSettingsCatalog(snapshot);
});

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent as Snapshot | undefined;
  if (sc && sc.providers && sc.effective) {
    renderSnapshot(sc);
  }
};

async function boot() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  await refreshSnapshot(false);
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void refreshRuns();
    }
  }, 2500);
}

window.addEventListener('beforeunload', () => {
  if (pollTimer !== null) clearInterval(pollTimer);
});

void boot();
