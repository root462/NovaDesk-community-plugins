import { runGuard } from "./bridge.mjs";

async function request(method, params, signal) {
  const message = { jsonrpc: "2.0", id: 1, method, params };
  const response = JSON.parse(await runGuard("mcp", message, signal));
  if (response.error) throw new Error(response.error.message);
  return response.result;
}

export const LayerGuard = async ({ directory } = {}) => {
  const { tools } = await request("tools/list", {});
  const tool = {};
  for (const { name, description, inputSchema } of tools) {
    tool[name] = {
      description,
      args: inputSchema,
      async execute(args, context) {
        const result = await request("tools/call", { name, arguments: args }, context?.abort);
        const text = result.content[0].text;
        if (result.isError) throw new Error(text);
        return text;
      },
    };
  }

  return {
    tool,
    // 仅在宿主直接分发此事件时生效。NovaDesk 的原生写入通过 Library Hook 检查。
    async "tool.execute.before"(input, output) {
      const name = input.tool.toLowerCase();
      if (!["write", "edit", "multiedit", "notebookedit", "apply_patch"].includes(name)) return;
      const args = output.args;
      const target = name === "apply_patch"
        ? { patch: args.patchText ?? args.patch ?? args.input }
        : { file_path: args.filePath ?? args.file_path ?? args.notebook_path ?? args.path };
      const reply = await runGuard("hook", { cwd: directory, tool_name: name, tool_input: target });
      if (reply) throw new Error(JSON.parse(reply).hookSpecificOutput.permissionDecisionReason);
    },
  };
};
