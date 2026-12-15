import test from 'node:test';
import assert from 'node:assert/strict';
import plugin from '../index.mjs';
import {
  API_BASE_URL,
  CONSENT_VERSION,
  FALLBACK_SYMBOL,
  LIMITS_URL,
  MODELS_URL,
  hasConsent,
  listModels,
  parseDailyQuota,
  readDailyQuota,
} from '../lib/coarena.mjs';

const validAuth = {
  type: 'api',
  key: 'synthetic-test-key',
  metadata: { consentVersion: CONSENT_VERSION },
};

const quotaPayload = {
  data: {
    usd_per_day: 5,
    requests_per_day: 100,
    today: {
      used_usd: 1.25,
      held_usd: 0.5,
      left_usd: 3.25,
      requests: 4,
      requests_left: 96,
      resets_at: 1_800_000_000_000,
      refused: { quota: 9 },
    },
  },
};

function response(status, body, jsonError = false) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      if (jsonError) throw new Error('synthetic invalid JSON');
      return body;
    },
  };
}

function hostApplies(prompt, inputs) {
  if (prompt.when) {
    const value = inputs[prompt.when.key];
    if (value === undefined) return false;
    const equal = value === prompt.when.value;
    if (prompt.when.op === 'eq' ? !equal : equal) return false;
  }
  return true;
}

function nextHostPrompt(prompts, inputs) {
  for (const prompt of prompts) {
    if (prompt.key in inputs) continue;
    if (!hostApplies(prompt, inputs)) continue;
    return prompt;
  }
  return null;
}

test('native sign-in sequence requires agreement before showing the password prompt', async () => {
  const method = (await plugin()).auth.methods[0];
  const inputs = {};
  let prompt = nextHostPrompt(method.prompts, inputs);
  assert.equal(prompt.key, 'dataConsent');
  assert.equal(prompt.type, 'select');
  assert.deepEqual(prompt.options.map((option) => option.value), ['no', 'yes']);

  inputs.dataConsent = 'no';
  prompt = nextHostPrompt(method.prompts, inputs);
  assert.equal(prompt, null);
  assert.equal((await method.authorize(inputs)).type, 'failed');

  const agreedInputs = { dataConsent: 'yes' };
  prompt = nextHostPrompt(method.prompts, agreedInputs);
  assert.equal(prompt.key, 'apiKey');
  assert.equal(prompt.type, 'password');
  agreedInputs.apiKey = 'synthetic-test-key';
  assert.equal(nextHostPrompt(method.prompts, agreedInputs), null);
  const result = await method.authorize(agreedInputs);
  assert.equal(result.type, 'success');
  assert.deepEqual(result.metadata, { consentVersion: CONSENT_VERSION });
  assert.equal(JSON.stringify(result.metadata).includes(agreedInputs.apiKey), false);
});

