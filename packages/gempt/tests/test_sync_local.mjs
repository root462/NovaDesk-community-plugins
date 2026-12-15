import { userInfo } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNovaDeskReloadEnv, shouldSkipNovaDeskSelfReload } from '../scripts/sync-local.mjs';

test('buildNovaDeskReloadEnv uses the real home for isolated worker sandboxes', () => {
  const env = buildNovaDeskReloadEnv({ HOME: '/home/test/.cache/gempt-worker/step-home' });
  assert.equal(env.HOME, userInfo().homedir);
  assert.equal(env.USERPROFILE, userInfo().homedir);
});

test('shouldSkipNovaDeskSelfReload guards against reloading NovaDesk inside a GemPT worker', () => {
  assert.equal(shouldSkipNovaDeskSelfReload({}), false);
  assert.equal(shouldSkipNovaDeskSelfReload({ GEMPT_RUN_ID: '5b561b1135354fe2bde975fa4df85358' }), true);
  assert.equal(shouldSkipNovaDeskSelfReload({ GEMPT_WORKER_CONTEXT: '{"run_id":"abc"}' }), true);
  assert.equal(shouldSkipNovaDeskSelfReload({ GEMPT_RUN_ID: '   ', GEMPT_WORKER_CONTEXT: '' }), false);
  assert.equal(shouldSkipNovaDeskSelfReload({ GEMPT_RUN_ID: '5b561b1135354fe2bde975fa4df85358', GEMPT_ALLOW_SELF_RELOAD: '1' }), false);
});
