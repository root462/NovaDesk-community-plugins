// 「生图」页面的本地服务：界面自己，加上一层很薄的 /api。
//
// 只监听回环地址，只接受本机页面的请求（Origin 是本服务自己，或来自带路页的 opaque origin），
// 免得别的网页借它花掉 novadesk 的额度。

import { createServer } from "node:http";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, normalize } from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { drawImage, gatewayURL, listImageModels, novadeskImageGen, onLAN, resolveGateway, webKey } from "./gateway.mjs";
import { createStore } from "./store.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const UI_ROOT = join(here, "..", "lab");
const MAX_BODY = 64 << 20; // 参考图按 base64 传：一条记录最多几张几 MB 的图

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version || "";
  } catch {
    return "";
  }
})();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("请求太大：参考图最多几十 MB"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// 保存副本的去处：插件的 saveDir，否则这台电脑的下载文件夹
function saveDir(options) {
  const want = String(options.saveDir || "").trim();
  if (want) return want.replace(/^~(?=\/|$)/, homedir());
  for (const name of ["Downloads", "Pictures", "桌面", "Desktop"]) {
    const dir = join(homedir(), name);
    if (existsSync(dir)) return dir;
  }
  return join(homedir(), "Downloads");
}

function reveal(dir) {
  const cmd = process.platform === "darwin" ? ["open", [dir]] : process.platform === "win32" ? ["explorer", [dir]] : ["xdg-open", [dir]];
  execFile(cmd[0], cmd[1], () => {});
}

function cleanReferences(list) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 8)
    .map((r) => {
      if (typeof r !== "string") return null;
      const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(r);
      if (m) return { mime: m[1], data: m[2] };
      if (/^https?:\/\//.test(r)) return { url: r, mime: "image/*" };
      return null;
    })
    .filter(Boolean);
}

