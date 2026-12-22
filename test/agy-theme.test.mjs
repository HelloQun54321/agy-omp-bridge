import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getActiveAgyTheme } from '../lib/agy-theme.mjs';

async function withAgyTemp(fn) {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'agy-omp-test-'));
  const previous = process.env.AGY_CONFIG_DIR;
  try {
    return await fn(rootDir);
  } finally {
    if (previous === undefined) delete process.env.AGY_CONFIG_DIR;
    else process.env.AGY_CONFIG_DIR = previous;
    rmSync(rootDir, { recursive: true, force: true });
  }
}

function writeConfig(configDir, { plugins = {}, darkPreset = null, lightPreset = null } = {}) {
  mkdirSync(configDir, { recursive: true });
  const userSettings = { themeMode: 'dark' };
  if (darkPreset) userSettings.pluginThemeDark = { preset: darkPreset };
  if (lightPreset) userSettings.pluginThemeLight = { preset: lightPreset };
  writeFileSync(
    path.join(configDir, 'config.json'),
    JSON.stringify({ userSettings, plugins }),
    'utf8',
  );
}

function writePlugin(configDir, dirName, { name = null, themes = {}, assets = {} } = {}) {
  const pluginsDir = path.join(configDir, 'plugins');
  const pluginDir = path.join(pluginsDir, dirName);
  const themesDir = path.join(pluginDir, 'themes');
  mkdirSync(themesDir, { recursive: true });

  if (name) {
    writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name }), 'utf8');
  }
  for (const [fileName, theme] of Object.entries(themes)) {
    writeFileSync(path.join(themesDir, fileName), JSON.stringify(theme), 'utf8');
  }
  for (const [relativePath, content] of Object.entries(assets)) {
    const filePath = path.join(pluginDir, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content);
  }
  return pluginDir;
}

test('getActiveAgyTheme: 激活主题匹配与壁纸 data URL', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    const png = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
    writePlugin(configDir, 'theme-pack', {
      name: 'Theme Pack',
      themes: {
        'a-dark.json': {
          id: 'alpha-dark',
          label: 'Alpha Dark',
          mode: 'dark',
          seeds: { panel: '#111' },
          wallpapers: { chat: { src: 'assets/chat.png', opacity: 0.5, rendering: 'cover' } },
        },
        'b-light.json': {
          id: 'beta-light',
          label: 'Beta Light',
          mode: 'light',
          seeds: { panel: '#eee' },
          wallpapers: { chat: { src: 'assets/light.png' } },
        },
      },
      assets: { 'assets/chat.png': png, 'assets/light.png': Buffer.from([9, 9]) },
    });
    writeConfig(configDir);
    process.env.AGY_CONFIG_DIR = configDir;

    const res = getActiveAgyTheme();
    assert.equal(res.found, true);
    assert.equal(res.mode, 'dark');
    assert.equal(res.themeId, 'alpha-dark');
    assert.equal(res.label, 'Alpha Dark');
    assert.equal(res.pluginName, 'Theme Pack');
    assert.deepEqual(res.seeds, { panel: '#111' });
    assert.equal(res.wallpaper.src, 'assets/chat.png');
    assert.equal(res.wallpaper.mime, 'image/png');
    assert.equal(res.wallpaper.opacity, 0.5);
    assert.equal(res.wallpaper.rendering, 'cover');
    assert.equal(res.wallpaper.bytes, png.length);
    assert.equal(
      res.wallpaper.dataUrl,
      `data:image/png;base64,${png.toString('base64')}`,
    );
  });
});

test('getActiveAgyTheme: 预设匹配与 light 模式匹配', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    writePlugin(configDir, 'preset-pack', {
      themes: {
        'a.json': { id: 'dark-one', label: 'Dark One', mode: 'dark', seeds: { which: 'a' } },
        'b.json': { id: 'light-one', label: 'Light One', mode: 'light', seeds: { which: 'b' } },
        'c.json': { id: 'custom', label: 'Custom Theme', mode: 'dark', seeds: { which: 'c' } },
      },
    });
    writeConfig(configDir, { darkPreset: 'Custom Theme', lightPreset: 'Light One' });
    process.env.AGY_CONFIG_DIR = configDir;

    const dark = getActiveAgyTheme();
    assert.equal(dark.found, true);
    assert.equal(dark.themeId, 'custom');
    assert.deepEqual(dark.seeds, { which: 'c' });

    const light = getActiveAgyTheme({ mode: 'light' });
    assert.equal(light.found, true);
    assert.equal(light.mode, 'light');
    assert.equal(light.themeId, 'light-one');
    assert.deepEqual(light.seeds, { which: 'b' });
  });
});

