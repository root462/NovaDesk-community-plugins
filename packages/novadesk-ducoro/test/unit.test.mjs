import assert from 'node:assert/strict';
import test from 'node:test';
import { access, chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearBackupFiles, previewBackupDeletion } from '../lib/backup-files.mjs';
import { backupMetadata, pruneBackups, updateBackupMetadata } from '../lib/backup-metadata.mjs';
import { createBridgeLogger } from '../lib/bridge-logger.mjs';
import { createScheduler } from '../lib/bridge-scheduler.mjs';
import { createCommandRunner } from '../lib/command-runner.mjs';
import { withCommandRecovery } from '../lib/command-recovery.mjs';
import { contentChanges } from '../lib/content-preview.mjs';
import { inspectDrift, rollbackDraft } from '../lib/control-center.mjs';
import { withDraftLock } from '../lib/draft-lock.mjs';
import { clearFileCache, fileMetrics, readCachedFile } from '../lib/file-cache.mjs';
import { writeFileAtomic } from '../lib/fs-atomic.mjs';
import { cleanLocalRecords, previewLocalRecords } from '../lib/local-records.mjs';
import { inspectSyncLock } from '../lib/lock-diagnostics.mjs';
import { resolveCapabilityMappings } from '../lib/model-capabilities.mjs';
import { createModelSync } from '../lib/model-sync.mjs';
import { classifyFailure, readOperationControls } from '../lib/operation-controls.mjs';
import { validateOptions } from '../lib/options.mjs';
import { createOperationStore } from '../lib/operation-store.mjs';
import { createReadCoordinator } from '../lib/performance.mjs';
import { accountRevision, planAccountConnector, samePolicy } from '../lib/account-plan.mjs';
import { syncAccountConnectors } from '../lib/account-connectors.mjs';
import { desiredResources, mapServer } from '../lib/resource-plan.mjs';
import { findUnavailableAssignments, planResourceScopes, scopedLibrary } from '../lib/resource-scopes.mjs';
import { createSkillArtifacts } from '../lib/skill-artifacts.mjs';
import { acquireSyncLock } from '../lib/sync-lock.mjs';
import { readSkillBundle, skillFingerprint } from '../lib/skill-bundle.mjs';
import { deleteStateBackup, readManagedState, restoreStateBackup, saveManagedState } from '../lib/state-store.mjs';
import { buildSyncPreview } from '../lib/sync-preview.mjs';
import { mergeInstructions, createTotalSync } from '../lib/total.mjs';
import { verifyConfiguration } from '../lib/verification.mjs';
import { createFallbackPoll, sourceFingerprint } from '../lib/watch-fallback.mjs';
import { resolveLocalDucoroHome } from '../lib/local-home.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';
import { sha256, stableStringify } from '../lib/utils.mjs';
import * as PlanRules from '../lib/plan-rules.mjs';
import '../ui/i18n.js';
import '../ui/defaults.js';
import '../ui/model.js';
import '../ui/plans.js';

test('createCommandRunner preserves GATEWAY_SUPERSEDED code when gateway signal aborts read', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-runner-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = join(dir, 'slow-cli');
  await writeFile(cli, '#!/usr/bin/env node\nsetTimeout(() => {}, 10000);\n', { mode: 0o700 });

  const controller = new AbortController();
  const run = createCommandRunner({
    opts: { cli },
    dryRun: false,
    rememberSecret: () => {},
    log: () => {},
    getGatewaySignal: () => controller.signal,
    gatewayAbortError: () =>
      Object.assign(new Error('gateway sync superseded by a resource change'), {
        name: 'AbortError',
        code: 'GATEWAY_SUPERSEDED',
      }),
  });

  const promise = run(['connections', 'get', 'novadesk-ducoro'], { timeoutMs: 5000 });
  setTimeout(() => controller.abort(), 25);
  await assert.rejects(promise, error => {
    assert.equal(error.code, 'GATEWAY_SUPERSEDED');
    assert.equal(error.outcomeUnknown, true);
    return true;
  });
});

test('verifyConfiguration reuses a single agent list call across models and instructions', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-verify-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await mkdir(paths.ducoroHome, { recursive: true });
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: { agents: ['ducoro'] } })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
    writeFile(paths.instructions, '<!-- novadesk:begin -->\nKeep concise.\n<!-- novadesk:end -->\n'),
  ]);

  let agentListCalls = 0;
  const bot = {
    id: 'agt-alpha',
    name: 'Alpha',
    profile: '\n\n<!-- novadesk-ducoro-total:begin -->\nKeep concise.\n<!-- novadesk-ducoro-total:end -->\n',
    modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'baseline' },
  };
  const run = async args => {
    const cmd = args.join(' ');
    if (cmd === 'agent list') {
      agentListCalls++;
      return { ok: true, json: [bot] };
    }
    if (cmd === 'agent get agt-alpha') return { ok: true, json: bot };
    if (cmd === 'connections list --with-status') {
      return { ok: true, json: [{ slug: DEFAULTS.connectionSlug, defaultModel: 'baseline', baseUrl: 'http://127.0.0.1:19999/v1' }] };
    }
    if (cmd === 'info') return { ok: true, json: { paths: { ducoroHome: paths.ducoroHome } } };
    return { ok: true, json: {} };
  };

  const result = await verifyConfiguration({
    options: {
      ...DEFAULTS,
      syncConnection: true,
      syncAgentModels: true,
      syncInstructions: true,
      syncMcp: false,
      syncSkills: false,
      syncSubagents: false,
    },
    state: {
      connection: { slug: DEFAULTS.connectionSlug, baseUrl: 'http://127.0.0.1:19999/v1' },
      total: {
        profiles: {
          'agt-alpha': {
            block: '\n\n<!-- novadesk-ducoro-total:begin -->\nKeep concise.\n<!-- novadesk-ducoro-total:end -->\n',
          },
        },
        files: {},
      },
    },
    run,
    paths,
  });

  assert.equal(agentListCalls, 1);
  assert.equal(result.rows.find(r => r.feature === 'models' && r.target === 'agt-alpha').status, 'verified');
  assert.equal(result.rows.find(r => r.feature === 'instructions' && r.target === 'agt-alpha').status, 'verified');
});

