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

// Parse custom providers (and their optional inline models) from ~/.omp/agent/models.yml
export function parseCustomModelsYml(modelsText) {
  const providers = {};
  if (!modelsText) return providers;
  const lines = readYamlLines(modelsText);

  const found = findProvidersEntry(lines);
  if (!found) return providers;

  const flowHint = stripYamlComment(found.rawValue).trim();
  if (flowHint.startsWith('{') || flowHint.startsWith('[')) {
    const flow = collectFlowValue(found.rawValue, lines, found.idx);
    let parsed = null;
    try {
      parsed = parseFlowValue(flow.text);
    } catch {
      parsed = null;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [rawId, rawProvider] of Object.entries(parsed)) {
        const providerId = String(rawId || '').trim();
        if (!providerId) continue;
        const provider = createProvider(providerId);
        if (rawProvider && typeof rawProvider === 'object' && !Array.isArray(rawProvider)) {
          applyProviderObject(provider, rawProvider);
        }
        providers[providerId] = provider;
      }
    }
    return providers;
  }

  const parsedProviders = parseProvidersBlock(lines, found.idx + 1, found.rootIndent);
  for (const [providerId, provider] of Object.entries(parsedProviders.providers)) {
    providers[providerId] = provider;
  }
  return providers;
}

// --- Zero-dependency YAML subset helpers for models.yml ---

function readYamlLines(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  return source.split(/\r?\n/).map((raw, index) => {
    let indent = 0;
    let i = 0;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === ' ') indent += 1;
      else if (ch === '\t') indent += 2; // tolerate tab indentation
      else break;
      i += 1;
    }
    const body = raw.slice(i);
    return { raw, body, indent, index, blank: body.trim().length === 0 };
  });
}

function isIgnorableYamlLine(line) {
  const trimmed = line.body.trim();
  if (!trimmed || trimmed.startsWith('#')) return true;
  if (line.indent === 0 && /^(?:---|\.\.\.)(?:\s|#|$)/.test(trimmed)) return true;
  return false;
}

// Remove an unquoted trailing `# comment`, preserving `#` inside quoted scalars.
function stripYamlComment(text) {
  const s = String(text ?? '');
  let inSingle = false;
  let inDouble = false;
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < s.length) {
        out += s[i + 1];
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "'") {
        if (s[i + 1] === "'") {
          out += "'";
          i += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (ch === '"') { inDouble = true; out += ch; continue; }
    if (ch === "'") { inSingle = true; out += ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return out.replace(/[ \t]+$/u, '');
    }
    out += ch;
  }
  return out.replace(/[ \t]+$/u, '');
}

function isBlockScalarHeader(text) {
  return /^[|>](?:[+-]?[1-9]?[+-]?)$/.test(String(text ?? '').trim());
}

function decodeDoubleQuoted(raw) {
  return raw.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[\s\S])/g, (m, esc) => {
    switch (esc[0]) {
      case '0': return '\0';
      case 'a': return '\x07';
      case 'b': return '\b';
      case 't': return '\t';
      case 'n': return '\n';
      case 'v': return '\v';
      case 'f': return '\f';
      case 'r': return '\r';
      case 'e': return '\x1b';
      case ' ': return ' ';
      case '"': return '"';
      case '/': return '/';
      case '\\': return '\\';
      case 'x': return String.fromCharCode(parseInt(esc.slice(1), 16));
      case 'u': return String.fromCharCode(parseInt(esc.slice(1), 16));
      case 'U': return String.fromCodePoint(parseInt(esc.slice(1), 16));
      default: return esc;
    }
  });
}

function parseQuotedScalar(raw) {
  const s = String(raw ?? '').trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    return { value: decodeDoubleQuoted(s.slice(1, -1)), quoted: true };
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
    return { value: s.slice(1, -1).replace(/''/g, "'"), quoted: true };
  }
  return null;
}

