// The model list: the catalog, and what the account's Portkey provider allows.
import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { accountFormOf, BASE_URL_ENV, PROVIDER_ENV, resolveTemplateHeaders, withoutCouriers } from "./account.ts";
import type { ModelConfig, PortkeyConfig } from "./config.ts";
import { modelListRefusal, readGatewayRefusal } from "./errors.ts";

// The minimal shape of pi's RefreshModelsContext this extension uses. Kept
// structural so it stays assignable to the real contract.
export interface GatewayModelContext {
  credential?: { type: string; key?: string; env?: Record<string, string> };
  baseUrl?: string;
  allowNetwork: boolean;
  signal: AbortSignal;
}

// Model-level headers must never carry `$VAR` templates: pi resolves them
// without the account's credential env in scope and throws on the missing
// variable. Templates stay at the provider level only.
function modelHeaders(headers: Record<string, string>): Record<string, string> | undefined {
  const plain = Object.fromEntries(Object.entries(headers).filter(([, value]) => !value.includes("$")));
  return Object.keys(plain).length > 0 ? plain : undefined;
}

// Fields an entry leaves out take the same defaults a discovered id gets, so
// a bare id means the same thing in a config file as on /models.
export function toProviderModels(models: ModelConfig[], headers: Record<string, string>): ProviderModelConfig[] {
  return models.map((model) => {
    const defaults = discoveredModelDefaults(model.id);
    return {
      id: model.id,
      name: model.name || model.id,
      reasoning: model.reasoning ?? defaults.reasoning,
      thinkingLevelMap: model.thinkingLevelMap ?? defaults.thinkingLevelMap,
      input: model.input ?? defaults.input,
      cost: {
        input: model.cost?.input ?? 0,
        output: model.cost?.output ?? 0,
        cacheRead: model.cost?.cacheRead ?? 0,
        cacheWrite: model.cost?.cacheWrite ?? 0,
      },
      contextWindow: model.contextWindow ?? defaults.contextWindow,
      maxTokens: model.maxTokens ?? defaults.maxTokens,
      headers: modelHeaders(headers),
    };
  });
}

type ChatModelConfig = Extract<ProviderModelConfig, { reasoning: unknown }>;

// Defaults for a deployment the catalog does not know, by the model family
// its name says. Zero cost keeps accounting honest rather than inventing a
// price.
// - gpt-6 and later reason from low up to max, and cannot turn reasoning
//   off (Azure refuses none and minimal for gpt-6.1-sol); a 1M context.
// - gpt-5.x and codex reason, off being their lowest effort; gpt-5.4 and
//   later have a 1M context and xhigh.
// - A *-chat deployment (gpt-5-chat) does not reason.
// - Anything else gets a plain floor.
function discoveredModelDefaults(id: string): Pick<ChatModelConfig, "reasoning" | "thinkingLevelMap" | "input" | "cost" | "contextWindow" | "maxTokens"> {
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const version = /^gpt-(\d+)(?:\.(\d+))?/.exec(id);
  const major = Number(version?.[1] ?? 0);
  const minor = Number(version?.[2] ?? 0);
  if (/-chat(?:$|-)/.test(id)) return { reasoning: false, input: ["text", "image"], cost, contextWindow: 128_000, maxTokens: 16_384 };
  if (major >= 6) {
    return {
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh", max: "max" },
      input: ["text", "image"], cost, contextWindow: 1_050_000, maxTokens: 128_000,
    };
  }
  if (major === 5) {
    const large = minor >= 4;
    return {
      reasoning: true,
      thinkingLevelMap: { off: null, ...(large ? { xhigh: "xhigh" } : {}) },
      input: ["text", "image"], cost, contextWindow: large ? 1_050_000 : 400_000, maxTokens: 128_000,
    };
  }
  return { reasoning: false, input: ["text", "image"], cost, contextWindow: 128_000, maxTokens: 16_384 };
}

