// The package's Bun module: novadesk runs it in its plugin host, beside the agent
// descriptor. The descriptor only says where the catalogue goes; this keeps it
// there. Nothing here listens on a port or starts a process: WorkBuddy talks to
// novadesk's own gateway at the address in ~/.workbuddy/models.json.
import { startSync } from './src/sync.mjs'

const INSTANCE = Symbol.for('novadesk.workbuddy.local.sync.v1')

export default async function WorkBuddyLocalSync(_input, options = {}) {
  if (!globalThis[INSTANCE]) {
    globalThis[INSTANCE] = startSync({
      home: typeof options.home === 'string' ? options.home : undefined,
      intervalMs: Number(options.intervalMs) > 0 ? Number(options.intervalMs) : undefined,
    })
  }
  return {}
}