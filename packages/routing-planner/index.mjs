// 路由规则规划插件：宿主部分在 127.0.0.1 上起 HTTP 服务（路由和令牌见 src/service.js），
// 并给 agent 一个 plan_rules 工具（见 src/tool.js）。页面路径和工具路径走同一套：先出方案，确认后才写回。
// 入口模块里每个导出的函数都会被 novadesk 当成插件调用，这里只能导出一个插件函数。
// 端口取 options 里的 port（novadesk plugin options <name> '{"port":…}'），没设用 package.json 里的。
// 端口被占时不阻塞插件加载：后台每 2 秒重试。照官方样例 internal/plugin/testdata/pageservice/。
import { readFileSync } from "node:fs"
import { randomBytes } from "node:crypto"
import { startService } from "./src/service.js"
import { buildTool } from "./src/tool.js"
import { runPlan, applyProposal, previewPending } from "./src/plan.js"
import { latestBackup, restoreBackup, pendingGroups } from "./src/apply.js"
import { readSettings, writeSettings } from "./src/settings.js"
import { runNovaDesk, gatewayJson, readGatewayAddr } from "./src/novadesk.js"

const DEFAULT_PORT = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).novadesk.page.service.port

export const RoutingPlanner = async ({ directory }, options) => {
  const port = Number(options?.port) > 0 ? Number(options.port) : DEFAULT_PORT
  const token = randomBytes(16).toString("hex")
  const deps = {
    runPlan, applyProposal, previewPending, pendingGroups,
    latestBackup, restoreBackup, readSettings, writeSettings, runNovaDesk,
    // gatewayJson 绑上本配置目录里的网关地址再交给服务：不绑的话 /state 拉模型会请求 http://undefined，列表永远为空
    gatewayJson: async (path, opts = {}) => gatewayJson(path, { ...opts, addr: await readGatewayAddr(directory) }),
  }
  ;(async () => {
    for (;;) {
      try {
        await startService({ port, directory, deps, token })
        return
      } catch {
        await new Promise((r) => setTimeout(r, 2000))
      }
    }
  })()
  return { tool: { plan_rules: buildTool() } }
}
