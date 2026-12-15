import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fixture } from '../helpers.mjs';
import { findProjectRoot } from '../../src/projects/project-roots.mjs';
import { Catalog } from '../../src/projects/catalog.mjs';
import { StateStore } from '../../src/projects/store.mjs';
import filesystem from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

test('nearest Git boundaries retain nested repositories and worktrees', async context => {
  const root = await fixture(context, { '.git/HEAD': 'ref: main', 'nested/.git': 'gitdir: elsewhere', 'src/file.txt': 'a' });
  await mkdir(path.join(root, 'nested/src'), { recursive: true });
  assert.equal(await findProjectRoot(path.join(root, 'src')), root);
  assert.equal(await findProjectRoot(path.join(root, 'nested/src')), path.join(root, 'nested'));
  assert.equal(await findProjectRoot(path.join(root, 'src'), [path.join(root, 'src')]), path.join(root, 'src'));
});

test('catalog auto-includes empty projects, merges roots and persists ignores', async context => {
  const root = await fixture(context, { '.git/HEAD': 'main', 'AGENTS.md': '# Rules', 'src/file.txt': '' });
  const empty = await fixture(context);
  const state = await fixture(context);
  let records = [{ path: root, source: 'library', last: '' }, { path: path.join(root, 'src'), source: 'sessions', last: '' }, { path: empty, source: 'sessions', last: '2026-11-26T00:00:00Z' }];
  const store = new StateStore(path.join(state, 'state.json'));
  const catalog = new Catalog({ store, sourceLoader: async () => ({ records, sources: [] }) });
  await catalog.load();
  const result = await catalog.refresh();
  assert.equal(result.projects.length, 2);
  assert.equal(result.projects[0].status, 'ready');
  assert.equal(result.projects[1].status, 'empty');
  const ignored = result.projects[0].id;
  await catalog.updateSettings({ scanRoots: [], ignored: [ignored] });
  assert.equal((await catalog.refresh()).projects.length, 1);
  records = [];
  assert.equal((await catalog.refresh()).projects.length, 1);
  const reopened = new Catalog({ store: new StateStore(path.join(state, 'state.json')), sourceLoader: async () => ({ records: [], sources: [] }) });
  await reopened.load();
  assert.equal(reopened.snapshot().projects.length, 1);
});

test('damaged state is retained and never overwritten silently', async context => {
  const root = await fixture(context, { 'state.json': 'damaged' });
  const file = path.join(root, 'state.json');
  const store = new StateStore(file);
  await assert.rejects(store.load());
  await assert.rejects(store.save({ version: 1, projects: [], settings: { scanRoots: [], ignored: [] } }));
  assert.equal(await readFile(file, 'utf8'), 'damaged');
});

test('a non-directory project remains visible as inaccessible, never pending or empty', async context => {
  const root = await fixture(context, { 'not-a-directory': '' });
  const state = await fixture(context);
  const catalog = new Catalog({ store: new StateStore(path.join(state, 'state.json')), sourceLoader: async () => ({ records: [{ path: path.join(root, 'not-a-directory'), source: 'library', last: '' }], sources: [] }) });
  await catalog.load();
  assert.equal((await catalog.refresh()).projects[0].status, 'inaccessible');
});

test('catalog resolves each repeated source path only once per refresh and merges metadata', async context => {
  const root = await fixture(context, { 'AGENTS.md': '# Rules' });
  const store = { load: async () => ({ settings: { scanRoots: [], ignored: [] }, projects: [] }), save: async () => {} };
  const records = Array.from({ length: 20 }, (_, index) => ({ path: root, source: index === 0 ? 'library' : 'sessions', last: String(index).padStart(2, '0') }));
  const catalog = new Catalog({ store, sourceLoader: async () => ({ records, sources: [] }) });
  const original = filesystem.stat;
  let resolutions = 0;
  const mocked = context.mock.method(filesystem, 'stat', async (...args) => {
    if (args[0] === root) resolutions += 1;
    return original(...args);
  });
  syncBuiltinESMExports();
  context.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  await catalog.load();
  const first = await catalog.refresh();
  assert.equal(first.projects.length, 1);
  assert.deepEqual(first.projects[0].sources.sort(), ['library', 'sessions']);
  assert.equal(first.projects[0].last, '19');
  assert.equal(resolutions, 1);
  await catalog.refresh();
  assert.equal(resolutions, 2);
});

test('catalog caches failed root resolutions only within their refresh', async context => {
  const root = await fixture(context, { 'not-directory': '' });
  const target = path.join(root, 'not-directory');
  const store = { load: async () => ({ settings: { scanRoots: [], ignored: [] }, projects: [] }), save: async () => {} };
  const records = Array.from({ length: 8 }, () => ({ path: target, source: 'sessions', last: '' }));
  const catalog = new Catalog({ store, sourceLoader: async () => ({ records, sources: [] }) });
  const original = filesystem.stat;
  let resolutions = 0;
  const mocked = context.mock.method(filesystem, 'stat', async (...args) => {
    if (args[0] === target) resolutions += 1;
    return original(...args);
  });
  syncBuiltinESMExports();
  context.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  await catalog.load();
  assert.equal((await catalog.refresh()).projects[0].status, 'inaccessible');
  assert.equal(resolutions, 1);
  assert.equal((await catalog.refresh()).projects[0].status, 'inaccessible');
  assert.equal(resolutions, 2);
});
