import { createDiaProviderHooks } from "./src/provider.mjs"

/**
 * NovaDesk / OpenCode provider plugin entrypoint.
 * Only function exports are exposed here so OpenCode 1.x and NovaDesk can load the entry cleanly
 * without eagerly importing legacy desktop UI automation modules.
 */
export const DiaBridgePlugin = async (input = {}, options = {}) => {
  return createDiaProviderHooks(input, options)
}
