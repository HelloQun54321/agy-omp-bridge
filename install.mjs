#!/usr/bin/env node
// Install agy-omp-bridge into ~/.gemini/config/plugins/agy-omp-bridge (zero runtime node_modules).

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_MCP_SERVER_KEY, getOmpAgentDir, getPluginInstallDir, PLUGIN_DIR_NAME } from './lib/constants.mjs';
import { getOmpBinInfo } from './lib/omp-bin.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_HTML = path.join(HERE, 'ui', 'panel.html');

if (!existsSync(UI_HTML)) {
  console.error('ui/panel.html not found. Run `npm run build:ui` before `npm run setup`.');
  process.exit(1);
}

const bin = getOmpBinInfo({ refresh: true });
if (!bin.ok) {
  console.error(`Warning: ${bin.error}`);
}

const installDir = getPluginInstallDir();
mkdirSync(installDir, { recursive: true });

// Clean previous runtime files inside plugin dir before copying fresh build
for (const rel of ['omp-mcp.mjs', 'wait-run.mjs', 'plugin.json', 'README.md', 'lib', 'ui', 'assets']) {
  const target = path.join(installDir, rel);
  if (existsSync(target)) {
    try {
      rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (err) {
      if (err?.code !== 'EPERM' && err?.code !== 'EBUSY') throw err;
    }
  }
  const src = path.join(HERE, rel);
  if (existsSync(src)) cpSync(src, target, { recursive: true, force: true });
}

const mcpConfig = {
  mcpServers: {
    [DEFAULT_MCP_SERVER_KEY]: {
      command: process.execPath,
      args: ['${PLUGIN_ROOT}/omp-mcp.mjs'],
      env: {
        OMP_BRIDGE_MCP_NAME: `${PLUGIN_DIR_NAME}_${DEFAULT_MCP_SERVER_KEY}`,
        ...(bin.binPath ? { OMP_BIN: bin.binPath } : {}),
        OMP_AGENT_DIR: getOmpAgentDir(),
      },
      timeoutSeconds: 1860,
      cwd: '${PLUGIN_ROOT}',
    },
  },
};

writeFileSync(path.join(installDir, 'mcp_config.json'), JSON.stringify(mcpConfig, null, 2) + '\n', 'utf8');

console.log(`Installed ${PLUGIN_DIR_NAME} -> ${installDir}`);
console.log(`  node: ${process.execPath}`);
console.log(`  omp:  ${bin.ok ? `${bin.binPath} (v${bin.version || '?'})` : 'not detected'}`);
console.log('Restart Antigravity (or refresh Installed Plugins) to load "OMP Bridge".');
