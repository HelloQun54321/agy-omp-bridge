// Tern discovery + resume launch helpers with system clipboard fallback.
// Zero-runtime-dependency: Node.js built-in modules only.

import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync as fsExistsSync } from 'node:fs';
import { homedir as osHomedir } from 'node:os';
import path from 'node:path';

const MAX_CLIPBOARD_BYTES = 1024 * 1024;
const PATH_PROBE_TIMEOUT_MS = 2000;
const REGISTRY_PROBE_TIMEOUT_MS = 2500;
const TAB_TIMEOUT_MS = 3000;
const CLIPBOARD_TIMEOUT_MS = 3000;
const WINDOW_CONFIRM_MS = 150;

const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

const REGISTRY_UNINSTALL_ROOTS = [
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];

const REGISTRY_PROBE_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  `$roots = @(${REGISTRY_UNINSTALL_ROOTS.map((r) => `'${r}'`).join(', ')})`,
  'foreach ($root in $roots) {',
  '  if (-not (Test-Path $root)) { continue }',
  '  Get-ChildItem $root -ErrorAction SilentlyContinue | ForEach-Object {',
  '    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue',
  "    if ($p.DisplayName -eq 'Tern' -and $p.InstallLocation) { Write-Output $p.InstallLocation }",
  '  }',
  '}',
].join('\n');

const POWERSHELL_CLIPBOARD_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-STA',
  '-Command',
  '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())',
];

let cacheReady = false;
let cachedTernBin = null;

export function resetTernBinCache() {
  cacheReady = false;
  cachedTernBin = null;
}

export function isValidSessionId(id) {
  return typeof id === 'string' && SESSION_ID_RE.test(id);
}

export function buildTernResumePlan({ cwd, sessionId }) {
  return {
    command: `omp --resume ${sessionId}`,
    tabArgs: ['new', 'tab', '--cwd', cwd, '--', 'omp', '--resume', sessionId],
    windowArgs: ['--dir', cwd, `--exec=omp --resume ${sessionId}`],
  };
}

function windowsPairFromDir(dir, existsSyncFn, pathMod) {
  const exe = pathMod.join(dir, 'tern.exe');
  const com = pathMod.join(dir, 'tern.com');
  const hasExe = existsSyncFn(exe);
  const hasCom = existsSyncFn(com);
  if (hasExe) return { guiBin: exe, cliBin: hasCom ? com : exe };
  if (hasCom) return { guiBin: com, cliBin: com };
  return null;
}

function windowsPairFromFile(file, existsSyncFn, pathMod) {
  const base = pathMod.basename(file).toLowerCase();
  const dir = pathMod.dirname(file);
  if (base === 'tern.com') {
    const exe = pathMod.join(dir, 'tern.exe');
    if (existsSyncFn(exe)) return { guiBin: exe, cliBin: file };
    return { guiBin: file, cliBin: file };
  }
  if (base === 'tern.exe') {
    const com = pathMod.join(dir, 'tern.com');
    return { guiBin: file, cliBin: existsSyncFn(com) ? com : file };
  }
  return { guiBin: file, cliBin: file };
}

