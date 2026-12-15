import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { findProjectRoot } from '../../src/projects/project-roots.mjs';
import { scanParents } from '../../src/projects/parent-scan.mjs';
import { loadSources } from '../../src/projects/sources.mjs';
import { StateStore } from '../../src/projects/store.mjs';

test('Library dir shape verified on NovaDesk 0.1.4572; only metadata survives', async () => {
  const result = await loadSources(async args => args[0] === 'sessions' ? [] : [{ dir: 'F:/project', name: 'project', instr: 'private instructions', agentFiles: ['private'] }]);
  assert.deepEqual(result.records, [{ path: 'F:/project', source: 'library', last: '' }]);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('non-Git roots use nearest rule root and parents discover only explicit projects', async context => {
  const root = await fixture(context, { 'project/AGENTS.md': '', 'project/src/file': '', 'plain/file': '', 'repo/.git': 'gitdir: elsewhere', 'node_modules/dependency/CLAUDE.md': '' });
  assert.equal(await findProjectRoot(path.join(root, 'project/src')), path.join(root, 'project'));
  assert.equal(await findProjectRoot(path.join(root, 'plain')), path.join(root, 'plain'));
  const result = await scanParents([root]);
  assert.deepEqual(result.records.map(record => path.relative(root, record.path)).sort(), ['project', 'repo']);
  assert.equal((await scanParents([root], { maxEntries: 1 })).source.status, 'limited');
});

test('state rejects structurally corrupted nested settings before any save', async context => {
  const root = await fixture(context, { 'state.json': JSON.stringify({ version: 1, projects: [], settings: { scanRoots: [42], ignored: [] } }) });
  const store = new StateStore(path.join(root, 'state.json'));
  await assert.rejects(store.load());
  await assert.rejects(store.save({}));
});

test('parent scan budgets include flat directories and are shared across roots', async context => {
  const root = await fixture(context, { 'AGENTS.md': '', 'one': '', 'two': '' });
  const second = await fixture(context, { 'CLAUDE.md': '' });
  assert.equal((await scanParents([root], { maxEntries: 1 })).source.status, 'limited');
  assert.equal((await scanParents([root], { maxEntries: 3 })).source.status, 'ok');
  assert.equal((await scanParents([root, second], { maxEntries: 3 })).source.status, 'limited');
});
