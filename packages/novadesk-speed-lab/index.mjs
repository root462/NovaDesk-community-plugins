// NovaDesk plugin entry (OpenCode v1 server form: export default { id, server }).
//
// Zero-configuration dynamic port allocation:
// - Importing this module has zero side effects (no port bind, no file write).
// - When NovaDesk's long-lived Bun host calls server():
//   1. Waits a brief debounce (900ms by default) so short-lived CLI commands (`novadesk ls`, etc.)
//      exit before binding a port or touching `page/session.js`.
//   2. Binds the local HTTP server on `127.0.0.1:0` (OS-assigned conflict-free ephemeral port).
//   3. Atomically writes `{ port, ts }` to `page/session.js` so the sandboxed iframe (`page/boot.js`)
//      discovers the exact live port automatically—no user-facing port option needed!
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./lib/server.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PAGE_DIR = join(ROOT, "page");
const SESSION_FILE = join(PAGE_DIR, "session.js");

let activeHost = null;

function writeSessionFile(port, tag) {
  try {
    mkdirSync(PAGE_DIR, { recursive: true });
    const payload = JSON.stringify({ v: 1, port, tag, pid: process.pid, ts: Date.now() });
    const tmp = join(PAGE_DIR, `.session-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
    writeFileSync(tmp, `globalThis.NovaDeskSpeedLabSession = ${payload};\n`, { mode: 0o600 });
    renameSync(tmp, SESSION_FILE);
  } catch {
    // ignore read-only filesystem edge cases
  }
}

function removeOwnSessionFile(tag) {
  try {
    const cur = readFileSync(SESSION_FILE, "utf8");
    if (cur.includes(tag)) unlinkSync(SESSION_FILE);
  } catch {
    // ignore
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

function cleanDeadSessionFile() {
  try {
    const cur = readFileSync(SESSION_FILE, "utf8");
    const m = cur.match(/\{.*\}/);
    if (!m) return;
    const data = JSON.parse(m[0]);
    if (data?.pid && data.pid !== process.pid && !pidAlive(data.pid)) {
      unlinkSync(SESSION_FILE);
    }
  } catch {
    // ignore
  }
}

export default {
  id: "novadesk-speed-lab",
  server: async (_input, options = {}) => {
    if (activeHost) return {};
    cleanDeadSessionFile();

    const delayMs =
      process.env.NOVADESK_SPEED_LAB_BIND_DELAY_MS !== undefined
        ? Number(process.env.NOVADESK_SPEED_LAB_BIND_DELAY_MS)
        : 800;

    const tag = randomBytes(8).toString("hex");
    activeHost = (async () => {
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      // Always prefer OS-assigned dynamic port (0) unless explicitly overridden via env/options
      const requestedPort = Number(options?.port || process.env.NOVADESK_SPEED_LAB_PORT || 0);
      const info = await startServer({ port: requestedPort });
      writeSessionFile(info.port, tag);

      // Keep timestamp fresh every 5s so boot.js knows this host is alive
      const beat = setInterval(() => writeSessionFile(info.port, tag), 5000);
      beat.unref?.();

      process.once("exit", () => {
        clearInterval(beat);
        removeOwnSessionFile(tag);
      });

      console.log(`[novadesk-speed-lab] listening on http://127.0.0.1:${info.port} (auto-assigned)`);
      return info;
    })().catch((err) => {
      console.error("[novadesk-speed-lab] failed to start:", err?.message || err);
      activeHost = null;
      return null;
    });

    return {};
  },
};
