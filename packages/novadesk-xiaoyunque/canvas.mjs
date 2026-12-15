import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { credentials, VendorError } from "./api.mjs"

const cwd = fileURLToPath(new URL(".", import.meta.url))
const canvasCommands = { snapshot: "get_snapshot", query: "xyq.timeline.query", apply: "xyq.timeline.apply" }

function runCLI(cli, args, input, key, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile(cli, args, {
      cwd, signal, timeout: 40_000, maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env, PIPPIT_CLI_DISABLE_TELEMETRY: "1", PIPPIT_CLI_UPDATE_CHECKED: "1",
        ...(key === undefined ? {} : { XYQ_ACCESS_KEY: key }),
      },
    }, (error, stdout, stderr) => {
      if (error?.code === "ENOENT") {
        reject(new VendorError("NovaDesk 找不到官方 pippit-tool-cli。请让 NovaDesk 使用已安装的 npm 入口。"))
        return
      }
      const redact = (text) => key ? text.split(key).join("[已隐藏密钥]") : text
      let result
      try {
        result = JSON.parse(redact(stdout))
      } catch {
        if (!error) {
          reject(new VendorError("小云雀 Canvas CLI 未返回有效 JSON。", 502))
          return
        }
      }
      if (error || result?.ok === false) {
        const detail = result?.ok === false ? JSON.stringify(result) : redact(stderr).trim()
        reject(new VendorError(detail.slice(0, 3000) || "小云雀 Canvas 命令中断。请先回读画布状态。", 502))
        return
      }
      resolve(result)
    })
    child.stdin.on("error", () => {})
    child.stdin.end(input === undefined ? undefined : JSON.stringify(input))
  })
}

export function createCanvasTimeline(api, {
  cli = process.env.PIPPIT_CLI_PATH || "pippit-tool-cli", invoke = runCLI,
} = {}) {
  return {
    description: "复用小云雀已有 Canvas。schema 查看当前多轨操作契约，snapshot 查找画布节点，query 读取多轨草稿，apply 预演或按版本提交编辑。先查询原画布与节点，沿用账号、空间和版本；显式 dry_run=false 才写入，写入后回读。",
    args: {
      type: "object", additionalProperties: false, required: ["action"],
      properties: {
        action: { type: "string", enum: ["schema", "snapshot", "query", "apply"] },
        operation: { type: "string", description: "仅 schema 可选。填写具体多轨操作名，例如 trim_clip、insert_clip；省略列出操作。" },
        schema_path: { type: "string", description: "仅 schema 可选。填入上一次 schema 返回的 schema_path，展开嵌套字段。" },
        account: { type: "string", description: "NovaDesk 小云雀账号 ID 或备注。继续操作原画布时沿用查询返回的账号。" },
        team_id: { type: "string", description: "原画布空间 ID。个人空间为 0，团队填写原 ID。" },
        canvas_id: { type: "string", description: "已有小云雀 Canvas 的 canvas_asset_id。" },
        node_id: { type: "string", description: "原画布上的多轨节点 ID，query 和 apply 必填。" },
        expected_revision: { type: "integer", minimum: 0, description: "apply 必填，使用 query 返回的 draft.revision。" },
        commands: {
          type: "array", minItems: 1, items: { type: "object" },
          description: "apply 必填，按官方 schema 填写多轨操作；时间使用整数微秒。",
        },
        dry_run: { type: "boolean", description: "apply 默认 true。明确要求保存到原画布时使用 false。" },
      },
    },
    async execute(args, context) {
      const { action, operation, schema_path, account: selected, team_id, canvas_id, node_id, expected_revision, commands, dry_run = true } = args
      if (action === "schema") {
        if (operation !== undefined && (typeof operation !== "string" || !/^[a-z][a-z0-9_]*$/.test(operation))) {
          throw new VendorError("请填写有效的多轨操作名。")
        }
        if (schema_path !== undefined && (typeof schema_path !== "string" || !schema_path.trim() || schema_path.startsWith("-"))) {
          throw new VendorError("请填写官方 schema 返回的有效 schema_path。")
        }
        return invoke(cli, [
          "canvas", "command", "describe", canvasCommands.apply,
          ...(operation ? ["--operation", operation] : []), ...(schema_path ? ["--path", schema_path] : []),
        ], undefined, undefined, context.abort)
      }
      if (!["snapshot", "query", "apply"].includes(action)) throw new VendorError("无效的 Canvas 多轨操作。")
      if (typeof canvas_id !== "string" || !canvas_id.trim()) throw new VendorError("请填写已有画布的 canvas_asset_id。")
      if (action !== "snapshot" && (typeof node_id !== "string" || !node_id.trim())) throw new VendorError("请填写已有多轨节点 ID。")
      if (action === "apply" && (!Number.isSafeInteger(expected_revision) || expected_revision < 0 ||
          !Array.isArray(commands) || !commands.length || typeof dry_run !== "boolean")) {
        throw new VendorError("多轨编辑须提供查询返回的 expected_revision、commands 和有效的 dry_run。")
      }
      const { auth, account } = await api.accountAuth(selected)
      const { key, teamId } = credentials(auth)
      const team = team_id ?? teamId
      if (typeof team !== "string" || !/^(0|[1-9]\d*)$/.test(team) || BigInt(team) > 9223372036854775807n) {
        throw new VendorError("小云雀空间 ID 无效。")
      }
      const signal = context.abort ? AbortSignal.any([context.abort, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000)
      const run = async (command, input) => {
        const output = await invoke(cli,
          ["canvas", "command", "run", canvasCommands[command], `--canvas-id=${canvas_id}`, `--team-id=${team}`, "--file", "-"],
          input, key, signal)
        if (output?.ok !== true) throw new VendorError("小云雀 Canvas CLI 未确认操作结果。请先回读画布。", 502)
        return output
      }
      const input = action === "snapshot" ? {} : { nodeId: node_id }
      if (action === "apply") Object.assign(input, { expectedRevision: expected_revision, commands, dryRun: dry_run })
      const result = await run(action, input)
      const readback = action === "apply" && !dry_run
        ? await run("query", { nodeId: node_id }).catch((error) => ({ error: error.message }))
        : undefined
      return {
        account, team_id: team, canvas_id, ...(node_id === undefined ? {} : { node_id }),
        ...(action === "apply" ? { dry_run } : {}), result,
        ...(readback === undefined ? {} : { readback }),
      }
    },
  }
}