test('resolveCapabilityMappings handles group expansion, cycles, provider priority, overrides, and capability mismatches', () => {
  const catalog = [
    { provider: 'openrouter', id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet', contextWindow: 200000 },
    { provider: 'anthropic', id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet', contextWindow: 200000 },
    { provider: 'openai', id: 'gpt-4o', name: 'GPT-4o', contextWindow: 128000, thinkingCapability: { depths: ['high'] } },
  ];
  const providers = {
    providers: [
      { id: 'vendor-a', models: [{ id: 'claude-3-7-sonnet', context: 200000, efforts: [] }] },
      { id: 'vendor-b', models: [{ id: 'gpt-4o', context: 64000, efforts: ['low'] }] },
    ],
    groups: [
      { id: 'sonnet', members: ['vendor-a/claude-3-7-sonnet'] },
      { id: 'gpt', members: ['vendor-b/gpt-4o'] },
      { id: 'loop-a', members: ['group/loop-b'] },
      { id: 'loop-b', members: ['group/loop-a'] },
    ],
  };

  const result = resolveCapabilityMappings({
    ids: ['group/sonnet', 'group/gpt', 'group/loop-a', 'vendor-a/claude-3-7-sonnet'],
    catalog,
    providers,
    officialProviders: ['openai', 'anthropic'],
    overrides: { 'vendor-a/claude-3-7-sonnet': 'openrouter/claude-3-7-sonnet' },
  });

  assert.equal(result.refs['group/sonnet'], 'anthropic/claude-3-7-sonnet');
  assert.equal(result.entries.find(e => e.id === 'group/sonnet').source, 'automatic');
  assert.equal(result.entries.find(e => e.id === 'group/gpt').status, 'capability-mismatch');
  assert.ok(result.entries.find(e => e.id === 'group/gpt').warnings.includes('reference-context-exceeds-member-limit'));
  assert.equal(result.entries.find(e => e.id === 'group/loop-a').status, 'cyclic-group');
  assert.equal(result.refs['vendor-a/claude-3-7-sonnet'], 'openrouter/claude-3-7-sonnet');
  assert.equal(result.entries.find(e => e.id === 'vendor-a/claude-3-7-sonnet').source, 'option');
});

test('account-plan and syncAccountConnectors detect external conflicts and restore previous policies', async () => {
  const previous = { allow: ['read'], deny: ['delete'] };
  const want = { allow: ['read', 'write'], deny: [] };
  const conflictPlan = planAccountConnector(
    { allow: ['read', 'admin'], deny: [] },
    want,
    { previous, applied: want },
  );
  assert.equal(conflictPlan.conflict, true);
  assert.equal(conflictPlan.action, 'conflict');

  const connectorStore = { 'agt-alpha': { github: { ...previous } } };
  const commands = [];
  const state = {};
  const run = async args => {
    commands.push(args);
    const cmd = args.join(' ');
    if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-alpha', modelPreference: { runtime: 'pi-agent' } }] };
    if (cmd === 'agent connector list agt-alpha') {
      return {
        ok: true,
        json: Object.entries(connectorStore['agt-alpha']).map(([slug, p]) => ({ slug, ...p })),
      };
    }
    if (cmd === 'mcp catalog status github') return { ok: true, json: { status: 'connected' } };
    if (cmd === 'mcp catalog tools github') return { ok: true, json: [{ slug: 'read' }, { slug: 'write' }] };
    if (args[2] === 'update') {
      const allow = args[args.indexOf('--allow') + 1].split(',').filter(Boolean);
      const denyIdx = args.indexOf('--deny');
      const deny = denyIdx >= 0 ? args[denyIdx + 1].split(',').filter(Boolean) : [];
      connectorStore['agt-alpha'].github = { allow, deny };
      return { ok: true, json: {} };
    }
    throw Error('Unexpected command ' + cmd);
  };

  await syncAccountConnectors({
    options: { syncMcp: true, accountConnectors: { 'agt-alpha': { github: want } } },
    state,
    run,
    save: async () => {},
  });
  assert.equal(samePolicy(connectorStore['agt-alpha'].github, want), true);
  assert.equal(samePolicy(state.accountConnectors['agt-alpha'].github.previous, previous), true);

  // Removing the plugin assignment restores the prior user policy instead of deleting it.
  await syncAccountConnectors({
    options: { syncMcp: true, accountConnectors: {} },
    state,
    run,
    save: async () => {},
  });
  assert.equal(samePolicy(connectorStore['agt-alpha'].github, previous), true);
  assert.equal(state.accountConnectors['agt-alpha'], undefined);
  assert.ok(commands.some(c => c[2] === 'update'));
});

test('lib/plan-rules.mjs and ui/plans.js maintain parity across all operations', async () => {
  await globalThis.DucoroUIReady;
  const options = {
    ...DEFAULTS,
    modelScope: 'agents',
    mcpScope: 'agents',
    skillsScope: 'agents',
    botPlansCatalog: {
      writer: { name: 'Writer', model: 'gpt-4o', mcp: ['glossary'], skills: ['style'], instructions: 'Write clearly.' },
    },
    botPlans: { 'agt-a': 'writer', 'agt-b': 'writer' },
    botModels: { 'agt-b': 'claude-3' },
    resourceAssignments: { 'agt-b': { mcp: [] } },
    botInstructions: { 'agt-b': 'Extra rule.' },
    planTrial: {
      planId: 'writer',
      botId: 'agt-a',
      candidate: { name: 'Writer', model: 'o3', mcp: ['glossary'], skills: [] },
    },
  };
  const inventory = { defaultModel: 'baseline', library: { mcp: [{ name: 'glossary' }], skills: [{ name: 'style' }] } };

  assert.deepEqual(PlanRules.resolve(options), globalThis.DucoroPlans.resolve(options));
  for (const id of ['global', 'agt-a', 'agt-b']) {
    for (const kind of ['model', 'mcp', 'skills', 'instructions']) {
      assert.deepEqual(PlanRules.source(options, id, kind), globalThis.DucoroPlans.source(options, id, kind));
    }
  }
  assert.deepEqual(
    PlanRules.copyEffective(options, 'agt-a', ['agt-b'], ['model', 'mcp', 'skills'], inventory),
    globalThis.DucoroPlans.copyEffective(options, 'agt-a', ['agt-b'], ['model', 'mcp', 'skills'], inventory),
  );
  assert.deepEqual(PlanRules.clearOverrides(options, 'agt-b'), globalThis.DucoroPlans.clearOverrides(options, 'agt-b'));

  const legacyDraft = {
    selected: 'writer',
    dirty: true,
    targets: ['agt-a'],
    values: ['Writer', '', 'glossary', '', 'Write clearly.'],
  };
  assert.deepEqual(
    PlanRules.editorSnapshot(legacyDraft, options),
    globalThis.DucoroPlans.editorSnapshot(legacyDraft, options),
  );
});

test('stableStringify sorts keys deterministically by code point in backend and UI', async () => {
  await globalThis.DucoroUIReady;
  const sample = { b: 1, A_1: 2, a: 3, B: 4 };
  const expected = '{"A_1":2,"B":4,"a":3,"b":1}';
  assert.equal(stableStringify(sample), expected);
  assert.equal(globalThis.DucoroUI.stable(sample), expected);
});

test('resolveLocalDucoroHome validates local server URL and matching home path', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-home-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = async () => ({ ok: true, json: { paths: { ducoroHome: dir } } });
  const resolved = await resolveLocalDucoroHome({
    paths: { ducoroHome: dir },
    run,
    env: { DUCORO_SERVER_URL: 'http://127.0.0.1:4100' },
  });
  assert.ok(resolved);

  await assert.rejects(
    resolveLocalDucoroHome({
      paths: { ducoroHome: dir },
      run,
      env: { DUCORO_SERVER_URL: 'https://remote.example:4100' },
      notLocalMessage: 'not local',
    }),
    /not local/,
  );

  await assert.rejects(
    resolveLocalDucoroHome({
      paths: { ducoroHome: dir },
      run: async () => ({ ok: true, json: { paths: { ducoroHome: tmpdir() } } }),
      env: {},
      notLocalMessage: 'not local',
    }),
    /not local/,
  );
});

test('Plans.resolve avoids empty resourceAssignments and scopes ignore non-resource plans', async () => {
  await globalThis.DucoroUIReady;
  const options = {
    ...DEFAULTS,
    mcpScope: 'agents',
    skillsScope: 'agents',
    botPlansCatalog: {
      modelOnly: { name: 'Model Only', model: 'gpt-4o', instructions: 'Follow style.' },
    },
    botPlans: { 'agt-claude': 'modelOnly', 'agt-other': 'modelOnly' },
  };
  const resolved = PlanRules.resolve(options);
  assert.deepEqual(resolved, globalThis.DucoroPlans.resolve(options));
  assert.deepEqual(resolved.resourceAssignments, {});

  const bots = [
    { id: 'agt-claude', modelPreference: { runtime: 'claude-code', connectionSlug: 'other' } },
    { id: 'agt-other', modelPreference: { runtime: 'pi-agent', connectionSlug: 'other' } },
    { id: 'agt-mine', modelPreference: { runtime: 'pi-agent', connectionSlug: options.connectionSlug } },
  ];
  const scopes = planResourceScopes(resolved, bots);
  assert.deepEqual(scopes.targets, ['agt-mine']);
  assert.deepEqual(scopes.mcpScopes, ['agt-mine']);
  assert.deepEqual(scopes.skillScopes, ['agt-mine']);
});

test('resolveCapabilityMappings handles null existing refs and ignores inherited prototype keys', () => {
  const catalog = [{ provider: 'anthropic', id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet', contextWindow: 200000 }];
  const nullResult = resolveCapabilityMappings({
    ids: ['vendor-a/claude-3-7-sonnet'],
    catalog,
    existing: null,
  });
  assert.equal(nullResult.refs['vendor-a/claude-3-7-sonnet'], 'anthropic/claude-3-7-sonnet');

  const proto = Object.create({ 'vendor-a/claude-3-7-sonnet': 'custom/injected' });
  const protoResult = resolveCapabilityMappings({
    ids: ['vendor-a/claude-3-7-sonnet'],
    catalog,
    existing: proto,
  });
  assert.equal(protoResult.entries[0].source, 'automatic');
  assert.equal(protoResult.refs['vendor-a/claude-3-7-sonnet'], 'anthropic/claude-3-7-sonnet');
});

test('backupMetadata, pruneBackups, and updateBackupMetadata tolerate corrupt metadata files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-meta-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ids = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
  for (const id of ids) await writeFile(join(dir, `${id}.json`), '{}');
  await writeFile(join(dir, `${ids[0]}.meta.json`), '{corrupt-json');
  await writeFile(join(dir, `${ids[1]}.meta.json`), 'null');

  assert.deepEqual(await backupMetadata(dir, ids[0]), { name: '', note: '', retained: false });
  assert.deepEqual(await backupMetadata(dir, ids[0], { corruptRetained: true }), { name: '', note: '', retained: true });

  await pruneBackups(dir, ids, 0);
  await access(join(dir, `${ids[0]}.json`));
  await access(join(dir, `${ids[1]}.json`));
  await assert.rejects(access(join(dir, `${ids[2]}.json`)), { code: 'ENOENT' });

  const repaired = await updateBackupMetadata(dir, ids[0], { name: 'Repaired', note: 'Fixed', retained: false });
  assert.equal(repaired.name, 'Repaired');
  assert.deepEqual(await backupMetadata(dir, ids[0]), repaired);
});

test('writeFileAtomic succeeds with syncDir enabled', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-atomic-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'nested', 'state.json');
  await writeFileAtomic(file, '{"v":2}', { syncDir: true });
  await access(file);
});

test('createBridgeLogger hardens isNotFound and single-pass redaction', () => {
  const logger = createBridgeLogger({ diagnostics: { retry: () => {} }, maxTrackedKeys: 2 });
  assert.equal(logger.isNotFound({ ok: false, code: -1, stderr: 'No such file or directory' }), false);
  assert.equal(logger.isNotFound({ ok: false, code: 1, outcomeUnknown: true, stderr: 'not_found' }), false);
  assert.equal(logger.isNotFound({ ok: false, code: 1, errorCode: 'ENOENT', stderr: 'not_found' }), false);
  assert.equal(logger.isNotFound({ ok: false, code: 1, stderr: 'env: node: No such file or directory' }), false);
  assert.equal(logger.isNotFound({ ok: false, code: 1, json: { error: { code: 'not_found', message: 'Agent agt-1 not found' } } }), true);
  assert.equal(logger.isNotFound({ ok: false, code: 1, stderr: 'no mcp server found' }), true);

  logger.rememberSecret('super-secret-primary-key');
  logger.rememberSecret('a', { primary: false });
  logger.rememberSecret('1', { primary: false });
  logger.rememberSecret('-y', { primary: false });
  logger.rememberSecret('cli-value-long-1', { primary: false });
  logger.rememberSecret('cli-value-long-2', { primary: false });
  logger.rememberSecret('cli-value-long-3', { primary: false });
  assert.equal(logger.redact('failed with super-secret-primary-key and a -y 1'), 'failed with [redacted] and a -y 1');

  const shortSecretLogger = createBridgeLogger({ diagnostics: { retry: () => {} } });
  shortSecretLogger.rememberSecret('re');
  assert.equal(shortSecretLogger.redact('repeat re'), '[redacted]peat [redacted]');
});

test('createCommandRunner preserves ETIMEDOUT when abort fires during cleanup window', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-timeout-abort-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = join(dir, 'slow-cli');
  await writeFile(cli, '#!/usr/bin/env node\nprocess.on("SIGTERM", () => {});\nsetTimeout(() => {}, 10000);\n', { mode: 0o700 });

  const controller = new AbortController();
  const run = createCommandRunner({
    opts: { cli },
    dryRun: false,
    rememberSecret: () => {},
    log: () => {},
    getGatewaySignal: () => null,
    gatewayAbortError: () => new Error('superseded'),
  });

  setTimeout(() => controller.abort(), 80);
  const result = await run(['agent', 'list'], { timeoutMs: 30, signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'ETIMEDOUT');
});

