// novadesk 的 Agent 声明（跑在 moejs 沙箱里，不能读写文件）。
// 这里只说清楚「hindsight 是谁、配置写哪」，真正的落盘/重建容器由 index.mjs（Bun 宿主）做。
export const agent = {
  id: "hindsight-memory",
  name: "Hindsight 记忆库",
  icon: "./icon.svg",
  // connect-only Agent：hindsight 是 Docker 服务，没有自己的配置文件，
  // 所以让 novadesk 把选择写到这个专属桥接目录，由插件的 Bun 那一半去读。
  dir: "~/.novadesk-agent/hindsight-memory",
  config: "~/.novadesk-agent/hindsight-memory/bridge.json",
  format: "json",
  // Agents 页给这个 Agent 一个模型选择器
  model: "model",
  bin: "docker",
  notice:
    "连接后会把这里选的 novadesk 模型写进 Hindsight 容器的模型环境变量，并重建容器：期间约 20–60 秒不可用，记忆检索会失败。嵌入 / 重排模型与其余设置保持原样；断开时恢复原来的模型配置。",
}

export function connect({ gateway, model }) {
  return {
    schema: 1,
    "gateway.url": gateway.v1,
    "gateway.key": gateway.key,
  }
}
