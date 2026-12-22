// Persistent settings (~/.omp/agent/agy-omp-bridge.json) merged with env defaults.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_IDLE_TIMEOUT,
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_STARTUP_TIMEOUT,
  DEFAULT_TIMEOUT,
  getOmpAgentDir,
  MAX_IDLE_TIMEOUT,
  MAX_STARTUP_TIMEOUT,
  MAX_TIMEOUT,
  MIN_IDLE_TIMEOUT,
  MIN_STARTUP_TIMEOUT,
  MIN_TIMEOUT,
  PERMISSION_MODES,
  THINKING_LEVELS,
} from './constants.mjs';

export function getSettingsPath(ompAgentDir = getOmpAgentDir()) {
  if (process.env.OMP_BRIDGE_SETTINGS && process.env.OMP_BRIDGE_SETTINGS.trim()) {
    return path.resolve(process.env.OMP_BRIDGE_SETTINGS.trim());
  }
  return path.join(ompAgentDir, 'agy-omp-bridge.json');
}

export function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.round(n);
}

function parseBoolEnv(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const v = String(value).trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  return fallback;
}

function parseOptionalTimeout(rawValue, fallback, min, max) {
  if (rawValue === undefined || rawValue === null || rawValue === '') return fallback;
  const n = Number(rawValue);
  if (!Number.isFinite(n)) return fallback;
  if (n === 0) return 0;
  return clampInt(n, fallback, min, max);
}

export function getEnvDefaults() {
  const defaultModel = process.env.OMP_BRIDGE_MODEL?.trim() || null;
  const rawThinking = process.env.OMP_BRIDGE_THINKING?.trim();
  const defaultThinking = rawThinking && THINKING_LEVELS.includes(rawThinking) ? rawThinking : 'high';
  const rawPerm = process.env.OMP_BRIDGE_PERMISSION_MODE?.trim();
  const defaultPermissionMode = PERMISSION_MODES.includes(rawPerm) ? rawPerm : 'read-only';

  return {
    defaultModel,
    defaultThinking,
    defaultPermissionMode,
    maxConcurrent: parsePositiveInt(process.env.OMP_BRIDGE_MAX_CONCURRENT, DEFAULT_MAX_CONCURRENT),
    defaultTimeout: clampInt(process.env.OMP_BRIDGE_TIMEOUT, DEFAULT_TIMEOUT, MIN_TIMEOUT, MAX_TIMEOUT),
    startupTimeout: parseOptionalTimeout(
      process.env.OMP_BRIDGE_STARTUP_TIMEOUT,
      DEFAULT_STARTUP_TIMEOUT,
      MIN_STARTUP_TIMEOUT,
      MAX_STARTUP_TIMEOUT
    ),
    idleTimeout: parseOptionalTimeout(
      process.env.OMP_BRIDGE_IDLE_TIMEOUT,
      DEFAULT_IDLE_TIMEOUT,
      MIN_IDLE_TIMEOUT,
      MAX_IDLE_TIMEOUT
    ),
    enableExtensions: parseBoolEnv(process.env.OMP_BRIDGE_EXTENSIONS, false),
    enableSkills: parseBoolEnv(process.env.OMP_BRIDGE_SKILLS, true),
    enableRules: parseBoolEnv(process.env.OMP_BRIDGE_RULES, true),
    allowCallerOverride: parseBoolEnv(process.env.OMP_BRIDGE_ALLOW_CALLER_OVERRIDE, false),
    autoTitle: parseBoolEnv(process.env.OMP_BRIDGE_AUTO_TITLE, true),
    titleModel: process.env.OMP_BRIDGE_TITLE_MODEL?.trim() || '',
  };
}

