import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { configDir } from "./lib/novadesk.mjs"
import { createRunner } from "./lib/runner.mjs"
import { createService } from "./lib/service.mjs"
import { dataDirFor } from "./lib/store.mjs"

const DEFAULT_PORT = 3461

// declaredPort is the port package.json suggests, or the one every version
// of this plugin has used.
function declaredPort(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    const port = Number(pkg?.novadesk?.options?.port)
    return port > 0 ? Math.round(port) : 0
  } catch {
    return 0
  }
}

// The host calls every function this module exports, so there is exactly
// one: the server the panel's frame is sent to.
export default {
  id: "novadesk-urlpick",
  async server(_input, options) {
    const dir = import.meta.dir
    const log = (message) => console.warn(`[urlpick] ${message}`)
    const declared = declaredPort(dir) || DEFAULT_PORT
    const given = Number(options?.port) > 0 ? Math.round(Number(options.port)) : 0
    const port = given || declared
    const data = dataDirFor(configDir() || tmpdir()) || join(tmpdir(), "novadesk-urlpick")
    const runner = createRunner({ dir: data, pluginDir: dir, log })
    createService({
      port,
      dir,
      dataDir: data,
      runner,
      log,
      // Only the host that holds the port probes and writes: a command's
      // host (novadesk providers…) that finds the port taken only serves.
      onUp: () => runner.start(),
    })
    return {}
  },
}
