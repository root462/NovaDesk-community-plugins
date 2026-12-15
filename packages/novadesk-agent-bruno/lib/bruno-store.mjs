import fs from 'node:fs';
import {
  NOVADESK_ENDPOINT_ID,
  NOVADESK_ENDPOINT_NAME
} from '../bruno.agent.mjs';
import { uuidv5 } from './uuid.mjs';

export const PROVIDER_ID = `openai-compatible:${NOVADESK_ENDPOINT_ID}`;
const MODEL_ID_MAX = 200;
const LABEL_MAX = 120;
const ENDPOINT_NAME_MAX = 120;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const clone = (value) => structuredClone(value);

function normalizeGatewayUrl(value) {
  let url = String(value ?? '').trim();
  if (!url) return '';
  url = url.replace(/\/+$/, '');
  for (const suffix of ['/chat/completions', '/models']) {
    if (url.endsWith(suffix)) {
      url = url.slice(0, -suffix.length);
      break;
    }
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return url;
  } catch {
    return '';
  }
}

/** Parse NovaDesk's JSON selection. Supports both nested and dotted gateway keys. */
export function parseSelection(raw) {
  if (!isObject(raw)) return null;

  const gateway = isObject(raw.gateway) ? raw.gateway : {};
  const url = normalizeGatewayUrl(gateway.url ?? raw['gateway.url']);
  const key = String(gateway.key ?? raw['gateway.key'] ?? '').trim();
  const rawModels = Array.isArray(raw.models) ? raw.models : [];
  const seen = new Set();
  const models = [];

  for (const item of rawModels) {
    if (!isObject(item)) continue;
    const name = String(item.name ?? item.id ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const label = String(item.label ?? item.name ?? '').trim();
    models.push(label && label !== name ? { name, label } : { name });
  }

  const rawModel = isObject(raw.model) ? raw.model.id : raw.model;
  let active = String(rawModel ?? '').trim();
  if (active && !seen.has(active)) {
    const item = models.find((model) => model.name === active);
    if (!item) models.unshift({ name: active });
    seen.add(active);
  }

  if (!url || models.length === 0) return null;
  if (!active) active = models[0].name;

  return {
    gatewayUrl: url,
    gatewayKey: key,
    model: active,
    models
  };
}

function validModelId(value) {
  const modelId = String(value ?? '').trim();
  return modelId && modelId.length <= MODEL_ID_MAX ? modelId : '';
}

function modelLabel(model, modelId) {
  const label = String(model?.label ?? '').trim() || modelId;
  return label.slice(0, LABEL_MAX);
}

function endpointModels(currentEndpoint) {
  return Array.isArray(currentEndpoint?.models) ? currentEndpoint.models.filter(isObject) : [];
}

/**
 * Build the endpoint while preserving Bruno's internal model ids for models
 * that were already in our endpoint. That keeps model toggles and current
 * selections stable across NovaDesk refreshes.
 */
export function buildEndpoint(selection, currentEndpoint = null, usedModelIds = new Set()) {
  const byExternalId = new Map();
  for (const model of endpointModels(currentEndpoint)) {
    const externalId = String(model.modelId ?? '').trim();
    const internalId = String(model.id ?? '').trim();
    if (externalId && internalId && !byExternalId.has(externalId)) {
      byExternalId.set(externalId, internalId);
    }
  }

  const models = [];
  const warnings = [];
  const localIds = new Set();
  for (const model of selection.models) {
    const modelId = validModelId(model.name);
    if (!modelId) {
      warnings.push(`skipped model with an id longer than ${MODEL_ID_MAX} characters`);
      continue;
    }

    let id = byExternalId.get(modelId);
    if (!id) {
      let attempt = 0;
      do {
        const suffix = attempt === 0 ? '' : `#${attempt + 1}`;
        id = uuidv5(`${NOVADESK_ENDPOINT_ID}\u0000${modelId}${suffix}`);
        attempt += 1;
      } while (usedModelIds.has(id) || localIds.has(id));
    }

    if (localIds.has(id)) continue;
    localIds.add(id);
    models.push({
      id,
      modelId,
      label: modelLabel(model, modelId)
    });
  }

  if (models.length === 0) {
    throw new Error('selection contains no model ids Bruno can store');
  }

  const existingName =
    typeof currentEndpoint?.name === 'string' ? currentEndpoint.name.trim().slice(0, ENDPOINT_NAME_MAX) : '';
  return {
    endpoint: {
      id: NOVADESK_ENDPOINT_ID,
      name: existingName || NOVADESK_ENDPOINT_NAME,
      baseURL: selection.gatewayUrl,
      models
    },
    warnings
  };
}

/** Read and validate Bruno's electron-store preferences file. */
export function readBrunoPreferences(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return {
      ok: false,
      missing: err?.code === 'ENOENT',
      reason: err?.code === 'ENOENT' ? 'preferences.json not found' : err.message
    };
  }

  let store;
  try {
    store = JSON.parse(text);
  } catch (err) {
    return { ok: false, reason: `preferences.json is not valid JSON: ${err.message}` };
  }

  if (!isObject(store) || !isObject(store.preferences)) {
    return {
      ok: false,
      reason: 'preferences.json is missing its top-level preferences object; open Bruno once and retry'
    };
  }

  return { ok: true, store };
}

