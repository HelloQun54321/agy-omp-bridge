// Shared constants for agy-omp-bridge.

import { homedir } from 'node:os';
import path from 'node:path';

export const SERVER_VERSION = '0.1.0';
export const PLUGIN_DIR_NAME = 'agy-omp-bridge';
export const DEFAULT_MCP_SERVER_KEY = 'omp-bridge';

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export const PERMISSION_MODES = ['read-only', 'workspace-write', 'full'];

// Verified against `omp v19.8.6` always-available built-in tool list (compatible with --no-tools).
export const READ_ONLY_TOOLS = 'read,glob,grep,find,web_search';
export const WORKSPACE_WRITE_TOOLS = 'read,glob,grep,find,edit,write,bash,todo,web_search';

export const DEFAULT_MAX_CONCURRENT = 4;
export const HARD_CAP_CONCURRENT = 8;

export const MIN_TIMEOUT = 10;
export const MAX_TIMEOUT = 1800;
export const DEFAULT_TIMEOUT = 900;

export const MIN_STARTUP_TIMEOUT = 10;
export const MAX_STARTUP_TIMEOUT = 600;
export const DEFAULT_STARTUP_TIMEOUT = 120;

export const MIN_IDLE_TIMEOUT = 30;
export const MAX_IDLE_TIMEOUT = 3600;
export const DEFAULT_IDLE_TIMEOUT = 300;
export const HIGH_EFFORT_MIN_IDLE_TIMEOUT = 900;

export function getOmpAgentDir() {
  if (process.env.OMP_AGENT_DIR && process.env.OMP_AGENT_DIR.trim()) {
    return path.resolve(process.env.OMP_AGENT_DIR.trim());
  }
  return path.join(homedir(), '.omp', 'agent');
}

export function getGeminiConfigDir() {
  return process.env.AGY_CONFIG_DIR || path.join(homedir(), '.gemini', 'config');
}

export function getPluginInstallDir() {
  return path.join(getGeminiConfigDir(), 'plugins', PLUGIN_DIR_NAME);
}
