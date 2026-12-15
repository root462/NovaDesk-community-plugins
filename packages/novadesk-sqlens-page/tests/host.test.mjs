/**
 * 宿主生命周期测试：确认插件加载不被端口绑定或 daemon 启动阻塞，
 * 且宿主运行期间不向插件目录写入任何文件。
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startHost } from "../lib/host.mjs";

/**
 * 创建临时页面目录与配置目录，测试结束后整体删除。
 *
 * @returns {{pageDir:string, dataDir:string, cleanup:Function}} 临时目录
 */
function tempDirs() {
  const root = mkdtempSync(join(tmpdir(), "sqlens-host-"));
  const pageDir = join(root, "page");
  const dataDir = join(root, "data");
  mkdirSync(pageDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  return {
    pageDir,
    dataDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/**
 * 发起一次本机 HTTP 请求，返回状态、响应头与文本内容。
 *
 * @param {number} port 宿主端口
 * @param {string} path 请求路径
 * @param {Record<string,string>} headers 额外请求头
 * @returns {Promise<{status:number, headers:object, body:string}>} 响应
 */
function request(port, path, headers = {}) {
  return new Promise((resolveRequest, rejectRequest) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path,
      method: "GET",
      headers,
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
    req.end();
  });
}

/**
 * 申请一个当前空闲的本机端口，随后立即释放。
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
 * 临时设置环境变量，返回恢复函数。
 *
 * @param {Record<string,string|undefined>} values 变量表
 * @returns {Function} 恢复函数
 */
function withEnv(values) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) { delete process.env[key]; }
    else { process.env[key] = value; }
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) { delete process.env[key]; }
      else { process.env[key] = value; }
    }
  };
}

/**
 * 生成宿主测试使用的 MCP 环境变量。
 *
 * 把端口、共享令牌与 Library 全部指向临时目录，避免测试启动真实 MCP
 * 服务并改写用户 `~/.config/novadesk/library.json`。
 *
 * @param {{dataDir:string}} dirs 临时目录
 * @param {number} mcpPort 测试用 MCP 端口
 * @returns {Record<string,string>} 环境变量表
 */
function mcpEnv(dirs, mcpPort) {
  return {
    SQLENS_MCP_PORT: String(mcpPort),
    SQLENS_MCP_TOKEN_FILE: join(dirs.dataDir, "mcp-token"),
    SQLENS_LIBRARY_FILE: join(dirs.dataDir, "library.json"),
  };
}

test("startHost 立即返回，页面目录不产生文件", async () => {
  const dirs = tempDirs();
  const mcpPort = await freePort();
  const restoreEnv = withEnv({
    SQLENS_BIND_DELAY_MS: "0",
    SQLENS_PAGE_CONFIG: dirs.dataDir,
    ...mcpEnv(dirs, mcpPort),
  });
  try {
    const started = Date.now();
    const host = startHost({ port: 0, pageDir: dirs.pageDir });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 500, `startHost 不应阻塞，实际 ${elapsed}ms`);
    assert.equal(typeof host.tools, "object");
    assert.equal(Object.keys(host.tools).length, 11);

    const port = await host.ready;
    assert.ok(Number.isInteger(port) && port > 0);
    assert.deepEqual(readdirSync(dirs.pageDir), [], "宿主不得向插件目录写文件");

    const root = await request(port, "/");
    assert.equal(root.status, 302);
    assert.match(String(root.headers.location), /^\/app\/#t=[0-9a-f]+/);
    assert.equal(root.headers["cache-control"], "no-store");

    const denied = await request(port, "/api/health");
    assert.equal(denied.status, 401);

    const health = await request(port, "/api/health", {
      authorization: `Bearer ${host.token}`,
    });
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).ok, true);
    assert.equal(host.daemonStarted, true);
    assert.deepEqual(readdirSync(dirs.pageDir), [], "启动 daemon 后仍不得写插件目录");

    await host.close();
  } finally {
    restoreEnv();
    dirs.cleanup();
  }
});

test("普通加载不创建 daemon，close 释放端口", async () => {
  const dirs = tempDirs();
  const mcpPort = await freePort();
  const restoreEnv = withEnv({
    SQLENS_BIND_DELAY_MS: "0",
    SQLENS_PAGE_CONFIG: dirs.dataDir,
    ...mcpEnv(dirs, mcpPort),
  });
  try {
    const host = startHost({ port: 0, pageDir: dirs.pageDir });
    const port = await host.ready;
    assert.equal(host.daemonStarted, false, "未打开页面时不应启动 daemon");
    assert.deepEqual(readdirSync(dirs.pageDir), []);

    await host.close();
    await assert.rejects(request(port, "/"), /ECONNREFUSED/);
  } finally {
    restoreEnv();
    dirs.cleanup();
  }
});

