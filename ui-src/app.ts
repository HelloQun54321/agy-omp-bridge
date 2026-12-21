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
    allowCallerOverride: boolean;
  };
  roles: Record<string, string>;
  providers: Array<{ id: string; authenticated: boolean; models: ModelItem[] }>;
  quota: {
    ok: boolean;
    configured?: boolean;
    keySource: string | null;
    error: string | null;
    windows: QuotaWindow[];
    fetchedAt?: number;
  };
  pool: { active: number; max: number; queued: number };
  runs: Array<any>;
}

interface RawEvent {
  id?: string;
  ts?: number;
  kind: string;
  title?: string;
  text?: string;
  callId?: string;
  input?: string;
  result?: string;
  isError?: boolean;
  status?: string;
}

interface NormalizedToolStep {
  key: string;
  kind: 'tool';
  title: string;
  summary: string;
  input: string;
  result: string;
  isError: boolean;
  running: boolean;
}

interface NormalizedThinkingStep {
  key: string;
  kind: 'thinking';
  text: string;
  streaming: boolean;
}

type StepItem = NormalizedToolStep | NormalizedThinkingStep;

type RenderSegment =
  | { key: string; kind: 'user'; text: string }
  | { key: string; kind: 'steps'; items: StepItem[]; isLive: boolean }
  | { key: string; kind: 'assistant'; text: string; isStreaming: boolean }
  | { key: string; kind: 'error'; text: string };

type Lang = 'zh' | 'en';

