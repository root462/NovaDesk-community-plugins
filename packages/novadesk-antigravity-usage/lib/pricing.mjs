// Ported from cassianpan/antigravity-usage-monitor PricingCatalog.swift
// Published API list pricing (USD / 1M tokens) with long-context tiers and scheduled transitions.

const DEC_2026_CUTOFF_MS = Date.UTC(2026, 11, 1, 0, 0, 0);
const JAN_2027_CUTOFF_MS = Date.UTC(2027, 0, 1, 0, 0, 0);

const GEMINI4_CODENAMES = new Map([
  ["neon", "gemini 4 neon"],
  ["hydrogen", "gemini 4 hydrogen"],
  ["carbon", "gemini 4 carbon"],
  ["argon", "gemini 4 argon"],
  ["argon trial", "gemini 4 argon trial"],
]);

const LEADING_NOISE = new Set([
  "models",
  "publishers",
  "google",
  "anthropic",
  "openai",
  "orchestrator",
]);

const TRAILING_NOISE = new Set([
  "n",
  "minimal",
  "low",
  "medium",
  "med",
  "high",
  "xhigh",
  "extra",
  "max",
  "thinking",
  "tiered",
  "orchestrator",
  "latest",
  "preview",
]);

const LEGACY_OPUS_VERSIONS = new Set(["3", "3.0", "4", "4.0", "4.1"]);

const keyCache = new Map();

function isAllDigits(s) {
  return s.length > 0 && /^\d+$/.test(s);
}

/**
 * Normalizes model identifiers into a canonical lowercase space-separated key.
 */
export function normalizePricingKey(rawModel) {
  if (typeof rawModel !== "string") return "";
  const hit = keyCache.get(rawModel);
  if (hit !== undefined) return hit;

  const trimmed = rawModel.trim().toLowerCase();
  if (!trimmed) {
    keyCache.set(rawModel, "");
    return "";
  }

  const tokens = trimmed.split(/[\/\-_()\s]+/).filter(Boolean);

  while (tokens.length > 1 && LEADING_NOISE.has(tokens[0])) {
    tokens.shift();
  }

  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1];
    const isEightDigitDate = last.length === 8 && isAllDigits(last);
    if (isEightDigitDate || TRAILING_NOISE.has(last)) {
      tokens.pop();
    } else {
      break;
    }
  }

  const merged = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (
      i + 1 < tokens.length &&
      isAllDigits(tok) &&
      isAllDigits(tokens[i + 1]) &&
      tokens[i + 1].length === 1
    ) {
      merged.push(`${tok}.${tokens[i + 1]}`);
      i += 2;
    } else {
      merged.push(tok);
      i += 1;
    }
  }

  const joined = merged.join(" ");
  const expanded = GEMINI4_CODENAMES.get(joined) ?? joined;

  if (keyCache.size >= 2048) {
    keyCache.clear();
  }
  keyCache.set(rawModel, expanded);
  return expanded;
}

export function isGeminiQuotaFamily(rawModel) {
  const key = normalizePricingKey(rawModel);
  if (!key) return false;
  if (
    key.includes("claude") ||
    key.includes("gpt") ||
    key.startsWith("o1") ||
    key.startsWith("o3") ||
    key.startsWith("o4")
  ) {
    return false;
  }
  return (
    key.includes("gemini") ||
    key.includes("neon") ||
    key.includes("hydrogen") ||
    key.includes("carbon") ||
    key.includes("argon")
  );
}

function makePrice(
  inputPerMillion,
  cacheReadPerMillion,
  outputPerMillion,
  longContext = null,
) {
  return {
    inputPerMillion,
    cacheReadPerMillion,
    outputPerMillion,
    longContextThreshold: longContext?.threshold ?? null,
    longInputPerMillion: longContext?.input ?? null,
    longCacheReadPerMillion: longContext?.cacheRead ?? null,
    longOutputPerMillion: longContext?.output ?? null,
  };
}

export function effectiveRates(price, requestTotalInput) {
  if (
    price.longContextThreshold != null &&
    requestTotalInput > price.longContextThreshold &&
    price.longInputPerMillion != null &&
    price.longCacheReadPerMillion != null &&
    price.longOutputPerMillion != null
  ) {
    return {
      input: price.longInputPerMillion,
      cacheRead: price.longCacheReadPerMillion,
      output: price.longOutputPerMillion,
    };
  }
  return {
    input: price.inputPerMillion,
    cacheRead: price.cacheReadPerMillion,
    output: price.outputPerMillion,
  };
}

