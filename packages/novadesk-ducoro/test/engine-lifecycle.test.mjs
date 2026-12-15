import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _internal } from '../bridge.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';
import { setOperationControl } from '../lib/operation-controls.mjs';
import { readManagedState, saveManagedState } from '../lib/state-store.mjs';
import { syncResources } from '../lib/sync-resources.mjs';
import { stableRevision } from '../lib/utils.mjs';
import { sourceFingerprint } from '../lib/watch-fallback.mjs';

const { createEngine } = _internal;

function fakeCli() {
  const directory = process.env.TEST_DUCORO_FIXTURE;
  const file = directory + '/cli-state.json';
  const behaviorFile = directory + '/cli-behavior.json';
  const state = JSON.parse(readFileSync(file, 'utf8'));
  let behavior = {};
  try { behavior = JSON.parse(readFileSync(behaviorFile, 'utf8')); } catch {}
  const args = process.argv.slice(2, -1);
  appendFileSync(directory + '/cli-commands.jsonl', JSON.stringify(args) + '\n');
  const option = name => args[args.indexOf(name) + 1];
  const respond = value => process.stdout.write(JSON.stringify(value));
  const failWith = (code, message) => {
    respond({ error: { code, message } });
    process.exit(1);
  };
  const save = () => writeFileSync(file, JSON.stringify(state));
  const saveBehavior = () => writeFileSync(behaviorFile, JSON.stringify(behavior));

  if (args.includes('--help')) return respond({});
  if (args[0] === 'info') return respond({ paths: { ducoroHome: state.ducoroHome } });
  if (args.join(' ') === 'agent list') return respond(state.bots);
  if (args[0] === 'connections') {
    if (args[1] === 'get') return respond(state.route);
    if (args[1] === 'list') return respond(state.route ? [state.route] : []);
    if (args[1] === 'catalog') return respond([]);
  }
  if (args[0] === 'mcp' && args[1] === 'catalog') {
    const slug = args[3];
    const entry = slug ? behavior.accountCatalog?.[slug] : null;
    if (args[2] === 'status' && entry) return respond({ status: entry.status });
    if (args[2] === 'tools' && entry) return respond({ tools: entry.tools ?? [] });
    return respond([]);
  }
  if (args[0] === 'agent' && args[1] === 'connector') {
    const action = args[2];
    const botId = args[3];
    const slug = args[4];
    const policies = (state.accountConnectors ??= {})[botId] ??= {};
    if (action === 'list') return respond(Object.values(policies));
    if (action === 'add' || action === 'update') {
      if (behavior.failConnectorAdd) return failWith(behavior.failConnectorAdd.code, behavior.failConnectorAdd.message);
      const allow = args.includes('--allow') ? option('--allow').split(',').filter(Boolean) : [];
      const deny = args.includes('--deny') ? option('--deny').split(',').filter(Boolean) : [];
      policies[slug] = { slug, allow, deny };
      save();
      return respond(policies[slug]);
    }
    if (action === 'rm') {
      delete policies[slug];
      save();
      return respond({});
    }
  }

  const scopedMcp = args[0] === 'agent' && args[1] === 'mcp';
  if (args[0] === 'mcp' || scopedMcp) {
    const action = args[scopedMcp ? 2 : 1];
    const scope = scopedMcp ? args[3] : 'global';
    const slug = args[scopedMcp ? 4 : 2];
    const servers = state.mcp[scope] ??= {};
    if (action === 'list') return respond({ servers: Object.values(servers) });
    if (action === 'show') return respond(servers[slug] ?? null);
    if (action === 'probe') return respond({ tools: [] });
    if (action === 'rm') {
      delete servers[slug];
      save();
      return respond({});
    }
    if (action === 'add') {
      if (behavior.failMcpAdd) return failWith(behavior.failMcpAdd.code, behavior.failMcpAdd.message);
      const server = {
        name: option('--name'),
        slug: option('--slug'),
        connectionStatus: 'connected',
        transport: { type: option('--transport'), url: option('--url') },
      };
      servers[server.slug] = server;
      save();
      return respond({});
    }
  }

  const scopedSkill = args[0] === 'agent' && args[1] === 'skill';
  if (args[0] === 'skill' || scopedSkill) {
    const action = args[scopedSkill ? 2 : 1];
    const scope = scopedSkill ? args[3] : 'global';
    const target = args[scopedSkill ? 4 : 2];
    const skills = state.skills[scope] ??= {};
    if (action === 'list') {
      const gate = behavior.blockSkillList;
      if (gate && gate.scope === scope && !existsSync(gate.releaseFile)) {
        writeFileSync(gate.markerFile, 'waiting');
        const deadline = Date.now() + 3000;
        const poll = () => {
          if (existsSync(gate.releaseFile) || Date.now() >= deadline) return respond({ skills: Object.keys(skills) });
          setTimeout(poll, 15);
        };
        return poll();
      }
      return respond({ skills: Object.keys(skills) });
    }
    if (action === 'show') return respond(skills[target] ?? null);
    if (action === 'remove') {
      delete skills[target];
      save();
      return respond({});
    }
    if (action === 'rename') {
      const to = option('--to');
      if (!skills[target]) throw Error('Missing skill for rename: ' + target);
      skills[to] = { ...skills[target], name: to };
      delete skills[target];
      save();
      return respond({});
    }
    if (action === 'import') {
      const f = behavior.failSkillImport;
      if (f && (!f.scope || f.scope === scope)) {
        if (f.once) { delete behavior.failSkillImport; saveBehavior(); }
        return failWith(f.code, f.message);
      }
      const md = readFileSync(target + '/SKILL.md', 'utf8');
      const match = /^name:\s*(.+)$/m.exec(md);
      const name = (match ? match[1] : target.split('/').pop()).trim();
      const dest = state.ducoroHome + '/skills/' + scope + '/' + name;
      mkdirSync(dest, { recursive: true });
      cpSync(target, dest, { recursive: true });
      skills[name] = { name, dirPath: dest };
      save();
      return respond(skills[name]);
    }
  }

  throw Error('Unexpected command ' + args.join(' '));
}

