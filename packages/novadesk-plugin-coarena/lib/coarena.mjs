export const PROVIDER_ID = 'coarena';
export const API_BASE_URL = 'https://coarena.ai/api/v1';
export const MODELS_URL = `${API_BASE_URL}/models`;
export const LIMITS_URL = `${API_BASE_URL}/limits`;
export const CONSENT_VERSION = 'coarena-data-use-2026-11-14-v1';
export const REQUEST_TIMEOUT_MS = 10_000;
export const FALLBACK_SYMBOL = Symbol.for('novadesk.fellBack');

const TEXT = {
  consentPrompt: {
    zh: 'CoArena 会保存你发送的请求和模型回复（包括推理内容与工具调用），并可能将数据用于其对外授权的数据集。设置 store:false 也不能阻止保存。是否同意并继续配置？',
    en: 'CoArena stores prompts and model replies (including reasoning and tool calls) and may use them in datasets it licenses to third parties. Setting store:false does not prevent this. Do you agree and continue?',
  },
  consentRequired: {
    zh: '请先明确同意 CoArena 的数据收集说明，再配置或使用此供应商。',
    en: 'Explicit consent to CoArena data collection is required before configuring or using this provider.',
  },
  keyRequired: { zh: '请输入 CoArena API key。', en: 'Enter a CoArena API key.' },
  authUnavailable: { zh: 'CoArena 认证信息不可用。', en: 'CoArena credentials are unavailable.' },
  keyMissing: { zh: '缺少 CoArena API key。', en: 'CoArena API key is missing.' },
  quotaNetwork: { zh: 'CoArena 额度查询网络失败。', en: 'CoArena quota request failed due to a network error.' },
  quotaTimeout: { zh: 'CoArena 额度查询超时。', en: 'CoArena quota request timed out.' },
  quotaUnavailable: { zh: 'CoArena 额度服务不可用。', en: 'CoArena quota service is unavailable.' },
  quotaInvalid: { zh: 'CoArena 返回的额度数据无效或不完整。', en: 'CoArena returned invalid or incomplete quota data.' },
  quota401: { zh: 'CoArena API key 无效或已失效。', en: 'CoArena API key was rejected.' },
  quota403: { zh: 'CoArena 拒绝了额度查询。', en: 'CoArena denied the quota request.' },
  quota429: { zh: 'CoArena 额度查询请求过于频繁。', en: 'CoArena quota request was rate limited.' },
  quotaServer: { zh: 'CoArena 额度服务暂时出错。', en: 'CoArena quota service returned an error.' },
  quotaHttp: { zh: 'CoArena 额度查询失败。', en: 'CoArena quota request failed.' },
  quotaPlan: { zh: 'CoArena 每日额度', en: 'CoArena daily quota' },
  quotaWindow: { zh: '每日美元额度', en: 'Daily USD quota' },
  requestsWindow: { zh: '每日请求数', en: 'Daily requests' },
  exhausted: { zh: '今日额度已耗尽', en: 'Daily quota exhausted' },
};

export const LOCALIZED = Object.fromEntries(
  Object.entries(TEXT).map(([key, value]) => [key, `${value.zh} / ${value.en}`]),
);

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function nonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function text(key, language = 'both') {
  const value = TEXT[key];
  if (!value) return '';
  return language === 'zh' ? value.zh : language === 'en' ? value.en : `${value.zh} / ${value.en}`;
}

function makeDeadline(signal) {
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return {
    signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
    timeoutSignal,
  };
}

function errorResult(message, extra = {}) {
  return { error: message, windows: [], ...extra };
}

function validResetTime(value) {
  if (!Number.isSafeInteger(value) || value <= 0) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.getTime() === value;
}

function money(value) {
  return `$${new Intl.NumberFormat('en-US', {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(value)}`;
}

export function hasConsent(auth) {
  return (
    record(auth) &&
    auth.type === 'api' &&
    typeof auth.key === 'string' &&
    auth.key.trim().length > 0 &&
    record(auth.metadata) &&
    auth.metadata.consentVersion === CONSENT_VERSION
  );
}