test('createReadCoordinator isolates reads during writes, shares reads across timeouts, and caches within round', async () => {
  let seq = 0;
  let releaseWrite;
  const writeGate = new Promise(resolve => { releaseWrite = resolve; });
  let calls = 0;
  const run = async (args) => {
    calls++;
    if (args[0] === 'agent' && args[1] === 'connector' && args[2] === 'update') {
      await writeGate;
      seq++;
      return { ok: true, json: {} };
    }
    if (args[0] === 'agent' && args[1] === 'connector' && args[2] === 'list') {
      const snap = seq;
      await new Promise(resolve => setTimeout(resolve, 30));
      return { ok: true, json: { seq: snap } };
    }
    return { ok: true, json: { cmd: args.join(' ') } };
  };
  const coordinated = createReadCoordinator(run);

  const writePromise = coordinated(['agent', 'connector', 'update', 'agt-1']);
  const staleReadPromise = coordinated(['agent', 'connector', 'list', 'agt-1']);
  releaseWrite();
  await writePromise;
  const freshRead = await coordinated(['agent', 'connector', 'list', 'agt-1']);
  const staleRead = await staleReadPromise;
  assert.equal(staleRead.json.seq, 0);
  assert.equal(freshRead.json.seq, 1);

  calls = 0;
  const [a, b] = await Promise.all([
    coordinated(['mcp', 'show', 'glossary'], { timeoutMs: 5000 }),
    coordinated(['mcp', 'show', 'glossary'], { timeoutMs: 20000 }),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);

  coordinated.beginRound();
  await coordinated(['credentials', 'list']);
  await coordinated(['credentials', 'list']);
  await coordinated(['agent', 'subagents', 'agt-1']);
  await coordinated(['agent', 'subagents', 'agt-1']);
  assert.equal(calls, 3);
  coordinated.endRound();
});

test('validateOptions blocks CLI flag and separator injection in slugs and capability refs', () => {
  const errors = validateOptions({
    ...DEFAULTS,
    connectionSlug: '--all',
    mcpToolsSlug: 'bad slug',
    modelCapabilityRefs: { 'a,b=c': 'openai/gpt-4o' },
  });
  assert.ok(errors.some(e => e.field === 'connectionSlug' && e.code === 'slug-invalid'));
  assert.ok(errors.some(e => e.field === 'mcpToolsSlug' && e.code === 'slug-invalid'));
  assert.ok(errors.some(e => e.field === 'modelCapabilityRefs' && e.code === 'reference-invalid'));
});

test('createFallbackPoll and sourceFingerprint preserve backoff state and deterministic order', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-fallback-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'b.txt'), 'b');
  await writeFile(join(dir, 'a.txt'), 'a');

  const fp1 = await sourceFingerprint([dir]);
  const fp2 = await sourceFingerprint([dir]);
  assert.equal(fp1, fp2);

  let changes = 0;
  let current = 'v1';
  const poll = createFallbackPoll({
    fingerprint: async () => current,
    refresh: async () => {},
    changed: () => { changes++; },
  });
  assert.equal(await poll({ skipRefresh: true, backoff: false }), 1000);
  assert.equal(await poll({ backoff: true }), 2000);
  poll.reset();
  assert.equal(await poll({ backoff: false }), 1000);
  current = 'v2';
  assert.equal(await poll({ backoff: true }), 1000);
  assert.equal(changes, 1);
});

test('createScheduler respects probe backoff, earlier retry deadlines, and high-priority coalescing', async () => {
  const reasons = [];
  let pendingProbes = false;
  let resolveRun;
  let runGate = new Promise(resolve => { resolveRun = resolve; });
  const scheduler = createScheduler({
    diagnostics: { retry: () => {} },
    progress: { fail: () => {} },
    manualRetries: { add: () => true },
    syncAll: async (reason) => {
      reasons.push(reason);
      if (reasons.length === 1) await runGate;
      return true;
    },
    interruptGatewayReads: () => {},
    log: () => {},
    isWatching: () => true,
    onDirtyFeature: () => {},
    hasPendingProbes: () => pendingProbes,
  });

  // Coalescing preserves high-priority page-retry over file-change while running.
  scheduler.trigger('file-change', 0);
  await new Promise(resolve => setTimeout(resolve, 15));
  scheduler.trigger('page-retry', 0);
  resolveRun();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(reasons, ['file-change', 'page-retry']);

  // Shorter retry deadline preempts a long deferred backoff timer.
  scheduler.requestRetry('mcp-sync', 5000);
  scheduler.requestRetry('gateway-sync', 0);
  await new Promise(resolve => setTimeout(resolve, 320));
  assert.ok(reasons.some(r => r === 'retry:gateway-sync'));

  // Pending probes prevent resetting retryDelay prematurely.
  pendingProbes = true;
  scheduler.reset();
  scheduler.trigger('startup', 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  scheduler.requestRetry('mcp-probe');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.ok(reasons.includes('retry:mcp-probe'));
  scheduler.clearTimers();
});

test('createModelSync throws GATEWAY_SUPERSEDED cleanly when superseded without recording failed operation', async () => {
  const state = { operations: {} };
  const operations = createOperationStore({ getState: () => state, save: async () => {} });
  let current = true;
  let retried = 0;
  const modelSync = createModelSync({
    operations,
    opts: { ...DEFAULTS, syncAgentModels: true, dryRun: false },
    run: async (args) => {
      if (args.join(' ') === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'a' } }] };
      if (args.join(' ') === 'connections list --with-status') {
        current = false;
        return { ok: true, json: [{ slug: DEFAULTS.connectionSlug, defaultModel: 'b', baseUrl: 'http://127.0.0.1:1/v1', models: ['b'], modelCapabilityRefs: {}, availableModelInfos: [{ id: 'b' }] }] };
      }
      return { ok: true, json: {} };
    },
    getState: () => state,
    save: async () => {},
    requestRetry: () => { retried++; },
    log: () => {},
    isCurrent: () => current,
  });

  await assert.rejects(
    modelSync.sync({ slug: DEFAULTS.connectionSlug, defaultModel: 'b', baseUrl: 'http://127.0.0.1:1/v1', models: ['b'], modelCapabilityRefs: {} }),
    error => error.code === 'GATEWAY_SUPERSEDED',
  );
  assert.equal(retried, 0);
  assert.deepEqual(state.operations, {});
});

test('syncAccountConnectors releases keepExternal revocation ownership and keeps revision stable across pending writes', async () => {
  const previous = { allow: ['read'], deny: [] };
  const external = { allow: ['read', 'admin'], deny: [] };
  const state = {
    accountConnectors: {
      'agt-1': {
        github: { previous, applied: { allow: ['read'], deny: [] } },
      },
    },
  };
  const rev = accountRevision(state.accountConnectors['agt-1'].github);
  assert.equal(accountRevision({ ...state.accountConnectors['agt-1'].github, pending: external }), rev);

  const connectorStore = { 'agt-1': { github: external } };
  let failWriteOnce = true;
  const run = async args => {
    const cmd = args.join(' ');
    if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent' } }] };
    if (cmd === 'agent connector list agt-1') {
      return { ok: true, json: Object.entries(connectorStore['agt-1']).map(([slug, p]) => ({ slug, ...p })) };
    }
    if (cmd === 'mcp catalog status github') return { ok: true, json: { status: 'connected' } };
    if (cmd === 'mcp catalog tools github') return { ok: true, json: [{ slug: 'read' }, { slug: 'admin' }] };
    if (args[2] === 'update') {
      if (failWriteOnce) {
        failWriteOnce = false;
        return { ok: false, code: 1, stderr: 'temporary failure' };
      }
      connectorStore['agt-1'].github = { allow: ['read'], deny: [] };
      return { ok: true, json: {} };
    }
    return { ok: true, json: {} };
  };

  // KeepExternal with want === null releases ownership.
  await syncAccountConnectors({
    options: {
      syncMcp: true,
      accountConnectors: {},
      accountResolutions: { 'agt-1': { github: { mode: 'keep', revision: rev, actual: external } } },
    },
    state,
    run,
    save: async () => {},
  });
  assert.equal(state.accountConnectors['agt-1'], undefined);

  // Reapply transient failure does not rotate revision before write succeeds.
  state.accountConnectors['agt-2'] = { github: { previous, applied: { allow: ['read'], deny: [] } } };
  connectorStore['agt-2'] = { github: external };
  const rev2 = accountRevision(state.accountConnectors['agt-2'].github);
  const run2 = async args => {
    const cmd = args.join(' ');
    if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-2', modelPreference: { runtime: 'pi-agent' } }] };
    if (cmd === 'agent connector list agt-2') {
      return { ok: true, json: Object.entries(connectorStore['agt-2']).map(([slug, p]) => ({ slug, ...p })) };
    }
    if (cmd === 'mcp catalog status github') return { ok: true, json: { status: 'connected' } };
    if (cmd === 'mcp catalog tools github') return { ok: true, json: [{ slug: 'read' }] };
    if (args[2] === 'update') {
      if (failWriteOnce) {
        failWriteOnce = false;
        return { ok: false, code: 1, stderr: 'temporary failure' };
      }
      connectorStore['agt-2'].github = { allow: ['read'], deny: [] };
      return { ok: true, json: {} };
    }
    return { ok: true, json: {} };
  };
  failWriteOnce = true;
  const opts2 = {
    syncMcp: true,
    accountConnectors: { 'agt-2': { github: { allow: ['read'], deny: [] } } },
    accountResolutions: { 'agt-2': { github: { mode: 'reapply', revision: rev2, actual: external } } },
  };
  await assert.rejects(syncAccountConnectors({ options: opts2, state, run: run2, save: async () => {} }));
  assert.equal(accountRevision(state.accountConnectors['agt-2'].github), rev2);
  await syncAccountConnectors({ options: opts2, state, run: run2, save: async () => {} });
  assert.equal(samePolicy(connectorStore['agt-2'].github, { allow: ['read'], deny: [] }), true);
});

