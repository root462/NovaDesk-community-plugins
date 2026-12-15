// 本地 HTTP 服务（127.0.0.1）：GET /state、GET /pending/<分组>、POST /plan（只出方案）、POST /apply（写回待确认的方案）、
// POST /undo、PUT /settings，外加 GET / 的界面页（内嵌令牌，界面脚本和样式在 GET /ui.js、GET /ui.css）和 GET /hello。
// 来源守卫在 startService 的请求入口：Host 必须是本服务自己的（127.0.0.1:<端口> 或 localhost:<端口>，挡 DNS 重绑定，
// 缺失也不行）；Origin 只放行 无 / null（novadesk 沙箱 frame）/ 本服务自己的，外域一律 403，带令牌也 403。
// CORS 只回显放行的 Origin（null→null，自己→原样，无 Origin 不发），带 vary: Origin；OPTIONS 预检放行 authorization、content-type。
// 带令牌的 GET / 只回给导航（无 Origin 头的请求），带 Origin 一律 403——外域拿不到令牌；
// GET /state、/settings、/pending/* 和写操作都要 authorization: Bearer <令牌>，GET /hello、/ui.js、/ui.css 公开。
// deps 全部注入，单测用端口 0 + 假件；路由逻辑在 handle 里，不依赖 server 对象，独立可测。
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const CORS_HEADERS = {
  "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
}

const json = (status, body) => ({ status, type: "application/json; charset=utf-8", body: JSON.stringify(body) })

