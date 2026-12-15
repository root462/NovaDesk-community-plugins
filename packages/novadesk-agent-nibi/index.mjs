// The Bun side of the plugin. NovaDesk's Agents page writes what was picked
// into ~/.nibi/.novadesk-agent.json; this applies it to NIBI's
// provider_config.json.
//
// NIBI re-reads that file every second while it runs (it inherited ZCode's
// hot poll), so what is written shows up in NIBI's model picker without a
// restart — and NIBI saves its own in-memory copy over the file whenever its
// settings change something there, so every tick re-applies against what is
// on disk rather than against the last pick. The pick lives only in novadesk's
// scratch file, and disconnecting in novadesk empties it, so nothing of
// novadesk's stays behind in NIBI's own settings.

import fs from "node:fs"
import { restore, selectionFrom, syncSelection } from "./lib/nibi-config.mjs"
import { files, nibiHome, readJson, writeJson } from "./lib/nibi-files.mjs"

const STARTED = Symbol.for("novadesk.nibi-agent.adapter.v1")
const POLL_MS = 2000

function start(input) {
	if (globalThis[STARTED]) return
	globalThis[STARTED] = true

	const log = (level, message) => {
		try {
			input?.client?.app?.log?.({ body: { service: "nibi-agent", level, message } })?.catch?.(() => {})
		} catch {
			/* Logging must never take the host down. */
		}
	}

	let lastMessage = ""
	const say = (message) => {
		if (message === lastMessage) return
		lastMessage = message
		log("info", message)
	}

	const tick = () => {
		const f = files(nibiHome())
		// no .nibi data root: NIBI has never run here
		if (!fs.existsSync(f.root) && !fs.existsSync(f.config)) return

		const picked = readJson(f.scratch)
		if (!picked.ok && !picked.missing) return // unreadable scratch: leave NIBI alone
		const selection = picked.ok ? selectionFrom(picked.value) : null

		const config = readJson(f.config)
		if (!config.ok && !config.missing) return // unreadable config: never write over it

		if (!selection) {
			// Disconnected, or never wired: put NIBI's file back as it was.
			if (!config.ok) return
			const result = restore(config.value)
			if (result.changed) {
				writeJson(f.config, result.config)
				say("已把 novadesk 从 NIBI 的供应商里拆下，原来的配置没有动。")
			}
			return
		}

		if (config.missing) {
			say("NIBI 还没有 provider_config.json，插件会建一份；先启动一次 NIBI 更稳妥。")
		}
		const result = syncSelection(config.ok ? config.value : undefined, selection)
		if (result.changed) {
			writeJson(f.config, result.config)
			say(`已把 novadesk 的 ${selection.models.length} 个模型写进 NIBI（热加载，无需重启）。`)
		}
	}

	const loop = () => {
		tick()
	}

	loop()
	setInterval(loop, POLL_MS).unref?.()
}

export default async function nibiAgent(input) {
	start(input)
	return {}
}