async function setupFixture(t, extraOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-lifecycle-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const paths = {
    bridge: join(directory, 'bridge.json'),
    library: join(directory, 'library.json'),
    mcp: join(directory, 'mcp.json'),
    skills: join(directory, 'skills'),
    librarySkills: join(directory, 'library-skills'),
    instructions: join(directory, 'instructions.md'),
    ducoroHome: join(directory, 'ducoro-home'),
  };
  const stateDir = join(directory, 'managed');
  const stateFile = join(stateDir, 'state.json');
  const cli = join(directory, 'ducoro-cli');
  await mkdir(stateDir, { recursive: true });
  await mkdir(paths.ducoroHome, { recursive: true });
  await mkdir(paths.librarySkills, { recursive: true });
  await Promise.all([
    writeFile(paths.bridge, '{}'),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: null, instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
    writeFile(join(directory, 'cli-state.json'), JSON.stringify({
      route: null,
      bots: [],
      mcp: {},
      skills: {},
      ducoroHome: paths.ducoroHome,
    })),
    writeFile(join(directory, 'cli-commands.jsonl'), ''),
    writeFile(
      cli,
      '#!/usr/bin/env node\nconst {appendFileSync,cpSync,existsSync,mkdirSync,readFileSync,writeFileSync}=require("node:fs");\n(' + fakeCli.toString() + ')();\n',
      { mode: 0o700 },
    ),
  ]);

  const env = {
    TEST_DUCORO_FIXTURE: directory,
    DUCORO_BRIDGE_FILE: paths.bridge,
    DUCORO_BRIDGE_LIBRARY_FILE: paths.library,
    DUCORO_BRIDGE_MCP_FILE: paths.mcp,
    DUCORO_BRIDGE_SKILLS_DIR: paths.skills,
    DUCORO_BRIDGE_LIBRARY_SKILLS_DIR: paths.librarySkills,
    DUCORO_BRIDGE_STATE_DIR: stateDir,
    DUCORO_BRIDGE_INSTRUCTIONS_FILE: paths.instructions,
    DUCORO_BRIDGE_DUCORO_HOME: paths.ducoroHome,
    DUCORO_BRIDGE_PROVIDERS_FILE: join(directory, 'providers.json'),
    DUCORO_BRIDGE_PLUGIN_PROVIDERS_FILE: join(directory, 'plugin-providers.json'),
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const baseOptions = {
    ...DEFAULTS,
    cli,
    dryRun: false,
    syncConnection: false,
    syncAgentModels: false,
    syncMcp: false,
    syncSkills: false,
    syncInstructions: false,
    syncSubagents: false,
    ...extraOptions,
  };
  const create = (overrides = {}) => createEngine({ directory }, { ...baseOptions, ...overrides });
  const commands = async () =>
    (await readFile(join(directory, 'cli-commands.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse);
  const snapshot = async () => (await readManagedState(stateFile)).state;
  return { directory, paths, stateDir, stateFile, create, commands, snapshot };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

test('engine start/stop prevents post-stop triggers and supports clean restart', async t => {
  const port = await freePort();
  const f = await setupFixture(t, { servicePort: port });
  const engine = f.create();
  t.after(() => engine.stop());

  await engine.start();
  assert.ok(engine.watchedPaths.length > 0);
  const reportBeforeStop = engine.getReport();
  assert.ok(reportBeforeStop);

  await engine.stop();
  assert.deepEqual(engine.watchedPaths, []);

  const commandsBeforeTrigger = (await f.commands()).length;
  engine.trigger('file-change', 0);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal((await f.commands()).length, commandsBeforeTrigger);

  await engine.start();
  assert.ok(engine.watchedPaths.length > 0);
  await engine.stop();
  assert.deepEqual(engine.watchedPaths, []);
});

test('engine start rolls back watching state on startup failure so subsequent start succeeds', async t => {
  const port = await freePort();
  const f = await setupFixture(t, { servicePort: port });
  await rm(f.stateDir, { recursive: true, force: true });
  await writeFile(f.stateDir, 'not-a-directory');

  const engine = f.create();
  t.after(() => engine.stop());

  await assert.rejects(() => engine.start());
  assert.deepEqual(engine.watchedPaths, []);

  await rm(f.stateDir, { force: true });
  await mkdir(f.stateDir, { recursive: true });
  await engine.start();
  assert.ok(engine.watchedPaths.length > 0);
  await engine.stop();
});

test('saveManagedState incremental path writes persist updates and deletions via journal', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-state-paths-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');

  const state = {
    v: 2,
    connection: null,
    mcp: {
      'global:a': { scope: 'global', slug: 'a', hash: 'h1', sourceName: 'a' },
      'global:b': { scope: 'global', slug: 'b', hash: 'h2', sourceName: 'b' },
    },
    skills: {
      'global:s1': { scope: 'global', name: 's1', sourceName: 's1', hash: 'sh1' },
    },
    creations: {
      'mcp:global:c': {
        kind: 'mcp',
        scope: 'global',
        name: 'c',
        sourceName: 'c',
        hash: 'h3',
        contentHash: 'ch3',
      },
    },
  };

  await saveManagedState(file, state, {
    paths: [['mcp', 'global:a'], ['mcp', 'global:b'], ['skills', 'global:s1'], ['creations', 'mcp:global:c']],
  });

  state.mcp['global:a'].hash = 'h1-next';
  delete state.mcp['global:b'];
  delete state.creations['mcp:global:c'];
  await saveManagedState(file, state, {
    paths: [['mcp', 'global:a'], ['mcp', 'global:b'], ['creations', 'mcp:global:c']],
  });

  // Replay from a copied snapshot + journal to bypass the in-memory cache.
  const copy = join(dir, 'copy.json');
  await copyFile(file, copy);
  await copyFile(file + '.journal', copy + '.journal');
  const replayed = (await readManagedState(copy)).state;
  assert.equal(replayed.mcp['global:a'].hash, 'h1-next');
  assert.equal(replayed.mcp['global:b'], undefined);
  assert.equal(replayed.skills['global:s1'].hash, 'sh1');
  assert.deepEqual(replayed.creations, {});
});

test('syncMcp revokes unselected servers before adding replacements', async t => {
  const f = await setupFixture(t, { syncMcp: true });
  const c1 = { name: 'alpha', transport: 'http', url: 'http://127.0.0.1:19991', agents: ['ducoro'] };
  const c2 = { name: 'beta', transport: 'http', url: 'http://127.0.0.1:19992', agents: ['ducoro'] };
  await writeFile(f.paths.mcp, JSON.stringify({
    mcpServers: {
      alpha: { type: 'http', url: c1.url },
      beta: { type: 'http', url: c2.url },
    },
  }));
  await writeFile(f.paths.library, JSON.stringify({ mcp: [c1], skills: [], subagents: null, instructions: null }));

  const engine = f.create();
  await engine.syncAll();
  assert.deepEqual(Object.keys((await f.snapshot()).mcp), ['global:novadesk-alpha']);

  const beforeSecond = (await f.commands()).length;
  await writeFile(f.paths.library, JSON.stringify({ mcp: [c2], skills: [], subagents: null, instructions: null }));
  await engine.syncAll();

  const roundCmds = (await f.commands()).slice(beforeSecond);
  const rmIndex = roundCmds.findIndex(args => args[0] === 'mcp' && args[1] === 'rm' && args[2] === 'novadesk-alpha');
  const addIndex = roundCmds.findIndex(args => args[0] === 'mcp' && args[1] === 'add' && args.includes('novadesk-beta'));
  assert.ok(rmIndex >= 0, 'expected mcp rm for alpha');
  assert.ok(addIndex >= 0, 'expected mcp add for beta');
  assert.ok(rmIndex < addIndex, 'revocation must precede addition');
  assert.deepEqual(Object.keys((await f.snapshot()).mcp), ['global:novadesk-beta']);
});

test('syncSkills revokes unselected skills before importing new ones', async t => {
  const f = await setupFixture(t, { syncSkills: true });
  for (const name of ['skill-one', 'skill-two']) {
    const dir = join(f.paths.librarySkills, name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n# ${name}\n`);
  }

  await writeFile(f.paths.library, JSON.stringify({
    mcp: [],
    skills: [{ name: 'skill-one', agents: ['ducoro'] }],
    subagents: null,
    instructions: null,
  }));

  const engine = f.create();
  await engine.syncAll();
  assert.deepEqual(Object.keys((await f.snapshot()).skills), ['global:skill-one']);

  const beforeSecond = (await f.commands()).length;
  await writeFile(f.paths.library, JSON.stringify({
    mcp: [],
    skills: [{ name: 'skill-two', agents: ['ducoro'] }],
    subagents: null,
    instructions: null,
  }));
  await engine.syncAll();

  const roundCmds = (await f.commands()).slice(beforeSecond);
  const rmIndex = roundCmds.findIndex(args => args[0] === 'skill' && args[1] === 'remove' && args[2] === 'skill-one');
  const importIndex = roundCmds.findIndex(args => args[0] === 'skill' && args[1] === 'import');
  assert.ok(rmIndex >= 0, 'expected skill remove for skill-one');
  assert.ok(importIndex >= 0, 'expected skill import for skill-two');
  assert.ok(rmIndex < importIndex, 'skill revocation must precede import');
  assert.deepEqual(Object.keys((await f.snapshot()).skills), ['global:skill-two']);
});

test('reconcileCreations and syncMcp reuse per-round MCP list cache per scope', async t => {
  const f = await setupFixture(t, { syncMcp: true });
  const c1 = { name: 'alpha', transport: 'http', url: 'http://127.0.0.1:19991', agents: ['ducoro'] };
  await writeFile(f.paths.mcp, JSON.stringify({ mcpServers: { alpha: { type: 'http', url: c1.url } } }));
  await writeFile(f.paths.library, JSON.stringify({ mcp: [c1], skills: [], subagents: null, instructions: null }));

  await saveManagedState(f.stateFile, {
    v: 2,
    connection: null,
    mcp: {},
    skills: {},
    creations: {
      'mcp:global:novadesk-alpha': {
        kind: 'mcp',
        scope: 'global',
        name: 'novadesk-alpha',
        sourceName: 'alpha',
        hash: 'stale-hash',
        contentHash: 'stale-content',
      },
    },
  });

  const engine = f.create();
  await engine.syncAll();

  const listCalls = (await f.commands()).filter(args => args[0] === 'mcp' && args[1] === 'list');
  assert.equal(listCalls.length, 1);
  assert.deepEqual(Object.keys((await f.snapshot()).mcp), ['global:novadesk-alpha']);
});

test('legacy un-scoped state.skills migration persists on disk and drops old key', async t => {
  const f = await setupFixture(t, { syncSkills: true });
  const dir = join(f.paths.librarySkills, 'skill-one');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), '---\nname: skill-one\n---\n# skill-one\n');
  await writeFile(f.paths.library, JSON.stringify({
    mcp: [],
    skills: [{ name: 'skill-one', agents: ['ducoro'] }],
    subagents: null,
    instructions: null,
  }));

  const engine = f.create();
  await engine.syncAll();
  const initialHash = (await f.snapshot()).skills['global:skill-one'].hash;

  // Rewrite state.json using the legacy un-scoped skill format.
  await rm(f.stateFile + '.journal', { force: true });
  await writeFile(f.stateFile, JSON.stringify({
    v: 2,
    connection: null,
    mcp: {},
    skills: { 'skill-one': { hash: initialHash, dir } },
  }));

  await engine.syncAll();
  const diskCopy = join(f.stateDir, 'disk-check.json');
  await copyFile(f.stateFile, diskCopy);
  const journalPath = f.stateFile + '.journal';
  await copyFile(journalPath, diskCopy + '.journal').catch(e => { if (e.code !== 'ENOENT') throw e; });
  const persisted = (await readManagedState(diskCopy)).state;
  const snapshot = await f.snapshot();
  assert.equal(Object.hasOwn(persisted.skills, 'skill-one'), false);
  assert.equal(Object.hasOwn(snapshot.skills, 'skill-one'), false);
  assert.equal(persisted.skills['global:skill-one'].scope, 'global');
});

test('degraded watch fallback does not amplify timers across poll cycles', async t => {
  if (process.getuid?.() === 0) return;
  const { chmod } = await import('node:fs/promises');
  const port = await freePort();
  const f = await setupFixture(t, { servicePort: port, syncMcp: true });
  await mkdir(f.paths.skills, { recursive: true });
  await chmod(f.paths.skills, 0o000);
  t.after(() => chmod(f.paths.skills, 0o700).catch(() => {}));

  const originalSetTimeout = globalThis.setTimeout;
  const fallbackDelays = [];
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (fn?.name === 'checkFallback') fallbackDelays.push(delay);
    return originalSetTimeout(fn, delay, ...args);
  };
  t.after(() => { globalThis.setTimeout = originalSetTimeout; });

  const engine = f.create();
  t.after(() => engine.stop());
  await engine.start();
  await new Promise(resolve => originalSetTimeout(resolve, 1250));
  const reportWhileRunning = engine.getReport();
  await engine.stop();

  // Initial 1000ms timer plus at most one rescheduled 2000ms backoff timer (never exponential 2^N).
  assert.ok(fallbackDelays.length >= 1 && fallbackDelays.length <= 3, `unexpected fallback timer count: ${fallbackDelays.length}`);
  assert.equal(reportWhileRunning.issues.some(issue => issue.code === 'watch-error' || issue.code === 'watch-missing'), true);
});

test('dryRun preserves approved restore-review.json and invalid servicePort degrades safely', async t => {
  const f = await setupFixture(t, { dryRun: true, servicePort: 80 });
  const reviewPath = join(f.stateDir, 'restore-review.json');
  await writeFile(reviewPath, JSON.stringify({ pending: true, approved: true, at: new Date().toISOString() }));

  const engine = f.create();
  await engine.start();
  await engine.syncAll();
  await engine.stop();

  const stillThere = JSON.parse(await readFile(reviewPath, 'utf8'));
  assert.equal(stillThere.approved, true);

  const fLive = await setupFixture(t, { dryRun: false, servicePort: 80, syncMcp: true });
  const liveEngine = fLive.create();
  t.after(() => liveEngine.stop());
  await liveEngine.start();
  await liveEngine.syncAll();
  assert.equal(liveEngine.getReport().issues.some(issue => issue.code === 'options-invalid'), true);
  await liveEngine.stop();
});

test('stop during concurrent start cleans up resources without blocking on pending MCP probes', async t => {
  const port = await freePort();
  const f = await setupFixture(t, { servicePort: port, syncMcp: true });
  const cliPath = join(f.directory, 'ducoro-cli');
  const origCli = await readFile(cliPath, 'utf8');
  await writeFile(
    cliPath,
    origCli.replace("if (action === 'probe') return respond({ tools: [] });", "if (action === 'probe') return setTimeout(() => respond({ tools: [] }), 4000);"),
    { mode: 0o700 },
  );

  const engine = f.create();
  t.after(() => engine.stop());

  // Concurrent start() + immediate stop() should settle cleanly and release port.
  const startPromise = engine.start();
  const stopPromise = engine.stop();
  await Promise.all([startPromise, stopPromise]);
  assert.deepEqual(engine.watchedPaths, []);

  // Re-bind the same port to confirm no HTTP listener leaked.
  const probeSocket = net.createServer();
  await new Promise((resolve, reject) => {
    probeSocket.once('error', reject);
    probeSocket.listen(port, '127.0.0.1', () => probeSocket.close(err => (err ? reject(err) : resolve())));
  });
});

test('symlinked skill directory detects realpath changes and retries orphaned renamed skill removal', async t => {
  const port = await freePort();
  const f = await setupFixture(t, { servicePort: port, syncSkills: true });
  const realSkillDir = join(f.directory, 'real-skill-target');
  await mkdir(realSkillDir, { recursive: true });
  await writeFile(join(realSkillDir, 'SKILL.md'), '---\nname: sym-skill\n---\n# Initial\n');
  await symlink(realSkillDir, join(f.paths.librarySkills, 'sym-skill'));
  await writeFile(f.paths.library, JSON.stringify({
    mcp: [],
    skills: [{ name: 'sym-skill', agents: ['ducoro'] }],
    subagents: null,
    instructions: null,
  }));

  const engine = f.create();
  try {
    await engine.start();
    const waitUntil = async (fn, msg) => {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        if (await fn()) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      assert.fail(msg);
    };
    await waitUntil(async () => Boolean((await f.snapshot()).skills['global:sym-skill']), 'initial symlink skill sync');
    const firstHash = (await f.snapshot()).skills['global:sym-skill'].hash;

    await writeFile(join(realSkillDir, 'SKILL.md'), '---\nname: sym-skill\n---\n# Updated via symlink\n');
    await waitUntil(async () => {
      const h = (await f.snapshot()).skills['global:sym-skill']?.hash;
      return Boolean(h && h !== firstHash);
    }, 'symlink skill change detected');
  } finally {
    await engine.stop();
  }

  // Orphaned old skill entry after manifest rename is retried and cleaned up even when new name hash matches.
  const orphanState = await f.snapshot();
  orphanState.skills['global:old-sym-skill'] = { scope: 'global', name: 'old-sym-skill', sourceName: 'sym-skill', hash: 'old-h', dir: realSkillDir };
  await saveManagedState(f.stateFile, orphanState);
  await f.create().syncAll();
  assert.equal((await f.snapshot()).skills['global:old-sym-skill'], undefined);
});

test('H2: partial skill file-change preserves other-Bot retry scopes and interrupted full scan resumes as full scan', async t => {
  const waitUntil = async (fn, msg, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await fn()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(msg);
  };

  // Part A: single-Bot skill file-change preserves pending retry scope & retry timer for another Bot.
  {
    const port = await freePort();
    const f = await setupFixture(t, {
      servicePort: port,
      syncSkills: true,
      skillsScope: 'agents',
      targetAgents: ['agt-alpha', 'agt-beta'],
      resourceAssignments: {
        'agt-alpha': { skills: ['skill-a'] },
        'agt-beta': { skills: ['skill-b'] },
      },
    });
    const cliState = JSON.parse(await readFile(join(f.directory, 'cli-state.json'), 'utf8'));
    cliState.bots = ['agt-alpha', 'agt-beta'].map(id => ({
      id, name: id, modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'baseline' },
    }));
    await writeFile(join(f.directory, 'cli-state.json'), JSON.stringify(cliState));
    await writeFile(join(f.directory, 'cli-behavior.json'), JSON.stringify({
      failSkillImport: { scope: 'agt-beta', code: 'ETIMEDOUT', message: 'timed out', once: true },
    }));
    for (const name of ['skill-a', 'skill-b']) {
      const dir = join(f.paths.librarySkills, name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n# ${name} v1\n`);
    }
    await writeFile(f.paths.library, JSON.stringify({
      mcp: [],
      skills: [{ name: 'skill-a', agents: ['ducoro'] }, { name: 'skill-b', agents: ['ducoro'] }],
      subagents: null,
      instructions: null,
    }));

    const engine = f.create();
    try {
      await engine.start();
      await waitUntil(async () => Boolean((await f.snapshot()).skills['agt-alpha:skill-a']), 'initial alpha skill imported');
      const alphaHash1 = (await f.snapshot()).skills['agt-alpha:skill-a'].hash;
      assert.equal((await f.snapshot()).skills['agt-beta:skill-b'], undefined);

      // Trigger a single-Bot file change for skill-a before agt-beta's retry timer fires.
      await writeFile(join(f.paths.librarySkills, 'skill-a', 'SKILL.md'), '---\nname: skill-a\n---\n# skill-a v2\n');
      await waitUntil(async () => {
        const snap = await f.snapshot();
        return snap.skills['agt-alpha:skill-a']?.hash !== alphaHash1 &&
          Boolean(snap.skills['agt-beta:skill-b']) &&
          engine.getReport().features.skills.status === 'configured';
      }, 'skill-a updated and agt-beta retry timer preserved to import skill-b');
    } finally {
      await engine.stop();
    }
  }

  // Part B: interrupted full skill scan resumes as a full scan even when resumed by a single-skill change.
  {
    const port = await freePort();
    const f = await setupFixture(t, {
      servicePort: port,
      syncSkills: true,
      skillsScope: 'agents',
      targetAgents: ['agt-alpha', 'agt-beta'],
      resourceAssignments: {
        'agt-alpha': { skills: ['skill-a'] },
        'agt-beta': { skills: ['skill-b'] },
      },
    });
    const cliState = JSON.parse(await readFile(join(f.directory, 'cli-state.json'), 'utf8'));
    cliState.bots = ['agt-alpha', 'agt-beta'].map(id => ({
      id, name: id, modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'baseline' },
    }));
    await writeFile(join(f.directory, 'cli-state.json'), JSON.stringify(cliState));
    const markerFile = join(f.directory, 'beta-listing.marker');
    const releaseFile = join(f.directory, 'beta-listing.release');
    await writeFile(join(f.directory, 'cli-behavior.json'), JSON.stringify({
      blockSkillList: { scope: 'agt-beta', markerFile, releaseFile },
    }));
    for (const name of ['skill-a', 'skill-b']) {
      const dir = join(f.paths.librarySkills, name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n# ${name} v1\n`);
    }
    await writeFile(f.paths.library, JSON.stringify({
      mcp: [],
      skills: [{ name: 'skill-a', agents: ['ducoro'] }, { name: 'skill-b', agents: ['ducoro'] }],
      subagents: null,
      instructions: null,
    }));

    const engine = f.create();
    try {
      await engine.start();
      await waitUntil(async () => {
        try { await stat(markerFile); return true; } catch { return false; }
      }, 'startup scan reached agt-beta skill list');

      // Modify only skill-a while startup full scan is mid-flight so startup is superseded.
      await writeFile(join(f.paths.librarySkills, 'skill-a', 'SKILL.md'), '---\nname: skill-a\n---\n# skill-a interrupted\n');
      await new Promise(resolve => setTimeout(resolve, 250));
      await writeFile(releaseFile, 'go');

      await waitUntil(async () => {
        const snap = await f.snapshot();
        return Boolean(snap.skills['agt-alpha:skill-a']) &&
          Boolean(snap.skills['agt-beta:skill-b']) &&
          engine.getReport().features.skills.status === 'configured';
      }, 'interrupted full scan resumed and imported both skill-a and skill-b');
    } finally {
      await engine.stop();
    }
  }
});

test('H3: paused and non-temporary failed MCP, skill, and account operations report pending without queueing MCP probes', async t => {
  // 1. Paused MCP operation -> pending, no mcp add, no mcp probe.
  {
    const f = await setupFixture(t, { syncMcp: true });
    const c1 = { name: 'alpha', transport: 'http', url: 'http://127.0.0.1:19991', agents: ['ducoro'] };
    await writeFile(f.paths.mcp, JSON.stringify({ mcpServers: { alpha: { type: 'http', url: c1.url } } }));
    await writeFile(f.paths.library, JSON.stringify({ mcp: [c1], skills: [], subagents: null, instructions: null }));
    await setOperationControl(f.stateDir, stableRevision(['mcp', 'global', 'novadesk-alpha']), true);

    const engine = f.create();
    await engine.syncAll();
    const cmds = await f.commands();
    assert.equal(cmds.some(args => args[0] === 'mcp' && args[1] === 'add'), false);
    assert.equal(cmds.some(args => args[0] === 'mcp' && args[1] === 'probe'), false);
    assert.equal(engine.getReport().features.mcp.status, 'pending');
  }

  // 2. Non-temporary failed MCP operation -> Round 2 sees !operation, no probe queued/looped, status pending.
  {
    const f = await setupFixture(t, { syncMcp: true });
    const c1 = { name: 'alpha', transport: 'http', url: 'http://127.0.0.1:19991', agents: ['ducoro'] };
    await writeFile(f.paths.mcp, JSON.stringify({ mcpServers: { alpha: { type: 'http', url: c1.url } } }));
    await writeFile(f.paths.library, JSON.stringify({ mcp: [c1], skills: [], subagents: null, instructions: null }));
    await writeFile(join(f.directory, 'cli-behavior.json'), JSON.stringify({
      failMcpAdd: { code: 'FORBIDDEN', message: 'forbidden' },
    }));

    const engine = f.create();
    await engine.syncAll();
    assert.equal(engine.getReport().features.mcp.status, 'pending');

    const beforeSecond = (await f.commands()).length;
    await engine.syncAll('interval');
    const secondCmds = (await f.commands()).slice(beforeSecond);
    assert.equal(secondCmds.some(args => args[0] === 'mcp' && (args[1] === 'add' || args[1] === 'probe')), false);
    assert.equal(engine.getReport().features.mcp.status, 'pending');
  }

  // 3. Paused and non-temporary failed skill operations -> skills stage stays pending.
  {
    const f = await setupFixture(t, { syncSkills: true });
    const dir = join(f.paths.librarySkills, 'skill-one');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), '---\nname: skill-one\n---\n# skill-one\n');
    await writeFile(f.paths.library, JSON.stringify({
      mcp: [],
      skills: [{ name: 'skill-one', agents: ['ducoro'] }],
      subagents: null,
      instructions: null,
    }));
    await setOperationControl(f.stateDir, stableRevision(['skills', 'global', 'skill-one']), true);

    const engine = f.create();
    await engine.syncAll();
    assert.equal((await f.commands()).some(args => args[1] === 'import'), false);
    assert.equal(engine.getReport().features.skills.status, 'pending');

    // Clear pause and test non-temporary failure.
    await setOperationControl(f.stateDir, stableRevision(['skills', 'global', 'skill-one']), false);
    await writeFile(join(f.directory, 'cli-behavior.json'), JSON.stringify({
      failSkillImport: { code: 'FORBIDDEN', message: 'forbidden' },
    }));
    await engine.syncAll();
    assert.equal(engine.getReport().features.skills.status, 'pending');

    const beforeSecond = (await f.commands()).length;
    await engine.syncAll('interval');
    const secondCmds = (await f.commands()).slice(beforeSecond);
    assert.equal(secondCmds.some(args => args[1] === 'import'), false);
    assert.equal(engine.getReport().features.skills.status, 'pending');
  }

  // 4. Paused and non-temporary failed account operation -> overrides healthy library MCP to pending.
  {
    const f = await setupFixture(t, {
      syncMcp: true,
      accountConnectors: { 'agt-alpha': { github: { allow: ['read'], deny: [] } } },
    });
    const cliState = JSON.parse(await readFile(join(f.directory, 'cli-state.json'), 'utf8'));
    cliState.bots = [{
      id: 'agt-alpha', name: 'agt-alpha',
      modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'baseline' },
    }];
    await writeFile(join(f.directory, 'cli-state.json'), JSON.stringify(cliState));
    const c1 = { name: 'alpha', transport: 'http', url: 'http://127.0.0.1:19991', agents: ['ducoro'] };
    await writeFile(f.paths.mcp, JSON.stringify({ mcpServers: { alpha: { type: 'http', url: c1.url } } }));
    await writeFile(f.paths.library, JSON.stringify({ mcp: [c1], skills: [], subagents: null, instructions: null }));
    await writeFile(join(f.directory, 'cli-behavior.json'), JSON.stringify({
      accountCatalog: { github: { status: 'connected', tools: [{ slug: 'read' }] } },
      failConnectorAdd: { code: 'FORBIDDEN', message: 'forbidden' },
    }));
    await setOperationControl(f.stateDir, stableRevision(['accounts', 'agt-alpha', 'github']), true);

    const engine = f.create();
    await engine.syncAll();
    assert.equal((await f.commands()).some(args => args[0] === 'agent' && args[1] === 'connector' && args[2] === 'add'), false);
    assert.equal(engine.getReport().features.mcp.status, 'pending');

    await setOperationControl(f.stateDir, stableRevision(['accounts', 'agt-alpha', 'github']), false);
    await engine.syncAll();
    assert.equal(engine.getReport().features.mcp.status, 'pending');

    const beforeSecond = (await f.commands()).length;
    await engine.syncAll('interval');
    assert.equal((await f.commands()).slice(beforeSecond).some(args => args[2] === 'add' && args[1] === 'connector'), false);
    assert.equal(engine.getReport().features.mcp.status, 'pending');
  }
});

