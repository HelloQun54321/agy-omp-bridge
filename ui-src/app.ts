import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

interface QuotaWindow {
  id: string;
  label: string;
  shortLabel?: string;
  percent: number;
  status?: string;
  resetsAt?: number | string | null;
}

interface QuotaProvider {
  provider: string;
  title: string;
  accountLabel?: string;
  fetchedAt?: number;
  windows: QuotaWindow[];
}

interface QuotaPayload {
  ok: boolean;
  configured?: boolean;
  source?: string;
  fetchedAt?: number;
  error?: string | null;
  providers?: QuotaProvider[];
  windows?: QuotaWindow[];
}

interface ModelItem {
  id: string;
  fullId: string;
  name: string;
  reasoning: boolean;
  contextWindow: number | null;
}

interface RunRecord {
  id: string;
  task: string;
  title?: string | null;
  status?: string;
  model?: string | null;
  requestedModel?: string | null;
  fallback?: boolean;
  cwd?: string | null;
  error?: string | null;
  answer?: string | null;
  source?: string;
  durationMs?: number | null;
  updatedAt?: number;
  createdAt?: number;
  [key: string]: unknown;
}

interface Settings {
  autoTitle?: boolean;
  titleModel?: string;
  [key: string]: unknown;
}

interface Snapshot {
  version: string;
  binary: { ok: boolean; binPath: string | null; version: string | null; error: string | null };
  ompAgentDir: string;
  settingsPath: string;
  settings?: Settings;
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
    autoTitle?: boolean;
    titleModel?: string;
  };
  roles: Record<string, string>;
  providers: Array<{ id: string; authenticated: boolean; models: ModelItem[] }>;
  quota: QuotaPayload;
  pool: { active: number; max: number; queued: number };
  runs: RunRecord[];
}

interface ThemeInfo {
  found?: boolean;
  themeId?: string;
  label?: string;
  mode?: string;
  seeds?: {
    background?: string;
    primary?: string;
    codeForeground?: string;
    [key: string]: unknown;
  } | null;
  wallpaper?: {
    dataUrl?: string;
    opacity?: number;
    rendering?: string;
  } | null;
}

type ToolKind = 'read' | 'search' | 'edit' | 'write' | 'bash' | 'web' | 'other';

interface RawBtwFollowUp {
  question?: string;
  answer?: string;
  status?: string;
  error?: string | null;
  createdAt?: number;
  updatedAt?: number;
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
  // Enhanced contract fields
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
  done?: boolean;
  running?: boolean;
  toolKind?: string;
  filePath?: string;
  firstLine?: string | number;
  added?: number;
  removed?: number;
  attempt?: number;
  maxAttempts?: number;
  from?: string;
  to?: string;
  fallback?: boolean;
  reason?: string;
  diff?: string;
  // Steer / btw side-question events
  recordId?: string | null;
  question?: string;
  answer?: string;
  error?: string | null;
  followUps?: RawBtwFollowUp[];
  updatedAt?: number;
  rev?: number;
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
  toolKind: ToolKind;
  filePath: string;
  firstLine: string;
  added?: number;
  removed?: number;
  diff?: string;
  durationMs?: number;
  startedAt?: number;
  endedAt?: number;
  ts?: number;
  callId?: string;
}

interface NormalizedThinkingStep {
  key: string;
  kind: 'thinking';
  text: string;
  streaming: boolean;
  startedAt?: number;
  durationMs?: number;
  done: boolean;
  ts?: number;
}

type StepItem = NormalizedToolStep | NormalizedThinkingStep;

interface AssistantSegment {
  key: string;
  kind: 'assistant';
  text: string;
  isStreaming: boolean;
  telemetry: string | null;
}

