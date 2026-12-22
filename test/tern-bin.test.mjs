import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';

import {
  buildTernResumePlan,
  isValidSessionId,
  launchTernResume,
  resetTernBinCache,
  resolveTernBin,
  writeSystemClipboard,
} from '../lib/tern-bin.mjs';

function makeFakeChild() {
  const child = new EventEmitter();
  child.unrefCalled = false;
  child.unref = () => {
    child.unrefCalled = true;
  };
  child.kill = () => {};
  return child;
}

function makeClipboardSpawn(handler) {
  const calls = [];
  const spawn = (cmd, args, options) => {
    const call = { cmd, args, options };
    calls.push(call);
    const outcome = typeof handler === 'function' ? handler(cmd, args, call) : handler;
    const { exitCode = 0, stderr = '', emitError = null, spawnError = null } = outcome || {};
    if (spawnError) throw spawnError;

    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = (data) => {
      call.stdin = data;
      setImmediate(() => {
        if (emitError) {
          child.emit('error', emitError);
          return;
        }
        if (stderr) child.stderr.emit('data', Buffer.from(stderr));
        child.emit('close', exitCode, null);
      });
    };
    child.kill = () => {};
    return child;
  };
  return { calls, spawn };
}

test('isValidSessionId: 接受合法字符并拦截注入字符', () => {
  assert.equal(isValidSessionId('abc'), true);
  assert.equal(isValidSessionId('session_123-4.5:6'), true);
  assert.equal(isValidSessionId('A'.repeat(128)), true);

  assert.equal(isValidSessionId(''), false);
  assert.equal(isValidSessionId('A'.repeat(129)), false);
  assert.equal(isValidSessionId('   '), false);
  assert.equal(isValidSessionId('abc def'), false);
  assert.equal(isValidSessionId('abc;rm -rf /'), false);
  assert.equal(isValidSessionId('abc\nomp'), false);
  assert.equal(isValidSessionId('abc\r'), false);
  assert.equal(isValidSessionId('abc`whoami`'), false);
  assert.equal(isValidSessionId('abc$(whoami)'), false);
  assert.equal(isValidSessionId('abc|def'), false);
  assert.equal(isValidSessionId('../etc/passwd'), false);
  assert.equal(isValidSessionId(null), false);
  assert.equal(isValidSessionId(123), false);
});

test('buildTernResumePlan: 生成命令、tab 参数与 window 参数', () => {
  const plan = buildTernResumePlan({ cwd: '/work/proj', sessionId: 'sess_1-2.3:4' });
  assert.deepEqual(plan, {
    command: 'omp --resume sess_1-2.3:4',
    tabArgs: ['new', 'tab', '--cwd', '/work/proj', '--', 'omp', '--resume', 'sess_1-2.3:4'],
    windowArgs: ['--dir', '/work/proj', '--exec=omp --resume sess_1-2.3:4'],
  });
});

test('resolveTernBin: TERN_BIN 覆盖优先于 PATH 与兜底', () => {
  resetTernBinCache();
  let probeCalls = 0;
  const bin = resolveTernBin({
    platform: 'linux',
    env: { TERN_BIN: '/custom/tern' },
    homedir: () => '/home/tester',
    existsSync: (p) => p === '/custom/tern',
    execFileSync: () => {
      probeCalls += 1;
      return '';
    },
  });
  assert.deepEqual(bin, { guiBin: '/custom/tern', cliBin: '/custom/tern' });
  assert.equal(probeCalls, 0);
});

test('resolveTernBin: Windows TERN_BIN 配对同目录 tern.com', () => {
  const exe = 'C:\\Tools\\Tern\\tern.exe';
  const com = 'C:\\Tools\\Tern\\tern.com';
  const bin = resolveTernBin({
    platform: 'win32',
    env: { TERN_BIN: exe },
    homedir: () => 'C:\\Users\\tester',
    existsSync: (p) => p === exe || p === com,
    execFileSync: () => '',
  });
  assert.deepEqual(bin, { guiBin: exe, cliBin: com });
});

