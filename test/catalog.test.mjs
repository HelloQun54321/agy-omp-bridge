import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseCustomModelsYml, loadOmpCatalog } from '../lib/catalog.mjs';

test('parseCustomModelsYml: 2 空格与 4 空格缩进', () => {
  const yaml2 = `providers:
  gw-two:
    name: Gateway Two
    api: openai-completions
    baseUrl: https://two.example.invalid/v1
    models:
      - id: m1
        name: Model One
        reasoning: true
        contextWindow: 128000
        maxTokens: 8192
      - id: m2
`;
  const parsed2 = parseCustomModelsYml(yaml2);
  assert.deepEqual(Object.keys(parsed2), ['gw-two']);
  assert.deepEqual(parsed2['gw-two'], {
    id: 'gw-two',
    name: 'Gateway Two',
    api: 'openai-completions',
    baseUrl: 'https://two.example.invalid/v1',
    source: 'models.yml',
    models: [
      { id: 'm1', name: 'Model One', reasoning: true, contextWindow: 128000, maxTokens: 8192 },
      { id: 'm2', name: 'm2', reasoning: false, contextWindow: null, maxTokens: null },
    ],
  });

  const yaml4 = `providers:
    gw-four:
        name: Gateway Four
        models:
            - id: f1
              name: Four One
              reasoning: false
              contextWindow: 64000
              maxTokens: 4096
`;
  const parsed4 = parseCustomModelsYml(yaml4);
  assert.deepEqual(parsed4['gw-four'], {
    id: 'gw-four',
    name: 'Gateway Four',
    api: null,
    baseUrl: null,
    source: 'models.yml',
    models: [
      { id: 'f1', name: 'Four One', reasoning: false, contextWindow: 64000, maxTokens: 4096 },
    ],
  });
});

test('parseCustomModelsYml: CRLF、引号内 #/:、注释与不暴露 apiKey', () => {
  const yaml = [
    'providers:',
    '  "gw:one":',
    '    name: "Gateway #1: Primary"',
    '    baseUrl: "https://gw.example.invalid:8443/v1" # trailing comment',
    '    apiKey: "sk-secret-value-1234567890"',
    '    models:',
    '      - id: q1',
    "        name: 'Single #quoted: name'",
    '',
  ].join('\r\n');

  const parsed = parseCustomModelsYml(yaml);
  assert.deepEqual(Object.keys(parsed), ['gw:one']);
  const provider = parsed['gw:one'];
  assert.equal(provider.id, 'gw:one');
  assert.equal(provider.name, 'Gateway #1: Primary');
  assert.equal(provider.baseUrl, 'https://gw.example.invalid:8443/v1');
  assert.equal(provider.models.length, 1);
  assert.equal(provider.models[0].id, 'q1');
  assert.equal(provider.models[0].name, 'Single #quoted: name');
  assert.equal(Object.prototype.hasOwnProperty.call(provider, 'apiKey'), false);
  const serialized = JSON.stringify(provider);
  assert.equal(serialized.includes('apiKey'), false);
  assert.equal(serialized.includes('sk-secret-value-1234567890'), false);
});

test('parseCustomModelsYml: 单/多行 flow 数组与 - { id: ... }', () => {
  const yaml = `providers:
  gw-flow:
    models: [{ id: "m#1:pro", name: "Model #1: Pro", reasoning: true, contextWindow: 128000 }, { id: m2, maxTokens: 4096, reasoning: false }]
  gw-multi:
    models: [
      { id: a1, name: "Alpha One", reasoning: true }, # inline comment
      { id: a2, contextWindow: 32000 }
    ]
  gw-dash:
    models:
      - { id: d1, name: "Dash One", reasoning: true, maxTokens: 1024 }
      - { id: d2 }
`;

  const parsed = parseCustomModelsYml(yaml);

  assert.deepEqual(parsed['gw-flow'].models, [
    { id: 'm#1:pro', name: 'Model #1: Pro', reasoning: true, contextWindow: 128000, maxTokens: null },
    { id: 'm2', name: 'm2', reasoning: false, contextWindow: null, maxTokens: 4096 },
  ]);
  assert.deepEqual(parsed['gw-multi'].models, [
    { id: 'a1', name: 'Alpha One', reasoning: true, contextWindow: null, maxTokens: null },
    { id: 'a2', name: 'a2', reasoning: false, contextWindow: 32000, maxTokens: null },
  ]);
  assert.deepEqual(parsed['gw-dash'].models, [
    { id: 'd1', name: 'Dash One', reasoning: true, contextWindow: null, maxTokens: 1024 },
    { id: 'd2', name: 'd2', reasoning: false, contextWindow: null, maxTokens: null },
  ]);
});

test('parseCustomModelsYml: 多行 | / > 块标量', () => {
  const yaml = `providers:
  gw-literal:
    name: |
      Line One
      Line Two
    baseUrl: |
      https://literal.example.invalid/v1
  gw-folded:
    name: >-
      Folded
      Gateway
    api: openai
`;

  const parsed = parseCustomModelsYml(yaml);
  assert.equal(parsed['gw-literal'].name, 'Line One\nLine Two');
  assert.equal(parsed['gw-literal'].baseUrl, 'https://literal.example.invalid/v1');
  assert.equal(parsed['gw-folded'].name, 'Folded Gateway');
  assert.equal(parsed['gw-folded'].api, 'openai');
});

const CATALOG_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_OAUTH_TOKEN',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'COPILOT_GITHUB_TOKEN',
  'OPENROUTER_API_KEY',
  'DEEPSEEK_API_KEY',
  'GROQ_API_KEY',
  'MISTRAL_API_KEY',
  'XAI_API_KEY',
  'ZAI_API_KEY',
  'OPENCODE_API_KEY',
  'OPENCODE_GO_API_KEY',
];

