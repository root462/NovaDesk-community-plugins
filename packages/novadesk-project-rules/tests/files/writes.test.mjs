import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink, symlink, mkdir, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { readDocument } from '../../src/files/read-document.mjs';
import { saveDocument } from '../../src/files/save-document.mjs';
import { createDocument } from '../../src/files/create-document.mjs';
import { atomicWrite } from '../../src/files/atomic-write.mjs';
import { Operations } from '../../src/server/operations.mjs';

test('atomic replacement preserves BOM/CRLF; stale same-size/time edits conflict', async context => {
  const root = await fixture(context, { 'AGENTS.md': '\ufeffone\r\n' });
  const initial = await readDocument(root, 'AGENTS.md');
  const saved = await saveDocument(root, 'AGENTS.md', initial.version, 'two\r\n');
  assert.equal(saved.content, 'two\r\n');
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '\ufefftwo\r\n');
  await writeFile(path.join(root, 'AGENTS.md'), '\ufeffsix\r\n');
  await utimes(path.join(root, 'AGENTS.md'), saved.stat.atime, saved.stat.mtime);
  await assert.rejects(saveDocument(root, 'AGENTS.md', saved.version, 'mine'), { code: 'version-conflict' });
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '\ufeffsix\r\n');
  await unlink(path.join(root, 'AGENTS.md'));
  await assert.rejects(saveDocument(root, 'AGENTS.md', saved.version, 'mine'), { code: 'version-conflict' });
});

test('exclusive creation never overwrites and rechecks changed parents', async context => {
  const root = await fixture(context);
  const outside = await fixture(context);
  await createDocument(root, 'docs/missing.md');
  await writeFile(path.join(root, 'docs/missing.md'), 'external');
  assert.equal((await createDocument(root, 'docs/missing.md')).content, 'external');
  await symlink(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(createDocument(root, 'linked/escape.md'));
  await assert.rejects(createDocument(root, '../escape.md'));
});

test('an already existing safe internal linked Markdown opens read-only without replacement', async context => {
  const root = await fixture(context, { 'docs/existing.md': 'linked-original' });
  await symlink(path.join(root, 'docs'), path.join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  const existing = await createDocument(root, 'alias/existing.md');
  assert.equal(existing.content, 'linked-original');
  assert.equal(existing.readOnly, true);
  assert.equal(await readFile(path.join(root, 'docs/existing.md'), 'utf8'), 'linked-original');
});

test('replacement failure keeps original intact; post-commit failure is unknown', async context => {
  const root = await fixture(context, { 'AGENTS.md': 'original' });
  const file = path.join(root, 'AGENTS.md');
  await assert.rejects(atomicWrite(file, Buffer.from('mine'), { beforeReplace: async () => { throw new Error('failure'); } }));
  assert.equal(await readFile(file, 'utf8'), 'original');
  await assert.rejects(atomicWrite(file, Buffer.from('mine'), { afterReplace: async () => { throw new Error('verify'); } }), { code: 'save-result-unknown' });
  assert.equal(await readFile(file, 'utf8'), 'mine');
});

test('operations are idempotent, serialize targets and retain pending/unknown results', async () => {
  const ops = new Operations('epoch', 3);
  let finish;
  const task = () => new Promise(resolve => { finish = resolve; });
  const payload = { operationId: 'operation-0001', kind: 'save' };
  const pending = ops.submit('project', 'doc', payload, task);
  assert.equal(pending.state, 'pending');
  assert.equal(ops.submit('project', 'doc', payload, task).id, pending.id);
  assert.throws(() => ops.submit('project', 'doc', { ...payload, kind: 'create-entry' }, task), { code: 'operation-id-reused' });
  assert.throws(() => ops.submit('project', 'doc', { ...payload, operationId: 'operation-0002' }, task), { code: 'busy' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ops.get(payload.operationId).state, 'pending');
  finish({ id: 'doc' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ops.get(payload.operationId).state, 'succeeded');
  ops.submit('project', 'doc', { ...payload, operationId: 'operation-0003' }, async () => { const error = new Error('unknown'); error.code = 'save-result-unknown'; throw error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ops.get('operation-0003').state, 'unknown');
  assert.throws(() => ops.submit('project', 'doc', { ...payload, operationId: 'operation-0004' }, task), { code: 'busy' });
  assert.throws(() => ops.get('missing'), { code: 'unknown-operation' });
});
