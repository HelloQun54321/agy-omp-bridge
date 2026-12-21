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
  ompAgentDir: string;
  settingsPath: string;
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
  quota: { ok: boolean; configured?: boolean; keySource: string | null; error: string | null; windows: QuotaWindow[]; fetchedAt?: number };
  pool: { active: number; max: number; queued: number };
  runs: Array<any>;
}

type Lang = 'zh' | 'en';

const I18N = {
  zh: {
    tabAgents: '子代理',
    tabSettings: '设置',
    langToggle: 'EN',
    newRun: '新建',
    cancel: '取消',
    emptyRuns: '暂无子代理运行记录',
    groupRunning: '运行中',
    groupHistory: '历史记录',
    newPlaceholder: '让 omp 执行任务（0 AGY Token）…',
    followupPlaceholder: '继续向 omp 追问…',
    stop: '停止',
    copyTern: 'Tern 接管',
    copied: '已复制 ✓',
    runningLive: 'omp 正在执行…',
    thinkingLabel: '思考过程',
    stepsLabel: (n: number) => `已执行 ${n} 个步骤`,
    quotaDesc: '实时查询 OpenCode Go 订阅 5 小时 / 每周 / 每月使用率',
    modelHeading: '模型与执行',
    modelDesc: '控制 AGY 调用 omp 时的默认模型、思考深度、权限与并发限流',
    lblDefaultModel: '默认模型',
    descDefaultModel: '未显式指定 model 时使用，选“自动”则跟随 ~/.omp/agent/config.yml',
    autoModel: '自动（跟随 config.yml）',
    lblThinking: '思考深度',
    descThinking: '传递给 omp 的 --thinking 档位',
    lblPerm: '权限模式',
    permLabels: { 'read-only': '只读', 'workspace-write': '工作区读写', full: '完全继承' } as Record<string, string>,
    permDescs: {
      'read-only': '仅启用 read / glob / grep / find / web_search，适合安全审查与调研',
      'workspace-write': '允许读写文件、运行 bash 命令与任务管理，不加载交互 ask',
      full: '完整继承本机 omp 默认工具与 MCP 配置',
    } as Record<string, string>,
    lblConcurrent: '全局并发数',
    descConcurrent: '同时运行的 omp 子代理数（默认 16，无上限限制，超出自动排队）',
    lblTimeout: '单任务超时',
    descTimeout: '总执行时间上限（10–1800 秒），超时清理整棵进程树',
    lblIdle: '空闲超时',
    descIdle: '无任何流式输出达到阈值即中止，填 0 关闭',
    capHeading: '扩展与上下文',
    capDesc: '控制无头 omp 进程加载哪些本机配置',
    lblExt: '启用 omp Extensions',
    descExt: '默认关闭，避免后台子代理触发交互式或壁纸扩展',
    lblSkills: '加载 omp Skills',
    descSkills: '允许子代理发现并使用本机 omp Skills',
    lblRules: '加载 omp Rules',
    descRules: '沿用本机与项目级规则约束',
    envHeading: '环境与渠道',
    envDesc: '本机 omp 可执行文件与已鉴权渠道状态',
    summaryAdv: '运行环境与已发现渠道',
    colProvider: '渠道',
    colAuth: '鉴权',
    colCount: '模型数',
    reset: '恢复默认',
    save: '保存',
    savedBtn: '已保存 ✓',
    resetBtn: '已恢复 ✓',
    winLabels: { rolling: '5 小时', weekly: '本周', monthly: '本月' } as Record<string, string>,
    miniLabels: { rolling: '5h', weekly: '周', monthly: '月' } as Record<string, string>,
    resetsAt: (s: string) => `重置于 ${s}`,
    authOk: '已就绪',
    authCustom: '自定义',
  },
  en: {
    tabAgents: 'Subagents',
    tabSettings: 'Settings',
    langToggle: '中',
    newRun: 'New',
    cancel: 'Cancel',
    emptyRuns: 'No subagent runs',
    groupRunning: 'Running',
    groupHistory: 'History',
    newPlaceholder: 'Ask omp to run a task (0 AGY tokens)…',
    followupPlaceholder: 'Ask omp a follow-up…',
    stop: 'Stop',
    copyTern: 'Tern',
    copied: 'Copied ✓',
    runningLive: 'omp is running…',
    thinkingLabel: 'Thinking',
    stepsLabel: (n: number) => `Ran ${n} steps`,
    quotaDesc: 'Live OpenCode Go 5h / weekly / monthly subscription utilization',
    modelHeading: 'Model & Execution',
    modelDesc: 'Defaults for headless omp workers, thinking effort, permissions & concurrency pool',
    lblDefaultModel: 'Model',
    descDefaultModel: 'Used when AGY omits model; Auto follows ~/.omp/agent/config.yml',
    autoModel: 'Auto (config.yml)',
    lblThinking: 'Thinking',
    descThinking: 'Value passed to omp --thinking',
    lblPerm: 'Permission',
    permLabels: { 'read-only': 'Read-only', 'workspace-write': 'Write', full: 'Full' } as Record<string, string>,
    permDescs: {
      'read-only': 'read / glob / grep / find / web_search only; safe for audits & research',
      'workspace-write': 'Allows file edits, bash, and search tools without interactive prompts',
      full: 'Inherits full local omp built-in tools and configured MCP servers',
    } as Record<string, string>,
    lblConcurrent: 'Max concurrency',
    descConcurrent: 'Simultaneous omp workers (default 16, no hard upper cap; excess queues automatically)',
    lblTimeout: 'Timeout',
    descTimeout: 'Wall-clock limit per run (10–1800s); kills process tree on timeout',
    lblIdle: 'Idle timeout',
    descIdle: 'Abort when no stream activity arrives (0 to disable)',
    capHeading: 'Extensions & Context',
    capDesc: 'Control what local omp context headless workers load',
    lblExt: 'Enable omp Extensions',
    descExt: 'Off by default so headless workers skip interactive/UI extensions',
    lblSkills: 'Load omp Skills',
    descSkills: 'Allow headless workers to discover local omp Skills',
    lblRules: 'Load omp Rules',
    descRules: 'Apply user & workspace rules',
    envHeading: 'Environment',
    envDesc: 'Detected local omp binary and authenticated providers',
    summaryAdv: 'Environment & Providers',
    colProvider: 'Provider',
    colAuth: 'Auth',
    colCount: 'Models',
    reset: 'Reset',
    save: 'Save',
    savedBtn: 'Saved ✓',
    resetBtn: 'Reset ✓',
    winLabels: { rolling: '5h', weekly: 'Weekly', monthly: 'Monthly' } as Record<string, string>,
    miniLabels: { rolling: '5h', weekly: 'W', monthly: 'M' } as Record<string, string>,
    resetsAt: (s: string) => `Resets ${s}`,
    authOk: 'Ready',
    authCustom: 'Custom',
  },
};

