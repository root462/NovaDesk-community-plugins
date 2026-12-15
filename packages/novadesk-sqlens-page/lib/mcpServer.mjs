/**
 * 与 sqlens-vscode 共享的本机 MCP 服务。
 *
 * 旧扩展在 127.0.0.1:37421 上提供无状态的 Streamable HTTP MCP 端点，并用
 * `~/.config/sqlens/mcp-token` 中的共享令牌鉴权，同时通过 `/health` 暴露
 * 服务标识与令牌指纹。本模块按同一约定实现服务端与探测逻辑，使两个产品
 * 在同一台机器上只会真正运行一个 MCP 服务：
 *
 * - 端口空闲时由本实例监听；
 * - 端口上是同令牌的 sqlens-mcp 时直接接管，不再重复监听；
 * - 被接管方退出后，由本实例重新接管端口。
 */

import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** 与 sqlens-vscode 一致的默认端口。 */
const DEFAULT_PORT = 37421;
/** `/health` 中的服务标识，旧扩展据此判断是否可以接管。 */
const SERVER_ID = "sqlens-mcp";
/** 配置端口被占用时向后探测的端口数量。 */
const PORT_SCAN_LIMIT = 10;
/** 被接管服务的存活探测间隔。 */
const EXTERNAL_POLL_MS = 5_000;
/** 端口被占用时的重试间隔。 */
const RETRY_MS = 2_000;
/** 请求体上限，避免异常客户端占满内存。 */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** MCP 服务名与版本，供 initialize 返回。 */
const SERVER_INFO = { name: "sqlens", title: "Sqlens", version: "0.2.0" };
/** 客户端未声明协议版本时使用的版本。 */
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

/**
 * 返回本机 sqlens 共享配置目录。
 *
 * 与 sqlens-vscode 的 `SQLENS_CONFIG_DIR` 约定保持一致，便于两个产品
 * 读取同一个令牌文件；测试可用环境变量覆盖。
 *
 * @returns {string} 配置目录绝对路径
 */
function sharedConfigDir() {
  if (process.env.SQLENS_CONFIG_DIR) { return process.env.SQLENS_CONFIG_DIR; }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appData, "sqlens");
  }
  return join(homedir(), ".config", "sqlens");
}

/**
 * 返回共享 MCP 令牌文件路径。
 *
 * @returns {string} 令牌文件绝对路径
 */
function tokenFilePath() {
  if (process.env.SQLENS_MCP_TOKEN_FILE) { return process.env.SQLENS_MCP_TOKEN_FILE; }
  return join(sharedConfigDir(), "mcp-token");
}

/**
 * 读取或创建跨产品共享的 MCP 令牌。
 *
 * 文件已存在时直接复用，保证 novadesk 与 sqlens-vscode 的指纹一致；首次
 * 创建使用独占写入，多个进程并发启动也只会产生一个令牌。
 *
 * @returns {string} 共享令牌
 */
export function loadOrCreateMcpToken() {
  const file = tokenFilePath();
  const readToken = () => {
    try {
      return readFileSync(file, "utf8").trim();
    } catch {
      return "";
    }
  };

  const existing = readToken();
  if (existing) { return existing; }

  const token = randomBytes(24).toString("hex");
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, token, { mode: 0o600, flag: "wx" });
    if (process.platform !== "win32") {
      try { chmodSync(file, 0o600); } catch { /* 权限收紧失败不影响使用 */ }
    }
    return token;
  } catch (error) {
    if (error?.code === "EEXIST") {
      const winner = readToken();
      if (winner) { return winner; }
    }
    console.error(`[sqlens] MCP 共享令牌写入失败，改用进程内令牌：${error?.message ?? error}`);
    return token;
  }
}

/**
 * 计算令牌指纹。
 *
 * `/health` 只暴露指纹，不暴露令牌本身。
 *
 * @param {string} token 共享令牌
 * @returns {string} 前 16 位 SHA-256
 */