test('resolveTernBin: Windows PATH 探测优先 tern.exe 并配对 tern.com', () => {
  const dir = 'C:\\ProgramData\\Tern';
  const exe = path.win32.join(dir, 'tern.exe');
  const com = path.win32.join(dir, 'tern.com');
  const whereCalls = [];
  const bin = resolveTernBin({
    platform: 'win32',
    env: {},
    homedir: () => 'C:\\Users\\tester',
    existsSync: (p) => p === exe || p === com,
    execFileSync: (cmd, args, options) => {
      whereCalls.push({ cmd, args, options });
      if (cmd === 'where.exe' && args[0] === 'tern.exe') return `${exe}\r\n`;
      if (cmd === 'where.exe') return '';
      return '';
    },
  });
  assert.deepEqual(bin, { guiBin: exe, cliBin: com });
  assert.ok(whereCalls.length >= 1);
  assert.ok(whereCalls.every((c) => c.options.windowsHide === true && c.options.timeout === 2000));
});

test('resolveTernBin: Windows 注册表卸载项 InstallLocation 兜底探测', () => {
  const installDir = 'D:\\Apps\\Tern\\';
  const exe = path.win32.join(installDir, 'tern.exe');
  const com = path.win32.join(installDir, 'tern.com');
  let regCall = null;
  const bin = resolveTernBin({
    platform: 'win32',
    env: {},
    homedir: () => 'C:\\Users\\tester',
    existsSync: (p) => p === exe || p === com,
    execFileSync: (cmd, args, options) => {
      if (cmd === 'where.exe') throw new Error('not found');
      if (cmd === 'powershell.exe') {
        regCall = { cmd, args, options };
        return `${installDir}\r\n`;
      }
      return '';
    },
  });
  assert.deepEqual(bin, { guiBin: exe, cliBin: com });
  assert.ok(regCall);
  assert.equal(regCall.options.windowsHide, true);
  assert.equal(regCall.options.timeout, 2500);
  assert.ok(regCall.args.includes('-Command'));
  const script = regCall.args[regCall.args.length - 1];
  assert.match(script, /HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall/);
  assert.match(script, /HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall/);
  assert.match(script, /HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall/);
  assert.match(script, /DisplayName/);
  assert.match(script, /InstallLocation/);
});

test('resolveTernBin: Windows 常见目录兜底 LOCALAPPDATA\\Tern', () => {
  const localAppData = 'C:\\Users\\tester\\AppData\\Local';
  const exe = path.win32.join(localAppData, 'Tern', 'tern.exe');
  const com = path.win32.join(localAppData, 'Tern', 'tern.com');
  const bin = resolveTernBin({
    platform: 'win32',
    env: { LOCALAPPDATA: localAppData },
    homedir: () => 'C:\\Users\\tester',
    existsSync: (p) => p === exe || p === com,
    execFileSync: () => {
      throw new Error('not found');
    },
  });
  assert.deepEqual(bin, { guiBin: exe, cliBin: com });
});

test('resolveTernBin: Linux 常见目录兜底 ~/.local/bin/tern', () => {
  const home = '/home/tester';
  const expected = '/home/tester/.local/bin/tern';
  const bin = resolveTernBin({
    platform: 'linux',
    env: {},
    homedir: () => home,
    existsSync: (p) => p === expected,
    execFileSync: () => '',
  });
  assert.deepEqual(bin, { guiBin: expected, cliBin: expected });
});

test('resolveTernBin: 全部探测失败返回 null', () => {
  const bin = resolveTernBin({
    platform: 'linux',
    env: {},
    homedir: () => '/home/tester',
    existsSync: () => false,
    execFileSync: () => {
      throw new Error('missing');
    },
  });
  assert.equal(bin, null);
});

