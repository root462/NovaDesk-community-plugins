import { PROVIDER_ID, PROVIDER_NAME, customCacheFile, readUsageForNovaDesk } from "./lib/usage.mjs";
import { getStatusLineState, installStatusLine, uninstallStatusLine } from "./lib/statusline-setup.mjs";
import { getSystemLocale, localizedText, messages } from "./lib/i18n.mjs";
import { createQuotaSources } from "./lib/sources.mjs";
import { hasDesktopInstallation, readDesktopSnapshots } from "./lib/desktop.mjs";
import { collectionMode } from "./lib/collection-mode.mjs";
import { prepareCacheLocation, savedCacheLocation } from "./lib/cache-location.mjs";
import { watchQuotaSync } from "./lib/quota-sync.mjs";
import {
  DEFAULT_CHECK_MINUTES, parseCheckMinutes, parseWebDavConfig, prepareWebDavFolder, readHookWebDav, sameWebDavConfig,
  webDavAddressError, webDavConfigFromAuth, webDavCredentials, webDavSetupError, writeHookWebDav,
} from "./lib/webdav.mjs";

const authPath = { path: { id: PROVIDER_ID } };
const modeButtons = [
  ["modeCli", "cli", false],
  ["modeDesktop", "desktop", false],
  ["modeBoth", "both", false],
  ["modeCliDav", "cli", true],
  ["modeDesktopDav", "desktop", true],
  ["modeBothDav", "both", true],
];

async function readAuth(getAuth) {
  try {
    return await getAuth?.();
  } catch {
    return undefined;
  }
}

function withCacheFile(credentials, cacheFile) {
  const metadata = { ...credentials.metadata };
  if (cacheFile) metadata.quotaCacheFile = cacheFile;
  else delete metadata.quotaCacheFile;
  return { key: credentials.key, metadata };
}

