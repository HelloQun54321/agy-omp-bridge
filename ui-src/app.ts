import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

interface QuotaWindow {
  key: string;
  label?: string;
  percent: number | null;
  resetsAt: string | null;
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
  providers: Array<{ id: string; authenticated: boolean; models: Array<{ id: string; fullId: string; name: string; reasoning: boolean; contextWindow: number | null }> }>;
  quota: { ok: boolean; keySource: string | null; error: string | null; windows: QuotaWindow[] };
  pool: { active: number; max: number; queued: number; hardCap: number };
  runs: Array<any>;
}

const app = new App({ name: 'OMP Bridge', version: '0.1.0' });

let snapshot: Snapshot | null = null;
let selectedRunId: string | null = null;
let pollTimer: number | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTime(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function fmtDur(ms: number | null | undefined): string {
  if (typeof ms !== 'number') return '';
  return `${(ms / 1000).toFixed(1)}s`;
}

async function callTool<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const txt = (res.content || []).map((c: any) => c.text || '').join('\n');
    throw new Error(txt || `Tool ${name} failed`);
  }
  return (res.structuredContent ?? null) as T;
}

function renderQuota(quota: Snapshot['quota']) {
  const src = $('quota-source');
  const bars = $('quota-bars');
  src.textContent = quota?.keySource ? quota.keySource : '';
  if (!quota || !quota.ok) {
    bars.innerHTML = `<div class="muted" style="grid-column:1/-1;padding:4px;text-align:left">${esc(quota?.error || '未获取额度')}</div>`;
    return;
  }
  bars.innerHTML = quota.windows
    .map((w) => {
      const pct = w.percent === null || w.percent === undefined ? 0 : Math.min(100, Math.max(0, w.percent));
      const high = pct >= 85 ? 'high' : '';
      const reset = w.resetsAt ? `重置 ${new Date(w.resetsAt).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}` : '';
      return `
        <div class="q-item">
          <div class="q-row"><span>${esc(w.label || w.key)}</span><span>${w.percent === null ? '?' : `${Math.round(pct)}%`}</span></div>
          <div class="q-track"><div class="q-fill ${high}" style="width:${pct}%"></div></div>
          <div class="q-reset">${esc(reset)}</div>
        </div>
      `;
    })
    .join('');
}

function populateModelSelects(snap: Snapshot) {
  const options: string[] = ['<option value="">(跟随 omp config.yml 默认)</option>'];
  for (const prov of snap.providers) {
    options.push(`<optgroup label="${esc(prov.id)}">`);
    for (const m of prov.models) {
      options.push(`<option value="${esc(m.fullId)}">${esc(m.fullId)}</option>`);
    }
    options.push('</optgroup>');
  }
  const html = options.join('');
  const directSel = $<HTMLSelectElement>('direct-model');
  const setSel = $<HTMLSelectElement>('set-model');
  const prevDirect = directSel.value;
  directSel.innerHTML = html;
  setSel.innerHTML = html;
  setSel.value = snap.effective.defaultModel || '';
  directSel.value = prevDirect || snap.effective.defaultModel || '';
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

  const cat = $('catalog-list');
  cat.innerHTML = snap.providers
    .map(
      (p) => `
      <div>
        <div class="prov-title">${esc(p.id)} (${p.models.length})</div>
        <div class="model-chips">
          ${p.models
            .map((m) => `<span class="chip" title="${esc(m.name)}">${esc(m.id)}</span>`)
            .join('')}
        </div>
      </div>
    `
    )
    .join('');
}

function renderRunsList(runs: any[]) {
  const el = $('runs-list');
  if (!runs || runs.length === 0) {
    el.innerHTML = '<div class="empty">暂无运行记录</div>';
    return;
  }
  el.innerHTML = runs
    .map(
      (r) => `
      <div class="run-item ${r.id === selectedRunId ? 'selected' : ''}" data-run-id="${esc(r.id)}">
        <div class="run-item-top">
          <span class="badge ${esc(r.status)}">${esc(r.status)}</span>
          <span class="run-meta">${esc(fmtDur(r.durationMs) || fmtTime(r.createdAt))}</span>
        </div>
        <div class="run-task">${esc(r.task)}</div>
        <div class="run-meta">${esc(r.model || '(default)')} · ${esc(r.source)}</div>
      </div>
    `
    )
    .join('');

  el.querySelectorAll<HTMLElement>('.run-item').forEach((node) => {
    node.onclick = () => {
      selectedRunId = node.dataset.runId || null;
      renderRunsList(runs);
      if (selectedRunId) void loadRunDetail(selectedRunId);
    };
  });
}

