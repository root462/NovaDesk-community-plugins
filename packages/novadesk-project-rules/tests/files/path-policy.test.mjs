import test from 'node:test';
import assert from 'node:assert/strict';
import { symlink, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { inspectPath } from '../../src/files/path-policy.mjs';
import { createPlan } from '../../src/files/create-policy.mjs';

test('component boundaries reject traversal and similar prefixes', async context => {
  const root = await fixture(context, { 'AGENTS.md': 'safe' });
  assert.equal((await inspectPath(root, 'AGENTS.md')).exists, true);
  await assert.rejects(inspectPath(root, '../outside.md'), { code: 'outside-project' });
  await assert.rejects(inspectPath(root, root + '-other/secret.md'), { code: 'outside-project' });
  await assert.rejects(inspectPath(root, 'AGENTS.md:private.md'), { code: 'unsafe-path' });
});

test('junction escape blocks reads and creation without following external data', async context => {
  const root = await fixture(context);
  const outside = await fixture(context, { 'secret.md': 'must not read' });
  await symlink(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(inspectPath(root, 'linked/secret.md'), { code: 'outside-project' });
  const plan = await createPlan(root, 'linked/new.md');
  assert.equal(plan.allowed, false);
});

test('creation preflight exposes directories and rejects ambiguous device paths', async context => {
  const root = await fixture(context);
  const plan = await createPlan(root, 'docs/checks/review.md');
  assert.equal(plan.allowed, true);
  assert.deepEqual(plan.directories, [path.join(root, 'docs'), path.join(root, 'docs/checks')]);
  for (const invalid of ['../outside.md', 'C:relative.md', 'NUL.md', 'file.md:stream', '\\\\server\\share\\a.md']) {
    assert.equal((await createPlan(root, invalid)).allowed, false, invalid);
  }
  await mkdir(path.join(root, 'docs'));
  assert.equal((await createPlan(root, 'docs/checks/review.md')).directories.length, 1);
});
