import test from 'node:test';
import assert from 'node:assert/strict';
import filesystem from 'node:fs/promises';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from '../helpers.mjs';
import { scanEntries } from '../../src/rules/entry-scan.mjs';

test('root-only entry discovery has constant metadata I/O across ten thousand unrelated files', async context => {
  const root = await fixture(context, { 'AGENTS.md': '# Fixture' });
  for (let directory = 0; directory < 200; directory += 1) {
    const folder = path.join(root, `unrelated-${directory}`);
    await filesystem.mkdir(folder);
    await Promise.all(Array.from({ length: 50 }, (_, file) => filesystem.writeFile(path.join(folder, `asset-${file}.txt`), '')));
  }
  const counts = { opendir: 0, dirents: 0, lstat: 0, realpath: 0, access: 0 };
  const originals = Object.fromEntries(Object.keys(counts).filter(name => name !== 'dirents').map(name => [name, filesystem[name]]));
  for (const [name, original] of Object.entries(originals)) {
    context.mock.method(filesystem, name, async (...args) => {
      counts[name] += 1;
      const result = await original(...args);
      if (name === 'opendir') {
        const iterate = result[Symbol.asyncIterator].bind(result);
        result[Symbol.asyncIterator] = async function* () { for await (const entry of iterate()) { counts.dirents += 1; yield entry; } };
      }
      return result;
    });
  }
  syncBuiltinESMExports();
  context.after(() => { Object.assign(filesystem, originals); syncBuiltinESMExports(); });
  const start = performance.now();
  const result = await scanEntries(root);
  context.diagnostic(JSON.stringify({ milliseconds: Number((performance.now() - start).toFixed(2)), counts }));
  assert.deepEqual(result, { entries: ['AGENTS.md'], partial: false, issues: [] });
  assert.equal(counts.opendir, 0);
  assert.equal(counts.dirents, 0);
  assert.equal(counts.lstat, 4);
  assert.equal(counts.realpath, 1);
  assert.equal(counts.access, 1);
});