const app = new App({ name: 'OMP Bridge', version: '0.1.0' });

let lang: Lang = 'zh';
let activeTab: 'agents' | 'settings' = 'agents';
let snapshot: Snapshot | null = null;
let selectedRunId: string | null = null;
let currentDetailRun: any = null;
let selectedModelValue: string | null = null;
let selectedPermValue = 'read-only';
let modelSearchQuery = '';
let pollTimer: number | null = null;
let inlineStatusTimer: number | null = null;
let saveBtnTimer: number | null = null;
let resetBtnTimer: number | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const t = () => I18N[lang];

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortModel(model: string | null | undefined): string {
  if (!model) return 'default';
  const i = model.indexOf('/');
  return i >= 0 ? model.slice(i + 1) : model;
}

function fmtDur(ms: number | null | undefined): string {
  if (typeof ms !== 'number') return '';
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function fmtRelTime(ts: number | null | undefined): string {
  if (!ts) return '';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

function fmtReset(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function pctTone(pct: number | null): string {
  if (pct === null || pct === undefined) return '';
  if (pct >= 85) return 'is-err';
  if (pct >= 60) return 'is-warn';
  return 'is-ok';
}

function statusClass(status: string): string {
  if (status === 'running') return 'is-running';
  if (status === 'queued') return 'is-queued';
  if (status === 'completed') return 'is-completed';
  if (status === 'error' || status === 'cancelled' || status === 'interrupted') return 'is-failed';
  return '';
}

function flashButtonText(btnId: string, tempText: string, restoreText: () => string, kind: 'save' | 'reset') {
  const el = $(btnId);
  el.textContent = tempText;
  const clear = kind === 'save' ? saveBtnTimer : resetBtnTimer;
  if (clear) clearTimeout(clear);
  const tid = window.setTimeout(() => {
    el.textContent = restoreText();
  }, 1600);
  if (kind === 'save') saveBtnTimer = tid;
  else resetBtnTimer = tid;
}

function showInlineError(msg: string) {
  if (activeTab === 'settings') {
    const el = $('footer-info');
    const prev = snapshot ? `OMP Bridge v${snapshot.version} · omp v${snapshot.binary.version || '?'}` : '';
    el.textContent = msg;
    el.classList.add('is-err');
    if (inlineStatusTimer) clearTimeout(inlineStatusTimer);
    inlineStatusTimer = window.setTimeout(() => {
      el.classList.remove('is-err');
      el.textContent = prev;
    }, 4500);
    return;
  }
  if (selectedRunId) {
    const el = $('detail-composer-hint');
    el.textContent = msg;
    el.classList.add('is-err');
    if (inlineStatusTimer) clearTimeout(inlineStatusTimer);
    inlineStatusTimer = window.setTimeout(() => {
      el.classList.remove('is-err');
      if (currentDetailRun) {
        el.textContent = currentDetailRun.sessionId
          ? `${shortModel(currentDetailRun.model)} · ${currentDetailRun.permissionMode} · #${currentDetailRun.sessionId.slice(0, 8)}`
          : `${shortModel(currentDetailRun.model)} · ${currentDetailRun.permissionMode}`;
      }
    }, 4500);
    return;
  }
  console.error('[omp-bridge]', msg);
}

function renderMarkdown(md: string): string {
  const src = String(md || '').replace(/\r\n/g, '\n');
  const codeBlocks: string[] = [];
  const withPlaceholders = src.replace(/```([A-Za-z0-9_-]*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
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

  const lines = withPlaceholders.split('\n');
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
    const cm = /^\u0000CODE_(\d+)\u0000$/.exec(line.trim());
    if (cm) {
      flushPara();
      closeUl();
      html.push(codeBlocks[Number(cm[1])]);
      continue;
    }
    if (!line.trim()) {
      flushPara();
      closeUl();
      continue;
    }
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h) {
      flushPara();
      closeUl();
      html.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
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

function applyLabels() {
  const L = t();
  $('tab-agents-label').textContent = L.tabAgents;
  $('tab-settings-label').textContent = L.tabSettings;
  $('lang-toggle').textContent = L.langToggle;
  $('new-run-label').textContent = L.newRun;
  $('new-run-cancel').textContent = L.cancel;
  $('agents-empty-title').textContent = L.emptyRuns;
  $<HTMLTextAreaElement>('new-run-task').placeholder = L.newPlaceholder;
  $<HTMLTextAreaElement>('followup-input').placeholder = L.followupPlaceholder;
  $('detail-stop-btn').textContent = L.stop;
  $('detail-resume-btn').textContent = L.copyTern;
  $('detail-live-text').textContent = L.runningLive;

  $('model-heading').textContent = L.modelHeading;
  $('lbl-default-model').textContent = L.lblDefaultModel;
  $('lbl-default-thinking').textContent = L.lblThinking;
  $('legend-perm').textContent = L.lblPerm;
  $('lbl-max-concurrent').textContent = L.lblConcurrent;
  $('lbl-default-timeout').textContent = L.lblTimeout;
  $('lbl-idle-timeout').textContent = L.lblIdle;
  $('cap-heading').textContent = L.capHeading;
  $('lbl-enable-extensions').textContent = L.lblExt;
  $('lbl-enable-skills').textContent = L.lblSkills;
  $('lbl-enable-rules').textContent = L.lblRules;
  $('env-heading').textContent = L.envHeading;
  $('summary-advanced').textContent = L.summaryAdv;
  $('col-provider').textContent = L.colProvider;
  $('col-cred').textContent = L.colAuth;
  $('col-count').textContent = L.colCount;
  $('reset-btn').textContent = L.reset;
  $('save-btn').textContent = L.save;

  const descMap: Record<string, string> = {
    quota: L.quotaDesc,
    model: L.modelDesc,
    defaultModel: L.descDefaultModel,
    thinking: L.descThinking,
    concurrent: L.descConcurrent,
    timeout: L.descTimeout,
    idleTimeout: L.descIdle,
    cap: L.capDesc,
    extensions: L.descExt,
    skills: L.descSkills,
    rules: L.descRules,
    env: L.envDesc,
  };
  document.querySelectorAll<HTMLElement>('[data-desc]').forEach((el) => {
    const k = el.dataset.desc || '';
    if (k in descMap) el.textContent = descMap[k];
  });

  renderPermOptions();
  if (snapshot) {
    renderQuota(snapshot.quota);
    renderModelPickerList();
    renderEnvironment(snapshot);
    renderRunsList(snapshot.runs);
  }
}

function renderQuota(quota: Snapshot['quota'] | undefined) {
  const L = t();
  const miniBar = $('mini-quota-bar');
  const miniItems = $('mini-quota-items');
  const card = $('quota-card');
  const grid = $('quota-grid');
  const errEl = $('quota-error');
  const updatedEl = $('quota-updated');

  if (!quota) {
    miniBar.hidden = true;
    card.hidden = true;
    return;
  }

  card.hidden = false;
  updatedEl.textContent = quota.keySource || '';

  if (!quota.ok) {
    miniBar.hidden = true;
    grid.innerHTML = '';
    errEl.textContent = quota.error || 'Quota unavailable';
    errEl.hidden = false;
    return;
  }

  errEl.hidden = true;
  miniBar.hidden = false;
  miniItems.innerHTML = quota.windows
    .map((w) => {
      const pct = w.percent === null || w.percent === undefined ? null : Math.round(w.percent);
      const cls = pctTone(pct);
      return `<span class="mini-quota-chip">${esc(L.miniLabels[w.key] || w.key)} <strong class="${cls}">${pct === null ? '?' : `${pct}%`}</strong></span>`;
    })
    .join('');

  grid.innerHTML = quota.windows
    .map((w) => {
      const pct = w.percent === null || w.percent === undefined ? 0 : Math.min(100, Math.max(0, w.percent));
      const cls = pctTone(w.percent);
      const resetText = w.resetsAt ? L.resetsAt(fmtReset(w.resetsAt)) : '';
      return `
        <div class="quota-col">
          <div class="quota-col-head">
            <span class="quota-label">${esc(L.winLabels[w.key] || w.label || w.key)}</span>
            <span class="quota-pct ${cls}">${w.percent === null ? '?' : `${Math.round(pct)}%`}</span>
          </div>
          <div class="quota-bar-track"><div class="quota-bar-fill ${cls}" style="width:${pct}%"></div></div>
          <div class="quota-reset">${esc(resetText)}</div>
        </div>
      `;
    })
    .join('');
}

function renderPermOptions() {
  const L = t();
  const modes = ['read-only', 'workspace-write', 'full'];
  const container = $('perm-options');
  container.innerHTML = modes
    .map(
      (m) => `
      <button
        type="button"
        role="radio"
        class="seg-btn"
        data-perm="${m}"
        aria-checked="${selectedPermValue === m ? 'true' : 'false'}"
      >${esc(L.permLabels[m] || m)}</button>
    `
    )
    .join('');
  $('perm-active-desc').textContent = L.permDescs[selectedPermValue] || '';

  container.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    btn.onclick = () => {
      selectedPermValue = btn.dataset.perm || 'read-only';
      renderPermOptions();
    };
  });
}

function renderModelPickerTitle() {
  $('model-picker-title').textContent = selectedModelValue || t().autoModel;
}

function renderModelPickerList() {
  if (!snapshot) return;
  const listEl = $('model-picker-list');
  const q = modelSearchQuery.trim().toLowerCase();
  const rows: string[] = [];

  if (!q) {
    rows.push(`
      <button type="button" class="picker-option" data-pick-model="" aria-pressed="${!selectedModelValue ? 'true' : 'false'}">
        <span class="picker-opt-main">
          <span class="picker-opt-name">${esc(t().autoModel)}</span>
          <span class="picker-opt-id">${esc(snapshot.roles?.default || 'config.yml')}</span>
        </span>
        ${!selectedModelValue ? '<span class="picker-opt-mark">✓</span>' : ''}
      </button>
    `);
  }

  for (const prov of snapshot.providers) {
    const models = prov.models.filter((m) => {
      if (!q && /embedding/i.test(m.id)) return false;
      if (!q) return true;
      return m.fullId.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
    if (models.length === 0) continue;
    rows.push(`<div class="picker-group-header"><span>${esc(prov.id)}</span><span>${models.length}</span></div>`);
    for (const m of models) {
      const active = selectedModelValue === m.fullId;
      rows.push(`
        <button type="button" class="picker-option" data-pick-model="${esc(m.fullId)}" aria-pressed="${active ? 'true' : 'false'}">
          <span class="picker-opt-main">
            <span class="picker-opt-name">${esc(m.name || m.id)}</span>
            <span class="picker-opt-id">${esc(m.fullId)}${m.contextWindow ? ` · ${Math.round(m.contextWindow / 1000)}k` : ''}</span>
          </span>
          ${active ? '<span class="picker-opt-mark">✓</span>' : ''}
        </button>
      `);
    }
  }

  listEl.innerHTML = rows.join('') || '<div class="empty-state" style="padding:20px"><p class="empty-title">No matching models</p></div>';
  listEl.querySelectorAll<HTMLButtonElement>('[data-pick-model]').forEach((btn) => {
    btn.onclick = () => {
      const val = btn.dataset.pickModel || '';
      selectedModelValue = val || null;
      renderModelPickerTitle();
      renderModelPickerList();
      $('model-picker-panel').hidden = true;
      $('model-picker-trigger').setAttribute('aria-expanded', 'false');
    };
  });
}

function populateNewRunModels(snap: Snapshot) {
  const sel = $<HTMLSelectElement>('new-run-model');
  const prev = sel.value;
  const opts: string[] = [`<option value="">${esc(t().autoModel)}</option>`];
  for (const prov of snap.providers) {
    const models = prov.models.filter((m) => !/embedding/i.test(m.id));
    if (!models.length) continue;
    opts.push(`<optgroup label="${esc(prov.id)}">`);
    for (const m of models) {
      opts.push(`<option value="${esc(m.fullId)}">${esc(m.fullId)}</option>`);
    }
    opts.push('</optgroup>');
  }
  sel.innerHTML = opts.join('');
  sel.value = prev || snap.effective.defaultModel || '';
}

function renderEnvironment(snap: Snapshot) {
  const L = t();
  const pill = $('health-summary-pill');
  pill.textContent = snap.binary.ok ? `omp v${snap.binary.version || '?'}` : 'omp not found';
  pill.classList.toggle('is-warn', !snap.binary.ok);

  $('health-grid').innerHTML = `
    <div class="kv-row"><dt>omp</dt><dd class="${snap.binary.ok ? 'is-ok' : 'is-warn'}">${esc(snap.binary.ok ? `v${snap.binary.version || '?'} · ${snap.binary.binPath}` : snap.binary.error)}</dd></div>
    <div class="kv-row"><dt>Agent Dir</dt><dd>${esc(snap.ompAgentDir)}</dd></div>
    <div class="kv-row"><dt>Settings</dt><dd>${esc(snap.settingsPath)}</dd></div>
    <div class="kv-row"><dt>Pool</dt><dd>${snap.pool.active} / ${snap.pool.max}${snap.pool.queued ? ` (queued ${snap.pool.queued})` : ''}</dd></div>
  `;

  $('providers-tbody').innerHTML = snap.providers
    .map(
      (p) => `
      <tr>
        <td><code>${esc(p.id)}</code></td>
        <td>${esc(p.authenticated ? L.authOk : L.authCustom)}</td>
        <td>${p.models.length}</td>
      </tr>
    `
    )
    .join('');

  $('footer-info').textContent = `OMP Bridge v${snap.version} · omp v${snap.binary.version || '?'}`;
}

function updatePoolAndBadge(runs: any[], pool: Snapshot['pool']) {
  const runningCount = runs.filter((r) => r.status === 'running' || r.status === 'queued').length;
  const badge = $('tab-agents-count');
  badge.textContent = String(runningCount);
  badge.hidden = runningCount === 0;

  const pill = $('slots-pill');
  pill.textContent = `${pool.active}/${pool.max}${pool.queued ? ` (+${pool.queued})` : ''}`;
  pill.classList.toggle('has-active', pool.active > 0 || pool.queued > 0);
}

function renderRunsList(runs: any[]) {
  const L = t();
  const listEl = $('agents-list');
  const emptyEl = $('agents-empty');

  if (!runs || runs.length === 0) {
    listEl.innerHTML = '';
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  const running = runs.filter((r) => r.status === 'running' || r.status === 'queued');
  const finished = runs.filter((r) => r.status !== 'running' && r.status !== 'queued');

  const renderRow = (r: any) => {
    const preview = r.error ? r.error : (r.answer || '').replace(/\s+/g, ' ').trim();
    const cwdShort = r.cwd ? r.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : '';
    const metaParts = [shortModel(r.model), fmtDur(r.durationMs)].filter(Boolean).join(' · ');
    return `
      <div class="agent-row" role="button" tabindex="0" data-run-id="${esc(r.id)}">
        <div class="agent-row-top">
          <div class="agent-row-title-wrap">
            <span class="status-dot ${statusClass(r.status)}"></span>
            <span class="agent-row-title">${esc(r.task)}</span>
          </div>
          <div class="agent-row-right">
            <span class="agent-row-time">${esc(fmtRelTime(r.createdAt))}</span>
          </div>
        </div>
        ${preview ? `<div class="agent-row-preview ${r.error ? 'is-error' : ''}">${esc(preview.slice(0, 140))}</div>` : ''}
        <div class="agent-row-foot">
          <span class="agent-row-origin">${esc(cwdShort || r.source)}</span>
          <span class="agent-row-meta">${esc(metaParts)}</span>
        </div>
      </div>
    `;
  };

  const parts: string[] = [];
  if (running.length > 0) {
    parts.push(`<div class="agent-group-header"><span>${esc(L.groupRunning)}</span><span class="agent-group-count">${running.length}</span></div>`);
    parts.push(...running.map(renderRow));
  }
  if (finished.length > 0) {
    if (running.length > 0) {
      parts.push(`<div class="agent-group-header"><span>${esc(L.groupHistory)}</span><span class="agent-group-count">${finished.length}</span></div>`);
    }
    parts.push(...finished.map(renderRow));
  }

  listEl.innerHTML = parts.join('');
  listEl.querySelectorAll<HTMLElement>('.agent-row').forEach((row) => {
    const open = () => {
      const id = row.dataset.runId || null;
      if (id) void openDetail(id);
    };
    row.onclick = open;
    row.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    };
  });
}

function showListView() {
  selectedRunId = null;
  currentDetailRun = null;
  $('main-topbar').hidden = false;
  $('agents-list-view').hidden = false;
  $('agent-detail-view').hidden = true;
}

async function openDetail(runId: string) {
  selectedRunId = runId;
  $('main-topbar').hidden = true;
  $('agents-list-view').hidden = true;
  $('agent-detail-view').hidden = false;
  await refreshDetail();
}

async function refreshDetail() {
  if (!selectedRunId) return;
  try {
    const detail = await callTool<{ run: any; events: any[] }>('omp_ui_run_detail', { run_id: selectedRunId });
    if (!detail?.run) return;
    const r = detail.run;
    currentDetailRun = r;
    const isLive = r.status === 'running' || r.status === 'queued';

    $('detail-status-dot').className = `status-dot ${statusClass(r.status)}`;
    $('detail-title').textContent = r.task;
    const meta = [shortModel(r.model), r.thinking ? `${r.thinking}` : null, fmtDur(r.durationMs)].filter(Boolean).join(' · ');
    $('detail-meta').textContent = meta;

    $('detail-stop-btn').hidden = !isLive;
    $('detail-live-indicator').hidden = !isLive;
    const resumeBtn = $('detail-resume-btn');
    if (r.sessionId) {
      resumeBtn.hidden = false;
      resumeBtn.dataset.cmd = `omp --resume ${r.sessionId}`;
    } else {
      resumeBtn.hidden = true;
    }

    $('detail-composer-hint').textContent = r.sessionId
      ? `${shortModel(r.model)} · ${r.permissionMode} · #${r.sessionId.slice(0, 8)}`
      : `${shortModel(r.model)} · ${r.permissionMode}`;

    const events = detail.events || [];
    const blocks: string[] = [];
    blocks.push(`<div class="msg-user">${esc(r.task)}</div>`);

    // Group thinking + tool steps cleanly (exact AGY/DSH disclosure style)
    const stepItems: string[] = [];
    let toolSteps = 0;
    for (const ev of events) {
      if (ev.kind === 'thinking' && ev.text?.trim()) {
        stepItems.push(`
          <details class="msg-thinking ${isLive ? 'is-streaming' : ''}">
            <summary><span>${esc(t().thinkingLabel)}</span><span class="disclosure-caret"></span></summary>
            <div class="msg-thinking-body ${isLive ? 'is-streaming' : ''}">${esc(ev.text)}</div>
          </details>
        `);
      } else if (ev.kind === 'tool' || ev.kind === 'tool_result' || ev.kind === 'tool_error') {
        if (ev.kind === 'tool') toolSteps += 1;
        const isErr = ev.kind === 'tool_error';
        stepItems.push(`
          <details class="msg-tool ${isErr ? 'is-error' : ''}">
            <summary>
              <span class="tool-verb">${esc(ev.title || ev.kind)}</span>
              <span class="tool-target">${esc((ev.text || '').split('\n')[0].slice(0, 80))}</span>
              <span class="disclosure-caret"></span>
            </summary>
            ${
              ev.text
                ? `<div class="msg-tool-body"><div class="tool-box"><pre class="msg-tool-pre">${esc(ev.text)}</pre></div></div>`
                : ''
            }
          </details>
        `);
      }
    }

    if (stepItems.length > 0) {
      blocks.push(`
        <details class="step-group" ${isLive ? 'open' : ''}>
          <summary>
            <span class="step-group-title">${esc(t().stepsLabel(Math.max(toolSteps, stepItems.length)))}</span>
            <span class="disclosure-caret"></span>
          </summary>
          <div class="step-group-body">${stepItems.join('')}</div>
        </details>
      `);
    }

    if (r.error) {
      blocks.push(`<div class="msg-error">${esc(r.error)}</div>`);
    }

    const liveText = isLive
      ? events
          .filter((e) => e.kind === 'text')
          .map((e) => e.text)
          .join('')
      : '';
    const answerText = r.answer || liveText;
    if (answerText) {
      blocks.push(`<div class="msg-assistant ${isLive ? 'is-streaming' : ''}">${renderMarkdown(answerText)}</div>`);
    }

    const msgBox = $('detail-messages');
    const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 60;
    msgBox.innerHTML = blocks.join('');
    if (nearBottom || isLive) {
      msgBox.scrollTop = msgBox.scrollHeight;
    }
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  }
}

function hydrateSettingsForm(snap: Snapshot) {
  selectedModelValue = snap.effective.defaultModel || null;
  selectedPermValue = snap.effective.defaultPermissionMode || 'read-only';
  renderModelPickerTitle();
  renderModelPickerList();
  renderPermOptions();
  $<HTMLSelectElement>('default-thinking').value = snap.effective.defaultThinking || 'high';
  $<HTMLInputElement>('max-concurrent').value = String(snap.effective.maxConcurrent || 16);
  $<HTMLInputElement>('default-timeout').value = String(snap.effective.defaultTimeout || 900);
  $<HTMLInputElement>('idle-timeout').value = String(snap.effective.idleTimeout ?? 300);
  $<HTMLInputElement>('enable-extensions').checked = Boolean(snap.effective.enableExtensions);
  $<HTMLInputElement>('enable-skills').checked = Boolean(snap.effective.enableSkills);
  $<HTMLInputElement>('enable-rules').checked = Boolean(snap.effective.enableRules);
  $<HTMLSelectElement>('new-run-perm').value = selectedPermValue;
}

function renderSnapshot(snap: Snapshot) {
  snapshot = snap;
  updatePoolAndBadge(snap.runs, snap.pool);
  renderQuota(snap.quota);
  populateNewRunModels(snap);
  hydrateSettingsForm(snap);
  renderEnvironment(snap);
  renderRunsList(snap.runs);
  if (selectedRunId) void refreshDetail();
}

async function refreshAll(refreshQuota = false) {
  $('loading-bar').hidden = false;
  try {
    const snap = await callTool<Snapshot>('omp_ui_snapshot', { refresh_quota: refreshQuota });
    if (snap) renderSnapshot(snap);
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  } finally {
    $('loading-bar').hidden = true;
  }
}

async function pollRuns() {
  try {
    const data = await callTool<{ runs: any[]; pool: Snapshot['pool'] }>('omp_ui_runs_list', { limit: 40 });
    if (!data) return;
    if (snapshot) {
      snapshot.runs = data.runs;
      snapshot.pool = data.pool;
    }
    updatePoolAndBadge(data.runs, data.pool);
    if (!selectedRunId) {
      renderRunsList(data.runs);
    } else {
      const cur = data.runs.find((r) => r.id === selectedRunId);
      if (cur && (cur.status === 'running' || cur.status === 'queued' || currentDetailRun?.status !== cur.status)) {
        await refreshDetail();
      }
    }
  } catch {
    /* ignore transient poll error */
  }
}

function switchTab(tab: 'agents' | 'settings') {
  activeTab = tab;
  $('tab-agents').classList.toggle('is-active', tab === 'agents');
  $('tab-agents').setAttribute('aria-selected', String(tab === 'agents'));
  $('tab-settings').classList.toggle('is-active', tab === 'settings');
  $('tab-settings').setAttribute('aria-selected', String(tab === 'settings'));
  $('view-agents').hidden = tab !== 'agents';
  $('view-settings').hidden = tab !== 'settings';
  if (tab === 'settings') $('main-topbar').hidden = false;
}

// ---------- Wire Events ----------

$('tab-agents').onclick = () => switchTab('agents');
$('tab-settings').onclick = () => switchTab('settings');

$('lang-toggle').onclick = () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  applyLabels();
};

$('refresh-btn').onclick = () => void refreshAll(true);
$('mini-quota-refresh').onclick = () => void refreshAll(true);
$('quota-refresh-btn').onclick = () => void refreshAll(true);

$('new-run-toggle').onclick = () => {
  const box = $('new-run-box');
  box.hidden = !box.hidden;
  if (!box.hidden) $<HTMLTextAreaElement>('new-run-task').focus();
};

$('new-run-cancel').onclick = () => {
  $('new-run-box').hidden = true;
};

async function submitNewRun() {
  const ta = $<HTMLTextAreaElement>('new-run-task');
  const task = ta.value.trim();
  if (!task) return;
  const btn = $<HTMLButtonElement>('new-run-submit');
  btn.disabled = true;
  try {
    const res = await callTool<{ run_id: string }>('omp_ui_run_send', {
      task,
      model: $<HTMLSelectElement>('new-run-model').value || undefined,
      permission_mode: $<HTMLSelectElement>('new-run-perm').value || undefined,
      cwd: $<HTMLInputElement>('new-run-cwd').value.trim() || undefined,
    });
    ta.value = '';
    $('new-run-box').hidden = true;
    await pollRuns();
    await openDetail(res.run_id);
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  } finally {
    btn.disabled = false;
  }
}

$('new-run-submit').onclick = () => void submitNewRun();
$('new-run-task').addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void submitNewRun();
  }
});

