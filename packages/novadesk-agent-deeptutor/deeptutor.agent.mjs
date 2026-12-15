// DeepTutor agent plugin for NovaDesk.
//
// Runs in NovaDesk's moejs runtime: pure ECMAScript only. No Node APIs, no fs,
// no fetch, no process.env, no timers. Everything this file can do is declare
// an agent and compute the keys NovaDesk should write into DeepTutor's config.
//
// What it writes: the live LLM route of DeepTutor, i.e. the `services.llm`
// section of `<home>/data/user/settings/model_catalog.json`, reached through
// the `~/.config/novadesk/deeptutor-home` link that index.mjs maintains.
// (`setup.json` is only the input file for `deeptutor config apply`; editing it
// has no effect on a running DeepTutor — see docs/deeptutor-config.md.)
//
// Every model NovaDesk offers this agent is written into one profile, so
// DeepTutor's own model picker lists them all and the user can switch between
// them inside DeepTutor without going back to NovaDesk.

const PROFILE_ID = 'llm-profile-novadesk';
const PROFILE_NAME = 'NovaDesk';

// DeepTutor's own app icon, embedded as a data URL so the Agent row carries the
// real mark without the plugin hosting or fetching anything at runtime.
const ICON =
  'data:image/png;base64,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';

function trimBase(url) {
  return String(url == null ? '' : url).replace(/\/+$/, '');
}

// Preserve valid IDs verbatim, but reject missing and whitespace-only IDs.
function usableModelId(candidate) {
  if (!candidate || candidate.id == null) return '';
  const id = String(candidate.id);
  return id.trim() ? id : '';
}

function makeModelEntry(candidate, id) {
  const entry = {
    id,
    name: (candidate && candidate.name) || id,
    model: id,
  };

  // NovaDesk reports 0 for "unknown"; writing that would tell DeepTutor the
  // model has no context at all, so only positive whole numbers are carried.
  const context = candidate && candidate.context;
  if (
    typeof context === 'number' &&
    Number.isFinite(context) &&
    Number.isInteger(context) &&
    context > 0
  ) {
    entry.context_window = context;
  }

  return entry;
}

export const agent = {
  id: 'deeptutor',
  name: 'DeepTutor',
  icon: ICON,
  // A link the plugin host (index.mjs) points at the real DeepTutor home:
  // $DEEPTUTOR_HOME for the CLI, or Open DeepTutor's data folder for the
  // desktop app. It exists only when DeepTutor does, which is how NovaDesk
  // decides the agent is installed; NovaDesk writes through it.
  dir: '~/.config/novadesk/deeptutor-home',
  config: '~/.config/novadesk/deeptutor-home/data/user/settings/model_catalog.json',
  format: 'json',
  // Dotted path inside model_catalog.json that holds the selected model id.
  model: 'services.llm.active_model_id',
  notice:
    'DeepTutor resolves its LLM route when a chat starts: start a new chat (or restart Open DeepTutor / `deeptutor serve`) to use the new model.',
  library: {
    // NovaDesk writes the Library's MCP picks here in Claude's object shape.
    // index.mjs translates the bridge into DeepTutor's `servers` object.
    // The file is NovaDesk-owned, not a DeepTutor config file.
    mcp: '~/.config/novadesk/deeptutor-mcp-bridge.json',
    mcpFormat: 'claude',
  },
};

/**
 * Called by NovaDesk whenever a model is picked for this agent.
 *
 * @param {object} input
 * @param {{url:string, v1:string, key:string}} input.gateway
 * @param {{id:string, name?:string, context?:number, ...}} input.model
 * @param {Array<object>} [input.models] every model NovaDesk offers this agent
 * @param {object} input.agent  `{ id, config }`
 * @returns {Record<string, unknown>} key-path -> value pairs to merge in place
 */
export function connect({ gateway, model, models }) {
  const modelId = usableModelId(model);
  if (!modelId) throw new Error('DeepTutor: no model id was given');
  if (!gateway || !gateway.url) throw new Error('DeepTutor: novadesk gateway is missing');

  const base = trimBase(gateway.url);
  const candidates = Array.isArray(models) && models.length > 0 ? models : [model];
  const entries = [];
  const seen = new Set();

  // Preserve input order and the first entry for each ID.
  for (const candidate of candidates) {
    const id = usableModelId(candidate);
    if (!id || seen.has(id)) continue;

    seen.add(id);
    entries.push(makeModelEntry(candidate, id));
  }

  // Normally NovaDesk includes the picked model in `models`. Append it if an
  // incomplete or malformed catalog did not, ensuring the active route exists.
  if (!seen.has(modelId)) {
    entries.push(makeModelEntry(model, modelId));
  }

  return {
    // `profiles` is a JSON array, i.e. a leaf as far as NovaDesk's key-path merge
    // is concerned: the whole array is written. NovaDesk backs up the previous
    // array and puts it back when the agent is disconnected or switched back to
    // its own model, so the user's own profiles survive a round trip.
    'services.llm.profiles': [
      {
        id: PROFILE_ID,
        name: PROFILE_NAME,
        binding: 'custom',
        base_url: base,
        api_key: gateway.key,
        api_version: '',
        extra_headers: {},
        models: entries,
        api_format: 'openai_chat',
        wire_api: 'chat_completions',
      },
    ],
    'services.llm.active_profile_id': PROFILE_ID,
    'services.llm.active_model_id': modelId,
  };
}

export default { agent, connect };