const I18N = {
  zh: {
    tabAgents: '子代理',
    tabSettings: '设置',
    langToggle: 'EN',
    newRun: '新建',
    cancel: '取消',
    emptyRuns: '暂无子代理记录',
    groupRunning: '运行中',
    groupHistory: '历史记录',
    newPlaceholder: '输入要交给 omp 执行的任务…',
    followupPlaceholder: '继续向 omp 追问…',
    followupBusy: '运行中，点右上角停止可中断…',
    stop: '停止',
    copyTern: 'Tern 接管',
    copied: '已复制',
    thinkingLabel: '思考过程',
    thinkingLive: '正在思考…',
    stepsLabel: (n: number) => `已执行 ${n} 个步骤`,
    stepsLive: (n: number) => `正在执行（${n} 步）`,
    toolInput: '输入',
    toolOutput: '输出',
    runningSlots: (a: number, q: number) => (q > 0 ? `${a} 运行中 · ${q} 排队` : `${a} 运行中`),
    modelHeading: '模型与执行',
    lblDefaultModel: '默认模型',
    autoModel: '自动（config.yml）',
    lblThinking: '思考深度',
    lblPerm: '权限模式',
    permLabels: { 'read-only': '只读', 'workspace-write': '工作区读写', full: '完全继承' } as Record<string, string>,
    permDescs: {
      'read-only': '仅只读与搜索',
      'workspace-write': '允许读写文件与运行命令',
      full: '完整继承本机工具与 MCP',
    } as Record<string, string>,
    lblAllowOverride: '允许调用方覆盖',
    lblConcurrent: '全局并发数',
    lblTimeout: '单任务超时',
    lblIdle: '空闲超时',
    capHeading: '扩展与上下文',
    lblExt: 'Extensions',
    lblSkills: 'Skills',
    lblRules: 'Rules',
    envHeading: '环境与渠道',
    summaryAdv: '运行环境与已发现渠道',
    colProvider: '渠道',
    colAuth: '鉴权',
    colCount: '模型数',
    reset: '恢复默认',
    save: '保存',
    savedBtn: '已保存',
    resetBtn: '已恢复',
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
    newPlaceholder: 'Ask omp to run a task…',
    followupPlaceholder: 'Ask omp a follow-up…',
    followupBusy: 'Running… click Stop to interrupt',
    stop: 'Stop',
    copyTern: 'Tern',
    copied: 'Copied',
    thinkingLabel: 'Thought',
    thinkingLive: 'Thinking…',
    stepsLabel: (n: number) => `Ran ${n} steps`,
    stepsLive: (n: number) => `Working (${n} steps)`,
    toolInput: 'Input',
    toolOutput: 'Output',
    runningSlots: (a: number, q: number) => (q > 0 ? `${a} running · ${q} queued` : `${a} running`),
    modelHeading: 'Model & Execution',
    lblDefaultModel: 'Model',
    autoModel: 'Auto (config.yml)',
    lblThinking: 'Thinking',
    lblPerm: 'Permission',
    permLabels: { 'read-only': 'Read-only', 'workspace-write': 'Write', full: 'Full' } as Record<string, string>,
    permDescs: {
      'read-only': 'Read & search only',
      'workspace-write': 'Edit files & run shell commands',
      full: 'Full local tools & MCP',
    } as Record<string, string>,
    lblAllowOverride: 'Caller overrides',
    lblConcurrent: 'Max concurrency',
    lblTimeout: 'Timeout',
    lblIdle: 'Idle timeout',
    capHeading: 'Extensions & Context',
    lblExt: 'Extensions',
    lblSkills: 'Skills',
    lblRules: 'Rules',
    envHeading: 'Environment',
    summaryAdv: 'Environment & Providers',
    colProvider: 'Provider',
    colAuth: 'Auth',
    colCount: 'Models',
    reset: 'Reset',
    save: 'Save',
    savedBtn: 'Saved',
    resetBtn: 'Reset',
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
let pollInFlight = false;
let detailPollTick = 0;
let newRunSubmitting = false;
let followupSubmitting = false;

let inlineStatusTimer: number | null = null;
let saveBtnTimer: number | null = null;
let resetBtnTimer: number | null = null;

// Incremental detail rendering state
let lastDetailRunId: string | null = null;
let lastDetailSig = '';
let lastRenderedSegments: RenderSegment[] = [];
const userDetailsPref = new Map<string, boolean>();
const segmentElMap = new Map<string, HTMLElement>();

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

// ---------- Full Safe DOM Markdown Renderer ----------

function renderInlineMarkdown(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    }
    const tok = m[0];
    if (tok.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = tok.slice(1, -1);
      frag.appendChild(code);
    } else if (tok.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.appendChild(renderInlineMarkdown(tok.slice(2, -2)));
      frag.appendChild(strong);
    } else if (tok.startsWith('~~')) {
      const del = document.createElement('del');
      del.appendChild(renderInlineMarkdown(tok.slice(2, -2)));
      frag.appendChild(del);
    } else if (tok.startsWith('*')) {
      const em = document.createElement('em');
      em.appendChild(renderInlineMarkdown(tok.slice(1, -1)));
      frag.appendChild(em);
    } else if (m[2] && m[3]) {
      const a = document.createElement('a');
      a.textContent = m[2];
      a.href = m[3];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.onclick = (e) => {
        e.preventDefault();
        void app.openLink({ url: m![3] }).catch(() => window.open(m![3], '_blank', 'noopener'));
      };
      frag.appendChild(a);
    } else {
      frag.appendChild(document.createTextNode(tok));
    }
    last = re.lastIndex;
  }
  if (last < text.length) {
    frag.appendChild(document.createTextNode(text.slice(last)));
  }
  return frag;
}