test('createTotalSync tracks pre-begin instruction conflicts and batches subagents readback once per Bot', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-total-batch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ducoroHome = join(dir, 'ducoro-home');
  await mkdir(join(ducoroHome, 'agents', 'agt-1', 'subagents'), { recursive: true });
  const instructionsFile = join(dir, 'instructions.md');
  await writeFile(instructionsFile, '<!-- novadesk:begin -->\nRules\n<!-- novadesk:end -->');

  const state = { total: { profiles: {}, files: {} }, operations: {} };
  const operations = createOperationStore({ getState: () => state, save: async () => {} });
  let subagentReadbacks = 0;
  const run = async args => {
    const cmd = args.join(' ');
    if (cmd === 'info') return { ok: true, json: { paths: { ducoroHome } } };
    if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug } }] };
    if (cmd === 'agent get agt-1') return { ok: true, json: { id: 'agt-1', profile: '<!-- novadesk-ducoro-total:begin -->edited' } };
    if (cmd === 'agent subagents agt-1') { subagentReadbacks++; return { ok: true, json: {} }; }
    return { ok: true, json: {} };
  };

  const sync = createTotalSync({
    operations,
    opts: { ...DEFAULTS, syncInstructions: true, syncSubagents: true, subagentNames: ['s1', 's2'], targetAgents: ['agt-1'] },
    paths: { instructions: instructionsFile, ducoroHome },
    run,
    save: async () => {},
    getState: () => state,
    requestRetry: () => {},
    log: () => {},
  });

  const report = await sync({
    instructions: { agents: ['ducoro'] },
    subagents: [
      { name: 's1', description: 'One', prompt: 'Do one', agents: ['ducoro'] },
      { name: 's2', description: 'Two', prompt: 'Do two', agents: ['ducoro'] },
    ],
  });
  assert.equal(subagentReadbacks, 1);
  assert.ok(report.errors.some(e => e.resource === 'instructions:agt-1'));
  assert.ok(Object.values(state.operations).some(op => op.resource === 'instructions' && op.status === 'failed'));
});

test('buildSyncPreview handles budget timeout as partial preview and desiredResources handles server.type and legacy v1 state.mcp', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-preview-timeout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = { library: join(dir, 'library.json'), mcp: join(dir, 'mcp.json'), instructions: join(dir, 'instructions.md') };
  await writeFile(paths.library, JSON.stringify({ mcp: [], skills: [] }));
  await writeFile(paths.mcp, JSON.stringify({ mcpServers: {} }));

  const preview = await buildSyncPreview({
    options: { ...DEFAULTS, syncMcp: true, accountConnectors: { 'agt-1': { github: { allow: ['read'], deny: [] } } } },
    paths,
    stateDir,
    data: { bots: [{ id: 'agt-1', name: 'A', runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'm' }], models: [], warnings: [] },
    capabilities: { botModelWrite: 'available', accountPolicy: 'available' },
    budgetMs: 25,
    run: async (_args, { signal } = {}) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ ok: true, json: [] }), 150);
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason ?? Object.assign(new Error('aborted'), { name: 'AbortError' }));
      };
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    }),
  });
  assert.equal(preview.rows.find(r => r.id === 'agt-1').accountsUnknown, true);

  const desired = desiredResources({
    library: { mcp: [{ name: 'hub-sse', transport: undefined, type: 'sse', url: 'http://127.0.0.1:9999', agents: ['ducoro'] }], skills: [] },
    options: DEFAULTS,
    scopes: { mcpScopes: ['global'], skillScopes: [] },
    exported: null,
    exportReadable: false,
    state: { mcp: { 'novadesk-hub-sse': 'legacy-hash' } },
  });
  assert.equal(desired.mcp.get('global').get('hub-sse').status, 'unknown');
  const readable = desiredResources({
    library: { mcp: [{ name: 'hub-sse', type: 'sse', url: 'http://127.0.0.1:9999', agents: ['ducoro'] }], skills: [] },
    options: DEFAULTS,
    scopes: { mcpScopes: ['global'], skillScopes: [] },
    exported: {},
    exportReadable: true,
    state: {},
  });
  assert.equal(readable.mcp.get('global').get('hub-sse').definition.transport, 'sse');
});

test('readSkillBundle computes dual hashes in one pass and readCachedFile shares signal-aware flights', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-bundle-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'SKILL.md'), '# Skill\n');
  await writeFile(join(dir, 'b.txt'), 'b');
  await writeFile(join(dir, 'a.txt'), 'a');

  const bundle = await readSkillBundle(dir);
  assert.match(bundle.hash, /^[a-f0-9]{64}$/);
  assert.match(bundle.contentHash, /^[a-f0-9]{64}$/);

  clearFileCache();
  const c1 = new AbortController();
  const c2 = new AbortController();
  const beforeReads = fileMetrics.reads;
  const p1 = readCachedFile(join(dir, 'a.txt'), { signal: c1.signal });
  const p2 = readCachedFile(join(dir, 'a.txt'), { signal: c2.signal });
  c1.abort();
  await assert.rejects(p1, { name: 'AbortError' });
  const buf = await p2;
  assert.equal(buf.toString('utf8'), 'a');
  assert.equal(fileMetrics.reads - beforeReads, 1);
});

test('state-store readManagedState uses stamp cache, skips absent-parent path deletes, and normalizes full saves', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-statestore-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');

  await saveManagedState(file, { v: 1, mcp: {}, skills: {} });
  const first = await readManagedState(file);
  assert.equal(first.state.v, 2);
  assert.equal(first.state.connection, null);
  assert.deepEqual(first.state.accountConnectors, {});

  // Deleting an absent nested path must not fabricate an empty parent object that violates validateState.
  await saveManagedState(file, { ...first.state }, { paths: [['total', 'profiles', 'agt-1']] });
  const afterDelete = await readManagedState(file);
  assert.equal(afterDelete.state.total, undefined);
  // Cached returns independent clones.
  afterDelete.state.mcp['test'] = { scope: 'global', slug: 'test', hash: 'h' };
  const cachedRead = await readManagedState(file);
  assert.equal(cachedRead.state.mcp['test'], undefined);

  // External rewrite invalidates stamp cache immediately.
  await writeFile(file, JSON.stringify({ v: 2, connection: null, mcp: { 'global:x': { scope: 'global', slug: 'x', hash: 'hx' } }, skills: {}, accountConnectors: {} }));
  const reloaded = await readManagedState(file);
  assert.equal(reloaded.state.mcp['global:x'].hash, 'hx');
});

test('verifyConfiguration handles malformed connectors, wrapped skill show, redacted MCP, dangling symlinks, unowned rows, cached lists, and skips missing instruction get', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-verify-edge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ducoroHome = join(dir, 'ducoro-home');
  const installedSkillDir = join(ducoroHome, 'skills', 'global', 'good-skill');
  const sourceSkillDir = join(dir, 'source-skills', 'good-skill');
  await mkdir(installedSkillDir, { recursive: true, mode: 0o700 });
  await mkdir(sourceSkillDir, { recursive: true });
  await mkdir(join(ducoroHome, 'agents', 'agt-1', 'subagents'), { recursive: true });
  await writeFile(join(sourceSkillDir, 'SKILL.md'), '# Good\n', { mode: 0o644 });
  await writeFile(join(installedSkillDir, 'SKILL.md'), '# Good\n', { mode: 0o600 });
  await symlink('/nonexistent/dangling-target', join(ducoroHome, 'agents', 'agt-1', 'subagents', 'dangling-sub.md'));

  const managedHash = (await skillFingerprint(sourceSkillDir)).hash;
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'source-skills'),
    librarySkills: join(dir, 'lib-skills'),
    instructions: join(dir, 'missing-instructions.md'),
    ducoroHome,
  };
  await writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'm1' }));
  await writeFile(paths.mcp, JSON.stringify({ mcpServers: { 'red-mcp': { type: 'http', url: 'http://127.0.0.1:19991' } } }));
  await writeFile(paths.library, JSON.stringify({
    mcp: [{ name: 'red-mcp', transport: 'http', url: 'http://127.0.0.1:19991', agents: ['ducoro'] }],
    skills: [
      { name: 'good-skill', agents: ['ducoro'] },
      { name: 'unowned-skill', agents: ['ducoro'] },
    ],
    subagents: [],
    instructions: { agents: ['ducoro'] },
  }));

  let mcpListCalls = 0;
  let agentGetCalls = 0;
  const run = async args => {
    const cmd = args.join(' ');
    if (cmd === 'info') return { ok: true, json: { paths: { ducoroHome } } };
    if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'm1' } }] };
    if (cmd === 'agent get agt-1') { agentGetCalls++; return { ok: true, json: { id: 'agt-1', profile: '' } }; }
    if (cmd === 'agent connector list agt-1') return { ok: true, json: { unexpected: true } };
    if (cmd === 'connections list --with-status') return { ok: true, json: [{ slug: DEFAULTS.connectionSlug, defaultModel: 'm1', baseUrl: 'http://127.0.0.1:19999/v1' }] };
    if (cmd === 'mcp list') { mcpListCalls++; return { ok: true, json: { servers: [] } }; }
    if (cmd === 'mcp show novadesk-red-mcp') return { ok: true, json: { server: { slug: 'novadesk-red-mcp', name: 'red-mcp', redacted: true, transport: { type: 'http', url: 'http://127.0.0.1:19991' } } } };
    if (cmd === 'skill show good-skill') return { ok: true, json: { skill: { name: 'good-skill', dirPath: installedSkillDir } } };
    return { ok: true, json: {} };
  };

  const result = await verifyConfiguration({
    options: {
      ...DEFAULTS,
      syncConnection: true,
      syncAgentModels: true,
      syncMcp: true,
      syncSkills: true,
      syncInstructions: true,
      syncSubagents: true,
      accountConnectors: { 'agt-1': { github: { allow: ['read'], deny: [] } } },
    },
    state: {
      connection: { slug: DEFAULTS.connectionSlug, baseUrl: 'http://127.0.0.1:19999/v1' },
      mcp: {
        'global:novadesk-red-mcp': { scope: 'global', slug: 'novadesk-red-mcp', sourceName: 'red-mcp', hash: 'h' },
        'global:novadesk-old-a': { scope: 'global', slug: 'novadesk-old-a', sourceName: 'old-a', hash: 'ha' },
        'global:novadesk-old-b': { scope: 'global', slug: 'novadesk-old-b', sourceName: 'old-b', hash: 'hb' },
      },
      skills: {
        'good-skill': { name: 'good-skill', sourceName: 'good-skill', hash: managedHash, dir: sourceSkillDir },
      },
      total: {
        profiles: {},
        files: { 'agt-1/dangling-sub': { botId: 'agt-1', name: 'dangling-sub', hash: 'hsub' } },
      },
    },
    run,
    paths,
  });

  assert.equal(agentGetCalls, 0);
  assert.equal(mcpListCalls, 1);
  assert.equal(result.rows.find(r => r.feature === 'accountConnectors' && r.target === 'agt-1/github').status, 'unknown');
  assert.equal(result.rows.find(r => r.feature === 'skills' && r.target === 'global/good-skill').status, 'verified');
  assert.equal(result.rows.find(r => r.feature === 'mcp' && r.target === 'global/novadesk-red-mcp').status, 'unknown');
  assert.equal(result.rows.find(r => r.feature === 'subagents' && r.target === 'agt-1/dangling-sub').status, 'unknown');
  assert.equal(result.rows.filter(r => r.feature === 'skills' && r.target === 'global').length, 0);
});