function allUsedModelIds(endpoints) {
  const used = new Set();
  for (const endpoint of endpoints) {
    for (const model of endpointModels(endpoint)) {
      const id = String(model.id ?? '').trim();
      if (id) used.add(id);
    }
  }
  return used;
}

function initialState(ai, currentEndpoint, currentProvider) {
  const autocomplete = isObject(ai.autocomplete) ? ai.autocomplete : {};
  return {
    version: 1,
    active: true,
    endpointId: NOVADESK_ENDPOINT_ID,
    hadEndpoint: Boolean(currentEndpoint),
    previousEndpoint: currentEndpoint ? clone(currentEndpoint) : null,
    hadProvider: hasOwn(ai.providers ?? {}, PROVIDER_ID),
    previousProvider: hasOwn(ai.providers ?? {}, PROVIDER_ID) ? clone(currentProvider) : null,
    hadAiEnabled: hasOwn(ai, 'enabled'),
    previousAiEnabled: hasOwn(ai, 'enabled') ? clone(ai.enabled) : null,
    hadDefaultModel: hasOwn(ai, 'defaultModel'),
    previousDefaultModel: hasOwn(ai, 'defaultModel') ? clone(ai.defaultModel) : null,
    hadAutocompleteModel: hasOwn(autocomplete, 'model'),
    previousAutocompleteModel: hasOwn(autocomplete, 'model') ? clone(autocomplete.model) : null,
    previousModelToggles: {},
    ownedModelIds: []
  };
}

function normalizeState(state) {
  const next = isObject(state) ? clone(state) : {};
  next.version = 1;
  next.active = true;
  next.endpointId = NOVADESK_ENDPOINT_ID;
  next.previousModelToggles = isObject(next.previousModelToggles) ? next.previousModelToggles : {};
  next.ownedModelIds = Array.isArray(next.ownedModelIds)
    ? next.ownedModelIds.filter((id) => typeof id === 'string' && id)
    : [];
  return next;
}

/**
 * Apply NovaDesk's selection to Bruno's preferences. The returned store is a
 * clone; callers decide whether and how to persist it.
 */
