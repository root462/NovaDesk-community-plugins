// 插件宿主这一侧：只做一件事——把本地服务起起来。
//
// 这个包既有页面（page/index.html）又有 main（本文件），所以 novadesk 打开页面时
// 会先把宿主预热（pluginpage.go 的 hosted / pageHost），页面里的带路页导航过来时
// 服务已经在了。
import { startServer } from "./lib/server.mjs";

const PLUGIN_ID = "novadesk-page-usage-plus";
const DEFAULT_PORT = 3486;

// 宿主重载（插件开关、更新、novadesk 重启）会重新调用 server()。
// 这里**不等端口**：旧宿主还握着端口时等下去，插件加载会撞上 novadesk 的 20 秒超时
// 而被判为失败。startServer 自己每 500ms 重试，拿到端口就起。
let started = null;

function start(options = {}) {
  if (started) return started;
  const port = Number(options?.port);
  const wanted = Number.isFinite(port) && port > 0 ? port : DEFAULT_PORT;
  started = startServer({
    port: wanted,
    annualCacheDir: options?.annualCacheDir,
    handoff: true, // 宿主交接：新宿主接手时旧服务让出端口
    onListening: (p) => console.log(`[${PLUGIN_ID}] listening on http://127.0.0.1:${p}`),
  });
  return started;
}

// novadesk 会把模块里每个导出函数都当插件调用，所以只导出默认对象。
export default {
  id: PLUGIN_ID,
  server: async (input, options) => {
    // 起服务是后台的事：立即返回，别让插件加载等端口
    start(options || input?.novadesk?.options || {});
    return {};
  },
};
