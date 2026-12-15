const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_BASE_INSTRUCTIONS_LENGTH = 64 * 1024;
const GENERIC_BASE_INSTRUCTIONS =
  "You are Codex, an AI assistant. Work with the user to complete their request, and use available tools when they help.";
const REASONING_LEVELS = new Set([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra"
]);
const REASONING_DESCRIPTIONS = {
  none: "No reasoning",
  minimal: "Minimal reasoning",
  low: "Fast responses with lighter reasoning",
  medium: "Balances speed and reasoning depth for everyday tasks",
  high: "Greater reasoning depth for complex problems",
  xhigh: "Extra high reasoning depth for complex problems",
  max: "Maximum reasoning depth for the hardest problems",
  ultra: "Maximum reasoning with automatic task delegation"
};
const INPUT_MODALITIES = new Set(["text", "image", "audio"]);

function cleanText(value, maxLength) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= maxLength && !/[\u0000-\u001f\u007f]/u.test(text)
    ? text
    : null;
}

function cleanMultilineText(value, maxLength) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= maxLength && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)
    ? text
    : null;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function reasoningLevels(model) {
  const values = Array.isArray(model.supported_reasoning_levels)
    ? model.supported_reasoning_levels
    : Array.isArray(model.reasoning_levels)
      ? model.reasoning_levels
      : [];
  const levels = [];
  for (const value of values) {
    const effort = cleanText(
      typeof value === "string" ? value : value?.effort,
      40
    )?.toLocaleLowerCase();
    if (!effort || !REASONING_LEVELS.has(effort) || levels.some(level => level.effort === effort)) {
      continue;
    }
    const description = cleanText(value?.description, 500) ?? REASONING_DESCRIPTIONS[effort];
    levels.push({ effort, description });
  }
  return levels;
}

function inputModalities(model) {
  const values = Array.isArray(model.input_modalities)
    ? model.input_modalities
    : Array.isArray(model.modalities?.input)
      ? model.modalities.input
      : [];
  return [...new Set(values
    .map(value => cleanText(value, 40)?.toLocaleLowerCase())
    .filter(value => value && INPUT_MODALITIES.has(value)))];
}

function serviceTiers(model) {
  if (!Array.isArray(model.service_tiers)) return [];
  return model.service_tiers.flatMap(tier => {
    const id = cleanText(tier?.id, 100);
    if (!id) return [];
    const name = cleanText(tier?.name, 200);
    const description = cleanText(tier?.description, 500);
    return [{
      id,
      ...(name ? { name } : {}),
      ...(description ? { description } : {})
    }];
  });
}

function baseInstructions(model) {
  const value = cleanMultilineText(model.base_instructions, MAX_BASE_INSTRUCTIONS_LENGTH);
  return value || GENERIC_BASE_INSTRUCTIONS;
}

