import { constants } from "node:fs";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toPiModel, toVisibilityModel } from "./pi-models.mjs";

const DEFAULT_NOVADESK_CONFIG = path.join(os.homedir(), ".config", "novadesk");
const SUPPORTED_APIS = new Set([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
  "google-vertex",
]);

const API_BY_ENDPOINT = {
  chat: "openai-completions",
  responses: "openai-responses",
  anthropic: "anthropic-messages",
};

export async function syncOhMyGameProvider({
  provider,
  novadeskConfigDir = DEFAULT_NOVADESK_CONFIG,
  ohmygameDataDir = path.join(os.homedir(), "Library", "Application Support", "ohmygame"),
  api = "openai-completions",
  baseUrl,
  name,
  models,
  modelIds,
  dryRun = false,
} = {}) {
  if (!provider) throw new Error("provider is required");

  const configured = await readNovaDeskProvider(novadeskConfigDir, provider);
  const endpoint = resolveEndpoint(configured, api);
  const finalApi = SUPPORTED_APIS.has(api) ? api : endpoint.api;
  const finalBaseUrl = baseUrl ?? endpoint.baseUrl;
  if (!SUPPORTED_APIS.has(finalApi)) {
    throw new Error(`Unsupported OhMyGame API: ${finalApi}`);
  }
  if (!finalBaseUrl) {
    throw new Error(`No endpoint found for provider ${provider}`);
  }

  const modelDefinitions = models ?? await readCachedModels(novadeskConfigDir, provider);
  const selectedModels = modelDefinitions.filter((model) =>
    !modelIds?.length || modelIds.includes(model.id)
  );
  const finalName = name ?? configured?.name ?? provider;

  const plan = {
    provider,
    name: finalName,
    api: finalApi,
    baseUrl: finalBaseUrl,
    models: selectedModels.map((model) => toPiModel(model, { api: finalApi, baseUrl: finalBaseUrl })),
  };

  if (dryRun) return { dryRun: true, changed: true, plan };

  await ensureDirectory(path.dirname(path.join(ohmygameDataDir, "model-visibility.json")));
  await ensureDirectory(path.dirname(path.join(ohmygameDataDir, "pi-agent", "models.json")));

  const modelsPath = path.join(ohmygameDataDir, "pi-agent", "models.json");
  const visibilityPath = path.join(ohmygameDataDir, "model-visibility.json");

  const beforeModels = await readJsonc(modelsPath, {});
  const beforeVisibility = await readJsonc(visibilityPath, { version: 1, hidden: {} });
  const afterModels = structuredClone(beforeModels);
  const afterVisibility = structuredClone(beforeVisibility);

  afterModels.providers ??= {};
  afterModels.providers[provider] = {
    ...(beforeModels.providers?.[provider] ?? {}),
    name: finalName,
    api: finalApi,
    baseUrl: finalBaseUrl,
    models: plan.models,
  };

  afterVisibility.version = 1;
  afterVisibility.hidden ??= {};
  afterVisibility.hidden[provider] ??= [];
  afterVisibility.customProviders ??= {};
  afterVisibility.customProviders[provider] = {
    ...(afterVisibility.customProviders[provider] ?? {}),
    authentication: "api_key",
    modelConfigurationVersion: 2,
    models: plan.models.map(toVisibilityModel),
  };

  const changed = !jsonEqual(beforeModels, afterModels) || !jsonEqual(beforeVisibility, afterVisibility);
  if (changed) {
    await writeJsonAtomic(modelsPath, afterModels);
    await writeJsonAtomic(visibilityPath, afterVisibility);
  }

  return { changed, plan, modelsPath, visibilityPath };
}

async function readNovaDeskProvider(configDir, providerId) {
  const filePath = path.join(configDir, "providers.json");
  const data = await readJsonc(filePath, { providers: [] });
  const providers = Array.isArray(data.providers) ? data.providers : Object.values(data.providers ?? {});
  return providers.find((entry) => entry?.id === providerId);
}

async function readCachedModels(configDir, providerId) {
  const filePath = path.join(configDir, "plugin-providers.json");
  const data = await readJsonc(filePath, {});
  const source = data.providers?.[providerId] ?? data[providerId];
  if (Array.isArray(source)) return source;
  return source?.models ?? data.models ?? [];
}

function resolveEndpoint(provider, requestedApi) {
  if (requestedApi === "anthropic-messages" && provider?.anthropic) {
    return { api: "anthropic-messages", baseUrl: provider.anthropic };
  }
  if (requestedApi === "openai-responses" && provider?.responses) {
    return { api: "openai-responses", baseUrl: provider.responses };
  }
  if (requestedApi === "openai-completions" && provider?.chat) {
    return { api: "openai-completions", baseUrl: provider.chat };
  }
  for (const [field, value] of Object.entries(provider ?? {})) {
    const api = API_BY_ENDPOINT[field];
    if (api && typeof value === "string") return { api, baseUrl: value };
  }
  return { api: "openai-completions", baseUrl: undefined };
}

async function readJsonc(filePath, fallback) {
  try {
    await access(filePath, constants.R_OK);
  } catch {
    return structuredClone(fallback);
  }
  const text = await readFile(filePath, "utf8");
  return JSON.parse(stripJsonComments(text));
}

async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, filePath);
}

async function ensureDirectory(directory) {
  await mkdir(directory, { recursive: true });
}

function stripJsonComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function jsonEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
