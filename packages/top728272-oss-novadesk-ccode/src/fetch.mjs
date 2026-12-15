import {
  ANTHROPIC_VERSION,
  CHAT_PATH,
  HEADER_SIGN_IN,
  LIMITS_TTL_MS,
  MAX_UPSTREAM_RETRIES,
  MESSAGES_PATH,
  RESPONSES_PATH,
  RUNTIME_USER_AGENT,
} from "./constants.mjs";
import { apiBase, fetchKeyInfo } from "./auth.mjs";
import {
  applyKeyInfo,
  createAccountStore,
  resolveAccountSettings,
} from "./account.mjs";
import { retryAfterMs } from "./http.mjs";
import { resolveLang, t } from "./i18n.mjs";
import { stripVendorPrefix } from "./util.mjs";

export function pathSuffix(input) {
  const raw =
    typeof input === "string" ? input : (input?.url ?? String(input ?? ""));
  let pathname = raw;
  try {
    pathname = new URL(raw).pathname;
  } catch {
    pathname = raw;
  }
  const clean = String(pathname ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (/\/messages\/count_tokens$/i.test(clean)) return "/messages/count_tokens";
  if (/\/messages$/i.test(clean)) return MESSAGES_PATH;
  if (/\/responses$/i.test(clean)) return RESPONSES_PATH;
  return CHAT_PATH;
}

export function searchOf(input) {
  const raw =
    typeof input === "string" ? input : (input?.url ?? String(input ?? ""));
  try {
    return new URL(raw).search;
  } catch {
    const index = String(raw).indexOf("?");
    return index >= 0 ? String(raw).slice(index) : "";
  }
}

export function normalizeIncomingUrl(input, origin) {
  return `${apiBase(origin)}${pathSuffix(input)}${searchOf(input)}`;
}

export function rewriteBodyModel(body) {
  if (typeof body !== "string" || body.length === 0) return body;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return body;
  const current = parsed.model;
  if (typeof current !== "string" || current.length === 0) return body;
  const stripped = stripVendorPrefix(current);
  if (stripped === current) return body;
  return JSON.stringify({ ...parsed, model: stripped });
}

export function isStreamingRequest(init) {
  const headers = new Headers(init?.headers ?? {});
  if (/event-stream/i.test(String(headers.get("accept") ?? ""))) return true;
  const body = init?.body;
  if (typeof body === "string" && /"stream"\s*:\s*true/.test(body)) return true;
  return false;
}

export function replayableBody(init) {
  const body = init?.body;
  if (body === undefined || body === null) return true;
  return typeof body === "string";
}

export async function guardResponse(res) {
  if (res.status !== 401) return res;
  const body = await res.text();
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("transfer-encoding");
  headers.set(HEADER_SIGN_IN, "expired");
  return new Response(body, {
    status: res.status,
    statusText: res.statusText || "",
    headers,
  });
}

export function holdSlotUntilBodyEnd(res, release) {
  if (!res.body) {
    release();
    return res;
  }
  const reader = res.body.getReader();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          release();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        release();
        controller.error(err);
      }
    },
    cancel(reason) {
      release();
      return reader.cancel(reason);
    },
  });
  return new Response(stream, {
    status: res.status,
    statusText: res.statusText || "",
    headers: res.headers,
  });
}

export function createLoader(getAuth, options = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const store =
    deps.accounts ??
    createAccountStore({ options, deps: { ...deps, options } });
  const lang = resolveLang(options);
  const maxRetries = Number.isFinite(deps.maxRetries)
    ? deps.maxRetries
    : MAX_UPSTREAM_RETRIES;
  const limitsTtlMs = Number.isFinite(deps.limitsTtlMs)
    ? deps.limitsTtlMs
    : LIMITS_TTL_MS;
  const pending = new Map();
  const log = typeof deps.log === "function" ? deps.log : async () => {};

  function ensureLimits(account) {
    const now = Date.now();
    if (account.limitsAt && now - account.limitsAt < limitsTtlMs)
      return Promise.resolve(account);
    if (pending.has(account.key)) return pending.get(account.key);
    const task = fetchKeyInfo(options.baseOrigin, account.key, { fetchImpl })
      .then((info) => {
        applyKeyInfo(account, info);
        account.limitsAt = Date.now();
        return account;
      })
      .catch(() => {
        account.limitsAt = Date.now();
        return account;
      })
      .finally(() => pending.delete(account.key));
    pending.set(account.key, task);
    return task;
  }

  async function send(target, init, account, suffix) {
    const headers = new Headers(init?.headers ?? {});
    headers.set("Authorization", `Bearer ${account.key}`);
    headers.set("User-Agent", RUNTIME_USER_AGENT);
    headers.delete("x-api-key");
    headers.delete("api-key");
    if (!headers.has("Content-Type"))
      headers.set("Content-Type", "application/json");
    if (suffix === MESSAGES_PATH && !headers.has("anthropic-version"))
      headers.set("anthropic-version", ANTHROPIC_VERSION);
    const body = rewriteBodyModel(init?.body);
    return fetchImpl(target, { ...init, body, headers, redirect: "error" });
  }

  return {
    baseURL: apiBase(options.baseOrigin),
    headers: { "User-Agent": RUNTIME_USER_AGENT },
    store,
    async fetch(input, init = {}) {
      const auth = await getAuth();
      const settings = resolveAccountSettings(auth, options);
      const account = store.pick(settings);
      if (!account) throw new Error(t(lang, "errNoAccounts"));
      await ensureLimits(account);

      const suffix = pathSuffix(input);
      const target = normalizeIncomingUrl(input, options.baseOrigin);
      const signal = init?.signal ?? undefined;

      let attempt = 0;
      for (;;) {
        const release = await account.limiter.acquire({ signal });
        let res;
        try {
          res = await send(target, init, account, suffix);
        } catch (err) {
          release();
          throw err;
        }

        if (
          res.status === 502 &&
          attempt < maxRetries &&
          replayableBody(init)
        ) {
          release();
          await res.text().catch(() => "");
          attempt += 1;
          continue;
        }

        if (res.status === 401) {
          release();
          return guardResponse(res);
        }

        if (res.status === 403) {
          const text = await res
            .clone()
            .text()
            .catch(() => "");
          if (text.includes("plan_required"))
            await log(
              "error",
              `403 plan_required for ${account.label}; the Bun user agent was sent`,
            );
          return holdSlotUntilBodyEnd(res, release);
        }

        if (res.status === 429) {
          account.limiter.noteRateLimit(retryAfterMs(res.headers));
          release();
          return res;
        }

        return holdSlotUntilBodyEnd(res, release);
      }
    },
  };
}
