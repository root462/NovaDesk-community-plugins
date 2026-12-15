// zycode (https://github.com/zy1233/pi-python) reads its model from the
// [model] table of agent.toml, and its keys from local.env, in its home:
// ~/.zycode from zycode 1.3.0, ~/.pi-python before it and on an install
// not yet moved, or $ZYCODE_HOME / $PI_HOME. novadesk cannot edit TOML and
// writes one fixed file, so novadesk writes the three values to a file of
// this plugin's own, and index.mjs puts them into the home zycode uses
// (see bridge.mjs).
export const agent = {
  id: "zycode",
  name: "zycode",
  bin: "zypi",
  // zycode's default home from 1.3.0; only read, to see that it is there
  dir: "~/.zycode",
  config: "~/.config/novadesk-zycode/connection.env",
  model: "NOVADESK_ZYCODE_MODEL",
  notice: "zycode reads its settings when it starts: restart it to use the new model.",
}

export function connect({ gateway }) {
  return {
    NOVADESK_ZYCODE_API_KEY: gateway.key,
    NOVADESK_ZYCODE_BASE_URL: gateway.v1,
  }
}
