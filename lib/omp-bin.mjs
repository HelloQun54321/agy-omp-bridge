// Locate local oh-my-pi (`omp`) executable and inspect version.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

let cachedInfo = null;
let cachedAt = 0;
const CACHE_TTL_MS = 30_000;

function candidatePaths() {
  const list = [];
  if (process.env.OMP_BIN && process.env.OMP_BIN.trim()) {
    list.push(process.env.OMP_BIN.trim());
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming');
    list.push(path.join(localAppData, 'Tern', 'omp', 'omp.exe'));
    list.push(path.join(homedir(), '.local', 'bin', 'omp.exe'));
    list.push(path.join(homedir(), '.bun', 'bin', 'omp.exe'));
    list.push(path.join(appData, 'npm', 'omp.cmd'));
  } else {
    list.push(path.join(homedir(), '.local', 'bin', 'omp'));
    list.push(path.join(homedir(), '.bun', 'bin', 'omp'));
    list.push('/opt/homebrew/bin/omp');
    list.push('/usr/local/bin/omp');
  }
  return list;
}

function locateViaPath() {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const out = execFileSync(cmd, ['omp'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const first = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && existsSync(s));
    return first || null;
  } catch {
    return null;
  }
}

export function resolveOmpBin() {
  for (const cand of candidatePaths()) {
    if (cand && existsSync(cand)) return path.resolve(cand);
  }
  return locateViaPath();
}

export function getOmpBinInfo({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && cachedInfo && now - cachedAt < CACHE_TTL_MS) {
    return cachedInfo;
  }
  const binPath = resolveOmpBin();
  if (!binPath) {
    cachedInfo = { ok: false, binPath: null, version: null, error: 'omp executable not found (set OMP_BIN or install omp).' };
    cachedAt = now;
    return cachedInfo;
  }

  let version = null;
  try {
    const out = execFileSync(binPath, ['--version'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const m = /v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/.exec(out);
    version = m ? m[0].replace(/^v/, '') : out.trim().split(/\r?\n/)[0] || null;
  } catch {
    try {
      const help = execFileSync(binPath, ['--help'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const m = /omp\s+v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/i.exec(help);
      if (m) version = m[1];
    } catch {
      /* keep version null */
    }
  }

  cachedInfo = { ok: true, binPath, version, error: null };
  cachedAt = now;
  return cachedInfo;
}
