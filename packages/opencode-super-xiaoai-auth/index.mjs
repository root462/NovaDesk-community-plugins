// OpenCode / novadesk provider plugin for Xiaomi Super XiaoAI (MiMo).
//
// Sign-in is a Xiaomi-account password login with SMS / email 2FA: novadesk only
// supports `prompts → authorize → retry`, while Xiaomi always needs two rounds
// (send a ticket, then submit it). The in-flight state is therefore parked in a
// file in novadesk's config directory between the two runs.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Jar } from "./src/jar.mjs";
import {
  md5Upper,
  mintServiceToken,
  newDeviceId,
  renewSession,
  sendTicket,
  serviceLoginAuth2,
  sessionFields,
  verifyTicket,
} from "./src/passport.mjs";
import {
  BASE,
  DEFAULT_MODEL,
  MODELS,
  PROVIDER,
  PROVIDER_NAME,
  REFRESH_LEAD_MS,
} from "./src/config.mjs";
import {
  cookieHeader,
  fetchQuota,
  stale,
  upstreamHeaders,
  withLLMQuery,
} from "./src/transport.mjs";
import { toUsage } from "./src/usage.mjs";

const PENDING = "super-xiaoai-login.json";
const PENDING_TTL_MS = 15 * 60 * 1000;

// Renewals are single-flighted per user id: novadesk may run the loader for a
// request, the model list and usage at the same time.
const renewing = new Map();

function readSession(auth) {
  if (auth?.type !== "api" || typeof auth.key !== "string") return undefined;
  try {
    const s = JSON.parse(auth.key);
    // passToken is not required: an account can keep sending requests until the
    // upstream rejects the serviceToken, and only then is it a re-sign-in.
    return s?.serviceToken ? s : undefined;
  } catch {
    return undefined;
  }
}

function pendingPath(directory) {
  return join(directory ?? ".", PENDING);
}

/**
 * The account as it stands, with a fresh serviceToken when the stored one is
 * old. Best effort: a failed re-mint leaves the old token, and the upstream's
 * answer decides what happens next.
 */
async function fresh(getAuth, session) {
  const current = session ?? readSession(await getAuth());
  if (!current) return undefined;
  if (!stale(current)) return current;
  try {
    return await renewOnce(current);
  } catch {
    return current;
  }
}

function makeRenewAndSave(client) {
  // Renewal has to reach the account, so it is written back to
  // plugin-auth.json. The account's own fields (accountId, metadata) are
  // merged, not replaced, because `client.auth.set` overwrites the whole entry.
  return async (getAuth, session) => {
    const previous = (await getAuth()) ?? {};
    const next = await renewOnce(session);
    await client.auth.set({
      path: { id: PROVIDER },
      body: { ...previous, type: "api", key: JSON.stringify(next) },
    });
    return next;
  };
}

function readPending(directory) {
  const file = pendingPath(directory);
  if (!existsSync(file)) return {};
  try {
    const pending = JSON.parse(readFileSync(file, "utf8")) ?? {};
    // Xiaomi's tickets die quickly; a stale half-finished sign-in would only
    // confuse the next attempt.
    if (!pending.at || Date.now() - pending.at > PENDING_TTL_MS) return {};
    return pending;
  } catch {
    return {};
  }
}

function writePending(directory, value) {
  writeFileSync(pendingPath(directory), JSON.stringify(value, null, 2), {
    mode: 0o600,
  });
}

function clearPending(directory) {
  try {
    rmSync(pendingPath(directory), { force: true });
  } catch {
    /* ignore */
  }
}

/** Renew this user's session once, however many callers ask at the same time. */
function renewOnce(session) {
  const who = String(
    session.userId ?? session.passToken?.slice(0, 16) ?? "anon",
  );
  const running = renewing.get(who);
  if (running) return running;
  const job = renewSession(session).finally(() => renewing.delete(who));
  renewing.set(who, job);
  return job;
}

function signInResponse(message) {
  const headers = new Headers({ "content-type": "application/json" });
  headers.set("X-NovaDesk-Sign-In", "expired");
  return new Response(
    JSON.stringify({ error: { message, type: "api_error" } }),
    {
      status: 401,
      headers,
    },
  );
}

function failure(message) {
  return { type: "failed", error: String(message).slice(0, 500) };
}

function prepareBody(body, { forceStream = false } = {}) {
  try {
    const j = JSON.parse(body);
    let changed = false;
    if (j.model && MODELS[j.model]?.id) {
      j.model = MODELS[j.model].id;
      changed = true;
    }
    if (forceStream) {
      j.stream = true;
      j.stream_options = { include_usage: true };
      changed = true;
    }
    return changed ? JSON.stringify(j) : body;
  } catch {
    return body;
  }
}

