import test from 'node:test';
import assert from 'node:assert/strict';
import { onProvider } from '../prompts.middleware.js';
import { autoGroupAliases, canonicalModelId } from '../lib/prompts.js';
import { catalogHeaders, cleanModels, localCatalogUrl, writeCatalog } from '../lib/catalog.mjs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const context = (protocol = 'anthropic', provider = 'one', model = 'model-a') => ({
  protocol, model: 'group/auto', provider: { id: provider, model },
  options: { enabled: true, rules: { 'one/model-a': { prompt: 'A 的规则', enabled: true }, 'two/model-a': { prompt: 'B 的规则', enabled: true } } }
});

test('routed model and provider determine the prompt, including routing groups', () => {
  assert.equal(onProvider({ system: 'original' }, context()).system, 'original\n\nA 的规则');
  assert.equal(onProvider({ system: 'original' }, context('anthropic', 'two')).system, 'original\n\nB 的规则');
  assert.equal(onProvider({ system: 'original' }, context('anthropic', 'unknown')), undefined);
  assert.equal(onProvider({ system: 'original' }, context('anthropic', 'one', 'one/model-a')).system, 'original\n\nA 的规则');
});
test('a group rule applies to every attempt alongside the routed model rule', () => {
  const first = context();
  first.model = 'group/development';
  first.options.rules[first.model] = { prompt: '开发组规则', position: 'prepend' };
  assert.equal(onProvider({ system: 'original' }, first).system, '开发组规则\n\noriginal\n\nA 的规则');
  const fallback = { ...first, provider: { id: 'two', model: 'model-a' } };
  assert.equal(onProvider({ system: 'original' }, fallback).system, '开发组规则\n\noriginal\n\nB 的规则');
  const otherGroup = { ...first, model: 'group/other' };
  assert.equal(onProvider({ system: 'original' }, otherGroup).system, 'original\n\nA 的规则');
  const bareAlias = { ...first, model: 'development' };
  assert.equal(onProvider({ system: 'original' }, bareAlias).system, 'original\n\nA 的规则');
});

test('automatic groups match gateway IDs and still apply the routed provider rule once', () => {
  const ctx = context('chat');
  const rules = ctx.options.rules;
  rules['auto/kimi-k3.1-pro'] = { prompt: 'K', position: 'prepend' };
  rules['auto/deepseek-v4.1-flash'] = { prompt: 'D' };
  rules['auto/glm-5.4'] = { prompt: 'G' };
  ctx.options.autoGroups = autoGroupAliases(rules);
  const run = model => onProvider({ messages: [{ role: 'system', content: 'base' }] },
    { ...ctx, model }).messages[0].content;
  for (const model of ['group/auto-kimi-k3-1-pro', 'auto/kimi-k3.1-pro', 'group/auto-kimi-k3-1-pro:high[1m]']) {
    assert.equal(run(model), 'K\n\nbase\n\nA 的规则');
  }
  assert.equal(run('group/auto-deepseek-v4-1-flash'), 'base\n\nD\n\nA 的规则');
  assert.equal(run('group/auto-glm-5-4'), 'base\n\nG\n\nA 的规则');
  for (const model of ['group/kimi-k3-1-pro', 'one/kimi-k3.1-pro', 'kimi-k3.1-pro', 'group/auto-glm-5-4-free']) {
    assert.equal(run(model), 'base\n\nA 的规则');
  }
  rules['auto/kimi-k3.1-pro'].enabled = false;
  assert.equal(run('group/auto-kimi-k3-1-pro'), 'base\n\nA 的规则');
});

test('exact rules take priority, including paused rules, and ambiguous aliases never guess', () => {
  const ctx = context('anthropic', 'none');
  ctx.model = 'group/auto-glm-5-4';
  const rules = ctx.options.rules = { 'auto/glm-5.4': { prompt: 'public' } };
  assert.equal(onProvider({}, ctx).system, 'public');
  rules['auto/glm-5-4'] = { prompt: 'other' };
  assert.equal(onProvider({}, ctx), undefined);
  rules[ctx.model] = { prompt: 'exact' };
  assert.equal(onProvider({}, ctx).system, 'exact');
  rules[ctx.model].enabled = false;
  assert.equal(onProvider({}, ctx), undefined);
});

test('only automatic groups normalize version separators and vendor snapshot dates', () => {
  assert.equal(canonicalModelId('auto/DeepSeek-V4p1-flash-260910'), 'group/auto-deepseek-v4-1-flash');
  assert.equal(canonicalModelId('auto/vendor/GLM_5.4@20261101'), 'group/auto-glm-5-4');
  assert.equal(canonicalModelId('auto/kimi-k2-0905'), 'group/auto-kimi-k2-0905');
  assert.equal(canonicalModelId('auto/gpt-4o-2024-08-06'), 'group/auto-gpt-4o-2024-08-06');
  assert.equal(canonicalModelId('one/kimi-k3.1-pro-261024'), 'one/kimi-k3.1-pro-261024');
});

