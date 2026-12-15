import {
  assertChatUrl,
  chatBaseUrl,
  configUrl,
  credentialsOf,
} from "./endpoint.mjs";

export const PROVIDER = "codebuddy-enterprise";
export const OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible";
export const USER_AGENT = "CLI/unknown CodeBuddy/2.191.0";
export const PRODUCT = "Self-Hosted";

const CONFIG_TIMEOUT_MS = 20_000;

export function applyProtocolHeaders(headers, key) {
  headers.set("authorization", `Bearer ${key}`);
  headers.set("x-api-key", key);
  headers.set("user-agent", USER_AGENT);
  headers.set("x-product", PRODUCT);
  return headers;
}

export function configHeaders(key) {
  const headers = applyProtocolHeaders(new Headers(), key);
  headers.set("accept", "application/json");
  return headers;
}

function safeDetail(body) {
  const value = body?.msg ?? body?.message ?? body?.error?.message ?? body?.error;
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n]+/g, " ").slice(0, 300);
}

function redacted(error, key) {
  const message = error instanceof Error ? error.message : String(error);
  return key ? message.replaceAll(key, "[redacted]") : message;
}

function configError(message, status) {
  const error = new Error(message);
  if (status === 401 || status === 403) error.signIn = "expired";
  return error;
}

export async function fetchConfig(auth, { fetchImpl = globalThis.fetch, signal } = {}) {
  const { key, endpoint } = credentialsOf(auth);
  const timeout = AbortSignal.timeout(CONFIG_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response;
  try {
    response = await fetchImpl(configUrl(endpoint), {
      method: "GET",
      headers: configHeaders(key),
      redirect: "error",
      signal: requestSignal,
    });
  } catch (error) {
    throw new Error(`Could not read the CodeBuddy model configuration: ${redacted(error, key)}`);
  }

  let body;
  let text = "";
  try {
    text = await response.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    if (response.ok) throw new Error("CodeBuddy returned invalid JSON for the model configuration.");
  }

  const detail = safeDetail(body);
  if (!response.ok) {
    throw configError(
      `CodeBuddy model configuration returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
      response.status,
    );
  }
  if (body?.code != null && Number(body.code) !== 0) {
    throw new Error(`CodeBuddy rejected the model configuration${detail ? `: ${detail}` : ` (code ${body.code})`}.`);
  }
  if (!body?.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    throw new Error("CodeBuddy returned an invalid model configuration: data is missing.");
  }
  return body;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function modelEntry(id, detail, endpoint, base = {}) {
  const baseCapabilities = base.capabilities ?? {};
  const baseInput = baseCapabilities.input ?? {};
  const baseOutput = baseCapabilities.output ?? {};
  const supportsImages = detail.supportsImages === true;
  const options = { ...(base.options ?? {}) };

  if (typeof detail.reasoning?.effort === "string" && detail.reasoning.effort) {
    options.reasoning_effort = detail.reasoning.effort;
  }
  if (typeof detail.reasoning?.summary === "string" && detail.reasoning.summary) {
    options.reasoning_summary = detail.reasoning.summary;
  }

  const entry = {
    id,
    name: String(detail.name || id),
    api: {
      id,
      url: chatBaseUrl(endpoint),
      npm: OPENAI_COMPATIBLE,
    },
    limit: {
      context: positiveInteger(detail.maxInputTokens) || positiveInteger(detail.maxAllowedSize) || positiveInteger(base.limit?.context),
      output: positiveInteger(detail.maxOutputTokens) || positiveInteger(base.limit?.output),
    },
    capabilities: {
      ...baseCapabilities,
      temperature: baseCapabilities.temperature ?? true,
      reasoning: detail.supportsReasoning === true,
      attachment: supportsImages,
      toolcall: baseCapabilities.toolcall ?? true,
      input: { ...baseInput, text: true, image: supportsImages },
      output: { ...baseOutput, text: true },
    },
    cost: base.cost ?? { input: 0, output: 0, cache: { read: 0, write: 0 } },
    variants: base.variants ?? {},
    release_date: base.release_date ?? "",
  };

  if (Object.keys(options).length) entry.options = options;
  if (base.headers) entry.headers = base.headers;
  return entry;
}

export function modelsFromConfig(body, endpoint, hostModels = {}) {
  const data = body?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("CodeBuddy returned an invalid model configuration: data is missing.");
  }

  const agents = Array.isArray(data.agents)
    ? data.agents
    : Array.isArray(data.agent?.agents)
      ? data.agent.agents
      : [];
  const cli = agents.find((agent) => agent?.name === "cli");
  if (!Array.isArray(cli?.models)) {
    throw new Error("CodeBuddy returned no CLI model list for this API key.");
  }

  const details = new Map();
  if (Array.isArray(data.models)) {
    for (const model of data.models) {
      if (typeof model?.id === "string" && model.id) details.set(model.id, model);
    }
  }

  const models = {};
  for (const value of cli.models) {
    const id = typeof value === "string" ? value : value?.id;
    if (typeof id !== "string" || !id || models[id]) continue;
    models[id] = modelEntry(id, details.get(id) ?? {}, endpoint, hostModels[id]);
  }
  return models;
}

export async function discoverModels(auth, hostModels, options) {
  const { endpoint } = credentialsOf(auth);
  const body = await fetchConfig(auth, options);
  return modelsFromConfig(body, endpoint, hostModels);
}

function requestHeaders(input, init, key) {
  const headers = new Headers(input?.headers ?? {});
  const overrides = new Headers(init?.headers ?? {});
  overrides.forEach((value, name) => headers.set(name, value));
  return applyProtocolHeaders(headers, key);
}

export async function createLoader(getAuth, { fetchImpl = globalThis.fetch } = {}) {
  const { key, endpoint } = credentialsOf(await getAuth());
  return {
    baseURL: chatBaseUrl(endpoint),
    apiKey: key,
    headers: applyProtocolHeaders(new Headers(), key),
    async fetch(input, init = {}) {
      assertChatUrl(input, endpoint);
      return fetchImpl(input, {
        ...init,
        headers: requestHeaders(input, init, key),
        redirect: "error",
      });
    },
  };
}
