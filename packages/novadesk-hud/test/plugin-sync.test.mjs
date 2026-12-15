import assert from 'node:assert/strict';
import test from 'node:test';

import { SYNCED_MODULES, syncPluginLib } from '../scripts/sync-plugin-lib.mjs';

test('plugin/lib 与 src 保持逐字节一致（避免插件副本漂移）', () => {
  const drifted = syncPluginLib({ check: true });
  assert.deepEqual(drifted, [], `先运行 npm run sync-plugin：${drifted.join(', ')}`);
  assert.ok(SYNCED_MODULES.includes('collect.mjs'));
});
