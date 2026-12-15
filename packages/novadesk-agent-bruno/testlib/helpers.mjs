import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tempDir(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-bruno-test-'));
  t.after(() => {
    const resolved = path.resolve(root);
    const allowed = path.resolve(os.tmpdir());
    if (!resolved.startsWith(`${allowed}${path.sep}`)) {
      throw new Error(`refusing to remove test directory outside temp: ${resolved}`);
    }
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return root;
}

export function writeJson(file, value, indent = 2) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, indent)}\n`, 'utf8');
}

export function makeStore() {
  return {
    preferences: {
      request: {
        sslVerification: true,
        timeout: 0
      },
      general: {
        defaultLocation: ''
      },
      ai: {
        enabled: false,
        providers: {
          openai: { enabled: false },
          anthropic: { enabled: false },
          'openai-compatible:existing': { enabled: true }
        },
        models: {},
        defaultModel: 'gpt-4o-mini',
        openaiCompatibleEndpoints: [
          {
            id: 'existing',
            name: 'Existing gateway',
            baseURL: 'http://127.0.0.1:8787/v1',
            models: [
              {
                id: 'existing-model-uuid',
                modelId: 'existing-model',
                label: 'Existing Model'
              }
            ]
          }
        ],
        autocomplete: {
          enabled: true,
          model: 'gpt-4o-mini',
          triggerMode: 'debounced'
        },
        security: {
          redactHeaders: true
        }
      }
    },
    themeMode: 'system',
    windowBounds: { width: 1200, height: 800 }
  };
}

export function makeSelection(overrides = {}) {
  return {
    gatewayUrl: 'http://127.0.0.1:3425/v1',
    gatewayKey: '',
    model: 'model-b',
    models: [
      { name: 'model-a', label: 'Model A' },
      { name: 'model-b', label: 'Model B' }
    ],
    ...overrides
  };
}

export function rawSelection(overrides = {}) {
  return {
    gateway: {
      url: 'http://127.0.0.1:3425/v1',
      key: ''
    },
    model: 'model-b',
    models: [
      { name: 'model-a', label: 'Model A' },
      { name: 'model-b', label: 'Model B' }
    ],
    ...overrides
  };
}