test("共享令牌写入 0600，多个实例复用同一令牌", async () => {
  const dirs = tempDirs();
  const mcpPort = await freePort();
  const restoreEnv = withEnv({
    SQLENS_BIND_DELAY_MS: "0",
    SQLENS_PAGE_CONFIG: dirs.dataDir,
    ...mcpEnv(dirs, mcpPort),
  });
  try {
    const first = startHost({ port: 0, pageDir: dirs.pageDir });
    const second = startHost({ port: 0, pageDir: dirs.pageDir });
    await Promise.all([first.ready, second.ready]);

    assert.equal(first.token, second.token, "同一台机器上的实例必须共享页面令牌");
    assert.match(first.token, /^[0-9a-f]{48}$/);
    const mode = statSync(join(dirs.dataDir, "page-token")).mode & 0o777;
    assert.equal(mode, 0o600);

    await first.close();
    await second.close();
  } finally {
    restoreEnv();
    dirs.cleanup();
  }
});

test("端口被同插件实例占用时接管，不重复启动 daemon", async () => {
  const dirs = tempDirs();
  const port = await freePort();
  const mcpPort = await freePort();
  const restoreEnv = withEnv({
    SQLENS_BIND_DELAY_MS: "0",
    SQLENS_PAGE_CONFIG: dirs.dataDir,
    SQLENS_EXTERNAL_POLL_MS: "50",
    ...mcpEnv(dirs, mcpPort),
  });
  const owner = startHost({ port, pageDir: dirs.pageDir });
  let adopter = null;
  try {
    assert.equal(await owner.ready, port);
    const health = await request(port, "/health");
    assert.equal(health.status, 200);
    const payload = JSON.parse(health.body);
    assert.equal(payload.server, "novadesk-sqlens");
    assert.equal(payload.port, port);
    assert.match(payload.token, /^[0-9a-f]{16}$/);

    adopter = startHost({ port, pageDir: dirs.pageDir });
    assert.equal(await adopter.ready, port, "第二个实例应复用同一端口");
    assert.equal(adopter.daemonStarted, false, "接管方不应启动自己的 daemon");

    const tools = Object.keys(adopter.tools);
    assert.equal(tools.length, 11);
    const result = await adopter.tools.list_connections.execute({}, {});
    assert.ok(Array.isArray(result.connections), "接管方应能通过共享服务调用工具");

    await adopter.close();
    assert.equal((await request(port, "/health")).status, 200, "接管方关闭不应影响宿主实例");
  } finally {
    if (adopter) { await adopter.close(); }
    await owner.close();
    restoreEnv();
    dirs.cleanup();
  }
});

test("接管方在宿主退出后接管端口并启动自己的 daemon", async () => {
  const dirs = tempDirs();
  const port = await freePort();
  const mcpPort = await freePort();
  const restoreEnv = withEnv({
    SQLENS_BIND_DELAY_MS: "0",
    SQLENS_PAGE_CONFIG: dirs.dataDir,
    SQLENS_EXTERNAL_POLL_MS: "50",
    ...mcpEnv(dirs, mcpPort),
  });
  const owner = startHost({ port, pageDir: dirs.pageDir });
  let adopter = null;
  try {
    assert.equal(await owner.ready, port);
    adopter = startHost({ port, pageDir: dirs.pageDir });
    assert.equal(await adopter.ready, port);
    assert.equal(adopter.daemonStarted, false);

    await owner.close();

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      try {
        const health = await request(port, "/health");
        if (health.status === 200) { break; }
      } catch {
        /* 端口尚未重新绑定 */
      }
      await new Promise(resolveWait => setTimeout(resolveWait, 50));
    }

    const health = await request(port, "/health");
    assert.equal(health.status, 200, "接管方应在宿主退出后重新监听端口");
    const payload = JSON.parse(health.body);
    assert.equal(payload.server, "novadesk-sqlens");

    const result = await adopter.tools.list_connections.execute({}, {});
    assert.ok(Array.isArray(result.connections));
    assert.equal(adopter.daemonStarted, true, "接管方应启动自己的 daemon");
  } finally {
    if (adopter) { await adopter.close(); }
    await owner.close();
    restoreEnv();
    dirs.cleanup();
  }
});

test("陌生服务占用端口时不接管，等其退出后再绑定", async () => {
  const dirs = tempDirs();
  const port = await freePort();
  const mcpPort = await freePort();
  const foreign = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ server: "someone-else" }));
  });
  await new Promise(resolveListen => foreign.listen(port, "127.0.0.1", resolveListen));

  const restoreEnv = withEnv({
    SQLENS_BIND_DELAY_MS: "0",
    SQLENS_PAGE_CONFIG: dirs.dataDir,
    ...mcpEnv(dirs, mcpPort),
  });
  let host = null;
  try {
    host = startHost({ port, pageDir: dirs.pageDir });
    await new Promise(resolveWait => setTimeout(resolveWait, 200));
    assert.equal(host.port, port);
    const foreignHealth = await request(port, "/health");
    assert.equal(JSON.parse(foreignHealth.body).server, "someone-else", "不应接管陌生服务");

    await new Promise(resolveClose => foreign.close(resolveClose));
    assert.equal(await host.ready, port, "陌生服务退出后应自行绑定端口");
    const payload = JSON.parse((await request(port, "/health")).body);
    assert.equal(payload.server, "novadesk-sqlens");
  } finally {
    if (host) { await host.close(); }
    try { foreign.close(); } catch { /* 已关闭 */ }
    restoreEnv();
    dirs.cleanup();
  }
});