export function parseDailyQuota(payload, language = 'both') {
  if (!record(payload) || !record(payload.data) || !record(payload.data.today)) {
    return errorResult(text('quotaInvalid', language));
  }
  const { data } = payload;
  const today = data.today;
  const requiredAmounts = [data.usd_per_day, today.used_usd, today.held_usd, today.left_usd];
  if (
    !requiredAmounts.every(finiteNonNegative) ||
    !validResetTime(today.resets_at) ||
    (data.requests_per_day != null && !nonNegativeInteger(data.requests_per_day)) ||
    (today.requests != null && !nonNegativeInteger(today.requests)) ||
    (today.requests_left != null && !nonNegativeInteger(today.requests_left))
  ) {
    return errorResult(text('quotaInvalid', language));
  }

  const exhausted = today.left_usd === 0;
  const used = exhausted
    ? 100
    : data.usd_per_day === 0
      ? 0
      : Math.min(100, ((today.used_usd + today.held_usd) / data.usd_per_day) * 100);
  const quotaDetail = language === 'zh'
    ? `已用 ${money(today.used_usd)}；处理中占用 ${money(today.held_usd)}；剩余 ${money(today.left_usd)}`
    : language === 'en'
      ? `${money(today.used_usd)} used; ${money(today.held_usd)} held by in-flight requests; ${money(today.left_usd)} left`
      : `已用 ${money(today.used_usd)}；处理中占用 ${money(today.held_usd)}；剩余 ${money(today.left_usd)} / ${money(today.used_usd)} used; ${money(today.held_usd)} held by in-flight requests; ${money(today.left_usd)} left`;
  const reset = new Date(today.resets_at).toISOString();

  return {
    plan: `${text('quotaPlan', language)}${exhausted ? ` · ${text('exhausted', language)}` : ''}`,
    windows: [
      {
        name: text('quotaWindow', language),
        used,
        amount: today.used_usd,
        limit: data.usd_per_day,
        unit: '$',
        resetsAt: reset,
        display: quotaDetail,
      },
      ...(data.requests_per_day != null
        ? [requestWindow(data.requests_per_day, today, reset, language)]
        : []),
    ],
  };
}

function requestWindow(limit, today, resetsAt, language) {
  const exhausted = today.requests_left === 0;
  const used = exhausted
    ? 100
    : today.requests == null
      ? undefined
      : limit === 0
        ? undefined
        : Math.min(100, (today.requests / limit) * 100);
  const usage = today.requests == null
    ? language === 'zh'
      ? '已用未知'
      : language === 'en'
        ? 'Used unknown'
        : '已用未知 / Used unknown'
    : language === 'zh'
      ? `已用 ${today.requests}/${limit}`
      : language === 'en'
        ? `${today.requests}/${limit} used`
        : `已用 ${today.requests}/${limit} / ${today.requests}/${limit} used`;
  const remaining = today.requests_left == null
    ? language === 'zh'
      ? '剩余未知'
      : language === 'en'
        ? 'Remaining unknown'
        : '剩余未知 / Remaining unknown'
    : language === 'zh'
      ? `实际剩余 ${today.requests_left}`
      : language === 'en'
        ? `${today.requests_left} actually remaining`
        : `实际剩余 ${today.requests_left} / ${today.requests_left} actually remaining`;
  const exhaustedText = exhausted
    ? ` · ${text('exhausted', language)}`
    : '';
  return {
    name: text('requestsWindow', language),
    ...(today.requests != null ? { amount: today.requests } : {}),
    ...(used !== undefined ? { used } : {}),
    limit,
    unit: language === 'zh' ? '次' : language === 'en' ? 'requests' : '次 / requests',
    display: `${usage}; ${remaining}${exhaustedText}`,
    resetsAt,
  };
}

async function getJson(url, apiKey, fetchImpl, signal) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch unavailable');
  return fetchImpl(url, {
    method: 'GET',
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    redirect: 'error',
    signal,
  });
}

export async function readDailyQuota(apiKey, fetchImpl = globalThis.fetch, { signal, language = 'both' } = {}) {
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    return errorResult(text('keyMissing', language));
  }
  if (typeof fetchImpl !== 'function') return errorResult(text('quotaUnavailable', language));

  const deadline = makeDeadline(signal);
  let response;
  try {
    response = await getJson(LIMITS_URL, apiKey, fetchImpl, deadline.signal);
  } catch {
    if (signal?.aborted) return { windows: [] };
    if (deadline.timeoutSignal.aborted) return errorResult(text('quotaTimeout', language));
    return errorResult(text('quotaNetwork', language));
  }
  if (signal?.aborted) return { windows: [] };
  if (deadline.timeoutSignal.aborted) return errorResult(text('quotaTimeout', language));

  if (!response?.ok) {
    const status = response?.status;
    if (status === 401) return errorResult(text('quota401', language), { signIn: 'expired' });
    if (status === 403) return errorResult(text('quota403', language));
    if (status === 429) return errorResult(text('quota429', language));
    if (typeof status === 'number' && status >= 500) return errorResult(text('quotaServer', language));
    return errorResult(text('quotaHttp', language));
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    if (signal?.aborted) return { windows: [] };
    if (deadline.timeoutSignal.aborted) return errorResult(text('quotaTimeout', language));
    return errorResult(text('quotaInvalid', language));
  }
  if (signal?.aborted) return { windows: [] };
  if (deadline.timeoutSignal.aborted) return errorResult(text('quotaTimeout', language));
  return parseDailyQuota(payload, language);
}

function validModel(item) {
  return (
    record(item) &&
    typeof item.id === 'string' &&
    item.id.trim() !== '' &&
    item.id.trim().length <= 200 &&
    (item.display_name === undefined || typeof item.display_name === 'string')
  );
}

