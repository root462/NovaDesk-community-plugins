import { PROVIDER_ID, PROVIDER_NAME, pluginIcon, resolveDataDir, settings } from './lib/settings.mjs';
import { labelFields, messageFields, setHostLocale, t } from './lib/i18n.mjs';
import { buildSession, identityFromToken, listSessions, parsePaste, readSession, touchSession, writeSession } from './lib/session.mjs';
import { forward, verifySession } from './lib/upstream.mjs';
import { listModels } from './lib/models.mjs';
import { usageFor } from './lib/usage.mjs';
import { cleanupSessions, pluginInstalled } from './lib/cleanup.mjs';
import { CATEGORY, expiredError } from './lib/errors.mjs';
import { openInBrowser } from './lib/open-browser.mjs';

const NPM = '@ai-sdk/openai-compatible';
const MAX_CONCURRENCY = 2;
/** Lower case only: NovaDesk drops a switch whose key is not [a-z0-9_-]{1,40}. */
const OPTION_ALLOW_TOOLS = 'allow-tools';

/** When the sign-in started: the entry page is opened once, when the first field is asked. */
let signInOpenedAt = 0;
const underTest = () =>
  Boolean(process.env.NODE_TEST_CONTEXT) || (process.argv[1] || '').endsWith('.test.mjs');

/** Open the fixed entry page in the user's default browser once per sign-in attempt. */
function openEntryPage(url) {
  if (underTest()) return false;
  const now = Date.now();
  if (signInOpenedAt > 0 && now - signInOpenedAt < 5000) return true;
  if (!openInBrowser(url)) return false;
  signInOpenedAt = now;
  return true;
}


/** The three fields of the step-by-step sign-in: one per thing the user copies. */
function signInPrompts(opts) {
  return [
    {
      type: 'text',
      key: 'requestUrl',
      ...messageFields(
        `1. The page just opened (${opts.entryURL}) is the campus portal's app list. Sign in there, click ChatUJN in the list to open it, then press F12 (⌥⌘I on macOS) → Network → Fetch/XHR → reload, click a request whose URL contains /api/ (…/api/models or …/api/chat/completions) and paste its Request URL here. Leave this blank when signing in again to an account this computer already knows: the saved address is reused. The sign-in stays on this computer and is used only against the campus endpoint; you have 10 minutes.`,
        `1. 刚打开的页面（${opts.entryURL}）是校园门户的应用列表。在那里登录，然后在列表里点 ChatUJN 打开它，再按 F12（macOS 按 ⌥⌘I）→ Network → Fetch/XHR → 刷新，点一条 URL 含 /api/ 的请求（…/api/models 或 …/api/chat/completions），把它的 Request URL 粘到这里。同一账号重新登录时可留空，插件会沿用记住的地址。登录状态只保存在本机，只用于访问校园接口；整次登录限时 10 分钟。`,
      ),
      placeholder: `${opts.webvpnOrigin}/https/…/api/models?vpn-…`,
      validate: (value) => {
        const text = String(value ?? '').trim();
        if (!text) return undefined;
        const parsed = parsePaste(text, { origin: opts.webvpnOrigin });
        return parsed.failure === 'url' ? pasteError(parsed) : undefined;
      },
    },
    {
      type: 'password',
      key: 'cookie',
      ...messageFields(
        '2. From that same request: Headers → Request Headers → everything after "Cookie: " — the whole value, not one cookie of it and not the Set-Cookie response header. Do not sign out of the campus account in the browser afterwards: signing out invalidates this sign-in.',
        '2. 同一条请求：Headers → Request Headers → Cookie: 冒号后面的整段值——不是其中某一个 Cookie，也不是响应头里的 Set-Cookie。复制后不要在浏览器里退出校园账号，退出会让这份登录失效。',
      ),
      validate: (value) =>
        String(value ?? '').trim() === '' ? t('Paste the Cookie value.', '请粘贴 Cookie 的值。') : undefined,
    },
    {
      type: 'password',
      key: 'token',
      optional: true,
      ...messageFields(
        '3. From that same request: the string after "Authorization: Bearer" (a long value starting with eyJ). Leave blank when the Cookie already has token=, or when signing in again to an account this computer already knows — the plugin reuses the saved token.',
        '3. 同一条请求：Authorization: Bearer 后面的那串（以 eyJ 开头的长串）。Cookie 里已有 token= 时留空；同一账号重新登录时也可留空，插件会沿用本机已保存的令牌。',
      ),
    },
  ];
}