interface NormalizedBtwFollowUp {
  question: string;
  answer: string;
  status: string;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

type RenderSegment =
  | { key: string; kind: 'user'; text: string }
  | {
      key: string;
      kind: 'steps';
      items: StepItem[];
      isLive: boolean;
      startedAt: number | null;
      durationMs: number;
    }
  | AssistantSegment
  | { key: string; kind: 'model'; title: string; text: string; from?: string; to?: string; fallback?: boolean; reason?: string }
  | { key: string; kind: 'retry'; status: string; attempt?: number; maxAttempts?: number; text: string }
  | { key: string; kind: 'error'; text: string }
  | { key: string; kind: 'steer'; text: string }
  | {
      key: string;
      kind: 'btw';
      eventId: string;
      recordId: string | null;
      question: string;
      answer: string;
      status: string;
      error: string | null;
      followUps: NormalizedBtwFollowUp[];
      updatedAt: number;
      collapseKey: string;
    };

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
    newPlaceholder: '让 omp 执行任务（0 AGY Token）…',
    followupPlaceholderIdle: '继续追问，或输入 /btw 旁路提问…',
    followupPlaceholderRunning: '运行中可直接插话纠偏，或输入 /btw 旁路提问…',
    followupPlaceholderBtw: '输入旁路问题（不打扰主任务、不写入主会话）…',
    sendTitle: '发送 (Enter)',
    steerSendTitle: '插话纠偏 (Enter)',
    btwSendTitle: '旁路提问 (Enter)',
    btwToggleTitle: '切换 btw 旁路提问模式',
    btwTag: 'btw',
    btwThinking: '思考中…',
    btwCancelTitle: '取消旁路提问',
    btwFollowupAction: '追问',
    btwFollowupTitle: '针对这条旁路回答继续追问',
    btwFollowupPill: 'btw 追问',
    btwFollowupClear: '取消 btw 追问',
    btwEmptyQuestion: '请输入旁路问题',
    btwQueuedHint: '排队中暂不支持插话，可先输入 /btw 旁路提问，或等待任务启动',
    btwCancelledNote: '已取消',
    btwInterruptedNote: '已中断',
    btwFailedNote: '旁路提问失败',
    steerFailedNote: '插话纠偏失败',
    steerLabel: '插话',
    stop: '停止',
    refreshQuota: '刷新额度',
    quotaHeading: '订阅额度',
    quotaNoWindows: '暂无用量窗口',
    copyTern: 'Tern 接管',
    copied: '已复制',
    openingTern: '打开中…',
    openedInTern: '已在 Tern 打开',
    ternTitle: '在 Tern 中打开当前会话（未安装时自动复制 omp --resume 命令）',
    ternCopiedTitle: '未检测到 Tern，已复制命令',
    ternFailedManualCopy: '无法打开 Tern 且自动复制失败，请手动复制：',
    ternOpenFailed: '无法在 Tern 中打开会话',
    copyFailed: '复制失败',
    thinkingLabel: '思考',
    toolInput: '输入',
    toolOutput: '输出',
    runningSlots: (a: number, q: number) => (q > 0 ? `${a} 运行中 · ${q} 排队` : `${a} 运行中`),
    modelHeading: '模型与执行',
    fallbackTag: '回退',
    modelSwitch: '切换模型',
    fallbackTitle: (req: string, actual: string) => `请求: ${req} → 实际: ${actual}`,
    lblDefaultModel: '默认模型',
    autoModel: '自动（config.yml）',
    autoTitleLabel: '自动生成对话标题',
    autoTitleHint: '由轻量模型为每次运行生成简洁标题，悬停列表可查看原始任务',
    titleModelLabel: '标题生成模型',
    titleModelAuto: '自动（轻量模型）',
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
    envHint: '账号与自定义模型由本地 omp 管理（终端运行 omp login 或编辑 ~/.omp/agent/models.yml），插件自动识别，无需在此重复填 Key。',
    summaryAdv: '运行环境与已发现渠道',
    colProvider: '渠道',
    colAuth: '鉴权',
    colCount: '模型数',
    reset: '恢复默认',
    save: '保存',
    savedBtn: '已保存',
    resetBtn: '已恢复',
    resetsAt: (s: string) => `重置于 ${s}`,
    authOk: '已就绪',
    authCustom: '自定义',
    // Detail timeline labels
    workingTitle: '处理中',
    workedFor: (dur: string) => `处理用时 ${dur}`,
    thinkingElapsed: (sec: string) => `Thinking... ${sec}秒`,
    thoughtLabel: '思考',
    workLine: (sec: string, queued: boolean) => (queued ? '排队中…' : `${sec}秒 Working...`),
    showMore: '展开全部',
    showLess: '收起',
    diffUnchanged: (n: number) => (n > 0 ? `··· ${n} 行未更改` : '···'),
    diffMoreLines: (n: number) => `${n} more lines · 显示全部`,
    copy: '复制',
    copiedShort: '已复制',
    toolNames: { read: 'Read', search: 'Search', edit: 'Edit', write: 'Write', bash: 'Bash', web: 'Web', other: 'Tool' } as Record<ToolKind, string>,
    toolThinking: '思考',
    stepsSummary: (tools: number, steps: number) => `${tools} 个工具 · ${steps} 个步骤`,
    retrying: (a: number, m: number) => (m > 0 ? `正在重试 (${a}/${m})…` : `正在重试 (${a})…`),
    recovered: (n: number) => `重试 ${n} 次后已恢复`,
    retryFailed: (n: number) => (n > 0 ? `重试失败（${n} 次）` : '重试失败'),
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
    followupPlaceholderIdle: 'Send follow-up, or /btw for a side question…',
    followupPlaceholderRunning: 'Steer while running, or /btw for a side question…',
    followupPlaceholderBtw: 'Ask a side question (does not interrupt or pollute main session)…',
    sendTitle: 'Send (Enter)',
    steerSendTitle: 'Steer (Enter)',
    btwSendTitle: 'Ask side question (Enter)',
    btwToggleTitle: 'Toggle btw side-question mode',
    btwTag: 'btw',
    btwThinking: 'Thinking…',
    btwCancelTitle: 'Cancel side question',
    btwFollowupAction: 'Follow up',
    btwFollowupTitle: 'Ask a follow-up on this side answer',
    btwFollowupPill: 'btw follow-up',
    btwFollowupClear: 'Clear btw follow-up',
    btwEmptyQuestion: 'Enter a side question',
    btwQueuedHint: 'Steering is unavailable while queued — use /btw or wait until it starts',
    btwCancelledNote: 'Cancelled',
    btwInterruptedNote: 'Interrupted',
    btwFailedNote: 'Side question failed',
    steerFailedNote: 'Steer failed',
    steerLabel: 'Steer',
    stop: 'Stop',
    refreshQuota: 'Refresh quota',
    quotaHeading: 'Subscription Quota',
    quotaNoWindows: 'No quota windows',
    copyTern: 'Tern',
    copied: 'Copied',
    openingTern: 'Opening…',
    openedInTern: 'Opened in Tern',
    ternTitle: 'Open current session in Tern (auto-copies omp --resume if Tern is not installed)',
    ternCopiedTitle: 'Tern not detected — command copied',
    ternFailedManualCopy: 'Could not open Tern or copy automatically — copy manually:',
    ternOpenFailed: 'Could not open session in Tern',
    copyFailed: 'Copy failed',
    thinkingLabel: 'Thought',
    toolInput: 'Input',
    toolOutput: 'Output',
    runningSlots: (a: number, q: number) => (q > 0 ? `${a} running · ${q} queued` : `${a} running`),
    modelHeading: 'Model & Execution',
    fallbackTag: 'fallback',
    modelSwitch: 'Model',
    fallbackTitle: (req: string, actual: string) => `Requested: ${req} → Actual: ${actual}`,
    lblDefaultModel: 'Model',
    autoModel: 'Auto (config.yml)',
    autoTitleLabel: 'Auto-generate titles',
    autoTitleHint: 'Generate a concise title with a lightweight model; hover to see the full task',
    titleModelLabel: 'Title model',
    titleModelAuto: 'Auto (lightweight role)',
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
    envHint: 'Accounts and custom models are managed locally by omp (run omp login or edit ~/.omp/agent/models.yml) and auto-discovered here — no API keys are stored in the bridge.',
    summaryAdv: 'Environment & Providers',
    colProvider: 'Provider',
    colAuth: 'Auth',
    colCount: 'Models',
    reset: 'Reset',
    save: 'Save',
    savedBtn: 'Saved',
    resetBtn: 'Reset',
    resetsAt: (s: string) => `Resets ${s}`,
    authOk: 'Ready',
    authCustom: 'Custom',
    // Detail timeline labels
    workingTitle: 'Working',
    workedFor: (dur: string) => `Worked for ${dur}`,
    thinkingElapsed: (sec: string) => `Thinking... ${sec}s`,
    thoughtLabel: 'Thought',
    workLine: (sec: string, queued: boolean) => (queued ? 'Queued…' : `${sec}s Working...`),
    showMore: 'Show more',
    showLess: 'Show less',
    diffUnchanged: (n: number) => (n > 0 ? `··· ${n} unchanged ${n === 1 ? 'line' : 'lines'}` : '···'),
    diffMoreLines: (n: number) => `${n} more lines · Show all`,
    copy: 'Copy',
    copiedShort: 'Copied',
    toolNames: { read: 'Read', search: 'Search', edit: 'Edit', write: 'Write', bash: 'Bash', web: 'Web', other: 'Tool' } as Record<ToolKind, string>,
    toolThinking: 'Thought',
    stepsSummary: (tools: number, steps: number) => `${tools} tools · ${steps} steps`,
    retrying: (a: number, m: number) => (m > 0 ? `Retrying (${a}/${m})…` : `Retrying (${a})…`),
    recovered: (n: number) => `Recovered after ${n} retry${n === 1 ? '' : 's'}`,
    retryFailed: (n: number) => (n > 0 ? `Retry failed (${n})` : 'Retry failed'),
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
let btwMode = false;
let replyBtwRecordId: string | null = null;
let btwPollUntil = 0;
const collapsedBtwKeys = new Set<string>();
const btwCancelPending = new Set<string>();

let inlineStatusTimer: number | null = null;
let saveBtnTimer: number | null = null;
let resetBtnTimer: number | null = null;
let resumeBtnTimer: number | null = null;
let liveTimer: number | null = null;
let themeFetchSeq = 0;

// Incremental detail event cache (since_rev delta merging)
let detailEventsCache: RawEvent[] = [];
const detailEventsIndex = new Map<string, number>();
let detailLastRev: number | null = null;
let detailCacheRunId: string | null = null;

function resetDetailCache() {
  detailEventsCache = [];
  detailEventsIndex.clear();
  detailLastRev = null;
  detailCacheRunId = null;
}

// Incremental detail rendering state
let lastDetailRunId: string | null = null;
let lastDetailSig = '';
let lastRenderedSegments: RenderSegment[] = [];
const userDetailsPref = new Map<string, boolean>();
const userFoldPref = new Map<string, boolean>();
const diffExpandPref = new Map<string, boolean>();
const segmentElMap = new Map<string, HTMLElement>();
const renderedMarkdownMap = new WeakMap<HTMLElement, string>();
const btwSegByEl = new WeakMap<HTMLElement, Extract<RenderSegment, { kind: 'btw' }>>();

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

interface RunModelInfo {
  model?: string | null;
  requestedModel?: string | null;
  fallback?: boolean;
}

function isFallbackRun(r: RunModelInfo | null | undefined): boolean {
  if (!r) return false;
  if (r.fallback) return true;
  return Boolean(r.requestedModel && r.model && r.requestedModel !== r.model);
}

function modelWithFallbackHtml(r: RunModelInfo | null | undefined): string {
  const modelName = shortModel(r?.model);
  if (!isFallbackRun(r)) return esc(modelName);
  const requested = String(r?.requestedModel || '');
  const actual = String(r?.model || '');
  const tip = requested ? t().fallbackTitle(requested, actual) : actual;
  return `<span class="model-fallback-wrap" title="${esc(tip)}"><span class="model-name">${esc(modelName)}</span><span class="fallback-tag">${esc(t().fallbackTag)}</span></span>`;
}

function fmtDur(ms: number | null | undefined): string {
  if (typeof ms !== 'number') return '';
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function fmtStageDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const totalSec = ms / 1000;
  if (lang === 'zh') {
    if (totalSec < 60) return `${totalSec < 10 ? totalSec.toFixed(1) : Math.round(totalSec)}秒`;
    const m = Math.floor(totalSec / 60);
    const s = Math.round(totalSec % 60);
    if (m >= 60) return `${Math.floor(m / 60)}小时 ${m % 60}分`;
    return `${m}分 ${s}秒`;
  }
  if (totalSec < 60) return `${totalSec < 10 ? totalSec.toFixed(1) : Math.round(totalSec)}s`;
  const m = Math.floor(totalSec / 60);
  const s = Math.round(totalSec % 60);
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}m ${s}s`;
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

function fmtQuotaReset(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  let date: Date;
  if (typeof value === 'number' && Number.isFinite(value)) {
    date = new Date(value < 1e12 ? value * 1000 : value);
  } else {
    const raw = String(value).trim();
    const num = Number(raw);
    if (raw !== '' && Number.isFinite(num)) {
      date = new Date(num < 1e12 ? num * 1000 : num);
    } else {
      date = new Date(raw);
    }
  }
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
  return date.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function normQuotaKey(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}

const QUOTA_WIN_LABELS_ZH: Record<string, string> = {
  '5 hour': '5 小时',
  '5hour': '5 小时',
  '5h': '5 小时',
  '5 hour rolling': '5 小时',
  rolling: '5 小时',
  session: '5 小时',
  weekly: '本周',
  week: '本周',
  '7 day': '本周',
  '7d': '本周',
  '7day': '本周',
  monthly: '本月',
  month: '本月',
  '30 day': '本月',
  '30d': '本月',
  '30day': '本月',
};

const QUOTA_SHORT_ZH: Record<string, string> = {
  '5 hour': '5h',
  '5hour': '5h',
  '5h': '5h',
  '5 hour rolling': '5h',
  rolling: '5h',
  session: '5h',
  weekly: '周',
  week: '周',
  '7 day': '周',
  '7d': '周',
  '7day': '周',
  monthly: '月',
  month: '月',
  '30 day': '月',
  '30d': '月',
  '30day': '月',
};

const QUOTA_SHORT_EN: Record<string, string> = {
  '5 hour': '5h',
  '5hour': '5h',
  '5h': '5h',
  '5 hour rolling': '5h',
  rolling: '5h',
  session: '5h',
  weekly: 'W',
  week: 'W',
  '7 day': 'W',
  '7d': 'W',
  '7day': 'W',
  monthly: 'M',
  month: 'M',
  '30 day': 'M',
  '30d': 'M',
  '30day': 'M',
};

function quotaWindowLabel(w: QuotaWindow): string {
  const raw = String(w.label || '').trim();
  const id = String(w.id || '').trim();
  if (lang === 'zh') {
    const mapped = QUOTA_WIN_LABELS_ZH[normQuotaKey(raw)] || QUOTA_WIN_LABELS_ZH[normQuotaKey(id)];
    if (mapped) return mapped;
  }
  return raw || id || 'Quota';
}

function quotaShortLabel(w: QuotaWindow): string {
  const raw = String(w.label || '').trim();
  const id = String(w.id || '').trim();
  if (lang === 'zh') {
    const mapped = QUOTA_SHORT_ZH[normQuotaKey(id)] || QUOTA_SHORT_ZH[normQuotaKey(raw)];
    if (mapped) return mapped;
  }
  if (w.shortLabel && String(w.shortLabel).trim()) return String(w.shortLabel).trim();
  if (lang === 'en') {
    const mapped = QUOTA_SHORT_EN[normQuotaKey(id)] || QUOTA_SHORT_EN[normQuotaKey(raw)];
    if (mapped) return mapped;
  }
  return raw || id || 'Q';
}

function quotaProviderList(quota: QuotaPayload | undefined): QuotaProvider[] {
  if (!quota) return [];
  if (Array.isArray(quota.providers)) return quota.providers;
  if (Array.isArray(quota.windows) && quota.windows.length > 0) {
    return [{ provider: 'default', title: quota.source || 'Quota', windows: quota.windows }];
  }
  return [];
}

const QUOTA_PROVIDER_ALIASES: Record<string, string> = {
  anthropic: 'anthropic',
  claude: 'anthropic',
  'claude-code': 'anthropic',
  google: 'google',
  gemini: 'google',
  'google-gemini-cli': 'google',
  'google-ai-ultra': 'google',
  codex: 'openai-codex',
  'openai-codex': 'openai-codex',
  copilot: 'github-copilot',
  'github-copilot': 'github-copilot',
};

function normalizeQuotaProviderName(value: string | null | undefined): string {
  const raw = String(value || '').trim().toLowerCase();
  const key = raw.replace(/[\s_]+/g, '-');
  return QUOTA_PROVIDER_ALIASES[key] || QUOTA_PROVIDER_ALIASES[raw] || key;
}

function pickQuotaProvider(providers: QuotaProvider[], defaultModel?: string | null): QuotaProvider | null {
  if (!providers.length) return null;
  const model = String(defaultModel || '').trim();
  const sep = model.search(/[/:]/);
  const target = normalizeQuotaProviderName(sep > 0 ? model.slice(0, sep) : model);
  if (target) {
    const hit = providers.find(
      (p) =>
        normalizeQuotaProviderName(p.provider) === target ||
        normalizeQuotaProviderName(p.title) === target
    );
    if (hit) return hit;
  }
  return providers[0];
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

function pickNum(...vals: unknown[]): number | null {
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const n = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(Math.round(n));
}

function formatCost(n: number): string {
  if (n > 0 && n < 0.01) return n.toFixed(4);
  return n.toFixed(2);
}

function compactCwd(cwd: string | null | undefined): string {
  if (!cwd) return '';
  const parts = String(cwd).split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return String(cwd);
  return parts.slice(-2).join('/');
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

function renderDetailMetaLine(r: any) {
  const el = document.getElementById('detail-composer-hint');
  if (!el) return;
  if (el.classList.contains('is-err') || el.classList.contains('is-info')) return;
  if (!r) {
    el.innerHTML = '';
    return;
  }
  const parts: string[] = [];
  parts.push(modelWithFallbackHtml(r));
  if (r.cwd) {
    parts.push(`<span class="meta-cwd" title="${esc(r.cwd)}">${esc(compactCwd(r.cwd))}</span>`);
  }
  if (r.permissionMode) parts.push(esc(r.permissionMode));
  const usage = r.usage && typeof r.usage === 'object' ? r.usage : {};
  const cost = pickNum(r.costUsd, usage.costUsd, usage.cost?.total, usage.cost);
  if (cost !== null) parts.push(`<span class="meta-cost">$${esc(formatCost(cost))}</span>`);
  el.innerHTML = parts.join('<span class="meta-sep">·</span>');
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
    const el = document.getElementById('detail-composer-hint');
    if (!el) return;
    el.classList.remove('is-info');
    el.textContent = msg;
    el.classList.add('is-err');
    if (inlineStatusTimer) clearTimeout(inlineStatusTimer);
    inlineStatusTimer = window.setTimeout(() => {
      el.classList.remove('is-err', 'is-info');
      if (currentDetailRun) renderDetailMetaLine(currentDetailRun);
      else el.textContent = '';
    }, 4500);
    return;
  }
  console.error('[omp-bridge]', msg);
}

function showComposerHint(msg: string) {
  const el = document.getElementById('detail-composer-hint');
  if (!el) return;
  el.classList.remove('is-err');
  el.textContent = msg;
  el.classList.add('is-info');
  clearTimeout(inlineStatusTimer ?? undefined);
  inlineStatusTimer = window.setTimeout(() => {
    el.classList.remove('is-err', 'is-info');
    if (currentDetailRun) renderDetailMetaLine(currentDetailRun);
    else el.textContent = '';
  }, 4500);
}

// ---------- AGY theme wallpaper (optional tool, never polled) ----------

function currentThemeMode(explicit?: string): 'dark' | 'light' {
  if (explicit === 'light' || explicit === 'dark') return explicit;
  const attr = document.documentElement.dataset.theme;
  if (attr === 'light' || attr === 'dark') return attr;
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function renderWallpaperLayer(wallpaper: ThemeInfo['wallpaper']) {
  const layer = document.getElementById('agy-wallpaper-layer');
  if (!layer) return;
  let img = layer.querySelector<HTMLImageElement>('.agy-wallpaper-img');
  const url = wallpaper && typeof wallpaper.dataUrl === 'string' ? wallpaper.dataUrl : '';
  if (!url) {
    img?.remove();
    layer.dataset.rendering = '';
    return;
  }
  if (!img) {
    img = document.createElement('img');
    img.className = 'agy-wallpaper-img';
    img.alt = '';
    img.decoding = 'async';
    img.setAttribute('aria-hidden', 'true');
    layer.prepend(img);
  }
  if (img.getAttribute('src') !== url) img.src = url;
  const rawOpacity = typeof wallpaper?.opacity === 'number' && Number.isFinite(wallpaper.opacity) ? wallpaper.opacity : 0.55;
  const opacity = Math.min(1, Math.max(0.08, rawOpacity));
  img.style.opacity = String(opacity);
  layer.dataset.rendering = wallpaper?.rendering ? String(wallpaper.rendering) : '';
}

async function applyHostThemeWallpaper(explicitMode?: string) {
  const seq = ++themeFetchSeq;
  try {
    const mode = currentThemeMode(explicitMode);
    const info = await callTool<ThemeInfo>('omp_ui_theme', { mode });
    if (seq !== themeFetchSeq || !info) return;
    const root = document.documentElement;
    const seeds = info.seeds;
    if (seeds && typeof seeds === 'object') {
      if (typeof seeds.background === 'string' && seeds.background) root.style.setProperty('--agy-seed-bg', seeds.background);
      if (typeof seeds.primary === 'string' && seeds.primary) root.style.setProperty('--agy-seed-primary', seeds.primary);
      if (typeof seeds.codeForeground === 'string' && seeds.codeForeground) root.style.setProperty('--agy-seed-code', seeds.codeForeground);
    }
    renderWallpaperLayer(info.wallpaper);
  } catch {
    /* optional tool or host without theme support: keep fallback glass */
  }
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
  updateComposerState();
  const stopBtn = $('detail-stop-btn');
  stopBtn.title = L.stop;
  stopBtn.setAttribute('aria-label', L.stop);
  const resumeBtn = $<HTMLButtonElement>('detail-resume-btn');
  if (resumeBtnTimer !== null) {
    clearTimeout(resumeBtnTimer);
    resumeBtnTimer = null;
  }
  resumeBtn.textContent = L.copyTern;
  resumeBtn.title = L.ternTitle;
  const quotaSummary = $('quota-summary');
  quotaSummary.setAttribute('aria-label', L.refreshQuota);
  const quotaRefreshBtn = $('quota-refresh-btn');
  quotaRefreshBtn.title = L.refreshQuota;
  quotaRefreshBtn.setAttribute('aria-label', L.refreshQuota);
  $('quota-heading').textContent = L.quotaHeading;
  $('env-hint').textContent = L.envHint;

  $('model-heading').textContent = L.modelHeading;
  $('lbl-default-model').textContent = L.lblDefaultModel;
  $('lbl-default-thinking').textContent = L.lblThinking;
  $('legend-perm').textContent = L.lblPerm;
  $('lbl-allow-caller-override').textContent = L.lblAllowOverride;
  $('lbl-auto-title').textContent = L.autoTitleLabel;
  $('hint-auto-title').textContent = L.autoTitleHint;
  $('lbl-title-model').textContent = L.titleModelLabel;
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
    renderQuota(snapshot.quota, snapshot.effective.defaultModel);
    renderModelPickerTitle();
    renderModelPickerList();
    renderEnvironment(snapshot);
    renderRunsList(snapshot.runs);
  }
  populateTitleModelOptions(snapshot);
  if (currentDetailRun) {
    renderDetailMetaLine(currentDetailRun);
    updateLiveTimers();
  }
}

function renderQuota(quota: Snapshot['quota'] | undefined, defaultModel?: string | null) {
  const L = t();
  const summary = $('quota-summary');
  const summaryItems = $('quota-summary-items');
  const card = $('quota-card');
  const grid = $('quota-grid');
  const errEl = $('quota-error');

  const hideSummary = () => {
    summary.hidden = true;
    summaryItems.innerHTML = '';
    summary.title = '';
  };

  if (!quota) {
    hideSummary();
    card.hidden = true;
    grid.innerHTML = '';
    errEl.hidden = true;
    errEl.textContent = '';
    return;
  }

  const providers = quotaProviderList(quota);
  const fatal = quota.ok === false && providers.length === 0 && quota.configured !== false && Boolean(quota.error);

  if (providers.length === 0 && !fatal) {
    hideSummary();
    card.hidden = true;
    grid.innerHTML = '';
    errEl.hidden = true;
    errEl.textContent = '';
    return;
  }

  card.hidden = false;
  const errText = quota.ok === false && quota.error ? String(quota.error) : '';
  errEl.hidden = !errText;
  errEl.textContent = errText;

  grid.innerHTML = providers
    .map((p) => {
      const windows = Array.isArray(p.windows) ? p.windows : [];
      const winsHtml = windows.length
        ? windows
            .map((w) => {
              const hasPct = typeof w.percent === 'number' && Number.isFinite(w.percent);
              const pct = hasPct ? w.percent : null;
              const width = pct === null ? 0 : Math.min(100, Math.max(0, pct));
              const cls = pctTone(pct);
              const reset = fmtQuotaReset(w.resetsAt);
              const resetText = reset ? L.resetsAt(reset) : '';
              return `
                <div class="quota-col">
                  <div class="quota-col-head">
                    <span class="quota-label">${esc(quotaWindowLabel(w))}</span>
                    <span class="quota-pct ${cls}">${pct === null ? '?' : `${Math.round(pct)}%`}</span>
                  </div>
                  <div class="quota-bar-track"><div class="quota-bar-fill ${cls}" style="width:${width}%"></div></div>
                  <div class="quota-reset">${esc(resetText)}</div>
                </div>
              `;
            })
            .join('')
        : `<p class="quota-empty">${esc(L.quotaNoWindows)}</p>`;
      const account = p.accountLabel
        ? `<span class="quota-provider-account">${esc(p.accountLabel)}</span>`
        : '';
      return `
        <div class="quota-provider" data-provider="${esc(p.provider || '')}">
          <div class="quota-provider-head">
            <span class="quota-provider-title">${esc(p.title || p.provider || 'Quota')}</span>
            ${account}
          </div>
          <div class="quota-strip">${winsHtml}</div>
        </div>
      `;
    })
    .join('');

  const active = pickQuotaProvider(providers, defaultModel);
  const activeWindows = active && Array.isArray(active.windows) ? active.windows : [];
  if (!active || activeWindows.length === 0) {
    hideSummary();
    return;
  }

  summaryItems.innerHTML = activeWindows
    .map((w) => {
      const pct = typeof w.percent === 'number' && Number.isFinite(w.percent) ? Math.round(w.percent) : null;
      const cls = pctTone(pct);
      return `<span class="mini-quota-chip">${esc(quotaShortLabel(w))} <strong class="${cls}">${pct === null ? '?' : `${pct}%`}</strong></span>`;
    })
    .join('');

  const tipLines: string[] = [];
  if (providers.length > 1) {
    tipLines.push(`${active.title}${active.accountLabel ? ` · ${active.accountLabel}` : ''}`);
  }
  for (const w of activeWindows) {
    const pct = typeof w.percent === 'number' && Number.isFinite(w.percent) ? `${Math.round(w.percent)}%` : '?';
    const reset = fmtQuotaReset(w.resetsAt);
    tipLines.push(`${quotaWindowLabel(w)} ${pct}${reset ? ` · ${L.resetsAt(reset)}` : ''}`);
  }
  summary.title = `${tipLines.join('\n')}\n${L.refreshQuota}`;
  summary.setAttribute('aria-label', `${tipLines.join(' · ')} · ${L.refreshQuota}`);
  summary.hidden = false;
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

function resolveTitleSettings(snap: Snapshot | null): { autoTitle: boolean; titleModel: string } {
  const settings: Settings = snap?.settings || {};
  const effective = snap?.effective;
  const rawAuto = settings.autoTitle !== undefined ? settings.autoTitle : effective?.autoTitle;
  const rawModel = settings.titleModel !== undefined ? settings.titleModel : effective?.titleModel;
  return {
    autoTitle: rawAuto !== false,
    titleModel: typeof rawModel === 'string' ? rawModel : '',
  };
}

function populateTitleModelOptions(snap: Snapshot | null, preferred?: string) {
  const sel = $<HTMLSelectElement>('set-title-model');
  const current = preferred !== undefined ? preferred : sel.value;
  const opts: string[] = [`<option value="">${esc(t().titleModelAuto)}</option>`];
  const seen = new Set<string>();
  if (snap) {
    for (const prov of snap.providers || []) {
      const models = (prov.models || []).filter((m) => !/embedding/i.test(m.id));
      if (!models.length) continue;
      opts.push(`<optgroup label="${esc(prov.id)}">`);
      for (const m of models) {
        if (seen.has(m.fullId)) continue;
        seen.add(m.fullId);
        opts.push(`<option value="${esc(m.fullId)}">${esc(m.fullId)}</option>`);
      }
      opts.push('</optgroup>');
    }
  }
  if (current && !seen.has(current)) {
    opts.push(`<option value="${esc(current)}">${esc(current)}</option>`);
  }
  sel.innerHTML = opts.join('');
  sel.value = current;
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
    const displayTitle = (typeof r.title === 'string' && r.title.trim()) || r.task;
    const preview = r.error ? r.error : (r.answer || '').replace(/\s+/g, ' ').trim();
    const cwdShort = r.cwd ? r.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : '';
    const durText = fmtDur(r.durationMs);
    const metaParts = [modelWithFallbackHtml(r), durText ? esc(durText) : ''].filter(Boolean).join(' · ');
    return `
      <div class="agent-row" role="button" tabindex="0" data-run-id="${esc(r.id)}">
        <div class="agent-row-top">
          <div class="agent-row-title-wrap">
            <span class="status-dot ${statusClass(r.status)}"></span>
            <span class="agent-row-title" title="${esc(r.task)}">${esc(displayTitle)}</span>
          </div>
          <div class="agent-row-right">
            <span class="agent-row-time">${esc(fmtRelTime(r.updatedAt || r.createdAt))}</span>
          </div>
        </div>
        ${preview ? `<div class="agent-row-preview ${r.error ? 'is-error' : ''}">${esc(preview.slice(0, 140))}</div>` : ''}
        <div class="agent-row-foot">
          <span class="agent-row-origin">${esc(cwdShort || r.source)}</span>
          <span class="agent-row-meta">${metaParts}</span>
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

const TOOL_KINDS: ToolKind[] = ['read', 'search', 'edit', 'write', 'bash', 'web', 'other'];

const ICON_BTW =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.1 3.8h9.8a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H7.5L4.7 13v-2.2H3.1a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z"/><path d="M5.2 6.5h5.6M5.2 8.6h3.6"/></svg>';
const ICON_BRAIN =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.2 2.8c-1.5 0-2.6 1.1-2.6 2.5 0 .4.1.8.3 1.1-.8.4-1.3 1.2-1.3 2.1 0 1.3 1 2.3 2.3 2.4.2 1.2 1.2 2.1 2.5 2.1.7 0 1.3-.3 1.8-.8V4.1c-.5-.8-1.4-1.3-2.2-1.3Z"/><path d="M9.8 2.8c1.5 0 2.6 1.1 2.6 2.5 0 .4-.1.8-.3 1.1.8.4 1.3 1.2 1.3 2.1 0 1.3-1 2.3-2.3 2.4-.2 1.2-1.2 2.1-2.5 2.1-.7 0-1.3-.3-1.8-.8V4.1c.5-.8 1.4-1.3 2.2-1.3Z"/><path d="M8 4.4v6.8"/></svg>';
const ICON_COPY =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.4" y="5.4" width="7.2" height="8" rx="1.6"/><path d="M10.6 5.4V3.8c0-.8-.6-1.4-1.4-1.4H4.6c-.8 0-1.4.6-1.4 1.4v6.1c0 .8.6 1.4 1.4 1.4h.8"/></svg>';

const TOOL_ICONS: Record<ToolKind, string> = {
  read: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h5l3 3V13a.5.5 0 0 1-.5.5h-7.5A.5.5 0 0 1 3.5 13V3a.5.5 0 0 1 .5-.5Z"/><path d="M9 2.5V5.5h3"/><path d="M5.5 8h5M5.5 10.4h3.5"/></svg>',
  search: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="4"/><path d="M10 10l3.2 3.2"/></svg>',
  edit: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.8 2.8l2.4 2.4-7.4 7.4-3 .6.6-3 7.4-7.4Z"/><path d="M9.4 4.2l2.4 2.4"/></svg>',
  write: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h5l3 3V13a.5.5 0 0 1-.5.5h-7.5A.5.5 0 0 1 3.5 13V3a.5.5 0 0 1 .5-.5Z"/><path d="M9 2.5V5.5h3"/><path d="M8 7.4v4M6 9.4h4"/></svg>',
  bash: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="3" width="11.6" height="10" rx="1.7"/><path d="M4.6 6.2l2 1.8-2 1.8"/><path d="M8 9.8h3"/></svg>',
  web: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.2"/><path d="M2.9 8h10.2"/><path d="M8 2.8c1.5 1.5 2.2 3.2 2.2 5.2S9.5 11.7 8 13.2C6.5 11.7 5.8 10 5.8 8S6.5 4.3 8 2.8Z"/></svg>',
  other: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="1.2"/><circle cx="3.6" cy="8" r="1.2"/><circle cx="12.4" cy="8" r="1.2"/></svg>',
};

const ICON_FLASK =
  '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2.4h4"/><path d="M6.8 2.4v3.4L3.8 11a1.4 1.4 0 0 0 1.2 2.1h6a1.4 1.4 0 0 0 1.2-2.1L9.2 5.8V2.4"/><path d="M4.8 10h6.4"/></svg>';

function deriveToolKind(title: string, explicit?: string): ToolKind {
  if (explicit && (TOOL_KINDS as string[]).includes(explicit)) return explicit as ToolKind;
  const s = String(title || '').toLowerCase();
  if (/web_search|search|grep|glob|find|query|locate/.test(s)) return 'search';
  if (/web|fetch|http|browse|url/.test(s)) return 'web';
  if (/edit|patch|replace|modify|apply_patch/.test(s)) return 'edit';
  if (/bash|shell|exec|terminal|command|run/.test(s)) return 'bash';
  if (/write|create|save|append/.test(s)) return 'write';
  if (/read|open|view|cat|load/.test(s)) return 'read';
  return 'other';
}

function parseToolInput(input: string): Record<string, any> | null {
  if (!input) return null;
  try {
    const v = JSON.parse(input);
    return v && typeof v === 'object' ? (v as Record<string, any>) : null;
  } catch {
    return null;
  }
}

type DiffLineType = 'add' | 'del' | 'ctx' | 'gap';

interface ParsedDiffLine {
  type: DiffLineType;
  lineNo?: string;
  text: string;
  gapCount?: number;
}

function parseFirstLineNumber(value?: string | number | null): number | null {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const colon = /:(\d+)\b/.exec(s);
  if (colon) return Number(colon[1]);
  const any = /(\d+)/.exec(s);
  return any ? Number(any[1]) : null;
}

function parseToolDiff(diffText: string, fallbackFirstLine?: string): ParsedDiffLine[] {
  if (typeof diffText !== 'string' || !diffText) return [];
  const rawLines = diffText.replace(/\r\n?/g, '\n').split('\n');
  const out: ParsedDiffLine[] = [];

  const fallbackStart = parseFirstLineNumber(fallbackFirstLine);
  const hasOmpPipe = rawLines.some((l) => /^[+\- ]\s*\d+\s*\|/.test(l));
  const hasUnified =
    rawLines.some((l) => /^@@\s*-\d+/.test(l)) ||
    (rawLines.some((l) => /^---\s/.test(l)) && rawLines.some((l) => /^\+\+\+\s/.test(l)));

  let sawOmp = hasOmpPipe;
  let unifiedMode = hasUnified;
  let inHunk = false;
  let pendingGap = false;
  let lastType: 'add' | 'del' | 'ctx' | null = null;
  let lastLineNo: number | null = null;
  let oldLine: number | null = fallbackStart;
  let newLine: number | null = fallbackStart;

  const pushGap = (count?: number, allowLeading = false) => {
    if (out.length === 0 && !allowLeading) return;
    const n =
      typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.round(count) : undefined;
    const prev = out[out.length - 1];
    if (prev && prev.type === 'gap') {
      if (n !== undefined && (prev.gapCount === undefined || n > prev.gapCount)) prev.gapCount = n;
      return;
    }
    out.push({ type: 'gap', text: '', gapCount: n });
  };

  const comparable = (
    prev: 'add' | 'del' | 'ctx',
    cur: 'add' | 'del' | 'ctx'
  ): boolean => {
    if (prev === 'ctx' && (cur === 'ctx' || cur === 'del' || cur === 'add')) return true;
    if (prev === 'del' && (cur === 'del' || cur === 'ctx')) return true;
    if (prev === 'add' && cur === 'add') return true;
    return false;
  };

  const flushPendingGap = (type: 'add' | 'del' | 'ctx', lineNum: number | null) => {
    if (!pendingGap) return;
    pendingGap = false;
    if (lastLineNo !== null && lineNum !== null && lastType && comparable(lastType, type)) {
      if (lineNum > lastLineNo + 1) pushGap(lineNum - lastLineNo - 1);
      return;
    }
    if (out.length > 0) pushGap();
  };

  const maybeJumpGap = (type: 'add' | 'del' | 'ctx', lineNum: number | null) => {
    if (!lastType || lastLineNo === null || lineNum === null) return;
    if (comparable(lastType, type) && lineNum > lastLineNo + 1) {
      pushGap(lineNum - lastLineNo - 1);
    }
  };

  const pushLine = (
    type: 'add' | 'del' | 'ctx',
    lineNo: string | undefined,
    text: string,
    lineNum: number | null
  ) => {
    out.push({ type, lineNo, text });
    lastType = type;
    lastLineNo = lineNum;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (line === '' && i === rawLines.length - 1) continue;

    // Blank line in omp diff output is a skipped-context marker; in unified/plain diff it is a context line.
    if (line.trim() === '') {
      if (sawOmp) {
        pendingGap = true;
      } else if (unifiedMode) {
        if (oldLine !== null) {
          flushPendingGap('ctx', oldLine);
          pushLine('ctx', String(oldLine), '', oldLine);
          oldLine++;
          if (newLine !== null) newLine++;
        }
      } else if (out.length > 0) {
        const ln = oldLine;
        flushPendingGap('ctx', ln);
        pushLine('ctx', ln !== null ? String(ln) : undefined, '', ln);
        if (oldLine !== null) oldLine++;
        if (newLine !== null) newLine++;
      }
      continue;
    }

    // Unified diff hunk header: @@ -a,b +c,d @@
    const hunk = /^@@\s*-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s*@@/.exec(line);
    if (hunk) {
      const oldStart = Number(hunk[1]);
      const newStart = Number(hunk[3]);
      if (out.length > 0) {
        let gapCount: number | undefined;
        if (oldLine !== null && oldStart > oldLine) gapCount = oldStart - oldLine;
        pushGap(gapCount);
      }
      unifiedMode = true;
      sawOmp = false;
      inHunk = true;
      pendingGap = false;
      oldLine = oldStart;
      newLine = newStart;
      lastType = null;
      lastLineNo = null;
      continue;
    }

    // Standard diff file headers
    if (
      /^(?:diff --git\s|index [0-9a-fA-F]+\.\.|new file mode\s|deleted file mode\s|similarity index\s|rename from\s|rename to\s)/.test(
        line
      )
    ) {
      inHunk = false;
      continue;
    }
    if (!inHunk && /^(?:---\s|\+\+\+\s)/.test(line)) {
      if (hasUnified) unifiedMode = true;
      if (!inHunk && unifiedMode && oldLine === null && newLine === null) {
        oldLine = fallbackStart ?? 1;
        newLine = fallbackStart ?? 1;
      }
      continue;
    }
    if (/^\\ No newline at end of file/.test(line)) continue;

    // Explicit gap marker: ... / … / ··· (optionally with a count)
    if (/^(?:\.{3,}|…|···)/.test(line)) {
      const m = /(\d+)/.exec(line);
      pushGap(m ? Number(m[1]) : undefined, true);
      pendingGap = false;
      continue;
    }

    // omp native diff line: ` 1|text`, `-3|text`, `+3|text`, or `+ 13 | text`
    let m = /^([+\- ])(\d+)\|(.*)$/.exec(line);
    if (!m) {
      m = /^([+\- ])\s*(\d+)\s*\| ?(.*)$/.exec(line);
    }
    if (m) {
      sawOmp = true;
      unifiedMode = false;
      inHunk = false;
      const sign = m[1];
      const numStr = m[2];
      const content = m[3];
      const lineNum = Number(numStr);
      const type: 'add' | 'del' | 'ctx' = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
      if (pendingGap) flushPendingGap(type, lineNum);
      else maybeJumpGap(type, lineNum);
      pushLine(type, numStr, content, lineNum);
      continue;
    }

    // Unified diff body
    if (unifiedMode) {
      inHunk = true;
      if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
        const sign = line[0];
        const type: 'add' | 'del' | 'ctx' = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
        let lineNo: number | null = null;
        if (type === 'add') {
          lineNo = newLine;
          if (newLine !== null) newLine++;
        } else if (type === 'del') {
          lineNo = oldLine;
          if (oldLine !== null) oldLine++;
        } else {
          lineNo = oldLine;
          if (oldLine !== null) oldLine++;
          if (newLine !== null) newLine++;
        }
        if (pendingGap) flushPendingGap(type, lineNo);
        else maybeJumpGap(type, lineNo);
        pushLine(type, lineNo !== null ? String(lineNo) : undefined, line.slice(1), lineNo);
      }
      continue;
    }

    // omp numbered diff without pipe: `+51991 ...`, `-12 ...`, ` 10 ...`
    m = /^([+\- ])\s*(\d+)[ \t]+(.+)$/.exec(line);
    if (!m && sawOmp) m = /^([+\- ])\s*(\d+)[ \t]*$/.exec(line);
    if (m) {
      sawOmp = true;
      const sign = m[1];
      const numStr = m[2];
      const content = m[3] ?? '';
      const lineNum = Number(numStr);
      const type: 'add' | 'del' | 'ctx' = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
      if (pendingGap) flushPendingGap(type, lineNum);
      else maybeJumpGap(type, lineNum);
      pushLine(type, numStr, content, lineNum);
      continue;
    }

    // Plain +/-/space diff lines (with optional fallbackFirstLine numbering)
    if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
      const sign = line[0];
      const type: 'add' | 'del' | 'ctx' = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
      let lineNo: number | null = null;
      if (oldLine !== null && newLine !== null) {
        if (type === 'add') {
          lineNo = newLine;
          newLine++;
        } else if (type === 'del') {
          lineNo = oldLine;
          oldLine++;
        } else {
          lineNo = oldLine;
          oldLine++;
          newLine++;
        }
      }
      if (pendingGap) flushPendingGap(type, lineNo);
      else maybeJumpGap(type, lineNo);
      pushLine(type, lineNo !== null ? String(lineNo) : undefined, line.slice(1), lineNo);
      continue;
    }