test('H4: dryRun does not create, modify, or delete stateDir/skill-artifacts', async t => {
  const f = await setupFixture(t, { dryRun: true, syncSkills: true });
  const dir = join(f.paths.librarySkills, 'skill-one');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), '---\nname: skill-one\n---\n# skill-one\n');
  await writeFile(f.paths.library, JSON.stringify({
    mcp: [],
    skills: [{ name: 'skill-one', agents: ['ducoro'] }],
    subagents: null,
    instructions: null,
  }));

  const artifactsDir = join(f.stateDir, 'skill-artifacts');
  const engine = f.create();
  await engine.syncAll();
  await assert.rejects(() => stat(artifactsDir), { code: 'ENOENT' });

  // Existing skill-artifacts contents must remain untouched by dryRun.
  const sentinelDir = join(artifactsDir, 'existing-artifact');
  const sentinelFile = join(sentinelDir, 'keep.txt');
  await mkdir(sentinelDir, { recursive: true });
  await writeFile(sentinelFile, 'sentinel');

  await engine.syncAll();
  assert.deepEqual(await readdir(artifactsDir), ['existing-artifact']);
  assert.equal(await readFile(sentinelFile, 'utf8'), 'sentinel');
});

test('M1: syncResources invokes pruneSkills once and calls syncSkills with alreadyPruned: true', async () => {
  let pruneCalls = 0;
  let syncSkillsExtra = null;
  const staged = [];
  const progress = { step: (_name, fn) => fn() };
  const diagnostics = { stage: (feature, status, details) => staged.push({ feature, status, details }) };
  const library = { mcp: [], skills: [{ name: 's1' }] };
  const resourcePlan = { mcpScopes: [], skillScopes: ['global'] };
  const state = { mcp: {}, skills: {} };

  await syncResources({
    library,
    resourcePlan,
    wants: feature => feature === 'skills',
    progress,
    pruneSkills: async () => { pruneCalls++; return true; },
    syncMcp: async () => ({ incomplete: false }),
    syncTotal: async () => null,
    syncSkills: async (_lib, extra) => { syncSkillsExtra = extra; return { incomplete: false }; },
    diagnostics,
    state,
    opts: {},
    requestRetry: () => {},
    log: () => {},
    setTotal: () => {},
  });

  assert.equal(pruneCalls, 1);
  assert.deepEqual(syncSkillsExtra, { alreadyPruned: true });
  assert.deepEqual(staged, [{ feature: 'skills', status: 'configured', details: { targets: ['global'], count: 0 } }]);

  // If pruneSkills returns false, syncSkills is not invoked and stage is marked pending.
  let syncSkillsCalled = false;
  staged.length = 0;
  await syncResources({
    library,
    resourcePlan,
    wants: feature => feature === 'skills',
    progress,
    pruneSkills: async () => false,
    syncMcp: async () => ({ incomplete: false }),
    syncTotal: async () => null,
    syncSkills: async () => { syncSkillsCalled = true; return { incomplete: false }; },
    diagnostics,
    state,
    opts: {},
    requestRetry: () => {},
    log: () => {},
    setTotal: () => {},
  });
  assert.equal(syncSkillsCalled, false);
  assert.equal(staged[0].status, 'pending');
});

