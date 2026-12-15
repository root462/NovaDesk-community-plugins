import {
  API_BASE_PATH,
  CATALOG_TIMEOUT_MS,
  CATALOG_TTL_MS,
  DEFAULT_API_ORIGIN,
  FALLBACK_CONTEXT_TOKENS,
  FALLBACK_MODELS,
  FALLBACK_OUTPUT_TOKENS,
  MODELS_PATH,
  NPM_ANTHROPIC,
  NPM_OPENAI_COMPATIBLE,
  RUNTIME_USER_AGENT,
} from "./constants.mjs";
import { HttpError, requestJson } from "./http.mjs";
import { toNumber, trimSlash } from "./util.mjs";

export function modelFamily(id) {
  return /^claude/i.test(String(id ?? "").trim()) ? "anthropic" : "openai";
}

export function normalizePricing(raw) {
  const node =
    raw?.pricing && typeof raw.pricing === "object" ? raw.pricing : (raw ?? {});
  return {
    input: toNumber(node.input ?? node.prompt ?? node.input_per_million, 0),
    output: toNumber(
      node.output ?? node.completion ?? node.output_per_million,
      0,
    ),
    reasoning: toNumber(node.reasoning ?? node.reasoning_per_million, 0),
    cacheRead: toNumber(node.cache_read ?? node.cacheRead, 0),
    cacheWrite: toNumber(node.cache_write ?? node.cacheWrite, 0),
  };
}

export function normalizeReasoning(raw) {
  const node = raw?.capabilities?.reasoning ?? raw?.reasoning;
  if (node && typeof node === "object") {
    return {
      supported: true,
      modes: Array.isArray(node.modes) ? node.modes.map(String) : [],
      efforts: Array.isArray(node.efforts) ? node.efforts.map(String) : [],
      default: String(node.default ?? "").trim(),
    };
  }
  return { supported: Boolean(node), modes: [], efforts: [], default: "" };
}

export function normalizeModalities(raw) {
  const node = raw?.modalities?.input ?? raw?.capabilities?.input;
  if (Array.isArray(node) && node.length > 0) return node.map(String);
  const vision = Boolean(raw?.capabilities?.vision ?? raw?.vision);
  return vision ? ["text", "image"] : ["text"];
}

export function normalizeModel(raw) {
  const id = String(raw?.id ?? raw?.model ?? raw?.name ?? "").trim();
  if (!id) return null;
  const name = String(
    raw?.display_name ?? raw?.displayName ?? raw?.name ?? "",
  ).trim();
  return {
    id,
    name: name || id,
    free: Boolean(raw?.free),
    family: modelFamily(id),
    contextWindow: toNumber(
      raw?.context_window ?? raw?.contextWindow ?? raw?.limit?.context,
      0,
    ),
    maxOutput: toNumber(
      raw?.max_output_tokens ?? raw?.maxTokens ?? raw?.limit?.output,
      0,
    ),
    pricing: normalizePricing(raw),
    reasoning: normalizeReasoning(raw),
    modalities: normalizeModalities(raw),
  };
}

