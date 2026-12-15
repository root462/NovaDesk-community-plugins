// Where an account lives and who it is.
//
// A UT account is a UTxxxxxx path on the service: its OpenAI base
// is https://ai.uniontech.com/UTxxxxxx/v1, one API key each. A deployment
// may sit elsewhere (a proxy, a test server), so a full URL is taken as
// well, and the account is read off it.

export const PROVIDER = "utai"
export const PROVIDER_NAME = "UT 账号平台"
export const ORIGIN = "https://ai.uniontech.com"
export const HOST = "ai.uniontech.com"
// The API is OpenAI's: /chat/completions, /embeddings, ... not the
// Responses-first @ai-sdk/openai.
export const NPM = "@ai-sdk/openai-compatible"
export const ACCOUNT_RE = /^UT[A-Za-z0-9_-]{1,40}$/i

// A UTxxxxxx account, perhaps written as a path ("/UT000001") or as the
// base it is ("UT000001/v1").
const BARE_ACCOUNT = /^\/?(UT[A-Za-z0-9_-]{1,40})(?:\/v1)?\/?$/i

// clip keeps a value sayable in an error: one line, at most max
// characters. It never carries a key: keys are never put in here.
export function clip(value, max = 80) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
  return [...text].slice(0, max).join("")
}

// normalizeAccount reads "UT000001" (either case, with a leading or
// trailing slash, or its "/v1" base) as the account's name.
export function normalizeAccount(raw) {
  const text = String(raw ?? "").trim()
  if (!text) throw new Error("请填写 UT 账号（例如 UT000001）")
  const m = text.match(BARE_ACCOUNT)
  if (!m) throw new Error(`“${clip(text)}” 不是 UT 账号（应形如 UT000001）`)
  return m[1].replace(/^ut/i, "UT")
}

// baseURLFor is the OpenAI base of an account on the service.
export function baseURLFor(account) {
  return `${ORIGIN}/${normalizeAccount(account)}/v1`
}

// normalizeBase reads what a person types into one shape:
//   { account, accountId, baseURL, host, origin, custom }
// account is the UTxxxxxx path segment (or the last path segment of a
// deployment that doesn't use one); accountId names the account in
// novadesk and carries the host when that isn't the service, so two
// deployments' "UT000001" stay two accounts.
export function normalizeBase(raw) {
  const text = String(raw ?? "").trim()
  if (!text) throw new Error("请填写 UT 账号（例如 UT000001）或它的完整地址")

  if (BARE_ACCOUNT.test(text)) {
    const account = normalizeAccount(text)
    return { account, accountId: account, baseURL: baseURLFor(account), host: HOST, origin: ORIGIN, custom: false }
  }

  let url
  try {
    url = new URL(text)
  } catch {
    throw new Error(`“${clip(text)}” 不是 UT 账号，也不是有效的 http(s) 地址`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("地址要以 https:// 或 http:// 开头")
  if (url.username || url.password) throw new Error("地址里不要带用户名或密码，API Key 单独填写")
  if (url.search || url.hash) throw new Error("地址里不要带查询参数或 # 片段")

  let path = url.pathname.replace(/\/+$/, "")
  if (!/\/v1$/i.test(path)) path = `${path}/v1`
  const baseURL = `${url.origin}${path}`

  const segments = path.split("/").filter((s) => s && s.toLowerCase() !== "v1")
  const named = segments.find((s) => ACCOUNT_RE.test(s))
  const account = named ?? segments[segments.length - 1] ?? url.host
  const custom = url.host.toLowerCase() !== HOST
  return {
    account: ACCOUNT_RE.test(account) ? account.replace(/^ut/i, "UT") : account,
    accountId: custom ? `${account}@${url.host}` : account,
    baseURL,
    host: url.host,
    origin: url.origin,
    custom,
  }
}

// baseOfAuth is the base an account's requests go to: what its sign-in
// kept, else the one its account name gives.
export function baseOfAuth(auth) {
  const md = auth?.metadata
  if (md && typeof md.baseURL === "string" && md.baseURL.trim()) return md.baseURL.trim()
  if (md && typeof md.account === "string" && md.account.trim()) {
    try {
      return baseURLFor(md.account)
    } catch {
      return ""
    }
  }
  return ""
}

// accountOfAuth is the name a sign-in was kept under: the account path,
// else the email novadesk keeps a plugin's user as.
export function accountOfAuth(auth) {
  const md = auth?.metadata ?? {}
  for (const key of ["accountId", "account", "email"]) {
    if (typeof md[key] === "string" && md[key].trim()) return md[key].trim()
  }
  return ""
}

// keyOfAuth is the API key a sign-in kept.
export function keyOfAuth(auth) {
  return auth?.type === "api" && typeof auth.key === "string" ? auth.key.trim() : ""
}

// metadataOf is what a sign-in keeps beside its key: flat strings only,
// as novadesk's own sign-ins keep them. email names the account (novadesk
// reads an account's name from accountId, then metadata.email), while
// account keeps the bare UTxxxxxx for the base's derivation.
export function metadataOf(base, record) {
  const yes = Object.entries(record?.endpoints ?? {})
    .filter(([, state]) => state === "yes")
    .map(([key]) => key)
  return {
    account: base.account,
    accountId: base.accountId,
    email: base.accountId,
    baseURL: base.baseURL,
    host: base.host,
    endpoints: yes.join(","),
    models: String(record?.models?.length ?? 0),
    scannedAt: new Date(record?.at ?? Date.now()).toISOString(),
  }
}
