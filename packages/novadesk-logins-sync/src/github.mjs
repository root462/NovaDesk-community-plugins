// A tiny GitHub Contents API client: enough to read and write two small files
// in one repository, with the conditional write that makes a concurrent push
// fail instead of silently overwriting another machine's backup.
//
// Deliberately dependency-free: Bun has fetch, and the plugin host forbids
// install scripts. No node_modules here.
//
// Every call takes an injected `fetcher` (defaults to global fetch) so tests
// can drive it without a network.

const API = "https://api.github.com"
const API_VERSION = "2022-11-28"
const TIMEOUT_MS = 20_000

export class GitHubError extends Error {
  constructor(message, { status = 0, code = "" } = {}) {
    super(message)
    this.name = "GitHubError"
    this.status = status
    this.code = code
  }
}

function headers(token) {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": API_VERSION,
    "user-agent": "novadesk-logins-sync/0.1.0",
  }
}

function encodePath(path) {
  return String(path)
    .split("/")
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join("/")
}

async function call(fetcher, token, url, init = {}) {
  let res
  try {
    res = await fetcher(url, {
      ...init,
      headers: { ...headers(token), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    throw new GitHubError(`cannot reach api.github.com: ${e?.message ?? e}`, { code: "network" })
  }
  return res
}

async function errorOf(res) {
  let detail = ""
  try {
    const body = await res.json()
    detail = body?.message ?? ""
  } catch {}
  const hint = res.status === 401 ? " token 无效或已过期" : res.status === 403 ? " 权限不足或触发了限流" : ""
  return new GitHubError(`GitHub answered ${res.status}${detail ? `: ${detail}` : ""}${hint}`, {
    status: res.status,
    code: res.status === 401 ? "bad-token" : res.status === 403 ? "forbidden" : res.status === 404 ? "not-found" : "http",
  })
}

// readFile -> { text, sha } or null when the file does not exist.
export async function readFile({ token, repo, branch, path, fetcher = fetch }) {
  const url = `${API}/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`
  const res = await call(fetcher, token, url, { method: "GET" })
  if (res.status === 404) return null
  if (!res.ok) throw await errorOf(res)
  const body = await res.json()
  if (!body || typeof body.content !== "string") return null
  const text = Buffer.from(body.content, body.encoding === "base64" ? "base64" : "utf8").toString("utf8")
  return { text, sha: String(body.sha ?? "") }
}

// writeFile writes `text`; with `sha` it is a conditional write — GitHub
// answers 409 when the file changed since that sha was read.
export async function writeFile({ token, repo, branch, path, text, sha, message, fetcher = fetch }) {
  const url = `${API}/repos/${repo}/contents/${encodePath(path)}`
  const body = {
    message: message || `logins-sync: ${path}`,
    content: Buffer.from(text, "utf8").toString("base64"),
    branch,
    ...(sha ? { sha } : {}),
  }
  const res = await call(fetcher, token, url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (res.status === 409 || res.status === 422) {
    throw new GitHubError("远端在这期间被改过（条件写入失败），请重新分析", { status: res.status, code: "conflict" })
  }
  if (!res.ok) throw await errorOf(res)
  const out = await res.json()
  return { sha: String(out?.content?.sha ?? "") }
}

// checkRepo fails early with a clear message when the repository is not
// readable (wrong name, no permission, private repo without the right token).
export async function checkRepo({ token, repo, branch, fetcher = fetch }) {
  const url = `${API}/repos/${repo}/branches/${encodeURIComponent(branch)}`
  const res = await call(fetcher, token, url, { method: "GET" })
  if (res.ok) return true
  if (res.status === 404) {
    // A missing branch and a missing repo look the same; ask the repo itself.
    const r2 = await call(fetcher, token, `${API}/repos/${repo}`, { method: "GET" })
    if (!r2.ok) throw await errorOf(r2)
    throw new GitHubError(`分支 ${branch} 不存在`, { status: 404, code: "no-branch" })
  }
  throw await errorOf(res)
}