function parseScalarValue(raw) {
  const s = stripYamlComment(String(raw ?? '')).trim();
  if (!s) return null;
  const quoted = parseQuotedScalar(s);
  if (quoted) return quoted.value;
  if (/^(?:null|~)$/i.test(s)) return null;
  if (/^(?:true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return Number(s);
  return s;
}

function parseYamlKey(rawKey) {
  const s = String(rawKey ?? '').trim();
  const quoted = parseQuotedScalar(s);
  return quoted ? String(quoted.value ?? '') : s;
}

function splitMappingEntry(text) {
  const s = String(text ?? '');
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inDouble) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (s[i + 1] === "'") { i += 1; continue; }
        inSingle = false;
      }
      continue;
    }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) return null;
    if (ch === ':' && (i + 1 >= s.length || /\s/.test(s[i + 1]))) {
      const rawKey = s.slice(0, i).trim();
      if (!rawKey) return null;
      return { key: parseYamlKey(rawKey), rawValue: s.slice(i + 1).trim() };
    }
  }
  return null;
}

function toTextValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function toNumberOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const s = value.trim().replace(/_/g, '');
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) {
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function toBooleanValue(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'true' || s === 'yes' || s === 'on' || s === '1') return true;
    if (s === 'false' || s === 'no' || s === 'off' || s === '0') return false;
  }
  return fallback;
}

function nextContentIndex(lines, startIdx) {
  let idx = startIdx;
  while (idx < lines.length && isIgnorableYamlLine(lines[idx])) idx += 1;
  return idx;
}

function skipIndentedBlock(lines, startIdx, ownerIndent) {
  let idx = startIdx;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line.blank) { idx += 1; continue; }
    if (line.indent <= ownerIndent) break;
    idx += 1;
  }
  return idx;
}

function removeLeadingIndent(raw, width) {
  let col = 0;
  let i = 0;
  while (i < raw.length && col < width) {
    const ch = raw[i];
    if (ch === ' ') {
      col += 1;
      i += 1;
    } else if (ch === '\t') {
      if (col + 2 <= width) {
        col += 2;
        i += 1;
      } else {
        return ' '.repeat(col + 2 - width) + raw.slice(i + 1);
      }
    } else {
      break;
    }
  }
  return raw.slice(i);
}

function readBlockScalarValue(lines, startIdx, ownerIndent, header) {
  const folded = String(header ?? '').trim().startsWith('>');
  const contentLines = [];
  let idx = startIdx;
  let baseIndent = null;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line.blank) {
      contentLines.push('');
      idx += 1;
      continue;
    }
    if (line.indent <= ownerIndent) break;
    if (baseIndent === null) baseIndent = line.indent;
    contentLines.push(removeLeadingIndent(line.raw, baseIndent));
    idx += 1;
  }
  while (contentLines.length && contentLines[contentLines.length - 1] === '') {
    contentLines.pop();
  }
  const value = folded ? contentLines.join(' ').trim() : contentLines.join('\n');
  return { value, nextIdx: idx };
}

function findProvidersEntry(lines) {
  let docIndent = null;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (isIgnorableYamlLine(line)) continue;
    if (docIndent === null) docIndent = line.indent;
    if (line.indent !== docIndent) continue;
    const entry = splitMappingEntry(line.body);
    if (entry && entry.key === 'providers') {
      return { idx, rawValue: entry.rawValue, rootIndent: line.indent };
    }
  }
  return null;
}

