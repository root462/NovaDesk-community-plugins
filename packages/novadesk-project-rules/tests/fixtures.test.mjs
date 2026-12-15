import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { realpath, symlink } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers.mjs';

test('fixtures use canonical paths even when the temporary directory is a filesystem alias', async context => {
  const root = await fixture(context);
  const alias = path.join(root, 'linked-temp');
  await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const original = os.tmpdir;
  context.mock.method(os, 'tmpdir', () => alias);
  syncBuiltinESMExports();
  context.after(() => { os.tmpdir = original; syncBuiltinESMExports(); });
  const directory = await fixture(context, { 'AGENTS.md': '# Fixture' });
  assert.equal(directory, await realpath(directory));
});
