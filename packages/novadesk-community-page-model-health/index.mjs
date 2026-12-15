// 只做本地 HTTP 服务与页面注册；模块加载阶段绝不发送模型请求。
import { startServer } from "./lib/server.mjs";

const started = startServer({ options: {} }).then((info) => {
  console.log(`[model-health] listening on http://127.0.0.1:${info.port}`);
  return info;
}).catch((error) => {
  console.error("[model-health] could not start:", error?.message || error);
  return null;
});

export default {
  id: "novadesk-model-health",
  server: async () => {
    await started;
    return {};
  },
};