test('inspectDrift, contentChanges, and classifyFailure handle instruction-only Bots, instruction clears, and failure codes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-drift-preview-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const paths = { bridge: join(dir, 'bridge.json'), library: join(dir, 'library.json'), mcp: join(dir, 'mcp.json'), instructions: join(dir, 'instructions.md') };
  await writeFile(paths.bridge, JSON.stringify({ model: 'm1' }));
  await writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], instructions: null }));
  await writeFile(paths.mcp, JSON.stringify({ mcpServers: {} }));

  const drift = await inspectDrift({
    options: { ...DEFAULTS, syncInstructions: true },
    state: { total: { profiles: { 'agt-other': { block: '<!-- novadesk-ducoro-total:begin -->\nhi\n<!-- novadesk-ducoro-total:end -->' } } } },
    paths,
    run: async args => {
      if (args.join(' ') === 'agent list') return { ok: true, json: [{ id: 'agt-other', modelPreference: { runtime: 'claude-code', connectionSlug: 'other' } }] };
      if (args.join(' ') === 'agent get agt-other') return { ok: false, code: 1 };
      return { ok: true, json: {} };
    },
  });
  assert.equal(drift.rows.some(r => r.feature === 'models' && r.target === 'agt-other'), false);
  assert.equal(drift.rows.find(r => r.feature === 'instructions' && r.target === 'agt-other').status, 'unknown');

  const changes = await contentChanges({
    paths,
    state: { total: { profiles: { 'agt-1': { block: '\n\n<!-- novadesk-ducoro-total:begin -->\nold\n<!-- novadesk-ducoro-total:end -->\n' } }, files: {} } },
    options: { ...DEFAULTS, syncInstructions: true, targetAgents: ['agt-1'], botInstructions: { 'agt-1': '' } },
    bots: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug } }],
    desired: { mcp: new Map(), skills: new Map() },
  });
  const instChange = changes.find(c => c.kind === 'instructions' && c.scope === 'agt-1');
  assert.equal(instChange.action, 'remove');

  assert.equal(classifyFailure({ code: 'state-corrupt' }), 'corrupt');
  assert.equal(classifyFailure({ code: 'ENOENT', message: 'socket missing' }), 'unknown');
});

test('inspectSyncLock, withDraftLock, cleanLocalRecords, and clearBackupFiles handle edge cases and cleanup', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-locks-records-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await mkdir(join(dir, 'sync.lock'));
  await writeFile(join(dir, 'sync.lock', 'owner.json'), 'null');
  const lockInfo = await inspectSyncLock(dir);
  assert.equal(lockInfo.rows[0].pid, null);

  await mkdir(join(dir, 'page-draft.lock'));
  setTimeout(() => { void rm(join(dir, 'page-draft.lock'), { recursive: true, force: true }); }, 60);
  const lockResult = await withDraftLock(dir, async () => 'ok');
  assert.equal(lockResult, 'ok');

  const stateFile = join(dir, 'state.json');
  await saveManagedState(stateFile, { v: 2, connection: null, mcp: {}, skills: {} });
  const backupDir = join(dir, 'state-backups');
  await mkdir(backupDir, { recursive: true });
  const fakeBackupId = 'a'.repeat(64);
  await writeFile(join(backupDir, `${fakeBackupId}.json`), '{}');
  const delPreview = await previewBackupDeletion(dir, 'state');
  assert.equal(delPreview.count, 1);
  assert.deepEqual(await clearBackupFiles(dir, 'state', delPreview.token), { deleted: 1 });

  const recPreview = await previewLocalRecords(dir);
  const cleaned = await cleanLocalRecords(dir, recPreview.token);
  assert.equal(cleaned.deletedFiles, 0);
});

test('regression: deleted Bot cleanup in total, explicit --deny clear, per-subscriber timeout, and .DS_Store draft lock', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-reg1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ducoroHome = join(dir, 'ducoro-home');
  await mkdir(ducoroHome, { recursive: true });

  // 1. createTotalSync cleans up owned profiles and subagent files for deleted Bots.
  const totalState = {
    total: {
      profiles: { 'agt-deleted': { block: '<!-- novadesk-ducoro-total:begin -->\nhi\n<!-- novadesk-ducoro-total:end -->' } },
      files: { 'agt-deleted/sub': { botId: 'agt-deleted', name: 'sub', hash: 'h' } },
    },
    operations: {},
  };
  const totalSync = createTotalSync({
    operations: createOperationStore({ getState: () => totalState, save: async () => {} }),
    opts: { ...DEFAULTS, syncInstructions: true, syncSubagents: true },
    paths: { instructions: join(dir, 'instructions.md'), ducoroHome },
    run: async args => {
      if (args.join(' ') === 'info') return { ok: true, json: { paths: { ducoroHome } } };
      if (args.join(' ') === 'agent list') return { ok: true, json: [] };
      throw Error('Unexpected command ' + args.join(' '));
    },
    getState: () => totalState,
    save: async () => {},
    requestRetry: () => { throw Error('should not retry deleted Bot'); },
    log: () => {},
  });
  const totalReport = await totalSync({ instructions: null, subagents: [] });
  assert.deepEqual(totalReport.errors, []);
  assert.deepEqual(totalState.total.profiles, {});
  assert.deepEqual(totalState.total.files, {});

  // 2. syncAccountConnectors clears deny list with explicit empty --deny flag.
  const connectorStore = { 'agt-1': { github: { allow: ['read'], deny: ['write'] } } };
  const updateArgs = [];
  await syncAccountConnectors({
    options: { syncMcp: true, accountConnectors: { 'agt-1': { github: { allow: ['read'], deny: [] } } } },
    state: {},
    run: async args => {
      const cmd = args.join(' ');
      if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent' } }] };
      if (cmd === 'agent connector list agt-1') {
        return { ok: true, json: [{ slug: 'github', ...connectorStore['agt-1'].github }] };
      }
      if (cmd === 'mcp catalog status github') return { ok: true, json: { status: 'connected' } };
      if (cmd === 'mcp catalog tools github') return { ok: true, json: [{ slug: 'read' }] };
      if (args[2] === 'update') {
        updateArgs.push(args);
        const idx = args.indexOf('--deny');
        assert.ok(idx >= 0 && args[idx + 1] === '', 'expected explicit --deny ""');
        connectorStore['agt-1'].github = { allow: ['read'], deny: [] };
        return { ok: true, json: {} };
      }
      throw Error('Unexpected command ' + cmd);
    },
    save: async () => {},
  });
  assert.equal(updateArgs.length, 1);

  // 3. createReadCoordinator enforces per-subscriber timeout while sharing flight across >= 5s timeouts.
  let slowCalls = 0;
  const coordinated = createReadCoordinator(async (_args, { timeoutMs }) => {
    slowCalls++;
    await new Promise(resolve => setTimeout(resolve, 60));
    return { ok: true, json: { timeoutMs } };
  });
  const [fastRes, slowRes] = await Promise.all([
    coordinated(['mcp', 'show', 'a'], { timeoutMs: 20 }),
    coordinated(['mcp', 'show', 'a'], { timeoutMs: 10000 }),
  ]);
  assert.equal(slowCalls, 2);
  assert.equal(fastRes.errorCode, 'ETIMEDOUT');
  assert.equal(slowRes.ok, true);

  let sharedCalls = 0;
  const sharedCoord = createReadCoordinator(async () => {
    sharedCalls++;
    await new Promise(resolve => setTimeout(resolve, 80));
    return { ok: true, json: { ok: 1 } };
  });
  const [sub5s, sub20s] = await Promise.all([
    sharedCoord(['mcp', 'show', 'b'], { timeoutMs: 5000 }),
    sharedCoord(['mcp', 'show', 'b'], { timeoutMs: 20000 }),
  ]);
  assert.equal(sharedCalls, 1);
  assert.equal(sub5s.ok, true);
  assert.equal(sub20s.ok, true);

  // 4. withDraftLock ignores .DS_Store in page-draft-locks.
  const draftDir = join(dir, 'drafts');
  await mkdir(join(draftDir, 'page-draft-locks'), { recursive: true });
  await writeFile(join(draftDir, 'page-draft-locks', '.DS_Store'), 'junk');
  assert.equal(await withDraftLock(draftDir, async () => 'unlocked'), 'unlocked');
});