    // Unknown line outside omp format: keep as context only for plain diff-ish text.
    if (!sawOmp) {
      const ln = oldLine;
      if (pendingGap) flushPendingGap('ctx', ln);
      else maybeJumpGap('ctx', ln);
      pushLine('ctx', ln !== null ? String(ln) : undefined, line, ln);
      if (oldLine !== null) oldLine++;
      if (newLine !== null) newLine++;
    }
  }

  return out;
}

function deriveToolFields(ev: RawEvent, kind: ToolKind) {
  const raw = parseToolInput(String(ev.input || ''));
  const pick = (...keys: string[]): unknown => {
    if (!raw) return undefined;
    for (const k of keys) {
      if (raw[k] !== undefined && raw[k] !== null && raw[k] !== '') return raw[k];
    }
    return undefined;
  };
  let filePath = typeof ev.filePath === 'string' && ev.filePath ? ev.filePath : '';
  if (!filePath && raw) {
    const p = pick('filePath', 'file_path', 'path', 'file', 'target', 'filename', 'filepath');
    if (typeof p === 'string') filePath = p;
  }
  const rawLine = ev.firstLine;
  let firstLine = rawLine !== undefined && rawLine !== null && rawLine !== '' ? String(rawLine) : '';
  if (!firstLine) {
    const textFirst = String(ev.text || '').split('\n')[0].trim();
    if (kind === 'bash') {
      const cmd = raw ? pick('command', 'cmd', 'script') : undefined;
      firstLine = typeof cmd === 'string' && cmd ? cmd : textFirst;
    } else if (kind === 'search' || kind === 'web') {
      const q = raw ? pick('query', 'pattern', 'q', 'url', 'query_terms', 'pattern_or_query') : undefined;
      firstLine = typeof q === 'string' && q ? q : textFirst;
    } else {
      firstLine = textFirst;
    }
  }
  firstLine = firstLine.replace(/\s+/g, ' ').trim();
  const addedPick = ev.added !== undefined ? ev.added : raw ? pick('added', 'linesAdded', 'additions') : undefined;
  const removedPick = ev.removed !== undefined ? ev.removed : raw ? pick('removed', 'linesRemoved', 'deletions') : undefined;
  let added = typeof addedPick === 'number' && Number.isFinite(addedPick) ? addedPick : undefined;
  let removed = typeof removedPick === 'number' && Number.isFinite(removedPick) ? removedPick : undefined;
  let diff = typeof ev.diff === 'string' ? ev.diff : '';
  if (!diff && raw) {
    const d = pick('diff');
    if (typeof d === 'string' && d) diff = d;
  }
  if (diff.trim() && (added === undefined || removed === undefined)) {
    let addCount = 0;
    let delCount = 0;
    for (const line of parseToolDiff(diff, firstLine)) {
      if (line.type === 'add') addCount += 1;
      else if (line.type === 'del') delCount += 1;
    }
    if (added === undefined) added = addCount;
    if (removed === undefined) removed = delCount;
  }
  return { filePath, firstLine, added, removed, diff: diff || undefined };
}