function runProbe(execFileSyncFn, cmd, args, timeout) {
  try {
    const out = execFileSyncFn(cmd, args, {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out == null ? '' : String(out);
  } catch {
    return '';
  }
}

function splitLines(out) {
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function locateViaWindowsPath({ execFileSyncFn, existsSyncFn, pathMod }) {
  const probe = (name) => splitLines(runProbe(execFileSyncFn, 'where.exe', [name], PATH_PROBE_TIMEOUT_MS));

  const exeLines = probe('tern.exe');
  for (const line of exeLines) {
    if (!existsSyncFn(line)) continue;
    const file = pathMod.resolve(line);
    return windowsPairFromFile(file, existsSyncFn, pathMod);
  }

  const comLines = probe('tern.com');
  for (const line of comLines) {
    if (!existsSyncFn(line)) continue;
    const file = pathMod.resolve(line);
    return windowsPairFromFile(file, existsSyncFn, pathMod);
  }

  const bareLines = probe('tern');
  for (const line of bareLines) {
    if (!existsSyncFn(line)) continue;
    return windowsPairFromFile(pathMod.resolve(line), existsSyncFn, pathMod);
  }

  return null;
}

function locateViaPosixPath({ execFileSyncFn, existsSyncFn, pathMod }) {
  const lines = splitLines(runProbe(execFileSyncFn, 'which', ['tern'], PATH_PROBE_TIMEOUT_MS));
  for (const line of lines) {
    if (existsSyncFn(line)) {
      const resolved = pathMod.resolve(line);
      return { guiBin: resolved, cliBin: resolved };
    }
  }
  return null;
}

function locateViaWindowsRegistry({ execFileSyncFn, existsSyncFn, pathMod }) {
  const out = runProbe(
    execFileSyncFn,
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', REGISTRY_PROBE_SCRIPT],
    REGISTRY_PROBE_TIMEOUT_MS,
  );
  const lines = splitLines(out).map((s) => s.replace(/^"+|"+$/g, ''));
  for (const loc of lines) {
    if (!loc) continue;
    if (/\.(?:exe|com)$/i.test(loc)) {
      if (!existsSyncFn(loc)) continue;
      return windowsPairFromFile(pathMod.resolve(loc), existsSyncFn, pathMod);
    }
    const paired = windowsPairFromDir(loc, existsSyncFn, pathMod);
    if (paired) return paired;
  }
  return null;
}

function locateCommonDirs({ platform, env, existsSyncFn, homedirFn, pathMod }) {
  if (platform === 'win32') {
    const dirs = [];
    const localAppData =
      typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()
        ? env.LOCALAPPDATA.trim()
        : pathMod.join(homedirFn(), 'AppData', 'Local');
    if (localAppData) {
      dirs.push(pathMod.join(localAppData, 'Programs', 'Tern'));
      dirs.push(pathMod.join(localAppData, 'Tern'));
    }
    if (typeof env.ProgramFiles === 'string' && env.ProgramFiles.trim()) {
      dirs.push(pathMod.join(env.ProgramFiles.trim(), 'Tern'));
    }
    for (const dir of dirs) {
      const paired = windowsPairFromDir(dir, existsSyncFn, pathMod);
      if (paired) return paired;
    }
    return null;
  }

  if (platform === 'darwin') {
    const candidates = [
      '/Applications/Tern.app/Contents/MacOS/tern',
      pathMod.join(homedirFn(), 'Applications', 'Tern.app', 'Contents', 'MacOS', 'tern'),
    ];
    for (const p of candidates) {
      if (existsSyncFn(p)) return { guiBin: p, cliBin: p };
    }
    return null;
  }

  const candidates = [
    pathMod.join(homedirFn(), '.local', 'bin', 'tern'),
    '/usr/local/bin/tern',
    '/usr/bin/tern',
  ];
  for (const p of candidates) {
    if (existsSyncFn(p)) return { guiBin: p, cliBin: p };
  }
  return null;
}

export function resolveTernBin(opts = {}) {
  const injected = ['platform', 'env', 'existsSync', 'execFileSync', 'homedir'].some((k) =>
    Object.prototype.hasOwnProperty.call(opts, k),
  );
  const useCache = opts.cache === true || (opts.cache !== false && !injected);
  if (useCache && cacheReady) {
    return cachedTernBin ? { ...cachedTernBin } : null;
  }

  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const existsSyncFn = opts.existsSync ?? fsExistsSync;
  const execFileSyncFn = opts.execFileSync ?? execFileSync;
  const homedirFn = opts.homedir ?? osHomedir;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;

  let result = null;
  try {
    // (a) Explicit TERN_BIN override
    const envBin = typeof env.TERN_BIN === 'string' ? env.TERN_BIN.trim() : '';
    if (envBin && existsSyncFn(envBin)) {
      if (platform === 'win32') {
        result = windowsPairFromFile(pathMod.resolve(envBin), existsSyncFn, pathMod);
      } else {
        const resolved = pathMod.resolve(envBin);
        result = { guiBin: resolved, cliBin: resolved };
      }
    }

    // (b) PATH probe
    if (!result) {
      result =
        platform === 'win32'
          ? locateViaWindowsPath({ execFileSyncFn, existsSyncFn, pathMod })
          : locateViaPosixPath({ execFileSyncFn, existsSyncFn, pathMod });
    }

    // (c) Windows uninstall registry probe
    if (!result && platform === 'win32') {
      result = locateViaWindowsRegistry({ execFileSyncFn, existsSyncFn, pathMod });
    }

    // (d) Common install locations
    if (!result) {
      result = locateCommonDirs({ platform, env, existsSyncFn, homedirFn, pathMod });
    }
  } catch {
    result = null;
  }

  if (useCache) {
    cachedTernBin = result;
    cacheReady = true;
  }
  return result ? { ...result } : null;
}

function runClipboardCommand(spawnFn, cmd, args, text, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnFn(cmd, args, {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err) });
      return;
    }

    if (!child || typeof child !== 'object' || typeof child.on !== 'function') {
      resolve({ ok: false, error: `failed to spawn ${cmd}` });
      return;
    }

    let settled = false;
    let timedOut = false;
    let stderr = '';
    let timer = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const errText = (fallback) => {
      const s = stderr.trim();
      return s ? `${fallback}: ${s}` : fallback;
    };

    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 8192) stderr += String(chunk);
      });
    }

    child.on('error', (err) => {
      finish({ ok: false, error: errText(err?.message || String(err) || `failed to spawn ${cmd}`) });
    });

    child.on('close', (code, signal) => {
      if (timedOut) {
        finish({ ok: false, error: `${cmd} timed out after ${timeoutMs}ms` });
      } else if (code === 0) {
        finish({ ok: true });
      } else {
        finish({
          ok: false,
          error: errText(signal ? `${cmd} terminated by ${signal}` : `${cmd} exited with code ${code}`),
        });
      }
    });

    timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill?.('SIGKILL');
      } catch {
        /* ignore kill errors */
      }
      finish({ ok: false, error: `${cmd} timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    if (!child.stdin || typeof child.stdin.end !== 'function') {
      finish({ ok: false, error: `${cmd} stdin unavailable` });
      return;
    }
    if (typeof child.stdin.on === 'function') {
      child.stdin.on('error', () => {
        /* EPIPE when the command exits early is reported via close/error */
      });
    }
    try {
      child.stdin.end(Buffer.from(text, 'utf8'));
    } catch (err) {
      finish({ ok: false, error: errText(err?.message || String(err)) });
    }
  });
}

export async function writeSystemClipboard(text, opts = {}) {
  if (typeof text !== 'string' || text.length === 0) {
    return { ok: false, error: 'clipboard text must be a non-empty string' };
  }
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_CLIPBOARD_BYTES) {
    return { ok: false, error: `clipboard text too large (${bytes} bytes > ${MAX_CLIPBOARD_BYTES})` };
  }

  const platform = opts.platform ?? process.platform;
  const spawnFn = opts.spawn ?? spawn;
  const timeoutMs =
    Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : CLIPBOARD_TIMEOUT_MS;

  let plans;
  if (platform === 'win32') {
    plans = [{ cmd: 'powershell.exe', args: POWERSHELL_CLIPBOARD_ARGS }];
  } else if (platform === 'darwin') {
    plans = [{ cmd: 'pbcopy', args: [] }];
  } else if (platform === 'linux') {
    plans = [
      { cmd: 'wl-copy', args: [] },
      { cmd: 'xclip', args: ['-selection', 'clipboard'] },
      { cmd: 'xsel', args: ['--clipboard', '--input'] },
    ];
  } else {
    return { ok: false, error: `unsupported platform for clipboard: ${platform}` };
  }

  let lastError = null;
  for (const plan of plans) {
    const res = await runClipboardCommand(spawnFn, plan.cmd, plan.args, text, timeoutMs);
    if (res.ok) return { ok: true };
    lastError = res.error || `${plan.cmd} failed`;
  }
  return { ok: false, error: lastError || 'no clipboard command available' };
}

function defaultRunTab(bin, args, options = {}) {
  return new Promise((resolve) => {
    const timeout = Number.isFinite(options.timeout) && options.timeout > 0 ? options.timeout : TAB_TIMEOUT_MS;
    try {
      execFile(
        bin,
        args,
        {
          cwd: options.cwd,
          timeout,
          windowsHide: true,
          shell: false,
          encoding: 'utf8',
          maxBuffer: 1024 * 1024,
        },
        (err) => {
          if (!err) {
            resolve({ ok: true, exitCode: 0 });
            return;
          }
          if (typeof err.code === 'number') {
            resolve({ ok: false, exitCode: err.code, error: err.message || String(err) });
            return;
          }
          if (err.killed || err.code === 'ETIMEDOUT') {
            resolve({ ok: false, exitCode: null, error: `tab command timed out after ${timeout}ms` });
            return;
          }
          resolve({ ok: false, exitCode: null, error: err.message || String(err) });
        },
      );
    } catch (err) {
      resolve({ ok: false, exitCode: null, error: err?.message || String(err) });
    }
  });
}

function tabSucceeded(res) {
  if (typeof res === 'number') return res === 0;
  if (!res || typeof res !== 'object') return false;
  if (typeof res.exitCode === 'number') return res.exitCode === 0;
  if (typeof res.code === 'number') return res.code === 0;
  return res.ok === true;
}

function spawnWindowAndConfirm(spawnWindowFn, bin, args, options, confirmMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnWindowFn(bin, args, options);
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err) });
      return;
    }
    if (!child || typeof child !== 'object' || typeof child.on !== 'function') {
      resolve({ ok: false, error: 'spawnWindow did not return a process' });
      return;
    }

    let settled = false;
    let timer = null;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const onError = (err) => {
      finish({ ok: false, error: err?.message || String(err) || 'failed to spawn Tern window' });
    };
    if (typeof child.once === 'function') child.once('error', onError);
    else child.on('error', onError);

    timer = setTimeout(() => {
      if (settled) return;
      if (typeof child.unref === 'function') {
        try {
          child.unref();
        } catch {
          /* ignore unref errors */
        }
      }
      finish({ ok: true });
    }, confirmMs);
  });
}

export async function launchTernResume({ cwd, sessionId } = {}, opts = {}) {
  if (!isValidSessionId(sessionId)) {
    return { opened: false, copied: false, reason: 'invalid_session_id', command: '' };
  }

  const existsSyncFn = opts.existsSync ?? fsExistsSync;
  const homedirFn = opts.homedir ?? osHomedir;
  const resolveBinFn = opts.resolveTernBin ?? resolveTernBin;
  const runTabFn = opts.runTab ?? defaultRunTab;
  const spawnWindowFn = opts.spawnWindow ?? ((bin, args, options) => spawn(bin, args, options));
  const writeClipboardFn = opts.writeClipboard ?? writeSystemClipboard;
  const windowConfirmMs =
    Number.isFinite(opts.windowConfirmMs) && opts.windowConfirmMs >= 0
      ? opts.windowConfirmMs
      : WINDOW_CONFIRM_MS;

  const rawCwd = typeof cwd === 'string' ? cwd.trim() : '';
  let resolvedCwd;
  try {
    resolvedCwd = rawCwd && existsSyncFn(rawCwd) ? path.resolve(rawCwd) : homedirFn();
  } catch {
    resolvedCwd = homedirFn();
  }

  const { command, tabArgs, windowArgs } = buildTernResumePlan({ cwd: resolvedCwd, sessionId });

  const copyFallback = async () => {
    try {
      const res = await writeClipboardFn(command);
      return typeof res === 'boolean' ? res : Boolean(res?.ok);
    } catch {
      return false;
    }
  };

  let tern = null;
  try {
    tern = await resolveBinFn();
  } catch {
    tern = null;
  }
  if (!tern || !(tern.guiBin || tern.cliBin)) {
    const copied = await copyFallback();
    return {
      opened: false,
      copied,
      reason: 'tern_not_found',
      command,
      session_id: sessionId,
      cwd: resolvedCwd,
    };
  }

  const guiBin = tern.guiBin || tern.cliBin;
  const cliBin = tern.cliBin || tern.guiBin;

  let tabError = null;
  try {
    const tabRes = await runTabFn(cliBin, tabArgs, {
      cwd: resolvedCwd,
      timeout: TAB_TIMEOUT_MS,
      windowsHide: true,
      shell: false,
    });
    if (tabSucceeded(tabRes)) {
      return {
        opened: true,
        mode: 'tab',
        cwd: resolvedCwd,
        session_id: sessionId,
        command,
      };
    }
    tabError = tabRes?.error || null;
  } catch (err) {
    tabError = err?.message || String(err);
  }

  let windowError = null;
  try {
    const winRes = await spawnWindowAndConfirm(
      spawnWindowFn,
      guiBin,
      windowArgs,
      { cwd: resolvedCwd, detached: true, stdio: 'ignore', windowsHide: true },
      windowConfirmMs,
    );
    if (winRes.ok) {
      return {
        opened: true,
        mode: 'window',
        cwd: resolvedCwd,
        session_id: sessionId,
        command,
      };
    }
    windowError = winRes.error;
  } catch (err) {
    windowError = err?.message || String(err);
  }

  const copied = await copyFallback();
  return {
    opened: false,
    copied,
    reason: 'launch_failed',
    error: windowError || tabError || 'failed to launch Tern',
    command,
    session_id: sessionId,
    cwd: resolvedCwd,
  };
}