test('getActiveAgyTheme: SVG 相对本地 href / url(...) 内联为 data URI', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    const dot = Buffer.from([1, 2, 3, 4]);
    const pattern = Buffer.from([5, 6, 7]);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="64" height="64">
  <style>.bg { fill: url(pattern.png); }</style>
  <image href="dot.png" width="8" height="8"/>
  <image xlink:href="dot.png" width="8" height="8"/>
  <image href="data:image/png;base64,AAAA"/>
  <rect fill="url(#grad)"/>
</svg>`;

    writePlugin(configDir, 'svg-pack', {
      themes: {
        'dark.json': {
          id: 'svg-theme',
          label: 'SVG Theme',
          mode: 'dark',
          seeds: { accent: '#0af' },
          wallpapers: { chat: { src: 'assets/bg.svg', opacity: 0.8, rendering: 'auto' } },
        },
      },
      assets: {
        'assets/bg.svg': svg,
        'assets/dot.png': dot,
        'assets/pattern.png': pattern,
      },
    });
    writeConfig(configDir);
    process.env.AGY_CONFIG_DIR = configDir;

    const res = getActiveAgyTheme();
    assert.equal(res.found, true);
    assert.equal(res.wallpaper.mime, 'image/svg+xml');
    assert.equal(res.wallpaper.dataUrl.startsWith('data:image/svg+xml;base64,'), true);

    const decoded = Buffer.from(res.wallpaper.dataUrl.split(',')[1], 'base64').toString('utf8');
    const dotUrl = `data:image/png;base64,${dot.toString('base64')}`;
    const patternUrl = `data:image/png;base64,${pattern.toString('base64')}`;

    assert.equal(decoded.includes(`href="${dotUrl}"`), true);
    assert.equal(decoded.includes(`xlink:href="${dotUrl}"`), true);
    assert.equal(decoded.includes(`url("${patternUrl}")`), true);
    assert.equal(decoded.includes('href="data:image/png;base64,AAAA"'), true);
    assert.equal(decoded.includes('url(#grad)'), true);
    assert.equal(decoded.includes('dot.png'), false);
    assert.equal(decoded.includes('pattern.png'), false);
  });
});

test('getActiveAgyTheme: 禁用插件跳过（目录名与 plugin.json 名称）', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    writePlugin(configDir, 'a-disabled', {
      themes: { 'dark.json': { id: 'blocked-a', label: 'Blocked A', mode: 'dark', seeds: {} } },
    });
    writePlugin(configDir, 'b-named', {
      name: 'Named Plugin',
      themes: { 'dark.json': { id: 'blocked-b', label: 'Blocked B', mode: 'dark', seeds: {} } },
    });
    writePlugin(configDir, 'c-enabled', {
      name: 'Enabled Pack',
      themes: { 'dark.json': { id: 'allowed', label: 'Allowed', mode: 'dark', seeds: { ok: '1' } } },
    });
    writeConfig(configDir, {
      plugins: {
        'a-disabled': { enabled: false },
        'named plugin': { enabled: false },
      },
    });
    process.env.AGY_CONFIG_DIR = configDir;

    const res = getActiveAgyTheme();
    assert.equal(res.found, true);
    assert.equal(res.themeId, 'allowed');
    assert.equal(res.label, 'Allowed');
    assert.equal(res.pluginName, 'Enabled Pack');
    assert.deepEqual(res.seeds, { ok: '1' });
  });
});

test('getActiveAgyTheme: 路径穿越拒绝且保留 seeds', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    writePlugin(configDir, 'traversal-pack', {
      themes: {
        'dark.json': {
          id: 'trav',
          label: 'Trav',
          mode: 'dark',
          seeds: { keep: 'yes' },
          wallpapers: { chat: { src: '../outside.png' } },
        },
      },
    });
    mkdirSync(path.join(configDir, 'plugins'), { recursive: true });
    writeFileSync(path.join(configDir, 'plugins', 'outside.png'), Buffer.from([1, 2, 3]));
    writeConfig(configDir);
    process.env.AGY_CONFIG_DIR = configDir;

    const res = getActiveAgyTheme();
    assert.equal(res.found, true);
    assert.equal(res.themeId, 'trav');
    assert.deepEqual(res.seeds, { keep: 'yes' });
    assert.equal(res.wallpaper, null);
  });
});

test('getActiveAgyTheme: 超过 3MiB 壁纸跳过并保留 seeds', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    const huge = Buffer.alloc(3 * 1024 * 1024 + 1, 7);
    writePlugin(configDir, 'big-pack', {
      themes: {
        'dark.json': {
          id: 'big',
          label: 'Big',
          mode: 'dark',
          seeds: { safe: 'kept' },
          wallpapers: { chat: { src: 'assets/huge.png', opacity: 0.9 } },
        },
      },
      assets: { 'assets/huge.png': huge },
    });
    writeConfig(configDir);
    process.env.AGY_CONFIG_DIR = configDir;

    const res = getActiveAgyTheme();
    assert.equal(res.found, true);
    assert.equal(res.themeId, 'big');
    assert.deepEqual(res.seeds, { safe: 'kept' });
    assert.equal(res.wallpaper, null);
  });
});

test('getActiveAgyTheme: mtimeMs 缓存失效后重新加载主题与壁纸', async () => {
  await withAgyTemp((rootDir) => {
    const configDir = path.join(rootDir, 'config');
    const pluginDir = writePlugin(configDir, 'cache-pack', {
      themes: {
        'dark.json': {
          id: 'cache-theme',
          label: 'Cache Theme',
          mode: 'dark',
          seeds: { version: 'one' },
          wallpapers: { chat: { src: 'assets/bg.svg' } },
        },
      },
      assets: {
        'assets/bg.svg': '<svg xmlns="http://www.w3.org/2000/svg"><text>first</text></svg>',
      },
    });
    writeConfig(configDir);
    process.env.AGY_CONFIG_DIR = configDir;

    const first = getActiveAgyTheme();
    assert.equal(first.seeds.version, 'one');
    assert.equal(
      Buffer.from(first.wallpaper.dataUrl.split(',')[1], 'base64').toString('utf8').includes('first'),
      true,
    );

    // 修改主题 JSON 并推进 mtimeMs，缓存应失效
    const themePath = path.join(pluginDir, 'themes', 'dark.json');
    writeFileSync(
      themePath,
      JSON.stringify({
        id: 'cache-theme',
        label: 'Cache Theme',
        mode: 'dark',
        seeds: { version: 'two' },
        wallpapers: { chat: { src: 'assets/bg.svg' } },
      }),
      'utf8',
    );
    const themeFuture = new Date(Date.now() + 5000);
    utimesSync(themePath, themeFuture, themeFuture);

    const second = getActiveAgyTheme();
    assert.notEqual(second, first);
    assert.equal(second.seeds.version, 'two');

    // 修改壁纸 SVG 并推进 mtimeMs，缓存应再次失效
    const svgPath = path.join(pluginDir, 'assets', 'bg.svg');
    writeFileSync(
      svgPath,
      '<svg xmlns="http://www.w3.org/2000/svg"><text>second</text></svg>',
      'utf8',
    );
    const svgFuture = new Date(Date.now() + 10000);
    utimesSync(svgPath, svgFuture, svgFuture);

    const third = getActiveAgyTheme();
    assert.notEqual(third, second);
    const decodedThird = Buffer.from(third.wallpaper.dataUrl.split(',')[1], 'base64').toString(
      'utf8',
    );
    assert.equal(decodedThird.includes('second'), true);
    assert.equal(decodedThird.includes('first'), false);
  });
});

test('getActiveAgyTheme: 缺失配置目录时优雅降级', async () => {
  await withAgyTemp((rootDir) => {
    process.env.AGY_CONFIG_DIR = path.join(rootDir, 'does-not-exist', 'config');

    assert.deepEqual(getActiveAgyTheme({ mode: 'light' }), {
      found: false,
      mode: 'light',
      themeId: null,
      label: null,
      pluginName: null,
      seeds: null,
      wallpaper: null,
    });

    const dark = getActiveAgyTheme();
    assert.equal(dark.found, false);
    assert.equal(dark.mode, 'dark');
    assert.equal(dark.wallpaper, null);
  });
});