function renderMarkdownInto(container: HTMLElement, raw: string) {
  container.textContent = '';
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block (supports unclosed streaming blocks)
    if (/^```/.test(trimmed)) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      container.appendChild(document.createElement('hr'));
      i++;
      continue;
    }

    // Headings H1-H6
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const h = document.createElement(`h${hMatch[1].length}`);
      h.appendChild(renderInlineMarkdown(hMatch[2].trim()));
      container.appendChild(h);
      i++;
      continue;
    }

    // GFM Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;

      const wrap = document.createElement('div');
      wrap.className = 'md-table-wrap';
      const tbl = document.createElement('table');
      const thead = document.createElement('thead');
      const trH = document.createElement('tr');
      for (const h of headers) {
        const th = document.createElement('th');
        th.appendChild(renderInlineMarkdown(h));
        trH.appendChild(th);
      }
      thead.appendChild(trH);
      tbl.appendChild(thead);

      const tbody = document.createElement('tbody');
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        const tr = document.createElement('tr');
        const cells = parseRow(lines[i]);
        const colCount = Math.max(headers.length, cells.length);
        for (let ci = 0; ci < colCount; ci++) {
          const td = document.createElement('td');
          td.appendChild(renderInlineMarkdown(cells[ci] ?? ''));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        i++;
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      container.appendChild(wrap);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const bq = document.createElement('blockquote');
      qLines.forEach((ql, idx) => {
        if (idx > 0) bq.appendChild(document.createElement('br'));
        bq.appendChild(renderInlineMarkdown(ql));
      });
      container.appendChild(bq);
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        li.appendChild(renderInlineMarkdown(lines[i].replace(/^\s*[-*•]\s+/, '')));
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol');
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement('li');
        li.appendChild(renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, '')));
        ol.appendChild(li);
        i++;
      }
      container.appendChild(ol);
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^([-*_])\1{2,}$/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i++;
    }
    const p = document.createElement('p');
    pLines.forEach((pl, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      p.appendChild(renderInlineMarkdown(pl));
    });
    container.appendChild(p);
  }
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
  const isLive = Boolean(currentDetailRun && (currentDetailRun.status === 'running' || currentDetailRun.status === 'queued'));
  $<HTMLTextAreaElement>('followup-input').placeholder = isLive ? L.followupBusy : L.followupPlaceholder;
  $('detail-stop-btn').textContent = L.stop;
  $('detail-resume-btn').textContent = L.copyTern;

  $('model-heading').textContent = L.modelHeading;
  $('lbl-default-model').textContent = L.lblDefaultModel;
  $('lbl-default-thinking').textContent = L.lblThinking;
  $('legend-perm').textContent = L.lblPerm;
  $('lbl-allow-caller-override').textContent = L.lblAllowOverride;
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

  renderPermOptions();
  if (snapshot) {
    renderQuota(snapshot.quota);
    renderModelPickerTitle();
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
  pill.textContent = snap.binary.ok ? '' : 'omp not found';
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
  const busy = pool.active > 0 || pool.queued > 0;
  pill.textContent = busy ? t().runningSlots(pool.active, pool.queued) : '';
  pill.classList.toggle('has-active', busy);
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
            <span class="agent-row-time">${esc(fmtRelTime(r.updatedAt || r.createdAt))}</span>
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

// ---------- Incremental Streaming Detail View ----------

function buildDetailSegments(r: any, rawEvents: RawEvent[]): RenderSegment[] {
  const isLive = r.status === 'running' || r.status === 'queued';
  const segments: RenderSegment[] = [];

  // Pass 1: Normalize events chronologically (including multi-turn `user` messages & legacy unmerged tool results)
  const normalized: Array<
    | { kind: 'user'; key: string; text: string }
    | { kind: 'thinking'; key: string; text: string }
    | { kind: 'tool'; key: string; title: string; summary: string; input: string; result: string; isError: boolean; running: boolean }
    | { kind: 'text'; key: string; text: string }
  > = [];

  const hasExplicitUser = rawEvents.some((e) => e && e.kind === 'user');
  if (!hasExplicitUser && r.task) {
    normalized.push({ kind: 'user', key: 'user-initial', text: String(r.task) });
  }

  for (let idx = 0; idx < rawEvents.length; idx++) {
    const ev = rawEvents[idx];
    if (!ev) continue;
    const evKey = ev.id || `ev-${idx}`;

    if (ev.kind === 'user') {
      const txt = String(ev.text || '').trim();
      if (txt) normalized.push({ kind: 'user', key: `user-${evKey}`, text: txt });
    } else if (ev.kind === 'thinking') {
      const txt = String(ev.text || '');
      if (!txt.trim()) continue;
      const prev = normalized[normalized.length - 1];
      if (prev && prev.kind === 'thinking') {
        prev.text += txt;
      } else {
        normalized.push({ kind: 'thinking', key: `think-${evKey}`, text: txt });
      }
    } else if (ev.kind === 'tool') {
      const hasResult = typeof ev.result === 'string';
      normalized.push({
        kind: 'tool',
        key: `tool-${ev.callId || evKey}`,
        title: ev.title || 'tool',
        summary: String(ev.text || '').split('\n')[0].trim(),
        input: String(ev.input || ev.text || ''),
        result: hasResult ? String(ev.result) : '',
        isError: Boolean(ev.isError),
        running: ev.status === 'running' && !hasResult && isLive,
      });
    } else if (ev.kind === 'tool_result' || ev.kind === 'tool_error') {
      let merged = false;
      for (let j = normalized.length - 1; j >= 0; j--) {
        const cand = normalized[j];
        if (cand.kind === 'tool' && !cand.result && (!ev.title || cand.title === ev.title)) {
          cand.result = String(ev.text || '');
          cand.isError = ev.kind === 'tool_error';
          cand.running = false;
          merged = true;
          break;
        }
      }
      if (!merged && ev.text) {
        normalized.push({
          kind: 'tool',
          key: `tool-legacy-${evKey}`,
          title: ev.title || 'tool',
          summary: String(ev.text).split('\n')[0].slice(0, 80),
          input: '',
          result: String(ev.text),
          isError: ev.kind === 'tool_error',
          running: false,
        });
      }
    } else if (ev.kind === 'text') {
      const txt = String(ev.text || '');
      if (!txt) continue;
      const prev = normalized[normalized.length - 1];
      if (prev && prev.kind === 'text') {
        prev.text += txt;
      } else {
        normalized.push({ kind: 'text', key: `text-${evKey}`, text: txt });
      }
    }
  }

  // Pass 2: Group consecutive thinking/tool items between user/assistant turns
  let stepGroupIdx = 0;
  let assistantIdx = 0;
  let pendingSteps: StepItem[] = [];

  const flushSteps = (isTailLive: boolean) => {
    if (pendingSteps.length === 0) return;
    const key = `steps-${stepGroupIdx++}`;
    segments.push({ key, kind: 'steps', items: pendingSteps, isLive: isTailLive });
    pendingSteps = [];
  };

  for (let i = 0; i < normalized.length; i++) {
    const item = normalized[i];
    const isLast = i === normalized.length - 1;
    if (item.kind === 'user') {
      flushSteps(false);
      segments.push({ key: item.key, kind: 'user', text: item.text });
    } else if (item.kind === 'thinking') {
      pendingSteps.push({
        key: item.key,
        kind: 'thinking',
        text: item.text,
        streaming: isLive && isLast,
      });
    } else if (item.kind === 'tool') {
      pendingSteps.push({
        key: item.key,
        kind: 'tool',
        title: item.title,
        summary: item.summary,
        input: item.input,
        result: item.result,
        isError: item.isError,
        running: item.running,
      });
    } else if (item.kind === 'text') {
      flushSteps(false);
      segments.push({
        key: `assistant-${assistantIdx++}`,
        kind: 'assistant',
        text: item.text,
        isStreaming: isLive && isLast,
      });
    }
  }
  flushSteps(isLive);

  // Fallback for latest turn final answer when completed and not yet present after last user message
  if (!isLive && r.answer) {
    let lastUserIdx = -1;
    for (let i = segments.length - 1; i >= 0; i--) {
      if (segments[i].kind === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg.kind === 'assistant' && segments.length - 1 > lastUserIdx) {
      if (r.answer.length > lastSeg.text.length) {
        lastSeg.text = r.answer;
      }
      lastSeg.isStreaming = false;
    } else {
      segments.push({
        key: `assistant-final-${lastUserIdx}`,
        kind: 'assistant',
        text: String(r.answer),
        isStreaming: false,
      });
    }
  }

  if (r.error) {
    segments.push({ key: 'error-0', kind: 'error', text: String(r.error) });
  }

  return segments;
}

function bindDetailsPref(det: HTMLDetailsElement, key: string, defaultOpen: boolean) {
  const pref = userDetailsPref.has(key) ? userDetailsPref.get(key)! : defaultOpen;
  det.open = pref;
  det.addEventListener('toggle', () => {
    userDetailsPref.set(key, det.open);
  });
}

function buildStepItemEl(item: StepItem): HTMLDetailsElement {
  const L = t();
  if (item.kind === 'thinking') {
    const det = document.createElement('details');
    det.className = `msg-thinking${item.streaming ? ' is-streaming' : ''}`;
    det.dataset.stepKey = item.key;
    bindDetailsPref(det, item.key, item.streaming);

    const sum = document.createElement('summary');
    const lbl = document.createElement('span');
    lbl.textContent = item.streaming ? L.thinkingLive : L.thinkingLabel;
    const caret = document.createElement('span');
    caret.className = 'disclosure-caret';
    sum.append(lbl, caret);

    const body = document.createElement('div');
    body.className = `msg-thinking-body${item.streaming ? ' is-streaming' : ''}`;
    body.textContent = item.text;

    det.append(sum, body);
    return det;
  }

  // Tool call card (input + output unified into one row)
  const det = document.createElement('details');
  det.className = `msg-tool${item.isError ? ' is-error' : ''}${item.running ? ' is-running' : ''}`;
  det.dataset.stepKey = item.key;
  bindDetailsPref(det, item.key, false);

  const sum = document.createElement('summary');
  const verb = document.createElement('span');
  verb.className = 'tool-verb';
  verb.textContent = item.title;
  const target = document.createElement('span');
  target.className = 'tool-target';
  target.textContent = item.summary;
  const caret = document.createElement('span');
  caret.className = 'disclosure-caret';
  sum.append(verb, target, caret);

  if (item.isError) {
    const st = document.createElement('span');
    st.className = 'tool-state is-err';
    st.textContent = '✕';
    sum.appendChild(st);
  }

  det.appendChild(sum);

  if (item.input || item.result) {
    const body = document.createElement('div');
    body.className = 'msg-tool-body';
    const box = document.createElement('div');
    box.className = 'tool-box';

    if (item.input && item.input !== '{}') {
      const hIn = document.createElement('div');
      hIn.className = 'tool-box-head';
      hIn.textContent = L.toolInput;
      const preIn = document.createElement('pre');
      preIn.className = 'msg-tool-pre';
      preIn.textContent = item.input;
      box.append(hIn, preIn);
    }
    if (item.result) {
      const hOut = document.createElement('div');
      hOut.className = 'tool-box-head';
      hOut.textContent = L.toolOutput;
      const preOut = document.createElement('pre');
      preOut.className = 'msg-tool-pre';
      preOut.textContent = item.result;
      box.append(hOut, preOut);
    }
    body.appendChild(box);
    det.appendChild(body);
  }

  return det;
}

function updateStepItemEl(det: HTMLDetailsElement, item: StepItem) {
  const L = t();
  if (item.kind === 'thinking') {
    det.className = `msg-thinking${item.streaming ? ' is-streaming' : ''}`;
    const lbl = det.querySelector<HTMLElement>('summary > span:first-child');
    if (lbl) lbl.textContent = item.streaming ? L.thinkingLive : L.thinkingLabel;
    const body = det.querySelector<HTMLElement>('.msg-thinking-body');
    if (body) {
      body.className = `msg-thinking-body${item.streaming ? ' is-streaming' : ''}`;
      if (body.textContent !== item.text) {
        const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 30;
        body.textContent = item.text;
        if (atBottom) body.scrollTop = body.scrollHeight;
      }
    }
    return;
  }

  // Update tool row in place without disturbing open state
  det.className = `msg-tool${item.isError ? ' is-error' : ''}${item.running ? ' is-running' : ''}`;
  const target = det.querySelector<HTMLElement>('.tool-target');
  if (target && target.textContent !== item.summary) target.textContent = item.summary;

  const summaryEl = det.querySelector<HTMLElement>(':scope > summary');
  if (summaryEl) {
    const errMark = summaryEl.querySelector('.tool-state.is-err');
    if (item.isError && !errMark) {
      const st = document.createElement('span');
      st.className = 'tool-state is-err';
      st.textContent = '✕';
      summaryEl.appendChild(st);
    } else if (!item.isError && errMark) {
      errMark.remove();
    }
  }

  const existingResultPre = det.querySelectorAll<HTMLElement>('.msg-tool-pre');
  const lastPre = existingResultPre[existingResultPre.length - 1];
  const needsRebuildBody =
    Boolean(item.result) && (!lastPre || lastPre.textContent !== item.result);
  if (needsRebuildBody) {
    det.querySelector('.msg-tool-body')?.remove();
    const fresh = buildStepItemEl(item);
    const freshBody = fresh.querySelector('.msg-tool-body');
    if (freshBody) det.appendChild(freshBody);
  }
}

function createSegmentEl(seg: RenderSegment): HTMLElement {
  const L = t();
  if (seg.kind === 'user') {
    const div = document.createElement('div');
    div.className = 'msg-user';
    div.textContent = seg.text;
    return div;
  }

  if (seg.kind === 'error') {
    const div = document.createElement('div');
    div.className = 'msg-error';
    div.textContent = seg.text;
    return div;
  }

  if (seg.kind === 'assistant') {
    const div = document.createElement('div');
    div.className = `msg-assistant${seg.isStreaming ? ' is-streaming' : ''}`;
    renderMarkdownInto(div, seg.text);
    return div;
  }

  // Step group
  const det = document.createElement('details');
  det.className = 'step-group';
  bindDetailsPref(det, seg.key, seg.isLive);

  const sum = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'step-group-title';
  const toolCount = seg.items.filter((i) => i.kind === 'tool').length;
  const count = Math.max(toolCount, seg.items.length);
  title.textContent = seg.isLive ? L.stepsLive(count) : L.stepsLabel(count);
  const caret = document.createElement('span');
  caret.className = 'disclosure-caret';
  sum.append(title, caret);

  const body = document.createElement('div');
  body.className = 'step-group-body';
  for (const item of seg.items) {
    body.appendChild(buildStepItemEl(item));
  }
  det.append(sum, body);
  return det;
}

function patchSegmentEl(el: HTMLElement, seg: RenderSegment) {
  const L = t();
  if (seg.kind === 'assistant') {
    el.className = `msg-assistant${seg.isStreaming ? ' is-streaming' : ''}`;
    renderMarkdownInto(el, seg.text);
    return;
  }
  if (seg.kind === 'error') {
    if (el.textContent !== seg.text) el.textContent = seg.text;
    return;
  }
  if (seg.kind === 'steps') {
    const det = el as HTMLDetailsElement;
    if (!userDetailsPref.has(seg.key)) {
      det.open = seg.isLive;
    }
    const title = det.querySelector<HTMLElement>('.step-group-title');
    const toolCount = seg.items.filter((i) => i.kind === 'tool').length;
    const count = Math.max(toolCount, seg.items.length);
    if (title) title.textContent = seg.isLive ? L.stepsLive(count) : L.stepsLabel(count);

    const body = det.querySelector<HTMLElement>('.step-group-body');
    if (!body) return;

    const existing = new Map<string, HTMLDetailsElement>();
    body.querySelectorAll<HTMLDetailsElement>(':scope > details[data-step-key]').forEach((child) => {
      if (child.dataset.stepKey) existing.set(child.dataset.stepKey, child);
    });

    for (const item of seg.items) {
      const node = existing.get(item.key);
      if (node) {
        updateStepItemEl(node, item);
      } else {
        body.appendChild(buildStepItemEl(item));
      }
    }
  }
}

function segmentSignature(seg: RenderSegment): string {
  if (seg.kind === 'user' || seg.kind === 'error') return `${seg.kind}:${seg.key}:${seg.text.length}`;
  if (seg.kind === 'assistant') return `a:${seg.key}:${seg.isStreaming ? 1 : 0}:${seg.text.length}:${seg.text.slice(-24)}`;
  return `s:${seg.key}:${seg.isLive ? 1 : 0}:${seg.items
    .map((it) =>
      it.kind === 'thinking'
        ? `t:${it.key}:${it.streaming ? 1 : 0}:${it.text.length}`
        : `c:${it.key}:${it.running ? 1 : 0}:${it.isError ? 1 : 0}:${it.result.length}`
    )
    .join('|')}`;
}

function renderDetailIncremental(r: any, events: RawEvent[]) {
  const msgBox = $('detail-messages');
  const segments = buildDetailSegments(r, events);
  const fullSig = `${r.id}|${r.status}|${segments.map(segmentSignature).join('||')}`;

  if (lastDetailRunId === r.id && fullSig === lastDetailSig) {
    return; // Exact match: zero DOM writes, preserves text selection & scroll
  }

  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 72;
  const isNewRun = lastDetailRunId !== r.id;

  if (isNewRun) {
    msgBox.textContent = '';
    segmentElMap.clear();
    userDetailsPref.clear();
    lastRenderedSegments = [];
    lastDetailRunId = r.id;
  }

  const prevByKey = new Map(lastRenderedSegments.map((s) => [s.key, s]));
  const nextKeys = new Set(segments.map((s) => s.key));

  // Remove stale segments if any
  for (const [k, node] of [...segmentElMap.entries()]) {
    if (!nextKeys.has(k)) {
      node.remove();
      segmentElMap.delete(k);
    }
  }

  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    const prev = prevByKey.get(seg.key);
    let el = segmentElMap.get(seg.key);
    if (!el) {
      el = createSegmentEl(seg);
      segmentElMap.set(seg.key, el);
    } else if (!prev || segmentSignature(prev) !== segmentSignature(seg)) {
      patchSegmentEl(el, seg);
    }
    const currentAtIdx = msgBox.children[idx] || null;
    if (el !== currentAtIdx) {
      msgBox.insertBefore(el, currentAtIdx);
    }
  }

  lastRenderedSegments = segments;
  lastDetailSig = fullSig;

  if (isNewRun || nearBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }
}

function showListView() {
  selectedRunId = null;
  currentDetailRun = null;
  lastDetailRunId = null;
  lastDetailSig = '';
  document.querySelector('.detail-header')?.classList.remove('is-live');
  $('main-topbar').hidden = false;
  $('agents-list-view').hidden = false;
  $('agent-detail-view').hidden = true;
  scheduleNextPoll();
}

async function openDetail(runId: string) {
  selectedRunId = runId;
  detailPollTick = 0;
  $('main-topbar').hidden = true;
  $('agents-list-view').hidden = true;
  $('agent-detail-view').hidden = false;
  await refreshDetail();
  scheduleNextPoll();
}

async function refreshDetail() {
  const targetId = selectedRunId;
  if (!targetId) return;
  try {
    const detail = await callTool<{ run: any; events: RawEvent[] }>('omp_ui_run_detail', { run_id: targetId });
    // Guard against stale async responses after the user switched to another run or went back
    if (!detail?.run || selectedRunId !== targetId || detail.run.id !== targetId) return;
    const r = detail.run;
    currentDetailRun = r;
    const isLive = r.status === 'running' || r.status === 'queued';

    $('detail-status-dot').className = `status-dot ${statusClass(r.status)}`;
    document.querySelector('.detail-header')?.classList.toggle('is-live', isLive);
    $('detail-title').textContent = r.task;
    const meta = [shortModel(r.model), r.thinking ? `${r.thinking}` : null, fmtDur(r.durationMs)].filter(Boolean).join(' · ');
    $('detail-meta').textContent = meta;

    $('detail-stop-btn').hidden = !isLive;
    $<HTMLButtonElement>('followup-send-btn').disabled = isLive;
    $<HTMLTextAreaElement>('followup-input').placeholder = isLive ? t().followupBusy : t().followupPlaceholder;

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

    renderDetailIncremental(r, detail.events || []);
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
  $<HTMLInputElement>('allow-caller-override').checked = Boolean(snap.effective.allowCallerOverride);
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
    scheduleNextPoll();
  }
}

async function pollTick(detailOnly = false) {
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    if (!detailOnly) {
      const data = await callTool<{ runs: any[]; pool: Snapshot['pool'] }>('omp_ui_runs_list', { limit: 40 });
      if (data) {
        if (snapshot) {
          snapshot.runs = data.runs;
          snapshot.pool = data.pool;
        }
        updatePoolAndBadge(data.runs, data.pool);
        if (!selectedRunId) {
          renderRunsList(data.runs);
        }
      }
    }
    if (selectedRunId) {
      await refreshDetail();
    }
  } catch {
    /* ignore transient poll error */
  } finally {
    pollInFlight = false;
    scheduleNextPoll();
  }
}

function scheduleNextPoll() {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (document.hidden) return;

  const detailActive = Boolean(
    selectedRunId &&
      currentDetailRun &&
      (currentDetailRun.status === 'running' || currentDetailRun.status === 'queued')
  );
  if (detailActive) {
    pollTimer = window.setTimeout(() => {
      detailPollTick = (detailPollTick + 1) % 6;
      void pollTick(detailPollTick !== 0);
    }, 350);
    return;
  }

  const hasActive = Boolean(snapshot && (snapshot.pool.active > 0 || snapshot.pool.queued > 0));
  const interval = hasActive ? 1500 : activeTab === 'agents' ? 5000 : 10000;
  pollTimer = window.setTimeout(() => void pollTick(false), interval);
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
  scheduleNextPoll();
}

// ---------- Wire Events ----------

$('tab-agents').onclick = () => switchTab('agents');
$('tab-settings').onclick = () => switchTab('settings');

$('lang-toggle').onclick = () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  applyLabels();
  lastDetailSig = '';
  if (selectedRunId) void refreshDetail();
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
  if (newRunSubmitting) return;
  const ta = $<HTMLTextAreaElement>('new-run-task');
  const task = ta.value.trim();
  if (!task) return;
  const btn = $<HTMLButtonElement>('new-run-submit');
  newRunSubmitting = true;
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
    await pollTick(false);
    await openDetail(res.run_id);
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  } finally {
    newRunSubmitting = false;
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
  await pollTick(false);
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
  await pollTick(false);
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
  if (followupSubmitting) return;
  const input = $<HTMLTextAreaElement>('followup-input');
  const task = input.value.trim();
  if (!task || !currentDetailRun) return;
  if (currentDetailRun.status === 'running' || currentDetailRun.status === 'queued') return;
  const btn = $<HTMLButtonElement>('followup-send-btn');
  followupSubmitting = true;
  btn.disabled = true;
  try {
    await callTool<{ run_id: string }>('omp_ui_run_send', {
      task,
      run_id: currentDetailRun.id,
      cwd: currentDetailRun.cwd || undefined,
      model: currentDetailRun.model && !String(currentDetailRun.model).startsWith('(') ? currentDetailRun.model : undefined,
      thinking: currentDetailRun.thinking || undefined,
      permission_mode: currentDetailRun.permissionMode || undefined,
      session_id: currentDetailRun.sessionId || undefined,
    });
    input.value = '';
    await refreshDetail();
    scheduleNextPoll();
  } catch (err: any) {
    showInlineError(err?.message || String(err));
  } finally {
    followupSubmitting = false;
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
        allowCallerOverride: $<HTMLInputElement>('allow-caller-override').checked,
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

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void pollTick(false);
  else if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
});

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
}

window.addEventListener('beforeunload', () => {
  if (pollTimer !== null) clearTimeout(pollTimer);
});

void boot();
