import { readFileSync } from "node:fs"

export const MANIFEST = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))

export const PROVIDER_IDS = Object.keys(MANIFEST.novadesk.providers)

export const PROVIDER_ID = PROVIDER_IDS[0]

export const PROVIDER_META = MANIFEST.novadesk.providers[PROVIDER_ID]

const PLUGIN_ICON = MANIFEST.novadesk.icon

export const PROVIDER_ICON = PROVIDER_META.icon || PLUGIN_ICON

export const PROVIDER_NAME = PROVIDER_META.name

export const GATEWAY_BASE = PROVIDER_META.api

export const SDK = PROVIDER_META.sdk || "@ai-sdk/openai-compatible"

export const WEB_BASE = new URL(PROVIDER_META.website).origin

export const CLIENT_VERSION = PROVIDER_META.clientVersion

export const USER_AGENT = String(PROVIDER_META.userAgent).replaceAll("{version}", CLIENT_VERSION)
