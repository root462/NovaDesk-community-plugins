import { readFileSync } from 'node:fs';
import {
  API_BASE_URL,
  CONSENT_VERSION,
  LOCALIZED,
  PROVIDER_ID,
  hasConsent,
  listModels,
  readDailyQuota,
} from './lib/coarena.mjs';

const COARENA_ICON = `data:image/svg+xml;base64,${readFileSync(
  new URL('./coarena.svg', import.meta.url),
).toString('base64')}`;

const PROVIDER_DEFAULTS = {
  npm: '@ai-sdk/openai-compatible',
  name: 'CoArena',
  options: { baseURL: API_BASE_URL },
  models: {},
};

const consentPrompt = {
  type: 'select',
  key: 'dataConsent',
  message: LOCALIZED.consentPrompt,
  options: [
    { label: '不同意 / I do not agree', value: 'no' },
    { label: '同意并继续 / Agree and continue', value: 'yes' },
  ],
};

const keyPrompt = {
  type: 'password',
  key: 'apiKey',
  message: 'CoArena API key',
  placeholder: '粘贴 API key / Paste API key',
  when: { key: 'dataConsent', op: 'eq', value: 'yes' },
};

const plugin = async (input = {}) => ({
  config: async (config) => {
    config.provider ??= {};
    const existing = config.provider[PROVIDER_ID] ?? {};
    config.provider[PROVIDER_ID] = {
      ...PROVIDER_DEFAULTS,
      ...existing,
      npm: existing.npm ?? PROVIDER_DEFAULTS.npm,
      name: existing.name ?? PROVIDER_DEFAULTS.name,
      options: {
        ...PROVIDER_DEFAULTS.options,
        ...(existing.options ?? {}),
        baseURL: existing.options?.baseURL ?? API_BASE_URL,
      },
      models: {
        ...PROVIDER_DEFAULTS.models,
        ...(existing.models ?? {}),
      },
    };
  },
  auth: {
    provider: PROVIDER_ID,
    methods: [
      {
        type: 'api',
        label: 'CoArena API key',
        prompts: [consentPrompt, keyPrompt],
        async authorize(inputs = {}) {
          if (inputs.dataConsent !== 'yes') {
            return {
              type: 'failed',
              error: LOCALIZED.consentRequired,
            };
          }

          if (typeof inputs.apiKey !== 'string' || inputs.apiKey.trim() === '') {
            return {
              type: 'failed',
              error: LOCALIZED.keyRequired,
            };
          }

          return {
            type: 'success',
            key: inputs.apiKey.trim(),
            metadata: { consentVersion: CONSENT_VERSION },
          };
        },
      },
    ],
    icon: COARENA_ICON,
    options: [
      {
        key: 'english-usage',
        label: 'English usage text',
        labels: {
          zh: '英文用量文案',
          'zh-TW': '英文用量文字',
        },
        description: 'Show CoArena usage text in English instead of Chinese.',
        descriptions: {
          zh: '开启后，CoArena 用量卡片将显示英文文案。',
          'zh-TW': '啟用後，CoArena 用量卡片會顯示英文文字。',
        },
        default: false,
      },
    ],
    async loader(getAuth, providerConfig = {}) {
      const auth = await getAuth();
      if (!hasConsent(auth)) {
        throw new Error(LOCALIZED.consentRequired);
      }
      return {
        apiKey: auth.key.trim(),
        baseURL: providerConfig.options?.baseURL ?? API_BASE_URL,
      };
    },
    async usage(getAuth, _model, { signal } = {}) {
      const option = input?.novadesk?.option;
      const language =
        typeof option === 'function' && option(PROVIDER_ID, 'english-usage') === true ? 'en' : 'zh';
      let auth;
      try {
        auth = await getAuth();
      } catch {
        return { error: LOCALIZED.authUnavailable, windows: [] };
      }
      if (!hasConsent(auth)) {
        return { error: LOCALIZED.consentRequired, windows: [] };
      }
      return readDailyQuota(auth.key.trim(), globalThis.fetch, { signal, language });
    },
  },
  provider: {
    id: PROVIDER_ID,
    async models(provider, { auth, signal } = {}) {
      return listModels(provider, auth, globalThis.fetch, { signal });
    },
  },
});

export default plugin;
