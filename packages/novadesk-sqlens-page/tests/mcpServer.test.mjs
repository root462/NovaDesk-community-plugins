/**
 * 共享 MCP 服务测试：健康检查、令牌鉴权、JSON-RPC 协议与跨实例单例。
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startMcpServer } from "../lib/mcpServer.mjs";

const TOKEN = "{{SECRET_q6d0gw35}}";
/** 测试开始前的 MCP 环境变量，结束时统一恢复。 */
const ORIGINAL_ENV = {
  SQLENS_MCP_PORT: process.env.SQLENS_MCP_PORT,
  SQLENS_MCP_TOKEN_FILE: process.env.SQLENS_MCP_TOKEN_FILE,
  SQLENS_MCP_POLL_MS: process.env.SQLENS_MCP_POLL_MS,
  SQLENS_MCP_RETRY_MS: process.env.SQLENS_MCP_RETRY_MS,
};
const TOOLS = {
  echo: {
    description: "Echo the input text.",
    args: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
    /**
     * 回显参数，用于验证 tools/call 转发。
     *
     * @param {{text?:string}} args 工具参数
     * @returns {object} 回显结果
     */
    execute: async args => ({ echoed: args.text ?? "" }),
  },
  fail: {
    description: "Always throws.",
    args: { type: "object", properties: {} },
    /**
     * 抛出错误，用于验证 isError 结果。
     *
     * @returns {never} 始终抛出
     */
    execute: async () => { throw new Error("boom"); },
  },
};

/**
 * 申请一个当前空闲的本机端口。
 *
 * @returns {Promise<number>} 端口号
 */
function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = net.createServer();
    probe.once("error", rejectPort);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolvePort(port));
    });
  });
}

/**
 * 发起一次本机 HTTP 请求。
 *
 * @param {number} port 目标端口
 * @param {string} path 请求路径
 * @param {{method?:string, headers?:object, body?:string}} [options] 请求选项
 * @returns {Promise<{status:number, headers:object, body:string}>} 响应
 */
function request(port, path, options = {}) {
  return new Promise((resolveRequest, rejectRequest) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path,
      method: options.method || "GET",
      headers: options.headers || {},
      agent: false,
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolveRequest({
        status: res.statusCode || 0,
        headers: res.headers,
        body,
      }));
    });
    req.on("error", rejectRequest);
    if (options.body !== undefined) { req.write(options.body); }
    req.end();
  });
}

/**
 * 向 /mcp 发送一条 JSON-RPC 请求。
 *
 * @param {number} port 目标端口
 * @param {object} payload JSON-RPC 请求体
 * @param {string} [token] Bearer 令牌，缺省使用共享令牌
 * @returns {Promise<{status:number, json:any}>} 响应
 */