function buildTelemetry(r: any): string {
  const u = r.usage && typeof r.usage === 'object' ? r.usage : {};
  const parts: string[] = [];
  const ts = Number(r.endedAt || r.updatedAt || 0);
  if (ts > 0) {
    const d = new Date(ts);
    parts.push(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
  }
  const inp = pickNum(u.input, u.inputTokens, u.input_tokens, u.promptTokens, u.prompt_tokens);
  const out = pickNum(u.output, u.outputTokens, u.output_tokens, u.completionTokens, u.completion_tokens);
  const cacheRead = pickNum(u.cacheRead, u.cacheReadTokens, u.cache_read_input_tokens, u.cache_read, u.cacheInput);
  const cacheWrite = pickNum(u.cacheWrite, u.cacheWriteTokens, u.cache_write_input_tokens, u.cache_write, u.cacheCreation);
  const cacheTotal = (cacheRead ?? 0) + (cacheWrite ?? 0);
  if (inp !== null) parts.push(`in ${Math.round(inp)}`);
  if (out !== null) parts.push(`out ${Math.round(out)}`);
  if (cacheTotal > 0) parts.push(`cache ${formatCompactTokens(cacheTotal)}`);
  const ttft = pickNum(r.ttftMs, u.ttftMs, u.ttft_ms, r.ttft_ms);
  if (ttft !== null && ttft > 0) parts.push(`ttft ${ttft >= 1000 ? `${(ttft / 1000).toFixed(1)}s` : `${Math.round(ttft)}ms`}`);
  const tps = pickNum(r.tokPerSec, r.tokensPerSec, r.tps, u.tokPerSec);
  if (tps !== null && tps > 0) parts.push(`${tps.toFixed(1)} tok/s`);
  return parts.join(' · ');
}

function computeStepsTiming(
  items: StepItem[],
  r: any,
  isLive: boolean,
  forceRunDuration = false
): { startedAt: number | null; durationMs: number } {
  let start = Infinity;
  let end = -Infinity;
  for (const it of items) {
    let s: number | undefined;
    let e: number | undefined;
    if (it.kind === 'thinking') {
      s = it.startedAt ?? it.ts;
      if (typeof it.durationMs === 'number' && typeof s === 'number') e = s + it.durationMs;
      else if (it.done) e = it.ts ?? s;
    } else {
      s = it.startedAt ?? it.ts;
      e =
        typeof it.endedAt === 'number'
          ? it.endedAt
          : typeof s === 'number' && typeof it.durationMs === 'number'
            ? s + it.durationMs
            : it.ts;
    }
    if (typeof s === 'number' && Number.isFinite(s) && s > 0) start = Math.min(start, s);
    if (typeof e === 'number' && Number.isFinite(e) && e > 0) end = Math.max(end, e);
  }
  const startedAt = Number.isFinite(start) ? start : null;
  let durationMs = 0;
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) durationMs = end - start;
  if (!isLive && forceRunDuration && typeof r.durationMs === 'number' && r.durationMs > 0) {
    durationMs = r.durationMs;
  }
  if (!isLive && !durationMs && typeof r.durationMs === 'number' && r.durationMs > 0) {
    durationMs = r.durationMs;
  }
  return { startedAt, durationMs };
}

