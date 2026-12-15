import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import manifest from "./package.json" with { type: "json" };
import {
  answer,
  clampThinkingLevel,
  contextOf,
  createGoogleAiPlanOAuth,
  failure,
  getSupportedThinkingLevels,
  levelOf,
  models,
  normalizeContext,
  streamSimple,
} from "./vendor/pi-google-ai-plan.mjs";

const providerId = "google-ai-plan";
const providerName = manifest.novadesk.name;
const messagesUrl = "http://google-ai-plan.novadesk/v1";
const userInfoUrl = "https://openidconnect.googleapis.com/v1/userinfo";
const defaultUserAgent = `${manifest.name}/${manifest.version}`;
const modelsById = new Map(models.map((model) => [model.id, model]));

const prompts = [
  {
    type: "text",
    key: "clientId",
    message: "OAuth Client ID",
    placeholder: "….apps.googleusercontent.com",
    validate: (value) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(value.trim())
      ? undefined : "Enter a Google Desktop OAuth Client ID ending in .apps.googleusercontent.com.",
  },
  {
    type: "password",
    key: "clientSecret",
    message: "OAuth Client Secret",
    validate: (value) => value.trim() ? undefined : "Enter your Google Desktop OAuth Client Secret.",
  },
];

function readClient(inputs, userAgent = process.env.GOOGLE_AI_PLAN_USER_AGENT?.trim() || defaultUserAgent) {
  const credentials = Object.fromEntries(prompts.map(({ key, validate }) => {
    const value = typeof inputs?.[key] === "string" ? inputs[key].trim() : "";
    const error = validate(value);
    if (error) throw new Error(error);
    return [key, value];
  }));
  if (typeof userAgent !== "string" || !/^[\w.-]+\/[\w.+-]+$/.test(userAgent)) {
    throw new Error("User-Agent must use app/version format.");
  }
  return { ...credentials, userAgent };
}

function legacyClient() {
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  const file = process.env.GOOGLE_AI_PLAN_CLIENT_FILE || join(configHome, "novadesk", "google-ai-plan-client.json");
  try {
    const info = statSync(file);
    if (info.isFile() && (process.platform === "win32" || (info.mode & 0o077) === 0)) {
      return JSON.parse(readFileSync(file, "utf8"));
    }
  } catch {
    return undefined;
  }
}

