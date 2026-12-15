import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rename, symlink, link } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { DocumentsAPI, validateOperation } from '../../src/server/documents-api.mjs';
import { Operations } from '../../src/server/operations.mjs';
import { createWorkspace } from '../../src/server/workspace.mjs';
import { startService } from '../../src/server/lifecycle.mjs';
import { createPlan } from '../../src/files/create-policy.mjs';
import { createDocument } from '../../src/files/create-document.mjs';

async function settledOperation(operations, id) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const operation = operations.get(id);
    if (operation.state !== 'pending') return operation;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Operation did not reach a terminal state.');
}

test('post-commit entry graph failures retain an unknown result and target lock', async context => {
  const root = await fixture(context);
  const projectId = 'project';
  const documents = new DocumentsAPI({ projects: new Map([[projectId, { path: root }]]), settings: { ignored: [] } });
  let graphCalls = 0;
  documents.graph = async () => {
    graphCalls += 1;
    throw new Error('Injected post-commit graph failure.');
  };
  const operations = new Operations('epoch');
  const payload = validateOperation({ operationId: 'create-graph-failure', kind: 'create-entry', entryName: 'AGENTS.md' });
  const execute = () => documents.execute(projectId, payload);
  assert.equal(operations.submit(projectId, payload.entryName, payload, execute).state, 'pending');
  const outcome = await settledOperation(operations, payload.operationId);
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '');
  assert.equal(outcome.state, 'unknown');
  assert.equal(outcome.error, 'save-result-unknown');
  assert.equal('result' in outcome, false);
  assert.deepEqual(operations.submit(projectId, payload.entryName, payload, execute), outcome);
  assert.throws(() => operations.submit(projectId, payload.entryName, { ...payload, operationId: 'create-second-attempt' }, execute), { code: 'busy', status: 409 });
  assert.equal(graphCalls, 1);
});

test('non-string operation IDs are rejected over HTTP without writing files', async context => {
  const root = await fixture(context);
  const stateDir = await fixture(context);
  const workspace = await createWorkspace({ stateDir, sourceLoader: async () => ({ records: [{ path: root, source: 'sessions', last: '' }], sources: [] }) });
  const service = await startService({ port: 0, workspace });
  context.after(() => service.close());
  const html = await (await fetch(service.url)).text();
  const token = html.match(/name="rules-token" content="([a-f0-9]+)"/)[1];
  const headers = { 'x-rules-token': token, 'content-type': 'application/json' };
  const catalog = await (await fetch(service.url + 'api/v1/refresh', { method: 'POST', headers })).json();
  const projectId = catalog.projects[0].id;
  for (const operationId of [12345678, ['operation-array'], null, { id: 'operation-object' }, true]) {
    const response = await fetch(service.url + `api/v1/projects/${projectId}/operations`, {
      method: 'POST', headers, body: JSON.stringify({ operationId, kind: 'create-entry', entryName: 'AGENTS.md' }),
    });
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error, 'validation');
    assert.deepEqual(await readdir(root), []);
  }
  const missing = await fetch(service.url + 'api/v1/operations/12345678', { headers });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'unknown-operation');
});

test('external graph nodes cannot be read through the document API', async context => {
  const outside = await fixture(context, { 'private.md': 'outside-private-content' });
  const root = await fixture(context, { 'AGENTS.md': `@../${path.basename(outside)}/private.md` });
  const documents = new DocumentsAPI({ projects: new Map([['project', { path: root }]]), settings: { ignored: [] } });
  const graph = await documents.graph('project');
  const external = graph.nodes.find(node => node.status === 'external');
  assert.ok(external);
  assert.equal(JSON.stringify(graph).includes('outside-private-content'), false);
  await assert.rejects(documents.read('project', external.id), { code: 'unsafe-path', status: 403 });
  assert.equal(await readFile(path.join(outside, 'private.md'), 'utf8'), 'outside-private-content');
});

test('operation capacity preserves existing pending and terminal records', async () => {
  const operations = new Operations('epoch', 1);
  const payload = { operationId: 'capacity-original', kind: 'create-entry', entryName: 'AGENTS.md' };
  let finish;
  let executions = 0;
  const execute = () => {
    executions += 1;
    return new Promise(resolve => { finish = resolve; });
  };
  const pending = operations.submit('project', 'AGENTS.md', payload, execute);
  await new Promise(resolve => setImmediate(resolve));
  assert.throws(() => operations.submit('project', 'CLAUDE.md', { ...payload, operationId: 'capacity-rejected' }, execute), { code: 'capacity', status: 429 });
  assert.deepEqual(operations.get(payload.operationId), pending);
  assert.deepEqual(operations.submit('project', 'AGENTS.md', payload, execute), pending);
  const result = { id: 'document', path: 'AGENTS.md', content: '', version: 'version', readOnly: false, reason: '' };
  finish(result);
  const outcome = await settledOperation(operations, payload.operationId);
  assert.equal(outcome.state, 'succeeded');
  assert.deepEqual(outcome.result, result);
  assert.throws(() => operations.submit('project', 'CLAUDE.md', { ...payload, operationId: 'capacity-rejected' }, execute), { code: 'capacity', status: 429 });
  assert.deepEqual(operations.get(payload.operationId), outcome);
  assert.deepEqual(operations.submit('project', 'AGENTS.md', payload, execute), outcome);
  assert.equal(executions, 1);
});

test('creation revalidates a confirmed parent replaced by an external junction', async context => {
  const root = await fixture(context, { 'docs/existing.md': 'internal' });
  const outside = await fixture(context, { 'sentinel.md': 'outside-original' });
  const target = 'docs/missing.md';
  const plan = await createPlan(root, target);
  assert.equal(plan.allowed, true);
  assert.deepEqual(plan.directories, []);
  await rename(path.join(root, 'docs'), path.join(root, 'docs-original'));
  await symlink(outside, path.join(root, 'docs'), 'junction');
  await assert.rejects(createDocument(root, target), { code: 'outside-project', status: 403 });
  assert.deepEqual(await readdir(outside), ['sentinel.md']);
  assert.equal(await readFile(path.join(outside, 'sentinel.md'), 'utf8'), 'outside-original');
  assert.equal(await readFile(path.join(root, 'docs-original/existing.md'), 'utf8'), 'internal');
});

test('operation kinds cannot use inherited object keys or array coercion', () => {
  for (const kind of ['constructor', '__proto__', 'toString', ['create-reference'], null]) {
    assert.throws(() => validateOperation({ operationId: 'strict-kind-0001', kind, documentId: 'document' }), { code: 'validation', status: 422 });
  }
});

test('opening an existing entry with shared identity returns its current graph ID read-only', async context => {
  const root = await fixture(context, { 'AGENTS.md': '# Shared entry' });
  await link(path.join(root, 'AGENTS.md'), path.join(root, 'GEMINI.md'));
  const documents = new DocumentsAPI({ projects: new Map([['project', { path: root }]]), settings: { ignored: [] } });
  const result = await documents.execute('project', { kind: 'create-entry', entryName: 'GEMINI.md' });
  assert.equal(result.readOnly, true);
  assert.equal(result.content, '# Shared entry');
  assert.equal((await documents.read('project', result.id)).content, '# Shared entry');
  assert.equal(await readFile(path.join(root, 'GEMINI.md'), 'utf8'), '# Shared entry');
});