function consumeFieldValue(lines, lineIdx, ownerIndent, rawValue) {
  const text = stripYamlComment(rawValue).trim();
  if (!text) {
    const next = nextContentIndex(lines, lineIdx + 1);
    if (next < lines.length && lines[next].indent > ownerIndent) {
      return { kind: 'nested', value: null, nextIdx: skipIndentedBlock(lines, lineIdx + 1, ownerIndent) };
    }
    return { kind: 'empty', value: null, nextIdx: lineIdx + 1 };
  }
  if (text.startsWith('[') || text.startsWith('{')) {
    const flow = collectFlowValue(rawValue, lines, lineIdx);
    let value = null;
    try {
      value = parseFlowValue(flow.text);
    } catch {
      value = null;
    }
    return { kind: 'flow', value, nextIdx: flow.nextIdx };
  }
  if (isBlockScalarHeader(text)) {
    const block = readBlockScalarValue(lines, lineIdx + 1, ownerIndent, text);
    return { kind: 'block', value: block.value, nextIdx: block.nextIdx };
  }
  return { kind: 'scalar', value: parseScalarValue(text), nextIdx: lineIdx + 1 };
}

function createProvider(id) {
  return { id, name: id, api: null, baseUrl: null, source: 'models.yml', models: [] };
}

function createModelDraft() {
  return { id: null, name: null, reasoning: false, contextWindow: null, maxTokens: null };
}

function finalizeModelDraft(draft) {
  if (!draft || !draft.id) return null;
  return {
    id: draft.id,
    name: draft.name || draft.id,
    reasoning: Boolean(draft.reasoning),
    contextWindow: draft.contextWindow ?? null,
    maxTokens: draft.maxTokens ?? null,
  };
}

function normalizeModelEntry(raw, fallbackId = null) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    const id = toTextValue(raw) ?? (fallbackId !== null ? String(fallbackId) : null);
    if (!id) return null;
    return { id, name: id, reasoning: false, contextWindow: null, maxTokens: null };
  }
  const pick = (...keys) => {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(raw, k) && raw[k] !== undefined) return raw[k];
    }
    return undefined;
  };
  const id = toTextValue(pick('id', 'model', 'modelId', 'model_id'))
    ?? (fallbackId !== null ? String(fallbackId) : null);
  if (!id) return null;
  return {
    id,
    name: toTextValue(pick('name', 'displayName', 'display_name')) || id,
    reasoning: toBooleanValue(pick('reasoning')),
    contextWindow: toNumberOrNull(pick('contextWindow', 'context_window')),
    maxTokens: toNumberOrNull(pick('maxTokens', 'max_tokens')),
  };
}

function addProviderModel(provider, model) {
  if (!model || !model.id) return;
  provider.models.push(model);
}

function addModelsFromCollection(provider, value) {
  if (Array.isArray(value)) {
    for (const entry of value) addProviderModel(provider, normalizeModelEntry(entry));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [modelId, modelValue] of Object.entries(value)) {
      const entry = modelValue && typeof modelValue === 'object' && !Array.isArray(modelValue)
        ? { id: modelId, ...modelValue }
        : { id: modelId, name: toTextValue(modelValue) ?? modelId };
      addProviderModel(provider, normalizeModelEntry(entry));
    }
  }
}

function applyProviderObject(provider, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  for (const key of ['name', 'api', 'baseUrl']) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const text = toTextValue(raw[key]);
    if (text !== null && text !== '') provider[key] = text;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'models')) {
    addModelsFromCollection(provider, raw.models);
  }
}

function consumedScalarText(consumed) {
  if (!consumed) return null;
  if (consumed.kind !== 'scalar' && consumed.kind !== 'block') return null;
  return toTextValue(consumed.value);
}

function applyModelField(draft, key, consumed) {
  const field = String(key ?? '').trim();
  if (field === 'id' || field === 'model' || field === 'modelId' || field === 'model_id') {
    const text = consumedScalarText(consumed);
    if (text !== null && text !== '') draft.id = text;
    return;
  }
  if (field === 'name' || field === 'displayName' || field === 'display_name') {
    const text = consumedScalarText(consumed);
    if (text !== null && text !== '') draft.name = text;
    return;
  }
  if (field === 'reasoning') {
    if (consumed && (consumed.kind === 'scalar' || consumed.kind === 'block')) {
      draft.reasoning = toBooleanValue(consumed.value);
    }
    return;
  }
  const numberField = field === 'contextWindow' || field === 'context_window'
    ? 'contextWindow'
    : field === 'maxTokens' || field === 'max_tokens'
      ? 'maxTokens'
      : null;
  if (numberField && consumed && (consumed.kind === 'scalar' || consumed.kind === 'block')) {
    const n = toNumberOrNull(consumed.value);
    if (n !== null) draft[numberField] = n;
  }
}

