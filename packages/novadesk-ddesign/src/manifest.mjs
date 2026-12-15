import { readFileSync } from "node:fs"

const packageManifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))

export const pluginManifest = packageManifest.novadesk ?? {}

export function providerManifest(id) {
  const provider = pluginManifest.providers?.[id]
  if (!provider) throw new Error(`package.json 缺少 novadesk.providers.${id}`)
  return provider
}
