import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  gptEngineSetting,
  isConnected,
  modelIds,
  openaiSetting,
  translate,
} from '../lib/bridge.mjs';

const bridge = {
  provider: {
    name: 'NovaDesk',
    key: 'novadesk-enjoy',
    baseUrl: 'http://127.0.0.1:3425/v1',
    gatewayUrl: 'http://127.0.0.1:3425',
  },
  models: [
    { id: 'group/gp-glm5.3', name: 'gp-GLM5.3', context: 1000000, output: 128000 },
    { id: 'group/gp-kimi-k3.1-pro', name: 'gp-Kimi K3.1 Pro', context: 1048576, output: 1048576 },
  ],
};

test('the model ids come in NovaDesk order', () => {
  assert.deepEqual(modelIds(bridge), ['group/gp-glm5.3', 'group/gp-kimi-k3.1-pro']);
});

test('a duplicate id is kept once', () => {
  assert.deepEqual(modelIds({ models: [{ id: 'a' }, { id: 'a' }, { id: 'b' }] }), ['a', 'b']);
});

test('an empty bridge has no models', () => {
  assert.deepEqual(modelIds(null), []);
  assert.deepEqual(modelIds({}), []);
  assert.deepEqual(modelIds({ models: 'no' }), []);
});

test('a bridge with a key is connected', () => {
  assert.equal(isConnected(bridge), true);
});

test('a bridge without a key is not connected', () => {
  assert.equal(isConnected({ provider: { key: '' } }), false);
  assert.equal(isConnected({ provider: {} }), false);
  assert.equal(isConnected(null), false);
});

test('the openai row holds the key, the address and the model list', () => {
  const row = openaiSetting(bridge);
  assert.equal(row.key, 'novadesk-enjoy');
  assert.equal(row.baseUrl, 'http://127.0.0.1:3425/v1');
  // Enjoy splits this string by commas to fill its model picker.
  assert.equal(row.models, 'group/gp-glm5.3,group/gp-kimi-k3.1-pro');
});

test('every job of the engine takes a model NovaDesk offers', () => {
  const engine = gptEngineSetting(bridge, {
    name: 'openai',
    models: { default: 'group/gp-kimi-k3.1-pro', lookup: 'gpt-4o' },
  });
  assert.equal(engine.name, 'openai');
  assert.equal(engine.models.default, 'group/gp-kimi-k3.1-pro');
  // The user's own gpt-4o is not a model of NovaDesk's, so it moves to the
  // default the user chose.
  assert.equal(engine.models.lookup, 'group/gp-kimi-k3.1-pro');
});

test('a model of NovaDesk that a job names is kept', () => {
  const engine = gptEngineSetting(bridge, {
    models: { default: 'group/gp-kimi-k3.1-pro', translate: 'group/gp-kimi-k3.1-pro' },
  });
  assert.equal(engine.models.default, 'group/gp-kimi-k3.1-pro');
  assert.equal(engine.models.translate, 'group/gp-kimi-k3.1-pro');
});

test('jobs without a model of their own take the default the user chose', () => {
  const engine = gptEngineSetting(bridge, {
    models: { default: 'group/gp-kimi-k3.1-pro', lookup: 'gpt-4o', analyze: '' },
  });
  // Not the first of the list: the default the user had picked.
  assert.equal(engine.models.lookup, 'group/gp-kimi-k3.1-pro');
  assert.equal(engine.models.analyze, 'group/gp-kimi-k3.1-pro');
});

test('a default the gateway does not have falls back to the first model', () => {
  const engine = gptEngineSetting(bridge, { models: { default: 'gpt-4o' } });
  assert.equal(engine.models.default, 'group/gp-glm5.3');
  assert.equal(engine.models.translate, 'group/gp-glm5.3');
});

test('every job of the engine is there', () => {
  const engine = gptEngineSetting(bridge, {});
  assert.deepEqual(Object.keys(engine.models).sort(), [
    'analyze',
    'default',
    'extractStory',
    'lookup',
    'translate',
  ]);
});

test('the two rows together are what Enjoy needs', () => {
  const out = translate(bridge, { gpt_engine: { models: { default: 'gpt-4o' } } });
  assert.equal(out.openai.models, 'group/gp-glm5.3,group/gp-kimi-k3.1-pro');
  assert.equal(out.gpt_engine.name, 'openai');
  assert.equal(out.gpt_engine.models.default, 'group/gp-glm5.3');
});