// Collect a YAML flow collection (`[...]` / `{...}`) across lines, dropping
// unquoted `# comments` and tracking bracket depth outside quoted strings.
function collectFlowValue(firstFragment, lines, startLineIdx) {
  const parts = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let started = false;
  let closed = false;
  let lineIdx = startLineIdx;
  let first = true;

  const scan = (segment) => {
    let buf = '';
    for (let i = 0; i < segment.length; i += 1) {
      const ch = segment[i];
      if (inDouble) {
        buf += ch;
        if (ch === '\\' && i + 1 < segment.length) {
          buf += segment[i + 1];
          i += 1;
        } else if (ch === '"') {
          inDouble = false;
        }
        continue;
      }
      if (inSingle) {
        buf += ch;
        if (ch === "'") {
          if (segment[i + 1] === "'") {
            buf += "'";
            i += 1;
          } else {
            inSingle = false;
          }
        }
        continue;
      }
      if (ch === '"') { inDouble = true; buf += ch; continue; }
      if (ch === "'") { inSingle = true; buf += ch; continue; }
      if (ch === '#' && (i === 0 || /\s/.test(segment[i - 1]))) break;
      if (ch === '[' || ch === '{') {
        started = true;
        depth += 1;
        buf += ch;
        continue;
      }
      if (ch === ']' || ch === '}') {
        depth -= 1;
        buf += ch;
        if (started && depth <= 0) {
          closed = true;
          return buf;
        }
        continue;
      }
      buf += ch;
    }
    return buf;
  };

  while (lineIdx < lines.length) {
    const segment = first ? String(firstFragment ?? '') : lines[lineIdx].raw;
    first = false;
    parts.push(scan(segment));
    if (closed) break;
    lineIdx += 1;
    if (lineIdx < lines.length) parts.push('\n');
  }
  return { text: parts.join(''), nextIdx: closed ? lineIdx + 1 : lines.length };
}

