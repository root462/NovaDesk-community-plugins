// In-process mocks: novadesk's usage feed and GitHub's Git Data API (one repo, one branch).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function tmpDir(tag = "mua") {
  return fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), `${tag}-`));
}

/**
 * Feed mock. `log` is an append-only list of {row} / {deleted}. A cursor is the
 * log position; a page returns the latest version of rows changed after it.
 */
export function mockFeed() {
  const log = [];
  let calls = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      calls++;
      const u = new URL(req.url);
      if (u.pathname !== "/v1/novadesk/usage/requests") return new Response("nf", { status: 404 });
      const cur = u.searchParams.get("cursor");
      const start = !cur || cur === "start" ? 0 : Number(cur.slice(1));
      const limit = Number(u.searchParams.get("limit") || 500);
      const comp = u.searchParams.get("computer") || "";
      const keep = (r) => (comp === "this" ? !r.computer : comp ? r.computer === comp : true);
      const rows = [];
      const deleted = [];
      let pos = start;
      while (pos < log.length && rows.length + deleted.length < limit) {
        const e = log[pos++];
        if (e.row && keep(e.row)) rows.push(e.row);
        if (e.deleted) deleted.push(e.deleted);
      }
      return Response.json({ rows, deleted, next_cursor: `c${pos}`, has_more: pos < log.length });
    },
  });
  return {
    base: `http://127.0.0.1:${server.port}`,
    add(...rows) { for (const r of rows) log.push({ row: r }); },
    del(id) { log.push({ deleted: id }); },
    get calls() { return calls; },
    stop() { server.stop(true); },
  };
}

const blobSha = (buf) => crypto.createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
const rnd = () => crypto.randomBytes(20).toString("hex");

/** GitHub mock: flat trees (path -> blob sha); enough for refs, commits, trees, blobs. */
export function mockGitHub({ owner = "acme", repo = "usage", branch = "main", token = "test-token" } = {}) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const counts = {};
  let failNextRefUpdate = 0;
  const t0 = rnd();
  trees.set(t0, new Map());
  const c0 = rnd();
  commits.set(c0, { tree: t0, parents: [], message: "init" });
  let head = c0;
  const root = `/repos/${owner}/${repo}`;

  function count(k) { counts[k] = (counts[k] || 0) + 1; }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      if (req.headers.get("authorization") !== `Bearer ${token}`) return Response.json({ message: "Bad credentials" }, { status: 401 });
      if (!u.pathname.startsWith(root)) return Response.json({ message: "Not Found" }, { status: 404 });
      const p = u.pathname.slice(root.length);
      const body = req.method === "GET" ? null : await req.json();
      let m;
      if (req.method === "GET" && p === `/git/ref/heads/${branch}`) { count("getRef"); return Response.json({ object: { sha: head } }); }
      if (req.method === "GET" && (m = /^\/git\/commits\/(\w+)$/.exec(p))) {
        count("getCommit");
        const c = commits.get(m[1]);
        return c ? Response.json({ sha: m[1], tree: { sha: c.tree } }) : Response.json({}, { status: 404 });
      }
      if (req.method === "GET" && (m = /^\/git\/trees\/(\w+)$/.exec(p))) {
        count("getTree");
        const t = trees.get(m[1]);
        return Response.json({ sha: m[1], truncated: false, tree: [...t].map(([path, sha]) => ({ path, type: "blob", mode: "100644", sha })) });
      }
      if (req.method === "GET" && (m = /^\/git\/blobs\/(\w+)$/.exec(p))) {
        count("getBlob");
        const b = blobs.get(m[1]);
        return Response.json({ sha: m[1], encoding: "base64", content: b.toString("base64") });
      }
      if (req.method === "POST" && p === "/git/blobs") {
        count("postBlob");
        const buf = Buffer.from(body.content, body.encoding === "base64" ? "base64" : "utf8");
        const sha = blobSha(buf);
        blobs.set(sha, buf);
        return Response.json({ sha }, { status: 201 });
      }
      if (req.method === "POST" && p === "/git/trees") {
        count("postTree");
        const t = new Map(trees.get(body.base_tree) || []);
        for (const e of body.tree) t.set(e.path, e.sha);
        const sha = rnd();
        trees.set(sha, t);
        return Response.json({ sha }, { status: 201 });
      }
      if (req.method === "POST" && p === "/git/commits") {
        count("postCommit");
        const sha = rnd();
        commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message });
        return Response.json({ sha }, { status: 201 });
      }
      if (req.method === "PATCH" && p === `/git/refs/heads/${branch}`) {
        count("patchRef");
        const c = commits.get(body.sha);
        if (failNextRefUpdate > 0) {
          failNextRefUpdate--;
          // Someone else pushed in between: move head so the client must rebase.
          const t = trees.get(commits.get(head).tree);
          const other = rnd();
          commits.set(other, { tree: [...trees.entries()].find(([, v]) => v === t)[0], parents: [head], message: "other" });
          head = other;
          return Response.json({ message: "Update is not a fast forward" }, { status: 422 });
        }
        if (!c || c.parents[0] !== head) return Response.json({ message: "Update is not a fast forward" }, { status: 422 });
        head = body.sha;
        return Response.json({ object: { sha: head } });
      }
      return Response.json({ message: `unhandled ${req.method} ${p}` }, { status: 404 });
    },
  });

  return {
    apiBase: `http://127.0.0.1:${server.port}`,
    repo: `${owner}/${repo}`,
    branch,
    token,
    counts,
    resetCounts() { for (const k of Object.keys(counts)) delete counts[k]; },
    failRefUpdates(n) { failNextRefUpdate = n; },
    files() {
      const t = trees.get(commits.get(head).tree);
      return new Map([...t].map(([p, sha]) => [p, blobs.get(sha).toString("utf8")]));
    },
    commitCount() {
      let n = 0;
      for (let c = head; c && commits.get(c).parents.length; c = commits.get(c).parents[0]) n++;
      return n;
    },
    put(pathName, text) {
      const buf = Buffer.from(text, "utf8");
      const sha = blobSha(buf);
      blobs.set(sha, buf);
      const t = new Map(trees.get(commits.get(head).tree));
      t.set(pathName, sha);
      const ts = rnd();
      trees.set(ts, t);
      const cs = rnd();
      commits.set(cs, { tree: ts, parents: [head], message: "put" });
      head = cs;
    },
    stop() { server.stop(true); },
  };
}

let seqN = 0;
/** A usage row like novadesk's (only the fields the plugin reads, plus a few extras). */
export function row({ id, t, computer, via, response_id, rid, model = "claude-test", provider = "anthropic", cost = 0.01, inTok = 100, outTok = 20, seq, status = 200, computerName } = {}) {
  const r = {
    id: id || `u_${crypto.randomBytes(10).toString("hex")}`,
    seq: seq ?? ++seqN,
    t: t || new Date().toISOString(),
    agent: "claude-code",
    provider,
    model,
    in: inTok,
    out: outTok,
    cache_read: 0,
    cache_write: 0,
    cost,
    status,
    response_id: response_id === undefined ? `msg_${crypto.randomBytes(8).toString("hex")}` : response_id,
    extra_field_kept: { nested: true },
  };
  if (rid) r.rid = rid;
  if (computer) r.computer = computer;
  if (computerName) r.computerName = computerName;
  if (via) r.via = via;
  return r;
}
