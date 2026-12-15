import { replaceSession } from './sessions.mjs';
import { bridgeRequest, requireSession, signInMessage } from './transport.mjs';

const id = 'xipu-ai';
const api = 'https://xipu.invalid/v1';
const sdk = '@ai-sdk/openai-compatible';
const routes = new Map([
  [`POST ${api}/chat/completions`, '/v1/chat/completions'],
  [`POST ${api}/responses`, '/v1/responses'],
  [`GET ${api}/models`, '/v1/models'],
  ['GET https://xipu.invalid/health', '/health']
]);
function expired() {
  return Response.json({ error: { code: 'school_auth_required', message: signInMessage } }, {
    status: 401, headers: { 'X-NovaDesk-Sign-In': 'expired' }
  });
}

function modelList(rows, frontend) {
  return Object.fromEntries(rows.map(({ id, name, multimodal }) => [id, {
    id, name: name || id, api: { id, url: api, npm: sdk },
    also: ['@ai-sdk/openai'],
    capabilities: {
      toolcall: true, attachment: multimodal === true || frontend === 'modern',
      input: { text: true, image: multimodal === true, pdf: frontend === 'modern' }, output: { text: true }
    }
  }]));
}

export default async function Xipu({ client } = {}) {
  let observed, account;
  async function predecessor() {
    let stored;
    // NovaDesk supplies the scoped account to auth.lock. Older hosts return a stub without invoking it.
    await client?.auth?.lock?.({ path: { id } }, value => { stored = value; });
    if (stored?.type === 'api') return stored;
    const auth = await account?.();
    return auth?.type === 'api' ? auth : observed;
  }
  return {
    config(config) {
      config.provider ??= {};
      config.provider[id] = { name: 'XIPU AI', npm: sdk, api, models: {} };
    },
    auth: {
      provider: id, single: true,
      methods: ['modern', 'v3'].map(frontend => ({
        type: 'oauth', label: frontend === 'modern' ? 'Sign in using /chat (modern, recommended)' : 'Sign in using /v3/chat (legacy)',
        async authorize() {
          return {
            url: '', method: 'auto', instructions: 'Complete school sign-in in the XIPU window and open Chat.',
            async callback(_code, { signal } = {}) {
              try {
                return await replaceSession(frontend, signal, predecessor);
              } catch (error) { return { type: 'failed', error: error.message }; }
            }
          };
        }
      })),
      async loader(getAuth) {
        account = getAuth;
        return { baseURL: api, fetch: async (input, init = {}) => {
          if (input instanceof Request) {
            init = new Request(input, init);
            input = init.url;
          }
          const method = String(init.method ?? 'GET').replace(/^(get|post)$/i, verb => verb.toUpperCase());
          const path = routes.get(`${method} ${input}`);
          if (!path) {
            return Response.json({ error: { message: 'Unsupported XIPU endpoint.' } }, { status: 400 });
          }
          try {
            const auth = await getAuth();
            const profile = requireSession(auth);
            const response = await bridgeRequest(profile, path, { method, body: init.body, signal: init.signal },
              process.platform === 'linux' ? auth.metadata?.linuxCache : undefined);
            if (response.ok) return response;
            const text = await response.text();
            let code;
            try { code = JSON.parse(text)?.error?.code; } catch { /* Preserve the bridge response. */ }
            if (response.status === 401 || code === 'school_auth_required') return expired();
            return new Response(text, { status: response.status, headers: response.headers });
          } catch (error) {
            if (error.signIn === 'expired') return expired();
            throw error;
          }
        } };
      }
    },
    provider: {
      id,
      async models(_provider, { auth, signal } = {}) {
        if (auth?.type !== 'api') return {};
        const profile = requireSession(auth);
        observed = auth;
        let transient = false;
        try {
          const response = await bridgeRequest(profile, '/v1/models', { signal }, process.platform === 'linux' ? auth.metadata?.linuxCache : undefined);
          if (response.status === 401) throw Object.assign(new Error(signInMessage), { signIn: 'expired' });
          const body = await response.json();
          if (body.error?.code === 'school_auth_required') throw Object.assign(new Error(signInMessage), { signIn: 'expired' });
          if (!response.ok || !Array.isArray(body.data)) {
            transient = [429, 503, 504].includes(response.status) || body.error?.upstream?.http_status >= 500
              || ['school_network_error', 'school_rate_limited'].includes(body.error?.code);
            throw new Error(body.error?.message || 'The school model catalog is unavailable.');
          }
          return modelList(body.data, auth.metadata.frontend);
        } catch (error) {
          transient ||= ['ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(error.code);
          if (!transient || signal?.aborted || !auth.metadata?.catalog) throw error;
          const saved = modelList(JSON.parse(auth.metadata.catalog), auth.metadata.frontend);
          saved[Symbol.for('novadesk.fellBack')] = true;
          return saved;
        }
      }
    }
  };
}
