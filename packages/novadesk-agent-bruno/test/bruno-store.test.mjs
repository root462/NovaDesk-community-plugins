import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applySelectionToPreferences,
  buildEndpoint,
  inspectBrunoPreferences,
  parseSelection,
  readBrunoPreferences,
  restorePreferences
} from '../lib/bruno-store.mjs';
import { makeSelection, makeStore, tempDir, writeJson } from '../testlib/helpers.mjs';

test('apply writes only NovaDesk fields and leaves unrelated preferences intact', () => {
  const original = makeStore();
  const snapshot = structuredClone(original);
  const selection = makeSelection();

  const result = applySelectionToPreferences(original, selection, null);
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.modelCount, 2);
  assert.equal(result.activeModel.modelId, 'model-b');

  // Input is not mutated.
  assert.deepEqual(original, snapshot);

  const ai = result.store.preferences.ai;
  assert.equal(ai.enabled, true);
  assert.equal(ai.providers['openai-compatible:novadesk'].enabled, true);
  assert.equal(ai.providers['openai-compatible:existing'].enabled, true);
  assert.equal(ai.defaultModel, result.activeModel.id);
  assert.equal(ai.autocomplete.model, result.activeModel.id);
  assert.equal(ai.openaiCompatibleEndpoints.length, 2);

  const existing = ai.openaiCompatibleEndpoints.find((endpoint) => endpoint.id === 'existing');
  assert.equal(existing.baseURL, 'http://127.0.0.1:8787/v1');
  assert.equal(existing.models[0].id, 'existing-model-uuid');

  const novadesk = ai.openaiCompatibleEndpoints.find((endpoint) => endpoint.id === 'novadesk');
  assert.equal(novadesk.name, 'NovaDesk');
  assert.equal(novadesk.baseURL, 'http://127.0.0.1:3425/v1');
  assert.deepEqual(
    novadesk.models.map((model) => model.modelId),
    ['model-a', 'model-b']
  );

  assert.equal(result.store.themeMode, 'system');
  assert.deepEqual(result.store.windowBounds, { width: 1200, height: 800 });
});

test('repeated sync is idempotent and preserves internal model ids', () => {
  const first = applySelectionToPreferences(makeStore(), makeSelection(), null);
  assert.equal(first.ok, true);
  const firstIds = first.endpoint.models.map((model) => model.id);

  const second = applySelectionToPreferences(first.store, makeSelection(), first.state);
  assert.equal(second.ok, true);
  assert.equal(second.changed, false);
  assert.deepEqual(second.endpoint.models.map((model) => model.id), firstIds);

  const changed = makeSelection({
    model: 'model-c',
    models: [
      { name: 'model-b', label: 'Model B' },
      { name: 'model-c', label: 'Model C' }
    ]
  });
  const third = applySelectionToPreferences(second.store, changed, second.state);
  assert.equal(third.ok, true);
  assert.equal(third.changed, true);
  assert.equal(third.endpoint.models[0].id, firstIds[1]);
  assert.notEqual(third.endpoint.models[1].id, firstIds[0]);
});

test('disconnect restores the original snapshot', () => {
  const original = makeStore();
  const result = applySelectionToPreferences(original, makeSelection(), null);
  const restored = restorePreferences(result.store, result.state);

  assert.equal(restored.ok, true);
  assert.equal(restored.changed, true);
  assert.deepEqual(restored.store, original);
});

test('an existing novadesk endpoint keeps its name and model ids, then restores', () => {
  const original = makeStore();
  original.preferences.ai.openaiCompatibleEndpoints.push({
    id: 'novadesk',
    name: 'My NovaDesk',
    baseURL: 'http://old:3425/v1',
    models: [{ id: 'keep-this-uuid', modelId: 'model-a', label: 'Old A' }]
  });
  original.preferences.ai.providers['openai-compatible:novadesk'] = { enabled: false };

  const result = applySelectionToPreferences(original, makeSelection(), null);
  assert.equal(result.ok, true);
  assert.equal(result.endpoint.name, 'My NovaDesk');
  assert.equal(result.endpoint.models[0].id, 'keep-this-uuid');
  assert.equal(result.store.preferences.ai.providers['openai-compatible:novadesk'].enabled, true);

  const restored = restorePreferences(result.store, result.state);
  assert.deepEqual(restored.store, original);
});