$('clear-runs-btn').onclick = async () => {
  await callTool('omp_ui_runs_clear');
  await pollRuns();
};

$('detail-back-btn').onclick = () => {
  showListView();
  if (snapshot) renderRunsList(snapshot.runs);
};

$('detail-refresh-btn').onclick = () => void refreshDetail();

$('detail-stop-btn').onclick = async () => {
  if (!selectedRunId) return;
  await callTool('omp_ui_run_stop', { run_id: selectedRunId });
  await refreshDetail();
  await pollRuns();
};

$('detail-resume-btn').onclick = async () => {
  const btn = $('detail-resume-btn');
  const cmd = btn.dataset.cmd || '';
  if (!cmd) return;
  try {
    await navigator.clipboard.writeText(cmd);
    btn.textContent = t().copied;
    setTimeout(() => (btn.textContent = t().copyTern), 1500);
  } catch {
    btn.title = cmd;
  }
};

async function submitFollowup() {
  const input = $<HTMLTextAreaElement>('followup-input');
  const task = input.value.trim();
  if (!task || !currentDetailRun) return;
  const btn = $<HTMLButtonElement>('followup-send-btn');
  btn.disabled = true;
  try {
    const res = await callTool<{ run_id: string }>('omp_ui_run_send', {
      task,
      cwd: currentDetailRun.cwd || undefined,
      model: currentDetailRun.model && !String(currentDetailRun.model).startsWith('(') ? currentDetailRun.model : undefined,
      thinking: currentDetailRun.thinking || undefined,
      permission_mode: currentDetailRun.permissionMode || undefined,
      session_id: currentDetailRun.sessionId || undefined,
    });
    input.value = '';
    await pollRuns();
    await openDetail(res.run_id);
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  } finally {
    btn.disabled = false;
  }
}