test('provider defaults merge user options and usage language setting is localized', async () => {
  let languageValue = false;
  const definition = await plugin({
    novadesk: {
      option(providerId, key) {
        assert.equal(providerId, 'coarena');
        assert.equal(key, 'english-usage');
        return languageValue;
      },
    },
  });
  const config = {
    provider: {
      coarena: {
        name: 'My CoArena',
        options: { baseURL: 'https://custom.example/v1', organization: 'team-a' },
        models: { custom: { name: 'Custom model', options: { temperature: 0.4 } } },
      },
    },
  };
  await definition.config(config);
  assert.equal(config.provider.coarena.name, 'My CoArena');
  assert.deepEqual(config.provider.coarena.options, {
    baseURL: 'https://custom.example/v1',
    organization: 'team-a',
  });
  assert.equal(config.provider.coarena.npm, '@ai-sdk/openai-compatible');
  assert.equal(definition.auth.icon.startsWith('data:image/svg+xml;base64,'), true);
  assert.equal(definition.auth.options[0].key, 'english-usage');
  assert.equal(definition.auth.options[0].labels.zh, '英文用量文案');
  assert.equal(definition.auth.options[0].labels['zh-TW'], '英文用量文字');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => response(200, quotaPayload);
  try {
    const defaultUsage = await definition.auth.usage(async () => validAuth);
    assert.match(defaultUsage.plan, /CoArena 每日额度/);
    languageValue = true;
    const englishUsage = await definition.auth.usage(async () => validAuth);
    assert.match(englishUsage.plan, /CoArena daily quota/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('authorize rejects missing consent and missing API key', async () => {
  const method = (await plugin()).auth.methods[0];
  assert.equal((await method.authorize({ dataConsent: 'no', apiKey: 'synthetic' })).type, 'failed');
  assert.equal((await method.authorize({ dataConsent: 'yes', apiKey: '  ' })).type, 'failed');
});

test('loader requires consent and respects the configured provider base URL', async () => {
  const definition = await plugin();
  await assert.rejects(() =>
    definition.auth.loader(async () => ({ type: 'api', key: 'synthetic-test-key' })),
  );
  const userConfig = {
    provider: { coarena: { options: { baseURL: 'https://custom.example/v1' } } },
  };
  await definition.config(userConfig);
  const loaded = await definition.auth.loader(async () => validAuth, userConfig.provider.coarena);
  assert.deepEqual(loaded, {
    apiKey: validAuth.key,
    baseURL: 'https://custom.example/v1',
  });
  const defaultLoaded = await definition.auth.loader(async () => validAuth, {});
  assert.equal(defaultLoaded.baseURL, API_BASE_URL);
});

test('usage checks consent before any authenticated request', async () => {
  const definition = await plugin();
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return response(200, quotaPayload);
  };
  try {
    const usage = await definition.auth.usage(
      async () => ({ type: 'api', key: 'synthetic-test-key', metadata: {} }),
    );
    assert.match(usage.error, /consent/i);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('quota parser validates amounts, integer request counts, and safe millisecond reset times', () => {
  const quota = parseDailyQuota(quotaPayload, 'en');
  assert.equal(quota.windows[0].amount, 1.25);
  assert.equal(quota.windows[0].used, 35);
  assert.equal(quota.windows[0].limit, 5);
  assert.equal(quota.windows[0].resetsAt, new Date(1_800_000_000_000).toISOString());
  assert.match(quota.windows[0].display, /\$0.50 held/);
  assert.match(quota.windows[0].display, /\$3.25 left/);
  assert.equal(quota.plan.includes('exhausted'), false);

  for (const invalidValue of [-1, '1', Number.NaN, Number.POSITIVE_INFINITY]) {
    const invalid = parseDailyQuota({
      data: { ...quotaPayload.data, today: { ...quotaPayload.data.today, used_usd: invalidValue } },
    });
    assert.ok(invalid.error);
    assert.deepEqual(invalid.windows, []);
  }
  for (const reset of [1e100, Number.MAX_SAFE_INTEGER + 1, 1.5, -1, '1800000000000']) {
    const invalid = parseDailyQuota({
      data: { ...quotaPayload.data, today: { ...quotaPayload.data.today, resets_at: reset } },
    });
    assert.ok(invalid.error);
  }
  for (const requests of [1.5, -1, '4']) {
    const invalid = parseDailyQuota({
      data: { ...quotaPayload.data, today: { ...quotaPayload.data.today, requests } },
    });
    assert.ok(invalid.error);
  }
});

test('request-count window uses supported display and used fields for remaining, exhausted, missing, and unlimited cases', () => {
  const parseRequests = (data, language = 'en') =>
    parseDailyQuota({
      data: {
        usd_per_day: 5,
        requests_per_day: 100,
        today: {
          used_usd: 1,
          held_usd: 0,
          left_usd: 4,
          resets_at: 1_800_000_000_000,
          ...data,
        },
      },
    }, language).windows[1];

  const remaining = parseRequests({ requests: 25, requests_left: 60 });
  assert.equal(remaining.amount, 25);
  assert.equal(remaining.limit, 100);
  assert.equal(remaining.used, 25);
  assert.equal('remaining' in remaining, false);
  assert.match(remaining.display, /25\/100 used/);
  assert.match(remaining.display, /60 actually remaining/);

  const exhausted = parseRequests({ requests: 100, requests_left: 0 }, 'zh');
  assert.equal(exhausted.used, 100);
  assert.match(exhausted.display, /实际剩余 0/);
  assert.match(exhausted.display, /已耗尽/);

  const exhaustedWithInconsistentCount = parseRequests({ requests: 4, requests_left: 0 });
  assert.equal(exhaustedWithInconsistentCount.used, 100);
  assert.equal(exhaustedWithInconsistentCount.amount, 4);

  const missingCount = parseRequests({ requests: null, requests_left: 12 }, 'zh');
  assert.equal('amount' in missingCount, false);
  assert.equal('used' in missingCount, false);
  assert.match(missingCount.display, /已用未知/);
  assert.match(missingCount.display, /实际剩余 12/);

  const exhaustedWithoutCount = parseRequests({ requests: null, requests_left: 0 }, 'zh');
  assert.equal(exhaustedWithoutCount.used, 100);
  assert.equal('amount' in exhaustedWithoutCount, false);
  assert.match(exhaustedWithoutCount.display, /已用未知/);
  assert.match(exhaustedWithoutCount.display, /已耗尽/);

  const missingRemaining = parseRequests({ requests: 30, requests_left: null });
  assert.equal(missingRemaining.used, 30);
  assert.match(missingRemaining.display, /Remaining unknown/);

  const unlimited = parseDailyQuota({
    data: {
      ...quotaPayload.data,
      requests_per_day: null,
    },
  });
  assert.equal(unlimited.windows.length, 1);
  assert.equal(unlimited.windows.some((window) => window.name.includes('Daily requests')), false);
});

test('large finite money values and empty zero quota are formatted safely and explicitly', () => {
  assert.doesNotThrow(() =>
    parseDailyQuota({
      data: {
        usd_per_day: 1e100,
        today: {
          used_usd: 1e100,
          held_usd: 0,
          left_usd: 0,
          resets_at: 1_800_000_000_000,
        },
      },
    }),
  );
  const exhausted = parseDailyQuota({
    data: {
      usd_per_day: 0,
      today: {
        used_usd: 0,
        held_usd: 0,
        left_usd: 0,
        resets_at: 1_800_000_000_000,
        refused: { quota: 100 },
      },
    },
    history: { refused: { quota: 100 } },
  });
  assert.equal(exhausted.windows[0].used, 100);
  assert.match(exhausted.plan, /已耗尽|exhausted/);
  const remainingZero = parseDailyQuota({
    data: {
      usd_per_day: 5,
      today: {
        used_usd: 0,
        held_usd: 0,
        left_usd: 0,
        resets_at: 1_800_000_000_000,
      },
    },
  });
  assert.equal(remainingZero.windows[0].used, 100);

  const historicalRefusal = parseDailyQuota(quotaPayload);
  assert.equal(historicalRefusal.windows[0].used, 35);
  assert.equal(historicalRefusal.plan.includes('exhausted'), false);
});

test('quota HTTP and JSON failures are safe, while cancellation is not an exhaustion error', async () => {
  const calls = [];
  const quota = await readDailyQuota(validAuth.key, async (url, options) => {
    calls.push({ url, options });
    return response(200, quotaPayload);
  });
  assert.equal(calls[0].url, LIMITS_URL);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.authorization, `Bearer ${validAuth.key}`);
  assert.equal(quota.windows[0].amount, 1.25);

  assert.equal((await readDailyQuota(validAuth.key, async () => response(401, {}))).signIn, 'expired');
  assert.match((await readDailyQuota(validAuth.key, async () => response(403, {}))).error, /CoArena/);
  assert.match((await readDailyQuota(validAuth.key, async () => response(429, {}))).error, /CoArena/);
  assert.match((await readDailyQuota(validAuth.key, async () => response(503, {}))).error, /CoArena/);
  assert.match(
    (await readDailyQuota(validAuth.key, async () => response(200, null, true))).error,
    /invalid|无效/i,
  );

  const controller = new AbortController();
  controller.abort();
  const cancelled = await readDailyQuota(
    validAuth.key,
    async (_url, options) => {
      assert.equal(options.signal.aborted, true);
      throw new Error('synthetic cancellation');
    },
    { signal: controller.signal },
  );
  assert.deepEqual(cancelled, { windows: [] });
});

test('quota timeout is distinguished from caller cancellation', async () => {
  const original = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  const deadline = new AbortController();
  deadline.abort();
  Object.defineProperty(AbortSignal, 'timeout', {
    configurable: true,
    value: () => deadline.signal,
  });
  try {
    const result = await readDailyQuota(validAuth.key, async (_url, options) => {
      assert.equal(options.signal.aborted, true);
      throw new Error('synthetic timeout');
    });
    assert.match(result.error, /超时|timed out/);
  } finally {
    Object.defineProperty(AbortSignal, 'timeout', original);
  }
});

test('model results follow host Model schema and preserve explicit user overrides', async () => {
  const existingModel = {
    id: 'model-existing',
    name: 'My chosen name',
    api: { id: 'my-api-id', url: 'https://my-api.example/v1', npm: 'custom-sdk' },
    options: { temperature: 0.2 },
    limit: { context: 9_000, output: 700 },
    capabilities: {
      reasoning: false,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true },
      output: { text: true },
    },
    cost: { input: 7, output: 8, cache: { read: 2, write: 3 } },
    variants: { custom: { reasoningEffort: 'custom' } },
  };
  const provider = {
    options: { baseURL: 'https://custom.example/v1' },
    models: { 'model-existing': existingModel },
  };
  const models = await listModels(provider, validAuth, async (url, options) => {
    assert.equal(url, MODELS_URL);
    assert.equal(options.redirect, 'error');
    return response(200, {
      data: [
        {
          id: 'model-existing',
          display_name: 'Remote name',
          context_length: 32_000,
          max_input_tokens: 28_000,
          max_completion_tokens: 4_000,
          capabilities: { tools: false, vision: false, reasoning_text: true },
          pricing: { input: '0', output: '0' },
        },
        {
          id: 'model-new',
          display_name: 'New model',
          context_length: 64_000,
          max_tokens: 8_000,
          capabilities: {
            tools: false,
            vision: true,
            reasoning_text: false,
            json_schema: true,
          },
          cost: { input: 0.5, output: 1, cache: { read: 0.1, write: 0.2 } },
          variants: { high: { reasoningEffort: 'high' } },
        },
      ],
    });
  });

  const existing = models['model-existing'];
  assert.equal(existing.name, 'My chosen name');
  assert.deepEqual(existing.api, {
    id: 'my-api-id',
    url: 'https://my-api.example/v1',
    npm: 'custom-sdk',
  });
  assert.deepEqual(existing.options, { temperature: 0.2 });
  assert.deepEqual(existing.limit, { context: 9_000, input: 28_000, output: 700 });
  assert.equal(existing.capabilities.reasoning, false);
  assert.equal(existing.capabilities.toolcall, true);
  assert.equal(existing.capabilities.attachment, true);
  assert.deepEqual(existing.cost, { input: 7, output: 8, cache: { read: 2, write: 3 } });
  assert.deepEqual(existing.variants, { custom: { reasoningEffort: 'custom' } });

  const added = models['model-new'];
  assert.equal(added.id, 'model-new');
  assert.equal(added.name, 'New model');
  assert.deepEqual(added.api, {
    id: 'model-new',
    url: 'https://custom.example/v1',
    npm: '@ai-sdk/openai-compatible',
  });
  assert.deepEqual(added.limit, { context: 64_000, output: 8_000 });
  assert.equal(added.capabilities.reasoning, false);
  assert.equal(added.capabilities.toolcall, false);
  assert.equal(added.capabilities.attachment, true);
  assert.equal(added.structured_output, true);
  assert.deepEqual(added.capabilities.input, { text: true, image: true });
  assert.deepEqual(added.capabilities.output, { text: true });
  assert.deepEqual(added.cost, { input: 0.5, output: 1, cache: { read: 0.1, write: 0.2 } });
  assert.deepEqual(added.variants, { high: { reasoningEffort: 'high' } });
  assert.equal('free' in added, false);
  assert.equal('fellBack' in added, false);
});

test('empty, malformed, failed, cancelled and unconsented model lists explicitly fall back', async () => {
  const prior = { old: { id: 'old', name: 'Last good model' } };
  const provider = { models: prior };
  const fallback = (result) => {
    assert.deepEqual(Object.fromEntries(Object.entries(result)), prior);
    assert.equal(result[FALLBACK_SYMBOL], true);
  };

  fallback(await listModels(provider, { type: 'api', key: validAuth.key }));
  fallback(await listModels(provider, validAuth, async () => response(200, { data: [] })));
  fallback(await listModels(provider, validAuth, async () => response(200, null, true)));
  fallback(await listModels(provider, validAuth, async () => response(503, {})));
  assert.equal(prior[FALLBACK_SYMBOL], undefined);

  const cancelled = new AbortController();
  cancelled.abort();
  fallback(await listModels(provider, validAuth, async () => {
    throw new Error('must not fetch after cancellation');
  }, { signal: cancelled.signal }));

  await assert.rejects(
    () => listModels(provider, validAuth, async () => response(401, {})),
    (error) => error.signIn === 'expired',
  );

  const success = await listModels(provider, validAuth, async () =>
    response(200, { data: [{ id: 'fresh', display_name: 'Fresh' }] }),
  );
  assert.equal(success[FALLBACK_SYMBOL], undefined);
  assert.deepEqual(Object.keys(success), ['fresh']);
});

test('provider models hook forwards the host cancellation signal', async () => {
  const definition = await plugin();
  const controller = new AbortController();
  const previous = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    assert.ok(options.signal);
    controller.abort();
    assert.equal(options.signal.aborted, true);
    throw new Error('synthetic abort');
  };
  try {
    const result = await definition.provider.models(
      { models: { old: { id: 'old' } } },
      { auth: validAuth, signal: controller.signal },
    );
    assert.equal(result[FALLBACK_SYMBOL], true);
    assert.deepEqual(Object.fromEntries(Object.entries(result)), { old: { id: 'old' } });
  } finally {
    globalThis.fetch = previous;
  }
});

test('consent helper requires its exact version and a non-empty key', () => {
  assert.equal(hasConsent(validAuth), true);
  assert.equal(hasConsent({ ...validAuth, metadata: { consentVersion: 'old' } }), false);
  assert.equal(hasConsent({ ...validAuth, key: '  ' }), false);
});
