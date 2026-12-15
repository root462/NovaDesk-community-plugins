import { createTools } from "./src/tools.mjs"

/**
 * NovaDesk tools plugin. One async function, no default export.
 * @param {object} input
 * @param {object} [options]
 */
export async function NovaDeskOpenCodeGoImage(input, options) {
  return { tool: createTools(input, options) }
}
