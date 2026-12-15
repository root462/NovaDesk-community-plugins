import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, win32 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Runner } from "./runner.mjs";
import { dataDir, newer, version } from "./storage.mjs";

export { validateConfig } from "./storage.mjs";

export function createService({ dir = dataDir, runner = new Runner(dir), stop = () => {} } = {}) {
  const root = new URL("./public/", import.meta.url), shared = new URL("./page/", import.meta.url);
  const handler = async (request, response) => {
    const send = (code, body) => {
      response.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(body));
    };
    try {
      const host = request.headers.host;
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host || "")) return send(403, { error: "只接受本机访问" });
      const origin = request.headers.origin;
      if (origin && ![`http://${host}`].includes(origin)) return send(403, { error: "拒绝跨站请求" });
      const url = new URL(request.url, `http://${host}`);
      if (request.method === "GET" && url.pathname === "/api/status") return send(200, runner.status());
      if (request.method === "GET" && url.pathname === "/api/board") return send(200, runner.boardView());
      if (request.method === "GET" && ["/", "/app.js", "/style.css", "/board.js", "/board.css", "/usage.js", "/usage.css", "/icon.svg"].includes(url.pathname)) {
        const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        const type = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" }[file.split(".").pop()];
        response.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
        // The board renderer is shared with NovaDesk's page, which may only load files from page/.
        return response.end(readFileSync(new URL(file, /^(board|usage)\./.test(file) || file === "icon.svg" ? shared : root)));
      }
      if (request.method !== "POST") return send(404, { error: "未知地址" });
      if (request.headers["x-workbuddy-plus"] !== "1" || !request.headers["content-type"]?.startsWith("application/json")) return send(403, { error: "缺少操作请求头" });
      let body = "";
      for await (const chunk of request) {
        body += chunk;
        if (Buffer.byteLength(body) > 65536) return send(413, { error: "请求过大" });
      }
      const value = JSON.parse(body);
      if (url.pathname === "/api/run") {
        if (value.accounts !== undefined && (!Array.isArray(value.accounts) || value.accounts.some(a => typeof a !== "string"))) throw new Error("账号列表无效");
        return send(202, runner.submit(value.actions || [value.action], value.accounts, "manual", { task: value.task }));
      }
      if (url.pathname === "/api/config") {
        const config = runner.updateConfig(value);
        runner.publish();
        return send(200, config);
      }
      if (url.pathname === "/api/retry") return send(202, runner.retry(value.id));
      if (url.pathname === "/api/cancel") { runner.cancel(value.id); return send(200, { cancelled: true }); }
      if (url.pathname === "/api/board") {
        runner.boardStale = true;
        runner.refreshBoard(0, value.accounts).catch(e => console.error(e));
        return send(202, runner.boardView());
      }
      if (url.pathname === "/api/page") return send(200, await runner.pageRequest(value));
      if (url.pathname === "/api/usage-history") {
        const status = runner.requestUsageHistory(value);
        runner.publish();
        return send(202, status);
      }
      if (url.pathname === "/api/relogin") return send(202, runner.relogin(value.realm, value.account, value.noOpen));
      if (url.pathname === "/api/login") return send(202, runner.login(value.realm));
      if (url.pathname === "/api/page-target") return send(200, runner.addPageTarget(value.file));
      // A plugin updated to a newer version asks this service to step aside so
      // it can start its own code; never with a job in flight.
      if (url.pathname === "/api/handoff") {
        if (!newer(value.version, version)) return send(409, { error: `当前服务已是 ${version}`, version });
        if (runner.working()) return send(409, { error: "有任务正在执行，稍后再换新版本", version, busy: true });
        send(202, { stopping: true, version });
        return stop();
      }
      return send(404, { error: "未知地址" });
    } catch (e) { send(400, { error: e.message }); }
  };
  return { server: createServer(handler), runner, handler };
}

export const portTaken = (port, why) => `端口 ${port} 无法使用（${why}），也没有 WorkBuddy Plus 在上面应答：可能被其他程序占用，或在 Windows 系统保留的端口范围内（netsh interface ipv4 show excludedportrange protocol=tcp 可查看）。换一个端口：novadesk plugin options <novadesk plugin list 中的插件名> '{"port":4389}'，或设置环境变量 WORKBUDDY_PLUS_PORT`;

