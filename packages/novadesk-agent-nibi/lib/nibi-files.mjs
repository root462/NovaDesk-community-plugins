// Where NIBI keeps what this plugin touches, and how the files are read and
// written (atomic, private).

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// nibiHome resolves the two homes the plugin's files live under:
//
// - home: where novadesk expands `~`, so the scratch file it writes (agent.js's
//   config, `~/.nibi/.novadesk-agent.json`) is found. novadesk reads HOME first,
//   on Windows too; os.homedir() alone would miss an overridden HOME.
// - dataBase: where NIBI keeps its provider config root (`.nibi/v2`),
//   `NIBI_DATA_BASE_DIR` first, else the same home (kernel/crates/paths §配置根).
//
// NOVADESK_AGENT_NIBI_ROOT overrides both with one folder, for tests.
export function nibiHome(env = process.env) {
	const override = env.NOVADESK_AGENT_NIBI_ROOT?.trim()
	if (override) {
		return { home: override, dataBase: override }
	}
	const home = env.HOME?.trim() || os.homedir()
	const dataBase = env.NIBI_DATA_BASE_DIR?.trim() || home
	return { home, dataBase }
}

// files are the paths a tick reads and writes, given the homes.
export function files({ home, dataBase }) {
	return {
		// NIBI's data root under its config base: NIBI not having it means
		// NIBI has never run here.
		root: path.join(dataBase, ".nibi"),
		// NIBI's own provider rules — the file this plugin exists to write.
		config: path.join(dataBase, ".nibi", "v2", "provider_config.json"),
		// what novadesk's Agents page writes the pick into (agent.js's config).
		scratch: path.join(home, ".nibi", ".novadesk-agent.json"),
	}
}

// readJson is the file's parsed content: {ok:true,value}, {ok:false,missing}
// when it isn't there (or is empty), {ok:false} when it can't be parsed.
export function readJson(p) {
	let b
	try {
		b = fs.readFileSync(p)
	} catch (e) {
		if (e?.code === "ENOENT") return { ok: false, missing: true }
		return { ok: false }
	}
	if (!b.length) return { ok: false, missing: true }
	try {
		return { ok: true, value: JSON.parse(b.toString("utf8")) }
	} catch {
		return { ok: false }
	}
}

// writeJson puts value at p: written whole, beside itself, then moved into
// place, so a reader (NIBI polls this file every second) never sees a half.
export function writeJson(p, value) {
	fs.mkdirSync(path.dirname(p), { recursive: true })
	const tmp = `${p}.nibi-agent-tmp`
	fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 })
	fs.renameSync(tmp, p)
}