// novadesk groups 文本 → [{name, id}]：只认带 group/<id> 记号的行，名字是记号前按 2+ 空格隔开的段。
// removed:、found groups are off 等状态行没有这个记号，自然跳过。
export const parseGroups = (text) => {
  const out = []
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = line.match(/^\s*(.+?)\s{2,}group\/([^\s，,;"']+)/)
    if (m) out.push({ name: m[1].trim(), id: m[2] })
  }
  return out
}

// 界面静态文件：只从 ui/ 目录取，resolve 后必须还在 ui/ 里（防路径穿越）；取不到回 null 落 404。
const UI_DIR = resolve(fileURLToPath(new URL("../ui", import.meta.url)))
const UI_MIME = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" }
const uiAsset = async (pathname) => {
  try {
    const rel = pathname.startsWith("/ui/") ? pathname.slice(4) : pathname.slice(1)
    const file = resolve(UI_DIR, decodeURIComponent(rel))
    if (!file.startsWith(UI_DIR + sep)) return null
    return { status: 200, type: UI_MIME[extname(file)] ?? "application/octet-stream", body: await readFile(file) }
  } catch {
    return null
  }
}

// 界面页骨架：令牌由服务端渲染时直接内嵌（设计修正后的方案，不写 page/data.js）。
// 动态内容（下拉、结果）由 /ui.js 拉 /state 后填；主题由 /ui.js 按 URL 参数 + 系统偏好写 <html data-theme>。
const pageHTML = (token) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>路由规则规划</title>
<link rel="stylesheet" href="ui.css">
</head>
<body>
<h1>路由规则规划</h1>
<section class="card">
  <div class="row">
    <label for="group">分组</label>
    <select id="group"></select>
    <label for="planner">规划模型</label>
    <select id="planner"></select>
  </div>
  <textarea id="request" rows="2" placeholder="想让规则怎么变，一句话，可留空"></textarea>
  <div class="row">
    <button id="plan" class="primary">开始规划</button>
  </div>
  <p id="hint" hidden></p>
</section>
<section class="card">
  <h2>模型备注</h2>
  <div id="notes"></div>
  <div class="row note-add">
    <input id="note-model" placeholder="模型 id，可留空">
    <input id="note-text" placeholder="备注内容">
    <label class="nofb"><input id="note-nofb" type="checkbox">不进替补</label>
    <button id="note-add" class="secondary">添加</button>
    <button id="notes-save">保存备注</button>
  </div>
</section>
<section id="status" hidden></section>
<section class="card" id="result" hidden>
  <h2 id="result-title">方案</h2>
  <p id="result-state" class="state"></p>
  <div class="row propose-actions" id="propose-actions" hidden>
    <span class="clf"><label for="classifier">意图判断模型</label><select id="classifier"></select></span>
    <button id="apply" class="primary">应用到分组</button>
    <button id="regen" class="secondary">重新生成</button>
  </div>
  <table>
    <thead><tr><th>条件</th><th>主模型</th><th>替补</th><th>思考强度</th></tr></thead>
    <tbody id="rules-body"></tbody>
  </table>
  <h2>和上一版的差别</h2>
  <ul id="diff"></ul>
  <div id="plan-notes-block" hidden>
    <h2>规划说明</h2>
    <ul id="plan-notes"></ul>
  </div>
  <div class="row backup-row" id="backup-row" hidden>
    <p class="backup">备份 <code id="backup"></code></p>
    <button id="undo" class="secondary">恢复上一版</button>
  </div>
</section>
<script>window.__TOKEN__ = ${JSON.stringify(token)}</script>
<script src="ui.js" defer></script>
</body>
</html>
`

const parseBody = (raw) => {
  try {
    return JSON.parse(raw || "{}") ?? {}
  } catch {
    return null
  }
}

// 单个请求的路由。flights 是 startService 里的 Map<group, Promise>，做同分组单飞。
export async function handle(method, pathname, headers, rawBody, { token, directory, deps, flights }) {
  if (method === "OPTIONS") return { status: 204, type: "text/plain; charset=utf-8", body: "" }
  if (method === "GET" && pathname === "/hello") {
    return { status: 200, type: "text/plain; charset=utf-8", body: `hello from routing-planner at ${new Date().toISOString()}` }
  }
  if (method === "GET" && (pathname === "/" || pathname === "")) {
    // 带令牌的页面只回给导航：外域能用沙箱 iframe 伪造 Origin: null，带 Origin 的请求一律不给
    if (headers.origin !== undefined) return json(403, { error: "页面只回给导航请求" })
    return { status: 200, type: "text/html; charset=utf-8", body: pageHTML(token) }
  }
  if (method === "GET" && /^\/ui\b/.test(pathname)) {
    const file = await uiAsset(pathname)
    if (file) return file
    return json(404, { error: "not found" })
  }

  // —— 读接口和写操作：先验令牌 ——
  const guarded =
    (method === "GET" && (pathname === "/settings" || pathname === "/state" || pathname.startsWith("/pending/"))) ||
    (method === "POST" && (pathname === "/plan" || pathname === "/apply" || pathname === "/undo")) ||
    (method === "PUT" && pathname === "/settings")
  if (guarded && (headers.authorization || "") !== `Bearer ${token}`) {
    return json(401, { error: "缺少或错误的令牌" })
  }

  if (method === "GET" && pathname === "/settings") {
    return json(200, await deps.readSettings(directory))
  }
  if (method === "GET" && pathname === "/state") {
    // groups、models、pendingGroups 拉不到就给空列表，设置总能读出来；state 不含令牌
    const [groups, models, settings, pendingGroups] = await Promise.all([
      deps.runNovaDesk(["groups"]).then(parseGroups).catch(() => []),
      deps.gatewayJson("/v1/models").then((d) => d?.data ?? []).catch(() => []),
      deps.readSettings(directory),
      deps.pendingGroups(directory).catch(() => []),
    ])
    return json(200, { groups, models, settings, pendingGroups })
  }
  // 某个分组的待确认方案（关掉页面再回来时载入）；没有回 404
  if (method === "GET" && pathname.startsWith("/pending/")) {
    const group = decodeURIComponent(pathname.slice("/pending/".length))
    const proposal = await deps.previewPending({ group, directory })
    return proposal ? json(200, proposal) : json(404, { error: `分组 ${group} 没有待确认的方案` })
  }

  if (method === "POST" && pathname === "/plan") {
    const args = parseBody(rawBody)
    if (!args || typeof args.group !== "string" || args.group === "") return json(400, { error: "要 JSON：{group, request?, planner?}" })
    if (flights.has(args.group)) return json(409, { error: `分组 ${args.group} 已有一个规划在跑，等它结束再提交` })
    // 只出方案，不写回。页面路径总时限 240 秒，调规划模型最多 200 秒；写回走 /apply
    const p = deps.runPlan({
      group: args.group,
      request: typeof args.request === "string" ? args.request : "",
      planner: typeof args.planner === "string" && args.planner !== "" ? args.planner : undefined,
      directory,
      deadlineMs: 240000,
      plannerMaxMs: 200000,
    })
    flights.set(args.group, p)
    try {
      return json(200, await p)
    } finally {
      flights.delete(args.group)
    }
  }

  // 应用待确认的方案：用户看过方案后点「应用到分组」。和规划共用单飞位，同一分组不能边规划边应用。
  // classifier 是页面「意图判断模型」下拉的覆盖值：非空字符串才带（不带时 applyProposal 落回方案建议）。
  if (method === "POST" && pathname === "/apply") {
    const args = parseBody(rawBody)
    if (!args || typeof args.group !== "string" || args.group === "") return json(400, { error: "要 JSON：{group}" })
    if (flights.has(args.group)) return json(409, { error: `分组 ${args.group} 已有一个规划在跑，等它结束再应用` })
    const p = deps.applyProposal({
      group: args.group,
      directory,
      ...(typeof args.classifier === "string" && args.classifier !== "" ? { classifier: args.classifier } : {}),
    })
    flights.set(args.group, p)
    try {
      return json(200, await p)
    } finally {
      flights.delete(args.group)
    }
  }

  if (method === "POST" && pathname === "/undo") {
    const args = parseBody(rawBody)
    if (!args || typeof args.group !== "string" || args.group === "") return json(400, { error: "要 JSON：{group}" })
    const backup = await deps.latestBackup(directory, args.group)
    if (!backup) return json(404, { error: `分组 ${args.group} 没有可恢复的备份` })
    await deps.restoreBackup(directory, args.group, backup.doc, { runNovaDesk: deps.runNovaDesk })
    return json(200, { ok: true, restored: backup.path })
  }

  if (method === "PUT" && pathname === "/settings") {
    const patch = parseBody(rawBody)
    if (!patch) return json(400, { error: "要 JSON：{planner?, notes?}" })
    return json(200, await deps.writeSettings(directory, patch))
  }

  return json(404, { error: "not found" })
}

// 起服务，resolve 出 {server, port, token}（端口 0 时 port 是实际分到的）；listen 失败（端口被占）reject，重试由调用方管。
export const startService = ({ port, directory, deps, token }) =>
  new Promise((resolve, reject) => {
    const flights = new Map()
    let hosts = [] // 本服务自己的 Host（127.0.0.1:<端口> / localhost:<端口>）
    let own = [] // 本服务自己的 Origin（http:// 前缀）
    const server = createServer(async (req, res) => {
      // 来源守卫先于一切：DNS 重绑定的页面和本服务「同源」，令牌和 CORS 都挡不住它，Host 必须先验；
      // 外域 Origin 的请求即使带了令牌也直接 403
      const origin = req.headers.origin
      if (
        !hosts.includes(String(req.headers.host ?? "").toLowerCase()) ||
        (origin !== undefined && origin !== "null" && !own.includes(origin))
      ) {
        res.statusCode = 403
        res.setHeader("content-type", "application/json; charset=utf-8")
        res.end(JSON.stringify({ error: "只服务于本机页面" }))
        return
      }
      for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v)
      // CORS 只回显放行的 Origin（null→null，自己→原样）；没有 Origin 头（导航、script/css 加载）就不发
      if (origin !== undefined) {
        res.setHeader("access-control-allow-origin", origin)
        res.setHeader("vary", "Origin")
      }
      try {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const raw = Buffer.concat(chunks).toString("utf8")
        const { status, type, body } = await handle(req.method, (req.url || "/").split("?")[0], req.headers, raw, {
          token,
          directory,
          deps,
          flights,
        })
        res.statusCode = status
        res.setHeader("content-type", type)
        res.end(body)
      } catch (e) {
        if (res.headersSent) res.destroy()
        else {
          res.statusCode = 500
          res.setHeader("content-type", "application/json; charset=utf-8")
          res.end(JSON.stringify({ error: String(e?.message || e) }))
        }
      }
    })
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port
      hosts = [`127.0.0.1:${actual}`, `localhost:${actual}`]
      own = hosts.map((h) => `http://${h}`)
      resolve({ server, port: actual, token })
    })
  })
