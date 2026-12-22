// Resolve the active Antigravity plugin theme and package its wallpaper as a CSP-safe data URL.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const DEFAULT_MODE = 'dark';
const DEFAULT_OPACITY = 0.34;
const DEFAULT_RENDERING = 'auto';
const MAX_WALLPAPER_BYTES = 3 * 1024 * 1024;

const MIME_BY_EXT = {
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

const themeCache = new Map();

function normalizeMode(mode) {
  return typeof mode === 'string' && mode.trim().toLowerCase() === 'light' ? 'light' : DEFAULT_MODE;
}

function fallbackTheme(mode) {
  return {
    found: false,
    mode,
    themeId: null,
    label: null,
    pluginName: null,
    seeds: null,
    wallpaper: null,
  };
}

function resolveHomeDir() {
  const userProfile = process.env.USERPROFILE?.trim();
  if (userProfile) return userProfile;
  const home = process.env.HOME?.trim();
  if (home) return home;
  return homedir();
}

function resolveConfigDir() {
  const override = process.env.AGY_CONFIG_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(resolveHomeDir(), '.gemini', 'config');
}

function statMtimeMs(filePath) {
  if (!filePath) return null;
  try {
    return statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function normalizeKey(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function sanitizeSeeds(rawSeeds) {
  if (!rawSeeds || typeof rawSeeds !== 'object' || Array.isArray(rawSeeds)) return {};
  const seeds = {};
  for (const [key, value] of Object.entries(rawSeeds)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (typeof value === 'string') seeds[key] = value;
  }
  return seeds;
}

function extractPreset(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const preset = typeof value.preset === 'string' ? value.preset.trim() : '';
  return preset || null;
}

function readThemeConfig(configPath) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const settings =
    parsed.userSettings && typeof parsed.userSettings === 'object' && !Array.isArray(parsed.userSettings)
      ? parsed.userSettings
      : {};
  const plugins =
    parsed.plugins && typeof parsed.plugins === 'object' && !Array.isArray(parsed.plugins)
      ? parsed.plugins
      : {};

  // Only theme-related fields are kept; everything else in config.json is discarded.
  const disabledPlugins = new Set();
  for (const [name, entry] of Object.entries(plugins)) {
    if (entry && typeof entry === 'object' && entry.enabled === false) {
      disabledPlugins.add(name.toLowerCase());
    }
  }

  return {
    themeMode: typeof settings.themeMode === 'string' ? settings.themeMode : null,
    pluginThemeDark: extractPreset(settings.pluginThemeDark),
    pluginThemeLight: extractPreset(settings.pluginThemeLight),
    disabledPlugins,
  };
}

function readPluginName(pluginDir) {
  try {
    const pluginJson = JSON.parse(readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8'));
    if (pluginJson && typeof pluginJson === 'object' && typeof pluginJson.name === 'string') {
      const name = pluginJson.name.trim();
      if (name) return name;
    }
  } catch {
    // plugin.json is optional metadata.
  }
  return null;
}

function readThemeFile(themePath) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(themePath, 'utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const id = typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : null;
  const label =
    typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.trim() : id;
  const mode = typeof parsed.mode === 'string' ? parsed.mode.trim().toLowerCase() : null;
  const wallpapers = {};

  if (parsed.wallpapers && typeof parsed.wallpapers === 'object' && !Array.isArray(parsed.wallpapers)) {
    for (const slot of ['chat', 'home']) {
      const raw = parsed.wallpapers[slot];
      if (typeof raw === 'string') {
        wallpapers[slot] = { src: raw };
      } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const wallpaper = {};
        if (typeof raw.src === 'string') wallpaper.src = raw.src;
        if (typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)) wallpaper.opacity = raw.opacity;
        if (typeof raw.rendering === 'string' && raw.rendering.trim()) {
          wallpaper.rendering = raw.rendering.trim();
        }
        wallpapers[slot] = wallpaper;
      }
    }
  }

  return {
    id,
    label,
    mode,
    seeds: sanitizeSeeds(parsed.seeds),
    wallpapers,
  };
}

function loadPluginThemes(pluginsDir, disabledPlugins) {
  let pluginEntries;
  try {
    pluginEntries = readdirSync(pluginsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  pluginEntries.sort((a, b) => a.name.localeCompare(b.name));

  const themes = [];
  for (const entry of pluginEntries) {
    if (!entry.isDirectory()) continue;
    const dirName = entry.name;
    if (disabledPlugins.has(dirName.toLowerCase())) continue;

    const pluginDir = path.join(pluginsDir, dirName);
    const pluginName = readPluginName(pluginDir) || dirName;
    if (disabledPlugins.has(pluginName.toLowerCase())) continue;

    const themesDir = path.join(pluginDir, 'themes');
    let themeEntries;
    try {
      themeEntries = readdirSync(themesDir, { withFileTypes: true });
    } catch {
      continue;
    }
    themeEntries.sort((a, b) => a.name.localeCompare(b.name));

    for (const themeEntry of themeEntries) {
      if (!themeEntry.isFile() || !themeEntry.name.toLowerCase().endsWith('.json')) continue;
      const themePath = path.join(themesDir, themeEntry.name);
      const theme = readThemeFile(themePath);
      if (!theme) continue;
      themes.push({
        pluginDir,
        pluginName,
        themePath,
        fallbackId: themeEntry.name.replace(/\.json$/i, ''),
        theme,
      });
    }
  }
  return themes;
}

function selectTheme(themes, mode, preset) {
  const presetKey = normalizeKey(preset);
  if (presetKey) {
    const matchesPreset = (candidate) =>
      normalizeKey(candidate.theme.label) === presetKey ||
      normalizeKey(candidate.theme.id) === presetKey;
    const sameMode = themes.find(
      (candidate) =>
        matchesPreset(candidate) && (!candidate.theme.mode || candidate.theme.mode === mode),
    );
    if (sameMode) return sameMode;
    const anyMode = themes.find(matchesPreset);
    if (anyMode) return anyMode;
  }
  return themes.find((candidate) => candidate.theme.mode === mode) || null;
}

function isInsideDir(parentDir, candidatePath) {
  const rel = path.relative(parentDir, candidatePath);
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function resolveLocalPath(pluginDir, baseDir, rawSrc) {
  if (typeof rawSrc !== 'string') return null;
  const src = rawSrc.trim();
  if (!src || src.includes('\0')) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(src)) return null;
  if (src.startsWith('/') || src.startsWith('\\') || src.startsWith('//')) return null;
  if (path.isAbsolute(src) || src.includes('#') || src.includes('?')) return null;
  const candidate = path.resolve(baseDir, src);
  return isInsideDir(pluginDir, candidate) ? candidate : null;
}

function verifyRealPathInside(pluginDir, candidatePath) {
  let realPluginDir;
  let realFile;
  try {
    realPluginDir = realpathSync(pluginDir);
    realFile = realpathSync(candidatePath);
  } catch {
    return null;
  }
  return isInsideDir(realPluginDir, realFile) ? realFile : null;
}

function readInlineAssetDataUrl(filePath, mime) {
  try {
    const info = statSync(filePath);
    if (!info.isFile() || info.size > MAX_WALLPAPER_BYTES) return null;
    const data = readFileSync(filePath);
    return `data:${mime};base64,${data.toString('base64')}`;
  } catch {
    return null;
  }
}

function inlineSvgAssets(svgText, svgPath, pluginDir) {
  const svgDir = path.dirname(svgPath);
  const resolvedRefs = new Map();

  const toInlineDataUrl = (rawRef) => {
    if (resolvedRefs.has(rawRef)) return resolvedRefs.get(rawRef);

    let dataUrl = null;
    const trimmed = rawRef.trim();
    if (trimmed && !trimmed.includes('#') && !trimmed.includes('?')) {
      let decoded = trimmed;
      try {
        decoded = decodeURIComponent(trimmed);
      } catch {
        decoded = trimmed;
      }
      const candidate = resolveLocalPath(pluginDir, svgDir, decoded);
      if (candidate) {
        const realFile = verifyRealPathInside(pluginDir, candidate);
        if (realFile) {
          const mime = MIME_BY_EXT[path.extname(realFile).toLowerCase()];
          if (mime) dataUrl = readInlineAssetDataUrl(realFile, mime);
        }
      }
    }

    resolvedRefs.set(rawRef, dataUrl);
    return dataUrl;
  };

  const withImageRefs = svgText.replace(/<image\b[^>]*>/gi, (tag) =>
    tag.replace(
      /\s((?:xlink:)?href)(\s*=\s*)(["'])(?!data:|https?:|http:|\/\/|#)([^"']*)\3/gi,
      (match, attr, eq, quote, ref) => {
        const dataUrl = toInlineDataUrl(ref);
        return dataUrl ? ` ${attr}${eq}${quote}${dataUrl}${quote}` : match;
      },
    ),
  );

  return withImageRefs.replace(
    /\burl\(\s*(["']?)(?!data:|https?:|http:|\/\/|#)([^'")]+)\1\s*\)/gi,
    (match, quote, ref) => {
      const dataUrl = toInlineDataUrl(ref);
      if (!dataUrl) return match;
      const q = quote || '"';
      return `url(${q}${dataUrl}${q})`;
    },
  );
}

function buildWallpaper(theme, pluginDir) {
  const chat = theme.wallpapers.chat;
  const home = theme.wallpapers.home;
  const wallpaperEntry =
    chat && typeof chat.src === 'string' && chat.src.trim() ? chat : home;
  if (!wallpaperEntry || typeof wallpaperEntry.src !== 'string') {
    return { wallpaper: null, sourcePath: null };
  }

  const sourcePath = resolveLocalPath(pluginDir, pluginDir, wallpaperEntry.src);
  if (!sourcePath) return { wallpaper: null, sourcePath: null };

  const realFile = verifyRealPathInside(pluginDir, sourcePath);
  if (!realFile) return { wallpaper: null, sourcePath };

  let fileStat;
  try {
    fileStat = statSync(realFile);
  } catch {
    return { wallpaper: null, sourcePath };
  }
  if (!fileStat.isFile()) return { wallpaper: null, sourcePath };

  const mime = MIME_BY_EXT[path.extname(realFile).toLowerCase()];
  if (!mime || fileStat.size > MAX_WALLPAPER_BYTES) {
    return { wallpaper: null, sourcePath };
  }

  const opacity =
    typeof wallpaperEntry.opacity === 'number' && Number.isFinite(wallpaperEntry.opacity)
      ? wallpaperEntry.opacity
      : DEFAULT_OPACITY;
  const rendering =
    typeof wallpaperEntry.rendering === 'string' && wallpaperEntry.rendering.trim()
      ? wallpaperEntry.rendering.trim()
      : DEFAULT_RENDERING;

  let contents;
  try {
    if (mime === 'image/svg+xml') {
      const svgText = readFileSync(realFile, 'utf8');
      contents = Buffer.from(inlineSvgAssets(svgText, realFile, pluginDir), 'utf8');
    } else {
      contents = readFileSync(realFile);
    }
  } catch {
    return { wallpaper: null, sourcePath };
  }

  return {
    sourcePath,
    wallpaper: {
      src: wallpaperEntry.src,
      mime,
      bytes: contents.length,
      dataUrl: `data:${mime};base64,${contents.toString('base64')}`,
      opacity,
      rendering,
    },
  };
}

function resolveActiveTheme(configDir, configPath, mode) {
  const config = readThemeConfig(configPath);
  if (!config) return null;

  const pluginsDir = path.join(configDir, 'plugins');
  const themes = loadPluginThemes(pluginsDir, config.disabledPlugins);
  const preset = mode === 'light' ? config.pluginThemeLight : config.pluginThemeDark;
  const picked = selectTheme(themes, mode, preset);
  if (!picked) return null;

  const { wallpaper, sourcePath } = buildWallpaper(picked.theme, picked.pluginDir);
  const themeId = picked.theme.id || picked.fallbackId;
  const result = {
    found: true,
    mode,
    themeId,
    label: picked.theme.label || themeId,
    pluginName: picked.pluginName,
    seeds: picked.theme.seeds,
    wallpaper,
  };

  return {
    result,
    themePath: picked.themePath,
    themeMtimeMs: statMtimeMs(picked.themePath),
    wallpaperPath: sourcePath,
    wallpaperMtimeMs: sourcePath ? statMtimeMs(sourcePath) : null,
  };
}

function isCacheFresh(entry) {
  if (statMtimeMs(entry.themePath) !== entry.themeMtimeMs) return false;
  if (entry.wallpaperPath && statMtimeMs(entry.wallpaperPath) !== entry.wallpaperMtimeMs) {
    return false;
  }
  return true;
}

export function getActiveAgyTheme({ mode = 'dark' } = {}) {
  const requestedMode = normalizeMode(mode);
  try {
    const configDir = resolveConfigDir();
    const configPath = path.join(configDir, 'config.json');
    const configMtimeMs = statMtimeMs(configPath);
    const cacheKey = `${configDir}\u0000${requestedMode}`;
    const cached = themeCache.get(cacheKey);

    if (cached && cached.configMtimeMs === configMtimeMs && isCacheFresh(cached)) {
      return cached.result;
    }

    const resolved = resolveActiveTheme(configDir, configPath, requestedMode);
    if (!resolved) {
      themeCache.delete(cacheKey);
      return fallbackTheme(requestedMode);
    }

    themeCache.set(cacheKey, {
      configMtimeMs,
      themePath: resolved.themePath,
      themeMtimeMs: resolved.themeMtimeMs,
      wallpaperPath: resolved.wallpaperPath,
      wallpaperMtimeMs: resolved.wallpaperMtimeMs,
      result: resolved.result,
    });
    return resolved.result;
  } catch {
    return fallbackTheme(requestedMode);
  }
}
