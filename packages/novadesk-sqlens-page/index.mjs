/**
 * novadesk 插件入口。
 *
 * server() 立即返回 OpenCode 风格的 tool 钩子；页面端口与 Node daemon 都在
 * 后台按需启动。novadesk 会把工具自动注册到 Library 的 MCP 页签，无需额外
 * 配置文件。
 */

import { startHost } from "./lib/host.mjs";

let host = null;

/** 只创建一次宿主，重复调用复用同一个实例；该函数不等待端口或 daemon。 */
function start(options) {
  if (!host) {
    host = startHost(options || {});
  }
  return host;
}

export default {
  id: "novadesk-sqlens-page",
  /**
   * novadesk 加载插件时调用。
   *
   * 必须同步返回，避免 novadesk 的插件加载超时后重启整个宿主，进而拖垮
   * 同宿主中的 Agent Console。
   */
  server: (_input, options) => {
    const instance = start(options || {});
    return { tool: instance.tools };
  },
};
