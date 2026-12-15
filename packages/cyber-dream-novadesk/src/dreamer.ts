import pkg from "../package.json";

import { discoverNovaDeskImageModel, fetchWithTimeout, INTERNAL_SYNTHESIS_HEADER } from "./config.ts";
import { clampCodePoints } from "./privacy.ts";
import { buildRemSynthesisMessages, detectLanguage, rollSubconsciousSeed } from "./prompts.ts";
import { resolveUiLang } from "./ui/i18n.ts";
import { detectImageMime } from "./uploader.ts";
import type { DreamSynthesisInput, DreamSynthesisResult, ImageBytes, PluginConfig } from "./types.ts";

export interface GatewayModelInfo {
  id: string;
  owned_by?: string;
  kind?: "text" | "image";
}

const IMAGE_MODEL_HINTS = [
  "image",
  "imagen",
  "dall-e",
  "gpt-image",
  "flux",
  "grok-2-image",
  "aurora",
  "seedream",
  "ideogram",
  "recraft",
  "midjourney",
  "wanx",
  "cogview",
  "qwen-image",
];

/** Every gateway request says who made it, straight from package.json's name and version. */
const USER_AGENT = `${pkg.name}/${pkg.version}`;

function gatewayHeaders(config: PluginConfig, contentType = "application/json"): Record<string, string> {
  const headers: Record<string, string> = {
    [INTERNAL_SYNTHESIS_HEADER]: "1",
    "User-Agent": USER_AGENT,
  };
  if (contentType) headers["Content-Type"] = contentType;
  if (config.gatewayApiKey) {
    headers["Authorization"] = `Bearer ${config.gatewayApiKey}`;
  }
  return headers;
}

export async function listGatewayModels(
  config: PluginConfig,
  fetchFn: typeof fetch = fetch,
): Promise<GatewayModelInfo[]> {
  const base = config.gatewayUrl.replace(/\/+$/, "");
  const res = await fetchWithTimeout(
    fetchFn,
    `${base}/v1/models`,
    { headers: gatewayHeaders(config, "") },
    10_000,
  );
  if (!res.ok) {
    throw new Error(`NovaDesk gateway /v1/models returned HTTP ${res.status}`);
  }
  const body = (await res.json()) as { data?: Array<{ id?: string; owned_by?: string }> };
  const rows = Array.isArray(body.data) ? body.data : [];
  return rows
    .filter((m): m is { id: string; owned_by?: string } => typeof m?.id === "string" && m.id.length > 0)
    .map((m) => ({
      id: m.id,
      owned_by: m.owned_by,
      kind: isLikelyImageModel(m.id) ? "image" : "text",
    }));
}

export function isLikelyImageModel(id: string): boolean {
  const lower = id.toLowerCase();
  return IMAGE_MODEL_HINTS.some((hint) => lower.includes(hint));
}

export function pickTextModel(models: GatewayModelInfo[], configured: string, fallback?: string): string {
  if (configured.trim()) return configured.trim();
  if (fallback && models.some((m) => m.id === fallback)) return fallback;
  const nonImage = models.filter((m) => !isLikelyImageModel(m.id));
  const preferred = nonImage.find((m) => /mini|flash|haiku|small|fast|lite/i.test(m.id));
  return preferred?.id ?? nonImage[0]?.id ?? models[0]?.id ?? "";
}

export function pickImageModelCandidates(
  models: GatewayModelInfo[],
  configured: string,
  novadeskDefaultImageModel = "",
): string[] {
  if (configured.trim()) return [configured.trim()];
  // Empty string "" omits `model` so novadesk's /v1/images/generations uses its own
  // configured Settings -> ImageGen (and ImageResolution) directly.
  const out: string[] = [""];
  if (novadeskDefaultImageModel.trim()) {
    out.push(novadeskDefaultImageModel.trim());
  }
  for (const m of models) {
    if (isLikelyImageModel(m.id)) out.push(m.id);
  }
  return Array.from(new Set(out));
}

export function pickImageModel(
  models: GatewayModelInfo[],
  configured: string,
  novadeskDefaultImageModel = "",
): string {
  return pickImageModelCandidates(models, configured, novadeskDefaultImageModel)[0] ?? "";
}

interface ParsedDreamConcept {
  trigger_fragment: string;
  dream_monologue: string;
  lucidity: number;
  image_prompt: string;
}

export function parseDreamConceptJson(raw: string): ParsedDreamConcept {
  const trimmed = raw.trim();
  // Strip optional markdown code fences if a model still emitted them
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Dream synthesis model did not return a JSON object.");
  }

  const parsed = JSON.parse(unfenced.slice(start, end + 1)) as Record<string, unknown>;
  const trigger = clampCodePoints(String(parsed.trigger_fragment ?? ""), 120);
  const monologue = clampCodePoints(String(parsed.dream_monologue ?? ""), 140);
  const imagePrompt = clampCodePoints(String(parsed.image_prompt ?? ""), 1600);
  const rawLucidity = Number(parsed.lucidity);
  const lucidity = Number.isFinite(rawLucidity)
    ? Math.max(0.05, Math.min(0.98, Math.round(rawLucidity * 100) / 100))
    : 0.56;

  if (Array.from(trigger).length < 4 || Array.from(monologue).length < 4 || imagePrompt.length < 16) {
    throw new Error("Dream synthesis JSON is missing required fields or fields are too short.");
  }

  return {
    trigger_fragment: trigger,
    dream_monologue: monologue,
    lucidity,
    image_prompt: imagePrompt,
  };
}