export function readUserSettings(settingsPath = getSettingsPath()) {
  if (!existsSync(settingsPath)) return {};
  try {
    const raw = JSON.parse(readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    if (typeof raw.defaultModel === 'string' && raw.defaultModel.trim()) {
      out.defaultModel = raw.defaultModel.trim();
    }
    if (typeof raw.defaultThinking === 'string' && THINKING_LEVELS.includes(raw.defaultThinking.trim())) {
      out.defaultThinking = raw.defaultThinking.trim();
    }
    if (typeof raw.defaultPermissionMode === 'string' && PERMISSION_MODES.includes(raw.defaultPermissionMode.trim())) {
      out.defaultPermissionMode = raw.defaultPermissionMode.trim();
    }
    if (typeof raw.maxConcurrent === 'number' && Number.isFinite(raw.maxConcurrent) && raw.maxConcurrent >= 1) {
      out.maxConcurrent = Math.round(raw.maxConcurrent);
    }
    if (typeof raw.defaultTimeout === 'number' && Number.isFinite(raw.defaultTimeout)) {
      out.defaultTimeout = clampInt(raw.defaultTimeout, DEFAULT_TIMEOUT, MIN_TIMEOUT, MAX_TIMEOUT);
    }
    if (typeof raw.startupTimeout === 'number' && Number.isFinite(raw.startupTimeout)) {
      out.startupTimeout = parseOptionalTimeout(raw.startupTimeout, DEFAULT_STARTUP_TIMEOUT, MIN_STARTUP_TIMEOUT, MAX_STARTUP_TIMEOUT);
    }
    if (typeof raw.idleTimeout === 'number' && Number.isFinite(raw.idleTimeout)) {
      out.idleTimeout = parseOptionalTimeout(raw.idleTimeout, DEFAULT_IDLE_TIMEOUT, MIN_IDLE_TIMEOUT, MAX_IDLE_TIMEOUT);
    }
    if (typeof raw.enableExtensions === 'boolean') out.enableExtensions = raw.enableExtensions;
    if (typeof raw.enableSkills === 'boolean') out.enableSkills = raw.enableSkills;
    if (typeof raw.enableRules === 'boolean') out.enableRules = raw.enableRules;
    if (typeof raw.allowCallerOverride === 'boolean') out.allowCallerOverride = raw.allowCallerOverride;
    if (typeof raw.autoTitle === 'boolean') out.autoTitle = raw.autoTitle;
    if (typeof raw.titleModel === 'string' && raw.titleModel.trim()) {
      out.titleModel = raw.titleModel.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveEffectiveSettings(ompAgentDir = getOmpAgentDir()) {
  const settingsPath = getSettingsPath(ompAgentDir);
  const envDefaults = getEnvDefaults();
  const overrides = readUserSettings(settingsPath);
  const effective = {
    defaultModel: overrides.defaultModel !== undefined ? overrides.defaultModel : envDefaults.defaultModel,
    defaultThinking: overrides.defaultThinking ?? envDefaults.defaultThinking,
    defaultPermissionMode: overrides.defaultPermissionMode ?? envDefaults.defaultPermissionMode,
    maxConcurrent: overrides.maxConcurrent ?? envDefaults.maxConcurrent,
    defaultTimeout: overrides.defaultTimeout ?? envDefaults.defaultTimeout,
    startupTimeout: overrides.startupTimeout !== undefined ? overrides.startupTimeout : envDefaults.startupTimeout,
    idleTimeout: overrides.idleTimeout !== undefined ? overrides.idleTimeout : envDefaults.idleTimeout,
    enableExtensions: overrides.enableExtensions !== undefined ? overrides.enableExtensions : envDefaults.enableExtensions,
    enableSkills: overrides.enableSkills !== undefined ? overrides.enableSkills : envDefaults.enableSkills,
    enableRules: overrides.enableRules !== undefined ? overrides.enableRules : envDefaults.enableRules,
    allowCallerOverride:
      overrides.allowCallerOverride !== undefined ? overrides.allowCallerOverride : envDefaults.allowCallerOverride,
    autoTitle: overrides.autoTitle !== undefined ? overrides.autoTitle : envDefaults.autoTitle,
    titleModel: overrides.titleModel !== undefined ? overrides.titleModel : envDefaults.titleModel,
  };
  return { settingsPath, overrides, effective, envDefaults };
}

export function writeUserSettings(patch, ompAgentDir = getOmpAgentDir()) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Settings payload must be an object.');
  }
  const settingsPath = getSettingsPath(ompAgentDir);
  const next = { ...readUserSettings(settingsPath) };

  if ('defaultModel' in patch) {
    if (patch.defaultModel === null || patch.defaultModel === '') delete next.defaultModel;
    else if (typeof patch.defaultModel === 'string') next.defaultModel = patch.defaultModel.trim();
    else throw new Error('defaultModel must be a string or null.');
  }
  if ('defaultThinking' in patch) {
    if (patch.defaultThinking === null || patch.defaultThinking === '') delete next.defaultThinking;
    else if (THINKING_LEVELS.includes(String(patch.defaultThinking).trim())) {
      next.defaultThinking = String(patch.defaultThinking).trim();
    } else throw new Error(`defaultThinking must be one of: ${THINKING_LEVELS.join(', ')}`);
  }
  if ('defaultPermissionMode' in patch) {
    if (patch.defaultPermissionMode === null || patch.defaultPermissionMode === '') delete next.defaultPermissionMode;
    else if (PERMISSION_MODES.includes(String(patch.defaultPermissionMode).trim())) {
      next.defaultPermissionMode = String(patch.defaultPermissionMode).trim();
    } else throw new Error(`defaultPermissionMode must be one of: ${PERMISSION_MODES.join(', ')}`);
  }
  if ('maxConcurrent' in patch) {
    if (patch.maxConcurrent === null || patch.maxConcurrent === '') delete next.maxConcurrent;
    else {
      const n = Number(patch.maxConcurrent);
      if (!Number.isFinite(n) || n < 1) throw new Error('maxConcurrent must be an integer >= 1.');
      next.maxConcurrent = Math.round(n);
    }
  }
  if ('defaultTimeout' in patch) {
    if (patch.defaultTimeout === null || patch.defaultTimeout === '') delete next.defaultTimeout;
    else next.defaultTimeout = clampInt(patch.defaultTimeout, DEFAULT_TIMEOUT, MIN_TIMEOUT, MAX_TIMEOUT);
  }
  if ('startupTimeout' in patch) {
    if (patch.startupTimeout === null || patch.startupTimeout === '') delete next.startupTimeout;
    else next.startupTimeout = parseOptionalTimeout(patch.startupTimeout, DEFAULT_STARTUP_TIMEOUT, MIN_STARTUP_TIMEOUT, MAX_STARTUP_TIMEOUT);
  }
  if ('idleTimeout' in patch) {
    if (patch.idleTimeout === null || patch.idleTimeout === '') delete next.idleTimeout;
    else next.idleTimeout = parseOptionalTimeout(patch.idleTimeout, DEFAULT_IDLE_TIMEOUT, MIN_IDLE_TIMEOUT, MAX_IDLE_TIMEOUT);
  }
  if ('titleModel' in patch) {
    if (
      patch.titleModel === null ||
      (typeof patch.titleModel === 'string' && patch.titleModel.trim() === '')
    ) {
      delete next.titleModel;
    } else if (typeof patch.titleModel === 'string') {
      next.titleModel = patch.titleModel.trim();
    } else {
      throw new Error('titleModel must be a string or null.');
    }
  }
  for (const key of ['enableExtensions', 'enableSkills', 'enableRules', 'allowCallerOverride', 'autoTitle']) {
    if (key in patch) {
      if (patch[key] === null) delete next[key];
      else next[key] = Boolean(patch[key]);
    }
  }

  mkdirSync(path.dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return resolveEffectiveSettings(ompAgentDir);
}

export function resetUserSettings(ompAgentDir = getOmpAgentDir()) {
  const settingsPath = getSettingsPath(ompAgentDir);
  if (existsSync(settingsPath)) rmSync(settingsPath, { force: true });
  return resolveEffectiveSettings(ompAgentDir);
}
