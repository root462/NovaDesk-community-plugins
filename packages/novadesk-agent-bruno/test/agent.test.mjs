import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agent,
  buildSelectionPayload,
  connect
} from '../bruno.agent.mjs';
import { parseSelection } from '../lib/bruno-store.mjs';

test('agent metadata targets Bruno and the NovaDesk bridge file', () => {
  assert.equal(agent.id, 'bruno');
  assert.equal(agent.name, 'Bruno');
  assert.equal(agent.config, '~/.config/novadesk/bruno-agent.json');
  assert.equal(agent.dir, '~/.config/novadesk/bruno-home');
  assert.equal(agent.format, 'json');
  assert.match(agent.icon, /^data:image\/png;base64,/);
});

test('connect builds NovaDesk dotted config keys and dedupes models', () => {
  const input = {
    gateway: { v1: 'http://127.0.0.1:3425/v1///', key: '' },
    model: { id: 'opencode-go/beam-free', name: 'Beam Free' },
    models: [
      { id: 'opencode-go/hungerg-free', name: 'HungerG Free' },
      { id: 'opencode-go/beam-free', name: 'Beam Free' },
      { id: 'opencode-go/beam-free', name: 'Duplicate' },
      { id: '', name: 'Invalid' }
    ]
  };

  const payload = buildSelectionPayload(input);
  assert.deepEqual(payload, {
    'gateway.url': 'http://127.0.0.1:3425/v1',
    'gateway.key': '',
    model: 'opencode-go/beam-free',
    models: [
      { name: 'opencode-go/hungerg-free', label: 'HungerG Free' },
      { name: 'opencode-go/beam-free', label: 'Beam Free' }
    ]
  });
  assert.deepEqual(connect(input), payload);
});

test('parseSelection accepts nested and dotted gateway formats', () => {
  const nested = parseSelection({
    gateway: { url: 'http://127.0.0.1:3425/v1/', key: 'local' },
    model: 'model-b',
    models: [
      { name: 'model-a', label: 'A' },
      { name: 'model-b', label: 'B' },
      { name: 'model-b', label: 'duplicate' }
    ]
  });
  assert.deepEqual(nested, {
    gatewayUrl: 'http://127.0.0.1:3425/v1',
    gatewayKey: 'local',
    model: 'model-b',
    models: [
      { name: 'model-a', label: 'A' },
      { name: 'model-b', label: 'B' }
    ]
  });

  const dotted = parseSelection({
    'gateway.url': 'http://127.0.0.1:3425/v1/chat/completions',
    'gateway.key': '',
    model: 'model-b',
    models: [{ name: 'model-a' }]
  });
  assert.equal(dotted.gatewayUrl, 'http://127.0.0.1:3425/v1');
  assert.deepEqual(dotted.models.map((model) => model.name), ['model-b', 'model-a']);
});

test('parseSelection rejects disconnected and invalid payloads', () => {
  assert.equal(parseSelection(null), null);
  assert.equal(parseSelection({}), null);
  assert.equal(parseSelection({ gateway: { url: 'ftp://localhost' }, models: [{ name: 'x' }] }), null);
  assert.equal(parseSelection({ gateway: { url: 'http://localhost:3425/v1' }, models: [] }), null);
  assert.equal(
    parseSelection({ gateway: { url: 'not a url' }, model: 'x', models: [{ name: 'x' }] }),
    null
  );
});

