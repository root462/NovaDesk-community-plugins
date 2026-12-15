/**
 * Astravia keeps its model providers in ~/.astravia/agent/models.json. With no `model`
 * key the Agents row is a switch: switching Astravia on writes `providers.novadesk`
 * there, switching it off puts the file back. Astravia 0.6.47+ reads an entry marked
 * `source: "novadesk"` as owned by NovaDesk: it shows it read-only and leaves the key
 * in the file, so NovaDesk can still see it is connected.
 */
export declare const agent: {
  id: string;
  name: string;
  icon: string;
  ua: string[];
  dir: string;
  config: string;
  format: string;
  notice: string;
  library: {
    instructions: string;
    mcp: string;
    mcpFormat: string;
    skills: string;
  };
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
  gateway?: {
    url?: string;
    v1?: string;
    key?: string;
  };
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
  cost?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
}
export declare function astraviaModel(model: NovaDeskModel): AstraviaModel;
/**
 * The whole provider is written and restored as one unit, as PiG's plugin does:
 * leaf-only writes would leave an empty provider behind after switching off.
 * Routing groups (`auto/...`) are offered as models too, as NovaDesk's /v1/models lists them.
 */
export declare function connect({ gateway, models, decisionModels }?: ConnectInput): {
  "providers.novadesk": {
    source: string;
    displayName: string;
    icon: string;
    baseUrl: string | undefined;
    apiKey: string | undefined;
    api: string;
    headers: {
      "User-Agent": string;
    };
    models: AstraviaModel[];
  };
};
//# sourceMappingURL=index.d.ts.map