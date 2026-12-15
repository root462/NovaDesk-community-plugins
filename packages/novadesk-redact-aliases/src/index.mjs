// novadesk-redact-aliases — a novadesk page plugin that edits the word
// stand-ins (settings.json's redactAliases) from a page in novadesk's
// window, instead of by hand-editing the file.
//
// The page itself is sandboxed and can touch nothing; the plugin function
// below is its host part, running in novadesk's Bun host outside the
// sandbox. It starts the local service the page talks to (declared as
// novadesk.page.service in package.json), which reads and writes the two
// settings keys the table lives in. The host runs beside settings.json —
// its working directory is novadesk's config folder — so the file is found
// relative to it; NOVADESK_SETTINGS_FILE overrides the path for the odd
// layout where the host was started from elsewhere.
//
// No gateway hooks: masking stays novadesk's own, fail-closed as ever. This
// plugin only changes which stand-ins the table names.

import path from "node:path"
import { startService } from "./service.mjs"

export const DEFAULT_PORT = 3487

export const RedactAliases = async (_input, options) => {
  const port = Number(options?.port) > 0 ? Number(options.port) : DEFAULT_PORT
  const file = process.env.NOVADESK_SETTINGS_FILE || path.join(process.cwd(), "settings.json")
  startService(file, port)
  return {}
}
