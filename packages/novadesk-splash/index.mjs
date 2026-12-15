import { Splash } from './lifecycle.mjs';
import { discoverModels } from './discovery.mjs';
import { ModelRunner } from './models.mjs';

const locale = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || '';
const t = /^zh/i.test(locale) ? zh => zh : (_zh, en) => en;

// The settings panel writes null for cleared fields so they reset whether NovaDesk merges or replaces options.
function normalize(options) {
  return Object.fromEntries(Object.entries(options ?? {}).filter(([, value]) => value !== null && value !== ''));
}

function minutes(ms) {
  const value = Math.max(1, Math.ceil(ms / 60000));
  return t(`约 ${value} 分钟后释放`, `releases in about ${value} min`);
}

export default async function SplashPlugin(input, rawOptions = {}) {
  const options = normalize(rawOptions);
  const context = options.context ?? 262144;
  if (!Number.isInteger(context) || context < 1024) throw new Error('Splash context must be an integer >= 1024');
  for (const key of ['idleMs', 'startupMs']) {
    if (options[key] !== undefined && (!Number.isFinite(options[key]) || options[key] <= 0)) throw new Error(`Splash ${key} must be positive`);
  }
  const external = Boolean(options.baseURL);
  const base = options.baseURL || 'http://127.0.0.1:8000/v1';
  const runner = new ModelRunner(options);
  let catalog = new Map();
  let scanning;

  async function scan() {
    const installed = external
      ? (options.model ? [{ id: options.model, context, vision: options.vision }] : [])
      : await discoverModels(options.modelsDir);
    catalog = new Map(installed.map(model => {
      const window = Number.isInteger(model.context) ? Math.min(context, model.context) : context;
      return [model.id, { ...model,
        name: model.id, reasoning: true, tool_call: true,
        modalities: { input: model.vision ? ['text', 'image'] : ['text'], output: ['text'] },
        limit: { context: window, output: Math.min(32768, Math.floor(window / 4)) },
        variants: Object.fromEntries(['none', 'low', 'medium', 'high', 'xhigh'].map(effort => [effort, { reasoningEffort: effort }])),
      }];
    }));
    return Object.fromEntries([...catalog].map(([id, { args, context, vision, ...model }]) => [id, model]));
  }
  // Concurrent callers share one disk scan.
  function refresh() {
    return scanning ??= scan().finally(() => { scanning = undefined; });
  }

  async function probe(apiKey) {
    try {
      const res = await fetch(`${base.replace(/\/$/, '')}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(2000) });
      return res.ok ? t('在线', 'online') : t(`HTTP ${res.status}`, `HTTP ${res.status}`);
    } catch (error) {
      return t(`无法连接：${error.message}`, `unreachable: ${error.message}`);
    }
  }

  await refresh();
  return {
    config: async cfg => {
      cfg.provider ??= {};
      cfg.provider.splash ??= { name: 'Splash', npm: '@ai-sdk/openai-compatible', api: base, models: await refresh() };
    },
    provider: {
      id: 'splash',
      async models() {
        const models = await refresh();
        return Object.fromEntries(Object.entries(models).map(([id, model]) => [id, {
          ...model, api: { id, url: base, npm: '@ai-sdk/openai-compatible' },
          capabilities: { reasoning: true, toolcall: true, attachment: model.modalities.input.includes('image'), input: { text: true, image: model.modalities.input.includes('image') }, output: { text: true } },
          cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
        }]));
      },
    },
    auth: {
      provider: 'splash',
      icon: 'https://avatars.githubusercontent.com/u/282140180',
      methods: external
        ? [{ type: 'api', label: 'Splash API key' }]
        : [{ type: 'api', label: t('启用本地 Splash', 'Enable local Splash'), keyless: true,
            async authorize() { return { type: 'success', key: 'local', metadata: { email: 'Splash' } }; },
          }],
      async usage(getAuth) {
        if (external) {
          const auth = await getAuth();
          const key = auth?.type === 'api' ? auth.key : options.apiKey || 'local';
          return {
            plan: t('外部服务', 'External service'),
            windows: [
              { name: t('服务', 'Service'), display: `${base} · ${await probe(key)}`, aside: true },
              { name: t('模型', 'Model'), display: options.model || t('未配置', 'not configured'), aside: true },
            ],
          };
        }
        const status = runner.status();
        let display = t('未加载', 'not loaded');
        if (status.state === 'starting') display = t(`${status.model} · 启动中`, `${status.model} · starting`);
        else if (status.state === 'running') {
          display = status.active
            ? t(`${status.model} · ${status.active} 个请求进行中`, `${status.model} · ${status.active} active`)
            : `${status.model} · ${status.idleAt ? minutes(status.idleAt - Date.now()) : t('空闲', 'idle')}`;
        }
        if (status.queued) display += t(` · ${status.queued} 个排队`, ` · ${status.queued} queued`);
        const result = {
          plan: t('本地托管', 'Managed'),
          windows: [
            { name: t('状态', 'Status'), display, aside: true },
            { name: t('已安装', 'Installed'), display: t(`${catalog.size} 个模型`, `${catalog.size} models`), aside: true },
          ],
        };
        if (input?.novadesk?.cardActions) {
          result.actions = [{ id: 'rescan', label: t('重新扫描模型', 'Rescan models') }];
          if (status.state !== 'stopped') {
            const busy = status.active + status.queued;
            result.actions.unshift({ id: 'release', label: t('释放模型', 'Release model'),
              confirm: busy
                ? t(`有 ${busy} 个请求未完成，释放会中断它们。确定释放 ${status.model}？`, `${busy} requests are unfinished and will be interrupted. Release ${status.model}?`)
                : t(`停止 ${status.model} 并释放内存？下次请求会重新启动。`, `Stop ${status.model} and free its memory? The next request starts it again.`) });
          }
        }
        return result;
      },
      async action(_getAuth, _provider, { id }) {
        if (id === 'release') {
          const { model } = runner.status();
          await runner.release();
          return { message: model ? t(`已释放 ${model}`, `Released ${model}`) : t('没有驻留的模型', 'No model was loaded') };
        }
        if (id === 'rescan') {
          await refresh();
          return { message: t(`找到 ${catalog.size} 个模型`, `Found ${catalog.size} models`) };
        }
        throw new Error(`Unknown Splash action: ${id}`);
      },
      async loader(getAuth) {
        const auth = await getAuth();
        const service = external ? new Splash({ ...options, apiKey: auth?.type === 'api' ? auth.key : options.apiKey }) : undefined;
        return {
          baseURL: base,
          async fetch(request, init = {}) {
            const url = new URL(typeof request === 'string' || request instanceof URL ? request : request.url);
            const root = new URL(base);
            if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname.replace(/\/$/, '') + '/')) throw new Error('Unexpected Splash request URL');
            const path = url.pathname.slice(root.pathname.replace(/\/$/, '').length) + url.search;
            if (path === '/models' && (!init.method || init.method === 'GET')) {
              await refresh();
              return Response.json({ object: 'list', data: [...catalog.keys()].map(id => ({ id, object: 'model', owned_by: 'splash' })) });
            }
            if (service) return service.request(path, init);
            const body = JSON.parse(typeof init.body === 'string' ? init.body : new TextDecoder().decode(init.body));
            // Rescan only when a process has to start, so its arguments come from the current install.
            if (!catalog.has(body.model) || !runner.isRunning(body.model)) await refresh();
            const model = catalog.get(body.model);
            if (!model) return Response.json({ error: { message: `Splash model is not installed: ${body.model}`, type: 'invalid_request_error' } }, { status: 404 });
            return runner.request(model, path, init);
          },
        };
      },
    },
  };
}