export function dedupeModels(models) {
  const seen = new Set();
  const out = [];
  for (const model of models) {
    if (!model || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

export function normalizeCatalog(payload) {
  const raw = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload)
        ? payload
        : [];
  return { models: dedupeModels(raw.map(normalizeModel).filter(Boolean)) };
}

export function modelTag(entry) {
  if (entry.free) return "free tier";
  return "";
}

export function toNovaDeskModel(entry, base = {}) {
  const context =
    toNumber(entry.contextWindow, 0) ||
    toNumber(base?.limit?.context, 0) ||
    FALLBACK_CONTEXT_TOKENS;
  const output =
    toNumber(entry.maxOutput, 0) ||
    toNumber(base?.limit?.output, 0) ||
    FALLBACK_OUTPUT_TOKENS;
  const modalities = Array.isArray(entry.modalities)
    ? entry.modalities
    : ["text"];
  const pricing = entry.pricing ?? {};
  const out = {
    ...base,
    id: entry.id,
    name: entry.name || entry.id,
    limit: { context, output },
    reasoning: Boolean(entry.reasoning?.supported),
    tool_call: true,
    modalities: { input: modalities },
    cost: {
      input: toNumber(pricing.input, 0),
      output: toNumber(pricing.output, 0),
      cache: {
        read: toNumber(pricing.cacheRead, 0),
        write: toNumber(pricing.cacheWrite, 0),
      },
    },
    capabilities: {
      reasoning: Boolean(entry.reasoning?.supported),
      toolcall: true,
      attachment: modalities.includes("image"),
      input: {
        text: modalities.includes("text"),
        image: modalities.includes("image"),
      },
    },
    provider: {
      ...(base?.provider ?? {}),
      npm: entry.family === "anthropic" ? NPM_ANTHROPIC : NPM_OPENAI_COMPATIBLE,
    },
  };
  const tag = modelTag(entry);
  if (tag) out.tag = tag;
  if (entry.reasoning?.supported) {
    const efforts = entry.reasoning.efforts ?? [];
    if (efforts.length > 0) {
      out.options = {
        ...(base?.options ?? {}),
        reasoningEffort: entry.reasoning.default || efforts[0],
      };
      out.variants = Object.fromEntries(
        efforts.map((effort) => [
          effort,
          {
            reasoningEffort: effort,
            name: `${entry.name || entry.id} (${effort})`,
          },
        ]),
      );
    }
  }
  return out;
}

export function modelsFromCatalog(entries, baseModels = {}) {
  const out = {};
  for (const entry of entries) {
    out[entry.id] = toNovaDeskModel(entry, baseModels?.[entry.id] ?? {});
  }
  return out;
}

export function fallbackEntries() {
  return FALLBACK_MODELS.map((model) =>
    normalizeModel({
      id: model.id,
      display_name: model.name,
      free: model.free,
      context_window: FALLBACK_CONTEXT_TOKENS,
      max_output_tokens: FALLBACK_OUTPUT_TOKENS,
    }),
  ).filter(Boolean);
}

export function fallbackModels(baseModels = {}) {
  return modelsFromCatalog(fallbackEntries(), baseModels);
}

export function catalogBase(origin) {
  return `${trimSlash(origin || DEFAULT_API_ORIGIN)}${API_BASE_PATH}`;
}

export async function fetchCatalog(
  origin,
  key,
  { fetchImpl = globalThis.fetch, timeoutMs = CATALOG_TIMEOUT_MS } = {},
) {
  const url = `${catalogBase(origin)}${MODELS_PATH}`;
  const result = await requestJson(url, {
    fetchImpl,
    timeoutMs,
    headers: {
      Authorization: `Bearer ${key}`,
      "User-Agent": RUNTIME_USER_AGENT,
      Accept: "application/json",
    },
  });
  if (!result.ok) {
    throw new HttpError({
      op: `GET ${url}`,
      status: result.status,
      body: result.text,
      contentType: result.contentType,
      headers: result.headers,
    });
  }
  const catalog = normalizeCatalog(result.data);
  if (catalog.models.length === 0) throw new Error("empty catalog");
  return catalog;
}

export function createCatalogCache({
  ttlMs = CATALOG_TTL_MS,
  now = () => Date.now(),
} = {}) {
  const map = new Map();
  return {
    async get(key, fetcher, { force = false } = {}) {
      const hit = map.get(key);
      if (hit && !force && now() - hit.at < ttlMs) return hit.value;
      const value = await fetcher();
      map.set(key, { at: now(), value });
      return value;
    },
    peek(key) {
      return map.get(key)?.value;
    },
    set(key, value) {
      map.set(key, { at: now(), value });
    },
    delete(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    get size() {
      return map.size;
    },
  };
}