function createCatalogFixture(rootDir) {
  const agentDir = path.join(rootDir, 'agent');
  mkdirSync(agentDir, { recursive: true });

  writeFileSync(
    path.join(agentDir, 'config.yml'),
    `modelRoles:
  default: zeta/default-model:high
  smol: alpha/small-model
  task: anthropic/claude-env
  other: beta/beta-model
  web: web/search
`,
    'utf8',
  );

  writeFileSync(
    path.join(agentDir, 'models.yml'),
    `providers:
  localgw:
    name: Local Gateway
    api: openai-completions
    baseUrl: https://local.invalid/v1
`,
    'utf8',
  );

  const agentDb = new DatabaseSync(path.join(agentDir, 'agent.db'));
  agentDb.exec('CREATE TABLE auth_credentials (provider TEXT, data TEXT, disabled_cause TEXT)');
  const insertAuth = agentDb.prepare(
    'INSERT INTO auth_credentials (provider, data, disabled_cause) VALUES (?, ?, ?)',
  );
  insertAuth.run('zeta', JSON.stringify({ key: 'dummy-zeta-secret-value-1234' }), null);
  insertAuth.run('beta', JSON.stringify({ access: 'dummy-beta-access-token-5678' }), null);
  insertAuth.run('tavily', JSON.stringify({ key: 'dummy-tavily-secret-value-9012' }), null);
  insertAuth.run('disabled-prov', JSON.stringify({ key: 'dummy-disabled-secret-3456' }), 'expired');
  agentDb.close();

  const modelsDb = new DatabaseSync(path.join(agentDir, 'models.db'));
  modelsDb.exec('CREATE TABLE model_cache (provider_id TEXT, updated_at INTEGER, models TEXT)');
  const insertModels = modelsDb.prepare(
    'INSERT INTO model_cache (provider_id, updated_at, models) VALUES (?, ?, ?)',
  );
  insertModels.run(
    'zeta',
    100,
    JSON.stringify([
      { id: 'other-zeta', name: 'Other Zeta', reasoning: false },
      { id: 'default-model', name: 'Default Zeta', reasoning: true, contextWindow: 200000, maxTokens: 16384 },
    ]),
  );
  insertModels.run(
    'localgw:regional',
    200,
    JSON.stringify([
      { id: 'qwen-local', name: 'Qwen Local', reasoning: true, contextWindow: 32768, maxTokens: 2048 },
      { id: 'second-local', name: 'Second Local' },
    ]),
  );
  modelsDb.close();

  return agentDir;
}

test('loadOmpCatalog: 环境变量 Provider、默认角色排序与 models.db 缓存发现', () => {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'agy-omp-test-'));
  const savedEnv = {};
  for (const key of CATALOG_ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }

  try {
    const agentDir = createCatalogFixture(rootDir);
    process.env.ANTHROPIC_API_KEY = 'dummy-anthropic-env-key';

    const catalog = loadOmpCatalog(agentDir);

    assert.equal(catalog.ompAgentDir, agentDir);
    assert.equal(catalog.defaultRoleModel, 'zeta/default-model');
    assert.equal(catalog.defaultRoleThinking, 'high');
    assert.equal(catalog.smolRoleModel, 'alpha/small-model');

    // 中立排序：default 角色 Provider 置首，其余角色 Provider 次之，再按名称排序
    assert.deepEqual(
      catalog.providers.map((p) => p.id),
      ['zeta', 'alpha', 'anthropic', 'beta', 'localgw'],
    );

    const zeta = catalog.providers[0];
    assert.deepEqual(zeta.models.map((m) => m.id), ['default-model', 'other-zeta']);
    assert.equal(zeta.models[0].fullId, 'zeta/default-model');
    assert.equal(zeta.authenticated, true);
    assert.equal(zeta.sources.includes('agent.db'), true);
    assert.equal(zeta.sources.includes('config.yml'), true);

    // 环境变量 Provider 被发现
    const anthropic = catalog.providers.find((p) => p.id === 'anthropic');
    assert.ok(anthropic);
    assert.equal(anthropic.authenticated, true);
    assert.equal(anthropic.sources.includes('env'), true);
    assert.deepEqual(anthropic.models.map((m) => m.fullId), ['anthropic/claude-env']);

    // 无 inline models: 的自定义网关从 models.db 缓存发现（含 provider_id 带冒号后缀）
    const localgw = catalog.providers.find((p) => p.id === 'localgw');
    assert.ok(localgw);
    assert.equal(localgw.authenticated, true);
    assert.deepEqual(localgw.sources, ['models.yml']);
    assert.deepEqual(localgw.models.map((m) => m.id), ['qwen-local', 'second-local']);
    assert.equal(localgw.models[0].fullId, 'localgw/qwen-local');
    assert.equal(localgw.models[0].contextWindow, 32768);

    // 搜索类凭据与 disabled_cause 非空凭据不入列
    assert.equal(catalog.providers.some((p) => p.id === 'tavily'), false);
    assert.equal(catalog.providers.some((p) => p.id === 'disabled-prov'), false);

    // Provider 载荷不得暴露任何密钥
    const serialized = JSON.stringify(catalog.providers);
    assert.equal(serialized.includes('dummy-zeta-secret-value-1234'), false);
    assert.equal(serialized.includes('dummy-beta-access-token-5678'), false);
    assert.equal(serialized.includes('dummy-anthropic-env-key'), false);
    assert.equal(catalog.secrets.includes('dummy-zeta-secret-value-1234'), true);
    assert.equal(catalog.secrets.includes('dummy-beta-access-token-5678'), true);
  } finally {
    for (const key of CATALOG_ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    rmSync(rootDir, { recursive: true, force: true });
  }
});
