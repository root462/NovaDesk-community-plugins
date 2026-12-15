import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { agent, connect } from '../agent.js';
const gateway = {url: 'http://127.0.0.1:3499', v1: 'http://127.0.0.1:3499/v1', key: 'fixture-agent-key'};

test('fixed contract and no model or unrelated configuration writes', () => {
  assert.equal(agent.id, 'prota');
  assert.equal(agent.config, '~/.config/prota/novadesk-agent.json');
  assert.equal(agent.dir, '~/.config/prota');
  assert.equal(agent.model, 'model');
  assert.deepEqual(Object.keys(connect({gateway})).sort(), ['apiKey', 'apiType', 'baseURL', 'managedBy', 'provider']);
});
for (const [endpoints, apiType, base] of [
  [['/v1/responses', '/v1/messages'], 'openai-responses', 'v1'],
  [['/v1/messages', '/v1/chat/completions'], 'anthropic-messages', 'url'],
  [['/v1/chat/completions'], 'openai-completions', 'v1'],
  [['/v1beta/models'], 'openai-responses', 'v1'],
  [[], 'openai-responses', 'v1'],
]) test(`protocol for ${JSON.stringify(endpoints)}`, () => {
  const input = {gateway, model: {id: 'fixture/model', native_endpoints: endpoints}};
  const before = JSON.stringify(input);
  assert.deepEqual(connect(input), {managedBy: 'novadesk', provider: 'novadesk', apiType, baseURL: gateway[base], apiKey: gateway.key});
  assert.equal(JSON.stringify(input), before);
});
test('groups and missing metadata preserve gateway translation', () => {
  assert.equal(connect({gateway, model: {id: 'group/fixture'}}).apiType, 'openai-responses');
  assert.equal(connect({gateway}).apiType, 'openai-responses');
});
test('reject invalid gateway inputs without leaking the key', () => {
  for (const url of ['https://example.com', 'http://127.0.0.1.attacker.test', 'http://user@127.0.0.1', 'http://127.0.0.1/path']) {
    assert.throws(() => connect({gateway: {...gateway, url}}), /loopback/);
  }
  assert.throws(() => connect(), /loopback/);
  assert.throws(() => connect({gateway: {...gateway, key: ''}}), /gateway key/);
  assert.throws(() => connect({gateway, model: {native_endpoints: '/v1/messages'}}), /metadata/);
  const url = 'http://[::1]:3425';
  assert.equal(connect({gateway: {...gateway, url, v1: url + '/v1'}}).baseURL, url + '/v1');
});
test('loads and executes without Node globals or browser APIs', async () => {
  const source = (await readFile(new URL('../agent.js', import.meta.url), 'utf8')).replace(/export /g, '');
  const context = vm.createContext({});
  vm.runInContext(source + '\nthis.result = connect(' + JSON.stringify({gateway}) + ');', context, {timeout: 1000});
  assert.equal(context.result.apiKey, gateway.key);
});


test('Agent and plugin cards use the same bundled Prota SVG without network requests', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const icon = await readFile(new URL('../icon.svg', import.meta.url), 'utf8');
  assert.equal(pkg.novadesk.icon, agent.icon);
  assert.equal(Buffer.from(agent.icon.split(',')[1], 'base64').toString('utf8'), icon);
  assert.ok(icon.startsWith('<svg'));
  assert.ok(pkg.files.includes('icon.svg'));
});