// What can hold a conversation through the Responses API. A Portkey Azure
// provider lists every deployment: embeddings, realtime, image, video,
// speech and transcription models among them, which speak none of it.
export function isChatModel(id: string): boolean {
  return !/(embedding|realtime|audio|transcribe|whisper|tts|dall-?e|gpt-image|image|sora|moderation|search-preview)/i.test(id) && !/^(mai|davinci|babbage|ada)/i.test(id);
}

// Portkey's catalog names a model `@provider/alias`, with the alias also in
// `slug`. An Azure deployment's alias is what its requests name as `model`.
function bareId(id: string): string {
  return id.replace(/^@[^/]+\//, "");
}

// Lists what the account may use: the Model Catalog of its Portkey provider
// (GET /models with x-portkey-fetch-integrated-models), which for Azure is
// the provider's deployments. The chat models listed are what the account
// gets: bundled catalog entries keep their metadata, ids the catalog does
// not know get the defaults above, and bundled ones the provider has no
// deployment for are left out. Models from the config file are always kept:
// someone put them there on purpose. Throws so novadesk logs the reason and
// keeps the registered catalog.
export async function discoverGatewayModels(
  config: PortkeyConfig,
  context: GatewayModelContext,
  send: typeof fetch = globalThis.fetch,
  log: (message: string) => void = console.error,
): Promise<ProviderModelConfig[]> {
  const catalog = () => toProviderModels(config.models, config.headers);
  if (!context.allowNetwork || context.signal.aborted) return catalog();
  const account = accountFormOf(context.credential);
  if (!account) throw new Error("portkey-azure: the signed-in account carries no gateway to list models from");

  const base = account.baseUrl.replace(/\/+$/, "");
  const headers = withoutCouriers(resolveTemplateHeaders(config.headers, {
    [BASE_URL_ENV]: account.baseUrl,
    [PROVIDER_ENV]: account.provider,
  }));
  const res = await send(`${base}/models`, {
    // The key in Portkey's own header only: no Authorization is ever sent.
    headers: { ...headers, "x-portkey-api-key": account.apiKey, "x-portkey-fetch-integrated-models": "true" },
    signal: context.signal,
  });
  if (!res.ok) {
    if (res.status === 404) return catalog();
    if (res.status === 403 || res.status === 401 || res.status === 400 || res.status === 446) {
      const text = await res.text();
      const refusal = readGatewayRefusal(res.status, text);
      if (refusal.kind !== "unknown") {
        log(`portkey-azure: ${modelListRefusal(res.status, text)}`);
        return catalog();
      }
    }
    throw new Error(`portkey-azure: GET ${base}/models answered ${res.status}`);
  }

  // A refusal can also arrive in a 200: the gateway wraps what the upstream
  // answered, and then the list is not a list.
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const entries = Array.isArray((body as { data?: unknown } | null)?.data)
    ? (body as { data: unknown[] }).data
    : Array.isArray(body)
      ? body
      : [];
  const listed: string[] = [];
  for (const entry of entries as Array<string | { id?: unknown; slug?: unknown }>) {
    const raw = typeof entry === "string" ? entry : typeof entry?.slug === "string" ? entry.slug : typeof entry?.id === "string" ? entry.id : undefined;
    const id = raw ? bareId(raw) : undefined;
    if (id && isChatModel(id) && !listed.includes(id)) listed.push(id);
  }
  if (!listed.length) {
    log(`portkey-azure: ${entries.length ? "the provider has no chat deployment this plugin can serve" : modelListRefusal(res.status, text)}; the built-in catalog stays`);
    return catalog();
  }

  const known = new Map(catalog().map((model) => [model.id, model]));
  const fromFile = new Set(config.models.filter((model) => model.fromConfig).map((model) => model.id));
  const models: ProviderModelConfig[] = listed.map((id) => known.get(id) ?? {
    id, name: id, ...discoveredModelDefaults(id), headers: modelHeaders(config.headers),
  });
  for (const id of fromFile) if (!listed.includes(id)) models.push(known.get(id)!);
  return models;
}
