import { readFileSync } from "node:fs"

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const providers = manifest.novadesk?.providers
const providerKey = providers && typeof providers === "object" ? Object.keys(providers)[0] : ""
if (!providerKey) throw new Error("package.json 缺少 novadesk.providers，插件无法启动")

export const provider = providers[providerKey]

function requiredText(value, name) {
  const text = String(value ?? "").trim()
  if (!text) throw new Error(`package.json novadesk.providers.${providerKey}.${name} 不能为空，插件无法启动`)
  return text
}

export const SERVER = requiredText(provider.api, "api").replace(/\/+$/, "")

export function providerId() {
  return requiredText(provider.id, "id")
}