// Whether the service on port is a WorkBuddy Plus: anything else there, or nothing, is not.
export async function answering(port, fetcher = fetch) {
  try {
    const response = await fetcher(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(3000) });
    return response.ok && !!(await response.json())?.config;
  } catch { return false; }
}

function readLock(lock) {
  try {
    const names = readdirSync(lock), [name] = names;
    if (!names.length) return { empty: true };
    if (names.length !== 1 || !/^[\da-f-]{36}$/.test(name)) return {};
    return { name, owner: JSON.parse(readFileSync(join(lock, name), "utf8")) };
  } catch (e) { if (e.code === "ENOENT") return { gone: true }; throw e; }
}

const kernelLock = () => process.platform === "linux" && ["/usr/bin/flock", "/bin/flock"].find(file => existsSync(file));

function holdLease(dir, flock) {
  // Never unlink this inode. flock locks the open file description shared
  // with the child, and the kernel releases it even on SIGKILL.
  const fd = openSync(join(dir, ".service-lease"), constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  let held = false;
  try {
    if (!fstatSync(fd).isFile()) throw new Error("Invalid service lease file");
    const result = spawnSync(flock, ["-x", "-n", "-E", "75", "3"], { stdio: ["ignore", "ignore", "ignore", fd], timeout: 3000 });
    if (result.status === 75) return null;
    if (result.status !== 0) throw result.error || new Error("flock failed");
    held = true;
    return () => closeSync(fd);
  } finally { if (!held) closeSync(fd); }
}

function claimDataDir(dir, port) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const flock = kernelLock();
  if (!flock) return claimMarker(dir, port);
  const unlock = holdLease(dir, flock);
  if (!unlock) return { port: readLock(join(dir, ".service-lock")).owner?.port };
  let marker;
  try {
    marker = claimMarker(dir, port, true);
    if (!marker.release) return marker;
    return { release: () => { try { marker.release(); } finally { unlock(); } } };
  } finally { if (!marker?.release) unlock(); }
}

// Legacy containers did not hold the kernel lease. Only the operator can
// attest that all those writers are stopped; the lease protects against
// current versions starting while the marker is being moved.
export function recoverLegacyLock(dir) {
  const flock = kernelLock();
  if (!flock) throw new Error("恢复旧锁需要 Linux 的 flock");
  const lock = join(dir, ".service-lock");
  if (!lstatSync(lock, { throwIfNoEntry: false })?.isDirectory()) throw new Error("没有可恢复的旧版后台锁目录");
  const unlock = holdLease(dir, flock);
  if (!unlock) throw new Error("仍在使用数据目录：先停止所有共用该目录的后台");
  try {
    const { owner, name } = readLock(lock);
    if (!name || !owner || typeof owner.host !== "string" || !owner.host || !Number.isInteger(owner.pid) || owner.pid <= 0 || owner.lock !== undefined) {
      throw new Error("不是可识别的旧版后台锁，未移动任何文件");
    }
    // A visible live PID is reason to refuse, but an invisible PID is never
    // proof that an older container on the same volume has stopped.
    if (owner.host === hostname()) {
      let alive = true;
      try { process.kill(owner.pid, 0); }
      catch (e) { if (e.code === "ESRCH") alive = false; else throw e; }
      if (alive) throw new Error("旧版后台可能仍在使用数据目录，未移动锁");
    }
    const backup = mkdtempSync(join(dir, ".service-lock-backup-"));
    const target = join(backup, ".service-lock");
    try { renameSync(lock, target); }
    catch (e) { rmdirSync(backup); throw e; }
    return target;
  } finally { unlock(); }
}

