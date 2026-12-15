import assert from 'node:assert/strict';
import { test } from 'node:test';

import { agent, connect } from '../enjoy.agent.mjs';

const gateway = {
  url: 'http://127.0.0.1:3425',
  v1: 'http://127.0.0.1:3425/v1',
  key: 'novadesk-enjoy',
};

const models = [
  { id: 'group/gp-glm5.3', name: 'gp-GLM5.3', context: 1000000, output: 128000, images: false },
  { id: 'group/gp-kimi-k3.1-pro', name: 'gp-Kimi K3.1 Pro', context: 1048576, output: 1048576, images: false },
];

test('the agent is named enjoy', () => {
  assert.equal(agent.id, 'enjoy');
  assert.equal(agent.name, 'Enjoy');
});

test('the icon is a picture novadesk can show', () => {
  assert.match(agent.icon, /^data:image\//);
});

test('the config is the plugin own bridge file', () => {
  assert.equal(agent.config, '~/.config/novadesk/enjoy-novadesk.json');
  assert.equal(agent.format, 'json');
});

test('the plugin has a folder of its own to be detected by', () => {
  assert.equal(agent.dir, '~/.config/novadesk/enjoy');
});

test('no model key: the agent is connect only', () => {
  // With a model key NovaDesk shows a model picker; without one it shows a
  // provider switch, and Enjoy's own picker is where a model is chosen.
  assert.equal(agent.model, undefined);
});

test('a notice tells the user to restart Enjoy', () => {
  assert.match(agent.notice, /Enjoy/);
});

test('connect writes the gateway and the models', () => {
  const out = connect({ gateway, models });
  assert.equal(out['provider.key'], 'novadesk-enjoy');
  assert.equal(out['provider.baseUrl'], 'http://127.0.0.1:3425/v1');
  assert.equal(out['provider.gatewayUrl'], 'http://127.0.0.1:3425');
  assert.equal(out['provider.name'], 'NovaDesk');
  assert.deepEqual(
    out.models.map((m) => m.id),
    ['group/gp-glm5.3', 'group/gp-kimi-k3.1-pro'],
  );
});

test('connect keeps the context and output of a model', () => {
  const out = connect({ gateway, models });
  assert.equal(out.models[0].context, 1000000);
  assert.equal(out.models[0].output, 128000);
});

test('connect keeps NovaDesk order and the first of a duplicate id', () => {
  const out = connect({
    gateway,
    models: [...models, { id: 'group/gp-glm5.3', name: 'again' }],
  });
  assert.deepEqual(
    out.models.map((m) => m.id),
    ['group/gp-glm5.3', 'group/gp-kimi-k3.1-pro'],
  );
});

test('a model with no context keeps zero, not a wrong number', () => {
  const out = connect({
    gateway,
    models: [{ id: 'x', name: 'X', context: 0, output: 0 }],
  });
  assert.equal(out.models[0].context, 0);
  assert.equal(out.models[0].output, 0);
});

test('a model with no name is named after its id', () => {
  const out = connect({ gateway, models: [{ id: 'x' }] });
  assert.equal(out.models[0].name, 'x');
});

test('a gateway without an address is refused', () => {
  assert.throws(() => connect({ gateway: { key: 'k' }, models }), /gateway URL/);
});

test('a gateway without a key is refused', () => {
  assert.throws(() => connect({ gateway: { v1: 'http://x/v1' }, models }), /gateway key/);
});

test('no models at all is refused', () => {
  assert.throws(() => connect({ gateway, models: [] }), /no models/);
  assert.throws(() => connect({ gateway }), /no models/);
});