function catalogEntry(model, index) {
  const slug = cleanText(model.slug ?? model.id ?? model.model, 500);
  if (!slug) return null;
  const displayName = cleanText(
    model.novadesk_label ?? model.display_name ?? model.displayName ?? model.name,
    500
  ) ?? slug;
  const description = cleanMultilineText(model.description, 4_000) ?? displayName;
  const levels = reasoningLevels(model);
  const requestedDefault = cleanText(model.default_reasoning_level, 40)?.toLocaleLowerCase();
  const defaultReasoningLevel = levels.some(level => level.effort === requestedDefault)
    ? requestedDefault
    : levels[0]?.effort;
  const contextWindow = positiveInteger(model.max_input_tokens)
    ?? positiveInteger(model.context_window)
    ?? positiveInteger(model.contextWindow);
  const maxContextWindow = Math.max(
    contextWindow ?? 0,
    positiveInteger(model.max_context_window) ?? 0
  ) || null;
  const modalities = inputModalities(model);
  const tiers = serviceTiers(model);
  const supportedParameters = Array.isArray(model.supported_parameters)
    ? model.supported_parameters
    : [];
  const visibility = model.visibility === "hide" ? "hide" : "list";
  const priority = Number.isSafeInteger(model.priority) && model.priority >= 0
    ? model.priority
    : index;
  const truncationPolicy = model.truncation_policy &&
    typeof model.truncation_policy === "object" &&
    typeof model.truncation_policy.mode === "string" &&
    positiveInteger(model.truncation_policy.limit)
    ? model.truncation_policy
    : { mode: "tokens", limit: 10000 };
  const experimentalTools = Array.isArray(model.experimental_supported_tools)
    ? model.experimental_supported_tools.filter(value => cleanText(value, 200))
    : [];

  return {
    slug,
    display_name: displayName,
    description,
    base_instructions: baseInstructions(model),
    supported_reasoning_levels: levels,
    ...(defaultReasoningLevel ? { default_reasoning_level: defaultReasoningLevel } : {}),
    shell_type: "shell_command",
    visibility,
    supported_in_api: model.supported_in_api !== false,
    priority,
    support_verbosity: model.support_verbosity === true,
    truncation_policy: truncationPolicy,
    experimental_supported_tools: experimentalTools,
    ...(contextWindow ? { context_window: contextWindow } : {}),
    ...(maxContextWindow ? { max_context_window: maxContextWindow } : {}),
    ...(modalities.length ? { input_modalities: modalities } : {}),
    ...(tiers.length ? { service_tiers: tiers, default_service_tier: null } : {}),
    ...(Array.isArray(model.additional_speed_tiers)
      ? {
          additional_speed_tiers: model.additional_speed_tiers
            .map(value => cleanText(value, 100))
            .filter(Boolean)
        }
      : {}),
    supports_parallel_tool_calls: model.supports_parallel_tool_calls === true ||
      (model.supports_parallel_tool_calls === undefined &&
        (model.tool_call === true || supportedParameters.includes("tools"))),
    supports_search_tool: model.supports_search_tool === true,
    apply_patch_tool_type: "freeform",
    ...(model.web_search_tool_type === "text" || model.web_search_tool_type === "text_and_image"
      ? { web_search_tool_type: model.web_search_tool_type }
      : {}),
    upgrade: null
  };
}

/**
 * Convert either a Codex ModelsResponse or an OpenAI-compatible /models
 * response into the catalog schema consumed by Codex.
 */
export function buildModelCatalog(payload, selectedModel) {
  const source = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload?.data)
        ? payload.data
        : [];
  const models = [];
  const slugs = new Set();
  for (const model of source) {
    const entry = catalogEntry(model, models.length);
    if (!entry || slugs.has(entry.slug)) continue;
    slugs.add(entry.slug);
    models.push(entry);
  }
  const fallbackSlug = cleanText(selectedModel, 500);
  if (fallbackSlug && !slugs.has(fallbackSlug)) {
    const fallback = catalogEntry({
      slug: fallbackSlug,
      display_name: fallbackSlug
    }, models.length);
    if (fallback) models.push(fallback);
  }
  if (!models.length) {
    throw new Error("gateway model catalog did not contain any usable models");
  }
  return { models };
}

export async function fetchGatewayCatalog(baseUrl, apiKey, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("fetch is not available for model catalog discovery");
  }
  const url = new URL(`${baseUrl.replace(/\/$/u, "")}/models`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${apiKey}`
      },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`gateway model catalog returned HTTP ${response.status}`);
    }
    const declaredLength = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_CATALOG_BYTES) {
      throw new Error("gateway model catalog is too large");
    }
    const source = await response.text();
    if (Buffer.byteLength(source, "utf8") > MAX_CATALOG_BYTES) {
      throw new Error("gateway model catalog is too large");
    }
    return JSON.parse(source);
  } finally {
    clearTimeout(timeout);
  }
}

export const _internal = {
  GENERIC_BASE_INSTRUCTIONS,
  MAX_BASE_INSTRUCTIONS_LENGTH,
  MAX_CATALOG_BYTES,
  catalogEntry,
  cleanMultilineText,
  cleanText
};
