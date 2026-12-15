import { readFileSync } from "node:fs"
import { createRequire } from "node:module"

import {
  BASE,
  ICON,
  MODEL_ID,
  PROVIDER,
  PROVIDER_NAME,
  SDK,
  clientHeaders,
  modelsForConfig,
  stripModelPrefix,
} from "./src/provider.mjs"
import { requestDeviceCode, waitForDeviceToken } from "./src/device.mjs"
import { importLocalToken } from "./src/local.mjs"
import { getSession, successOf, tokenOf, normalizeSecret, looksLikeToken } from "./src/session.mjs"
import { readUsage } from "./src/credits.mjs"
import { AgentOneError, CODES, errorResponse, upstreamMessage } from "./src/errors.mjs"
import { errorText } from "./src/http.mjs"

const VERSION = createRequire(import.meta.url)("./package.json").version

export const AgentOneAuthPlugin = async (_ctx = {}, options = {}) => {
  const fetchImpl = typeof options?.fetch === "function" ? options.fetch : globalThis.fetch
  const localDeps = {
    platform: options?.platform ?? process.platform,
    ...(typeof options?.run === "function" ? { run: options.run } : {}),
    ...(typeof options?.home === "string" ? { home: options.home } : {}),
  }
  const sleepOpt = typeof options?.sleep === "function" ? { sleep: options.sleep } : {}

  const complete = async (rawToken) => {
    const token = normalizeSecret(rawToken)
    if (!looksLikeToken(token)) {
      throw new AgentOneError(CODES.BAD_TOKEN, "token 形状不对（AgentOne 的 session token 是 32 位字符）")
    }
    const session = await getSession(token, { fetchImpl })
    if (!session.ok) {
      if (session.reason === CODES.UNAUTHORIZED) {
        throw new AgentOneError(CODES.UNAUTHORIZED, "这个 token 已经失效：请在 AgentOne 里重新登录一次")
      }
      throw new AgentOneError(CODES.UPSTREAM, `校验 token 失败：HTTP ${session.status}`)
    }
    return successOf(token, session.session, session.user)
  }

  const guard = (fn) => async (...args) => {
    try {
      return await fn(...args)
    } catch (error) {
      return { type: "failed", error: errorText(error) || "登录失败" }
    }
  }

  const relay = async (input, init = {}) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "")
    const isChat = /\/chat\/completions(\?|$)/.test(url)
    let body = init.body ?? null

    if (isChat && body != null) {
      const text =
        typeof body === "string"
          ? body
          : body instanceof Uint8Array
            ? new TextDecoder().decode(body)
            : body instanceof ArrayBuffer
              ? new TextDecoder().decode(new Uint8Array(body))
              : ""
      if (text) {
        let payload = null
        try {
          payload = JSON.parse(text)
        } catch {
          payload = null
        }
        if (payload && typeof payload === "object" && typeof payload.model === "string") {
          const wanted = stripModelPrefix(payload.model)
          if (wanted && wanted !== MODEL_ID) {
            return errorResponse(
              "model_not_found",
              `AgentOne 只有 ${MODEL_ID} 一个模型（收到 ${payload.model}）：它在服务端自动路由到上游模型`,
              404
            )
          }
          payload.model = MODEL_ID
          body = JSON.stringify(payload)
        }
      }
    }

    const headers = new Headers(init.headers ?? undefined)
    const res = await fetchImpl(url, { ...init, body, headers })

    if (res.status === 400) {
      const type = String(res.headers.get("content-type") ?? "")
      if (type.includes("json")) {
        const text = await res.text()
        let said = ""
        try {
          said = upstreamMessage(JSON.parse(text))
        } catch {
          said = ""
        }
        if (/model unavailable/i.test(said)) {
          return errorResponse("model_not_found", said || "模型不可用", 404)
        }
        return new Response(text, { status: 400, headers: res.headers })
      }
    }
    return res
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      const PROVIDER_WEBSITE = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).novadesk.providers.agentone.website
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: SDK,
        api: BASE,
        models: modelsForConfig(),
        searches: false,
      }
      cfg.provider[PROVIDER].website ??= PROVIDER_WEBSITE
    },

    auth: {
      provider: PROVIDER,
      icon: ICON,

      methods: [
        {
          type: "oauth",
          label: "浏览器登录",
          async authorize() {
            const flow = await requestDeviceCode({ fetchImpl })
            return {
              url: flow.verificationUriComplete || flow.verificationUri,
              opened: false,
              method: "auto",
              instructions: flow.userCode
                ? `已打开 agent-one.dev 授权页：登录后确认代码 ${flow.userCode}。确认完自动登录，不需要回来粘贴任何东西。`
                : "请在打开的 agent-one.dev 页面确认登录；确认后自动完成。",
              callback: guard(async (_value, { signal } = {}) => {
                const token = await waitForDeviceToken({ ...flow, fetchImpl, signal, ...sleepOpt })
                return complete(token)
              }),
            }
          },
        },

        {
          type: "oauth",
          label: "从本机导入",
          async authorize() {
            const found = await importLocalToken(localDeps)
            return {
              url: "",
              opened: true,
              method: "auto",
              instructions: found.token
                ? `已在本机找到 AgentOne 登录态（${found.source}），正在校验…`
                : "没有找到本机登录态：请先在这台机器的 AgentOne 客户端里登录一次，或改用「浏览器登录」。",
              callback: guard(async () => {
                if (!found.token) {
                  const detail = (found.notes ?? []).filter(Boolean).slice(-2).join("；")
                  throw new AgentOneError(
                    CODES.LOCAL_NOT_FOUND,
                    `本机没有找到 AgentOne 登录态${detail ? `（${detail}）` : ""}`
                  )
                }
                return complete(found.token)
              }),
            }
          },
        },

        {
          type: "api",
          label: "粘贴 token",
          placeholder: "32 位 session token，或 Bearer 后面的那一串",
        },
      ],

      async refresh(auth) {
        const current = tokenOf(auth)
        if (!current) return undefined
        let found
        try {
          found = await importLocalToken(localDeps)
        } catch {
          return undefined
        }
        if (!found.token || found.token === current) return undefined
        const session = await getSession(found.token, { fetchImpl })
        if (!session.ok) return undefined
        const who = successOf(found.token, session.session, session.user)
        if (auth.uid && who.uid && auth.uid !== who.uid) return undefined
        return {
          access: who.access,
          ...(who.expires ? { expires: who.expires } : {}),
          ...(who.accountId ? { accountId: who.accountId } : {}),
          ...(who.uid ? { uid: who.uid } : {}),
        }
      },

      async loader(getAuth) {
        const auth = await getAuth()
        const token = tokenOf(auth)
        return {
          baseURL: BASE,
          apiKey: token || "",
          headers: clientHeaders(VERSION),
          fetch: relay,
        }
      },

      async usage(getAuth) {
        let auth
        try {
          auth = await getAuth()
        } catch {
          return { windows: [], error: "读取登录态失败" }
        }
        return readUsage(tokenOf(auth), { fetchImpl })
      },
    },

    provider: {
      id: PROVIDER,
      async models() {
        return modelsForConfig()
      },
    },
  }
}

export default AgentOneAuthPlugin