test('regression: sourceFingerprint symlinks/modes, prototype safety, mcpPrefix validation, command recovery, and verification null/disconnected models', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-reg2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. sourceFingerprint handles dangling symlinks, mode changes, and duplicate symlinks deterministically.
  const fpDir = join(dir, 'fp');
  const realSub = join(fpDir, 'real');
  await mkdir(realSub, { recursive: true });
  await writeFile(join(realSub, 'f.txt'), 'hi', { mode: 0o600 });
  await symlink(realSub, join(fpDir, 'link-a'));
  await symlink(realSub, join(fpDir, 'link-b'));
  await symlink('/nonexistent/target', join(fpDir, 'dangling'));
  const fpA = await sourceFingerprint([fpDir]);
  const fpB = await sourceFingerprint([fpDir]);
  assert.equal(fpA, fpB);
  assert.ok(fpA.includes('dangling'));
  await chmod(join(realSub, 'f.txt'), 0o700);
  assert.notEqual(await sourceFingerprint([fpDir]), fpA);

  // 2. Prototype keys in exported.mcpServers and env are not treated as defined entries.
  const protoPlan = desiredResources({
    library: { mcp: [{ name: 'toString', command: 'echo', args: ['${constructor}'], agents: ['ducoro'] }], skills: [] },
    options: DEFAULTS,
    scopes: { mcpScopes: ['global'], skillScopes: [] },
    exported: { mcpServers: {} },
    exportReadable: true,
    state: {},
    env: {},
  });
  assert.equal(protoPlan.mcp.get('global').get('toString').status, 'unknown');

  // 3. validateOptions blocks unsafe mcpPrefix.
  const prefixErrs = validateOptions({ ...DEFAULTS, mcpPrefix: '--flag-' });
  assert.ok(prefixErrs.some(e => e.field === 'mcpPrefix' && e.code === 'slug-invalid'));

  // 4. corrupt operation-controls.json raises state-corrupt.
  const ctrlDir = join(dir, 'ctrl');
  await mkdir(ctrlDir, { recursive: true });
  await writeFile(join(ctrlDir, 'operation-controls.json'), '{bad');
  await assert.rejects(() => readOperationControls(ctrlDir), { code: 'state-corrupt' });

  // 5. withCommandRecovery reads back on outcomeUnknown.
  const seenReads = [];
  const recoveredRun = withCommandRecovery(async args => {
    if (args[1] === 'add') return { ok: false, outcomeUnknown: true, errorCode: 'ETIMEDOUT' };
    seenReads.push(args);
    return { ok: true, json: [] };
  });
  const recRes = await recoveredRun(['mcp', 'add', '--slug', 'x']);
  assert.equal(recRes.reconciliation, 'read-back');
  assert.deepEqual(seenReads, [['mcp', 'list']]);

  // 6. deleteStateBackup & rollbackDraft emit structured HTTP errors.
  const stateFile = join(dir, 'state.json');
  await saveManagedState(stateFile, { v: 2, connection: null, mcp: {}, skills: {} });
  await assert.rejects(() => deleteStateBackup(stateFile, 'bad', 'bad'), { httpStatus: 422 });
  await assert.rejects(() => rollbackDraft(dir, '11111111-1111-4111-8111-111111111111', [0], DEFAULTS), { httpStatus: 404 });

  // 7. verifyConfiguration verifies connected gateway with null defaultModel and skips models when disconnected.
  const vDir = join(dir, 'verify');
  await mkdir(vDir, { recursive: true });
  const vPaths = { bridge: join(vDir, 'bridge.json'), library: join(vDir, 'library.json'), mcp: join(vDir, 'mcp.json'), ducoroHome: dir };
  await writeFile(vPaths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: null, models: ['m1'] }));
  await writeFile(vPaths.library, JSON.stringify({ mcp: [], skills: [] }));
  await writeFile(vPaths.mcp, JSON.stringify({ mcpServers: {} }));
  const vNullModel = await verifyConfiguration({
    options: { ...DEFAULTS, syncConnection: true, syncAgentModels: false, syncMcp: false, syncSkills: false, syncInstructions: false, syncSubagents: false },
    state: { connection: { slug: DEFAULTS.connectionSlug, baseUrl: 'http://127.0.0.1:19999/v1' } },
    paths: vPaths,
    run: async args => {
      if (args[0] === 'connections') return { ok: true, json: [{ slug: DEFAULTS.connectionSlug, defaultModel: null, baseUrl: 'http://127.0.0.1:19999/v1', models: ['m1'] }] };
      if (args.join(' ') === 'agent list') return { ok: true, json: [] };
      return { ok: true, json: {} };
    },
  });
  assert.equal(vNullModel.rows.find(r => r.feature === 'connection').status, 'verified');

  await writeFile(vPaths.bridge, JSON.stringify({}));
  const vDisconnected = await verifyConfiguration({
    options: { ...DEFAULTS, syncConnection: true, syncAgentModels: true, modelScope: 'agents', botModels: { 'agt-1': 'm1' }, syncMcp: false, syncSkills: false, syncInstructions: false, syncSubagents: false },
    state: {},
    paths: vPaths,
    run: async args => (args.join(' ') === 'agent list' ? { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'old' } }] } : { ok: true, json: {} }),
  });
  assert.equal(vDisconnected.rows.find(r => r.feature === 'models').status, 'skipped');
});

test('regression(wave1): createReadCoordinator generation, bypassCache, >90s timeout, and invalid timeoutMs', async () => {
  let releasePreRound;
  const preRoundGate = new Promise(resolve => { releasePreRound = resolve; });
  const observed = [];
  let calls = 0;
  const coord = createReadCoordinator(async (args, options) => {
    calls++;
    observed.push({ args, options: { ...options } });
    if (calls === 1) {
      await preRoundGate;
      return { ok: true, json: { seq: 1 } };
    }
    return { ok: true, json: { seq: calls } };
  });

  // Pre-round in-flight read must not populate roundCache after beginRound().
  const preRound = coord(['mcp', 'list']);
  coord.beginRound();
  releasePreRound();
  assert.equal((await preRound).json.seq, 1);
  const postRound = await coord(['mcp', 'list']);
  assert.equal(postRound.json.seq, 2);
  assert.equal(calls, 2);

  // Cached hit in same round, then bypassCache skips cache and strips bypassCache option.
  const cachedHit = await coord(['mcp', 'list']);
  assert.equal(cachedHit.json.seq, 2);
  assert.equal(calls, 2);
  const bypassed = await coord(['mcp', 'list'], { bypassCache: true, timeoutMs: 7500 });
  assert.equal(bypassed.json.seq, 3);
  assert.equal(calls, 3);
  assert.equal(Object.hasOwn(observed.at(-1).options, 'bypassCache'), false);

  // timeoutMs > 90_000 is not collapsed into the 5s-90s 'default' bucket or truncated.
  const longRead = await coord(['mcp', 'show', 'srv'], { timeoutMs: 120_000 });
  assert.equal(longRead.ok, true);
  assert.equal(observed.at(-1).options.timeoutMs, 120_000);

  // Non-finite and <= 0 timeoutMs reject with RangeError.
  for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(() => coord(['mcp', 'list'], { timeoutMs: bad }), RangeError);
  }
  coord.endRound();
});

test('regression(wave1): createCommandRunner redacts --header bearer/raw values and --flag=value secrets', async () => {
  const secrets = [];
  const run = createCommandRunner({
    opts: { cli: 'ducoro' },
    dryRun: true,
    rememberSecret: (value, meta) => secrets.push({ value, primary: meta?.primary }),
    log: () => {},
    getGatewaySignal: () => null,
    gatewayAbortError: () => Error('superseded'),
  });

  await run([
    'mcp', 'add',
    '--header', 'Authorization: Bearer tok-secret-1,X-Api-Key: raw-secret-2',
    '--api-key=ak-secret-3',
    '--env=FOO=env-secret-4,BAR=env-secret-5',
  ]);

  const values = new Set(secrets.map(s => s.value));
  assert.ok(values.has('Bearer tok-secret-1'));
  assert.ok(values.has('tok-secret-1'));
  assert.ok(values.has('raw-secret-2'));
  assert.ok(values.has('ak-secret-3'));
  assert.ok(values.has('env-secret-4'));
  assert.ok(values.has('env-secret-5'));
});

test('regression(wave1): operation-store preserves retryIds when paused or skipped by selection', async () => {
  const state = { operations: {} };
  const store = createOperationStore({ getState: () => state, save: async () => {} });

  const id = await store.begin('mcp', 'global', 'srv', { url: 'http://127.0.0.1' });
  assert.ok(id);
  await store.finish(id, false, [], Error('conflict'));

  // Paused operation must not consume retryIds.
  store.reset({ controls: { [id]: { paused: true } }, retryIds: [id] });
  assert.equal(await store.begin('mcp', 'global', 'srv', { url: 'http://127.0.0.1' }), null);
  assert.equal(store.remainingRetries().has(id), true);

  // Skipped due to another selection must not consume retryIds.
  store.reset({ selection: 'other-operation-id', retryIds: [id] });
  assert.equal(await store.begin('mcp', 'global', 'srv', { url: 'http://127.0.0.1' }), null);
  assert.equal(store.remainingRetries().has(id), true);

  // Once unpaused and unselected, manual retry is consumed.
  store.reset({ retryIds: [...store.remainingRetries()] });
  assert.equal(await store.begin('mcp', 'global', 'srv', { url: 'http://127.0.0.1' }), id);
  assert.equal(store.remainingRetries().has(id), false);
});

test('regression(wave1): state-store deleteStateBackup corrupt-retained protection and restoreStateBackup overflow/stale journal', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-state-wave1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateFile = join(dir, 'state.json');
  const backupDir = join(dir, 'state-backups');
  await mkdir(backupDir, { recursive: true });

  await saveManagedState(stateFile, { v: 2, connection: null, mcp: {}, skills: {} });

  // 1. Corrupt .meta.json blocks deleteStateBackup (corrupt-retained protection).
  const retainedId = 'b'.repeat(64);
  await writeFile(join(backupDir, `${retainedId}.json`), '{"v":2}');
  await writeFile(join(backupDir, `${retainedId}.meta.json`), '{corrupt-meta');
  await assert.rejects(
    () => deleteStateBackup(stateFile, retainedId, retainedId),
    err => err.httpStatus === 409 && err.publicCode === 'BACKUP_RETAINED',
  );
  await access(join(backupDir, `${retainedId}.json`));

  // 2. Corrupt backup without retained metadata can be deleted cleanly.
  const corruptId = 'c'.repeat(64);
  const corruptPath = join(backupDir, `${corruptId}.json`);
  await writeFile(corruptPath, '{not-valid-state');
  assert.deepEqual(await deleteStateBackup(stateFile, corruptId, corruptId), { deleted: true });
  await assert.rejects(() => access(corruptPath), { code: 'ENOENT' });

  // 3. restoreStateBackup handles _journalSeq overflow and removes stale .journal.before-restore when no journal exists.
  const overflowSnapshot = JSON.stringify({
    v: 2,
    _journalSeq: Number.MAX_SAFE_INTEGER,
    connection: { slug: 'novadesk' },
    mcp: {},
    skills: {},
    accountConnectors: {},
  }, null, 2) + '\n';
  const overflowId = sha256(overflowSnapshot);
  await writeFile(join(backupDir, `${overflowId}.json`), overflowSnapshot);
  await rm(stateFile + '.journal', { force: true });
  const staleJournalBackup = `${stateFile}.journal.before-restore`;
  await writeFile(staleJournalBackup, 'stale-journal-line\n');

  await restoreStateBackup(stateFile, overflowId, overflowId);
  await assert.rejects(() => access(staleJournalBackup), { code: 'ENOENT' });
  const restored = await readManagedState(stateFile);
  assert.equal(restored.state._journalSeq, 0);
  assert.deepEqual(restored.state.connection, { slug: 'novadesk' });
});

