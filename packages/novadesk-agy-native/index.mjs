// novadesk loads this module in its plugin host (Bun). It serves no provider: it keeps
// the plugin's local Cloud Code endpoint running, and Antigravity pointed at it (a
// shell profile block on macOS and Linux, the user's environment on Windows), in step
// with the agent row agent.js adds. Only the plugin function is exported here, as
// novadesk calls every function an entry exports.
import { startSupervisor } from './lib/supervisor.mjs'

export const AgyNativePlugin = async (input, options) => {
  const log = (level, message) => {
    try {
      Promise.resolve(input?.client?.app?.log?.({ body: { service: 'agy-native', level, message } })).catch(() => {})
    } catch {}
  }
  try {
    startSupervisor({ options: options || {}, log })
  } catch (error) {
    log('error', `could not start: ${error?.message || error}`)
  }
  return {}
}