export function applySelectionToPreferences(store, selection, prevState = null) {
  if (!isObject(store) || !isObject(store.preferences)) {
    return { ok: false, reason: 'invalid preferences store' };
  }

  const next = clone(store);
  const ai = isObject(next.preferences.ai) ? next.preferences.ai : {};
  const endpoints = ai.openaiCompatibleEndpoints === undefined ? [] : ai.openaiCompatibleEndpoints;
  if (!Array.isArray(endpoints)) {
    return { ok: false, reason: 'ai.openaiCompatibleEndpoints is not an array' };
  }

  const currentEndpoint =
    endpoints.find((endpoint) => isObject(endpoint) && endpoint.id === NOVADESK_ENDPOINT_ID) ?? null;
  const providers = isObject(ai.providers) ? ai.providers : {};
  const currentProvider = hasOwn(providers, PROVIDER_ID) ? providers[PROVIDER_ID] : null;

  const state = prevState?.active && prevState.version === 1 ? normalizeState(prevState) : initialState(
    ai,
    currentEndpoint,
    currentProvider
  );

  let built;
  try {
    built = buildEndpoint(selection, currentEndpoint, allUsedModelIds(endpoints));
  } catch (err) {
    return { ok: false, reason: err.message };
  }

  const activeModel =
    built.endpoint.models.find((model) => model.modelId === selection.model) ?? built.endpoint.models[0];

  next.preferences.ai = ai;
  ai.enabled = true;
  ai.providers = providers;
  providers[PROVIDER_ID] = {
    ...(isObject(currentProvider) ? currentProvider : {}),
    enabled: true
  };

  if (ai.openaiCompatibleEndpoints === undefined) {
    ai.openaiCompatibleEndpoints = [];
  }
  const endpointIndex = ai.openaiCompatibleEndpoints.findIndex(
    (endpoint) => isObject(endpoint) && endpoint.id === NOVADESK_ENDPOINT_ID
  );
  if (endpointIndex === -1) {
    ai.openaiCompatibleEndpoints.push(built.endpoint);
  } else {
    ai.openaiCompatibleEndpoints[endpointIndex] = built.endpoint;
  }

  ai.defaultModel = activeModel.id;
  if (!isObject(ai.autocomplete)) ai.autocomplete = {};
  ai.autocomplete.model = activeModel.id;

  // A model explicitly disabled earlier would otherwise stay unusable even
  // after NovaDesk selects it.
  if (!isObject(ai.models)) ai.models = {};
  const toggle = ai.models[activeModel.id];
  if (isObject(toggle) && toggle.enabled === false) {
    if (!hasOwn(state.previousModelToggles, activeModel.id)) {
      state.previousModelToggles[activeModel.id] = clone(toggle);
    }
    ai.models[activeModel.id] = { ...toggle, enabled: true };
  }

  state.ownedModelIds = [
    ...new Set([
      ...state.ownedModelIds,
      ...built.endpoint.models.map((model) => model.id)
    ])
  ];

  return {
    ok: true,
    store: next,
    state,
    changed: JSON.stringify(store) !== JSON.stringify(next),
    endpoint: built.endpoint,
    activeModel,
    modelCount: built.endpoint.models.length,
    warnings: built.warnings
  };
}

function remainingModelIds(endpoints) {
  const ids = new Set();
  for (const endpoint of endpoints) {
    for (const model of endpointModels(endpoint)) {
      const id = String(model.id ?? '').trim();
      if (id) ids.add(id);
    }
  }
  return ids;
}

