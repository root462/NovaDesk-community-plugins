import {
  accountSnapshot,
  applyKeyInfo,
  createAccountStore,
  resolveAccountSettings,
} from "./src/account.mjs";
import { fetchKeyInfo } from "./src/auth.mjs";
import {
  createCatalogCache,
  fallbackModels,
  fetchCatalog,
  modelsFromCatalog,
} from "./src/catalog.mjs";
import {
  BACKOFF_FALLBACK_MS,
  CATALOG_TTL_MS,
  DEFAULT_API_ORIGIN,
  DEFAULT_OPTIONS,
  FREE_POOL_USD,
  NPM_OPENAI_COMPATIBLE,
  PROVIDER,
  REQUEST_WINDOW_MS,
  USAGE_DEFAULT_DAYS,
  USAGE_TTL_ERR_MS,
  USAGE_TTL_OK_MS,
  USER_OPTION_KEYS,
  VERSION,
} from "./src/constants.mjs";
import { createLoader } from "./src/fetch.mjs";
import { ICON_DATA_URI } from "./src/icon.mjs";
import { resolveLang, t } from "./src/i18n.mjs";
import { createMethods } from "./src/login.mjs";
import { normalizePoolMode } from "./src/pool.mjs";
import {
  buildUsage,
  buildUsageError,
  fetchUsage,
  normalizeUsage,
} from "./src/usage.mjs";
import { describeError, toNumber } from "./src/util.mjs";

function clampSeconds(value, fallback) {
  const n = toNumber(value, fallback);
  return Math.max(5, Math.min(3600, Math.round(n)));
}

export function resolveOptions(input, options) {
  const user =
    (input?.novadesk?.options && typeof input.novadesk.options === "object"
      ? input.novadesk.options
      : null) ??
    (input?.novadesk?.option && typeof input.novadesk.option === "object"
      ? input.novadesk.option
      : {});
  const picked = {};
  for (const key of USER_OPTION_KEYS) {
    if (user && key in user) picked[key] = user[key];
  }
  const merged = {
    ...DEFAULT_OPTIONS,
    ...picked,
    ...(options && typeof options === "object" ? options : {}),
  };
  return {
    ...merged,
    baseOrigin: String(merged.baseOrigin || DEFAULT_API_ORIGIN).trim(),
    dataDir: String(merged.dataDir ?? "").trim(),
    defaultAccount: String(merged.defaultAccount ?? "").trim(),
    pool: normalizePoolMode(merged.pool),
    usageTtlSeconds: clampSeconds(merged.usageTtlSeconds, 60),
    catalogTtlSeconds: clampSeconds(merged.catalogTtlSeconds, 60),
    freePoolUsd: Number.isFinite(Number(merged.freePoolUsd))
      ? Number(merged.freePoolUsd)
      : FREE_POOL_USD,
    requestWindowMs: toNumber(merged.requestWindowMs, REQUEST_WINDOW_MS),
    backoffMs: toNumber(merged.backoffMs, BACKOFF_FALLBACK_MS),
    debug: Boolean(merged.debug),
  };
}

export const CcodePlugin = async (input = {}, options = {}) => {
  const opts = resolveOptions(input, options);
  const lang = resolveLang(opts);
  const fetchImpl = globalThis.fetch;
  const catalogCache = createCatalogCache({
    ttlMs: clampSeconds(opts.catalogTtlSeconds, 60) * 1000,
  });
  const accounts = createAccountStore({
    options: opts,
    deps: {
      fetchImpl,
      windowMs: opts.requestWindowMs,
      backoffMs: opts.backoffMs,
    },
  });
  const usageCache = new Map();

  const log = async (level, message) => {
    try {
      await input?.client?.app?.log?.({
        body: { service: "novadesk-ccode", level, message },
      });
    } catch {
      void 0;
    }
    if (opts.debug) console.error(`[novadesk-ccode] ${level}: ${message}`);
  };

  function defaultAccount(settings) {
    const list = accounts.list(settings);
    return accounts.preferred(list, settings);
  }

  const provider = {
    id: PROVIDER,
    async models(p, ctx = {}) {
      const auth = ctx?.auth;
      const base = p?.models ?? {};
      if (!auth) return fallbackModels(base);
      const settings = resolveAccountSettings(auth, opts);
      const account = defaultAccount(settings);
      if (!account) return fallbackModels(base);
      try {
        const catalog = await catalogCache.get(account.id, () =>
          fetchCatalog(opts.baseOrigin, account.key, { fetchImpl }),
        );
        return modelsFromCatalog(catalog.models, base);
      } catch (err) {
        await log(
          "warn",
          `catalog fallback: ${err?.status ?? ""} ${err?.message ?? err}`,
        );
        const out = fallbackModels(base);
        out[Symbol.for("novadesk.fellBack")] = true;
        return out;
      }
    },
  };

  async function usage(getAuth) {
    const auth = await getAuth();
    const settings = resolveAccountSettings(auth, opts);
    const account = defaultAccount(settings);
    if (!account) return buildUsageError(t(lang, "errNoAccounts"), lang);

    const cached = usageCache.get(account.id);
    if (cached && Date.now() - cached.at < cached.ttl) return cached.value;

    let value;
    let ttl = clampSeconds(opts.usageTtlSeconds, 60) * 1000;
    try {
      const keyInfo = await fetchKeyInfo(opts.baseOrigin, account.key, {
        fetchImpl,
      });
      applyKeyInfo(account, keyInfo);
      const series = await fetchUsage(opts.baseOrigin, account.key, {
        fetchImpl,
        days: USAGE_DEFAULT_DAYS,
      }).catch(() => null);
      value = buildUsage({
        keyInfo,
        snapshot: accountSnapshot(account),
        usage: series,
        label: account.keyPrefix || account.label,
        lang,
        freePoolUsd: opts.freePoolUsd,
      });
    } catch (err) {
      await log(
        "warn",
        `usage unavailable: ${err?.status ?? ""} ${err?.message ?? err}`,
      );
      value = buildUsageError(describeError(err, { lang }), lang);
      ttl = USAGE_TTL_ERR_MS;
    }
    usageCache.set(account.id, { at: Date.now(), value, ttl });
    return value;
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      cfg.provider[PROVIDER] ??= {
        name: t(lang, "providerName"),
        npm: NPM_OPENAI_COMPATIBLE,
        api: `${opts.baseOrigin}/v1`,
        models: fallbackModels({}),
      };
    },

    auth: {
      provider: PROVIDER,
      methods: createMethods({ options: opts, deps: { fetchImpl } }),
      loader: async (getAuth) =>
        createLoader(getAuth, opts, { fetchImpl, accounts, log }),
      usage,
      icon: ICON_DATA_URI,
    },

    provider,
  };
};

export const _internal = {
  resolveOptions,
  resolveAccountSettings,
  createAccountStore,
  createLoader,
  createMethods,
  createCatalogCache,
  fetchCatalog,
  fallbackModels,
  modelsFromCatalog,
  fetchKeyInfo,
  fetchUsage,
  normalizeUsage,
  buildUsage,
  buildUsageError,
  applyKeyInfo,
  accountSnapshot,
  describeError,
  ICON_DATA_URI,
  VERSION,
  CATALOG_TTL_MS,
  USAGE_TTL_OK_MS,
  USAGE_TTL_ERR_MS,
};

export default CcodePlugin;
