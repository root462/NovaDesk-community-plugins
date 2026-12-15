import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apiModelId, piModelEntries, toPiModel, toVisibilityModel } from "./pi-models.mjs";

const DEFAULT_OHMYGAME_DIR = path.join(os.homedir(), "Library", "Application Support", "ohmygame");

export function resolveOhMyGamePaths({
  home = os.homedir(),
  dataDir = DEFAULT_OHMYGAME_DIR,
} = {}) {
  const root = expandPath(dataDir, home);
  const piDir = path.join(root, "pi-agent");
  return {
    dataDir: root,
    piDir,
    models: path.join(piDir, "models.json"),
    settings: path.join(piDir, "settings.json"),
    visibility: path.join(root, "model-visibility.json"),
  };
}

export async function readOhMyGameModelConfig(options = {}) {
  const paths = resolveOhMyGamePaths(options);
  return {
    paths,
    models: await readJson(paths.models),
    settings: await readJson(paths.settings),
    visibility: await readJson(paths.visibility),
  };
}

export async function writeOhMyGameModelConfig({
  models,
  settings,
  visibility,
  ...options
}) {
  const paths = resolveOhMyGamePaths(options);
  await mkdir(paths.piDir, { recursive: true });
  if (models !== undefined) await writeJsonAtomic(paths.models, models);
  if (settings !== undefined) await writeJsonAtomic(paths.settings, settings);
  if (visibility !== undefined) await writeJsonAtomic(paths.visibility, visibility);
  return paths;
}

/**
 * Puts NovaDesk's model in the two files OhMyGame reads its models from:
 * pi-agent/models.json (Pi's provider config) and model-visibility.json
 * (OhMyGame's own list of what a custom provider shows).
 */
export async function syncOhMyGameAgent({
  model,
  gateway = {},
  providerName = "novadesk",
  ...options
} = {}) {
  const before = await readOhMyGameModelConfig(options);
  const nextModels = structuredClone(before.models);
  const nextSettings = structuredClone(before.settings);
  const nextVisibility = structuredClone(before.visibility);
  const declared = asProviderObject(nextModels.providers?.[providerName]);
  const baseUrl = gateway.v1 ?? gateway.url ?? declared?.baseUrl;

  // Each entry keeps the key it was listed under when `models` was keyed by the
  // model id, so updating a model rewrites its entry instead of adding a twin.
  const entries = declared ? piModelEntries(declared.models) : [];
  if (model && (declared || baseUrl)) {
    // Pi needs an api and a baseUrl before it will read a custom provider, so
    // one is only started once NovaDesk's address is known.
    if (!declared) {
      nextModels.providers ??= {};
      nextModels.providers[providerName] = { name: providerName, api: "openai-completions", baseUrl, models: [] };
    }
    const provider = nextModels.providers[providerName];
    const id = apiModelId(model);
    const at = entries.findIndex((one) => one.ref === id || one.entry.id === id);
    const known = at >= 0 ? entries[at] : undefined;
    const definition = toPiModel({ ...(known?.entry ?? {}), ...model, id: known?.entry?.id ?? id }, {
      api: provider.api,
      baseUrl,
    });
    if (at >= 0) entries[at] = { ...entries[at], entry: definition };
    else entries.push({ entry: definition, ref: id });

    nextSettings.defaultProvider = providerName;
    nextSettings.defaultModel = definition.id;
    if (Array.isArray(nextSettings.enabledModels) && !nextSettings.enabledModels.includes(definition.id)) {
      nextSettings.enabledModels.push(definition.id);
    }
  }

  const provider = asProviderObject(nextModels.providers?.[providerName]);
  if (provider) {
    // Pi takes `models` as an array; an older write keyed it, which it rejects.
    provider.models = entries.map((one) => one.entry);
    declareCustomProvider(nextVisibility, providerName, provider.models);
  }

  const paths = await writeOhMyGameModelConfig({
    models: !sameJson(nextModels, before.models) ? nextModels : undefined,
    settings: !sameJson(nextSettings, before.settings) ? nextSettings : undefined,
    visibility: !sameJson(nextVisibility, before.visibility) ? nextVisibility : undefined,
    ...options,
  });
  const changed = !sameJson(nextModels, before.models)
    || !sameJson(nextSettings, before.settings)
    || !sameJson(nextVisibility, before.visibility);
  return { changed, paths, model, visibility: nextVisibility };
}

function asProviderObject(provider) {
  return provider && typeof provider === "object" && !Array.isArray(provider) ? provider : undefined;
}

/** OhMyGame only lists a custom provider it has an entry for in model-visibility.json. */
function declareCustomProvider(visibility, providerName, models) {
  visibility.version = 1;
  visibility.hidden ??= {};
  visibility.hidden[providerName] ??= [];
  visibility.customProviders ??= {};
  visibility.customProviders[providerName] = {
    ...asProviderObject(visibility.customProviders[providerName]),
    authentication: "api_key",
    modelConfigurationVersion: 2,
    models: piModelEntries(models).map((one) => toVisibilityModel(one.entry)),
  };
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return {};
  }
}

async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, filePath);
}

function expandPath(value, home) {
  return value.startsWith("~") ? path.join(home, value.slice(1)) : value;
}