test('M2: sourceFingerprint skips .git and node_modules and detects sub-millisecond mtimeNs changes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-fp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const skillFile = join(dir, 'SKILL.md');
  await writeFile(skillFile, '# skill\n');
  await mkdir(join(dir, '.git'), { recursive: true });
  await writeFile(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  await mkdir(join(dir, 'node_modules', 'pkg'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');

  const fp1 = await sourceFingerprint([dir]);
  assert.equal(fp1.includes('.git'), false);
  assert.equal(fp1.includes('node_modules'), false);

  await writeFile(join(dir, '.git', 'HEAD'), 'ref: refs/heads/other\n');
  await writeFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 2;\n');
  assert.equal(await sourceFingerprint([dir]), fp1);

  await utimes(skillFile, 1700000000.0001, 1700000000.0001);
  const s1 = await stat(skillFile, { bigint: true });
  const fpA = await sourceFingerprint([dir]);
  await utimes(skillFile, 1700000000.0002, 1700000000.0002);
  const s2 = await stat(skillFile, { bigint: true });
  assert.equal(s1.mtimeMs, s2.mtimeMs);
  if (s1.mtimeNs !== s2.mtimeNs) {
    const fpB = await sourceFingerprint([dir]);
    assert.notEqual(fpA, fpB);
  }
});

test('M7: in-flight checkFallback from a stopped generation cannot clobber new generation state', async t => {
  if (process.getuid?.() === 0) return;
  const { chmod } = await import('node:fs/promises');
  const port = await freePort();
  const f = await setupFixture(t, { servicePort: port, syncMcp: true });
  await mkdir(f.paths.skills, { recursive: true });
  await chmod(f.paths.skills, 0o000);
  t.after(() => chmod(f.paths.skills, 0o700).catch(() => {}));

  const originalSetTimeout = globalThis.setTimeout;
  const capturedCallbacks = [];
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (fn?.name === 'checkFallback') {
      capturedCallbacks.push(fn);
      return originalSetTimeout(() => {}, delay);
    }
    return originalSetTimeout(fn, delay, ...args);
  };
  t.after(() => { globalThis.setTimeout = originalSetTimeout; });

  const engine = f.create();
  t.after(() => engine.stop());

  await engine.start();
  assert.equal(capturedCallbacks.length, 1);

  // Start gen-1 checkFallback synchronously so fallbackPromise is active, then race stop() + start().
  const fallbackRun = capturedCallbacks[0]();
  const stopPromise = engine.stop();
  const startPromise = engine.start();
  await Promise.all([fallbackRun, stopPromise, startPromise]);

  // Gen-2 engine must remain active with watches and a fresh generation checkFallback timer.
  assert.ok(engine.watchedPaths.length > 0);
  assert.equal(capturedCallbacks.length, 2);

  await engine.stop();
  assert.deepEqual(engine.watchedPaths, []);
});