/** Remove our endpoint and restore only the values recorded in the snapshot. */
export function restorePreferences(store, state) {
  if (!isObject(store) || !isObject(store.preferences)) {
    return { ok: false, reason: 'invalid preferences store' };
  }
  if (!state || state.active !== true || state.version !== 1) {
    return { ok: false, reason: 'invalid plugin state' };
  }

  const next = clone(store);
  const ai = isObject(next.preferences.ai) ? next.preferences.ai : {};
  const endpoints = Array.isArray(ai.openaiCompatibleEndpoints)
    ? ai.openaiCompatibleEndpoints
    : [];

  const ownedIds = new Set(
    Array.isArray(state.ownedModelIds) ? state.ownedModelIds.filter((id) => typeof id === 'string') : []
  );
  const currentEndpointIndex = endpoints.findIndex(
    (endpoint) => isObject(endpoint) && endpoint.id === NOVADESK_ENDPOINT_ID
  );
  if (currentEndpointIndex !== -1) {
    for (const model of endpointModels(endpoints[currentEndpointIndex])) {
      if (typeof model.id === 'string') ownedIds.add(model.id);
    }

    if (isObject(state.previousEndpoint)) {
      endpoints[currentEndpointIndex] = clone(state.previousEndpoint);
    } else {
      endpoints.splice(currentEndpointIndex, 1);
    }
  }
  ai.openaiCompatibleEndpoints = endpoints;

  const providers = isObject(ai.providers) ? ai.providers : {};
  if (hasOwn(providers, PROVIDER_ID)) {
    if (state.hadProvider && isObject(state.previousProvider)) {
      providers[PROVIDER_ID] = clone(state.previousProvider);
    } else {
      delete providers[PROVIDER_ID];
    }
  }
  if (Object.keys(providers).length > 0 || ai.providers !== undefined) {
    ai.providers = providers;
  }

  if (ownedIds.has(ai.defaultModel)) {
    if (state.hadDefaultModel) {
      ai.defaultModel = clone(state.previousDefaultModel);
    } else {
      delete ai.defaultModel;
    }
  }

  if (isObject(ai.autocomplete) && ownedIds.has(ai.autocomplete.model)) {
    if (state.hadAutocompleteModel) {
      ai.autocomplete.model = clone(state.previousAutocompleteModel);
    } else {
      delete ai.autocomplete.model;
    }
  }

  if (ai.enabled === true && state.previousAiEnabled !== true) {
    if (state.hadAiEnabled) {
      ai.enabled = clone(state.previousAiEnabled);
    } else {
      delete ai.enabled;
    }
  }

  const remainingIds = remainingModelIds(endpoints);
  if (isObject(ai.models)) {
    for (const [id, previous] of Object.entries(
      isObject(state.previousModelToggles) ? state.previousModelToggles : {}
    )) {
      if (!remainingIds.has(id)) continue;
      if (isObject(ai.models[id]) && ai.models[id].enabled === true) {
        if (isObject(previous)) ai.models[id] = clone(previous);
        else delete ai.models[id];
      }
    }

    for (const id of ownedIds) {
      if (!remainingIds.has(id)) delete ai.models[id];
    }
  }

  return {
    ok: true,
    store: next,
    changed: JSON.stringify(store) !== JSON.stringify(next)
  };
}

/** Read-only summary used by tools/doctor.mjs. */
export function inspectBrunoPreferences(store) {
  if (!isObject(store) || !isObject(store.preferences)) {
    return { ok: false, reason: 'invalid preferences store' };
  }
  const ai = isObject(store.preferences.ai) ? store.preferences.ai : null;
  if (!ai) {
    return {
      ok: true,
      aiEnabled: false,
      endpointCount: 0,
      novadeskInstalled: false,
      novadeskModelCount: 0,
      novadeskModel: null,
      defaultModel: null
    };
  }

  const endpoints = Array.isArray(ai.openaiCompatibleEndpoints) ? ai.openaiCompatibleEndpoints : [];
  const novadesk = endpoints.find((endpoint) => isObject(endpoint) && endpoint.id === NOVADESK_ENDPOINT_ID) ?? null;
  const models = endpointModels(novadesk);
  const defaultModel = models.find((model) => model.id === ai.defaultModel) ?? null;

  return {
    ok: true,
    aiEnabled: Boolean(ai.enabled),
    endpointCount: endpoints.length,
    novadeskInstalled: Boolean(novadesk),
    novadeskBaseURL: novadesk?.baseURL ?? null,
    novadeskModelCount: models.length,
    novadeskModel: defaultModel?.modelId ?? null,
    novadeskLabel: defaultModel?.label ?? null,
    defaultModel: ai.defaultModel ?? null,
    providerEnabled: Boolean(ai.providers?.[PROVIDER_ID]?.enabled)
  };
}

