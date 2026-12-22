import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  formatQuotaSummaryLine,
  normalizeProviderId,
  getOmpUsageQuota,
} from '../lib/omp-quota.mjs';

test('formatQuotaSummaryLine: 多套餐拼接', () => {
  const quota = {
    ok: true,
    providers: [
      {
        provider: 'claude',
        title: 'Claude',
        accountLabel: 'ab***@example.com',
        windows: [
          { label: '5 hours', percent: 42.4 },
          { label: 'Weekly', percent: 80.6 },
        ],
      },
      {
        provider: 'openai-codex',
        title: 'OpenAI Codex',
        accountLabel: '',
        windows: [
          { label: '7 days', percent: 12.2 },
          { label: 'Monthly', percent: 100 },
        ],
      },
    ],
  };

  assert.equal(
    formatQuotaSummaryLine(quota),
    'Claude (ab***@example.com): 5h 42%, Weekly 81% | OpenAI Codex: 7d 12%, Monthly 100%',
  );
});

test('formatQuotaSummaryLine: 空或失败输入返回 null', () => {
  assert.equal(formatQuotaSummaryLine(null), null);
  assert.equal(formatQuotaSummaryLine(undefined), null);
  assert.equal(
    formatQuotaSummaryLine({
      ok: false,
      providers: [{ provider: 'claude', windows: [{ label: '5h', percent: 10 }] }],
    }),
    null,
  );
  assert.equal(
    formatQuotaSummaryLine({
      ok: true,
      providers: [{ provider: 'claude', windows: [] }],
      windows: [],
    }),
    null,
  );
  assert.equal(
    formatQuotaSummaryLine({
      ok: true,
      providers: [],
      windows: [{ label: 'daily', percent: 5 }],
    }),
    'daily 5%',
  );
});

test('formatQuotaSummaryLine: activeProvider 别名置前', () => {
  const aliasCases = [
    ['claude', 'anthropic'],
    ['codex', 'openai-codex'],
    ['gemini', 'google'],
    ['copilot', 'github-copilot'],
  ];

  for (const [alias, canonical] of aliasCases) {
    assert.equal(normalizeProviderId(alias), canonical);

    const quota = {
      ok: true,
      providers: [
        {
          provider: 'other',
          title: 'Other',
          windows: [{ label: '5h', percent: 10 }],
        },
        {
          provider: canonical,
          title: 'Target',
          windows: [{ label: '5h', percent: 20 }],
        },
      ],
    };

    assert.equal(
      formatQuotaSummaryLine(quota, alias),
      'Target: 5h 20% | Other: 5h 10%',
      `activeProvider alias ${alias} 应命中 ${canonical}`,
    );
    assert.equal(formatQuotaSummaryLine(quota), 'Other: 5h 10% | Target: 5h 20%');
  }
});

test('getOmpUsageQuota: 缺少 omp 可执行文件时优雅降级', async () => {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'agy-omp-test-'));
  const emptyBin = path.join(rootDir, 'empty-bin');
  mkdirSync(emptyBin, { recursive: true });

  const keys = ['OMP_BIN', 'PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'];
  const saved = {};
  for (const key of keys) saved[key] = process.env[key];

  try {
    process.env.OMP_BIN = path.join(
      rootDir,
      'missing-bin',
      process.platform === 'win32' ? 'omp.exe' : 'omp',
    );
    process.env.PATH = emptyBin;
    process.env.HOME = path.join(rootDir, 'home');
    process.env.USERPROFILE = path.join(rootDir, 'home');
    process.env.LOCALAPPDATA = path.join(rootDir, 'localappdata');
    process.env.APPDATA = path.join(rootDir, 'appdata');

    const quota = await getOmpUsageQuota({ refresh: true });

    assert.equal(quota.ok, false);
    assert.equal(quota.configured, false);
    assert.equal(typeof quota.error, 'string');
    assert.equal(quota.error.length > 0, true);
    assert.deepEqual(quota.providers, []);
    assert.deepEqual(quota.windows, []);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    rmSync(rootDir, { recursive: true, force: true });
  }
});