/**
 * Re-play a streamed answer as the one JSON body a non-streaming caller asked
 * for. Chat Completions and Responses both work this way; Responses answers are
 * passed through as the collected event list novadesk already understands.
 */
async function foldSSE(res) {
  if (!res.ok) return res;
  if (!(res.headers.get("content-type") || "").includes("text/event-stream"))
    return res;

  const isResponses = res.url.includes("/responses");
  let content = "";
  let reasoning = "";
  let usage;
  let model;
  let id;
  let created;
  let finish = "stop";
  const toolCalls = [];
  const events = [];

  const extra = {}; // delta keys we don't fold by hand (refusal, function_call…)
  const decoder = new TextDecoder();
  let buffer = "";

  const consume = (packet) => {
    const payload = packet
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("");
    if (!payload || payload === "[DONE]") return;
    let v;
    try {
      v = JSON.parse(payload);
    } catch {
      return;
    }
    if (isResponses) {
      events.push(v);
      return;
    }
    id ??= v.id;
    created ??= v.created;
    model ??= v.model;
    if (v.usage) usage = v.usage;
    const choice = v.choices?.[0];
    if (!choice) return;
    const d = choice.delta ?? {};
    if (typeof d.content === "string") content += d.content;
    const r = d.reasoning_content ?? d.reasoning;
    if (typeof r === "string") reasoning += r;
    for (const tc of d.tool_calls ?? []) {
      const idx = Number(tc.index ?? toolCalls.length);
      toolCalls[idx] ??= {
        id: tc.id,
        type: "function",
        function: { name: "", arguments: "" },
      };
      if (tc.id) toolCalls[idx].id = tc.id;
      if (tc.function?.name) toolCalls[idx].function.name += tc.function.name;
      if (tc.function?.arguments)
        toolCalls[idx].function.arguments += tc.function.arguments;
    }
    for (const [k, val] of Object.entries(d)) {
      if (k === "role" || k === "content" || k === "tool_calls") continue;
      if (k === "reasoning" || k === "reasoning_content") continue;
      if (val !== null && val !== undefined) extra[k] = val;
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  };

  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let at;
      while ((at = buffer.indexOf("\n\n")) >= 0) {
        consume(buffer.slice(0, at));
        buffer = buffer.slice(at + 2);
      }
    }
    buffer += decoder.decode();
  } finally {
    reader.releaseLock?.();
  }
  // A stream that closes without a trailing blank line still carries a final
  // frame — often the one holding the last content and the usage. Dropping it
  // truncated replies for non-streaming callers.
  if (buffer.trim()) consume(buffer);

  if (isResponses) {
    return new Response(JSON.stringify({ object: "response", events }), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  }

  const message = { role: "assistant", content: content || null, ...extra };
  if (reasoning) {
    message.reasoning_content = reasoning;
    message.reasoning = reasoning;
  }
  const calls = toolCalls.filter(Boolean);
  if (calls.length) message.tool_calls = calls;

  return new Response(
    JSON.stringify({
      id: id ?? `chatcmpl-${Date.now().toString(36)}`,
      object: "chat.completion",
      created: created ?? Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message, logprobs: null, finish_reason: finish }],
      usage: usage ?? null,
    }),
    { status: res.status, headers: { "content-type": "application/json" } },
  );
}