// Minimal recursive-descent parser for YAML flow values: arrays, objects,
// quoted strings and plain scalars (true/false/null/numbers/strings).
function parseFlowValue(text) {
  const s = String(text ?? '');
  const n = s.length;
  let i = 0;

  const skipWhitespace = () => {
    while (i < n && /\s/.test(s[i])) i += 1;
  };

  const parseQuoted = () => {
    const quote = s[i];
    i += 1;
    if (quote === '"') {
      let raw = '';
      while (i < n) {
        const ch = s[i];
        if (ch === '\\') {
          raw += ch;
          i += 1;
          if (i < n) {
            raw += s[i];
            i += 1;
          }
          continue;
        }
        i += 1;
        if (ch === '"') break;
        raw += ch;
      }
      return decodeDoubleQuoted(raw);
    }
    let raw = '';
    while (i < n) {
      const ch = s[i];
      i += 1;
      if (ch === "'") {
        if (s[i] === "'") {
          raw += "'";
          i += 1;
          continue;
        }
        break;
      }
      raw += ch;
    }
    return raw;
  };

  const parsePlainScalar = () => {
    const start = i;
    while (i < n) {
      const ch = s[i];
      if (ch === ',' || ch === ']' || ch === '}') break;
      i += 1;
    }
    const raw = s.slice(start, i).replace(/\s+/g, ' ').trim();
    if (!raw) return null;
    if (/^(?:true|false)$/i.test(raw)) return raw.toLowerCase() === 'true';
    if (/^(?:null|~)$/i.test(raw)) return null;
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) return Number(raw);
    return raw;
  };

  const parseValue = () => {
    skipWhitespace();
    if (i >= n) return null;
    const ch = s[i];
    if (ch === '[') return parseArray();
    if (ch === '{') return parseObject();
    if (ch === '"' || ch === "'") return parseQuoted();
    return parsePlainScalar();
  };

  const parseArray = () => {
    i += 1;
    const arr = [];
    skipWhitespace();
    if (s[i] === ']') {
      i += 1;
      return arr;
    }
    while (i < n) {
      skipWhitespace();
      if (s[i] === ']') { i += 1; break; }
      if (s[i] === ',') { i += 1; continue; }
      const before = i;
      arr.push(parseValue());
      skipWhitespace();
      if (s[i] === ',') { i += 1; continue; }
      if (s[i] === ']') { i += 1; break; }
      if (i === before) i += 1;
    }
    return arr;
  };

  const parseObject = () => {
    i += 1;
    const obj = {};
    skipWhitespace();
    if (s[i] === '}') {
      i += 1;
      return obj;
    }
    while (i < n) {
      skipWhitespace();
      if (s[i] === '}') { i += 1; break; }
      if (s[i] === ',') { i += 1; continue; }
      let key;
      if (s[i] === '"' || s[i] === "'") {
        key = parseQuoted();
      } else {
        const start = i;
        while (i < n) {
          const ch = s[i];
          if (ch === ':' || ch === ',' || ch === '}') break;
          i += 1;
        }
        key = s.slice(start, i).replace(/\s+/g, ' ').trim();
      }
      skipWhitespace();
      let value = null;
      if (s[i] === ':') {
        i += 1;
        value = parseValue();
      }
      const keyText = String(key ?? '').trim();
      if (keyText) obj[keyText] = value;
      skipWhitespace();
      if (s[i] === ',') { i += 1; continue; }
      if (s[i] === '}') { i += 1; break; }
      if (i < n) i += 1;
    }
    return obj;
  };

  return parseValue();
}

function isListItemLine(line) {
  return /^-([ \t]|$)/.test(line.body);
}

function tabExpandedLength(text) {
  return String(text ?? '').replace(/\t/g, '  ').length;
}

function parseModelFields(lines, startIdx, fieldIndent, itemIndent, draft) {
  let idx = nextContentIndex(lines, startIdx);
  while (idx < lines.length) {
    idx = nextContentIndex(lines, idx);
    if (idx >= lines.length) break;
    const line = lines[idx];
    if (line.indent === itemIndent && isListItemLine(line)) break;
    if (line.indent < fieldIndent) break;
    if (line.indent > fieldIndent) {
      idx = skipIndentedBlock(lines, idx, fieldIndent);
      continue;
    }
    const entry = splitMappingEntry(line.body);
    if (!entry) {
      idx += 1;
      continue;
    }
    const consumed = consumeFieldValue(lines, idx, fieldIndent, entry.rawValue);
    applyModelField(draft, entry.key, consumed);
    idx = consumed.nextIdx;
  }
  return idx;
}

