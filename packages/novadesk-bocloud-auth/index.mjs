export const PROVIDER = 'bocloud-plugin';
export const BASE = 'https://bomate.cn/v1';

const initialModels = {
  'BoCloud-2.0': { name: 'BoCloud-2.0', limit: { context: 1000000, output: 348000 } },
  'deepseek-v4.1-flash': { name: 'deepseek-v4.1-flash', limit: { context: 1000000, output: 384000 }, reasoning: true },
  'deepseek-v4-pro': { name: 'deepseek-v4-pro', limit: { context: 1000000, output: 384000 }, reasoning: true },
  'Tima-3.4': { name: 'Tima-3.4', limit: { context: 1000000, output: 348000 } },
};

function apiKey(auth) {
  return auth?.type === 'api' && typeof auth.key === 'string' ? auth.key.trim() : '';
}

// The key belongs only to BoCloud's HTTPS API. Do not send it to another
// origin, or follow a redirect from the vendor to a different address.
function vendorFetch(input, init, key) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== 'https://bomate.cn' || (url.pathname !== '/v1' && !url.pathname.startsWith('/v1/'))) {
    throw new Error('BoCloud request is outside the configured API');
  }
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set('Authorization', `Bearer ${key}`);
  return fetch(input, { ...init, headers, redirect: 'error' });
}

async function listModels(key, signal) {
  const response = await vendorFetch(`${BASE}/models`, { method: 'GET', signal }, key);
  if (!response.ok) throw new Error(`BoCloud model list returned HTTP ${response.status}`);
  const result = await response.json();
  if (!Array.isArray(result?.data)) throw new Error('BoCloud returned an invalid model list');
  return result.data.filter(model => typeof model?.id === 'string' && model.id.trim() !== '');
}

export const BoCloudAuthPlugin = async () => ({
  config: async cfg => {
    cfg.provider ??= {};
    cfg.provider[PROVIDER] ??= {
      name: 'BoCloud (Plugin)',
      npm: '@ai-sdk/openai-compatible',
      api: BASE,
      models: structuredClone(initialModels),
    };
  },
  auth: {
    provider: PROVIDER,
    methods: [{
      type: 'api',
      label: 'BoCloud API key',
      prompts: [{ type: 'password', key: 'key', message: 'BoCloud API key' }],
      async authorize(inputs, { signal } = {}) {
        const key = typeof inputs?.key === 'string' ? inputs.key.trim() : '';
        if (!key) return { type: 'failed', error: 'Enter a BoCloud API key' };
        try {
          await listModels(key, signal);
          return { type: 'success', key };
        } catch {
          return { type: 'failed', error: 'BoCloud could not validate the API key or reach its model list' };
        }
      },
    }],
    async loader(getAuth) {
      const key = apiKey(await getAuth());
      if (!key) return {};
      return {
        baseURL: BASE,
        fetch: (input, init) => vendorFetch(input, init, key),
      };
    },
  },
  provider: {
    id: PROVIDER,
    async models(provider, { auth } = {}) {
      const key = apiKey(auth);
      if (!key) return provider.models;
      const models = await listModels(key);
      return Object.fromEntries(models.map(model => [model.id, {
        ...(Object.hasOwn(provider.models ?? {}, model.id) ? provider.models[model.id] : {}),
        id: model.id,
        name: typeof model.name === 'string' && model.name ? model.name : model.id,
        api: { id: model.id, url: BASE, npm: '@ai-sdk/openai-compatible' },
      }]));
    },
  },
});