test('smart checks each system format and leaves existing rules and cache controls intact', () => {
  const rule = '用中文回答。\n保留代码。';
  const parts = [{ type: 'text', text: '用中文回答。', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: '保留代码。' }];
  for (const [protocol, original] of [
    ['anthropic', { system: parts }],
    ['chat', { messages: [{ role: 'system', content: 'base' }, { role: 'developer', content: parts }] }],
    ['responses', { instructions: 'base\n\n' + rule + '\n\nmore' }],
    ['responses', { input: [{ role: 'developer', content: [{ type: 'input_text', text: rule }] }] }],
    ['gemini', { systemInstruction: { parts } }],
    ['gemini', { system_instruction: { parts } }]
  ]) {
    const ctx = context(protocol);
    ctx.options.frequency = 'smart';
    ctx.options.rules['one/model-a'].prompt = rule.replace('\n', '\r\n');
    const body = structuredClone(original);
    assert.equal(onProvider(body, ctx), undefined, protocol);
    assert.deepEqual(body, original);
  }
});

test('smart ignores quotes outside instructions and remains idempotent for either position', () => {
  for (const position of ['prepend', 'append']) {
    for (const [protocol, body] of [
      ['chat', { messages: ['user','assistant','tool'].map(role => ({ role, content: '回答' })) }],
      ['responses', { instructions: '不要回答', input: [{ role: 'user', content: '回答' }] }],
      ['anthropic', { system: 'base', messages: [{ role: 'user', content: '回答' }] }],
      ['gemini', { contents: [{ role: 'user', parts: [{ text: '回答' }] }] }]
    ]) {
      const ctx = context(protocol);
      ctx.options.frequency = 'smart';
      ctx.options.rules['one/model-a'] = { prompt: ' 回答 ', position };
      assert.equal(onProvider(body, ctx), body);
      const sent = structuredClone(body);
      assert.equal(onProvider(body, ctx), undefined);
      assert.deepEqual(body, sent);
    }
  }
});

test('smart avoids identical group and model prompts without changing always mode', () => {
  const ctx = context('chat');
  ctx.model = 'group/auto-glm-5-4';
  ctx.options.rules['auto/glm-5.4'] = { prompt: 'A 的规则', position: 'prepend' };
  ctx.options.frequency = 'smart';
  const fresh = () => ({ messages: [{ role: 'system', content: 'base' }] });
  assert.equal(onProvider(fresh(), ctx).messages[0].content, 'A 的规则\n\nbase');
  ctx.options.frequency = 'always';
  assert.equal(onProvider(fresh(), ctx).messages[0].content, 'A 的规则\n\nbase\n\nA 的规则');
});

