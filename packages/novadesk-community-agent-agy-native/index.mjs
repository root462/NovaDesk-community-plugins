// novadesk loads this module in its plugin host (Bun). It serves no provider: it keeps
// the plugin's local Cloud Code endpoint running, and the shell block (macOS/Linux)
// or user CLOUD_CODE_URL environment variable (Windows) in step with the agent row.
// Only the plugin function is exported here, as novadesk calls every function an entry exports.
import { fileURLToPath } from 'node:url'
import { startSupervisor } from './lib/supervisor.mjs'

export const AgyNativePlugin = async (input, options) => {
  const log = (level, message) => {
    try {
      Promise.resolve(input?.client?.app?.log?.({ body: { service: 'agy-native', level, message } })).catch(() => {})
    } catch {}
  }
  try {
    startSupervisor({
      options: options || {},
      log,
      useWinEnv: process.platform === 'win32',
      pluginDir: fileURLToPath(new URL('.', import.meta.url)),
    })
  } catch (error) {
    log('error', `could not start: ${error?.message || error}`)
  }
  return {}
}
