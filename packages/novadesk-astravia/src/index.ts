import { astraviaIcon } from "./astravia-icon.js";

/**
 * Astravia keeps its model providers in ~/.astravia/agent/models.json. With no `model`
 * key the Agents row is a switch: switching Astravia on writes `providers.novadesk`
 * there, switching it off puts the file back. Astravia 0.6.47+ reads an entry marked
 * `source: "novadesk"` as owned by NovaDesk: it shows it read-only and leaves the key
 * in the file, so NovaDesk can still see it is connected.
 */
export const agent = {
  id: "astravia",
  name: "Astravia",
  icon: astraviaIcon,
  ua: ["astravia"],
  dir: "~/.astravia/agent",
  config: "~/.astravia/agent/models.json",
  format: "json",
  notice:
    "Astravia 0.6.47+ shows NovaDesk's models in its model picker right away; choose a model there. Astravia 0.6.47 及以上会立即在模型选择器里显示 NovaDesk 的模型，在 Astravia 里选择即可。",
  library: {
    instructions: "~/.astravia/agent/AGENTS.md",
    mcp: "~/.astravia/agent/mcp.json",
    mcpFormat: "claude",
    skills: "~/.astravia/agent/skills",
  },
};

export interface NovaDeskModel {
  id: string;
  name?: string;
  context?: number;
  output?: number;
  images?: boolean;
  efforts?: string[];
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
    input_cache_write?: string;
  };
}

export interface NovaDeskDecisionModel {
  id: string;
  name?: string;
  group?: boolean;
}

/**
 * NovaDesk also calls connect while loading the plugin, to see which keys it writes,
 * and that call carries no model list; every field is treated as possibly missing.
 */
export interface ConnectInput {
  gateway?: { url?: string; v1?: string; key?: string };
  models?: NovaDeskModel[];
  decisionModels?: NovaDeskDecisionModel[];
}

export interface AstraviaModel {
  id: string;
  name: string;
  input: ["text"] | ["text", "image"];
  reasoning: boolean;
  reasoningLevels?: string[];
  contextWindow?: number;
  maxTokens?: number;
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

/** Efforts that mean "no thinking" are not a level Astravia can pick. */
const NO_THINKING = new Set(["none", "off"]);
/** NovaDesk prices are USD per token; Astravia's are USD per million tokens. */
const PER_MILLION = 1_000_000;

function perMillion(price: string | undefined): number | undefined {
  if (price === undefined) return undefined;
  const value = Number(price);
  return Number.isFinite(value) ? value * PER_MILLION : undefined;
}

export function astraviaModel(model: NovaDeskModel): AstraviaModel {
  const levels = (model.efforts ?? []).filter((effort) => !NO_THINKING.has(effort));
  const entry: AstraviaModel = {
    id: model.id,
    name: model.name || model.id,
    input: model.images ? ["text", "image"] : ["text"],
    reasoning: levels.length > 0,
  };
  if (levels.length > 0) entry.reasoningLevels = levels;
  // Unknown limits are left to Astravia's defaults; NovaDesk omits them rather than sending 0.
  if (model.context && model.context > 0) entry.contextWindow = model.context;
  if (model.output && model.output > 0) {
    entry.maxTokens =
      model.context && model.context > 0 ? Math.min(model.output, model.context) : model.output;
  }
  const input = perMillion(model.pricing?.prompt);
  const output = perMillion(model.pricing?.completion);
  if (input !== undefined && output !== undefined) {
    entry.cost = {
      input,
      output,
      cacheRead: perMillion(model.pricing?.input_cache_read) ?? 0,
      cacheWrite: perMillion(model.pricing?.input_cache_write) ?? 0,
    };
  }
  return entry;
}

/**
 * The whole provider is written and restored as one unit, as PiG's plugin does:
 * leaf-only writes would leave an empty provider behind after switching off.
 * Routing groups (`auto/...`) are offered as models too, as NovaDesk's /v1/models lists them.
 */
export function connect({ gateway, models = [], decisionModels = [] }: ConnectInput = {}) {
  const entries = models.map(astraviaModel);
  const ids = new Set(entries.map((entry) => entry.id));
  for (const group of decisionModels) {
    if (!group.group || ids.has(group.id)) continue;
    ids.add(group.id);
    entries.push({ id: group.id, name: group.name || group.id, input: ["text"], reasoning: false });
  }
  return {
    "providers.novadesk": {
      source: "novadesk",
      displayName: "NovaDesk",
      icon: "novadesk",
      baseUrl: gateway?.v1,
      apiKey: gateway?.key,
      api: "openai-completions",
      // Requests are attributed by the agent's own key; the header also names Astravia
      // to anything that only reads User-Agent.
      headers: { "User-Agent": "Astravia" },
      models: entries,
    },
  };
}
