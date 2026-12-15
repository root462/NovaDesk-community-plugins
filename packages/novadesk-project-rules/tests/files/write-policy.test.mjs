import test from 'node:test';
import assert from 'node:assert/strict';
import { writableVolume } from '../../src/files/write-policy.mjs';

test('macOS accepts only APFS/HFS+ and rejects network, unknown and failed volume probes', async () => {
  for (const type of [0x1a, 0x11, 0x1an]) assert.equal(await writableVolume('/fixture', { platform: 'darwin', inspectVolume: async () => ({ type }) }), true);
  for (const type of [0x6969, 0x517b, 0, undefined]) assert.equal(await writableVolume('/fixture', { platform: 'darwin', inspectVolume: async () => ({ type }) }), false);
  assert.equal(await writableVolume('/fixture', { platform: 'darwin', inspectVolume: async () => { throw new Error('unavailable'); } }), false);
  assert.equal(await writableVolume('/fixture', { platform: 'linux' }), false);
});