function fingerprint(token) {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/**
 * 解析 MCP 端口。
 *
 * @param {unknown} value 端口配置
 * @returns {number} 合法端口，非法值回退默认端口
 */
function normalizePort(value) {
  const number = Number(value);
  if (!Number.isInteger(number)) { return DEFAULT_PORT; }
  if (number === 0) { return 0; }
  return number > 0 && number <= 65535 ? number : DEFAULT_PORT;
}

/**
 * 发送 JSON 响应。
 *
 * @param {http.ServerResponse} res 响应对象
 * @param {number} status HTTP 状态码
 * @param {unknown} body 响应体
 * @param {Record<string,string>} [headers] 额外响应头
 */
function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

/**
 * 发送空响应。
 *
 * @param {http.ServerResponse} res 响应对象
 * @param {number} status HTTP 状态码
 * @param {Record<string,string>} [headers] 额外响应头
 */
function sendEmpty(res, status, headers = {}) {
  res.writeHead(status, { "content-length": 0, ...headers });
  res.end();
}

/**
 * 读取请求体并解析 JSON。
 *
 * @param {http.IncomingMessage} req 请求对象
 * @returns {Promise<unknown>} 解析结果
 */
function readJsonBody(req) {
  return new Promise((resolveRead, rejectRead) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        rejectRead(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        resolveRead(undefined);
        return;
      }
      try {
        resolveRead(JSON.parse(text));
      } catch (error) {
        rejectRead(error);
      }
    });
    req.on("error", rejectRead);
  });
}

/**
 * 构造 JSON-RPC 成功响应。
 *
 * @param {unknown} id 请求 id
 * @param {unknown} result 结果
 * @returns {object} JSON-RPC 响应
 */
function rpcResult(id, result) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

/**
 * 构造 JSON-RPC 错误响应。
 *
 * @param {unknown} id 请求 id
 * @param {number} code 错误码
 * @param {string} message 错误说明
 * @returns {object} JSON-RPC 响应
 */
function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/**
 * 把工具执行结果转换为 MCP 的 content 结构。
 *
 * @param {unknown} value 工具返回值
 * @returns {Array<{type:string, text:string}>} MCP 内容数组
 */
function toContent(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return [{ type: "text", text: text ?? "" }];
}

/**
 * 启动共享 MCP 服务。
 *
 * 返回对象不阻塞调用方：端口绑定、接管与重试都在后台进行。首次监听或
 * 接管成功后会触发 onChange，宿主据此把端点与令牌写入 novadesk Library。
 *
 * @param {{tools?:Record<string,{description?:string,args?:object,execute:Function}>,
 *   port?:number, token?:string, onChange?:Function}} options 工具表与覆盖项
 * @returns {{ready:Promise<number>, endpoint:string, port:number, ownsServer:boolean,
 *   adopted:boolean, close:Function}} 服务句柄
 */
