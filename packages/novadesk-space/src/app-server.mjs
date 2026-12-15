import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { SPACE_TOOL_PREFIX } from "./catalog.mjs";
import { normalizeToolResult } from "./result.mjs";

const DEFAULT_ARGS = Object.freeze(["app-server", "--listen", "stdio://"]);
const SERIALIZED_ARTIFACT_TOOLS = new Set([
  "chatgpt_space.inspect_artifact",
  "chatgpt_space.execute_artifact_code",
]);

export class AppServerError extends Error {
  constructor(message, { code, method, data, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "AppServerError";
    if (code !== undefined) this.code = code;
    if (method !== undefined) this.method = method;
    if (data !== undefined) this.data = data;
  }
}

function redactDiagnostics(value) {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(
      /((?:authorization|proxy-authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|password|passwd|secret|token)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1[REDACTED]",
    )
    .slice(-4000);
}

export class AppServerClient {
  #child;
  #lines;
  #nextId = 0;
  #pending = new Map();
  #pageCalls = new Map();
  #startPromise;
  #closePromise;
  #threadId;
  #failure;
  #diagnostics = "";
  #closed = false;
  #exited = false;
  #exitPromise;
  #resolveExit;

  constructor(options = {}) {
    this.spawnImpl = options.spawn ?? spawn;
    this.command = options.command ?? "codex";
    this.args = options.args ?? DEFAULT_ARGS;
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.killTimeoutMs = options.killTimeoutMs ?? 1_000;
    this.clientInfo = options.clientInfo ?? {
      name: "novadesk-space",
      title: "NovaDesk ChatGPT Space",
      version: "0.1.0",
    };
    this.spawnOptions = {
      ...options.spawnOptions,
      env: options.env ?? options.spawnOptions?.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    };
    if (options.cwd !== undefined) this.spawnOptions.cwd = options.cwd;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new Error("timeoutMs must be a positive finite number");
    }
    this.#exitPromise = new Promise((resolve) => { this.#resolveExit = resolve; });
  }

  get threadId() { return this.#threadId; }
  get diagnostics() { return this.#diagnostics; }

  async start() {
    if (!this.#startPromise) this.#startPromise = this.#start();
    return this.#startPromise;
  }

  async #start() {
    if (this.#closed) throw new Error("App Server client is closed");
    try {
      this.#child = this.spawnImpl(this.command, [...this.args], this.spawnOptions);
    } catch (error) {
      throw new AppServerError(`Failed to spawn ${this.command}: ${error.message}`, {
        code: "SPAWN_FAILED",
        cause: error,
      });
    }
    if (!this.#child?.stdin || !this.#child.stdout || !this.#child.stderr) {
      throw new Error("App Server child must expose piped stdin, stdout, and stderr");
    }

    this.#child.on("error", (error) => this.#fail(new AppServerError(
      `App Server process error: ${error.message}`,
      { code: "PROCESS_ERROR", cause: error },
    )));
    this.#child.on("exit", (code, signal) => this.#onExit(code, signal));
    this.#child.on("close", (code, signal) => this.#onExit(code, signal));
    this.#child.stdin.on("error", (error) => {
      if (!this.#closed) this.#fail(new AppServerError(`App Server stdin failed: ${error.message}`, {
        code: "STDIO_ERROR",
        cause: error,
      }));
    });
    this.#child.stdout.on("error", (error) => this.#fail(new AppServerError(
      `App Server stdout failed: ${error.message}`,
      { code: "STDIO_ERROR", cause: error },
    )));
    this.#child.stderr.on("data", (chunk) => {
      const clean = redactDiagnostics(String(chunk));
      this.#diagnostics = `${this.#diagnostics}${clean}`.slice(-4000);
    });

    this.#lines = createInterface({ input: this.#child.stdout });
    this.#lines.on("line", (line) => this.#onLine(line));

    await this.request("initialize", {
      clientInfo: this.clientInfo,
      capabilities: { experimentalApi: true },
    });
    this.#notify("initialized", {});
    const started = await this.request("thread/start", { ephemeral: true });
    if (typeof started?.thread?.id !== "string" || !started.thread.id) {
      throw new Error("thread/start did not return a thread id");
    }
    this.#threadId = started.thread.id;
    return this;
  }

  request(method, params = {}) {
    if (this.#closed) return Promise.reject(new AppServerError("App Server client is closed", { code: "CLOSED", method }));
    if (this.#failure) return Promise.reject(this.#failure);
    if (this.#exited || !this.#child) {
      return Promise.reject(new AppServerError("App Server process is not running", { code: "NOT_RUNNING", method }));
    }

    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new AppServerError(
          `${method} timed out after ${this.timeoutMs}ms${this.#diagnosticSuffix()}`,
          { code: "TIMEOUT", method },
        ));
      }, this.timeoutMs);
      this.#pending.set(id, { resolve, reject, timer, method });
      try {
        this.#write({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error);
      }
    });
  }

  async discoverSpaceTools() {
    if (!this.#threadId) throw new Error("App Server client has not been started");
    const inventory = await this.request("mcpServerStatus/list", {
      threadId: this.#threadId,
      detail: "toolsAndAuthOnly",
      limit: 100,
    });
    const server = inventory?.data?.find((entry) => entry?.name === "codex_apps");
    if (!server) {
      const names = Array.isArray(inventory?.data)
        ? inventory.data.map((entry) => entry?.name).filter(Boolean).join(", ")
        : "none";
      throw new Error(`codex_apps is not registered for this session (servers: ${names})`);
    }
    if (server.toolsError) throw new Error(`codex_apps tool discovery failed: ${server.toolsError}`);
    if (!server.tools || typeof server.tools !== "object" || Array.isArray(server.tools)) {
      throw new Error("codex_apps returned an invalid tool catalog");
    }
    this.serverStatus = server;
    return Object.values(server.tools).filter(
      (tool) => typeof tool?.name === "string" && tool.name.startsWith(SPACE_TOOL_PREFIX),
    );
  }

  async callTool(upstreamName, args = {}) {
    if (typeof upstreamName !== "string" || !upstreamName.startsWith(SPACE_TOOL_PREFIX)) {
      throw new Error(`Only ${SPACE_TOOL_PREFIX}* tools may be called`);
    }
    if (SERIALIZED_ARTIFACT_TOOLS.has(upstreamName)) {
      if (!args || typeof args !== "object" || Array.isArray(args)
        || typeof args.page_id !== "string" || !args.page_id.trim()) {
        throw new Error(`${upstreamName} requires a non-empty string page_id`);
      }
      return this.#serializePageCall(args.page_id, () => this.#forwardCall(upstreamName, args));
    }
    return this.#forwardCall(upstreamName, args);
  }

  async #forwardCall(upstreamName, args) {
    if (!this.#threadId) throw new Error("App Server client has not been started");
    const result = await this.request("mcpServer/tool/call", {
      threadId: this.#threadId,
      server: "codex_apps",
      tool: upstreamName,
      arguments: args,
    });
    return normalizeToolResult(result);
  }

  #serializePageCall(pageId, operation) {
    const previous = this.#pageCalls.get(pageId) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const tail = result.then(() => undefined, () => undefined);
    this.#pageCalls.set(pageId, tail);
    return result.finally(() => {
      if (this.#pageCalls.get(pageId) === tail) this.#pageCalls.delete(pageId);
    });
  }

  close() {
    if (!this.#closePromise) this.#closePromise = this.#close();
    return this.#closePromise;
  }

  async #close() {
    this.#closed = true;
    this.#rejectPending(new AppServerError("App Server client closed", { code: "CLOSED" }));
    this.#lines?.close();
    const child = this.#child;
    if (!child) return;
    child.stdin.end();
    if (this.#exited) return;

    child.kill("SIGTERM");
    let timer;
    const grace = new Promise((resolve) => {
      timer = setTimeout(resolve, this.killTimeoutMs);
    });
    try {
      await Promise.race([this.#exitPromise, grace]);
      if (!this.#exited) child.kill("SIGKILL");
    } finally {
      clearTimeout(timer);
    }
  }

  #notify(method, params) {
    this.#write({ method, params });
  }

  #write(message) {
    if (this.#closed) throw new AppServerError("App Server client is closed", { code: "CLOSED" });
    this.#child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #onLine(line) {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.#fail(new AppServerError("App Server emitted invalid JSON-RPC", { code: "INVALID_RPC" }));
      return;
    }
    if (!message || typeof message !== "object" || !this.#pending.has(message.id)) return;
    const pending = this.#pending.get(message.id);
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      const code = message.error.code ?? "RPC_ERROR";
      const detail = message.error.message ?? "Unknown JSON-RPC error";
      pending.reject(new AppServerError(`${pending.method} failed (${code}): ${detail}`, {
        code,
        method: pending.method,
        data: message.error.data,
      }));
    } else {
      pending.resolve(message.result);
    }
  }

  #onExit(code, signal) {
    if (this.#exited) return;
    this.#exited = true;
    if (!this.#closed) {
      this.#fail(new AppServerError(
        `App Server exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"})${this.#diagnosticSuffix()}`,
        { code: "PROCESS_EXIT" },
      ));
    }
    this.#resolveExit();
  }

  #fail(error) {
    if (!this.#failure) this.#failure = error;
    this.#rejectPending(this.#failure);
  }

  #rejectPending(error) {
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.#pending.clear();
  }

  #diagnosticSuffix() {
    return this.#diagnostics ? `\nApp Server diagnostics:\n${this.#diagnostics}` : "";
  }
}

export async function connectAppServer(options = {}) {
  const client = new AppServerClient(options);
  try {
    await client.start();
    return client;
  } catch (error) {
    try {
      await client.close();
    } catch (closeError) {
      error.closeError = closeError;
    }
    throw error;
  }
}
