#!/usr/bin/env node
// Uninstall agy-omp-bridge from ~/.gemini/config/plugins/agy-omp-bridge.

import { existsSync, rmSync } from 'node:fs';
import { getPluginInstallDir, PLUGIN_DIR_NAME } from './lib/constants.mjs';

const installDir = getPluginInstallDir();
if (!existsSync(installDir)) {
  console.log(`${PLUGIN_DIR_NAME} is not installed at ${installDir}`);
  process.exit(0);
}

rmSync(installDir, { recursive: true, force: true });
console.log(`Removed ${installDir}`);