test('resolveTernBin: 模块级缓存可通过 resetTernBinCache 清除', () => {
  resetTernBinCache();
  const first = 'C:\\Cache\\Tern\\tern.exe';
  const second = 'C:\\Cache2\\Tern\\tern.exe';
  let existsFirst = true;
  const env = { TERN_BIN: first };
  const opts = {
    platform: 'win32',
    env,
    homedir: () => 'C:\\Users\\tester',
    existsSync: (p) => (existsFirst ? p === first : p === second),
    execFileSync: () => '',
    cache: true,
  };

  assert.deepEqual(resolveTernBin(opts), { guiBin: first, cliBin: first });
  existsFirst = false;
  env.TERN_BIN = second;
  assert.deepEqual(resolveTernBin(opts), { guiBin: first, cliBin: first });

  resetTernBinCache();
  assert.deepEqual(resolveTernBin(opts), { guiBin: second, cliBin: second });
  resetTernBinCache();
});

test('launchTernResume: cliBin tab 成功时不启动窗口也不写剪贴板', async () => {
  const calls = [];
  const resolvedCwd = path.resolve('/fake/workspace');
  const result = await launchTernResume(
    { cwd: '/fake/workspace', sessionId: 'sess_1:2.3-4' },
    {
      existsSync: (p) => p === '/fake/workspace',
      homedir: () => '/fake/home',
      resolveTernBin: () => ({ guiBin: '/opt/tern/tern', cliBin: '/opt/tern/tern-cli' }),
      runTab: async (bin, args, options) => {
        calls.push({ type: 'tab', bin, args, options });
        return { exitCode: 0 };
      },
      spawnWindow: () => {
        calls.push({ type: 'window' });
        throw new Error('window should not be called');
      },
      writeClipboard: async () => {
        calls.push({ type: 'clipboard' });
        return { ok: true };
      },
    },
  );

  assert.deepEqual(result, {
    opened: true,
    mode: 'tab',
    cwd: resolvedCwd,
    session_id: 'sess_1:2.3-4',
    command: 'omp --resume sess_1:2.3-4',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, 'tab');
  assert.equal(calls[0].bin, '/opt/tern/tern-cli');
  assert.deepEqual(calls[0].args, [
    'new',
    'tab',
    '--cwd',
    resolvedCwd,
    '--',
    'omp',
    '--resume',
    'sess_1:2.3-4',
  ]);
  assert.equal(calls[0].options.cwd, resolvedCwd);
  assert.equal(calls[0].options.timeout, 3000);
  assert.equal(calls[0].options.windowsHide, true);
  assert.equal(calls[0].options.shell, false);
});

test('launchTernResume: CLI tab 失败后回退 GUI window', async () => {
  const resolvedCwd = path.resolve('/fake/workspace');
  const child = makeFakeChild();
  const calls = [];
  const result = await launchTernResume(
    { cwd: '/fake/workspace', sessionId: 'sess-window' },
    {
      existsSync: (p) => p === '/fake/workspace',
      homedir: () => '/fake/home',
      windowConfirmMs: 5,
      resolveTernBin: () => ({ guiBin: '/opt/tern/tern.exe', cliBin: '/opt/tern/tern.com' }),
      runTab: async (bin, args, options) => {
        calls.push({ type: 'tab', bin, args, options });
        return { exitCode: 7, error: 'tab cli failed' };
      },
      spawnWindow: (bin, args, options) => {
        calls.push({ type: 'window', bin, args, options });
        return child;
      },
      writeClipboard: async (text) => {
        calls.push({ type: 'clipboard', text });
        return { ok: true };
      },
    },
  );

  assert.deepEqual(result, {
    opened: true,
    mode: 'window',
    cwd: resolvedCwd,
    session_id: 'sess-window',
    command: 'omp --resume sess-window',
  });
  assert.equal(child.unrefCalled, true);
  assert.deepEqual(
    calls.map((c) => c.type),
    ['tab', 'window'],
  );
  const win = calls[1];
  assert.equal(win.bin, '/opt/tern/tern.exe');
  assert.deepEqual(win.args, ['--dir', resolvedCwd, '--exec=omp --resume sess-window']);
  assert.deepEqual(win.options, {
    cwd: resolvedCwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
});

test('launchTernResume: 未找到 Tern 时自动复制命令到剪贴板', async () => {
  const resolvedCwd = path.resolve('/fake/workspace');
  let copiedText = null;
  let tabCalled = false;
  let windowCalled = false;
  const result = await launchTernResume(
    { cwd: '/fake/workspace', sessionId: 'sess-missing' },
    {
      existsSync: (p) => p === '/fake/workspace',
      homedir: () => '/fake/home',
      resolveTernBin: () => null,
      runTab: async () => {
        tabCalled = true;
        return { exitCode: 0 };
      },
      spawnWindow: () => {
        windowCalled = true;
        return makeFakeChild();
      },
      writeClipboard: async (text) => {
        copiedText = text;
        return { ok: true };
      },
    },
  );

  assert.deepEqual(result, {
    opened: false,
    copied: true,
    reason: 'tern_not_found',
    command: 'omp --resume sess-missing',
    session_id: 'sess-missing',
    cwd: resolvedCwd,
  });
  assert.equal(copiedText, 'omp --resume sess-missing');
  assert.equal(tabCalled, false);
  assert.equal(windowCalled, false);
});

test('launchTernResume: window 启动失败后自动写剪贴板兜底', async () => {
  const resolvedCwd = path.resolve('/fake/workspace');
  const child = makeFakeChild();
  let clipboardText = null;
  const result = await launchTernResume(
    { cwd: '/fake/workspace', sessionId: 'sess-fail' },
    {
      existsSync: (p) => p === '/fake/workspace',
      homedir: () => '/fake/home',
      windowConfirmMs: 50,
      resolveTernBin: () => ({ guiBin: '/opt/tern/tern.exe', cliBin: '/opt/tern/tern.com' }),
      runTab: async () => ({ exitCode: 1, error: 'tab failed' }),
      spawnWindow: () => {
        setImmediate(() => child.emit('error', new Error('window spawn ENOENT')));
        return child;
      },
      writeClipboard: async (text) => {
        clipboardText = text;
        return { ok: true };
      },
    },
  );

  assert.deepEqual(result, {
    opened: false,
    copied: true,
    reason: 'launch_failed',
    error: 'window spawn ENOENT',
    command: 'omp --resume sess-fail',
    session_id: 'sess-fail',
    cwd: resolvedCwd,
  });
  assert.equal(clipboardText, 'omp --resume sess-fail');
  assert.equal(child.unrefCalled, false);
});

test('launchTernResume: 非法 sessionId 直接拒绝且不触碰任何依赖', async () => {
  let touched = false;
  const opts = {
    existsSync: () => {
      touched = true;
      return true;
    },
    resolveTernBin: () => {
      touched = true;
      return { guiBin: '/opt/tern', cliBin: '/opt/tern' };
    },
    runTab: async () => {
      touched = true;
      return { exitCode: 0 };
    },
    spawnWindow: () => {
      touched = true;
      return makeFakeChild();
    },
    writeClipboard: async () => {
      touched = true;
      return { ok: true };
    },
  };

  for (const sessionId of ['abc def', 'abc;rm -rf /', 'abc\nnext', 'x'.repeat(129), '']) {
    const result = await launchTernResume({ cwd: '/fake/workspace', sessionId }, opts);
    assert.deepEqual(result, {
      opened: false,
      copied: false,
      reason: 'invalid_session_id',
      command: '',
    });
  }
  assert.equal(touched, false);
});

test('launchTernResume: cwd 不存在时回退 homedir', async () => {
  let seenCwd = null;
  const result = await launchTernResume(
    { cwd: '/does/not/exist', sessionId: 'sess-home' },
    {
      existsSync: () => false,
      homedir: () => '/fake/home',
      resolveTernBin: () => ({ guiBin: '/opt/tern', cliBin: '/opt/tern' }),
      runTab: async (bin, args, options) => {
        seenCwd = options.cwd;
        return { exitCode: 0 };
      },
      spawnWindow: () => makeFakeChild(),
      writeClipboard: async () => ({ ok: true }),
    },
  );
  assert.equal(seenCwd, '/fake/home');
  assert.equal(result.cwd, '/fake/home');
  assert.equal(result.opened, true);
  assert.equal(result.mode, 'tab');
});

test('writeSystemClipboard: 拒绝空值、非字符串与超过 1 MiB 的文本', async () => {
  let spawnCalled = false;
  const spawn = () => {
    spawnCalled = true;
    throw new Error('spawn should not be called');
  };

  for (const bad of ['', null, undefined, 123]) {
    const res = await writeSystemClipboard(bad, { platform: 'win32', spawn });
    assert.equal(res.ok, false);
    assert.equal(typeof res.error, 'string');
  }

  const huge = '你'.repeat(Math.floor((1024 * 1024) / 3) + 1);
  const res = await writeSystemClipboard(huge, { platform: 'win32', spawn });
  assert.equal(res.ok, false);
  assert.match(res.error, /too large/);
  assert.equal(spawnCalled, false);
});

test('writeSystemClipboard: Windows 使用 PowerShell UTF-8 stdin 写入', async () => {
  const { calls, spawn } = makeClipboardSpawn({ exitCode: 0 });
  const text = '你好 Tern\nline 2';
  const res = await writeSystemClipboard(text, { platform: 'win32', spawn });

  assert.deepEqual(res, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'powershell.exe');
  assert.deepEqual(calls[0].args, [
    '-NoProfile',
    '-NonInteractive',
    '-STA',
    '-Command',
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())',
  ]);
  assert.deepEqual(calls[0].options, {
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  assert.equal(Buffer.isBuffer(calls[0].stdin), true);
  assert.equal(calls[0].stdin.toString('utf8'), text);
  assert.ok(!calls[0].args.join(' ').includes('Tern'));
});

test('writeSystemClipboard: Linux 在 wl-copy 失败后回退 xclip 成功', async () => {
  const { calls, spawn } = makeClipboardSpawn((cmd) =>
    cmd === 'wl-copy' ? { exitCode: 1, stderr: 'no wayland' } : { exitCode: 0 },
  );
  const res = await writeSystemClipboard('hello', { platform: 'linux', spawn });
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(
    calls.map((c) => [c.cmd, c.args]),
    [
      ['wl-copy', []],
      ['xclip', ['-selection', 'clipboard']],
    ],
  );
  assert.equal(calls[1].stdin.toString('utf8'), 'hello');
});

test('writeSystemClipboard: Linux 全部命令失败时返回错误', async () => {
  const { calls, spawn } = makeClipboardSpawn({ exitCode: 1, stderr: 'unavailable' });
  const res = await writeSystemClipboard('hello', { platform: 'linux', spawn });
  assert.equal(res.ok, false);
  assert.match(res.error, /unavailable/);
  assert.deepEqual(
    calls.map((c) => [c.cmd, c.args]),
    [
      ['wl-copy', []],
      ['xclip', ['-selection', 'clipboard']],
      ['xsel', ['--clipboard', '--input']],
    ],
  );
});

test('writeSystemClipboard: macOS 使用 pbcopy stdin UTF-8', async () => {
  const { calls, spawn } = makeClipboardSpawn({ exitCode: 0 });
  const res = await writeSystemClipboard('mac text', { platform: 'darwin', spawn });
  assert.deepEqual(res, { ok: true });
  assert.equal(calls[0].cmd, 'pbcopy');
  assert.deepEqual(calls[0].args, []);
  assert.equal(calls[0].stdin.toString('utf8'), 'mac text');
});

test('writeSystemClipboard: spawn 抛错时返回失败结果而不抛出', async () => {
  const res = await writeSystemClipboard('hello', {
    platform: 'linux',
    spawn: () => {
      throw new Error('spawn boom');
    },
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /spawn boom/);
});
