import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { rename, symlink, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { createWorkspace } from '../../src/server/workspace.mjs';
import { startService } from '../../src/server/lifecycle.mjs';

async function setup(context) {
  const root = await fixture(context, { 'AGENTS.md': '@docs/guide.md\n@docs/missing.md\n@../outside.md\n`docs/*.md`', 'docs/guide.md': '# Guide' });
  const stateDir = await fixture(context);
  const calls = [];
  const workspace = await createWorkspace({ stateDir, sourceLoader: async () => ({ records: [{ path: root, source: 'library', last: '' }], sources: [] }), revealOptions: { launch: (...args) => {
    calls.push(args); const child = new EventEmitter(); child.unref = () => {}; queueMicrotask(() => child.emit('spawn')); return child;
  } } });
  const service = await startService({ port: 0, workspace }); context.after(() => service.close());
  const token = (await (await fetch(service.url)).text()).match(/name="rules-token" content="([a-f0-9]+)"/)[1];
  const headers = { 'x-rules-token': token, 'content-type': 'application/json' };
  const request = async (route, method = 'GET', body, customHeaders = headers) => {
    const response = await fetch(service.url + 'api/v1' + route, { method, headers: customHeaders, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const catalog = (await request('/refresh', 'POST')).body;
  const project = catalog.projects[0]; const base = '/projects/' + project.id;
  const graph = (await request(base + '/graph')).body;
  return { root, calls, workspace, project, base, graph, headers, request };
}

test('Explorer dispatch is authenticated, node-scoped and accepts only an empty JSON object', async context => {
  const { root, calls, base, graph, headers, request } = await setup(context);
  const node = graph.nodes.find(item => item.path === 'AGENTS.md'); const route = base + '/documents/' + node.id + '/reveal';
  assert.equal((await request(route, 'POST', {}, { 'content-type': 'application/json' })).status, 401);
  assert.equal((await request(route, 'POST', {}, { ...headers, origin: 'https://untrusted.example' })).status, 403);
  for (const body of [{ path: root }, { command: 'explorer' }, [], null, 'ignored']) assert.equal((await request(route, 'POST', body)).status, 422);
  assert.equal((await request(route, 'POST', {}, { ...headers, 'content-type': 'text/plain' })).status, 415);
  assert.equal((await request(route)).status, 404);
  assert.equal(calls.length, 0);
  const response = await request(route, 'POST', {});
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { requested: true });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1], process.platform === 'darwin' ? ['-R', path.join(root, 'AGENTS.md')] : ['/select,', '"' + path.join(root, 'AGENTS.md') + '"']);
});

test('external, missing, invalid, unknown and ignored targets cannot dispatch Explorer', async context => {
  const { calls, workspace, project, base, graph, request } = await setup(context);
  for (const node of graph.nodes.filter(item => item.status !== 'available')) assert.equal((await request(base + '/documents/' + node.id + '/reveal', 'POST', {})).status, 403);
  assert.equal((await request(base + '/documents/unknown-document/reveal', 'POST', {})).status, 404);
  await workspace.catalog.updateSettings({ scanRoots: [], ignored: [project.id] });
  assert.equal((await request(base + '/documents/' + graph.roots[0] + '/reveal', 'POST', {})).status, 404);
  assert.equal(calls.length, 0);
});

test('a deleted file or newly escaping junction is revalidated after the graph snapshot', async context => {
  const { root, calls, base, graph, request } = await setup(context);
  const outside = await fixture(context, { 'guide.md': 'private' });
  const guide = graph.nodes.find(item => item.path === 'docs/guide.md');
  await rename(path.join(root, 'docs'), path.join(root, 'original-docs'));
  await symlink(outside, path.join(root, 'docs'), 'junction');
  assert.equal((await request(base + '/documents/' + guide.id + '/reveal', 'POST', {})).status, 403);
  await unlink(path.join(root, 'AGENTS.md'));
  assert.equal((await request(base + '/documents/' + graph.roots[0] + '/reveal', 'POST', {})).status, 404);
  assert.equal(calls.length, 0);
});

test('cached nodes cannot reveal files after a new Git or catalog child-project boundary appears', async context => {
  for (const boundary of ['git', 'catalog']) {
    const { root, calls, workspace, base, graph, request } = await setup(context);
    const guide = graph.nodes.find(item => item.path === 'docs/guide.md');
    if (boundary === 'git') await writeFile(path.join(root, 'docs/.git'), 'gitdir: worktree');
    else workspace.catalog.projects.set('child-project', { path: path.join(root, 'docs') });
    assert.equal((await request(base + '/documents/' + guide.id + '/reveal', 'POST', {})).status, 403, boundary);
    assert.equal(calls.length, 0);
  }
});

test('reveal rechecks the physical child-project boundary behind an internal junction', async context => {
  const { root, calls, workspace, base, request } = await setup(context);
  await symlink(path.join(root, 'docs'), path.join(root, 'linked'), 'junction');
  await writeFile(path.join(root, 'AGENTS.md'), '@linked/guide.md');
  const graph = (await request(base + '/graph')).body;
  const guide = graph.nodes.find(item => item.path === 'linked/guide.md');
  assert.equal(guide.status, 'available');
  workspace.catalog.projects.set('child-project', { path: path.join(root, 'docs') });
  assert.equal((await request(base + '/documents/' + guide.id + '/reveal', 'POST', {})).status, 403);
  assert.equal(calls.length, 0);
});