test('explicitly disabled selected model is enabled and restored', () => {
  const built = buildEndpoint(makeSelection()).endpoint;
  const activeId = built.models.find((model) => model.modelId === 'model-b').id;

  const original = makeStore();
  original.preferences.ai.openaiCompatibleEndpoints.push({
    ...built,
    baseURL: 'http://old:3425/v1'
  });
  original.preferences.ai.models[activeId] = { enabled: false };
  const snapshot = structuredClone(original);

  const applied = applySelectionToPreferences(original, makeSelection(), null);
  assert.equal(applied.ok, true);
  assert.equal(applied.store.preferences.ai.models[activeId].enabled, true);

  const restored = restorePreferences(applied.store, applied.state);
  assert.equal(restored.store.preferences.ai.models[activeId].enabled, false);
  assert.deepEqual(restored.store, snapshot);
});

test('buildEndpoint rejects empty selections and skips overlong ids', () => {
  assert.throws(
    () => buildEndpoint({ gatewayUrl: 'http://localhost/v1', models: [] }),
    /no model ids/
  );

  const result = buildEndpoint({
    gatewayUrl: 'http://localhost/v1',
    models: [
      { name: 'x'.repeat(201) },
      { name: 'ok' }
    ]
  });
  assert.equal(result.endpoint.models.length, 1);
  assert.equal(result.endpoint.models[0].modelId, 'ok');
  assert.equal(result.warnings.length, 1);
});

test('invalid endpoint storage is rejected without mutation', () => {
  const store = makeStore();
  store.preferences.ai.openaiCompatibleEndpoints = {};
  const snapshot = structuredClone(store);
  const result = applySelectionToPreferences(store, makeSelection(), null);
  assert.equal(result.ok, false);
  assert.match(result.reason, /not an array/);
  assert.deepEqual(store, snapshot);
});

test('read and inspect preferences', (t) => {
  const root = tempDir(t);
  const file = path.join(root, 'preferences.json');
  const store = makeStore();
  writeJson(file, store, '\t');

  const read = readBrunoPreferences(file);
  assert.equal(read.ok, true);
  assert.equal(read.store.preferences.request.timeout, 0);

  const info = inspectBrunoPreferences(read.store);
  assert.equal(info.ok, true);
  assert.equal(info.aiEnabled, false);
  assert.equal(info.endpointCount, 1);
  assert.equal(info.novadeskInstalled, false);

  const applied = applySelectionToPreferences(read.store, makeSelection(), null);
  const appliedInfo = inspectBrunoPreferences(applied.store);
  assert.equal(appliedInfo.aiEnabled, true);
  assert.equal(appliedInfo.endpointCount, 2);
  assert.equal(appliedInfo.novadeskInstalled, true);
  assert.equal(appliedInfo.providerEnabled, true);
  assert.equal(appliedInfo.novadeskModelCount, 2);
  assert.equal(appliedInfo.novadeskModel, 'model-b');

  fs.writeFileSync(file, '{broken', 'utf8');
  const broken = readBrunoPreferences(file);
  assert.equal(broken.ok, false);
  assert.match(broken.reason, /not valid JSON/);
});

test('parser keeps unsupported but present fields out of the desired state', () => {
  assert.deepEqual(
    parseSelection({
      gateway: { url: 'http://localhost:3425/v1' },
      model: 'b',
      models: [{ name: 'a', label: 'A', foo: 'bar' }]
    }),
    {
      gatewayUrl: 'http://localhost:3425/v1',
      gatewayKey: '',
      model: 'b',
      models: [{ name: 'b' }, { name: 'a', label: 'A' }]
    }
  );
});

