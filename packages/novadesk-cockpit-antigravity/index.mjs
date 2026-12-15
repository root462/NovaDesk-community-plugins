// NovaDesk 顶部「AGY 额度」页面插件入口（OpenCode v1 插件契约）。
// 导入阶段零副作用：不在 import 时监听端口、不读写磁盘；仅在 server() 被宿主调用时懒加载 server.mjs。
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
let starting = null;

const plugin = {
  id: "novadesk-cockpit-antigravity",
  server: async (_input, options) => {
    if (!starting) {
      const n = Number(options?.port);
      const port = Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
      const poll = Number(options?.pollSeconds);
      const pollSeconds = Number.isFinite(poll) && poll >= 5 && poll <= 3600 ? Math.round(poll) : undefined;
      const cockpitDir = typeof options?.cockpitDir === "string" && options.cockpitDir.trim()
        ? options.cockpitDir.trim()
        : undefined;

      starting = import(pathToFileURL(path.join(here, "server.mjs")).href)
        .then((m) => m.startServer({ port, cockpitDir, pollSeconds }))
        .then((boundPort) => ({ ok: true, port: boundPort }))
        .catch((err) => {
          starting = null;
          console.error("[novadesk-cockpit-antigravity] server not started:", err?.message || err);
          throw err;
        });
    }
    return await starting;
  },
};

export default plugin;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  plugin.server().catch((e) => {
    console.error(`[novadesk-cockpit-antigravity] not started: ${e?.message || e}`);
    process.exit(1);
  });
}
