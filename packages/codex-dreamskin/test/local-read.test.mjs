import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalService } from '../src/local.mjs';

test('preview requests share a theme scan and mutations invalidate their image paths', { skip: process.platform !== 'win32' }, async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dreamskin-preview-test-')));
  try {
    const first = join(root, 'first.png');
    const second = join(root, 'second.png');
    await writeFile(first, 'image');
    await writeFile(second, 'replacement');
    let imagePath = first;
    let scans = 0;
    const local = await createLocalService({ root, async execute({ args }) {
      const operation = args[args.indexOf('-Operation') + 1];
      if (operation === 'status') {
        scans++;
        // Exercise in-flight sharing, not only already-completed snapshots.
        await new Promise(resolve => setImmediate(resolve));
        return JSON.stringify({ active: { Id: 'one', Name: 'One', ImagePath: imagePath, Theme: {} }, themes: [{ Id: 'one', Name: 'One', ImagePath: imagePath }] });
      }
      if (operation === 'use') {
        imagePath = second;
        return JSON.stringify({ Id: 'one', Name: 'One' });
      }
      throw Error(`Unexpected operation ${operation}`);
    } });
    const initial = await Promise.all([local.image('active'), local.image('one'), local.status()]);
    assert.equal(initial[0].path, first);
    assert.equal(initial[1].path, first);
    assert.equal(scans, 1);
    await Promise.all([local.image('active'), local.image('one')]);
    assert.equal(scans, 1);
    await local.use({ id: 'one' });
    assert.equal((await local.image('active')).path, second);
    assert.equal(scans, 2);
    // An explicit status refresh must still detect edits made outside this service.
    imagePath = first;
    await local.status();
    assert.equal((await local.image('active')).path, first);
    assert.equal(scans, 3);
    // Cached discovery cannot bypass per-request filesystem checks.
    await rm(first);
    await assert.rejects(local.image('one'), { code: 'ENOENT' });
  } finally { await rm(root, { force: true, recursive: true }); }
});