export const NovaDeskAntigravityQuotaReadOnlyPlugin = async ({ client, novadesk } = {}) => {
  const locale = await getSystemLocale();
  const text = messages(locale);
  const sources = createQuotaSources();
  const state = () => getStatusLineState({ locale });
  const actionLabel = (id) => ({ id, ...localizedText(id, "label", locale) });
  const fail = (error) => ({ type: "failed", error });
  let lockSupported = typeof client?.auth?.lock === "function";
  let observedAuth;
  let active;
  let stopWatch;
  let verifyAuth;

  async function storedAuth() {
    if (!lockSupported) return { known: false };
    try {
      let known = false;
      let auth;
      await client.auth.lock(authPath, (stored) => {
        known = true;
        auth = stored ?? null;
      });
      lockSupported = known;
      return { known, auth };
    } catch {
      return { known: false };
    }
  }

  function observe(auth, getAuth) {
    if (auth !== undefined) observedAuth = auth;
    if (getAuth) verifyAuth = getAuth;
    const current = auth === undefined ? observedAuth : auth;
    const mode = collectionMode(current);
    const config = webDavConfigFromAuth(current);
    const cacheFile = savedCacheLocation(current);
    if (active?.mode.id === mode.id && active.mode.legacy === mode.legacy &&
        active.cacheFile === cacheFile && sameWebDavConfig(active.config, config) &&
        active.config?.checkMinutes === config?.checkMinutes) return;
    stopWatch?.();
    stopWatch = undefined;
    const next = { mode, config, cacheFile };
    active = next;
    if (!mode.desktop || (mode.legacy && !config)) return;
    stopWatch = watchQuotaSync(config, {
      sources, cacheFile, includeCli: mode.cli,
      verify: async () => {
        const stored = await storedAuth();
        const current = stored.known ? stored.auth : await readAuth(verifyAuth);
        if (active !== next) return false;
        if (current !== undefined) observe(current);
        return active === next;
      },
    });
  }

  async function accountForChange() {
    const stored = await storedAuth();
    return stored.known ? stored.auth : observedAuth;
  }

  function setCliUpload(config) {
    try {
      writeHookWebDav(config);
      return null;
    } catch {
      return text.webDavSetupFailed;
    }
  }

  function startCli(config, cacheFile, before = state()) {
    const result = installStatusLine({ locale, cacheFile, webDav: Boolean(config) });
    if (!result.ok) return result;
    const error = setCliUpload(config);
    if (!error) return result;
    if (!before.canRestore) uninstallStatusLine({ locale });
    return { ok: false, error };
  }

  function stopCli(cleanupRetained = false) {
    const result = uninstallStatusLine({ locale, cleanupRetained });
    if (!result.ok) return result;
    const error = setCliUpload(null);
    return error ? { ok: false, error } : result;
  }

  function accept(credentials) {
    verifyAuth = undefined;
    observe(credentials);
    return { type: "success", ...credentials };
  }

  const desktopPrompt = {
    type: "select", key: "desktopReady", ...localizedText("desktopInstallPrompt", "message", locale),
    options: [
      { value: "continue", ...localizedText("desktopCheckContinue", "label", locale) },
      { value: "cancel", ...localizedText("desktopCheckCancel", "label", locale) },
    ],
  };
  const davPrompts = [
    { type: "text", key: "folder", ...localizedText("webDavFolder", "message", locale), placeholder: "https://dav.example.com/dav/" },
    { type: "select", key: "transport", ...localizedText("webDavTransport", "message", locale),
      options: [
        { value: "https", ...localizedText("webDavSecure", "label", locale) },
        { value: "private-http", ...localizedText("webDavAllowHttp", "label", locale) },
      ] },
    { type: "text", key: "username", ...localizedText("webDavUsername", "message", locale) },
    { type: "password", key: "password", ...localizedText("webDavPassword", "message", locale) },
    { type: "text", key: "checkMinutes", ...localizedText("webDavCheckMinutes", "message", locale),
      placeholder: String(DEFAULT_CHECK_MINUTES),
      validate: value => parseCheckMinutes(value) === null ? text.webDavCheckInvalid : undefined },
  ];

  const methods = modeButtons.map(([label, id, webDav]) => {
    const mode = collectionMode({ metadata: { quotaSourceMode: id } });
    const prompts = [...(mode.desktop ? [desktopPrompt] : []), ...(webDav ? davPrompts.map(prompt =>
      mode.desktop ? { ...prompt, when: { key: "desktopReady", op: "eq", value: "continue" } } : prompt) : [])];
    return {
      type: "api", keyless: true, ...localizedText(label, "label", locale),
      ...(prompts.length ? { prompts } : {}),
      authorize: async (inputs, { signal } = {}) => {
        if (signal?.aborted) return fail();
        if (mode.desktop) {
          if (inputs?.desktopReady !== "continue") return fail(text.desktopCheckCancelled);
          const { lastGood, status } = readDesktopSnapshots();
          if (!lastGood && status !== "desktopWaiting" && status !== "desktopAmbiguous" &&
              !hasDesktopInstallation()) return fail(text.desktopMissing);
        }
        const existing = await accountForChange();
        if (signal?.aborted) return fail();
        let config = null;
        if (webDav) {
          if (parseCheckMinutes(inputs?.checkMinutes) === null) return fail(text.webDavCheckInvalid);
          const allowPrivateHttp = inputs?.transport === "private-http";
          const addressError = webDavAddressError(inputs?.folder, allowPrivateHttp);
          if (addressError) return fail(text[addressError]);
          config = parseWebDavConfig({ ...inputs, allowPrivateHttp });
          if (!config) return fail(text.webDavInvalid);
          try {
            config = await prepareWebDavFolder(config, { previous: webDavConfigFromAuth(existing), signal });
          } catch (error) {
            return fail(text[webDavSetupError(error)]);
          }
        }
        if (signal?.aborted) return fail();
        const before = state();
        const cacheFile = savedCacheLocation(existing) ?? before.cacheFile ?? null;
        const result = mode.cli ? startCli(config, cacheFile, before) : stopCli();
        if (!result.ok) return fail(result.error);
        const credentials = withCacheFile(config ? webDavCredentials(config) : { key: "local" }, cacheFile);
        credentials.metadata.quotaSourceMode = id;
        return accept(credentials);
      },
    };
  });

  methods.push(
    {
      type: "api", keyless: true, ...localizedText("customCache", "label", locale),
      prompts: [{ type: "text", key: "path", ...localizedText("cachePathPrompt", "message", locale),
        placeholder: process.platform === "win32" ? "D:/quota" : "~/quota" }],
      authorize: async (inputs, { signal } = {}) => {
        const existing = await accountForChange();
        if (signal?.aborted) return fail();
        if (existing === undefined) return fail(text.openUsageFirst);
        let cacheFile = null;
        if (inputs?.path?.trim() !== "local") {
          try {
            cacheFile = prepareCacheLocation(inputs?.path);
            if (!cacheFile) return fail(text.chooseLocal);
          } catch (error) {
            return fail(error.code === "INVALID_QUOTA_CACHE" ? text.invalidQuotaCache : text.quotaCacheWriteFailed);
          }
        }
        if (collectionMode(existing).cli) {
          const result = installStatusLine({ locale, cacheFile, existingOnly: true });
          if (!result.ok) return fail(result.error);
        }
        const credentials = withCacheFile(existing ?? { key: "local", metadata: { quotaSourceMode: "none" } }, cacheFile);
        observe(credentials);
        return { type: "success", ...credentials };
      },
    },
    {
      type: "api", keyless: true, ...localizedText("restoreProvider", "label", locale),
      authorize: async (_inputs, { signal } = {}) => {
        const existing = await accountForChange();
        if (signal?.aborted) return fail();
        if (existing === undefined) return fail(text.openUsageFirst);
        const result = stopCli();
        if (!result.ok) return fail(result.error);
        const credentials = withCacheFile(existing ?? { key: "local", metadata: { quotaSourceMode: "none" } },
          savedCacheLocation(existing));
        observe(credentials);
        return { type: "success", ...credentials };
      },
    },
  );

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      cfg.provider[PROVIDER_ID] ??= {
        name: PROVIDER_NAME, npm: "@ai-sdk/openai-compatible", api: "http://127.0.0.1:0", models: {},
      };
      const stored = await storedAuth();
      if (stored.known) {
        const mode = collectionMode(stored.auth);
        const config = webDavConfigFromAuth(stored.auth);
        const hookConfig = readHookWebDav();
        if (mode.legacy && config && !sameWebDavConfig(config, hookConfig)) {
          const result = installStatusLine({ locale, webDav: true, existingOnly: true,
            cacheFile: savedCacheLocation(stored.auth) ?? undefined });
          if (result.ok && !result.skipped) setCliUpload(config);
        } else if (!config && hookConfig) {
          setCliUpload(null);
        }
        observe(stored.auth);
      }
    },
    auth: {
      provider: PROVIDER_ID, keepAlive: false, single: true, methods,
      loader: async (getAuth) => {
        observe(await readAuth(getAuth), getAuth);
        return {
          fetch: async () => {
            throw new Error("novadesk-antigravity-quota-readonly is strictly read-only and does not proxy model requests.");
          },
        };
      },
      usage: async (getAuth) => {
        const auth = await readAuth(getAuth);
        observe(auth, getAuth);
        const usage = await readUsageForNovaDesk(() => auth, { locale, sources });
        if (!novadesk?.cardActions) return usage;
        const mode = collectionMode(auth);
        const current = state();
        if (current.error) {
          usage.windows.push({ name: text.settingsNote, display: current.error, aside: true });
          return usage;
        }
        const diagnostic = usage.windows.find((window) => window.display === text.waiting);
        if (diagnostic && current.capture) diagnostic.display = text.capture[current.capture];
        if (mode.cli && usage.windows.some(window => window.display === text.waitingSources) &&
            current.capture && current.capture !== "saved") {
          usage.windows.push({ name: text.cliSnapshot, display: text.capture[current.capture], aside: true });
        }
        const actions = [];
        if (current.retained && current.canCleanup) {
          actions.push({ ...actionLabel("cleanup"), ...localizedText("cleanupConfirm", "confirm", locale) });
        } else if (current.canRestore && (!current.retained || current.matchesInstalled)) {
          actions.push(actionLabel("restore"));
        }
        if (mode.cli && (!current.canRestore || (current.retained && current.matchesInstalled))) {
          actions.push(actionLabel("enable"));
        }
        const status = current.retained ? text.retained : mode.cli && !current.canRestore ? text.inactive : "";
        return {
          ...usage,
          windows: [
            ...(status ? [{ name: text.collection, display: status, aside: true }] : []),
            ...usage.windows,
            ...(mode.cli || current.canRestore ? [{ name: text.settingsNote, display: text.settingsHelp, aside: true }] : []),
            { name: text.scopeNote, display: text["scope_" + mode.id], aside: true },
          ],
          actions,
        };
      },
      action: async (getAuth, _provider, { id }) => {
        if (!["enable", "restore", "cleanup"].includes(id)) throw new Error(text.unknownAction);
        const supplied = await readAuth(getAuth);
        const auth = supplied === undefined ? observedAuth : supplied;
        observe(auth, getAuth);
        if (id === "enable") {
          if (!collectionMode(auth).cli) throw new Error(text.chooseCliMode);
          const result = startCli(webDavConfigFromAuth(auth), savedCacheLocation(auth));
          if (!result.ok) throw new Error(result.error);
          return localizedText("enabled", "message", locale);
        }
        const result = stopCli(id === "cleanup");
        if (!result.ok) throw new Error(result.error);
        const key = result.restored === "retained" ? "retained" : id === "cleanup" ? "cleaned"
          : result.restored === "untouched" ? "kept" : "restored";
        return localizedText(key, "message", locale);
      },
    },
    provider: {
      id: PROVIDER_ID,
      models: async (_provider, { auth } = {}) => {
        if (auth) observe(auth);
        return {};
      },
    },
    "provider.models": async () => ({}),
  };
};