export function computeCostUSD(price, uncachedInput, cacheRead, output) {
  const rates = effectiveRates(price, uncachedInput + cacheRead);
  return (
    (uncachedInput * rates.input +
      cacheRead * rates.cacheRead +
      output * rates.output) /
    1_000_000
  );
}

export function computeCacheSavingsUSD(price, cacheRead, uncachedInput = 0) {
  if (cacheRead <= 0) return 0;
  const rates = effectiveRates(price, uncachedInput + cacheRead);
  const savedPerMillion = Math.max(0, rates.input - rates.cacheRead);
  return (cacheRead * savedPerMillion) / 1_000_000;
}

/**
 * Returns published API list pricing (USD / 1M tokens) at timestampMs, or null if unknown.
 */
export function getModelPrice(model, timestampMs = Date.now()) {
  const key = normalizePricingKey(model);
  if (!key) return null;
  const tokens = new Set(key.split(" "));

  const afterDec2026 = timestampMs >= DEC_2026_CUTOFF_MS;
  const afterJan2027 = timestampMs >= JAN_2027_CUTOFF_MS;

  // --- Gemini 4 family ---
  if (key.includes("gemini 4 neon")) {
    return makePrice(3.0, 0.15, 15.0);
  }
  if (key.includes("gemini 4 hydrogen")) {
    return makePrice(1.5, 0.075, 7.5);
  }
  if (key.startsWith("gemini 4 carbon") || key.startsWith("gemini 4 argon")) {
    return afterDec2026
      ? makePrice(4.0, 0.2, 20.0)
      : makePrice(2.0, 0.1, 10.0);
  }

  // --- Gemini 3.x / 2.x family ---
  if (
    key.startsWith("gemini 3.6 flash") ||
    key.startsWith("gemini 3.7 flash") ||
    key.startsWith("gemini 3.8 flash")
  ) {
    return afterJan2027
      ? makePrice(1.5, 0.15, 7.5)
      : makePrice(0.75, 0.075, 3.75);
  }
  if (key.startsWith("gemini 3.5 flash lite")) {
    return makePrice(0.3, 0.03, 2.5);
  }
  if (key.startsWith("gemini 3.1 flash lite")) {
    return makePrice(0.25, 0.025, 1.5);
  }
  if (key.startsWith("gemini 2.5 flash lite")) {
    return makePrice(0.1, 0.01, 0.4);
  }
  if (key.startsWith("gemini 2.5 flash")) {
    return makePrice(0.3, 0.03, 2.5);
  }
  if (key.startsWith("gemini 2.0 flash")) {
    return makePrice(0.1, 0.025, 0.4);
  }
  if (key.startsWith("gemini 3") && tokens.has("flash")) {
    return makePrice(0.5, 0.05, 3.0);
  }
  if (key.startsWith("gemini 2.5 pro")) {
    return makePrice(1.25, 0.125, 10.0, {
      threshold: 200_000,
      input: 2.5,
      cacheRead: 0.25,
      output: 15.0,
    });
  }
  if (key.startsWith("gemini 3") && tokens.has("pro")) {
    return makePrice(2.0, 0.2, 12.0, {
      threshold: 200_000,
      input: 4.0,
      cacheRead: 0.4,
      output: 18.0,
    });
  }
  if (tokens.has("gemini") && key.includes("flash lite")) {
    return makePrice(0.25, 0.025, 1.5);
  }
  if (tokens.has("gemini") && tokens.has("flash")) {
    return makePrice(0.5, 0.05, 3.0);
  }
  if (tokens.has("gemini") && tokens.has("pro")) {
    return makePrice(2.0, 0.2, 12.0, {
      threshold: 200_000,
      input: 4.0,
      cacheRead: 0.4,
      output: 18.0,
    });
  }

  // --- Claude family ---
  if (tokens.has("claude") && tokens.has("5.5") && tokens.has("opus")) {
    return makePrice(4.0, 0.2, 20.0);
  }
  if (tokens.has("claude") && tokens.has("5.5") && tokens.has("sonnet")) {
    return makePrice(2.0, 0.1, 10.0);
  }
  if (tokens.has("claude") && tokens.has("5.5") && tokens.has("haiku")) {
    return makePrice(0.1, 0.01, 0.5, {
      threshold: 100_000,
      input: 0.5,
      cacheRead: 0.05,
      output: 2.5,
    });
  }
  if (tokens.has("claude") && tokens.has("opus")) {
    for (const v of LEGACY_OPUS_VERSIONS) {
      if (tokens.has(v)) {
        return makePrice(15.0, 1.5, 75.0);
      }
    }
    return makePrice(5.0, 0.5, 25.0);
  }
  if (tokens.has("claude") && tokens.has("sonnet")) {
    return makePrice(3.0, 0.3, 15.0);
  }
  if (tokens.has("claude") && tokens.has("haiku")) {
    if (tokens.has("3.5") || tokens.has("3") || tokens.has("3.0")) {
      return makePrice(0.8, 0.08, 4.0);
    }
    return makePrice(1.0, 0.1, 5.0);
  }

  // --- OpenAI / GPT / o-series family ---
  if (key.startsWith("gpt 5.4 nano")) return makePrice(0.2, 0.02, 1.25);
  if (key.startsWith("gpt 5.4 mini")) return makePrice(0.75, 0.075, 4.5);
  if (key.startsWith("gpt 5.4")) {
    return makePrice(2.5, 0.25, 15.0, {
      threshold: 272_000,
      input: 5.0,
      cacheRead: 0.5,
      output: 22.5,
    });
  }
  if (key.startsWith("gpt 5 nano")) return makePrice(0.05, 0.005, 0.4);
  if (key.startsWith("gpt 5 mini")) return makePrice(0.25, 0.025, 2.0);
  if (key === "gpt 5" || key.startsWith("gpt 5 ")) return makePrice(1.25, 0.125, 10.0);
  if (key.startsWith("gpt oss 120b")) return makePrice(0.15, 0.075, 0.6);
  if (key.startsWith("gpt 4.1 nano")) return makePrice(0.1, 0.025, 0.4);
  if (key.startsWith("gpt 4.1 mini")) return makePrice(0.4, 0.1, 1.6);
  if (key === "gpt 4.1" || key.startsWith("gpt 4.1 ")) return makePrice(2.0, 0.5, 8.0);
  if (key.startsWith("gpt 4o mini")) return makePrice(0.15, 0.075, 0.6);
  if (key === "gpt 4o" || key.startsWith("gpt 4o ")) return makePrice(2.5, 1.25, 10.0);
  if (key.startsWith("o3 pro")) return makePrice(20.0, 5.0, 80.0);
  if (key.startsWith("o3 mini")) return makePrice(1.1, 0.55, 4.4);
  if (key === "o3" || key.startsWith("o3 ")) return makePrice(2.0, 0.5, 8.0);
  if (key.startsWith("o4 mini")) return makePrice(1.1, 0.275, 4.4);

  return null;
}

export function formatModelDisplayName(rawModel) {
  const trimmed = String(rawModel || "").trim();
  if (!trimmed) return "Unknown";
  if (trimmed.includes(" ")) return trimmed;

  const parts = trimmed.split("-").filter(Boolean);
  const rendered = [];
  let i = 0;
  while (i < parts.length) {
    const part = parts[i];
    const lower = part.toLowerCase();
    if (
      i + 1 < parts.length &&
      isAllDigits(part) &&
      isAllDigits(parts[i + 1]) &&
      parts[i + 1].length === 1
    ) {
      rendered.push(`${part}.${parts[i + 1]}`);
      i += 2;
    } else if (lower === "gpt") {
      rendered.push("GPT");
      i += 1;
    } else if (lower === "oss") {
      rendered.push("OSS");
      i += 1;
    } else if (lower === "xhigh") {
      rendered.push("XHigh");
      i += 1;
    } else if (lower.startsWith("o") && lower.length >= 2 && isAllDigits(lower.slice(1))) {
      rendered.push(lower);
      i += 1;
    } else {
      rendered.push(part.charAt(0).toUpperCase() + part.slice(1));
      i += 1;
    }
  }
  return rendered.join(" ");
}