test('disabled, empty and missing rules are no-ops', () => {
  const ctx = context();
  ctx.options.enabled = false; assert.equal(onProvider({}, ctx), undefined);
  ctx.options.enabled = true; ctx.options.rules['one/model-a'].enabled = false; assert.equal(onProvider({}, ctx), undefined);
  ctx.options.rules['one/model-a'] = { prompt: ' \n ' }; assert.equal(onProvider({}, ctx), undefined);
  assert.equal(onProvider({}, { protocol: 'anthropic' }), undefined);
});
test('Anthropic text blocks retain cache markers and tools', () => {
  const block = { type: 'text', text: 'original', cache_control: { type: 'ephemeral' } };
  const tools = [{ name: 'test', input_schema: { type: 'object' } }];
  const body = { model: 'test', system: [block], tools, stream: true };
  onProvider(body, context());
  assert.deepEqual(body.system, [block, { type: 'text', text: 'A 的规则' }]);
  assert.equal(body.system[0], block); assert.equal(body.tools, tools); assert.equal(body.stream, true); assert.equal(body.model, 'test');
});
test('Anthropic missing instructions get a prompt, malformed data stays intact', () => {
  assert.equal(onProvider({}, context()).system, 'A 的规则');
  assert.equal(onProvider({ system: 7 }, context()), undefined);
});
test('Responses instructions are appended, other inputs and tools stay intact', () => {
  const input = [{ role: 'user', content: 'hello' }];
  const body = { instructions: 'original', input, tools: [] };
  assert.equal(onProvider(body, context('responses')).instructions, 'original\n\nA 的规则');
  assert.equal(body.input, input);
  assert.equal(onProvider({ instructions: [] }, context('responses')), undefined);
});
test('Chat initial developer and system instructions support both text shapes', () => {
  for (const role of ['developer', 'system']) {
    const body = { messages: [{ role, content: 'original' }, { role: 'user', content: 'hello' }] };
    onProvider(body, context('chat'));
    assert.equal(body.messages[0].role, role); assert.equal(body.messages[0].content, 'original\n\nA 的规则');
  }
  const body = { messages: [{ role: 'system', content: [{ type: 'text', text: 'original' }] }] };
  onProvider(body, context('chat')); assert.equal(body.messages[0].content.length, 2);
});
test('Chat adds initial instructions without rewriting historical messages', () => {
  const history = [{ role: 'user', content: 'hello' }, { role: 'system', content: 'historical' }];
  const body = { messages: [...history] }; onProvider(body, context('chat'));
  assert.deepEqual(body.messages.slice(1), history); assert.equal(body.messages[0].content, 'A 的规则');
});
test('Gemini supports camelCase and snake_case instruction shapes', () => {
  for (const key of ['systemInstruction', 'system_instruction']) {
    const body = { [key]: { role: 'system', parts: [{ text: 'original' }] }, contents: [] };
    onProvider(body, context('gemini'));
    assert.deepEqual(body[key].parts, [{ text: 'original' }, { text: 'A 的规则' }]);
    assert.equal(body[key].role, 'system');
  }
  assert.deepEqual(onProvider({}, context('gemini')).systemInstruction.parts, [{ text: 'A 的规则' }]);
});
test('fallback body is independently modified for each provider', () => {
  const original = { system: [{ type: 'text', text: 'original' }] };
  const first = structuredClone(original), second = structuredClone(original);
  onProvider(first, context()); onProvider(second, context('anthropic', 'two'));
  assert.equal(first.system.at(-1).text, 'A 的规则'); assert.equal(second.system.at(-1).text, 'B 的规则');
  assert.equal(original.system.length, 1);
});
test('unsupported protocol and unexpected shape are no-ops', () => {
  assert.equal(onProvider({}, context('unknown')), undefined);
  assert.equal(onProvider({}, context('chat')), undefined);
});
test('catalog keeps canonical chat models and groups without exposing extra metadata', () => {
  assert.equal(catalogHeaders['X-NovaDesk-Drawers'], 'true');
  const output = cleanModels({ data: [
    { id: 'one/a', name: '模型 A', apiKey: 'never expose' }, { id: 'one/a' },
    { id: 'group/development', display_name: '日常开发' },
    { id: 'openai/gpt-6.2-sol', display_name: 'GPT-6.2 Sol' }, { id: 'gpt-6.2-sol' },
    { id: 'openai/gpt-image-2', kind: 'image' }, { id: 'one/decision', kind: 'decision' },
    { id: 'two/b' }, { name: 'bad' }
  ] });
  assert.deepEqual(output, [
    { id: 'group/development', name: '日常开发', provider: 'group' },
    { id: 'one/a', name: '模型 A', provider: 'one' },
    { id: 'openai/gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'openai' },
    { id: 'two/b', name: 'b', provider: 'two' }
  ]);
  assert.throws(() => cleanModels({}));
});
test('catalog fetch accepts local HTTP only, never forwards secrets or remote addresses', () => {
  assert.equal(localCatalogUrl(), 'http://127.0.0.1:3425/v1/models');
  assert.equal(localCatalogUrl('localhost:4567'), 'http://localhost:4567/v1/models');
  for (const address of ['https://example.com', 'http://example.com:3425', 'http://user:password@127.0.0.1:3425']) assert.throws(() => localCatalogUrl(address));
});
test('catalog script safely encodes text and can be updated atomically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-prompt-test-'));
  try {
    const path = join(dir, 'catalog.js');
    await writeCatalog(path, { models: [{ id: 'one/a', name: '</script>' }] });
    const first = await readFile(path, 'utf8'); assert.equal(first.includes('</script>'), false);
    await writeCatalog(path, { models: [] }); assert.equal((await readFile(path, 'utf8')).includes('"models":[]'), true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('prepend works in all four protocols and keeps the original instructions', () => {
  const cases = [
    ['anthropic', { system: 'base' }, body => body.system, 'A 的规则\n\nbase'],
    ['anthropic', { system: [{ type: 'text', text: 'base', cache_control: { type: 'ephemeral' } }] }, body => body.system.map(x => x.text).join('|'), 'A 的规则|base'],
    ['responses', { instructions: 'base' }, body => body.instructions, 'A 的规则\n\nbase'],
    ['chat', { messages: [{ role: 'developer', content: 'base' }] }, body => body.messages[0].content, 'A 的规则\n\nbase'],
    ['chat', { messages: [{ role: 'system', content: [{ type: 'text', text: 'base' }] }] }, body => body.messages[0].content.map(x => x.text).join('|'), 'A 的规则|base'],
    ['gemini', { systemInstruction: { parts: [{ text: 'base' }] } }, body => body.systemInstruction.parts.map(x => x.text).join('|'), 'A 的规则|base']
  ];
  for (const [protocol, body, inspect, expected] of cases) {
    const ctx = context(protocol); ctx.options.rules['one/model-a'].position = 'prepend';
    assert.equal(inspect(onProvider(body, ctx)), expected, protocol);
  }
});
