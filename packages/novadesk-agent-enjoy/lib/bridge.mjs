// Translating what NovaDesk gives the plugin into what Enjoy reads.
//
// NovaDesk writes a bridge file: the gateway's address and key, and the models
// it offers. This module turns that into the two rows of Enjoy's
// `user_settings` table that carry its LLM configuration.
//
// It is a pure function: it reads the bridge and Enjoy's current settings,
// and returns what should be written. Nothing here touches the disk or a
// database, so it can be tested on its own.

import { ENGINE_MODEL_KEYS, isRecord } from './constants.mjs';

/** The model ids NovaDesk offers, in NovaDesk's order, without duplicates. */
export function modelIds(bridge) {
  if (!isRecord(bridge) || !Array.isArray(bridge.models)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of bridge.models) {
    const id = isRecord(entry) && typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Is the bridge written by NovaDesk, i.e. is Enjoy wired to it?
 *
 * NovaDesk puts the gateway's key in the file, and takes it out again when the
 * agent is disconnected. So the key being there is what says "connected".
 */
export function isConnected(bridge) {
  if (!isRecord(bridge)) return false;
  const provider = isRecord(bridge.provider) ? bridge.provider : {};
  const key = typeof provider.key === 'string' ? provider.key.trim() : '';
  return key.length > 0;
}

/**
 * The `openai` row: what Enjoy's OpenAI-compatible provider needs.
 *
 * Enjoy reads `models` as a comma-separated string and splits it to fill its
 * model picker, so the ids go in joined by commas.
 */
export function openaiSetting(bridge) {
  const provider = isRecord(bridge.provider) ? bridge.provider : {};
  const baseUrl = typeof provider.baseUrl === 'string' ? provider.baseUrl.trim() : '';
  const key = typeof provider.key === 'string' ? provider.key.trim() : '';
  return {
    key,
    baseUrl,
    models: modelIds(bridge).join(','),
  };
}

/**
 * The `gpt_engine` row: which provider is the default, and which model each
 * of its jobs uses.
 *
 * Every model named here must be one Enjoy can ask for. A job whose model is
 * not in NovaDesk's list (the user's own gpt-4o, say) is moved to the default
 * the user had chosen when it is one of NovaDesk's, and to the first model
 * otherwise, because leaving it would send a model the gateway does not have.
 */
export function gptEngineSetting(bridge, current) {
  const ids = modelIds(bridge);
  const previous = isRecord(current) && isRecord(current.models) ? current.models : {};
  const chosen = typeof previous.default === 'string' ? previous.default.trim() : '';
  const fallback = chosen && ids.includes(chosen) ? chosen : ids[0] || '';

  const models = {};
  for (const key of ENGINE_MODEL_KEYS) {
    const wanted = typeof previous[key] === 'string' ? previous[key].trim() : '';
    models[key] = wanted && ids.includes(wanted) ? wanted : fallback;
  }

  return { name: 'openai', models };
}

/**
 * What should be written into Enjoy's user_settings, given the bridge file
 * and Enjoy's current settings.
 *
 * @param {unknown} bridge the bridge file NovaDesk wrote
 * @param {{openai?: unknown, gpt_engine?: unknown}} current Enjoy's rows
 * @returns {{openai: object, gpt_engine: object}}
 */
export function translate(bridge, current = {}) {
  return {
    openai: openaiSetting(bridge),
    gpt_engine: gptEngineSetting(bridge, current.gpt_engine),
  };
}
