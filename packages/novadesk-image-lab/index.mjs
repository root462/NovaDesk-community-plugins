// novadesk-image-lab：在 novadesk 窗口里加一个轻量的「生图」页面。
//
// 两件事：
//   1. 作为 OpenCode v1 插件被 novadesk 的 Bun 宿主加载（不注册任何供应商）。
//   2. 加载后起一个本地 HTTP 服务：窗口里的带路页把自己导航过去，
//      界面与 novadesk 网关在同一个页面里直连。
//
// novadesk 的插件页面跑在 sandbox="allow-scripts" 的框架里：不能联网、不能读本地文件、
// 不能调 novadesk 的 /api，唯一能做的联网动作是把自身导航到别处。生图要调网关、
// 要把图存下来，所以真正的界面由这个服务提供，page/ 只是一张带路页。

import { startServer } from "./lib/server.mjs";

// 宿主会把 plugins.json 里这个插件的 options 作为第二个参数交给下面这个函数
// （port、saveDir）；只在这一次起服务，多个入口重复调用也只起一个。
let started = null;

function ensureServer(options = {}) {
  if (!started) {
    started = startServer({ options }).then((info) => {
      console.log(info.server ? `[image-lab] listening on http://127.0.0.1:${info.port}` : `[image-lab] http://127.0.0.1:${info.port} is already serving`);
      return info;
    }).catch((err) => {
      console.error("[image-lab] could not start:", err?.message || err);
      return null;
    });
  }
  return started;
}

export default {
  id: "image-lab",
  server: async (_input, options) => {
    await ensureServer(options && typeof options === "object" ? options : {});
    return {};
  },
};