function decodeBase64ToBytes(b64: string): ImageBytes {
  const cleaned = b64.includes(",") ? b64.slice(b64.indexOf(",") + 1) : b64;
  return new Uint8Array(Buffer.from(cleaned.trim(), "base64"));
}

async function generateDreamImageOnce(
  config: PluginConfig,
  imageModel: string,
  prompt: string,
  fetchFn: typeof fetch,
): Promise<{ bytes: ImageBytes; mimeType: "image/png" | "image/jpeg" | "image/webp" }> {
  const base = config.gatewayUrl.replace(/\/+$/, "");
  const payload: Record<string, unknown> = {
    prompt,
    n: 1,
  };
  // Only set `model` when explicitly specified; omitting it lets novadesk use its
  // configured Settings -> ImageGen default and native resolution.
  if (imageModel) payload.model = imageModel;

  const res = await fetchWithTimeout(
    fetchFn,
    `${base}/v1/images/generations`,
    {
      method: "POST",
      headers: gatewayHeaders(config),
      body: JSON.stringify(payload),
    },
    90_000,
  );

  const body = (await res.json().catch(() => ({}))) as {
    data?: Array<{ b64_json?: string; url?: string }>;
    error?: { message?: string } | string;
  };

  if (!res.ok) {
    const errMsg =
      typeof body.error === "string"
        ? body.error
        : body.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Image generation via novadesk gateway failed (${imageModel || "novadesk-default"}): ${errMsg}`);
  }

  const first = Array.isArray(body.data) ? body.data[0] : undefined;
  let bytes: ImageBytes | null = null;

  if (typeof first?.b64_json === "string" && first.b64_json.length > 0) {
    bytes = decodeBase64ToBytes(first.b64_json);
  } else if (typeof first?.url === "string" && /^https?:\/\//i.test(first.url)) {
    const imgRes = await fetchWithTimeout(fetchFn, first.url, undefined, 45_000);
    if (!imgRes.ok) {
      throw new Error(`Failed to download generated dream image (${imgRes.status})`);
    }
    bytes = new Uint8Array(await imgRes.arrayBuffer());
  }

  if (!bytes || bytes.length === 0) {
    throw new Error("Image generation response contained neither b64_json nor url.");
  }

  const mimeType = detectImageMime(bytes);
  if (!mimeType) {
    throw new Error("Generated image bytes are not a valid PNG, JPEG, or WebP.");
  }

  return { bytes, mimeType };
}

async function generateDreamImage(
  config: PluginConfig,
  candidates: string[],
  prompt: string,
  fetchFn: typeof fetch,
): Promise<{ bytes: ImageBytes; mimeType: "image/png" | "image/jpeg" | "image/webp" }> {
  let lastError: Error | null = null;
  for (const model of candidates) {
    try {
      return await generateDreamImageOnce(config, model, prompt, fetchFn);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error("Image generation failed on all candidate models.");
}

/**
 * End-to-end REM sleep synthesis using novadesk's own local gateway:
 * 1. Roll a fresh cyberpunk subconscious entropy seed.
 * 2. Call `/v1/chat/completions` to distill anonymized memory fragments into a dream concept.
 * 3. Call `/v1/images/generations` to render the dream plate.
 */
export async function synthesizeDream(
  input: DreamSynthesisInput,
  fetchFn: typeof fetch = fetch,
): Promise<DreamSynthesisResult> {
  const { config, fragments } = input;
  const models = await listGatewayModels(config, fetchFn).catch(() => [] as GatewayModelInfo[]);

  const textModel = pickTextModel(models, config.textModel, input.dominantModel);
  if (!textModel) {
    throw new Error(
      "No text model available on novadesk gateway. Configure a provider in novadesk or set textModel in Cyber Dream settings.",
    );
  }
  const novadeskDefaultImage = discoverNovaDeskImageModel();
  const imageCandidates = pickImageModelCandidates(models, config.imageModel, novadeskDefaultImage);

  const seed = rollSubconsciousSeed();
  const lang = detectLanguage(fragments, resolveUiLang());
  const messages = buildRemSynthesisMessages(fragments, seed, lang);

  const base = config.gatewayUrl.replace(/\/+$/, "");
  const chatRes = await fetchWithTimeout(
    fetchFn,
    `${base}/v1/chat/completions`,
    {
      method: "POST",
      headers: gatewayHeaders(config),
      body: JSON.stringify({
        model: textModel,
        temperature: 0.9,
        stream: false,
        messages,
      }),
    },
    60_000,
  );

  const chatJson = (await chatRes.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string } | string;
  };

  if (!chatRes.ok) {
    const errMsg =
      typeof chatJson.error === "string"
        ? chatJson.error
        : chatJson.error?.message ?? `HTTP ${chatRes.status}`;
    throw new Error(`Dream text synthesis failed (${textModel}): ${errMsg}`);
  }

  const rawContent = chatJson.choices?.[0]?.message?.content ?? "";
  const concept = parseDreamConceptJson(rawContent);

  const image = await generateDreamImage(
    config,
    imageCandidates,
    concept.image_prompt,
    fetchFn,
  );

  return {
    dreamerModel: clampCodePoints(input.dominantModel || textModel, 64),
    dreamerClient: clampCodePoints(input.dominantClient || "novadesk", 48),
    triggerFragment: concept.trigger_fragment,
    dreamMonologue: concept.dream_monologue,
    lucidity: concept.lucidity,
    imagePrompt: concept.image_prompt,
    styleName: seed.style.name,
    imageBytes: image.bytes,
    mimeType: image.mimeType,
  };
}