export function startMcpServer(options = {}) {
  const tools = options.tools || {};
  const configuredPort = normalizePort(
    options.port ?? process.env.SQLENS_MCP_PORT ?? DEFAULT_PORT,
  );
  const token = options.token || loadOrCreateMcpToken();
  const onChange = typeof options.onChange === "function" ? options.onChange : () => {};
  const pollMs = Number(process.env.SQLENS_MCP_POLL_MS) || EXTERNAL_POLL_MS;
  const retryMs = Number(process.env.SQLENS_MCP_RETRY_MS) || RETRY_MS;

  let server = null;
  let port = 0;
  let adoptedPort = 0;
  let stopped = false;
  let retryTimer = null;
  let externalPoll = null;
  let starting = null;
  let closing = null;
  let resolveReady;
  let rejectReady;

  const ready = new Promise((resolvePromise, rejectPromise) => {
    resolveReady = resolvePromise;
    rejectReady = rejectPromise;
  });
  ready.catch(() => {});

  /**
   * 探测指定端口上的 MCP 健康信息。
   *
   * @param {number} target 目标端口
   * @returns {Promise<object|null>} 健康信息，失败返回 null
   */
  function probeHealth(target) {
    return new Promise(resolveProbe => {
      const req = http.get(
        { host: "127.0.0.1", port: target, path: "/health", timeout: 1_500 },
        res => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", chunk => { body += chunk; });
          res.on("end", () => {
            try { resolveProbe(JSON.parse(body)); } catch { resolveProbe(null); }
          });
        },
      );
      req.on("timeout", () => { req.destroy(); resolveProbe(null); });
      req.on("error", () => resolveProbe(null));
    });
  }

  /**
   * 判断端口上是否是可接管的同令牌 MCP 服务。
   *
   * @param {number} target 目标端口
   * @returns {Promise<boolean>} 是否可接管
   */
  async function probeAdoptable(target) {
    const payload = await probeHealth(target);
    return payload?.server === SERVER_ID && payload.token === fingerprint(token);
  }

  /**
   * 在配置端口及其顺延端口上寻找可接管的同令牌服务。
   *
   * 旧扩展在配置端口被陌生服务占用时会顺延端口，这里一并识别，避免
   * 出现第二个 MCP 服务。
   *
   * @param {number} [startOffset] 起始偏移，0 表示从配置端口开始
   * @param {number} [limit] 最多探测的端口数
   * @returns {Promise<number>} 可接管端口，未找到返回 0
   */
  async function findAdoptablePeer(startOffset = 0, limit = PORT_SCAN_LIMIT) {
    if (configuredPort === 0) { return 0; }
    for (let offset = startOffset; offset < limit; offset += 1) {
      const target = configuredPort + offset;
      if (await probeAdoptable(target)) { return target; }
    }
    return 0;
  }

  /**
   * 处理一次 MCP JSON-RPC 请求。
   *
   * @param {unknown} message 请求体
   * @returns {Promise<object|null>} 响应；通知类请求返回 null
   */
  async function handleRpc(message) {
    if (!message || typeof message !== "object") {
      return rpcError(null, -32600, "Invalid Request");
    }
    const { id, method, params } = /** @type {any} */ (message);
    // 通知没有 id，服务端不返回响应体。
    const isNotification = id === undefined || id === null;

    if (method === "initialize") {
      const requested = params?.protocolVersion;
      return rpcResult(id, {
        protocolVersion: typeof requested === "string" ? requested : DEFAULT_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      });
    }
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }
    if (method === "ping") {
      return rpcResult(id, {});
    }
    if (method === "tools/list") {
      const list = Object.entries(tools).map(([name, tool]) => ({
        name,
        description: tool?.description || "",
        inputSchema: tool?.args || { type: "object", properties: {} },
      }));
      return rpcResult(id, { tools: list });
    }
    if (method === "tools/call") {
      const name = params?.name;
      const tool = name ? tools[name] : null;
      if (!tool) {
        return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
      }
      try {
        const output = await tool.execute(params?.arguments || {}, {});
        return rpcResult(id, { content: toContent(output), isError: false });
      } catch (error) {
        console.error(`[sqlens] MCP 工具 ${name} 执行失败：${error?.message ?? error}`);
        return rpcResult(id, {
          content: [{ type: "text", text: String(error?.message ?? error) }],
          isError: true,
        });
      }
    }
    if (isNotification) { return null; }
    return rpcError(id, -32601, `Method not found: ${String(method)}`);
  }

  /**
   * 处理一次 HTTP 请求。
   *
   * `/health` 无需鉴权；`/mcp` 仅接受 POST 且要求 Bearer 令牌。
   *
   * @param {http.IncomingMessage} req 请求
   * @param {http.ServerResponse} res 响应
   */
  async function handle(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        server: SERVER_ID,
        token: fingerprint(token),
        port,
        owner: "novadesk-sqlens-page",
        tools: Object.keys(tools).length,
      });
      return;
    }

    if (url.pathname !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    const auth = String(req.headers.authorization || "");
    if (auth !== `Bearer ${token}`) {
      sendJson(res, 401, { error: "Unauthorized: missing or invalid bearer token" });
      return;
    }

    if (req.method !== "POST") {
      // 无状态模式不支持 SSE 流与显式会话结束。
      sendEmpty(res, 405, { allow: "POST" });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: "Invalid JSON" });
      return;
    }

    if (Array.isArray(body)) {
      const responses = [];
      for (const item of body) {
        const response = await handleRpc(item);
        if (response) { responses.push(response); }
      }
      if (responses.length === 0) { sendEmpty(res, 202); return; }
      sendJson(res, 200, responses);
      return;
    }

    const response = await handleRpc(body);
    if (!response) { sendEmpty(res, 202); return; }
    sendJson(res, 200, response);
  }

  /**
   * 在指定端口启动监听。
   *
   * @param {number} target 端口，0 表示由系统分配
   * @returns {Promise<number>} 实际端口
   */
  function listen(target) {
    return new Promise((resolveListen, rejectListen) => {
      const instance = http.createServer((req, res) => {
        handle(req, res).catch(error => {
          console.error("[sqlens] MCP 请求失败：", error);
          if (!res.headersSent) { sendJson(res, 500, { error: "Internal error" }); }
          else { res.end(); }
        });
      });
      instance.once("error", rejectListen);
      instance.listen(target, "127.0.0.1", () => {
        instance.off("error", rejectListen);
        // 关闭流程可能在绑定完成前发生，此时立即释放端口，避免遗留监听。
        if (stopped) {
          instance.close(() => {});
          instance.closeAllConnections?.();
          resolveListen(0);
          return;
        }
        const address = instance.address();
        const actual = typeof address === "object" && address ? address.port : target;
        server = instance;
        port = actual;
        resolveListen(actual);
      });
    });
  }

  /** 停止对被接管服务的存活探测。 */
  function stopExternalPoll() {
    if (externalPoll) {
      clearInterval(externalPoll);
      externalPoll = null;
    }
  }

  /** 开始探测被接管服务；对方退出后由本实例接管端口。 */
  function startExternalPoll() {
    stopExternalPoll();
    externalPoll = setInterval(() => { void pollExternal(); }, pollMs);
    externalPoll.unref?.();
  }

  /** 被接管服务失联后重新参与端口绑定。 */
  async function pollExternal() {
    if (stopped || !adoptedPort) { return; }
    const payload = await probeHealth(adoptedPort);
    if (payload?.server === SERVER_ID) { return; }
    stopExternalPoll();
    console.log(`[sqlens] MCP 服务 ${adoptedPort} 已退出，本实例接管该端口`);
    adoptedPort = 0;
    port = 0;
    void start();
  }

  /**
   * 接管已存在的同令牌 MCP 服务。
   *
   * @param {number} target 端口
   */
  function adopt(target) {
    adoptedPort = target;
    port = target;
    console.log(`[sqlens] MCP 端口 ${target} 已有同令牌服务，直接复用`);
    onChange({ endpoint: `http://127.0.0.1:${target}/mcp`, port: target, token, ownsServer: false });
    startExternalPoll();
    resolveReady(target);
  }

  /** 端口被占用时安排一次重试。 */
  function scheduleRetry() {
    if (stopped || retryTimer) { return; }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void start();
    }, retryMs);
    retryTimer.unref?.();
  }

  /**
   * 启动或接管 MCP 服务。
   *
   * 优先绑定配置端口；被同令牌服务占用时接管，被陌生服务占用时只
   * 重试，不再顺延端口，避免同一台机器出现两个 MCP 服务。
   *
   * @returns {Promise<void>}
   */
  async function start() {
    if (starting) { return starting; }
    if (stopped || server || adoptedPort) { return; }

    starting = (async () => {
      if (configuredPort !== 0) {
        const peer = await findAdoptablePeer();
        // 探测期间可能已经进入关闭流程，此时不再接管端口。
        if (stopped) { return; }
        if (peer) { adopt(peer); return; }
      }

      try {
        const actual = await listen(configuredPort);
        if (stopped) { return; }
        console.log(`[sqlens] MCP 服务监听 http://127.0.0.1:${actual}/mcp`);
        onChange({ endpoint: `http://127.0.0.1:${actual}/mcp`, port: actual, token, ownsServer: true });
        resolveReady(actual);
      } catch (error) {
        if (stopped) { return; }
        if (error?.code !== "EADDRINUSE") {
          console.error("[sqlens] MCP 服务启动失败：", error);
          rejectReady(error);
          return;
        }
        const peer = await findAdoptablePeer();
        if (stopped) { return; }
        if (peer) { adopt(peer); return; }
        console.warn(
          `[sqlens] MCP 端口 ${configuredPort} 被其他服务占用，${retryMs}ms 后重试`,
        );
        scheduleRetry();
      }
    })().finally(() => { starting = null; });

    return starting;
  }

  /** 关闭自有监听与探测；被接管服务属于对方，只解除接管。 */
  async function close() {
    if (closing) { return closing; }
    stopped = true;
    closing = (async () => {
      stopExternalPoll();
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      // 等待进行中的启动流程结束，避免关闭后仍完成端口绑定。
      if (starting) {
        try { await starting; } catch { /* 启动失败无需在关闭时重复抛出 */ }
      }
      const current = server;
      server = null;
      if (current) {
        await new Promise(resolveClose => {
          current.close(resolveClose);
          current.closeAllConnections?.();
        });
      }
    })();
    return closing;
  }

  void start();

  return {
    ready,
    get endpoint() { return port ? `http://127.0.0.1:${port}/mcp` : ""; },
    get port() { return port; },
    get ownsServer() { return Boolean(server); },
    get adopted() { return adoptedPort > 0; },
    close,
  };
}