export function windowsProcessStart(pid, run = spawnSync, systemRoot = process.env.SystemRoot) {
  if (!systemRoot || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
  const powershell = win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = run(powershell, ["-NoProfile", "-NonInteractive", "-Command",
    // Some protected processes have no StartTime in Get-Process but do in CIM.
    // If neither yields a time, the caller must still keep the marker.
    `$started = (Get-Process -Id ${pid} -ErrorAction Stop).StartTime; if ($null -eq $started) { $started = (Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop).CreationDate }; if ($null -ne $started) { ([DateTimeOffset]$started).ToUnixTimeMilliseconds() }`
  ], { windowsHide: true, timeout: 2500, maxBuffer: 4096, encoding: "utf8" });
  const out = result.stdout?.trim();
  if (result.status !== 0 || !/^\d+$/.test(out ?? "")) return undefined;
  const started = Number(out);
  return Number.isSafeInteger(started) && started > 0 ? started : undefined;
}

export function macosProcessStart(pid, run = spawnSync) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
  const result = run("/bin/ps", ["-p", String(pid), "-o", "lstart="], {
    env: { LC_ALL: "C", TZ: "UTC0" }, timeout: 2500, maxBuffer: 4096, encoding: "utf8",
  });
  const value = result.status === 0 && /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +([0-9]{1,2}) ([0-9]{2}:[0-9]{2}:[0-9]{2}) ([0-9]{4})$/.exec(result.stdout?.trim() ?? "");
  if (!value) return undefined;
  const [, weekday, month, day, time, year] = value;
  const utc = `${weekday}, ${day.padStart(2, "0")} ${month} ${year} ${time} GMT`;
  const started = new Date(utc);
  if (+started > 0 && started.toUTCString() === utc) return +started;
}

