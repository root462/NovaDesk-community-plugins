import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, utimes, link, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { readDocument, identity } from '../../src/files/read-document.mjs';
import { inspectPath } from '../../src/files/path-policy.mjs';

test('content versions detect same-size same-time changes and preserve BOM/CRLF', async context => {
  const root = await fixture(context, { 'AGENTS.md': '\ufeffone\r\ntwo\r\n' });
  const first = await readDocument(root, 'AGENTS.md');
  assert.equal(first.content, 'one\r\ntwo\r\n');
  assert.equal(first.readOnly, false);
  await writeFile(path.join(root, 'AGENTS.md'), '\ufeffsix\r\ntwo\r\n');
  await utimes(path.join(root, 'AGENTS.md'), first.stat.atime, first.stat.mtime);
  assert.notEqual((await readDocument(root, 'AGENTS.md')).version, first.version);
});

test('unsupported encoding and hard links cannot be silently rewritten', async context => {
  const root = await fixture(context, { 'AGENTS.md': Buffer.from([0xff, 0xfe, 0x41, 0]) });
  assert.equal((await readDocument(root, 'AGENTS.md')).readOnly, true);
  await writeFile(path.join(root, 'CLAUDE.md'), 'text');
  await link(path.join(root, 'CLAUDE.md'), path.join(root, 'shared.md'));
  assert.equal((await readDocument(root, 'CLAUDE.md')).readOnly, true);
});

test('oversized document is a limit error, not empty or missing', async context => {
  const root = await fixture(context, { 'GEMINI.md': Buffer.alloc(1048577, 65) });
  await assert.rejects(readDocument(root, 'GEMINI.md'), { code: 'limit' });
});

test('path inspection and document versions retain exact filesystem identities beyond Number precision', async context => {
  const root = await fixture(context, { 'AGENTS.md': 'exact identity' });
  const exact = await lstat(path.join(root, 'AGENTS.md'), { bigint: true });
  const inspected = await inspectPath(root, 'AGENTS.md');
  assert.equal(typeof inspected.stat.ino, 'bigint');
  assert.equal(typeof inspected.stat.dev, 'bigint');
  assert.equal(identity(inspected.stat), `${exact.dev}:${exact.ino}`);
  const document = await readDocument(root, 'AGENTS.md');
  assert.equal(typeof document.stat.ino, 'bigint');
  assert.equal(identity(document.stat), identity(inspected.stat));
  assert.ok(document.version.startsWith(`${exact.dev}:${exact.ino}:`));
});