$('followup-send-btn').onclick = () => void submitFollowup();
$('followup-input').addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void submitFollowup();
  }
});

// Model picker dropdown toggle
$('model-picker-trigger').onclick = () => {
  const panel = $('model-picker-panel');
  const open = panel.hidden;
  panel.hidden = !open;
  $('model-picker-trigger').setAttribute('aria-expanded', String(open));
  if (open) $<HTMLInputElement>('model-search').focus();
};

$('model-search').addEventListener('input', () => {
  modelSearchQuery = $<HTMLInputElement>('model-search').value;
  renderModelPickerList();
});

$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $<HTMLButtonElement>('save-btn');
  btn.disabled = true;
  try {
    const snap = await callTool<Snapshot>('omp_ui_save_settings', {
      patch: {
        defaultModel: selectedModelValue,
        defaultThinking: $<HTMLSelectElement>('default-thinking').value,
        defaultPermissionMode: selectedPermValue,
        maxConcurrent: Number($<HTMLInputElement>('max-concurrent').value),
        defaultTimeout: Number($<HTMLInputElement>('default-timeout').value),
        idleTimeout: Number($<HTMLInputElement>('idle-timeout').value),
        enableExtensions: $<HTMLInputElement>('enable-extensions').checked,
        enableSkills: $<HTMLInputElement>('enable-skills').checked,
        enableRules: $<HTMLInputElement>('enable-rules').checked,
      },
    });
    if (snap) renderSnapshot(snap);
    flashButtonText('save-btn', t().savedBtn, () => t().save, 'save');
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  } finally {
    btn.disabled = false;
  }
});

$('reset-btn').onclick = async () => {
  try {
    const snap = await callTool<Snapshot>('omp_ui_reset_settings');
    if (snap) renderSnapshot(snap);
    flashButtonText('reset-btn', t().resetBtn, () => t().reset, 'reset');
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  }
};

// Host theme sync
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent as Snapshot | undefined;
  if (sc && sc.providers && sc.effective) renderSnapshot(sc);
};

async function boot() {
  applyLabels();
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  await refreshAll(false);
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void pollRuns();
  }, 2500);
}

window.addEventListener('beforeunload', () => {
  if (pollTimer !== null) clearInterval(pollTimer);
});

void boot();