test('regression(wave1): sync-lock retries EEXIST gate contention and skill-artifacts rejects symlinks and cleans 0o444 files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-lock-art-'));
  t.after(async () => {
    await chmod(dir, 0o700).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });

  // 1. sync-lock retries transient EEXIST on sync.lock.gate.
  const lockDir = join(dir, 'lock-state');
  const gateDir = join(lockDir, 'sync.lock.gate');
  await mkdir(gateDir, { recursive: true });
  setTimeout(() => { void rm(gateDir, { recursive: true, force: true }); }, 20);
  const release = await acquireSyncLock(lockDir);
  assert.equal(typeof release, 'function');
  await access(join(lockDir, 'sync.lock'));
  await release();
  await assert.rejects(() => access(join(lockDir, 'sync.lock')), { code: 'ENOENT' });

  // 2. skill-artifacts rejects symlinked cached directory and cleans up 0o444 files in 0o555 subdirs.
  const srcDir = join(dir, 'src-skill');
  await mkdir(join(srcDir, 'sub'), { recursive: true });
  await writeFile(join(srcDir, 'SKILL.md'), '# Demo\n', { mode: 0o644 });
  await writeFile(join(srcDir, 'sub', 'ro.txt'), 'readonly', { mode: 0o444 });
  const bundle = await readSkillBundle(srcDir);

  const cacheRoot = join(dir, 'cache');
  const artifacts = createSkillArtifacts(cacheRoot, readSkillBundle);

  // Symlinked hash parent directory is rejected.
  const realOther = join(dir, 'other');
  await mkdir(realOther, { recursive: true });
  await mkdir(cacheRoot, { recursive: true });
  await symlink(realOther, join(cacheRoot, bundle.hash));
  await assert.rejects(
    () => artifacts.prepare('demo', bundle),
    err => err.message.includes('普通目录'),
  );
  await rm(join(cacheRoot, bundle.hash), { recursive: true, force: true });

  // Symlinked cached target directory is never reused; replaced with an ordinary directory.
  const prebuiltDir = join(dir, 'prebuilt-match');
  await mkdir(join(prebuiltDir, 'sub'), { recursive: true });
  await writeFile(join(prebuiltDir, 'SKILL.md'), '# Demo\n', { mode: 0o644 });
  await writeFile(join(prebuiltDir, 'sub', 'ro.txt'), 'readonly', { mode: 0o444 });
  await mkdir(join(cacheRoot, bundle.hash), { recursive: true });
  await symlink(prebuiltDir, join(cacheRoot, bundle.hash, 'demo'));
  const preparedPath = await artifacts.prepare('demo', bundle);
  assert.equal(artifacts.metrics().reused, 0);
  assert.equal(artifacts.metrics().prepared, 1);

  // Replace an existing target containing a 0o444 file inside a 0o555 subdir without EACCES/EPERM.
  const cacheRoot2 = join(dir, 'cache-ro');
  const staleTarget = join(cacheRoot2, bundle.hash, 'demo');
  await mkdir(join(staleTarget, 'sub'), { recursive: true });
  await writeFile(join(staleTarget, 'SKILL.md'), '# Old\n', { mode: 0o444 });
  await writeFile(join(staleTarget, 'sub', 'ro.txt'), 'old', { mode: 0o444 });
  await chmod(join(staleTarget, 'sub'), 0o555);
  const artifacts2 = createSkillArtifacts(cacheRoot2, readSkillBundle);
  const replacedPath = await artifacts2.prepare('demo', bundle);
  assert.equal(replacedPath, staleTarget);
  assert.equal(artifacts2.metrics().prepared, 1);
  await access(preparedPath);
});

test('regression(wave1): model-sync null defaultModel botModels, nested preference equality, and modelMigration cleanup', async () => {
  const statuses = [];
  const patched = [];
  const state = { modelMigration: { slug: 'old-slug', target: 'old-m', from: ['m0'] }, operations: {} };
  const bots = new Map([
    ['agt-1', {
      id: 'agt-1',
      modelPreference: {
        connectionSlug: DEFAULTS.connectionSlug,
        runtime: 'pi-agent',
        model: 'm1',
        thinkingLevel: 'low',
        extra: { b: 2, a: 1 },
      },
    }],
    ['agt-2', {
      id: 'agt-2',
      modelPreference: {
        connectionSlug: DEFAULTS.connectionSlug,
        runtime: 'pi-agent',
        model: 'm1',
      },
    }],
  ]);

  const modelSync = createModelSync({
    operations: createOperationStore({ getState: () => state, save: async () => {} }),
    opts: { ...DEFAULTS, syncAgentModels: true, modelScope: 'agents', botModels: { 'agt-1': 'm2' }, dryRun: false },
    run: async args => {
      const cmd = args.join(' ');
      if (cmd === 'agent list') return { ok: true, json: [...bots.values()] };
      if (cmd === 'connections list --with-status') {
        return {
          ok: true,
          json: [{
            slug: DEFAULTS.connectionSlug,
            defaultModel: null,
            baseUrl: 'http://127.0.0.1:1/v1',
            models: ['m2'],
            modelCapabilityRefs: {},
            availableModelInfos: [{ id: 'm2', thinkingCapability: { depths: ['low', 'high'] } }],
          }],
        };
      }
      if (args[0] === 'agent' && args[1] === 'get') {
        const current = structuredClone(bots.get(args[2]));
        // Return nested object keys in different order to test deep equality on readback.
        if (current.modelPreference.extra) current.modelPreference.extra = { a: 1, b: 2 };
        return { ok: true, json: current };
      }
      if (args[0] === 'agent' && args[1] === 'update') {
        const patch = JSON.parse(args[args.indexOf('--patch') + 1]);
        patched.push({ id: args[2], patch });
        bots.get(args[2]).modelPreference = patch.modelPreference;
        return { ok: true, json: {} };
      }
      return { ok: true, json: {} };
    },
    getState: () => state,
    save: async () => {},
    requestRetry: () => { throw Error('unexpected retry'); },
    log: () => {},
    onStatus: (status, info) => statuses.push({ status, info }),
  });

  await modelSync.sync({
    slug: DEFAULTS.connectionSlug,
    defaultModel: null,
    baseUrl: 'http://127.0.0.1:1/v1',
    models: ['m2'],
    modelCapabilityRefs: {},
  });

  assert.equal(state.modelMigration, undefined);
  assert.equal(patched.length, 1);
  assert.equal(patched[0].id, 'agt-1');
  assert.equal(patched[0].patch.modelPreference.model, 'm2');
  assert.deepEqual(statuses, [
    { status: 'unknown', info: { targets: ['agt-1'], count: 1 } },
    { status: 'configured', info: { targets: ['agt-1'], count: 1 } },
  ]);

  // Clearing state.modelMigration when !connection.
  state.modelMigration = { slug: DEFAULTS.connectionSlug, target: 'm2', from: ['m1'] };
  await modelSync.sync(null);
  assert.equal(state.modelMigration, undefined);
  assert.deepEqual(statuses.at(-1), { status: 'skipped', info: { skipReason: 'not-selected', targets: [], count: 0 } });
});

test('regression(wave1): verification out-of-sync skill, missing route.models, v1 state normalization, and missing subagent ENOENT', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-verify-wave1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const ducoroHome = join(dir, 'ducoro-home');
  const sourceSkills = join(dir, 'source-skills');
  const srcSkillDir = join(sourceSkills, 'drift-skill');
  const installedSkillDir = join(ducoroHome, 'skills', 'global', 'drift-skill');
  await mkdir(srcSkillDir, { recursive: true });
  await mkdir(installedSkillDir, { recursive: true, mode: 0o700 });
  await mkdir(join(ducoroHome, 'agents', 'agt-1', 'subagents'), { recursive: true });

  await writeFile(join(srcSkillDir, 'SKILL.md'), '# V1\n', { mode: 0o644 });
  await writeFile(join(installedSkillDir, 'SKILL.md'), '# V1\n', { mode: 0o600 });
  const v1ManagedHash = (await skillFingerprint(srcSkillDir)).hash;
  // Mutate source after last sync so skill source is out-of-sync with installed & state.
  await writeFile(join(srcSkillDir, 'SKILL.md'), '# V2\n', { mode: 0o644 });

  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: sourceSkills,
    librarySkills: join(dir, 'lib-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome,
  };
  await writeFile(paths.bridge, JSON.stringify({
    gateway: { url: 'http://127.0.0.1:19999', key: 'k' },
    model: 'm1',
    models: ['m1', 'm2'],
  }));
  await writeFile(paths.mcp, JSON.stringify({ mcpServers: {} }));
  await writeFile(paths.library, JSON.stringify({
    mcp: [],
    skills: [{ name: 'drift-skill', agents: ['ducoro'] }],
    subagents: [{ name: 'missing-sub', description: 'Helper', prompt: 'Help', agents: ['ducoro'] }],
  }));

  const v1McpShown = { server: { slug: 'novadesk-v1-mcp', name: 'v1-mcp', transport: { type: 'http', url: 'http://127.0.0.1:19991' } } };
  const result = await verifyConfiguration({
    options: {
      ...DEFAULTS,
      syncConnection: true,
      syncAgentModels: false,
      syncMcp: true,
      syncSkills: true,
      syncInstructions: false,
      syncSubagents: true,
    },
    state: {
      connection: { slug: DEFAULTS.connectionSlug, baseUrl: 'http://127.0.0.1:19999/v1' },
      mcp: { 'novadesk-v1-mcp': 'v1-hash' },
      skills: {
        'drift-skill': { name: 'drift-skill', sourceName: 'drift-skill', hash: v1ManagedHash, dir: srcSkillDir },
        'legacy-removed': 'legacy-v1-hash',
      },
      total: { profiles: {}, files: {} },
    },
    paths,
    run: async args => {
      const cmd = args.join(' ');
      if (cmd === 'info') return { ok: true, json: { paths: { ducoroHome } } };
      if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'm1' } }] };
      // route.models omitted while bridge expects ['m1', 'm2'] -> connection must fail.
      if (cmd === 'connections list --with-status') return { ok: true, json: [{ slug: DEFAULTS.connectionSlug, defaultModel: 'm1', baseUrl: 'http://127.0.0.1:19999/v1' }] };
      if (cmd === 'mcp list') return { ok: true, json: { servers: [] } };
      if (cmd === 'mcp show novadesk-v1-mcp') return { ok: true, json: v1McpShown };
      if (cmd === 'skill list') return { ok: true, json: { skills: [] } };
      if (cmd === 'skill show drift-skill') return { ok: true, json: { skill: { name: 'drift-skill', dirPath: installedSkillDir } } };
      return { ok: true, json: {} };
    },
  });

  assert.equal(result.rows.find(r => r.feature === 'connection').status, 'failed');
  assert.equal(result.rows.find(r => r.feature === 'skills' && r.target === 'global/drift-skill').status, 'failed');
  assert.equal(result.rows.find(r => r.feature === 'subagents' && r.target === 'agt-1/missing-sub').status, 'failed');
  // Legacy v1 string entries normalized with scope: 'global' and verified absent when unrequested.
  assert.equal(result.rows.find(r => r.feature === 'skills' && r.target === 'global/legacy-removed').status, 'verified');
  assert.equal(result.rows.find(r => r.feature === 'mcp' && r.target === 'global/novadesk-v1-mcp').status, 'failed');
});

