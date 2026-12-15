// Pi reads OhMyGame's pi-agent/models.json through a strict schema and fails the
// WHOLE file on one bad entry, which leaves OhMyGame with no provider at all.
// Two rules matter for NovaDesk: a provider's `models` is an ARRAY of definitions,
// and contextWindow / maxTokens are positive integers with output <= context.
// NovaDesk's catalog has models with no known window (an ASR model reports 0), so
// the numbers are clamped here rather than passed through.
export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MAX_TOKENS = 16_384;

const SUPPORTED_APIS = new Set([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
  "google-vertex",
]);

function tokenCount(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function contextWindowOf(value, fallback = DEFAULT_CONTEXT_WINDOW) {
  return tokenCount(value) ?? fallback;
}

export function maxTokensOf(value, contextWindow, fallback = DEFAULT_MAX_TOKENS) {
  const count = tokenCount(value);
  return count === undefined ? Math.min(fallback, contextWindow) : Math.min(count, contextWindow);
}

/** The id OhMyGame calls a model by: NovaDesk prints it as `novadesk/<id>`. */
export function apiModelId(model) {
  return String(model?.id ?? model ?? "").trim().replace(/^novadesk\//, "");
}

/** One entry of a provider's `models` array in pi-agent/models.json. */
export function toPiModel(model, { api = "openai-completions", baseUrl } = {}) {
  const id = apiModelId(model);
  const name = String(model?.name ?? id).trim() || id;
  const contextWindow = contextWindowOf(
    model?.context ?? model?.contextWindow ?? model?.limit?.context,
  );
  const supportsImages = Boolean(
    model?.images ?? model?.supportsImages ?? model?.capabilities?.input?.includes("image"),
  );
  const entry = {
    id,
    name,
    api: SUPPORTED_APIS.has(model?.api) ? model.api : api,
    contextWindow,
    maxTokens: maxTokensOf(
      model?.output ?? model?.maxTokens ?? model?.limit?.output,
      contextWindow,
    ),
    reasoning: Boolean(model?.reasoning ?? model?.capabilities?.reasoning),
    input: supportsImages ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const modelBaseUrl = model?.baseUrl;
  if (modelBaseUrl && modelBaseUrl !== baseUrl) entry.baseUrl = modelBaseUrl;
  return entry;
}

/**
 * The same model as OhMyGame lists it under customProviders in
 * model-visibility.json. A model's `usages.image` is only valid with an image
 * protocol, which a chat model has none of, so a language model is listed for
 * language alone; Pi reads its image input from `supportsImages` / `input`.
 */
export function toVisibilityModel(model) {
  const supportsImages = Array.isArray(model?.input)
    ? model.input.includes("image")
    : Boolean(model?.supportsImages);
  const contextWindow = contextWindowOf(model?.contextWindow);
  return {
    id: model.id,
    name: model.name ?? model.id,
    api: model.api,
    contextWindow,
    maxTokens: maxTokensOf(model?.maxTokens, contextWindow),
    reasoning: Boolean(model?.reasoning),
    supportsImages,
    usages: { language: true },
  };
}

/**
 * Pi takes `models` as an array; an older write keyed it by the model id. Each
 * entry comes back with the `ref` it was listed under, so an entry keeps the id
 * OhMyGame already knows it by instead of being added a second time.
 */
export function piModelEntries(models) {
  if (Array.isArray(models)) {
    return models
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => ({ entry, ref: String(entry.id ?? "") }));
  }
  if (!models || typeof models !== "object") return [];
  return Object.entries(models).map(([ref, entry]) => ({
    entry: { id: ref, ...(entry ?? {}) },
    ref,
  }));
}