const SuperXiaoaiPlugin = async ({ client, directory }) => {
  const renewAndSave = makeRenewAndSave(client);

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      const declared = cfg.provider[PROVIDER] ?? {};
      cfg.provider[PROVIDER] = {
        name: PROVIDER_NAME,
        npm: "@ai-sdk/openai-compatible",
        ...declared,
        api: BASE,
        models: { ...MODELS, ...(declared.models ?? {}) },
      };
    },

    auth: {
      provider: PROVIDER,
      refreshLead: REFRESH_LEAD_MS,
      // API-key accounts never carry `expires`, so novadesk won't drive this; the
      // loader renews on its own. Kept for OpenCode and for accounts novadesk
      // decides to renew.
      refresh: async (auth) => {
        const session = readSession(auth);
        if (!session) return undefined;
        try {
          const next = await renewOnce(session);
          return { key: JSON.stringify(next) };
        } catch (e) {
          if (e?.signIn === "expired") {
            throw Object.assign(new Error(e.message), { signIn: "expired" });
          }
          throw e;
        }
      },

      methods: [
        {
          type: "api",
          label: "小米账号密码登录",
          // novadesk ends every "api" sign-in with a generic key box (GUI and CLI
          // alike), titled by `label` and hinted by `placeholder`. This plugin
          // mints its own session key, so whatever is typed there is discarded
          // (`result.key` wins over it) — say so in the hint instead of looking
          // like a fourth field to fill.
          placeholder: "无需填写，直接回车即可（填什么都无效）",
          prompts: [
            {
              type: "text",
              key: "account",
              message: "小米账号（手机号 / 邮箱 / ID）",
              placeholder: "第二次运行可留空，沿用上一次",
            },
            {
              type: "password",
              key: "password",
              message: "密码",
              placeholder: "第二次运行可留空",
            },
            {
              type: "text",
              key: "code",
              message: "短信 / 邮箱验证码",
              placeholder: "留空则先发送验证码",
              validate: (v) =>
                v && !/^\d{4,8}$/.test(v) ? "验证码应为 4-8 位数字" : undefined,
            },
            {
              type: "text",
              key: "captcha",
              message: "图形验证码",
              condition: () => readPending(directory).stage === "captcha",
            },
          ],

          async authorize(inputs = {}) {
            const pending = readPending(directory);
            const account = String(
              inputs.account || pending.account || "",
            ).trim();
            if (!account) return failure("请填写小米账号");
            if (!pending.passwordHash && !inputs.password)
              return failure("请填写密码");
            const passwordHash = inputs.password
              ? md5Upper(inputs.password)
              : pending.passwordHash;

            try {
              if (pending.stage === "verify" && !inputs.code) {
                return failure(
                  "请填入收到的验证码（重新运行登录，账号可留空）",
                );
              }
              // Without the answer the server just hands back the same captcha,
              // so a rerun that leaves it empty only burns another attempt.
              if (pending.stage === "captcha" && !inputs.captcha) {
                return failure("请填入图形验证码（截图地址见上一次的输出）");
              }

              // A stable per-account deviceId across both rounds.
              const deviceId = pending.deviceId || newDeviceId();

              // Round two: a ticket is in flight.
              if (pending.stage === "verify") {
                const jar = new Jar(pending.cookies);
                const body = await verifyTicket({
                  flag: pending.flag,
                  ticket: String(inputs.code).trim(),
                  account,
                  passwordHash,
                  jar,
                });
                const fields = sessionFields(body);
                if (!fields.passToken)
                  return failure("登录成功但小米没有返回 passToken");
                const session = await mintServiceToken({
                  ...fields,
                  deviceId,
                });
                clearPending(directory);
                return {
                  type: "success",
                  key: JSON.stringify(session),
                  accountId: session.userId,
                  metadata: {
                    email: account,
                    nick: session.nick ?? "",
                    password: "",
                  },
                };
              }

              const jar = new Jar(pending.cookies);
              const first = await serviceLoginAuth2(
                { account, passwordHash, captcha: inputs.captcha },
                jar,
              );

              if (first.kind === "captcha") {
                writePending(directory, {
                  stage: "captcha",
                  account,
                  passwordHash,
                  deviceId,
                  at: Date.now(),
                  cookies: jar.toJSON(),
                });
                return failure(
                  `小米要求图形验证码，请先打开这个地址看图，再重新运行登录：${first.url}`,
                );
              }

              if (first.kind === "twofactor") {
                const flag = first.options.includes(4)
                  ? 4
                  : (first.options[0] ?? 8);
                const sent = await sendTicket({ flag, jar });
                writePending(directory, {
                  stage: "verify",
                  account,
                  passwordHash,
                  flag,
                  deviceId,
                  at: Date.now(),
                  cookies: jar.toJSON(),
                });
                return failure(
                  `验证码已发送至你的${sent.channel}，请再运行一次登录并填入验证码`,
                );
              }

              if (first.kind === "failed") {
                clearPending(directory);
                return failure(
                  `登录失败：${first.description || "小米拒绝了这次登录"}（code=${first.code}）`,
                );
              }

              const fields = sessionFields(first.body);
              if (!fields.passToken)
                return failure("登录成功但小米没有返回 passToken");
              const session = await mintServiceToken({ ...fields, deviceId });
              clearPending(directory);
              return {
                type: "success",
                key: JSON.stringify(session),
                accountId: session.userId,
                // novadesk keeps `inputs` in the account's metadata; blank the
                // password so a plain-text copy never lands in plugin-auth.json.
                metadata: {
                  email: account,
                  nick: session.nick ?? "",
                  password: "",
                },
              };
            } catch (e) {
              // A wrong code leaves the ticket valid; keep the pending state so
              // the user can retype it instead of triggering another SMS.
              const wrongCode = /验证码不正确|已过期/.test(e?.message ?? "");
              if (!wrongCode && pending.stage === "verify" && inputs.code)
                clearPending(directory);
              return failure(e?.message ?? e);
            }
          },
        },
      ],

      async usage(getAuth) {
        let session = await fresh(getAuth);
        if (!session) return { error: "尚未登录超级小爱", signIn: "expired" };
        try {
          return toUsage(
            await fetchQuota(session, AbortSignal.timeout(20_000)),
          );
        } catch (e) {
          if (e?.status !== 401) return { error: e?.message ?? String(e) };
          // The serviceToken rotated early: re-mint once, then read again.
          try {
            session = await renewAndSave(getAuth, session);
            return toUsage(
              await fetchQuota(session, AbortSignal.timeout(20_000)),
            );
          } catch (e2) {
            return e2?.signIn === "expired"
              ? { error: "小米登录已失效，请重新登录超级小爱", signIn: "expired" }
              : { error: e2?.message ?? String(e2) };
          }
        }
      },

      async loader(getAuth) {
        const first = readSession(await getAuth());
        if (!first) {
          // Returning {} would let novadesk fall back to plain fetch and send the
          // request to the default base URL with no cookie and no bizId query,
          // surfacing as a confusing upstream error instead of "sign in first".
          return {
            baseURL: BASE,
            fetch: async () =>
              signInResponse(
                "尚未登录超级小爱，请先运行 novadesk plugin login super-xiaoai",
              ),
          };
        }

        let current = first;
        const adopt = (next) => {
          current = next;
        };
        const fetchWithSession = async (input, init) => {
          const url = withLLMQuery(
            typeof input === "string" ? input : input.url,
          );
          const headers = new Headers(
            init?.headers ??
              (input instanceof Request ? input.headers : undefined),
          );
          // Cookie auth only; a Bearer header from the gateway confuses upstream.
          headers.delete("authorization");
          for (const [k, v] of Object.entries(upstreamHeaders(current)))
            headers.set(k, v);
          headers.set("cookie", cookieHeader(current));
          return fetch(url, { ...init, headers });
        };

        const ensureFresh = async () => {
          if (!stale(current)) return;
          try {
            adopt(await renewOnce(current));
          } catch {
            /* keep the old token; the upstream's answer decides */
          }
        };

        // Upstream silently gives up on a non-streaming request that takes long,
        // so ask for SSE and fold it back when the caller wanted a whole body.
        // The AI SDK may hand over a Request instead of (url, init); taking the
        // method and body from it is required, or the upstream receives a GET
        // with an empty body and answers with nothing.
        const normalize = async (input, init) => {
          if (!(input instanceof Request))
            return { url: input, init: init ?? {} };
          const given = init ?? {};
          const body =
            given.body !== undefined
              ? given.body
              : input.body
                ? await input.clone().text()
                : undefined;
          return {
            url: input.url,
            init: {
              ...given,
              method: given.method ?? input.method,
              signal: given.signal ?? input.signal,
              body,
            },
          };
        };

        const wantsStream = (init) => {
          try {
            const asked = JSON.parse(
              typeof init?.body === "string" ? init.body : "{}",
            )?.stream;
            // Unknown (bytes, a Request, a non-JSON body) is treated as
            // streaming so the caller's answer passes through untouched.
            return asked === undefined ? true : asked === true;
          } catch {
            return true;
          }
        };

        return {
          baseURL: BASE,
          async fetch(input, init) {
            await ensureFresh();

            const req = await normalize(input, init);
            const stream = wantsStream(req.init);
            const sent = stream
              ? { ...req.init, body: prepareBody(req.init.body) }
              : {
                  ...req.init,
                  body: prepareBody(req.init.body, { forceStream: true }),
                };
            const res = await fetchWithSession(req.url, sent);
            if (res.status !== 401) return stream ? res : foldSSE(res);

            await res.arrayBuffer().catch(() => undefined);
            try {
              adopt(await renewOnce(current));
            } catch (e) {
              return signInResponse(
                e?.signIn === "expired"
                  ? "小米登录已失效，请重新登录超级小爱"
                  : `续期失败：${e?.message ?? e}`,
              );
            }

            if (stale(current))
              return signInResponse("小米登录已失效，请重新登录超级小爱");
            const retried = await fetchWithSession(req.url, sent);
            if (retried.status === 401)
              return signInResponse("小米登录已失效，请重新登录超级小爱");
            return stream ? retried : foldSSE(retried);
          },
        };
      },
    },
  };
};

export { SuperXiaoaiPlugin };
export default SuperXiaoaiPlugin;

// For tests; novadesk would otherwise call every exported function as a plugin.
export const _internal = {
  readSession,
  renewOnce,
  toUsage,
  DEFAULT_MODEL,
};