function pasteError(parsed) {
  if (parsed.failure === 'url') {
    const reason = parsed.detail?.reason;
    if (reason === 'missing') {
      return t(
        'The request URL is missing. Paste the URL of the request you copied the Cookie from, then a space, then the Cookie value.',
        '缺少请求的 URL。请先粘复制 Cookie 的那条请求的 URL，敲一个空格，再粘 Cookie 的值。',
      );
    }
    if (reason === 'glued') {
      return t(
        'The URL and the Cookie ran together with nothing between them. Type a space after the URL, then paste the Cookie (or paste {"url":"…","cookie":"…"}).',
        'URL 和 Cookie 粘在一起了，中间没有空格。请在 URL 后面敲一个空格再粘 Cookie（或改粘 {"url":"…","cookie":"…"}）。',
      );
    }
    if (reason === 'origin') {
      return t(
        'That URL is not on the campus WebVPN. Copy the URL of a request of the campus page, the one that starts with the WebVPN address.',
        '这个 URL 不是校园 WebVPN 的地址。请复制校园页面里一条请求的 URL（以 WebVPN 地址开头的那条）。',
      );
    }
    if (reason === 'path') {
      return t(
        'That URL is not an API request of the app. Pick a request whose URL contains /api/ (for example …/api/models).',
        '这个 URL 不是应用的接口请求。请点一条 URL 含 /api/ 的请求（例如 …/api/models）。',
      );
    }
    if (reason === 'query') {
      return t(
        'That URL has no gateway marker the plugin can reuse. Pick a request to …/api/models or …/api/chat/completions.',
        '这个 URL 没有插件能复用的网关标记。请换一条 …/api/models 或 …/api/chat/completions 的请求。',
      );
    }
    return t(
      'That request URL could not be read. Copy it again from the Network panel.',
      '无法读取这个请求 URL。请从 Network 面板重新复制。',
    );
  }
  if (parsed.failure === 'incomplete') {
    const missing = parsed.detail?.missing ?? [];
    const parts = [];
    if (missing.includes('webvpn_session')) {
      parts.push(
        t(
          'the campus access session (wengine_vpn_ticket…) is missing — copy the Cookie header from a request of the campus page while signed in',
          '缺少校园接入会话（wengine_vpn_ticket…）——请在已登录的校园页面里，从一条请求复制 Cookie 请求头',
        ),
      );
    }
    if (missing.includes('app_token')) {
      parts.push(
        t(
          'the app sign-in token (token) is missing — copy a request to …/api/models or …/api/chat/completions, or copy the token from DevTools › Application › Cookies and paste {"url":"…","cookie":"…","token":"…"}',
          '缺少应用登录令牌（token）——请换一条 …/api/models 或 …/api/chat/completions 的请求，或在 DevTools › Application › Cookies 里复制 token 的值，改粘 {"url":"…","cookie":"…","token":"…"}',
        ),
      );
    }
    return t(`This sign-in data is incomplete: ${parts.join('; ')}.`, `这份登录数据不完整：${parts.join('；')}。`);
  }
  return t(
    'This paste was not recognised. Copy the whole value of the Cookie request header (name=value; name=value).',
    '无法识别粘贴的内容。请复制 Cookie 请求头的整段值（形如 name=value; name=value）。',
  );
}

function verifyError(result) {
  if (result.category === CATEGORY.EXPIRED) {
    return t(
      'This sign-in data is no longer valid. Sign in again in your browser and copy a fresh Cookie header.',
      '这份登录数据已失效。请在浏览器中重新登录后，重新复制 Cookie 请求头。',
    );
  }
  if (result.category === CATEGORY.UNREACHABLE) {
    return t(
      'Could not reach the campus service to check this sign-in. Check the campus network and proxy, then try again.',
      '无法连接校园服务来验证登录。请检查校园网络与代理后重试。',
    );
  }
  return t(
    `The campus service refused this sign-in data (HTTP ${result.status}). Sign in again and copy a fresh Cookie header.`,
    `校园服务拒绝了这份登录数据（HTTP ${result.status}）。请重新登录后复制新的 Cookie 请求头。`,
  );
}

const missingSessionMessage = () =>
  t(
    'The campus sign-in for this account is not on this computer. Sign in again.',
    '本机上没有该账号的校园登录状态，请重新登录。',
  );

