import { INGRAZZIO_BASE, getDefaultCliVersion } from "./config.mjs"
import { createTokenManager } from "./auth.mjs"
import { httpFetch } from "./http.mjs"

export const CREDITS_SCALE = 100_000

export const LICENSE_CATALOG = Object.freeze({
  AIE: Object.freeze({ code: "AIE", label: "AI Enterprise", fullName: "JetBrains AI Enterprise", paid: true }),
  AIPU: Object.freeze({ code: "AIPU", label: "AI Ultimate", fullName: "JetBrains AI Ultimate", paid: true }),
  AIP: Object.freeze({ code: "AIP", label: "AI Pro", fullName: "JetBrains AI Pro", paid: true }),
  AIF: Object.freeze({ code: "AIF", label: "AI Free", fullName: "JetBrains AI Free", paid: false }),
  GZL: Object.freeze({ code: "GZL", label: "Grazie Lite", fullName: "Grazie Lite (Free)", paid: false }),
  TRIAL: Object.freeze({ code: "TRIAL", label: "Trial", fullName: "JetBrains Trial", paid: true }),
  JUNP: Object.freeze({ code: "JUNP", label: "Junie EAP", fullName: "Junie EAP", paid: true }),
  NONE: Object.freeze({ code: "NONE", label: "No License", fullName: "No Active License", paid: false }),
})

export function lookupLicense(code) {
  const normalized = String(code ?? "").trim().toUpperCase()
  if (normalized && Object.hasOwn(LICENSE_CATALOG, normalized)) {
    return LICENSE_CATALOG[normalized]
  }
  return {
    code: normalized || "NONE",
    label: normalized || "No License",
    fullName: normalized ? `JetBrains ${normalized}` : "No Active License",
    paid: false,
  }
}

export function formatBalance(balanceCredits, balanceUnit = "CREDITS") {
  if (typeof balanceCredits !== "number" || !Number.isFinite(balanceCredits)) return ""
  if (balanceUnit === "USD") return `$${balanceCredits.toFixed(2)} USD`
  return `${balanceCredits.toFixed(2)} credits`
}

export async function fetchAuthStatus(token, { proxy, cliVersion } = {}) {
  const ver = cliVersion ?? getDefaultCliVersion()
  const baseHeaders = {
    Authorization: `Bearer ${token}`,
    "X-Keep-Path": "true",
    "Grazie-Agent": ver.grazieAgent,
    "X-Client-Feature-Id": "junie",
    "User-Agent": ver.userAgent,
    Accept: "application/json",
  }
  const headers = {
    ...baseHeaders,
    "X-Accept-Release-License": "true",
    "X-Accept-EAP-License": "true",
  }

  const res = await httpFetch(`${INGRAZZIO_BASE}/auth/test`, { method: "GET", headers }, { proxy })
  const text = await res.text()
  if (!res.ok) {
    const err = new Error(`Junie /auth/test failed (${res.status})`)
    err.status = res.status
    err.body = text.slice(0, 200)
    throw err
  }

  let info = JSON.parse(text)
  const rawLicense = String(info?.licenseType ?? "").trim().toUpperCase()
  if (info?.active === false || !rawLicense || rawLicense === "NONE") {
    try {
      const freeHeaders = {
        ...baseHeaders,
        "X-LLM-Model": "openai",
        "X-Forced-License-Free": "2",
        "X-Accept-Release-License": "false",
        "X-Accept-EAP-License": "false",
      }
      const freeRes = await httpFetch(`${INGRAZZIO_BASE}/auth/test`, { method: "GET", headers: freeHeaders }, { proxy })
      if (freeRes.status === 200) {
        const freeInfo = JSON.parse(await freeRes.text())
        const freeLicense = String(freeInfo?.licenseType ?? "").trim().toUpperCase()
        if (freeInfo && freeInfo.active !== false && freeLicense && freeLicense !== "NONE") {
          info = {
            ...freeInfo,
            username: freeInfo.username || info?.username || "",
          }
        }
      }
    } catch {}
  }

  const rawBalance = typeof info?.balanceLeft === "number" ? info.balanceLeft : null
  const balanceUnit = info?.balanceUnit || "CREDITS"
  const balanceCredits =
    rawBalance == null
      ? null
      : balanceUnit === "CREDITS"
        ? Number((rawBalance / CREDITS_SCALE).toFixed(2))
        : Number(rawBalance.toFixed(2))

  const license = lookupLicense(info?.licenseType)
  const balanceDisplay = formatBalance(balanceCredits, balanceUnit)

  return {
    active: info?.active !== false,
    licenseType: license.code,
    licenseLabel: license.label,
    fullName: license.fullName,
    paid: license.paid,
    rawBalance,
    balanceUnit,
    balanceCredits,
    balanceDisplay,
    username: info?.username || "",
  }
}

export function toNovaDeskUsage(status, fallbackUser = "") {
  const user = status.username || fallbackUser || ""
  if (!status.paid && status.active && (status.balanceCredits == null || status.balanceCredits === 0)) {
    return {
      plan: status.licenseLabel,
      user,
      balance: "Free tier (junie-lite)",
      windows: [],
      error: "",
    }
  }
  const unit = status.balanceUnit === "USD" ? "USD" : "credits"
  return {
    plan: status.licenseLabel,
    user,
    balance: status.balanceDisplay,
    windows:
      status.balanceCredits != null
        ? [
            {
              name: `${status.licenseLabel} 余额`,
              balance: status.balanceCredits,
              unit,
              display: status.balanceDisplay,
            },
          ]
        : [],
    error: status.active === false ? "账号没有有效的 JetBrains AI 订阅" : "",
  }
}

export async function usageHook(getAuth, options = {}) {
  const auth = await getAuth().catch(() => null)
  if (!auth || (auth.type !== "oauth" && auth.type !== "api" && !auth.access && !auth.key)) {
    return { error: "尚未登录 Junie", windows: [] }
  }

  const tokenManager =
    options.tokenManager ??
    createTokenManager({
      getAuth: async () => auth,
      proxy: options.proxy,
    })

  const fallbackUser = auth.accountId || auth.email || auth.metadata?.email || ""

  const queryStatus = async (forceRefresh = false) => {
    const token = await tokenManager.getToken({ forceRefresh })
    return fetchAuthStatus(token, { proxy: options.proxy, cliVersion: options.cliVersion })
  }

  try {
    let status
    try {
      status = await queryStatus(false)
    } catch (err) {
      if (err?.status === 401 && auth.refresh) {
        status = await queryStatus(true)
      } else {
        throw err
      }
    }
    return toNovaDeskUsage(status, fallbackUser)
  } catch (err) {
    if (err?.signIn === "expired" || err?.status === 401) {
      return { error: "Junie 登录已失效，请重新登录", windows: [], signIn: "expired" }
    }
    if (err?.status === 403) {
      return { error: "Junie 区域受限或无权访问，请检查代理或账号订阅", windows: [] }
    }
    return { error: `无法读取 Junie 额度：${String(err?.message ?? err).slice(0, 200)}`, windows: [] }
  }
}