function parseModelItem(lines, startLineIdx, itemIndent) {
  const line = lines[startLineIdx];
  const match = /^-([ \t]*)([\s\S]*)$/.exec(line.body);
  if (!match) return { model: null, nextIdx: startLineIdx + 1 };
  const dashSpaces = match[1] ?? '';
  const rest = match[2] ?? '';
  const restClean = stripYamlComment(rest).trim();

  if (!restClean) {
    const next = nextContentIndex(lines, startLineIdx + 1);
    if (next >= lines.length || lines[next].indent <= itemIndent) {
      return { model: null, nextIdx: startLineIdx + 1 };
    }
    const nextClean = stripYamlComment(lines[next].body).trim();
    if (nextClean.startsWith('{') || nextClean.startsWith('[')) {
      const flow = collectFlowValue(lines[next].body, lines, next);
      let value = null;
      try { value = parseFlowValue(flow.text); } catch { value = null; }
      return {
        model: normalizeModelEntry(value),
        nextIdx: skipIndentedBlock(lines, flow.nextIdx, itemIndent),
      };
    }
    if (isBlockScalarHeader(nextClean)) {
      return { model: null, nextIdx: skipIndentedBlock(lines, next + 1, itemIndent) };
    }
    const draft = createModelDraft();
    const nextIdx = parseModelFields(lines, next, lines[next].indent, itemIndent, draft);
    return { model: finalizeModelDraft(draft), nextIdx };
  }

  if (restClean.startsWith('{') || restClean.startsWith('[')) {
    const flow = collectFlowValue(rest, lines, startLineIdx);
    let value = null;
    try { value = parseFlowValue(flow.text); } catch { value = null; }
    return {
      model: normalizeModelEntry(value),
      nextIdx: skipIndentedBlock(lines, flow.nextIdx, itemIndent),
    };
  }

  if (isBlockScalarHeader(restClean)) {
    return { model: null, nextIdx: skipIndentedBlock(lines, startLineIdx + 1, itemIndent) };
  }

  const entry = splitMappingEntry(rest);
  if (!entry) {
    const scalar = parseScalarValue(restClean);
    const text = toTextValue(scalar);
    const model = text ? normalizeModelEntry(text) : null;
    return {
      model,
      nextIdx: model ? skipIndentedBlock(lines, startLineIdx + 1, itemIndent) : startLineIdx + 1,
    };
  }

  const itemFieldIndent = itemIndent + 1 + tabExpandedLength(dashSpaces);
  const draft = createModelDraft();
  const consumed = consumeFieldValue(lines, startLineIdx, itemFieldIndent, entry.rawValue);
  applyModelField(draft, entry.key, consumed);
  const nextIdx = parseModelFields(lines, consumed.nextIdx, itemFieldIndent, itemIndent, draft);
  return { model: finalizeModelDraft(draft), nextIdx };
}

function parseModelsBlock(lines, startIdx, modelsIndent) {
  const models = [];
  let idx = nextContentIndex(lines, startIdx);
  if (idx >= lines.length) return { models, nextIdx: idx };
  const first = lines[idx];
  if (first.indent < modelsIndent) return { models, nextIdx: idx };
  if (!isListItemLine(first)) {
    if (first.indent > modelsIndent) {
      return { models, nextIdx: skipIndentedBlock(lines, idx, modelsIndent) };
    }
    return { models, nextIdx: idx };
  }
  const itemIndent = first.indent;

  while (idx < lines.length) {
    idx = nextContentIndex(lines, idx);
    if (idx >= lines.length) break;
    const line = lines[idx];
    if (line.indent < itemIndent) break;
    if (line.indent === itemIndent) {
      if (!isListItemLine(line)) break;
    } else {
      idx = skipIndentedBlock(lines, idx, itemIndent);
      continue;
    }
    const parsed = parseModelItem(lines, idx, itemIndent);
    if (parsed.model) models.push(parsed.model);
    idx = parsed.nextIdx > idx ? parsed.nextIdx : idx + 1;
  }
  return { models, nextIdx: idx };
}

function parseModelsField(lines, lineIdx, ownerIndent, rawValue, provider) {
  const text = stripYamlComment(rawValue).trim();
  if (!text) {
    const parsed = parseModelsBlock(lines, lineIdx + 1, ownerIndent);
    for (const model of parsed.models) addProviderModel(provider, model);
    return parsed.nextIdx;
  }
  if (text.startsWith('[') || text.startsWith('{')) {
    const flow = collectFlowValue(rawValue, lines, lineIdx);
    let value = null;
    try { value = parseFlowValue(flow.text); } catch { value = null; }
    addModelsFromCollection(provider, value);
    return flow.nextIdx;
  }
  if (isBlockScalarHeader(text)) {
    return skipIndentedBlock(lines, lineIdx + 1, ownerIndent);
  }
  return lineIdx + 1;
}