test('regression(wave1): resource-scopes, model-capabilities, total, command-recovery, options, plan-rules, and resource-plan', async t => {
  await globalThis.DucoroUIReady;
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-wave1-misc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. resource-scopes: syncLibraryMcp: false & trimmed item.name matching.
  const scopeOpts = {
    ...DEFAULTS,
    syncMcp: true,
    syncLibraryMcp: false,
    mcpScope: 'agents',
    syncSkills: true,
    skillsScope: 'agents',
    targetAgents: ['agt-1'],
    resourceAssignments: { 'agt-1': { mcp: ['nonexistent-mcp'], skills: ['clean-skill'] } },
  };
  const scopePlan = planResourceScopes(scopeOpts, [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug } }]);
  assert.deepEqual(scopePlan.mcpScopes, []);
  assert.deepEqual(scopePlan.skillScopes, ['agt-1']);
  assert.deepEqual(
    findUnavailableAssignments({ mcp: [], skills: [{ name: ' clean-skill ', agents: ['ducoro'] }] }, scopeOpts, scopePlan),
    [],
  );
  assert.equal(
    scopedLibrary({ mcp: [{ name: ' spaced-mcp ' }], skills: [] }, { mcpScope: 'agents', resourceAssignments: { 'agt-1': { mcp: ['spaced-mcp'] } } }, 'mcp', 'agt-1').mcp.length,
    1,
  );

  // 2. model-capabilities: missing manual ref warns without throwing; null override reports 'disabled'.
  const capRes = resolveCapabilityMappings({
    ids: ['route/missing', 'route/off'],
    catalog: [{ provider: 'openai', id: 'gpt-4o', contextWindow: 128000 }],
    exported: [{ id: 'route/missing' }, { id: 'route/off' }],
    overrides: { 'route/missing': 'openai/unknown-model', 'route/off': null },
  });
  const missingEntry = capRes.entries.find(e => e.id === 'route/missing');
  assert.equal(missingEntry.status, 'no-official-match');
  assert.ok(missingEntry.warnings.includes('manual-reference-not-in-catalog'));
  assert.equal(capRes.provenance.automatic['route/missing'], null);
  assert.equal(capRes.refs['route/missing'], undefined);

  const offEntry = capRes.entries.find(e => e.id === 'route/off');
  assert.equal(offEntry.status, 'disabled');
  assert.deepEqual(offEntry.warnings, []);
  assert.equal(capRes.refs['route/off'], undefined);

  // 3. total: invalid renderSubagent routes through operations (no unbounded retry); mergeInstructions rejects markers.
  assert.throws(
    () => mergeInstructions('', '', 'hello <!-- novadesk-ducoro-total:begin --> world'),
    err => err.failureClass === 'conflict',
  );
  assert.throws(
    () => mergeInstructions('', '', 'hello <!-- novadesk-ducoro-total:end --> world'),
    err => err.failureClass === 'conflict',
  );

  const totalState = { total: { profiles: {}, files: {} }, operations: {} };
  const ops = createOperationStore({ getState: () => totalState, save: async () => {} });
  let totalRetries = 0;
  const totalSync = createTotalSync({
    operations: ops,
    opts: { ...DEFAULTS, syncInstructions: false, syncSubagents: true, targetAgents: ['agt-1'] },
    paths: { instructions: join(dir, 'instructions.md'), ducoroHome: dir },
    run: async args => {
      if (args.join(' ') === 'info') return { ok: true, json: { paths: { ducoroHome: dir } } };
      if (args.join(' ') === 'agent list') return { ok: true, json: [{ id: 'agt-1', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug } }] };
      return { ok: true, json: {} };
    },
    getState: () => totalState,
    save: async () => {},
    requestRetry: () => { totalRetries++; },
    log: () => {},
  });
  const invalidSubLibrary = {
    instructions: null,
    subagents: [{ name: 'bad-sub', description: 'd', prompt: 'p', model: 'gpt-4o', agents: ['ducoro'] }],
  };
  const r1 = await totalSync(invalidSubLibrary);
  const r2 = await totalSync(invalidSubLibrary);
  assert.equal(r1.ok, false);
  assert.equal(r2.ok, false);
  assert.equal(totalRetries, 1);

  // 4. command-recovery: uses ['agent', 'subagents', id] instead of ['agent', 'subagent', 'list', id].
  const recoveryReads = [];
  const recovered = withCommandRecovery(async args => {
    if (args[2] === 'update') return { ok: false, outcomeUnknown: true, errorCode: 'ETIMEDOUT' };
    recoveryReads.push(args);
    return { ok: true, json: [] };
  });
  const recOut = await recovered(['agent', 'subagent', 'update', 'agt-1']);
  assert.equal(recOut.reconciliation, 'read-back');
  assert.deepEqual(recoveryReads, [['agent', 'subagents', 'agt-1']]);

  // 5. validateOptions: rejects reserved prototype keys and invalid accountResolutions.actual.
  const reservedOpts = JSON.parse('{"__proto__":1,"constructor":1}');
  const reservedErrs = validateOptions(reservedOpts);
  assert.ok(reservedErrs.some(e => e.field === 'options' && e.code === 'reserved-key'));

  const badResErrs = validateOptions({
    ...DEFAULTS,
    accountResolutions: {
      'agt-1': {
        github: { mode: 'keep', revision: 'a'.repeat(64), actual: { allow: ['read'], extra: 1 } },
      },
    },
  });
  assert.ok(badResErrs.some(e => e.field === 'accountResolutions' && e.code === 'resolution-invalid'));

  // 6. plan-rules.mjs & ui/plans.js: Object.hasOwn prototype-key safety and trial.planId matching.
  const protoPlanOpts = {
    ...DEFAULTS,
    modelScope: 'agents',
    botPlansCatalog: { writer: { name: 'Writer', model: 'gpt-4o' } },
    botPlans: { 'agt-1': 'toString' },
  };
  assert.throws(() => PlanRules.resolve(protoPlanOpts), /Unknown Bot configuration plan/);
  assert.throws(() => globalThis.DucoroPlans.resolve(protoPlanOpts), /Unknown Bot configuration plan/);
  assert.deepEqual(PlanRules.source(protoPlanOpts, 'agt-1', 'model'), { type: 'global' });
  assert.deepEqual(globalThis.DucoroPlans.source(protoPlanOpts, 'agt-1', 'model'), { type: 'global' });

  const mismatchTrialOpts = {
    ...DEFAULTS,
    modelScope: 'agents',
    botPlansCatalog: {
      writer: { name: 'Writer', model: 'gpt-4o' },
      other: { name: 'Other', model: 'claude-3' },
    },
    botPlans: { 'agt-1': 'writer' },
    planTrial: { botId: 'agt-1', planId: 'other', candidate: { name: 'Trial', model: 'o3' } },
  };
  assert.equal(PlanRules.resolve(mismatchTrialOpts).botModels['agt-1'], 'gpt-4o');
  assert.equal(globalThis.DucoroPlans.resolve(mismatchTrialOpts).botModels['agt-1'], 'gpt-4o');
  assert.equal(PlanRules.source(mismatchTrialOpts, 'agt-1', 'model').trial, false);
  assert.equal(globalThis.DucoroPlans.source(mismatchTrialOpts, 'agt-1', 'model').trial, false);

  // 7. resource-plan: rejects non-plain def.env and def.headers.
  assert.equal(mapServer('bad-env', { command: 'node', env: ['A=1'] }, 'novadesk-'), null);
  assert.equal(mapServer('bad-hdr', { type: 'http', url: 'http://127.0.0.1:9', headers: ['Authorization'] }, 'novadesk-'), null);
  const badPlan = desiredResources({
    library: {
      mcp: [
        { name: 'bad-env', command: 'node', env: ['A=1'], agents: ['ducoro'] },
        { name: 'bad-hdr', transport: 'http', url: 'http://127.0.0.1:9', headers: 'Authorization: x', agents: ['ducoro'] },
      ],
      skills: [],
    },
    options: DEFAULTS,
    scopes: { mcpScopes: ['global'], skillScopes: [] },
    exported: { mcpServers: {} },
    exportReadable: true,
    state: {},
    env: {},
  });
  assert.equal(badPlan.mcp.get('global').get('bad-env').reason, 'definition-unmappable');
  assert.equal(badPlan.mcp.get('global').get('bad-hdr').reason, 'definition-unmappable');
});