async function loadRunDetail(runId: string) {
  const box = $('run-detail');
  try {
    const detail = await callTool<{ run: any; events: any[] }>('omp_ui_run_detail', { run_id: runId });
    if (!detail?.run) return;
    const r = detail.run;
    const isLive = r.status === 'running' || r.status === 'queued';
    const resumeCmd = r.sessionId ? `omp --resume ${r.sessionId}` : '';

    box.innerHTML = `
      <div class="detail-head">
        <div>
          <div><span class="badge ${esc(r.status)}">${esc(r.status)}</span> <strong>${esc(r.model || '(default)')}</strong></div>
          <div class="run-meta" style="margin-top:4px">${esc(r.cwd)} · thinking=${esc(r.thinking)} · ${esc(r.permissionMode)}${r.usage?.totalTokens ? ` · ${r.usage.totalTokens} tok` : ''}${r.durationMs ? ` · ${fmtDur(r.durationMs)}` : ''}</div>
        </div>
        <div class="detail-actions">
          ${isLive ? `<button class="btn danger tiny" id="btn-stop-run" type="button">停止</button>` : ''}
          ${resumeCmd ? `<button class="btn ghost tiny" id="btn-copy-resume" type="button" title="${esc(resumeCmd)}">复制 Tern 接管命令</button>` : ''}
        </div>
      </div>
      <div class="detail-block"><strong>Prompt:</strong>\n${esc(r.task)}</div>
      ${r.error ? `<div class="detail-block" style="color:var(--err)"><strong>Error:</strong>\n${esc(r.error)}</div>` : ''}
      ${r.answer ? `<div class="detail-block"><strong>Answer:</strong>\n${esc(r.answer)}</div>` : ''}
      ${
        detail.events?.length
          ? `<div class="ev-list">${detail.events
              .map(
                (ev) => `
                <div class="ev-row ${esc(ev.kind)}">
                  ${ev.title ? `<div class="ev-title">[${esc(ev.kind)}] ${esc(ev.title)}</div>` : ''}
                  <div class="ev-body">${esc(ev.text)}</div>
                </div>
              `
              )
              .join('')}</div>`
          : ''
      }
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
          setTimeout(() => (copyBtn.textContent = '复制 Tern 接管命令'), 1500);
        } catch {
          copyBtn.textContent = resumeCmd;
        }
      };
    }
  } catch (err: any) {
    box.innerHTML = `<div class="empty">${esc(err?.message || String(err))}</div>`;
  }
}

function renderSnapshot(snap: Snapshot) {
  snapshot = snap;
  $('bin-meta').textContent = snap.binary.ok
    ? `omp v${snap.binary.version || '?'} · ${snap.binary.binPath}`
    : `未找到 omp: ${snap.binary.error || ''}`;
  $('pool-pill').textContent = `池 ${snap.pool.active}/${snap.pool.max}${snap.pool.queued ? ` (+${snap.pool.queued})` : ''}`;
  renderQuota(snap.quota);
  populateModelSelects(snap);
  renderSettings(snap);
  renderRunsList(snap.runs);
  if (!selectedRunId && snap.runs.length > 0) {
    selectedRunId = snap.runs[0].id;
    renderRunsList(snap.runs);
    void loadRunDetail(selectedRunId);
  }
}

async function refreshSnapshot(refreshQuota = false) {
  const snap = await callTool<Snapshot>('omp_ui_snapshot', { refresh_quota: refreshQuota });
  if (snap) renderSnapshot(snap);
}

async function refreshRuns() {
  const data = await callTool<{ runs: any[]; pool: Snapshot['pool'] }>('omp_ui_runs_list', { limit: 40 });
  if (!data) return;
  $('pool-pill').textContent = `池 ${data.pool.active}/${data.pool.max}${data.pool.queued ? ` (+${data.pool.queued})` : ''}`;
  renderRunsList(data.runs);
  if (selectedRunId) {
    const active = data.runs.find((r) => r.id === selectedRunId);
    if (active && (active.status === 'running' || active.status === 'queued')) {
      void loadRunDetail(selectedRunId);
    }
  }
}

// Wire tab switching & actions
document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`pane-${btn.dataset.tab}`).classList.add('active');
  };
});

$('btn-refresh').onclick = () => void refreshSnapshot(true);

$('btn-send').onclick = async () => {
  const taskEl = $<HTMLTextAreaElement>('direct-task');
  const task = taskEl.value.trim();
  if (!task) return;
  const btn = $<HTMLButtonElement>('btn-send');
  btn.disabled = true;
  try {
    const res = await callTool<{ run_id: string }>('omp_ui_run_send', {
      task,
      cwd: $<HTMLInputElement>('direct-cwd').value.trim() || undefined,
      model: $<HTMLSelectElement>('direct-model').value || undefined,
      thinking: $<HTMLSelectElement>('direct-thinking').value || undefined,
      permission_mode: $<HTMLSelectElement>('direct-perm').value || undefined,
    });
    taskEl.value = '';
    selectedRunId = res.run_id;
    await refreshRuns();
    await loadRunDetail(res.run_id);
  } catch (err: any) {
    alert(err?.message || String(err));
  } finally {
    btn.disabled = false;
  }
};

$('btn-clear-runs').onclick = async () => {
  await callTool('omp_ui_runs_clear');
  selectedRunId = null;
  $('run-detail').innerHTML = '<div class="empty">已清理已完成记录</div>';
  await refreshRuns();
};

$('btn-save-settings').onclick = async () => {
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
};

$('btn-reset-settings').onclick = async () => {
  const snap = await callTool<Snapshot>('omp_ui_reset_settings');
  if (snap) renderSnapshot(snap);
  $('save-status').textContent = '已恢复默认 ✓';
  setTimeout(() => ($('save-status').textContent = ''), 2000);
};

// Host styling & lifecycle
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