function parseProviderBlock(lines, startIdx, providerIndent, provider) {
  let idx = nextContentIndex(lines, startIdx);
  if (idx >= lines.length) return idx;
  if (lines[idx].indent <= providerIndent) return idx;
  const fieldIndent = lines[idx].indent;

  while (idx < lines.length) {
    idx = nextContentIndex(lines, idx);
    if (idx >= lines.length) break;
    const line = lines[idx];
    if (line.indent <= providerIndent) break;
    if (line.indent > fieldIndent) {
      idx = skipIndentedBlock(lines, idx, fieldIndent);
      continue;
    }
    if (line.indent < fieldIndent) break;
    const entry = splitMappingEntry(line.body);
    if (!entry) {
      idx += 1;
      continue;
    }
    if (entry.key === 'models') {
      idx = parseModelsField(lines, idx, fieldIndent, entry.rawValue, provider);
      continue;
    }
    const consumed = consumeFieldValue(lines, idx, fieldIndent, entry.rawValue);
    if (entry.key === 'name' || entry.key === 'api' || entry.key === 'baseUrl') {
      const text = consumedScalarText(consumed);
      if (text !== null && text !== '') provider[entry.key] = text;
    }
    idx = consumed.nextIdx;
  }
  return idx;
}

function parseProvidersBlock(lines, startIdx, rootIndent) {
  const providers = {};
  let idx = nextContentIndex(lines, startIdx);
  if (idx >= lines.length) return { providers, nextIdx: idx };
  if (lines[idx].indent <= rootIndent) return { providers, nextIdx: idx };
  const providerIndent = lines[idx].indent;

  while (idx < lines.length) {
    idx = nextContentIndex(lines, idx);
    if (idx >= lines.length) break;
    const line = lines[idx];
    if (line.indent < providerIndent) break;
    if (line.indent > providerIndent) {
      idx = skipIndentedBlock(lines, idx, providerIndent);
      continue;
    }
    const entry = splitMappingEntry(line.body);
    if (!entry) {
      idx += 1;
      continue;
    }
    const providerId = entry.key;
    const provider = createProvider(providerId);
    const rawTrim = stripYamlComment(entry.rawValue).trim();
    if (rawTrim.startsWith('{') || rawTrim.startsWith('[')) {
      const flow = collectFlowValue(entry.rawValue, lines, idx);
      let value = null;
      try { value = parseFlowValue(flow.text); } catch { value = null; }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        applyProviderObject(provider, value);
      }
      providers[providerId] = provider;
      idx = skipIndentedBlock(lines, flow.nextIdx, providerIndent);
      continue;
    }
    if (isBlockScalarHeader(rawTrim)) {
      providers[providerId] = provider;
      idx = skipIndentedBlock(lines, idx + 1, providerIndent);
      continue;
    }
    providers[providerId] = provider;
    idx = parseProviderBlock(lines, idx + 1, providerIndent, provider);
  }
  return { providers, nextIdx: idx };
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
      const matchedProv = providerNames.has(rawProv)
        ? rawProv
        : providerNames.has(baseProv)
          ? baseProv
          : null;
      if (!matchedProv) continue;
      if (result.has(matchedProv)) continue; // keep most recent cache entry
      try {
        const list = JSON.parse(row.models);
        if (!Array.isArray(list)) continue;
        result.set(
          matchedProv,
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

  // Custom providers configured in models.yml (even without an inline `models:` list)
  // may have models cached in models.db by omp; include them in the cache lookup.
  const catalogProviders = new Set([...llmAuthProviders, ...Object.keys(customProviders)]);
  const cachedMap = readCachedProviderModels(ompAgentDir, catalogProviders);
  const providers = [];

  // Neutral ordering: modelRoles.default provider, other modelRoles providers, then alphabetical
  const orderedNames = [...catalogProviders].sort((a, b) => {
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