function mergeModel(prior, item, baseURL) {
  const old = record(prior) ? prior : {};
  const sourceCapabilities = record(item.capabilities) ? item.capabilities : {};
  const oldCapabilities = record(old.capabilities) ? old.capabilities : {};
  const sourceLimit = {};
  if (finiteNonNegative(item.context_length)) sourceLimit.context = item.context_length;
  if (finiteNonNegative(item.max_input_tokens)) sourceLimit.input = item.max_input_tokens;
  if (finiteNonNegative(item.max_output_tokens)) sourceLimit.output = item.max_output_tokens;
  else if (finiteNonNegative(item.max_completion_tokens)) sourceLimit.output = item.max_completion_tokens;
  else if (finiteNonNegative(item.max_tokens)) sourceLimit.output = item.max_tokens;

  const sourceCapabilitiesMerged = {
    reasoning: typeof sourceCapabilities.reasoning_text === 'boolean'
      ? sourceCapabilities.reasoning_text
      : undefined,
    toolcall: typeof sourceCapabilities.tools === 'boolean' ? sourceCapabilities.tools : undefined,
    attachment: typeof sourceCapabilities.vision === 'boolean'
      ? sourceCapabilities.vision
      : undefined,
    input: {
      text: true,
      ...(typeof sourceCapabilities.vision === 'boolean' ? { image: sourceCapabilities.vision } : {}),
    },
    output: { text: true },
  };
  for (const key of ['reasoning', 'toolcall', 'attachment']) {
    if (sourceCapabilitiesMerged[key] === undefined) delete sourceCapabilitiesMerged[key];
  }
  const oldApi = record(old.api) ? old.api : {};
  const itemApi = record(item.api) ? item.api : {};
  const capabilities = {
    ...sourceCapabilitiesMerged,
    ...oldCapabilities,
    input: {
      ...sourceCapabilitiesMerged.input,
      ...(record(oldCapabilities.input) ? oldCapabilities.input : {}),
    },
    output: {
      ...sourceCapabilitiesMerged.output,
      ...(record(oldCapabilities.output) ? oldCapabilities.output : {}),
    },
  };
  const cost = record(old.cost)
    ? old.cost
    : record(item.cost)
      ? item.cost
      : {};
  const variants = record(old.variants)
    ? old.variants
    : record(item.variants)
      ? item.variants
      : undefined;
  const api = {
    id: item.id,
    url: baseURL,
    npm: '@ai-sdk/openai-compatible',
    ...itemApi,
    ...oldApi,
  };

  return {
    ...old,
    id: item.id,
    name: old.name ?? item.display_name ?? item.id,
    ...(typeof item.description === 'string' ? { description: item.description } : {}),
    api,
    limit: {
      ...sourceLimit,
      ...(record(item.limit) ? item.limit : {}),
      ...(record(old.limit) ? old.limit : {}),
    },
    capabilities,
    cost,
    ...(variants ? { variants } : {}),
    ...(typeof old.options === 'object' ? { options: old.options } : {}),
    ...(typeof sourceCapabilities.json_schema === 'boolean'
      ? { structured_output: old.structured_output ?? sourceCapabilities.json_schema }
      : {}),
    ...(old.status !== undefined
      ? { status: old.status }
      : item.lifecycle === 'deprecated'
        ? { status: 'deprecated' }
        : {}),
  };
}

function fallbackModels(provider) {
  const existing = record(provider?.models) ? provider.models : {};
  return { ...existing, [FALLBACK_SYMBOL]: true };
}

export async function listModels(provider = {}, auth, fetchImpl = globalThis.fetch, { signal } = {}) {
  const fallback = () => fallbackModels(provider);
  if (!hasConsent(auth) || signal?.aborted || typeof fetchImpl !== 'function') return fallback();

  const deadline = makeDeadline(signal);
  let response;
  try {
    response = await getJson(MODELS_URL, auth.key, fetchImpl, deadline.signal);
  } catch {
    return fallback();
  }
  if (signal?.aborted || deadline.timeoutSignal.aborted) return fallback();
  if (!response?.ok) {
    if (response?.status === 401) {
      throw Object.assign(new Error(text('quota401')), { signIn: 'expired' });
    }
    return fallback();
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return fallback();
  }
  if (signal?.aborted || deadline.timeoutSignal.aborted) return fallback();
  if (!record(payload) || !Array.isArray(payload.data) || payload.data.length === 0 || !payload.data.every(validModel)) {
    return fallback();
  }

  const baseURL = provider?.options?.baseURL ?? API_BASE_URL;
  const models = {};
  for (const item of payload.data) {
    const id = item.id.trim();
    models[id] = mergeModel(provider?.models?.[id], { ...item, id }, baseURL);
  }
  return models;
}