function buildDetailSegments(r: any, rawEvents: RawEvent[]): RenderSegment[] {
  const isLive = r.status === 'running' || r.status === 'queued';
  const segments: RenderSegment[] = [];

  type NormUser = { kind: 'user'; key: string; text: string };
  type NormThinking = {
    kind: 'thinking';
    key: string;
    text: string;
    ts?: number;
    startedAt?: number;
    durationMs?: number;
    done: boolean;
  };
  type NormTool = NormalizedToolStep;
  type NormText = { kind: 'text'; key: string; text: string };
  type NormModel = { kind: 'model'; key: string; title: string; text: string; from?: string; to?: string; fallback?: boolean; reason?: string };
  type NormRetry = { kind: 'retry'; key: string; status: string; attempt?: number; maxAttempts?: number; text: string };
  type NormSteer = { kind: 'steer'; key: string; text: string };
  type NormBtw = {
    kind: 'btw';
    key: string;
    eventId: string;
    recordId: string | null;
    question: string;
    answer: string;
    status: string;
    error: string | null;
    followUps: NormalizedBtwFollowUp[];
    updatedAt: number;
  };
  type Norm =
    | NormUser
    | NormThinking
    | NormTool
    | NormText
    | NormModel
    | NormRetry
    | NormSteer
    | NormBtw;

  const normalized: Norm[] = [];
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
      continue;
    }

    if (ev.kind === 'thinking') {
      const rawText = String(ev.text || '');
      const prev = normalized[normalized.length - 1];
      const canMerge =
        prev &&
        prev.kind === 'thinking' &&
        !prev.done &&
        (ev.id && prev.key === `think-${ev.id}` ? true : ev.done !== true);
      if (canMerge && prev && prev.kind === 'thinking') {
        if (rawText) {
          if (!prev.text) prev.text = rawText;
          else if (rawText === prev.text) {
            /* same snapshot */
          } else if (rawText.length > prev.text.length && rawText.startsWith(prev.text)) prev.text = rawText;
          else if (prev.text.endsWith(rawText)) {
            /* duplicate chunk */
          } else prev.text += rawText;
        }
        if (typeof ev.startedAt === 'number' && ev.startedAt > 0 && !prev.startedAt) prev.startedAt = ev.startedAt;
        if (typeof ev.ts === 'number' && ev.ts > 0) prev.ts = Math.max(prev.ts || 0, ev.ts);
        if (typeof ev.durationMs === 'number' && ev.durationMs >= 0) prev.durationMs = ev.durationMs;
        if (typeof ev.done === 'boolean') prev.done = ev.done;
        continue;
      }
      if (!rawText.trim() && typeof ev.durationMs !== 'number' && ev.done !== true) continue;
      normalized.push({
        kind: 'thinking',
        key: `think-${evKey}`,
        text: rawText,
        ts: ev.ts,
        startedAt: ev.startedAt ?? ev.ts,
        durationMs: ev.durationMs,
        done: Boolean(ev.done),
      });
      continue;
    }

    if (ev.kind === 'tool') {
      const callId = ev.callId ? String(ev.callId) : '';
      const key = `tool-${callId || evKey}`;
      const title = ev.title || 'tool';
      const toolKind = deriveToolKind(title, ev.toolKind);
      const fields = deriveToolFields(ev, toolKind);
      const resultStr = typeof ev.result === 'string' ? ev.result : '';
      const statusRunning = ev.running === true || ev.status === 'running';
      const hasResult = typeof ev.result === 'string';
      normalized.push({
        kind: 'tool',
        key,
        callId,
        title,
        summary: fields.firstLine || String(ev.text || '').split('\n')[0].trim(),
        input: typeof ev.input === 'string' ? ev.input : '',
        result: resultStr,
        isError: Boolean(ev.isError),
        running: statusRunning && !hasResult && isLive,
        toolKind,
        filePath: fields.filePath,
        firstLine: fields.firstLine,
        added: fields.added,
        removed: fields.removed,
        diff: fields.diff,
        durationMs: typeof ev.durationMs === 'number' ? ev.durationMs : undefined,
        startedAt: typeof ev.startedAt === 'number' ? ev.startedAt : undefined,
        endedAt: typeof ev.endedAt === 'number' ? ev.endedAt : undefined,
        ts: typeof ev.ts === 'number' ? ev.ts : undefined,
      });
      continue;
    }

    if (ev.kind === 'tool_result' || ev.kind === 'tool_error') {
      let merged = false;
      for (let j = normalized.length - 1; j >= 0; j--) {
        const cand = normalized[j];
        if (cand.kind !== 'tool') continue;
        if (cand.result) continue;
        if (ev.callId && cand.callId && ev.callId !== cand.callId) continue;
        if (!ev.callId && ev.title && cand.title !== ev.title) continue;
        cand.result = String(ev.text || '');
        cand.isError = ev.kind === 'tool_error';
        cand.running = false;
        if (typeof ev.added === 'number' && Number.isFinite(ev.added)) cand.added = ev.added;
        if (typeof ev.removed === 'number' && Number.isFinite(ev.removed)) cand.removed = ev.removed;
        if (typeof ev.diff === 'string' && ev.diff.trim()) cand.diff = ev.diff;
        if (ev.filePath && !cand.filePath) cand.filePath = String(ev.filePath);
        if (ev.firstLine !== undefined && ev.firstLine !== null && !cand.firstLine) {
          cand.firstLine = String(ev.firstLine);
        }
        if (ev.toolKind && cand.toolKind === 'other') cand.toolKind = deriveToolKind(cand.title, ev.toolKind);
        if (cand.diff && (cand.added === undefined || cand.removed === undefined)) {
          let addCount = 0;
          let delCount = 0;
          for (const line of parseToolDiff(cand.diff, cand.firstLine)) {
            if (line.type === 'add') addCount += 1;
            else if (line.type === 'del') delCount += 1;
          }
          if (cand.added === undefined) cand.added = addCount;
          if (cand.removed === undefined) cand.removed = delCount;
        }
        if (typeof ev.durationMs === 'number' && cand.durationMs === undefined) cand.durationMs = ev.durationMs;
        if (typeof ev.startedAt === 'number' && cand.startedAt === undefined) cand.startedAt = ev.startedAt;
        if (typeof ev.endedAt === 'number') cand.endedAt = ev.endedAt;
        if (typeof ev.ts === 'number') cand.ts = ev.ts;
        merged = true;
        break;
      }
      if (!merged && ev.text) {
        const title = ev.title || 'tool';
        const toolKind = deriveToolKind(title);
        normalized.push({
          kind: 'tool',
          key: `tool-legacy-${evKey}`,
          title,
          summary: String(ev.text).split('\n')[0].slice(0, 120),
          input: '',
          result: String(ev.text),
          isError: ev.kind === 'tool_error',
          running: false,
          toolKind,
          filePath: '',
          firstLine: String(ev.text).split('\n')[0].trim(),
          added: typeof ev.added === 'number' && Number.isFinite(ev.added) ? ev.added : undefined,
          removed: typeof ev.removed === 'number' && Number.isFinite(ev.removed) ? ev.removed : undefined,
          diff: typeof ev.diff === 'string' ? ev.diff : undefined,
          durationMs: typeof ev.durationMs === 'number' ? ev.durationMs : undefined,
          startedAt: typeof ev.startedAt === 'number' ? ev.startedAt : undefined,
          endedAt: typeof ev.endedAt === 'number' ? ev.endedAt : undefined,
          ts: ev.ts,
        });
      }
      continue;
    }

    if (ev.kind === 'text') {
      const rawText = String(ev.text || '');
      if (!rawText) continue;
      const prev = normalized[normalized.length - 1];
      if (prev && prev.kind === 'text') {
        if (rawText.length > prev.text.length && rawText.startsWith(prev.text)) prev.text = rawText;
        else if (prev.text.endsWith(rawText)) {
          /* duplicate chunk */
        } else if (rawText === prev.text) {
          /* same snapshot */
        } else prev.text += rawText;
      } else {
        normalized.push({ kind: 'text', key: `text-${evKey}`, text: rawText });
      }
      continue;
    }

    if (ev.kind === 'model') {
      normalized.push({
        kind: 'model',
        key: `model-${evKey}`,
        title: ev.title || 'Model',
        text: String(ev.text || ''),
        from: typeof ev.from === 'string' ? ev.from : undefined,
        to: typeof ev.to === 'string' ? ev.to : undefined,
        fallback: typeof ev.fallback === 'boolean' ? ev.fallback : undefined,
        reason: typeof ev.reason === 'string' ? ev.reason : undefined,
      });
      continue;
    }

    if (ev.kind === 'retry') {
      normalized.push({
        kind: 'retry',
        key: `retry-${evKey}`,
        status: ev.status || 'retrying',
        attempt: typeof ev.attempt === 'number' ? ev.attempt : undefined,
        maxAttempts: typeof ev.maxAttempts === 'number' ? ev.maxAttempts : undefined,
        text: String(ev.text || ''),
      });
      continue;
    }

    if (ev.kind === 'steer') {
      const txt = String(ev.text || '').trim();
      if (txt) normalized.push({ kind: 'steer', key: `steer-${evKey}`, text: txt });
      continue;
    }

    if (ev.kind === 'btw') {
      const recordId =
        ev.recordId !== undefined && ev.recordId !== null && String(ev.recordId) !== ''
          ? String(ev.recordId)
          : null;
      const rawFollowUps = Array.isArray(ev.followUps) ? ev.followUps : [];
      const followUps: NormalizedBtwFollowUp[] = rawFollowUps
        .filter((it) => it && typeof it === 'object')
        .map((it) => {
          const createdAt =
            typeof it.createdAt === 'number' && Number.isFinite(it.createdAt) ? it.createdAt : 0;
          const updatedAt =
            typeof it.updatedAt === 'number' && Number.isFinite(it.updatedAt)
              ? it.updatedAt
              : createdAt;
          return {
            question: String(it.question || ''),
            answer: String(it.answer || ''),
            status: typeof it.status === 'string' && it.status ? it.status : 'running',
            error: it.error !== undefined && it.error !== null && it.error !== '' ? String(it.error) : null,
            createdAt,
            updatedAt,
          };
        });
      const status = typeof ev.status === 'string' && ev.status ? ev.status : 'running';
      normalized.push({
        kind: 'btw',
        key: `btw-${evKey}`,
        eventId: String(ev.id || evKey),
        recordId,
        question: String(ev.question || ''),
        answer: String(ev.answer || ''),
        status,
        error: ev.error !== undefined && ev.error !== null && ev.error !== '' ? String(ev.error) : null,
        followUps,
        updatedAt:
          typeof ev.updatedAt === 'number' && Number.isFinite(ev.updatedAt) ? ev.updatedAt : 0,
      });
      continue;
    }
  }

  // Pass 2: Group adjacent thinking/tools into stages, keep other events in order
  let pending: StepItem[] = [];
  const flushSteps = (live: boolean) => {
    if (pending.length === 0) return;
    const firstKey = pending[0].key;
    const timing = computeStepsTiming(pending, r, live, false);
    segments.push({
      key: `steps-${firstKey}`,
      kind: 'steps',
      items: pending,
      isLive: live,
      startedAt: timing.startedAt,
      durationMs: timing.durationMs,
    });
    pending = [];
  };

  // Tail btw/steer annotations must not break the live streaming state of the main timeline.
  let lastMainIdx = -1;
  for (let i = normalized.length - 1; i >= 0; i--) {
    const kind = normalized[i].kind;
    if (kind !== 'steer' && kind !== 'btw') {
      lastMainIdx = i;
      break;
    }
  }

  for (let i = 0; i < normalized.length; i++) {
    const item = normalized[i];
    const isLast = i === lastMainIdx;
    if (item.kind === 'user') {
      flushSteps(false);
      segments.push({ key: item.key, kind: 'user', text: item.text });
    } else if (item.kind === 'thinking') {
      pending.push({
        kind: 'thinking',
        key: item.key,
        text: item.text,
        streaming: isLive && !item.done && isLast,
        startedAt: item.startedAt,
        durationMs: item.durationMs,
        done: item.done,
        ts: item.ts,
      });
    } else if (item.kind === 'tool') {
      pending.push({ ...item, running: item.running && isLive });
    } else if (item.kind === 'model') {
      flushSteps(false);
      segments.push({ key: item.key, kind: 'model', title: item.title, text: item.text, from: item.from, to: item.to, fallback: item.fallback, reason: item.reason });
    } else if (item.kind === 'retry') {
      flushSteps(false);
      segments.push({ key: item.key, kind: 'retry', status: item.status, attempt: item.attempt, maxAttempts: item.maxAttempts, text: item.text });
    } else if (item.kind === 'steer') {
      flushSteps(false);
      segments.push({ key: item.key, kind: 'steer', text: item.text });
    } else if (item.kind === 'btw') {
      flushSteps(false);
      segments.push({
        key: item.key,
        kind: 'btw',
        eventId: item.eventId,
        recordId: item.recordId,
        question: item.question,
        answer: item.answer,
        status: item.status,
        error: item.error,
        followUps: item.followUps,
        updatedAt: item.updatedAt,
        collapseKey: item.recordId || item.eventId,
      });
    } else if (item.kind === 'text') {
      flushSteps(false);
      segments.push({
        key: `assistant-${item.key}`,
        kind: 'assistant',
        text: item.text,
        isStreaming: isLive && isLast,
        telemetry: null,
      });
    }
  }
  flushSteps(isLive);

  // Ensure completed final answer is represented even if no text event exists
  if (!isLive && r.answer) {
    const answer = String(r.answer);
    let lastUserIdx = -1;
    for (let i = segments.length - 1; i >= 0; i--) {
      if (segments[i].kind === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    let lastAssistantIdx = -1;
    for (let i = segments.length - 1; i > lastUserIdx; i--) {
      if (segments[i].kind === 'assistant') {
        lastAssistantIdx = i;
        break;
      }
    }
    if (lastAssistantIdx >= 0) {
      const segA = segments[lastAssistantIdx] as AssistantSegment;
      if (answer.length > segA.text.length) segA.text = answer;
      segA.isStreaming = false;
    } else {
      segments.push({
        key: `assistant-final-${lastUserIdx}`,
        kind: 'assistant',
        text: answer,
        isStreaming: false,
        telemetry: null,
      });
    }
  }

  // Stage duration fallback when there's a single stage and run-level duration exists
  const stepsSegs = segments.filter((s): s is Extract<RenderSegment, { kind: 'steps' }> => s.kind === 'steps');
  if (!isLive && stepsSegs.length === 1) {
    const segS = stepsSegs[0];
    if (typeof r.durationMs === 'number' && r.durationMs > 0) {
      segS.durationMs = r.durationMs;
    }
  }

  // Telemetry footer under the final assistant reply
  if (!isLive) {
    const telemetry = buildTelemetry(r);
    if (telemetry) {
      let lastAssistant: AssistantSegment | null = null;
      for (let i = segments.length - 1; i >= 0; i--) {
        const s = segments[i];
        if (s.kind === 'assistant') {
          lastAssistant = s;
          break;
        }
      }
      if (lastAssistant) lastAssistant.telemetry = telemetry;
    }
  }

  if (r.error) {
    segments.push({ key: 'error-0', kind: 'error', text: String(r.error) });
  }

  return segments;
}

function itemSignature(item: StepItem): string {
  if (item.kind === 'thinking') {
    const tail = item.text.slice(-24);
    return `t:${item.key}:${item.streaming ? 1 : 0}:${item.done ? 1 : 0}:${item.startedAt ?? ''}:${item.durationMs ?? ''}:${item.text.length}:${tail}`;
  }
  return [
    'c',
    item.key,
    item.toolKind,
    item.running ? 1 : 0,
    item.isError ? 1 : 0,
    item.title,
    item.summary,
    item.filePath,
    item.firstLine,
    item.added ?? '',
    item.removed ?? '',
    item.durationMs ?? '',
    item.startedAt ?? '',
    item.endedAt ?? '',
    item.input.length,
    item.result.length,
    item.result.slice(-24),
    item.diff ? `${item.diff.length}:${item.diff.slice(-24)}` : '',
  ].join(':');
}

function segmentSignature(seg: RenderSegment): string {
  if (seg.kind === 'user') return `u:${seg.key}:${seg.text.length}:${seg.text.slice(-24)}`;
  if (seg.kind === 'error') return `e:${seg.key}:${seg.text.length}:${seg.text.slice(-24)}`;
  if (seg.kind === 'steer') return `st:${seg.key}:${seg.text.length}:${seg.text.slice(-24)}`;
  if (seg.kind === 'btw') {
    const fuSig = seg.followUps
      .map(
        (f) =>
          `${f.status}:${f.question.length}:${f.question.slice(-16)}:${f.answer.length}:${f.answer.slice(-24)}:${f.error || ''}:${f.updatedAt}`
      )
      .join(',');
    return `bt:${seg.key}:${seg.status}:${seg.recordId || ''}:${seg.question.length}:${seg.question.slice(-24)}:${seg.answer.length}:${seg.answer.slice(-32)}:${seg.error || ''}:${seg.updatedAt}:${fuSig}`;
  }
  if (seg.kind === 'assistant') {
    return `a:${seg.key}:${seg.isStreaming ? 1 : 0}:${seg.telemetry || ''}:${seg.text.length}:${seg.text.slice(-24)}`;
  }
  if (seg.kind === 'model') {
    return `m:${seg.key}:${seg.title}:${seg.from || ''}>${seg.to || ''}:${seg.fallback === false ? '0' : '1'}:${seg.text}`;
  }
  if (seg.kind === 'retry') {
    return `r:${seg.key}:${seg.status}:${seg.attempt ?? ''}/${seg.maxAttempts ?? ''}:${seg.text}`;
  }
  return `s:${seg.key}:${seg.isLive ? 1 : 0}:${seg.durationMs}:${seg.items.map(itemSignature).join('|')}`;
}

function bindDetailsPref(det: HTMLDetailsElement, key: string, defaultOpen: boolean) {
  const pref = userDetailsPref.has(key) ? userDetailsPref.get(key)! : defaultOpen;
  det.open = pref;
  det.addEventListener('toggle', () => {
    userDetailsPref.set(key, det.open);
  });
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    try {
      ta.select();
      ta.setSelectionRange(0, text.length);
      if (document.execCommand('copy')) return true;
    } finally {
      ta.remove();
    }
  } catch {
    /* fall through to backend clipboard */
  }
  try {
    const res = await callTool<{ ok?: boolean }>('omp_ui_clipboard_write', { text });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

async function copyText(text: string, btn: HTMLElement) {
  const ok = await copyToClipboard(text);
  const prevTitle = btn.title;
  if (ok) {
    btn.title = t().copiedShort;
    btn.classList.add('is-copied');
    window.setTimeout(() => {
      btn.title = prevTitle || t().copy;
      btn.classList.remove('is-copied');
    }, 1400);
    return;
  }
  btn.title = t().copyFailed;
  showInlineError(t().copyFailed);
  window.setTimeout(() => {
    btn.title = prevTitle || t().copy;
    btn.classList.remove('is-copied');
  }, 1400);
}

function updateUserToggle(wrap: HTMLElement) {
  const btn = wrap.querySelector<HTMLButtonElement>('.msg-user-toggle');
  if (!btn) return;
  const expanded = wrap.classList.contains('is-expanded');
  btn.textContent = expanded ? t().showLess : t().showMore;
}

function measureUserFold(wrap: HTMLElement) {
  const bubble = wrap.querySelector<HTMLElement>('.msg-user-bubble');
  if (!bubble) return;
  const key = wrap.dataset.userKey || '';
  const tall = bubble.scrollHeight > 164;
  wrap.classList.toggle('has-overflow', tall);
  if (!tall) {
    wrap.classList.remove('is-collapsed', 'is-expanded');
    userFoldPref.delete(key);
  } else {
    const expanded = userFoldPref.get(key) === true;
    wrap.classList.toggle('is-expanded', expanded);
    wrap.classList.toggle('is-collapsed', !expanded);
  }
  updateUserToggle(wrap);
}

function toggleUserFold(wrap: HTMLElement) {
  const key = wrap.dataset.userKey || '';
  const expanded = !wrap.classList.contains('is-expanded');
  userFoldPref.set(key, expanded);
  wrap.classList.toggle('is-expanded', expanded);
  wrap.classList.toggle('is-collapsed', !expanded);
  updateUserToggle(wrap);
}

function applyUserEl(el: HTMLElement, seg: Extract<RenderSegment, { kind: 'user' }>) {
  el.className = 'msg-user';
  el.classList.remove('has-overflow', 'is-collapsed', 'is-expanded');
  el.dataset.userKey = seg.key;
  let bubble = el.querySelector<HTMLElement>(':scope > .msg-user-bubble');
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.className = 'msg-user-bubble';
    const fade = document.createElement('div');
    fade.className = 'msg-user-fade';
    fade.setAttribute('aria-hidden', 'true');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msg-user-toggle';
    btn.onclick = () => toggleUserFold(el);
    el.append(bubble, fade, btn);
  }
  if (renderedMarkdownMap.get(bubble) !== seg.text) {
    renderMarkdownInto(bubble, seg.text);
    renderedMarkdownMap.set(bubble, seg.text);
  }
  requestAnimationFrame(() => measureUserFold(el));
}

function applyAssistantEl(el: HTMLElement, seg: AssistantSegment) {
  el.className = `msg-assistant${seg.isStreaming ? ' is-streaming' : ''}`;
  let body = el.querySelector<HTMLElement>(':scope > .assistant-body');
  if (!body) {
    body = document.createElement('div');
    body.className = 'assistant-body';
    el.prepend(body);
  }
  if (renderedMarkdownMap.get(body) !== seg.text) {
    renderMarkdownInto(body, seg.text);
    renderedMarkdownMap.set(body, seg.text);
  }
  let tel = el.querySelector<HTMLElement>(':scope > .assistant-telemetry');
  if (seg.telemetry) {
    if (!tel) {
      tel = document.createElement('div');
      tel.className = 'assistant-telemetry';
      el.appendChild(tel);
    }
    tel.textContent = seg.telemetry;
  } else if (tel) {
    tel.remove();
  }
}

// ---------- Steer & Tern-style btw side-question timeline nodes ----------

type BtwSegment = Extract<RenderSegment, { kind: 'btw' }>;
type SteerSegment = Extract<RenderSegment, { kind: 'steer' }>;

function isBtwRunning(seg: { status: string; followUps: NormalizedBtwFollowUp[] }): boolean {
  return seg.status === 'running' || seg.followUps.some((f) => f.status === 'running');
}

function btwCopyText(seg: BtwSegment): string {
  const parts: string[] = [];
  if (seg.answer) parts.push(seg.answer);
  for (const fu of seg.followUps) {
    if (fu.question) parts.push(`${t().btwFollowupPill}: ${fu.question}`);
    if (fu.answer) parts.push(fu.answer);
  }
  return parts.join('\n\n');
}

function applySteerEl(el: HTMLElement, seg: SteerSegment) {
  el.className = 'steer-event';
  el.dataset.segKey = seg.key;
  let label = el.querySelector<HTMLElement>('.steer-label');
  let text = el.querySelector<HTMLElement>('.steer-text');
  if (!label || !text) {
    const arrow = document.createElement('span');
    arrow.className = 'steer-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↳';
    label = document.createElement('span');
    label.className = 'steer-label';
    text = document.createElement('span');
    text.className = 'steer-text';
    el.replaceChildren(arrow, label, text);
  }
  if (label) label.textContent = t().steerLabel;
  if (text && renderedMarkdownMap.get(text) !== seg.text) {
    text.textContent = seg.text;
    renderedMarkdownMap.set(text, seg.text);
  }
}

function applyBtwFold(el: HTMLElement, seg: BtwSegment) {
  const collapsed = collapsedBtwKeys.has(seg.collapseKey);
  const toggle = el.querySelector<HTMLButtonElement>(':scope > .btw-header .btw-head-toggle');
  const body = el.querySelector<HTMLElement>(':scope > .btw-body');
  const chevron = el.querySelector<HTMLElement>(':scope > .btw-header .btw-chevron');
  if (toggle) toggle.setAttribute('aria-expanded', String(!collapsed));
  if (body) body.hidden = collapsed;
  if (chevron) chevron.textContent = collapsed ? '›' : '⌄';
}

function ensureBtwSkeleton(el: HTMLElement) {
  if (el.querySelector<HTMLElement>(':scope > .btw-header')) return;
  const header = document.createElement('div');
  header.className = 'btw-header';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btw-head-toggle';
  toggle.onclick = () => {
    const seg = btwSegByEl.get(el);
    if (!seg) return;
    if (collapsedBtwKeys.has(seg.collapseKey)) collapsedBtwKeys.delete(seg.collapseKey);
    else collapsedBtwKeys.add(seg.collapseKey);
    applyBtwFold(el, seg);
  };

  const icon = document.createElement('span');
  icon.className = 'btw-icon';
  icon.innerHTML = ICON_BTW;
  const tag = document.createElement('span');
  tag.className = 'btw-tag';
  const question = document.createElement('span');
  question.className = 'btw-question';
  const chevron = document.createElement('span');
  chevron.className = 'btw-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  toggle.append(icon, tag, question, chevron);

  const actions = document.createElement('div');
  actions.className = 'btw-actions';
  header.append(toggle, actions);

  const body = document.createElement('div');
  body.className = 'btw-body';
  const answer = document.createElement('div');
  answer.className = 'btw-answer assistant-body';
  const thinking = document.createElement('div');
  thinking.className = 'btw-thinking';
  thinking.hidden = true;
  const error = document.createElement('div');
  error.className = 'btw-error';
  error.hidden = true;
  const note = document.createElement('div');
  note.className = 'btw-note';
  note.hidden = true;
  const followUps = document.createElement('div');
  followUps.className = 'btw-followups';
  body.append(answer, thinking, error, note, followUps);

  el.replaceChildren(header, body);
}

function applyBtwAnswerBody(answerEl: HTMLElement, answer: string, running: boolean) {
  answerEl.classList.toggle('is-streaming', running && Boolean(answer));
  if (answer) {
    answerEl.hidden = false;
    if (renderedMarkdownMap.get(answerEl) !== answer) {
      renderMarkdownInto(answerEl, answer);
      renderedMarkdownMap.set(answerEl, answer);
    }
  } else {
    answerEl.hidden = true;
    if (renderedMarkdownMap.get(answerEl) !== '') {
      answerEl.textContent = '';
      renderedMarkdownMap.set(answerEl, '');
    }
  }
}

function btwStatusNote(status: string, hasAnswer: boolean, hasError: boolean, running: boolean): string {
  if (running || hasAnswer || hasError) return '';
  if (status === 'cancelled') return t().btwCancelledNote;
  if (status === 'interrupted') return t().btwInterruptedNote;
  if (status === 'error' || status === 'failed') return t().btwFailedNote;
  return '';
}

function startBtwFollowupFromEl(el: HTMLElement) {
  const seg = btwSegByEl.get(el);
  if (!seg || !seg.recordId) return;
  btwMode = true;
  replyBtwRecordId = seg.recordId;
  updateComposerState();
  $<HTMLTextAreaElement>('followup-input').focus();
}

async function cancelBtwFromEl(el: HTMLElement, btn: HTMLButtonElement) {
  const seg = btwSegByEl.get(el);
  const runId = currentDetailRun?.id || selectedRunId;
  if (!seg || !runId) return;
  if (btwCancelPending.has(seg.collapseKey)) return;
  btwCancelPending.add(seg.collapseKey);
  btn.disabled = true;
  btwPollUntil = Math.max(btwPollUntil, Date.now() + 12000);
  try {
    const res = await callTool<{ ok?: boolean; cancelled?: boolean; error?: string }>(
      'omp_ui_run_btw_cancel',
      {
        run_id: String(runId),
        ...(seg.recordId ? { record_id: seg.recordId } : {}),
      }
    );
    if (selectedRunId === String(runId)) {
      if (res && (res.ok === false || res.error)) {
        showInlineError(res.error || t().btwFailedNote);
      }
      await refreshDetail();
      scheduleNextPoll();
    }
  } catch (err: unknown) {
    if (selectedRunId === String(runId)) {
      showInlineError(err instanceof Error ? err.message : String(err));
    }
  } finally {
    btwCancelPending.delete(seg.collapseKey);
    const currentEl = segmentElMap.get(seg.key);
    const currentSeg = currentEl ? btwSegByEl.get(currentEl) : undefined;
    if (currentEl && currentSeg) applyBtwActions(currentEl, currentSeg);
    else btn.disabled = false;
  }
}

function applyBtwActions(el: HTMLElement, seg: BtwSegment) {
  const actions = el.querySelector<HTMLElement>(':scope > .btw-header > .btw-actions');
  if (!actions) return;
  const running = isBtwRunning(seg);
  const hasCopyable = Boolean(seg.answer) || seg.followUps.some((f) => Boolean(f.answer));
  const actionSig = `${running ? 1 : 0}|${seg.recordId ? 1 : 0}|${hasCopyable ? 1 : 0}|${lang}`;
  if (actions.dataset.sig === actionSig) {
    const cancelBtn = actions.querySelector<HTMLButtonElement>('.btw-cancel-btn');
    if (cancelBtn) cancelBtn.disabled = btwCancelPending.has(seg.collapseKey);
    return;
  }
  actions.dataset.sig = actionSig;
  actions.textContent = '';

  if (running) {
    const pulse = document.createElement('span');
    pulse.className = 'btw-pulse';
    pulse.setAttribute('aria-hidden', 'true');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btw-action-btn btw-cancel-btn';
    cancel.textContent = '×';
    cancel.title = t().btwCancelTitle;
    cancel.setAttribute('aria-label', t().btwCancelTitle);
    cancel.disabled = btwCancelPending.has(seg.collapseKey);
    cancel.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      void cancelBtwFromEl(el, cancel);
    };
    actions.append(pulse, cancel);
    return;
  }

  if (seg.recordId) {
    const followBtn = document.createElement('button');
    followBtn.type = 'button';
    followBtn.className = 'btw-action-btn btw-followup-btn';
    followBtn.textContent = t().btwFollowupAction;
    followBtn.title = t().btwFollowupTitle;
    followBtn.setAttribute('aria-label', t().btwFollowupTitle);
    followBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      startBtwFollowupFromEl(el);
    };
    actions.append(followBtn);
  }

  if (hasCopyable) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btw-action-btn btw-copy-btn';
    copy.innerHTML = ICON_COPY;
    copy.title = t().copy;
    copy.setAttribute('aria-label', t().copy);
    copy.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const cur = btwSegByEl.get(el);
      if (cur) void copyText(btwCopyText(cur), copy);
    };
    actions.append(copy);
  }
}