async function rpc(port, payload, token = TOKEN) {
  const response = await request(port, "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return { status: response.status, json: response.body ? JSON.parse(response.body) : null };
}

/**
 * 创建临时目录并启动一个测试 MCP 服务。
 *
 * @param {{port?:number, token?:string, tools?:object, waitReady?:boolean}} [options] 覆盖项
 * @returns {Promise<{server:any, dir:string, cleanup:Function}>} 测试对象
 */
async function startServer(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "{{SECRET_20ox4m6e}}"));
  const tokenFile = join(dir, "mcp-token");
  process.env.SQLENS_MCP_TOKEN_FILE = tokenFile;
  process.env.SQLENS_MCP_POLL_MS = "50";
  process.env.SQLENS_MCP_RETRY_MS = "50";

  const server = startMcpServer({
    port: options.port ?? 0,
    token: options.token ?? TOKEN,
    tools: options.tools ?? TOOLS,
  });
  // 端口被占用且不可接管时 ready 会保持等待，测试可选择不阻塞。
  if (options.waitReady !== false) { await server.ready; }

  let cleaned = false;
  return {
    server,
    dir,
    cleanup: async () => {
      if (cleaned) { return; }
      cleaned = true;
      await server.close();
      for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
        if (value === undefined) { delete process.env[key]; }
        else { process.env[key] = value; }
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** /health 暴露服务标识与令牌指纹，且不泄露原始令牌。 */
test("健康检查返回服务标识与令牌指纹", async () => {
  const ctx = await startServer();
  try {
    const response = await request(ctx.server.port, "/health");
    assert.equal(response.status, 200);
    const payload = JSON.parse(response.body);
    assert.equal(payload.ok, true);
    assert.equal(payload.server, "sqlens-mcp");
    assert.equal(payload.port, ctx.server.port);
    assert.match(payload.token, /^[0-9a-f]{16}$/);
    assert.ok(!response.body.includes(TOKEN), "健康检查不得返回原始令牌");
  } finally {
    await ctx.cleanup();
  }
});

/** /mcp 缺少或错误令牌时返回 401，非 POST 返回 405。 */
test("MCP 端点校验令牌与方法", async () => {
  const ctx = await startServer();
  try {
    const missing = await request(ctx.server.port, "/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    assert.equal(missing.status, 401);

    const wrong = await rpc(ctx.server.port, { jsonrpc: "2.0", id: 1, method: "ping" }, "wrong");
    assert.equal(wrong.status, 401);

    const get = await request(ctx.server.port, "/mcp", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(get.status, 405);
    assert.equal(get.headers.allow, "POST");
  } finally {
    await ctx.cleanup();
  }
});

/** initialize、tools/list 与 tools/call 返回标准 JSON-RPC 结果。 */
test("支持 initialize、tools/list 与 tools/call", async () => {
  const ctx = await startServer();
  try {
    const init = await rpc(ctx.server.port, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", clientInfo: { name: "test" } },
    });
    assert.equal(init.status, 200);
    assert.equal(init.json.result.protocolVersion, "2025-03-26");
    assert.equal(init.json.result.serverInfo.name, "sqlens");
    assert.deepEqual(init.json.result.capabilities, { tools: { listChanged: false } });

    const list = await rpc(ctx.server.port, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = list.json.result.tools.map(tool => tool.name).sort();
    assert.deepEqual(names, ["echo", "fail"]);
    const echo = list.json.result.tools.find(tool => tool.name === "echo");
    assert.equal(echo.description, TOOLS.echo.description);
    assert.deepEqual(echo.inputSchema, TOOLS.echo.args);

    const call = await rpc(ctx.server.port, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "echo", arguments: { text: "hi" } },
    });
    assert.equal(call.status, 200);
    assert.equal(call.json.result.isError, false);
    assert.deepEqual(JSON.parse(call.json.result.content[0].text), { echoed: "hi" });

    const failed = await rpc(ctx.server.port, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "fail", arguments: {} },
    });
    assert.equal(failed.json.result.isError, true);
    assert.match(failed.json.result.content[0].text, /boom/);

    const unknown = await rpc(ctx.server.port, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "missing", arguments: {} },
    });
    assert.equal(unknown.json.error.code, -32602);
  } finally {
    await ctx.cleanup();
  }
});

/** 第二个实例发现同令牌服务后直接接管，不重复监听。 */
test("同令牌服务已存在时接管而非重复监听", async () => {
  const first = await startServer();
  let second = null;
  try {
    second = await startServer({ port: first.server.port, token: TOKEN });
    assert.equal(second.server.port, first.server.port);
    assert.equal(second.server.ownsServer, false);
    assert.equal(second.server.adopted, true);
  } finally {
    if (second) { await second.cleanup(); }
    await first.cleanup();
  }
});

/** 持有者退出后，接管方重新监听端口，服务保持可用。 */
test("持有者退出后接管方重新监听端口", async () => {
  const first = await startServer();
  const port = first.server.port;
  const second = await startServer({ port, token: TOKEN });
  try {
    assert.equal(second.server.adopted, true);
    await first.cleanup();

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      try {
        const health = await request(port, "/health");
        if (health.status === 200 && JSON.parse(health.body).server === "sqlens-mcp") { break; }
      } catch {
        /* 端口尚未重新绑定 */
      }
      await new Promise(resolveWait => setTimeout(resolveWait, 50));
    }

    assert.equal(second.server.ownsServer, true, "接管方应重新监听端口");
    const payload = JSON.parse((await request(port, "/health")).body);
    assert.equal(payload.server, "sqlens-mcp");
  } finally {
    await second.cleanup();
  }
});

/** 令牌不同的服务不接管，避免后续请求全部 401。 */
test("令牌不同的服务不被接管", async () => {
  const first = await startServer({ token: "{{SECRET_jxlt1onp}}" });
  let second = null;
  try {
    second = await startServer({ port: first.server.port, token: TOKEN, waitReady: false });
    await new Promise(resolveWait => setTimeout(resolveWait, 300));
    assert.equal(second.server.adopted, false, "令牌不同时不得接管");
    assert.equal(second.server.ownsServer, false, "不得与对方并存");

    // 对方退出后，等待方应接管端口，保证端点始终可用。
    await first.cleanup();
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !second.server.ownsServer) {
      await new Promise(resolveWait => setTimeout(resolveWait, 50));
    }
    assert.equal(second.server.ownsServer, true);
    assert.equal(second.server.port, first.server.port);
  } finally {
    if (second) { await second.cleanup(); }
    await first.cleanup();
  }
});