async function googleAccount(access, signal) {
  if (typeof access !== "string" || !access) return {};
  const timeout = AbortSignal.timeout(3000);
  try {
    const response = await fetch(userInfoUrl, {
      headers: { Authorization: `Bearer ${access}` },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return {};
    const { email, email_verified: verified, sub } = await response.json();
    return {
      ...(verified === true && typeof email === "string" && email.trim() ? { accountId: email.trim() } : {}),
      ...(typeof sub === "string" && sub ? { uid: sub } : {}),
    };
  } catch {
    return {};
  }
}

async function authorize(inputs, { signal } = {}) {
  const client = readClient(inputs);
  const controller = new AbortController();
  const loginSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  const authorization = Promise.withResolvers();
  const instructions = [];
  const result = createGoogleAiPlanOAuth(client).login({
    signal: loginSignal,
    notify(event) {
      if (event.type === "auth_url") {
        if (event.instructions) instructions.push(event.instructions);
        authorization.resolve(event.url);
      } else if (event.type === "info") {
        instructions.push(event.message, ...(event.links ?? []).map(({ url }) => url));
      }
    },
    prompt: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  }).then(
    async (credential) => ({
      ...credential,
      ...await googleAccount(credential.access, loginSignal),
      googleClient: client,
      type: "success",
    }),
    (error) => {
      const reason = error.message.replaceAll(client.clientSecret, "[redacted]");
      authorization.reject(new Error(reason));
      return { type: "failed", error: reason };
    },
  );
  return {
    url: await authorization.promise,
    instructions: instructions.join("\n"),
    method: "auto",
    async callback(_code, { signal } = {}) {
      const cancel = () => controller.abort(signal.reason);
      if (signal?.aborted) cancel();
      else signal?.addEventListener("abort", cancel, { once: true });
      try {
        return await result;
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    },
  };
}

async function refresh(auth) {
  const config = auth.googleClient ?? legacyClient();
  if (!config) throw Object.assign(new Error("Sign in again to provide your Google OAuth client."), { signIn: "expired" });
  const client = readClient(config, config.userAgent);
  try {
    return await createGoogleAiPlanOAuth(client).refresh(auth, AbortSignal.timeout(45_000));
  } catch (error) {
    const reason = error.message.replaceAll(client.clientSecret, "[redacted]");
    const expired = reason.startsWith("Your Google AI Ultra plan sign-in is no longer valid.");
    throw Object.assign(new Error(reason), expired ? { signIn: "expired" } : {});
  }
}

async function messagesRequest(getAuth, init) {
  let body;
  try {
    body = JSON.parse(typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body));
  } catch {
    return failure(400, "Expected an Anthropic Messages request.");
  }
  const model = modelsById.get(body?.model);
  if (!model) return failure(404, `Unknown ${providerName} model.`);
  const auth = await getAuth();
  if (auth?.type !== "oauth" || !auth.access) return failure(401, `Sign in to ${providerName} first.`);
  let context;
  try {
    context = normalizeContext(await contextOf(body, model));
  } catch (error) {
    return failure(400, String(error?.message ?? error));
  }
  const maxTokens = Number(body.max_tokens) > 0 ? Math.min(Number(body.max_tokens), model.maxTokens) : model.maxTokens;
  const identity = auth.googleClient?.userAgent ?? legacyClient()?.userAgent ?? defaultUserAgent;
  let upstream;
  const events = streamSimple(model, context, {
    headers: { Authorization: `Bearer ${auth.access}`, "User-Agent": identity },
    signal: init.signal,
    maxTokens,
    reasoning: levelOf(body, model, clampThinkingLevel),
    ...(body.tool_choice?.type === "none" ? { toolChoice: "none" } : body.tools?.length ? { toolChoice: "auto" } : {}),
    onResponse(response) { upstream = response; },
  });
  return answer(events, { model: model.id, stream: body.stream !== false, res: () => upstream });
}

export default async function googleAiPlanPlugin({ client } = {}) {
  return {
    config(config) {
      config.provider ??= {};
      config.provider[providerId] ??= {
        name: providerName,
        npm: "@ai-sdk/anthropic",
        api: messagesUrl,
        models: Object.fromEntries(models.map((model) => [model.id, {
          name: model.name,
          limit: { context: model.contextWindow, output: model.maxTokens },
          reasoning: model.reasoning,
          tool_call: true,
          attachment: model.input.includes("image"),
          modalities: { input: model.input, output: ["text"] },
          variants: Object.fromEntries(getSupportedThinkingLevels(model).filter((level) => level !== "off").map((level) => [level, {}])),
        }])),
      };
    },
    auth: {
      provider: providerId,
      methods: [{ type: "oauth", label: "Sign in with Google", prompts, authorize }],
      same(first, second) {
        if (first?.uid && second?.uid) return first.uid === second.uid;
      },
      refresh,
      async loader(getAuth) {
        return { apiKey: "google-ai-plan", baseURL: messagesUrl, fetch: (_input, init) => messagesRequest(getAuth, init) };
      },
    },
    provider: {
      id: providerId,
      async models(provider, { auth, signal } = {}) {
        if (auth?.type === "oauth" && !auth.accountId && typeof client?.auth?.lock === "function") {
          const identity = await googleAccount(auth.access, signal);
          if (identity.accountId && !signal?.aborted) {
            const path = { id: providerId };
            await client.auth.lock({ path }, async (stored) => {
              if (
                stored?.type !== "oauth" || stored.accountId || signal?.aborted ||
                stored.access !== auth.access || stored.refresh !== auth.refresh
              ) return;
              await client.auth.set({ path, body: { ...stored, ...identity } });
            }).catch(() => {});
          }
        }
        return { ...provider.models };
      },
    },
  };
}