function createBtwFollowUpEl(): HTMLElement {
  const row = document.createElement('div');
  row.className = 'btw-followup';
  const q = document.createElement('div');
  q.className = 'btw-followup-q';
  const tag = document.createElement('span');
  tag.className = 'btw-followup-tag';
  const qtext = document.createElement('span');
  qtext.className = 'btw-followup-qtext';
  q.append(tag, qtext);
  const answer = document.createElement('div');
  answer.className = 'btw-answer assistant-body';
  const thinking = document.createElement('div');
  thinking.className = 'btw-thinking';
  thinking.hidden = true;
  const error = document.createElement('div');
  error.className = 'btw-error';
  error.hidden = true;
  const note = document.createElement('div');
  note.className = 'btw-note';
  note.hidden = true;
  row.append(q, answer, thinking, error, note);
  return row;
}

function applyBtwFollowUpEl(row: HTMLElement, fu: NormalizedBtwFollowUp) {
  const tag = row.querySelector<HTMLElement>('.btw-followup-tag');
  if (tag) tag.textContent = t().btwFollowupPill;
  const qtext = row.querySelector<HTMLElement>('.btw-followup-qtext');
  if (qtext) qtext.textContent = fu.question;
  const running = fu.status === 'running';

  const answerEl = row.querySelector<HTMLElement>(':scope > .btw-answer');
  if (answerEl) applyBtwAnswerBody(answerEl, fu.answer, running);

  const thinkingEl = row.querySelector<HTMLElement>(':scope > .btw-thinking');
  if (thinkingEl) {
    const show = running && !fu.answer;
    thinkingEl.hidden = !show;
    if (show) thinkingEl.textContent = t().btwThinking;
  }

  const errorEl = row.querySelector<HTMLElement>(':scope > .btw-error');
  if (errorEl) {
    const hasErr = Boolean(fu.error);
    errorEl.hidden = !hasErr;
    errorEl.textContent = hasErr ? String(fu.error) : '';
  }

  const noteEl = row.querySelector<HTMLElement>(':scope > .btw-note');
  if (noteEl) {
    const note = btwStatusNote(fu.status, Boolean(fu.answer), Boolean(fu.error), running);
    noteEl.hidden = !note;
    noteEl.textContent = note;
  }
}

function applyBtwFollowUps(el: HTMLElement, seg: BtwSegment) {
  const wrap = el.querySelector<HTMLElement>(':scope > .btw-body > .btw-followups');
  if (!wrap) return;
  const list = seg.followUps;
  const sig = `${lang}|${list
    .map(
      (f) =>
        `${f.status}:${f.question.length}:${f.question.slice(-16)}:${f.answer.length}:${f.answer.slice(-24)}:${f.error || ''}:${f.updatedAt}`
    )
    .join('|')}`;
  if (wrap.dataset.fuSig === sig) return;
  wrap.dataset.fuSig = sig;
  if (list.length === 0) {
    wrap.textContent = '';
    return;
  }
  const existing = Array.from(wrap.children).filter((n): n is HTMLElement => n instanceof HTMLElement);
  for (let i = 0; i < list.length; i++) {
    let row = existing[i];
    if (!row) {
      row = createBtwFollowUpEl();
      wrap.appendChild(row);
    }
    applyBtwFollowUpEl(row, list[i]);
  }
  for (let i = list.length; i < existing.length; i++) existing[i].remove();
}

function applyBtwEl(el: HTMLElement, seg: BtwSegment) {
  const running = isBtwRunning(seg);
  el.className = `btw-block${running ? ' is-running' : ''}`;
  el.dataset.segKey = seg.key;
  btwSegByEl.set(el, seg);
  ensureBtwSkeleton(el);

  const tag = el.querySelector<HTMLElement>(':scope > .btw-header .btw-tag');
  if (tag) tag.textContent = t().btwTag;
  const question = el.querySelector<HTMLElement>(':scope > .btw-header .btw-question');
  if (question) {
    question.textContent = seg.question || t().btwTag;
    question.title = seg.question || '';
  }

  applyBtwActions(el, seg);
  applyBtwFold(el, seg);

  const answerEl = el.querySelector<HTMLElement>(':scope > .btw-body > .btw-answer');
  if (answerEl) applyBtwAnswerBody(answerEl, seg.answer, running);

  const thinkingEl = el.querySelector<HTMLElement>(':scope > .btw-body > .btw-thinking');
  if (thinkingEl) {
    const show = running && !seg.answer;
    thinkingEl.hidden = !show;
    if (show) thinkingEl.textContent = t().btwThinking;
  }

  const errorEl = el.querySelector<HTMLElement>(':scope > .btw-body > .btw-error');
  if (errorEl) {
    const hasErr = Boolean(seg.error);
    errorEl.hidden = !hasErr;
    errorEl.textContent = hasErr ? String(seg.error) : '';
  }

  const noteEl = el.querySelector<HTMLElement>(':scope > .btw-body > .btw-note');
  if (noteEl) {
    const note = btwStatusNote(seg.status, Boolean(seg.answer), Boolean(seg.error), running);
    noteEl.hidden = !note;
    noteEl.textContent = note;
  }

  applyBtwFollowUps(el, seg);
}

function applyThinkingEl(el: HTMLElement, item: NormalizedThinkingStep, force = false) {
  const sig = itemSignature(item);
  if (!force && el.dataset.itemSig === sig) return;
  el.className = `timeline-item msg-thinking${item.streaming ? ' is-streaming' : ''}`;
  el.dataset.stepKey = item.key;
  el.dataset.rawText = item.text;
  el.dataset.itemSig = sig;

  let marker = el.querySelector<HTMLElement>(':scope > .thinking-marker');
  let main = el.querySelector<HTMLElement>(':scope > .thinking-main');
  if (!marker || !main) {
    marker = document.createElement('span');
    marker.className = 'tl-marker thinking-marker';
    marker.innerHTML = ICON_BRAIN;
    main = document.createElement('div');
    main.className = 'thinking-main';
    const head = document.createElement('div');
    head.className = 'thinking-head';
    const label = document.createElement('span');
    label.className = 'thinking-label';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'copy-mini';
    copy.innerHTML = ICON_COPY;
    copy.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      void copyText(el.dataset.rawText || '', copy);
    };
    head.append(label, copy);
    const body = document.createElement('div');
    body.className = 'msg-thinking-body';
    main.append(head, body);
    el.replaceChildren(marker, main);
  }

  const label = el.querySelector<HTMLElement>('.thinking-label');
  if (label) {
    if (item.streaming) {
      const start = Number(item.startedAt || item.ts || Date.now());
      label.dataset.liveStart = String(start);
      label.textContent = t().thinkingElapsed(String(Math.max(0, (Date.now() - start) / 1000).toFixed(1)));
    } else {
      delete label.dataset.liveStart;
      const dur = typeof item.durationMs === 'number' && item.durationMs > 0 ? ` · ${fmtDur(item.durationMs)}` : '';
      label.textContent = `${t().thoughtLabel}${dur}`;
    }
  }

  const body = el.querySelector<HTMLElement>('.msg-thinking-body');
  if (body) {
    body.classList.toggle('is-streaming', item.streaming);
    if (renderedMarkdownMap.get(body) !== item.text) {
      renderMarkdownInto(body, item.text);
      renderedMarkdownMap.set(body, item.text);
    }
  }

  const copy = el.querySelector<HTMLButtonElement>('.copy-mini');
  if (copy) {
    copy.title = t().copy;
    copy.setAttribute('aria-label', t().copy);
  }
}

function toolDisplayName(item: NormalizedToolStep): string {
  if (item.toolKind === 'other' && item.title) return item.title;
  return t().toolNames[item.toolKind] || item.title || 'Tool';
}

function toolTargetText(item: NormalizedToolStep): string {
  if (item.toolKind === 'edit' || item.toolKind === 'write' || item.toolKind === 'read') {
    if (item.filePath) {
      return item.firstLine ? `${item.filePath}:${item.firstLine}` : item.filePath;
    }
    return item.firstLine || item.summary || '';
  }
  return item.firstLine || item.summary || '';
}

function toolBadgeHtml(item: NormalizedToolStep): string {
  const p = item.filePath || '';
  if (!p) return '';
  if (/\.json$/i.test(p)) return '<span class="tool-badge" title="JSON">{}</span>';
  if (/\.(test|spec)\./i.test(p) || /\.(test|spec)\.[^.]+$/i.test(p)) {
    return `<span class="tool-badge" title="Test">${ICON_FLASK}</span>`;
  }
  return '';
}

function renderToolDiffHtml(item: NormalizedToolStep, parsed: ParsedDiffLine[], expanded: boolean): string {
  const total = parsed.length;
  const limit = 10;
  const hasMore = total > limit;
  const moreCount = Math.max(0, total - limit);
  let maxDigits = 0;
  for (const line of parsed) {
    if (line.lineNo && line.lineNo.length > maxDigits) maxDigits = line.lineNo.length;
  }
  const lnWidth = `${Math.max(2, maxDigits)}ch`;
  const rows = parsed
    .map((line) => {
      if (line.type === 'gap') {
        const label = line.gapCount && line.gapCount > 0 ? t().diffUnchanged(line.gapCount) : '···';
        return `<div class="diff-gap">${esc(label)}</div>`;
      }
      const sign = line.type === 'add' ? '+' : line.type === 'del' ? '-' : '';
      const rowClass =
        line.type === 'add' ? ' diff-row-add' : line.type === 'del' ? ' diff-row-del' : ' diff-row-ctx';
      return `<div class="diff-line${rowClass}"><span class="diff-ln">${esc(line.lineNo ?? '')}</span><span class="diff-sign">${esc(sign)}</span><span class="diff-code">${esc(line.text)}</span></div>`;
    })
    .join('');
  const wrapClass = hasMore && expanded ? 'tool-diff-wrap is-expanded' : 'tool-diff-wrap';
  const moreBtn = hasMore
    ? `<button type="button" class="diff-more-btn">${esc(expanded ? t().showLess : t().diffMoreLines(moreCount))}</button>`
    : '';
  return `<div class="${wrapClass}" data-diff-key="${esc(item.key)}"><div class="tool-diff-panel" style="--diff-ln-ch:${lnWidth}"><div class="diff-scroll"><div class="diff-lines">${rows}</div></div>${hasMore ? '<div class="diff-fade" aria-hidden="true"></div>' : ''}</div>${moreBtn}</div>`;
}

