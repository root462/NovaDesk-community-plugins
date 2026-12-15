// Minimal GitHub REST client for one repo: Git Data API commits and tree/blob reads.
import crypto from "node:crypto";
import { redact } from "./config.mjs";

export class GitHubError extends Error {
  constructor(status, message) {
    super(redact(message));
    this.name = "GitHubError";
    this.status = status;
  }
}

/** Git's blob id for a UTF-8 string, so unchanged files are never re-sent. */
export function gitBlobSha(text) {
  const buf = Buffer.from(text, "utf8");
  return crypto.createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createGitHub({ repo, branch = "main", token, apiBase = "https://api.github.com", fetchImpl = fetch, userAgent = "novadesk-fleet-history", maxRetries = 4, retryBaseMs = 1000 }) {
  if (!repo) throw new Error("repo is not set");
  if (!token) throw new Error("GitHub token is missing (credentials.json)");
  const root = `${apiBase.replace(/\/+$/, "")}/repos/${repo}`;

  async function call(method, path, body, { allow = [] } = {}) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${root}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
            "user-agent": userAgent,
            ...(body ? { "content-type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(120000),
        });
      } catch (e) {
        if (attempt < maxRetries) { await sleep(retryBaseMs * 2 ** attempt); continue; }
        throw new GitHubError(0, `GitHub unreachable: ${e && e.message}`);
      }
      if (res.ok || allow.includes(res.status)) {
        const text = await res.text();
        return { status: res.status, data: text ? JSON.parse(text) : null };
      }
      const text = await res.text().catch(() => "");
      const limited = (res.status === 403 || res.status === 429) && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.get("retry-after"));
      if ((limited || res.status >= 500) && attempt < maxRetries) {
        const after = Number(res.headers.get("retry-after"));
        const reset = Number(res.headers.get("x-ratelimit-reset"));
        let wait = retryBaseMs * 2 ** attempt;
        if (Number.isFinite(after) && after > 0) wait = after * 1000;
        else if (limited && Number.isFinite(reset) && reset > 0) wait = Math.max(wait, reset * 1000 - Date.now());
        await sleep(Math.min(wait, 15 * 60 * 1000));
        continue;
      }
      throw new GitHubError(res.status, `GitHub ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    }
  }

  async function head() {
    const ref = await call("GET", `/git/ref/heads/${encodeURIComponent(branch).replace(/%2F/g, "/")}`);
    const commitSha = ref.data.object.sha;
    const commit = await call("GET", `/git/commits/${commitSha}`);
    return { commitSha, treeSha: commit.data.tree.sha };
  }

  /** All blob entries under `prefix/` as Map(path -> sha). Walks subtrees if the recursive list is truncated. */
  async function listBlobs(prefix) {
    const { treeSha } = await head();
    const out = new Map();
    const want = (p) => !prefix || p === prefix || p.startsWith(`${prefix}/`);
    const r = await call("GET", `/git/trees/${treeSha}?recursive=1`);
    if (!r.data.truncated) {
      for (const e of r.data.tree) if (e.type === "blob" && want(e.path)) out.set(e.path, e.sha);
      return out;
    }
    async function walk(sha, base) {
      const t = await call("GET", `/git/trees/${sha}`);
      for (const e of t.data.tree) {
        const p = base ? `${base}/${e.path}` : e.path;
        if (e.type === "blob" && want(p)) out.set(p, e.sha);
        else if (e.type === "tree" && (want(p) || (prefix && prefix.startsWith(`${p}/`)))) await walk(e.sha, p);
      }
    }
    await walk(treeSha, "");
    return out;
  }

  async function readBlob(sha) {
    const r = await call("GET", `/git/blobs/${sha}`);
    return Buffer.from(r.data.content || "", r.data.encoding === "base64" ? "base64" : "utf8").toString("utf8");
  }

  /**
   * One commit writing `files` (Array<{path, content}>) on top of the branch head.
   * Retries from a fresh head when the ref moved (422 not fast-forward / 409).
   */
  async function commitFiles(files, message) {
    if (!files.length) return null;
    const blobs = [];
    for (const f of files) {
      const b = await call("POST", "/git/blobs", { content: Buffer.from(f.content, "utf8").toString("base64"), encoding: "base64" });
      blobs.push({ path: f.path, mode: "100644", type: "blob", sha: b.data.sha });
    }
    for (let attempt = 0; ; attempt++) {
      const h = await head();
      const tree = await call("POST", "/git/trees", { base_tree: h.treeSha, tree: blobs });
      const commit = await call("POST", "/git/commits", { message, tree: tree.data.sha, parents: [h.commitSha] });
      const upd = await call("PATCH", `/git/refs/heads/${branch}`, { sha: commit.data.sha, force: false }, { allow: [409, 422] });
      if (upd.status === 200) return commit.data.sha;
      if (attempt >= 5) throw new GitHubError(upd.status, "branch kept moving; giving up this run");
      await sleep(retryBaseMs * (attempt + 1));
    }
  }

  return { head, listBlobs, readBlob, commitFiles, call };
}
