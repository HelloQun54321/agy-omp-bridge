// Zero-dependency omp catalog & secret-redaction helpers.
// Reads ~/.omp/agent/{config.yml, models.yml, agent.db, models.db} using Node's built-in node:sqlite.
// Never prints or exposes credential values.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getOmpAgentDir } from './constants.mjs';

function readTextSafe(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function yamlScalar(raw) {
  const s = String(raw || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  const hash = s.search(/\s#/);
  return hash >= 0 ? s.slice(0, hash).trim() : s;
}

export function parseModelRoles(configText) {
  const roles = {};
  if (!configText) return roles;
  let inRoles = false;
  for (const raw of configText.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!inRoles) {
      if (/^modelRoles:\s*$/.test(raw)) inRoles = true;
      continue;
    }
    if (!/^\s/.test(raw)) break;
    const m = /^\s+([A-Za-z0-9_.-]+):\s*(.+)$/.exec(raw);
    if (m) roles[m[1]] = yamlScalar(m[2]);
  }
  return roles;
}

// Parse custom providers & their model IDs/names from ~/.omp/agent/models.yml
export function parseCustomModelsYml(modelsText) {
  const providers = {};
  if (!modelsText) return providers;
  const lines = modelsText.split(/\r?\n/);
  let inProviders = false;
  let curProvider = null;
  let inModelsList = false;
  let curModel = null;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = /^\s*/.exec(raw)[0].length;
    if (!inProviders) {
      if (/^providers:\s*$/.test(raw)) inProviders = true;
      continue;
    }
    if (indent === 0) break;

    if (indent === 2 && trimmed.endsWith(':')) {
      curProvider = trimmed.slice(0, -1).trim();
      providers[curProvider] = providers[curProvider] || { id: curProvider, source: 'models.yml', models: [] };
      inModelsList = false;
      curModel = null;
      continue;
    }
    if (!curProvider) continue;

    if (indent === 4 && trimmed === 'models:') {
      inModelsList = true;
      curModel = null;
      continue;
    }
    if (indent === 4 && trimmed.endsWith(':')) {
      inModelsList = false;
      curModel = null;
      continue;
    }

    if (inModelsList) {
      const mId = /^\s*-\s*id:\s*(.+)$/.exec(raw);
      if (mId) {
        curModel = { id: yamlScalar(mId[1]), name: yamlScalar(mId[1]), reasoning: false, contextWindow: null };
        providers[curProvider].models.push(curModel);
        continue;
      }
      if (curModel) {
        const mName = /^\s*name:\s*(.+)$/.exec(raw);
        if (mName) curModel.name = yamlScalar(mName[1]);
        const mReason = /^\s*reasoning:\s*(true|false)\s*$/i.exec(raw);
        if (mReason) curModel.reasoning = mReason[1].toLowerCase() === 'true';
        const mCtx = /^\s*contextWindow:\s*(\d+)/.exec(raw);
        if (mCtx) curModel.contextWindow = Number(mCtx[1]);
      }
    }
  }
  return providers;
}

// Detect providers configured via common omp environment variables.
// Only checks presence (Boolean) and never reads, stores, or logs secret values.
const ENV_PROVIDER_KEYS = [
  ['ANTHROPIC_API_KEY', 'anthropic'],
  ['ANTHROPIC_OAUTH_TOKEN', 'anthropic'],
  ['OPENAI_API_KEY', 'openai'],
  ['GEMINI_API_KEY', 'google'],
  ['COPILOT_GITHUB_TOKEN', 'github-copilot'],
  ['OPENROUTER_API_KEY', 'openrouter'],
  ['DEEPSEEK_API_KEY', 'deepseek'],
  ['GROQ_API_KEY', 'groq'],
  ['MISTRAL_API_KEY', 'mistral'],
  ['XAI_API_KEY', 'xai'],
  ['ZAI_API_KEY', 'zai'],
  ['OPENCODE_API_KEY', 'opencode-go'],
  ['OPENCODE_GO_API_KEY', 'opencode-go'],
];

function detectEnvProviders() {
  const providers = new Set();
  for (const [envKey, provider] of ENV_PROVIDER_KEYS) {
    if (Boolean(process.env[envKey]?.trim())) providers.add(provider);
  }
  return providers;
}

function readAuthenticatedProviders(ompAgentDir) {
  const dbPath = path.join(ompAgentDir, 'agent.db');
  const active = new Set();
  const secrets = [];
  if (!existsSync(dbPath)) return { active, secrets };
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare('SELECT provider, data FROM auth_credentials WHERE disabled_cause IS NULL')
      .all();
    for (const r of rows) {
      if (typeof r.provider === 'string' && r.provider.trim()) {
        active.add(r.provider.trim());
      }
      if (typeof r.data === 'string') {
        try {
          const parsed = JSON.parse(r.data);
          for (const k of ['key', 'access', 'refresh', 'token']) {
            if (typeof parsed?.[k] === 'string' && parsed[k].length >= 8) {
              secrets.push(parsed[k]);
            }
          }
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore locked/missing db */
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
  return { active, secrets };
}

function readCachedProviderModels(ompAgentDir, providerNames) {
  const dbPath = path.join(ompAgentDir, 'models.db');
  const result = new Map();
  if (!existsSync(dbPath) || providerNames.size === 0) return result;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare('SELECT provider_id, updated_at, models FROM model_cache ORDER BY updated_at DESC')
      .all();
    for (const row of rows) {
      const rawProv = String(row.provider_id || '');
      const baseProv = rawProv.split(':')[0];
      if (!providerNames.has(baseProv)) continue;
      if (result.has(baseProv)) continue; // keep most recent cache entry
      try {
        const list = JSON.parse(row.models);
        if (!Array.isArray(list)) continue;
        result.set(
          baseProv,
          list.map((m) => ({
            id: String(m.id || ''),
            name: String(m.name || m.id || ''),
            reasoning: Boolean(m.reasoning),
            contextWindow: typeof m.contextWindow === 'number' ? m.contextWindow : null,
            maxTokens: typeof m.maxTokens === 'number' ? m.maxTokens : null,
            cost: m.cost && typeof m.cost === 'object' ? m.cost : null,
          })).filter((m) => m.id)
        );
      } catch {
        /* ignore malformed json */
      }
    }
  } catch {
    /* ignore */
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
  return result;
}

export function stripThinkingSuffix(modelSpec) {
  if (!modelSpec) return { model: null, thinking: null };
  const s = String(modelSpec).trim();
  const m = /^(.+):(off|minimal|low|medium|high|xhigh|max)$/i.exec(s);
  if (m) return { model: m[1], thinking: m[2].toLowerCase() };
  return { model: s, thinking: null };
}

export function loadOmpCatalog(ompAgentDir = getOmpAgentDir()) {
  const configText = readTextSafe(path.join(ompAgentDir, 'config.yml'));
  const modelsText = readTextSafe(path.join(ompAgentDir, 'models.yml'));
  const roles = parseModelRoles(configText);
  const customProviders = parseCustomModelsYml(modelsText);
  const { active: authProviders, secrets } = readAuthenticatedProviders(ompAgentDir);
  const envProviders = detectEnvProviders();

  // Exclude search-only credentials from LLM provider list
  const SEARCH_ONLY = new Set(['tavily', 'serper', 'exa', 'firecrawl', 'parallel']);
  const llmAuthProviders = new Set([...authProviders].filter((p) => !SEARCH_ONLY.has(p)));
  for (const prov of envProviders) {
    if (!SEARCH_ONLY.has(prov)) llmAuthProviders.add(prov);
  }

  // Also include providers referenced in modelRoles (excluding `web`)
  const roleRefs = new Set();
  const roleProviders = new Set();
  for (const [role, val] of Object.entries(roles)) {
    if (role === 'web') continue;
    const { model } = stripThinkingSuffix(val);
    if (model && model.includes('/')) {
      const prov = model.split('/')[0];
      if (prov !== 'web') {
        llmAuthProviders.add(prov);
        roleProviders.add(prov);
        roleRefs.add(model);
      }
    }
  }

  const defaultRoleModel = stripThinkingSuffix(roles.default || '').model;
  const defaultProvider =
    defaultRoleModel && defaultRoleModel.includes('/') ? defaultRoleModel.split('/')[0] : null;

  const cachedMap = readCachedProviderModels(ompAgentDir, llmAuthProviders);
  const providers = [];

  // Neutral ordering: modelRoles.default provider, other modelRoles providers, then alphabetical
  const orderedNames = [...new Set([...llmAuthProviders, ...Object.keys(customProviders)])].sort((a, b) => {
    const rank = (n) => (n === defaultProvider ? 0 : roleProviders.has(n) ? 1 : 2);
    const d = rank(a) - rank(b);
    return d !== 0 ? d : a.localeCompare(b);
  });

  for (const prov of orderedNames) {
    const modelMap = new Map();
    for (const m of cachedMap.get(prov) || []) {
      modelMap.set(m.id, { ...m, fullId: `${prov}/${m.id}`, provider: prov });
    }
    for (const m of customProviders[prov]?.models || []) {
      if (!modelMap.has(m.id)) {
        modelMap.set(m.id, { ...m, fullId: `${prov}/${m.id}`, provider: prov });
      }
    }
    // Ensure any model explicitly referenced in config.yml modelRoles is present
    for (const full of roleRefs) {
      if (full.startsWith(`${prov}/`)) {
        const id = full.slice(prov.length + 1);
        if (!modelMap.has(id)) {
          modelMap.set(id, { id, name: id, fullId: full, provider: prov, reasoning: true, contextWindow: null });
        }
      }
    }

    const models = [...modelMap.values()].sort((a, b) => {
      const rank = (m) => (m.fullId === defaultRoleModel ? 0 : roleRefs.has(m.fullId) ? 1 : 2);
      const d = rank(a) - rank(b);
      return d !== 0 ? d : a.id.localeCompare(b.id);
    });

    if (models.length > 0) {
      const sources = [];
      if (authProviders.has(prov)) sources.push('agent.db');
      if (envProviders.has(prov)) sources.push('env');
      if (customProviders[prov]) sources.push('models.yml');
      if (roleProviders.has(prov)) sources.push('config.yml');
      providers.push({
        id: prov,
        authenticated: authProviders.has(prov) || envProviders.has(prov) || Boolean(customProviders[prov]),
        sources,
        models,
      });
    }
  }

  const defaultRoleParsed = stripThinkingSuffix(roles.default || '');
  const smolRoleParsed = stripThinkingSuffix(roles.smol || '');

  return {
    ompAgentDir,
    roles,
    defaultRoleModel: defaultRoleParsed.model,
    defaultRoleThinking: defaultRoleParsed.thinking,
    smolRoleModel: smolRoleParsed.model,
    providers,
    secrets,
  };
}

export function sanitizeError(text, secrets = []) {
  let out = String(text ?? '');
  if (!out) return '';
  for (const sec of secrets) {
    if (typeof sec === 'string' && sec.length >= 8) {
      out = out.split(sec).join('[REDACTED]');
    }
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]{12,}/gi, 'Bearer [REDACTED]');
  out = out.replace(/(sk-[A-Za-z0-9_-]{12,})/g, '[REDACTED]');
  return out;
}
