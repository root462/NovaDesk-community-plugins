import { homedir } from "node:os"
import { join } from "node:path"
import { SESSION_HEADER, chat } from "./src/chat.mjs"
import { EXPORT_ACTION, EXPORT_ACTION_ID, exportAccounts } from "./src/export-accounts.mjs"
import { ERROR_TEXT, NuwaxError, errorResponse, sanitizeText, ticketHeader, ticketOf } from "./src/http.mjs"
import { importAccounts, methods } from "./src/login.mjs"
import { SERVER, provider, providerId } from "./src/manifest.mjs"
import { listModels } from "./src/models.mjs"
import { usage as readUsage } from "./src/quota.mjs"

const PROVIDER_ID = providerId()

function pluginAuthPathOf(env) {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "novadesk", "plugin-auth.json")
}

async function readJsonBody(incoming) {
  const text = await incoming.text()
  if (!text.trim()) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : null
  } catch {
    throw new NuwaxError(ERROR_TEXT.invalidRequest, { status: 400, code: "invalid_json" })
  }
}

function unsupportedEndpointResponse(method, pathname) {
  return Response.json(
    { error: { message: `本插件不提供该接口：${method} ${pathname}`, type: "invalid_request_error" } },
    { status: 400 },
  )
}

async function dispatchFetch(incoming, auth) {
  const url = new URL(incoming.url)
  if (!ticketOf(auth)) {
    return errorResponse(new NuwaxError(ERROR_TEXT.signInMissing, { status: 401, signIn: "expired" }))
  }
  if (url.pathname.endsWith("/chat/completions")) {
    return chat({
      auth,
      body: await readJsonBody(incoming),
      sessionId: incoming.headers.get(SESSION_HEADER),
      signal: incoming.signal,
    })
  }
  return unsupportedEndpointResponse(String(incoming.method ?? "POST").toUpperCase(), url.pathname)
}

export function server() {
  const pluginAuthPath = pluginAuthPathOf(process.env)
  const withExportAction = (result) => ({ ...result, actions: [EXPORT_ACTION] })

  const auth = {
    provider: PROVIDER_ID,
    methods: [...methods],
    importFrom: "选择 novadesk 导出的账号 JSON，或粘贴 JWT / ticket=xxx 形式的 Cookie 串",
    importFroms: {
      en: "Choose the accounts JSON novadesk exported, or paste a JWT / ticket cookie string",
      zh: "选择 novadesk 导出的账号 JSON，或粘贴 JWT / ticket=xxx 形式的 Cookie 串",
    },

    async import(texts, { signal } = {}) {
      try {
        return await importAccounts(texts, { signal })
      } catch (error) {
        return [{ type: "failed", error: sanitizeText(error?.message ?? error, 500) }]
      }
    },

    async loader(getAuth) {
      const account = await Promise.resolve().then(() => getAuth()).catch(() => null)
      return {
        baseURL: SERVER,
        apiKey: "",
        headers: ticketHeader(account),
        fetch(input, init = {}) {
          const incoming = input instanceof Request ? input : new Request(input, init)
          return dispatchFetch(incoming, account).catch((error) => {
            if (error?.name === "AbortError") throw error
            return errorResponse(error)
          })
        },
      }
    },

    async usage(getAuth, _provider, usageOptions = {}) {
      const account = await Promise.resolve().then(() => getAuth()).catch(() => null)
      if (!ticketOf(account)) {
        return withExportAction({ error: ERROR_TEXT.signInMissing, windows: [], signIn: "expired" })
      }
      try {
        return withExportAction(await readUsage({ auth: account, signal: usageOptions?.signal }))
      } catch (error) {
        if (error?.signIn === "expired") {
          return withExportAction({ error: ERROR_TEXT.signInExpired, windows: [], signIn: "expired" })
        }
        return withExportAction({ error: sanitizeText(error?.message ?? error), windows: [] })
      }
    },

    async action(_getAuth, _provider, { id } = {}) {
      if (id !== EXPORT_ACTION_ID) return { message: `未知动作：${String(id ?? "")}` }
      try {
        return await exportAccounts({ pluginAuthPath })
      } catch (error) {
        return { message: `导出失败：${sanitizeText(error?.message ?? error, 300)}` }
      }
    },
  }

  return {
    config(cfg) {
      cfg.provider ??= {}
      const existing = cfg.provider[PROVIDER_ID] ?? {}
      cfg.provider[PROVIDER_ID] = {
        ...existing,
        name: existing.name ?? provider.name,
        api: existing.api ?? provider.api,
        website: existing.website || provider.website,
      }
    },

    auth,

    "chat.headers": async (input, output) => {
      const id = input?.model?.providerID ?? input?.provider?.info?.id
      if (id && id !== PROVIDER_ID) return
      const session = String(input?.sessionID ?? "").trim()
      if (session && output?.headers) output.headers[SESSION_HEADER] = session
    },

    provider: {
      id: PROVIDER_ID,
      async models(_provider, { auth: account } = {}) {
        return listModels({ auth: account })
      },
    },
  }
}

export default { id: PROVIDER_ID, server }