function applyToolEl(det: HTMLDetailsElement, item: NormalizedToolStep, force = false) {
  const sig = itemSignature(item);
  if (!force && det.dataset.itemSig === sig) return;
  det.dataset.itemSig = sig;
  det.className = `timeline-item msg-tool${item.isError ? ' is-error' : ''}${item.running ? ' is-running' : ''}`;
  det.dataset.stepKey = item.key;

  const hasDiff =
    (item.toolKind === 'edit' || item.toolKind === 'write') &&
    typeof item.diff === 'string' &&
    item.diff.trim().length > 0;
  const parsedDiff = hasDiff ? parseToolDiff(item.diff || '', item.firstLine || undefined) : [];
  const showDiff = hasDiff && parsedDiff.length > 0;
  if (showDiff && !userDetailsPref.has(item.key)) det.open = true;

  const sum = document.createElement('summary');
  sum.className = 'tool-row';

  const marker = document.createElement('span');
  marker.className = 'tl-marker tool-marker';
  marker.innerHTML = TOOL_ICONS[item.toolKind] || TOOL_ICONS.other;

  const verb = document.createElement('span');
  verb.className = 'tool-verb';
  verb.textContent = toolDisplayName(item);
  sum.append(marker, verb);

  const added = typeof item.added === 'number' && item.added > 0 ? item.added : 0;
  const removed = typeof item.removed === 'number' && item.removed > 0 ? item.removed : 0;
  if (added || removed) {
    const diff = document.createElement('span');
    diff.className = 'tool-diff';
    if (added) {
      const a = document.createElement('span');
      a.className = 'diff-add';
      a.textContent = `+${added}`;
      diff.appendChild(a);
    }
    if (removed) {
      const d = document.createElement('span');
      d.className = 'diff-del';
      d.textContent = `-${removed}`;
      diff.appendChild(d);
    }
    sum.appendChild(diff);
  }

  const badgeHtml = toolBadgeHtml(item);
  if (badgeHtml) {
    const badge = document.createElement('span');
    badge.className = 'tool-badge';
    badge.innerHTML = badgeHtml;
    sum.appendChild(badge);
  }

  const targetText = toolTargetText(item);
  if (targetText) {
    const target = document.createElement('span');
    target.className = 'tool-target';
    target.textContent = targetText;
    target.title = targetText;
    sum.appendChild(target);
  }

  if (typeof item.durationMs === 'number' && item.durationMs > 0) {
    const dur = document.createElement('span');
    dur.className = 'tool-dur';
    dur.textContent = fmtStageDuration(item.durationMs);
    sum.appendChild(dur);
  }

  if (item.isError) {
    const st = document.createElement('span');
    st.className = 'tool-state is-err';
    st.textContent = '✕';
    sum.appendChild(st);
  }
  if (item.running) {
    const st = document.createElement('span');
    st.className = 'tool-state tool-running';
    st.textContent = '…';
    sum.appendChild(st);
  }

  const caret = document.createElement('span');
  caret.className = 'tool-caret';
  caret.setAttribute('aria-hidden', 'true');
  caret.textContent = '▸';
  sum.appendChild(caret);

  const oldSummary = det.querySelector<HTMLElement>(':scope > summary');
  if (oldSummary) oldSummary.replaceWith(sum);
  else det.prepend(sum);

  const oldBody = det.querySelector<HTMLElement>(':scope > .msg-tool-body');
  const hasInput = Boolean(item.input && item.input !== '{}');
  const hasResult = Boolean(item.result);
  if (!showDiff && !hasInput && !hasResult) {
    oldBody?.remove();
    return;
  }

  const body = document.createElement('div');
  body.className = 'msg-tool-body';
  if (showDiff) {
    const host = document.createElement('div');
    host.className = 'tool-diff-host';
    host.innerHTML = renderToolDiffHtml(item, parsedDiff, diffExpandPref.get(item.key) === true);
    body.appendChild(host);
    const wrap = host.querySelector<HTMLElement>('.tool-diff-wrap');
    const btn = host.querySelector<HTMLButtonElement>('.diff-more-btn');
    if (wrap && btn && parsedDiff.length > 10) {
      const moreCount = parsedDiff.length - 10;
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const next = !wrap.classList.contains('is-expanded');
        diffExpandPref.set(item.key, next);
        wrap.classList.toggle('is-expanded', next);
        btn.textContent = next ? t().showLess : t().diffMoreLines(moreCount);
      };
    }
  }
  if (hasInput) {
    const io = document.createElement('div');
    io.className = 'tool-io';
    const head = document.createElement('div');
    head.className = 'tool-io-head';
    head.textContent = t().toolInput;
    const pre = document.createElement('pre');
    pre.className = 'msg-tool-pre';
    pre.textContent = item.input;
    io.append(head, pre);
    body.appendChild(io);
  }
  if (hasResult) {
    const io = document.createElement('div');
    io.className = `tool-io${item.isError ? ' is-err' : ''}`;
    const head = document.createElement('div');
    head.className = 'tool-io-head';
    head.textContent = t().toolOutput;
    const pre = document.createElement('pre');
    pre.className = 'msg-tool-pre';
    pre.textContent = item.result;
    io.append(head, pre);
    body.appendChild(io);
  }
  if (oldBody) oldBody.replaceWith(body);
  else det.appendChild(body);
}

function buildStepItemEl(item: StepItem): HTMLElement {
  if (item.kind === 'thinking') {
    const el = document.createElement('div');
    applyThinkingEl(el, item, true);
    return el;
  }
  const det = document.createElement('details');
  det.className = 'timeline-item msg-tool';
  const hasInlineDiff =
    Boolean(item.diff && item.diff.trim()) && (item.toolKind === 'edit' || item.toolKind === 'write');
  bindDetailsPref(det, item.key, hasInlineDiff);
  applyToolEl(det, item, true);
  return det;
}

function updateStepItemEl(el: HTMLElement, item: StepItem) {
  if (item.kind === 'thinking') {
    applyThinkingEl(el, item);
  } else if (el instanceof HTMLDetailsElement) {
    applyToolEl(el, item);
  }
}

function updateStepsHead(det: HTMLDetailsElement, seg: Extract<RenderSegment, { kind: 'steps' }>) {
  det.classList.toggle('is-live', seg.isLive);
  const title = det.querySelector<HTMLElement>('.step-group-title');
  if (title) {
    title.textContent = seg.isLive ? t().workingTitle : t().workedFor(fmtStageDuration(seg.durationMs));
  }
  const diffEl = det.querySelector<HTMLElement>('.step-diff');
  if (diffEl) {
    let added = 0;
    let removed = 0;
    for (const it of seg.items) {
      if (it.kind === 'tool') {
        if (typeof it.added === 'number' && it.added > 0) added += it.added;
        if (typeof it.removed === 'number' && it.removed > 0) removed += it.removed;
      }
    }
    diffEl.textContent = '';
    if (added) {
      const a = document.createElement('span');
      a.className = 'diff-add';
      a.textContent = `+${added}`;
      diffEl.appendChild(a);
    }
    if (removed) {
      const d = document.createElement('span');
      d.className = 'diff-del';
      d.textContent = `-${removed}`;
      diffEl.appendChild(d);
    }
  }
  const strip = det.querySelector<HTMLElement>('.step-type-strip');
  if (strip) {
    const kinds: string[] = [];
    const seen = new Set<string>();
    for (const it of seg.items) {
      const k = it.kind === 'thinking' ? 'thinking' : it.toolKind || 'other';
      if (!seen.has(k)) {
        seen.add(k);
        kinds.push(k);
      }
    }
    const toolCount = seg.items.filter((it) => it.kind === 'tool').length;
    const count = toolCount > 0 ? toolCount : seg.items.length;
    const summaryTitle = t().stepsSummary(toolCount, seg.items.length);
    strip.innerHTML = '';
    for (const k of kinds) {
      const icon = document.createElement('span');
      icon.className = 'type-icon';
      icon.title = k === 'thinking' ? t().toolThinking : t().toolNames[k as ToolKind] || k;
      icon.innerHTML = k === 'thinking' ? ICON_BRAIN : TOOL_ICONS[k as ToolKind] || TOOL_ICONS.other;
      strip.appendChild(icon);
    }
    const countEl = document.createElement('span');
    countEl.className = 'type-count';
    countEl.textContent = `+${count}`;
    countEl.title = summaryTitle;
    strip.appendChild(countEl);
  }
}

function applyStepsGroup(det: HTMLDetailsElement, seg: Extract<RenderSegment, { kind: 'steps' }>) {
  det.dataset.stepKey = seg.key;
  updateStepsHead(det, seg);

  const body = det.querySelector<HTMLElement>(':scope > .step-group-body');
  if (!body) return;

  // Stable-key child reconciliation: reuse, update in place, remove stale, keep order
  const existing = new Map<string, HTMLElement>();
  body.querySelectorAll<HTMLElement>(':scope > [data-step-key]').forEach((node) => {
    if (node.dataset.stepKey) existing.set(node.dataset.stepKey, node);
  });
  const nextKeys = new Set(seg.items.map((it) => it.key));
  for (const [k, node] of existing) {
    if (!nextKeys.has(k)) {
      node.remove();
      existing.delete(k);
    }
  }
  for (let i = 0; i < seg.items.length; i++) {
    const item = seg.items[i];
    let node = existing.get(item.key);
    if (!node) {
      node = buildStepItemEl(item);
      existing.set(item.key, node);
    } else {
      updateStepItemEl(node, item);
    }
    const cur = body.children[i] || null;
    if (node !== cur) body.insertBefore(node, cur);
  }
}

function stepSegmentSignature(seg: Extract<RenderSegment, { kind: 'steps' }>): string {
  return segmentSignature(seg);
}

function applyStepsHeadOnly(det: HTMLDetailsElement, seg: Extract<RenderSegment, { kind: 'steps' }>) {
  updateStepsHead(det, seg);
}

function applyModelPill(el: HTMLElement, seg: Extract<RenderSegment, { kind: 'model' }>) {
  el.className = 'event-pill';
  el.dataset.segKey = seg.key;
  let label = '';
  if (seg.from || seg.to) {
    const from = shortModel(seg.from || '?');
    const to = shortModel(seg.to || seg.from || '?');
    if (seg.fallback === false) {
      label = `${t().modelSwitch} · ${from} → ${to}`;
    } else {
      label = `Fallback · ${from} → ${to}`;
    }
  } else {
    label = [seg.title, seg.text].filter(Boolean).join(' · ') || 'Model';
  }
  const l1 = document.createElement('span');
  l1.className = 'event-pill-line';
  const body = document.createElement('span');
  body.className = 'event-pill-body';
  body.textContent = `↻ ${label}`;
  if (seg.reason) body.title = seg.reason;
  const l2 = document.createElement('span');
  l2.className = 'event-pill-line';
  el.replaceChildren(l1, body, l2);
}

function retryFootnoteText(seg: Extract<RenderSegment, { kind: 'retry' }>): string {
  const L = t();
  const status = seg.status || 'retrying';
  if (status === 'retrying') return L.retrying(seg.attempt ?? 1, seg.maxAttempts ?? 0);
  if (status === 'recovered') return L.recovered(seg.attempt ?? 1);
  if (status === 'failed') return L.retryFailed(seg.attempt ?? 0);
  return seg.text || status;
}

function applyRetryFootnote(el: HTMLElement, seg: Extract<RenderSegment, { kind: 'retry' }>) {
  el.className = 'retry-footnote';
  el.dataset.segKey = seg.key;
  const arrow = document.createElement('span');
  arrow.className = 'retry-arrow';
  arrow.textContent = '↻';
  const txt = document.createElement('span');
  txt.className = 'retry-text';
  txt.textContent = retryFootnoteText(seg);
  if (seg.text) txt.title = seg.text;
  el.replaceChildren(arrow, txt);
}

function createSegmentEl(seg: RenderSegment): HTMLElement {
  if (seg.kind === 'user') {
    const div = document.createElement('div');
    applyUserEl(div, seg);
    return div;
  }
  if (seg.kind === 'steer') {
    const div = document.createElement('div');
    applySteerEl(div, seg);
    return div;
  }
  if (seg.kind === 'btw') {
    const div = document.createElement('div');
    applyBtwEl(div, seg);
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
    applyAssistantEl(div, seg);
    return div;
  }
  if (seg.kind === 'model') {
    const div = document.createElement('div');
    applyModelPill(div, seg);
    return div;
  }
  if (seg.kind === 'retry') {
    const div = document.createElement('div');
    applyRetryFootnote(div, seg);
    return div;
  }
  // Step group
  const det = document.createElement('details');
  det.className = 'step-group';
  bindDetailsPref(det, seg.key, true);
  const sum = document.createElement('summary');
  sum.className = 'step-head';
  sum.innerHTML = `
    <div class="step-head-line">
      <span class="step-group-title"></span>
      <span class="step-diff"></span>
      <span class="step-caret" aria-hidden="true">▸</span>
    </div>
    <div class="step-type-strip"></div>
  `;
  const body = document.createElement('div');
  body.className = 'step-group-body';
  det.append(sum, body);
  applyStepsGroup(det, seg);
  return det;
}

function patchSegmentEl(el: HTMLElement, seg: RenderSegment) {
  if (seg.kind === 'user') {
    applyUserEl(el, seg);
    return;
  }
  if (seg.kind === 'steer') {
    applySteerEl(el, seg);
    return;
  }
  if (seg.kind === 'btw') {
    applyBtwEl(el, seg);
    return;
  }
  if (seg.kind === 'assistant') {
    applyAssistantEl(el, seg);
    return;
  }
  if (seg.kind === 'error') {
    el.className = 'msg-error';
    if (el.textContent !== seg.text) el.textContent = seg.text;
    return;
  }
  if (seg.kind === 'model') {
    applyModelPill(el, seg);
    return;
  }
  if (seg.kind === 'retry') {
    applyRetryFootnote(el, seg);
    return;
  }
  if (seg.kind === 'steps' && el instanceof HTMLDetailsElement) {
    applyStepsGroup(el, seg);
  }
}