export function claimMarker(dir, port, kernel = false, {
  platform = process.platform, processStart = platform === "darwin" ? macosProcessStart : windowsProcessStart,
} = {}) {
  const lock = join(dir, ".service-lock"), stage = mkdtempSync(join(dir, ".service-lock-"));
  const marker = randomUUID(), host = hostname();
  const drop = name => {
    if (name) rmSync(join(lock, name), { force: true });
    try { rmdirSync(lock); }
    catch (e) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(e.code)) throw e; }
  };
  try {
    // Older releases reject pid 0 rather than mistaking a container PID for
    // one in their own namespace. Only a kernel lock holder can reap this marker.
    const self = kernel ? { host, pid: 0, port, lock: "flock-v1" } : { host, pid: process.pid, port };
    writeFileSync(join(stage, marker), JSON.stringify(self), { mode: 0o600 });
    for (let attempt = 0; attempt < 4; attempt++) {
      // Publish a nonempty directory atomically. A stale contender can only
      // unlink the old owner's unique marker, then remove an empty directory.
      try { renameSync(stage, lock); return { release: () => drop(marker) }; }
      catch (e) { if (!["ENOTEMPTY", "EEXIST", "EPERM", "EACCES"].includes(e.code)) throw e; }
      const { owner, name, empty, gone } = readLock(lock);
      if (gone) continue;
      if (empty) { drop(); continue; }
      if (kernel && owner?.lock === "flock-v1" && owner.pid === 0) { drop(name); continue; }
      // A legacy PID is not proof of liveness across container namespaces,
      // even when the hostname matches. Allow orderly handoff, not deletion.
      if (kernel && Number.isInteger(owner?.pid) && owner.pid > 0) return { port: owner.host === host ? owner.port : undefined, legacyLock: true };
      if (owner?.host !== host || !Number.isInteger(owner.pid) || owner.pid <= 0) return {};
      try { process.kill(owner.pid, 0); }
      catch (e) { if (e.code === "ESRCH") { drop(name); continue; } }
      if (platform === "win32" || platform === "darwin") {
        const file = lstatSync(join(lock, name), { throwIfNoEntry: false });
        if (!file) continue;
        // A live owner must predate its unique marker. Allow a little room
        // for time precision; an unavailable or ambiguous answer keeps the lock.
        if (file.isFile() && file.birthtimeMs > 0 && processStart(owner.pid) > file.birthtimeMs + 1000) {
          drop(name); continue;
        }
      }
      return { port: owner.port };
    }
    return {};
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.WORKBUDDY_PLUS_PORT || 3439);
  // The port is taken before the runner is made: making one marks running
  // jobs interrupted, which must not happen to another service's jobs. Both
  // the LaunchAgent and the NovaDesk plugin may start a service at login; the
  // one that loses waits instead of exiting, so launchd doesn't respawn it in
  // a loop, and takes over if the other stops.
  const server = createServer();
  let interval, waiting = false;
  server.on("error", async e => {
    if (!["EADDRINUSE", "EACCES"].includes(e.code)) throw e;
    // Only a WorkBuddy Plus answering there is worth waiting for. Windows
    // refuses a port inside its reserved ranges (netsh excludedportrange) as
    // denied or as taken, with nothing listening: waiting would never end,
    // and each plugin load would start one more waiting process.
    if (e.code === "EADDRINUSE" && await answering(port)) {
      // Independent Windows launches can race. Only the listener needs to live.
      if (process.env.WORKBUDDY_PLUS_WINDOWS_LAUNCH === "1") process.exit(0);
      if (!waiting) console.log(`端口 ${port} 已有 WorkBuddy Plus 在运行，本进程待命，等它退出后接手`);
      waiting = true;
      setTimeout(() => server.listen(port, "127.0.0.1"), 5000);
      return;
    }
    console.error(portTaken(port, e.code));
    process.exit(1);
  });
  const start = async () => {
    let ownership;
    try {
      const deadline = Date.now() + 3300;
      ownership = claimDataDir(dataDir, port);
      // During handoff the old listener can close just before its process exits.
      while (!ownership.release && ownership.port === port && Date.now() < deadline) {
        await delay(100);
        ownership = claimDataDir(dataDir, port);
      }
    } catch (e) {
      console.error(`WorkBuddy Plus 无法锁定数据目录（${e.code || e.name}）`);
      process.exit(1);
    }
    if (!ownership.release) {
      console.error("WorkBuddy Plus 数据目录已被另一个后台使用：请让 NovaDesk 和后台使用同一端口，或为不同实例分别设置 WORKBUDDY_PLUS_DIR。");
      if (ownership.legacyLock) console.error("发现旧版后台锁。仅在确认所有共用此数据目录的旧后台都已停止后，才可移走旧的 .service-lock 目录再启动；不需要删除配置或状态文件。");
      process.exit(1);
    }
    process.once("exit", () => { try { ownership.release(); } catch {} });
    const stop = () => {
      console.log(`WorkBuddy Plus ${version}：插件已更新到新版本，本进程退出，由新版接手`);
      clearInterval(interval);
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    };
    const { runner, handler } = createService({ stop, runner: new Runner(dataDir, {}, { pageFile: fileURLToPath(new URL("./page/data.js", import.meta.url)), panel: `http://127.0.0.1:${port}` }) });
    console.log(`WorkBuddy Plus ${version}: http://127.0.0.1:${port}`);
    // Missing/malformed local files are startup errors, not empty account lists.
    runner.list();
    const beat = () => {
      runner.tick();
      // A wake from sleep shows a stale board until this catches up.
      // Credits move as one works, so the board is read again every few minutes.
      runner.refreshBoard(3 * 60_000).catch(e => console.error(e));
    };
    interval = setInterval(beat, 30_000);
    beat();
    // Deductions arrive within about a minute: a light read pulls only the
    // newest requests and folds them onto the board, between the full refreshes.
    const poll = setInterval(() => runner.heartbeat().catch(e => console.error(e)), 60_000);
    interval.heartbeat = poll;
    return handler;
  };
  server.once("listening", () => {
    const ready = start().catch(e => { console.error(e); process.exit(1); });
    // A request can arrive on the new listener before a handoff releases the lock.
    server.on("request", async (request, response) => {
      const handler = await ready;
      if (!response.destroyed) await handler(request, response);
    });
  });
  server.listen(port, "127.0.0.1");
  // A waiting process has nothing in flight; a serving one lets its calls finish.
  process.on("SIGTERM", () => { if (!interval) process.exit(0); clearInterval(interval); if (interval.heartbeat) clearInterval(interval.heartbeat); server.close(); });
}
