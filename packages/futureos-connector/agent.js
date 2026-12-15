// novadesk agent plugin: FutureOS as its own row on novadesk's Agents page, and as the
// one provider FutureOS sends its requests through.
//
// What it does: on connect it writes novadesk's provider into FutureOS's
// models.json — the gateway address and novadesk's whole catalogue as that
// provider's model list, with the model novadesk picked first — so FutureOS both
// uses it and offers every model novadesk serves in its own picker. On disconnect
// novadesk puts the previous values back: the installed state is an inert provider
// (`baseUrl` pointing nowhere, no models), so FutureOS stops using novadesk
// completely and shows none of its models.
//
// Everything lives in that one file because a novadesk plugin may name only one
// config file, and novadesk restores exactly the keys it wrote in it. See slot.js
// for the three states.
//
// novadesk runs this module in moejs inside its own process: no Node, no fs, no
// process.env, no network; it may import only files in this folder, and it may
// write only key paths that already exist in FutureOS's JSON.
import { SETTINGS, PROVIDER, CATALOGUE } from "./slot.js";
import { ICON } from "./icon-data.js";

if (!SETTINGS) {
  throw new Error(
    "FutureOS: not pinned yet — run install.ps1 (Windows) or install.sh (macOS, Linux), " +
      "or `node tools/pin-slot.mjs` in this plugin's folder once (FutureOS quit). " +
      "It writes FutureOS's models.json path and the provider novadesk owns into slot.js. " +
      "Nothing is written until then.",
  );
}

const at = (key) => `providers.${PROVIDER}.${key}`;
// what the provider's model list holds; FutureOS reads models[0] when no default
// model is chosen, which is how the model picked in novadesk takes effect without a
// second file to write
const FIRST = at("models.0.id");

export const agent = {
  id: "futureos",
  name: "FutureOS",
  config: SETTINGS,
  model: FIRST,
  icon: ICON,
  // FutureOS's own User-Agent, for a call that skips the key novadesk wrote
  ua: ["futureos"],
  // the folder FutureOS keeps its agent state in, worked out from the file path
  // the pin tool wrote: novadesk uses dir only to tell whether the app is installed
  dir: dirOf(SETTINGS),
  notice:
    "FutureOS reads its model list when it starts: quit and reopen it, or open a new chat.",
};

// connect is called with the model novadesk picked. What it returns is written into
// models.json; novadesk keeps what each key held before and puts it back on
// disconnect — the installed, inert values.
export function connect({ gateway, model }) {
  const picked = (model && model.id) || "";
  const entry = (m) => ({
    id: m.id,
    name: nameOf(m),
    modalities: m.images === false ? ["text"] : ["text", "image"],
    contextWindow: m.context > 0 ? m.context : 128000,
    maxTokens: m.output > 0 ? m.output : 16384,
    reasoning: Boolean(m.reasoning),
  });

  const first = picked ? [entry({ ...(model || {}), id: picked })] : [];
  const rest = CATALOGUE.filter((m) => m.id && m.id !== picked).map(entry);

  return {
    [at("baseUrl")]: gateway.v1,
    [at("api")]: "openai-completions",
    [at("models")]: [...first, ...rest],
  };
}

// A novadesk model id is "<channel>/<model>": the same model arrives through several
// channels, and FutureOS's picker shows the provider name on every row, so the
// channel has to be part of the name. It goes first because the picker truncates
// long names, and it must stay printable ASCII — FutureOS refuses a "·" or Chinese
// with "provider model name is invalid or too long".
function nameOf(m) {
  const id = String(m.id || "");
  const cut = id.indexOf("/");
  const channel = cut > 0 ? id.slice(0, cut) : "";
  const label = String(m.name || m.label || (cut > 0 ? id.slice(cut + 1) : id));
  const ascii = label.replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();
  const full = channel ? `${channel}: ${ascii || id}` : ascii || id;
  return full.length > 60 ? `${full.slice(0, 60).trim()}...` : full;
}

// dirOf is the folder a file sits in, in the spelling novadesk expands (~ and
// $VAR); Windows paths are given as they are.
function dirOf(file) {
  const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return cut > 0 ? file.slice(0, cut) : file;
}