function renderDetailIncremental(r: any, events: RawEvent[]) {
  const msgBox = $('detail-messages');
  const segments = buildDetailSegments(r, events);
  const fullSig = `${r.id}|${r.status}|${segments.map(segmentSignature).join('||')}`;

  if (lastDetailRunId === r.id && fullSig === lastDetailSig) {
    syncLiveTimer();
    return; // Exact match: zero DOM writes, preserves text selection & scroll
  }

  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 72;
  const isNewRun = lastDetailRunId !== r.id;

  if (isNewRun) {
    msgBox.textContent = '';
    segmentElMap.clear();
    userDetailsPref.clear();
    userFoldPref.clear();
    diffExpandPref.clear();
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
  syncLiveTimer();
}

// ---------- Composer mode routing (steer / btw / follow-up) ----------

function resetDetailBtwState() {
  btwMode = false;
  replyBtwRecordId = null;
  btwPollUntil = 0;
  btwCancelPending.clear();
}

function hasActiveBtw(): boolean {
  if (btwPollUntil > Date.now()) return true;
  for (const ev of detailEventsCache) {
    if (!ev || ev.kind !== 'btw') continue;
    if (ev.status === 'running') return true;
    if (Array.isArray(ev.followUps) && ev.followUps.some((f) => f && f.status === 'running')) return true;
  }
  return false;
}

function updateComposerState() {
  const L = t();
  const input = $<HTMLTextAreaElement>('followup-input');
  const sendBtn = $<HTMLButtonElement>('followup-send-btn');
  const btwToggle = $<HTMLButtonElement>('followup-btw-toggle');
  if (!input || !sendBtn || !btwToggle) return;
  const toggleLabel = document.getElementById('followup-btw-toggle-label');
  const replyPill = document.getElementById('btw-reply-pill');
  const replyText = document.getElementById('btw-reply-pill-text');
  const replyClear = document.getElementById('btw-reply-clear');

  const run = currentDetailRun;
  const status = run && typeof run.status === 'string' ? run.status : '';
  let placeholder = L.followupPlaceholderIdle;
  let sendTitle = L.sendTitle;
  if (btwMode) {
    placeholder = L.followupPlaceholderBtw;
    sendTitle = L.btwSendTitle;
  } else if (status === 'running' || status === 'queued') {
    placeholder = L.followupPlaceholderRunning;
    sendTitle = status === 'running' ? L.steerSendTitle : L.sendTitle;
  }
  input.placeholder = placeholder;
  sendBtn.title = sendTitle;
  sendBtn.setAttribute('aria-label', sendTitle);
  sendBtn.hidden = false;
  btwToggle.setAttribute('aria-pressed', String(btwMode));
  btwToggle.title = L.btwToggleTitle;
  btwToggle.setAttribute('aria-label', L.btwToggleTitle);
  if (toggleLabel) toggleLabel.textContent = L.btwTag;

  if (replyPill) {
    replyPill.hidden = !replyBtwRecordId;
    if (replyText) replyText.textContent = L.btwFollowupPill;
    if (replyBtwRecordId) replyPill.title = L.btwFollowupTitle;
    else replyPill.removeAttribute('title');
  }
  if (replyClear) {
    replyClear.title = L.btwFollowupClear;
    replyClear.setAttribute('aria-label', L.btwFollowupClear);
  }
}

function parseBtwSlashCommand(text: string): string | null {
  const match = /^\/btw(?=\s|$)\s*([\s\S]*)$/.exec(text);
  return match ? match[1].trim() : null;
}

// ---------- Live timers (100ms) ----------

function isDetailLive(): boolean {
  return Boolean(currentDetailRun && (currentDetailRun.status === 'running' || currentDetailRun.status === 'queued'));
}

function updateLiveTimers() {
  const r = currentDetailRun;
  const live = isDetailLive();
  const workLine = document.getElementById('detail-work-line');
  const workText = document.getElementById('detail-work-text');
  if (workLine && workText) {
    workLine.hidden = !live;
    if (live && r) {
      const started = Number(r.startedAt || 0);
      const queuedNoStart = r.status === 'queued' && !started;
      const start = started > 0 ? started : Number(r.createdAt || Date.now());
      const sec = Math.max(0, (Date.now() - start) / 1000).toFixed(1);
      workText.textContent = t().workLine(sec, queuedNoStart);
    }
  }
  document.querySelectorAll<HTMLElement>('#detail-messages [data-live-start]').forEach((el) => {
    const start = Number(el.dataset.liveStart || 0);
    if (!start) return;
    const sec = Math.max(0, (Date.now() - start) / 1000).toFixed(1);
    el.textContent = t().thinkingElapsed(sec);
  });
}

function syncLiveTimer() {
  const detailVisible = Boolean(
    selectedRunId && activeTab === 'agents' && !$('agent-detail-view').hidden
  );
  const need = isDetailLive() && detailVisible && !document.hidden;
  if (need) {
    if (liveTimer === null) {
      liveTimer = window.setInterval(updateLiveTimers, 100);
    }
    updateLiveTimers();
  } else {
    if (liveTimer !== null) {
      clearInterval(liveTimer);
      liveTimer = null;
    }
    const workLine = document.getElementById('detail-work-line');
    if (workLine) workLine.hidden = !isDetailLive();
    if (isDetailLive()) updateLiveTimers();
  }
}

function showListView() {
  resetDetailCache();
  resetDetailBtwState();
  selectedRunId = null;
  currentDetailRun = null;
  updateComposerState();
  lastDetailRunId = null;
  lastDetailSig = '';
  lastRenderedSegments = [];
  segmentElMap.clear();
  const hint = document.getElementById('detail-composer-hint');
  if (hint) {
    hint.classList.remove('is-err');
    hint.textContent = '';
  }
  document.querySelector('.detail-header')?.classList.remove('is-live');
  $('main-topbar').hidden = false;
  $('agents-list-view').hidden = false;
  $('agent-detail-view').hidden = true;
  const workLine = document.getElementById('detail-work-line');
  if (workLine) workLine.hidden = true;
  syncLiveTimer();
  scheduleNextPoll();
}

async function openDetail(runId: string) {
  resetDetailCache();
  resetDetailBtwState();
  selectedRunId = runId;
  currentDetailRun = null;
  updateComposerState();
  detailPollTick = 0;
  $('detail-messages').textContent = '';
  segmentElMap.clear();
  lastRenderedSegments = [];
  lastDetailRunId = null;
  lastDetailSig = '';
  const resumeBtn = $<HTMLButtonElement>('detail-resume-btn');
  if (resumeBtnTimer !== null) {
    clearTimeout(resumeBtnTimer);
    resumeBtnTimer = null;
  }
  resumeBtn.hidden = true;
  resumeBtn.disabled = false;
  resumeBtn.textContent = t().copyTern;
  resumeBtn.title = t().ternTitle;
  delete resumeBtn.dataset.cmd;
  delete resumeBtn.dataset.runId;
  delete resumeBtn.dataset.sessionId;
  delete resumeBtn.dataset.cwd;
  const hint = document.getElementById('detail-composer-hint');
  if (hint) {
    hint.classList.remove('is-err');
    hint.textContent = '';
  }
  $('main-topbar').hidden = true;
  $('agents-list-view').hidden = true;
  $('agent-detail-view').hidden = false;
  await refreshDetail();
  syncLiveTimer();
  scheduleNextPoll();
}

async function refreshDetail(forceFull = false) {
  const targetId = selectedRunId;
  if (!targetId) return;
  try {
    const args: Record<string, unknown> = { run_id: targetId };
    if (!forceFull && detailCacheRunId === targetId && detailLastRev !== null) {
      args.since_rev = detailLastRev;
    }
    const detail = await callTool<{
      mode?: 'unchanged' | 'delta' | 'full';
      rev?: number;
      unchanged?: boolean;
      runId?: string;
      run?: typeof currentDetailRun;
      events?: RawEvent[];
      totalEvents?: number;
    }>('omp_ui_run_detail', args);
    // Guard against stale async responses after the user switched to another run or went back
    if (selectedRunId !== targetId) return;
    if (!detail) return;

    // Unchanged: just sync revision and skip all DOM work.
    if (detail.mode === 'unchanged' || detail.unchanged === true) {
      if (typeof detail.rev === 'number') detailLastRev = detail.rev;
      return;
    }

    if (!detail.run || detail.run.id !== targetId) return;
    const r = detail.run;

    if (detail.mode === 'delta' && detailCacheRunId === targetId) {
      const incoming = Array.isArray(detail.events) ? detail.events : [];
      for (const ev of incoming) {
        if (!ev || !ev.id) {
          // Cannot merge safely without stable event ids; fall back to a full fetch.
          return refreshDetail(true);
        }
        const idx = detailEventsIndex.get(ev.id);
        if (idx !== undefined) {
          detailEventsCache[idx] = ev;
        } else {
          detailEventsIndex.set(ev.id, detailEventsCache.length);
          detailEventsCache.push(ev);
        }
      }
      if (typeof detail.totalEvents === 'number' && detailEventsCache.length !== detail.totalEvents) {
        return refreshDetail(true);
      }
      detailLastRev = typeof detail.rev === 'number' ? detail.rev : null;
    } else {
      // Full response (or legacy response without mode/rev).
      detailEventsCache = Array.isArray(detail.events) ? detail.events.slice() : [];
      detailEventsIndex.clear();
      for (let i = 0; i < detailEventsCache.length; i++) {
        const ev = detailEventsCache[i];
        if (ev && ev.id) detailEventsIndex.set(ev.id, i);
      }
      detailCacheRunId = targetId;
      detailLastRev = typeof detail.rev === 'number' ? detail.rev : null;
    }

    currentDetailRun = r;
    const isLive = r.status === 'running' || r.status === 'queued';

    $('detail-status-dot').className = `status-dot ${statusClass(r.status)}`;
    document.querySelector('.detail-header')?.classList.toggle('is-live', isLive);
    const displayTitle = (typeof r.title === 'string' && r.title.trim()) || r.task;
    $('detail-title').textContent = displayTitle;
    $('detail-title').title = r.task || '';
    const detailModelHtml = modelWithFallbackHtml(r);
    const detailDurText = isLive ? '' : fmtDur(r.durationMs);
    $('detail-meta').innerHTML = [detailModelHtml, detailDurText ? esc(detailDurText) : '']
      .filter(Boolean)
      .join(' · ');

    const stopBtn = $('detail-stop-btn');
    stopBtn.hidden = !isLive;
    stopBtn.title = t().stop;
    stopBtn.setAttribute('aria-label', t().stop);
    updateComposerState();

    const resumeBtn = $<HTMLButtonElement>('detail-resume-btn');
    if (r.sessionId) {
      resumeBtn.hidden = false;
      resumeBtn.dataset.runId = String(r.id);
      resumeBtn.dataset.sessionId = String(r.sessionId);
      resumeBtn.dataset.cwd = r.cwd || '';
      resumeBtn.dataset.cmd = `omp --resume ${r.sessionId}`;
    } else {
      resumeBtn.hidden = true;
      delete resumeBtn.dataset.cmd;
      delete resumeBtn.dataset.runId;
      delete resumeBtn.dataset.sessionId;
      delete resumeBtn.dataset.cwd;
    }

    renderDetailMetaLine(r);
    renderDetailIncremental(r, detailEventsCache);
    syncLiveTimer();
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
  const titleSettings = resolveTitleSettings(snap);
  const autoTitleInput = $<HTMLInputElement>('set-auto-title');
  autoTitleInput.checked = titleSettings.autoTitle !== false;
  populateTitleModelOptions(snap, titleSettings.titleModel || '');
  const titleModelSelect = $<HTMLSelectElement>('set-title-model');
  titleModelSelect.value = titleSettings.titleModel || '';
  titleModelSelect.disabled = !autoTitleInput.checked;
  $<HTMLSelectElement>('new-run-perm').value = selectedPermValue;
}

function renderSnapshot(snap: Snapshot) {
  snapshot = snap;
  updatePoolAndBadge(snap.runs, snap.pool);
  renderQuota(snap.quota, snap.effective.defaultModel);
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
    if (selectedRunId && activeTab === 'agents' && !$('agent-detail-view').hidden) {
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

  const detailVisible = Boolean(
    selectedRunId && activeTab === 'agents' && !$('agent-detail-view').hidden
  );
  const mainLive = Boolean(
    currentDetailRun && (currentDetailRun.status === 'running' || currentDetailRun.status === 'queued')
  );
  const detailActive = detailVisible && (mainLive || hasActiveBtw());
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
  $('main-topbar').hidden = tab === 'agents' && Boolean(selectedRunId) && !$('agent-detail-view').hidden;
  syncLiveTimer();
  scheduleNextPoll();
}

// ---------- Wire Events ----------

$('tab-agents').onclick = () => switchTab('agents');
$('tab-settings').onclick = () => switchTab('settings');

$('lang-toggle').onclick = () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  applyLabels();
  // Force a full detail rebuild so timeline labels re-render in the new locale
  lastDetailRunId = null;
  lastDetailSig = '';
  if (selectedRunId) void refreshDetail();
};

$('refresh-btn').onclick = () => void refreshAll(true);
$('quota-summary').onclick = () => void refreshAll(true);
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

$('detail-refresh-btn').onclick = () => void refreshDetail(true);

$('detail-stop-btn').onclick = async () => {
  const runId = selectedRunId;
  if (!runId) return;
  try {
    await callTool('omp_ui_run_stop', { run_id: runId });
  } catch (err: unknown) {
    if (selectedRunId === runId) showInlineError(err instanceof Error ? err.message : String(err));
  } finally {
    await refreshDetail();
    await pollTick(false);
  }
};

$('detail-resume-btn').onclick = async () => {
  const btn = $<HTMLButtonElement>('detail-resume-btn');
  if (btn.disabled) return;
  const L = t();
  if (resumeBtnTimer !== null) {
    clearTimeout(resumeBtnTimer);
    resumeBtnTimer = null;
  }
  const flashResumeBtn = (label: string, title: string, ms = 2000) => {
    clearTimeout(resumeBtnTimer);
    btn.textContent = label;
    btn.title = title;
    resumeBtnTimer = window.setTimeout(() => {
      resumeBtnTimer = null;
      btn.textContent = t().copyTern;
      btn.title = t().ternTitle;
    }, ms);
  };
  const runId = btn.dataset.runId || selectedRunId || '';
  const sessionId = btn.dataset.sessionId || '';
  const cwd = btn.dataset.cwd || '';
  btn.disabled = true;
  btn.textContent = L.openingTern;
  btn.title = L.ternTitle;
  try {
    const res = await callTool<{
      opened?: boolean;
      mode?: 'tab' | 'window';
      copied?: boolean;
      reason?: string;
      error?: string;
      command?: string;
      session_id?: string;
      cwd?: string;
    }>('omp_ui_tern_resume', {
      ...(runId ? { run_id: runId } : {}),
      ...(sessionId ? { session_id: sessionId } : {}),
      ...(cwd ? { cwd } : {}),
    });
    if (res?.opened) {
      flashResumeBtn(L.openedInTern, L.ternTitle, 2000);
      return;
    }
    const cmd = res?.command || btn.dataset.cmd || '';
    let copied = Boolean(res?.copied);
    if (!copied && cmd) copied = await copyToClipboard(cmd);
    if (copied) {
      flashResumeBtn(L.copied, L.ternCopiedTitle, 2000);
      return;
    }
    btn.textContent = L.copyTern;
    btn.title = L.ternTitle;
    if (cmd) {
      showInlineError(`${L.ternFailedManualCopy} ${cmd}`);
    } else {
      showInlineError(res?.error || L.ternOpenFailed);
    }
  } catch (err: unknown) {
    const cmd = btn.dataset.cmd || '';
    let copied = false;
    if (cmd) copied = await copyToClipboard(cmd);
    if (copied) {
      flashResumeBtn(L.copied, L.ternCopiedTitle, 2000);
    } else {
      btn.textContent = L.copyTern;
      btn.title = L.ternTitle;
      if (cmd) showInlineError(`${L.ternFailedManualCopy} ${cmd}`);
      else showInlineError((err instanceof Error ? err.message : String(err)) || L.ternOpenFailed);
    }
  } finally {
    btn.disabled = false;
  }
};

async function submitFollowup() {
  if (followupSubmitting) return;
  const input = $<HTMLTextAreaElement>('followup-input');
  const raw = input.value.trim();
  if (!raw || !currentDetailRun) return;
  const run = currentDetailRun;
  const runId = String(run.id || selectedRunId || '');
  if (!runId) return;

  const slashQuestion = parseBtwSlashCommand(raw);
  const isBtw = slashQuestion !== null || btwMode;
  const btn = $<HTMLButtonElement>('followup-send-btn');

  if (isBtw) {
    const question = slashQuestion !== null ? slashQuestion : raw;
    if (!question) {
      showInlineError(t().btwEmptyQuestion);
      return;
    }
    followupSubmitting = true;
    btn.disabled = true;
    try {
      const recordId = replyBtwRecordId;
      const res = await callTool<{
        ok?: boolean;
        run_id?: string;
        record_id?: string;
        started?: boolean;
        error?: string;
      }>('omp_ui_run_btw', {
        run_id: runId,
        question,
        ...(recordId ? { record_id: recordId } : {}),
      });
      if (res && (res.ok === false || res.error)) {
        showInlineError(res.error || t().btwFailedNote);
        return;
      }
      input.value = '';
      if (recordId) replyBtwRecordId = null;
      btwPollUntil = Date.now() + 12000;
      document.getElementById('detail-composer-hint')?.classList.remove('is-err', 'is-info');
      updateComposerState();
      await refreshDetail();
      scheduleNextPoll();
    } catch (err: unknown) {
      showInlineError(err instanceof Error ? err.message : String(err));
    } finally {
      followupSubmitting = false;
      btn.disabled = false;
    }
    return;
  }

  if (run.status === 'queued') {
    showComposerHint(t().btwQueuedHint);
    return;
  }

  followupSubmitting = true;
  btn.disabled = true;
  try {
    if (run.status === 'running') {
      const res = await callTool<{ ok?: boolean; run_id?: string; error?: string }>(
        'omp_ui_run_steer',
        { run_id: runId, message: raw }
      );
      if (res && (res.ok === false || res.error)) {
        showInlineError(res.error || t().steerFailedNote);
        return;
      }
    } else {
      await callTool<{ run_id: string }>('omp_ui_run_send', {
        task: raw,
        run_id: run.id,
        cwd: run.cwd || undefined,
        model: run.model && !String(run.model).startsWith('(') ? run.model : undefined,
        thinking: run.thinking || undefined,
        permission_mode: run.permissionMode || undefined,
        session_id: run.sessionId || undefined,
      });
    }
    input.value = '';
    document.getElementById('detail-composer-hint')?.classList.remove('is-err', 'is-info');
    await refreshDetail();
    scheduleNextPoll();
  } catch (err: unknown) {
    showInlineError(err instanceof Error ? err.message : String(err));
  } finally {
    followupSubmitting = false;
    btn.disabled = false;
  }
}

$('followup-send-btn').onclick = () => void submitFollowup();

$('followup-btw-toggle').onclick = () => {
  btwMode = !btwMode;
  if (!btwMode) replyBtwRecordId = null;
  updateComposerState();
  $<HTMLTextAreaElement>('followup-input').focus();
};

$('btw-reply-clear').onclick = () => {
  replyBtwRecordId = null;
  updateComposerState();
  $<HTMLTextAreaElement>('followup-input').focus();
};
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

$('set-auto-title').addEventListener('change', () => {
  const enabled = $<HTMLInputElement>('set-auto-title').checked;
  $<HTMLSelectElement>('set-title-model').disabled = !enabled;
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
        autoTitle: $<HTMLInputElement>('set-auto-title').checked,
        titleModel: $<HTMLSelectElement>('set-title-model').value || '',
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
  if (!document.hidden) {
    void pollTick(false);
    syncLiveTimer();
  } else {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (liveTimer !== null) {
      clearInterval(liveTimer);
      liveTimer = null;
    }
  }
});

// Host theme sync
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  void applyHostThemeWallpaper(ctx?.theme);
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
  void applyHostThemeWallpaper(ctx?.theme);
  await refreshAll(false);
}

window.addEventListener('beforeunload', () => {
  if (pollTimer !== null) clearTimeout(pollTimer);
  if (liveTimer !== null) clearInterval(liveTimer);
});

void boot();