const expiredMessage = () =>
  t(
    'The campus sign-in is no longer valid. Sign in again in your browser and paste a fresh Cookie header.',
    '校园登录状态已失效。请在浏览器中重新登录后，粘贴新的 Cookie 请求头。',
  );

export default async function UjnWebPlugin(input = {}, options = {}) {
  const opts = settings(options);
  const directory = input.directory || process.cwd();
  const dataDir = resolveDataDir(directory);
  setHostLocale(directory);

  const allowTools = () => {
    const value = input?.novadesk?.option?.(PROVIDER_ID, OPTION_ALLOW_TOOLS);
    return value === undefined ? true : value === true;
  };

  try {
    cleanupSessions(dataDir, { installed: pluginInstalled(directory) });
  } catch {
    /* a cleanup problem must never stop the plugin from loading */
  }

  const sessionFor = (auth) => {
    if (!auth || auth.type !== 'api' || typeof auth.key !== 'string' || auth.key === '') return null;
    return readSession(dataDir, auth.key);
  };

  const cancelled = () => ({ type: 'failed', error: t('Sign-in cancelled.', '登录已取消。') });
  const storeFailed = () => ({
    type: 'failed',
    error: t('Could not store the sign-in on this computer.', '无法在本机保存登录状态。'),
  });
  /** Stored sessions, most recently used first. */
  const storedSessions = () =>
    [...listSessions(dataDir)].sort((left, right) => right.lastUsedAt - left.lastUsedAt);

  /** The same text with a token put on it, so the cookie and the URL can be read out of it. */
  const withToken = (text, token) => {
    const trimmed = String(text).trim();
    if (!trimmed.startsWith('{')) return `${trimmed} ${token}`;
    try {
      return JSON.stringify({ ...JSON.parse(trimmed), token });
    } catch {
      return `${trimmed} ${token}`;
    }
  };

  /** The same text with the saved upstream URL in front of it, for a re-sign-in that left field ① empty. */
  const withSavedUrl = (text, previous) => {
    const url = `${previous.baseURL}/models?${previous.hostQuery}`;
    const trimmed = String(text).trim();
    if (!trimmed.startsWith('{')) return `${url} ${trimmed}`;
    try {
      return JSON.stringify({ ...JSON.parse(trimmed), url });
    } catch {
      return `${url} ${trimmed}`;
    }
  };

  /** Store a verified session and describe it as the host's sign-in result. */
  const keepSession = (session) => {
    try {
      writeSession(dataDir, session);
    } catch {
      return storeFailed();
    }
    return {
      type: 'success',
      key: session.id,
      metadata: { baseURL: session.baseURL, email: session.identity, hostQuery: session.hostQuery },
    };
  };

  /** One sign-in from what the user gave: parse, check against the campus, store. */
  const signIn = async (text, signal) => {
    const parsed = parsePaste(text, { origin: opts.webvpnOrigin });
    if (signal?.aborted) return cancelled();

    // Signing in again to a known account: the token stays the same for an
    // account, so a fresh Cookie alone is enough — try the stored tokens.
    const onlyTokenMissing =
      !parsed.ok &&
      parsed.failure === 'incomplete' &&
      parsed.detail?.missing?.length === 1 &&
      parsed.detail.missing[0] === 'app_token';
    const urlMissing = !parsed.ok && parsed.failure === 'url' && parsed.detail?.reason === 'missing';
    if (!parsed.ok && !onlyTokenMissing && !urlMissing) return { type: 'failed', error: pasteError(parsed) };

    const stored = parsed.ok ? null : storedSessions();
    if (!parsed.ok && stored.length === 0) return { type: 'failed', error: pasteError(parsed) };

    let lastError = null;
    let candidates;
    if (parsed.ok) {
      const identity = identityFromToken(parsed.token);
      const previous = storedSessions().find((session) => session.identity === identity);
      candidates = [
        {
          parsed,
          id: previous?.id,
          identity,
        },
      ];
    } else {
      candidates = [];
      const seen = new Set();
      for (const previous of stored) {
        if (seen.has(previous.token)) continue;
        seen.add(previous.token);
        const base = urlMissing ? withSavedUrl(text, previous) : text;
        const retried = parsePaste(withToken(base, previous.token), { origin: opts.webvpnOrigin });
        if (!retried.ok) continue;
        candidates.push({ parsed: retried, id: previous.id, identity: previous.identity });
      }
      if (candidates.length === 0) return { type: 'failed', error: pasteError(parsed) };
    }

    for (const candidate of candidates) {
      if (signal?.aborted) return cancelled();
      const { cookie, token, baseURL, hostQuery } = candidate.parsed;
      const session = buildSession({
        id: candidate.id,
        cookie,
        token,
        identity: candidate.identity,
        baseURL,
        hostQuery,
      });

      let verified;
      try {
        verified = await verifySession(session, { signal });
      } catch {
        return cancelled();
      }
      if (signal?.aborted) return cancelled();
      if (!verified.ok) {
        lastError = verified;
        continue;
      }
      return keepSession(session);
    }
    return { type: 'failed', error: lastError ? verifyError(lastError) : pasteError(parsed) };
  };

  return {
    async config(cfg) {
      cfg.provider ??= {};
      cfg.provider[PROVIDER_ID] ??= { name: PROVIDER_NAME, npm: NPM, api: opts.webvpnOrigin, models: {} };
    },

    auth: {
      provider: PROVIDER_ID,
      icon: pluginIcon(),
      maxConcurrency: MAX_CONCURRENCY,
      options: [
        {
          key: OPTION_ALLOW_TOOLS,
          ...labelFields('Allow tool calling', '允许工具调用'),
          description: t(
            'Send the client tools to the campus model. Turn off to reject tool requests with an error.',
            '把客户端的工具发给校园模型。关闭后，带工具的请求会返回错误。',
          ),
          descriptions: {
            zh: '把客户端的工具发给校园模型。关闭后，带工具的请求会返回错误。',
          },
          default: true,
        },
      ],
      methods: [
        {
          type: 'oauth',
          ...labelFields('Sign in with your campus account in Chrome', '用 Chrome 登录校园账号'),
          prompts: signInPrompts(opts),
          // NovaDesk asks the prompts before it calls authorize and opens the url
          // authorize returns — so the page is opened here, at the click, when
          // the first field is asked; authorize then says it is already open.
          ask(inputs = {}) {
            const answered = inputs && typeof inputs === 'object' ? inputs : {};
            if (Object.keys(answered).length === 0) openEntryPage(opts.entryURL);
            const prompt = signInPrompts(opts).find((candidate) => !(candidate.key in answered));
            if (!prompt) return null;
            return {
              type: prompt.type,
              key: prompt.key,
              message: prompt.message,
              messages: prompt.messages,
              placeholder: prompt.placeholder ?? '',
            };
          },
          async authorize(inputs = {}) {
            const opened = signInOpenedAt > 0 && Date.now() - signInOpenedAt < 10 * 60 * 1000;
            return {
              url: opts.entryURL,
              instructions: '',
              method: 'auto',
              opened,
              async callback(_code, { signal } = {}) {
                const given = [inputs.requestUrl, inputs.cookie, inputs.token].filter(Boolean).join(' ');
                return signIn(given, signal);
              },
            };
          },
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth();
        const session = sessionFor(auth);
        if (!session) {
          if (!auth || auth.type !== 'api') return {};
          throw expiredError(missingSessionMessage());
        }
        return {
          apiKey: auth.key,
          baseURL: session.baseURL,
          async fetch(request, init) {
            const response = await forward(request, init, session, {
              requestTimeoutMs: opts.requestTimeoutMs,
              allowTools: allowTools(),
            });
            if (response.ok) touchSession(dataDir, session.id);
            return response;
          },
        };
      },

      async usage(getAuth) {
        const auth = await getAuth();
        const session = sessionFor(auth);
        if (!session) return { signIn: 'expired', error: missingSessionMessage(), windows: [] };
        return usageFor(session);
      },

      same(a, b) {
        const left = a?.metadata?.email;
        return typeof left === 'string' && left !== '' && left === b?.metadata?.email;
      },
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider, { auth, signal, refresh } = {}) {
        const session = sessionFor(auth);
        if (!session) return provider?.models;
        const listed = await listModels(session, {
          contextLimit: opts.contextLimit,
          outputLimit: opts.outputLimit,
          ttlMs: opts.modelCacheMs,
          refresh,
          signal,
        });
        if (listed.ok) return listed.entries;
        if (listed.category === CATEGORY.EXPIRED) throw expiredError(expiredMessage());
        return provider?.models;
      },
    },
  };
}