export async function startServer({ options = {} } = {}) {
  const store = createStore();
  const port = Number(options.port || process.env.NOVADESK_IMAGE_LAB_PORT || process.env.NOVADESK_IMAGE_STUDIO_PORT || 3486);

  // 带路页是 opaque origin（Origin: null），界面自己也发同源请求
  const own = (req) => {
    const out = new Set([`http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`]);
    // 从别的电脑打开时，界面自己的 origin 是那台电脑看到的地址
    if (req?.headers?.host) out.add(`http://${req.headers.host}`);
    return out;
  };
  let actualPort = port;

  // 局域网里别的电脑来的请求要带上 novadesk web 的登录 cookie（它按主机共享，跨端口也带），
  // 或者用链接里的 ?k=；回环地址上的请求（桌面版、本机浏览器）不用。
  const key = webKey();
  const isLocal = (req) => {
    const a = req.socket?.remoteAddress || "";
    return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
  };

  // novadesk 窗口给每张页面签的令牌（页面地址 /_novadesk/plugin/<token>/…）：
  // 别的电脑带着它来，就等于带着"已经登录 novadesk web 才能看到这张页面"的证据。
  // 本机 novadesk 上一问便知，结果记一小会儿。
  const pageTokens = new Map(); // token@p → 到什么时候还算数
  async function pageTokenOK(token, port, tls) {
    if (!/^[0-9a-f]{16,64}$/.test(token) || !Number.isInteger(port) || port <= 0 || port > 65535) return false;
    const slot = token + "@" + port + (tls ? "s" : "");
    const now = Date.now();
    if ((pageTokens.get(slot) || 0) > now) return true;
    try {
      // novadesk web 也可以跑在 https 后面：页面用什么协议来的，就问什么协议
      const scheme = tls ? "https" : "http";
      const res = await fetch(`${scheme}://127.0.0.1:${port}/_novadesk/plugin/${token}/index.html`, {
        method: "HEAD",
        signal: AbortSignal.timeout(2000),
      });
      const ok = res.ok && String(res.headers.get("content-type") || "").includes("text/html");
      if (ok) pageTokens.set(slot, now + 5 * 60e3);
      return ok;
    } catch {
      return false;
    }
  }

  async function authorized(req, url) {
    if (isLocal(req)) return true;
    if (!key) return false;
    const q = url?.searchParams;
    // 直接打开这个地址（不经 novadesk 的窗口）时，可以像 novadesk web 一样带 ?k=
    if (q?.get("k") && q.get("k") === key) return true;
    for (const part of String(req.headers.cookie || "").split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (/^novadesk_(web|image_lab|image_studio)_/.test(name) && rest.join("=") === key) return true;
    }
    const t = q?.get("t");
    if (t && (await pageTokenOK(t, Number(q.get("p")), q.get("s") === "https"))) return true;
    return false;
  }

  function originAllowed(req) {
    const o = req.headers.origin;
    return o === undefined || o === "null" || own(req).has(o);
  }

  function cors(req) {
    const o = req.headers?.origin;
    return {
      "access-control-allow-origin": o === "null" ? "null" : o && own(req).has(o) ? o : "null",
      // 沙盒页面的 origin 是 opaque（null），cookie 要靠这个才带得上
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
      vary: "Origin",
    };
  }

  function send(res, status, body, type = "application/json; charset=utf-8") {
    const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-novadesk-image-lab": VERSION, ...cors(res.req) });
    res.end(data);
  }

  function sendFile(res, file, mime, cache = "no-cache") {
    res.writeHead(200, { "content-type": mime, "cache-control": cache, "x-novadesk-image-lab": VERSION, ...cors(res.req) });
    const stream = createReadStream(file);
    stream.on("error", () => res.end());
    stream.pipe(res);
  }

  let modelsCache = { at: 0, models: [] };
  async function models() {
    if (Date.now() - modelsCache.at < 60e3 && modelsCache.models.length) return modelsCache.models;
    const list = await listImageModels(options);
    modelsCache = { at: Date.now(), models: list };
    return list;
  }

  const server = createServer(async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: "这个服务只给 novadesk 窗口里的生图页用" });
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors(req));
      return res.end();
    }
    const url = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`);
    const path = url.pathname;

    try {
      if (path.startsWith("/api/")) {
        // 界面自己的文件是公开的（只是代码），数据和出图要认人：
        // 本机浏览器，或者带着 novadesk 页面令牌／登录 key 的请求。
        if (!(await authorized(req, url))) {
          return send(res, 401, { error: "从别的电脑打开要先在 novadesk web 里登录（链接里的 ?k=…），或者带上登录后的 cookie" });
        }
        if (req.method === "GET" && path === "/api/bootstrap") {
          let list = [];
          let error = "";
          await resolveGateway(options).catch(() => "");
          try {
            list = await models();
          } catch (err) {
            error = String(err?.message || err);
          }
          const settings = store.settings();
          // 上次用的模型不在了（换了供应商、关掉了）就退回 novadesk 设置里那个，再退回第一个
          if (list.length && !list.some((m) => m.id === settings.model)) {
            const preferred = novadeskImageGen();
            const fallback = list.find((m) => m.id === preferred)?.id || list[0].id;
            store.saveSettings({ model: fallback });
          }
          return send(res, 200, {
            version: VERSION,
            port: actualPort,
            gateway: gatewayURL(options),
            settings: store.settings(),
            models: list,
            records: store.list(),
            error,
          });
        }

        if (req.method === "GET" && path === "/api/models") {
          return send(res, 200, { models: await models(), error: "" });
        }

        if (req.method === "GET" && path === "/api/records") {
          return send(res, 200, { records: store.list() });
        }

        if (req.method === "POST" && path === "/api/settings") {
          const body = JSON.parse((await readBody(req, 1 << 20)) || "{}");
          return send(res, 200, { settings: store.saveSettings(body) });
        }

        if (req.method === "POST" && path === "/api/generate") {
          const body = JSON.parse((await readBody(req)) || "{}");
          const prompt = String(body.prompt || "").trim();
          if (!prompt) return send(res, 400, { error: "先写点什么：主体、风格、构图、光线" });
          const settings = store.settings();
          const model = String(body.model || settings.model || "");
          const size = String(body.size || settings.size || "");
          const quality = String(body.quality || settings.quality || "");
          const background = body.background === "transparent" ? "transparent" : "";
          const n = Math.min(Math.max(Number(body.n) || settings.count || 1, 1), 10);
          const references = cleanReferences(body.references);
          const abort = new AbortController();
          res.on("close", () => abort.abort());
          const out = await drawImage({ model, prompt, size, quality, background, n, references, signal: abort.signal, opts: options });
          const record = store.add({
            prompt,
            model: out.model || model,
            size,
            quality,
            background,
            pictures: out.pictures,
            references,
            revised: out.revised,
            usage: out.usage,
            ms: out.ms,
          });
          store.saveSettings({ model, size, quality, count: n });
          const [shown] = store.list().filter((r) => r.id === record.id);
          return send(res, 200, { record: shown });
        }

        const rm = /^\/api\/records\/([\w-]+)$/.exec(path);
        if (rm && req.method === "DELETE") {
          return send(res, 200, { ok: store.remove(rm[1]) });
        }
        if (req.method === "DELETE" && path === "/api/records") {
          store.clear();
          return send(res, 200, { ok: true });
        }

        // 页面在沙盒框架里，下载被浏览器挡掉：要副本就由服务把文件写到磁盘上
        if (req.method === "POST" && path === "/api/save") {
          const body = JSON.parse((await readBody(req, 1 << 20)) || "{}");
          const file = store.image(String(body.id || ""), Number(body.index) || 0, "images");
          if (!file) return send(res, 404, { error: "没有这张图" });
          const dir = saveDir(options);
          await mkdir(dir, { recursive: true }).catch(() => {});
          const ext = extname(file) || ".png";
          const name = `novadesk-image-${body.id}-${(Number(body.index) || 0) + 1}${ext}`;
          const target = join(dir, name);
          await copyFile(file, target);
          if (body.reveal) reveal(dir);
          return send(res, 200, { path: target, dir });
        }

        const img = /^\/api\/image\/([\w-]+)\/(\d+)\/(images|refs)$/.exec(path);
        if (img && req.method === "GET") {
          const file = store.image(img[1], img[2], img[3]);
          if (!file) return send(res, 404, { error: "没有这张图" });
          const info = await stat(file).catch(() => null);
          if (!info) return send(res, 404, { error: "没有这张图" });
          return sendFile(res, file, MIME[extname(file).toLowerCase()] || "application/octet-stream", "private, max-age=86400");
        }

        return send(res, 404, { error: "没有这个接口：" + path });
      }

      // 页面自己的文件
      const rel = normalize(decodeURIComponent(path)).replace(/^([/\\.]+)/, "");
      const file = join(UI_ROOT, rel === "" ? "index.html" : rel);
      if (!file.startsWith(UI_ROOT)) return send(res, 403, { error: "forbidden" });
      const info = await stat(file).catch(() => null);
      if (!info || !info.isFile()) return send(res, 404, "没有这个文件", "text/plain; charset=utf-8");
      return sendFile(res, file, MIME[extname(file).toLowerCase()] || "application/octet-stream");
    } catch (err) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          /* 已经结束 */
        }
        return;
      }
      return send(res, Number(err?.status) >= 400 ? Number(err.status) : 500, { error: String(err?.message || err) });
    }
  });

  const bindOn = (p) =>
    new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(p, bindHost);
    });

  // 已经有一个本插件的服务在跑（另一个 novadesk 宿主、或者服务由别处起过）：
  // 直接用它，别再起第二个 —— 两个宿主写同一份记录，页面跳的端口也一致。
  const mine = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { signal: AbortSignal.timeout(1200) })
    .then((r) => r.headers.get("x-novadesk-image-lab") || r.headers.get("x-novadesk-image-studio"))
    .catch(() => null);
  if (mine) return { port, server: null, store, close: () => {} };

  // 局域网共享时（novadesk web --lan + 有登录 key）才监听所有地址；否则只给本机。
  // 别的电脑带着 cookie 来才有界面，见 authorized。
  const bindHost = onLAN() && key ? "0.0.0.0" : "127.0.0.1";

  // 带路页没有网络，没法探活，只会打开配置的端口：服务必须监听这个端口。
  try {
    await bindOn(port);
  } catch (err) {
    if (err?.code === "EADDRINUSE") throw new Error(`端口 ${port} 已被占用，用 options.port 换一个`);
    throw err;
  }
  actualPort = server.address().port;

  return { port: actualPort, server, store, close: () => server.close() };
}
