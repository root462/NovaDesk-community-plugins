import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Writable } from "node:stream";
import test from "node:test";
import { clipboardCandidates, copyText } from "../lib/clipboard.mjs";

function fakeSpawn(behaviors = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const behavior = behaviors[command] || { code: 0 };
    const child = new EventEmitter();
    child.stdin = new Writable({
      write(chunk, _encoding, callback) {
        behavior.input = (behavior.input || "") + chunk.toString("utf8");
        callback();
      },
    });
    child.stderr = new EventEmitter();
    child.kill = () => {
      child.killed = true;
    };
    child.stdin.on("finish", () => {
      setImmediate(() => {
        if (behavior.stderr) child.stderr.emit("data", Buffer.from(behavior.stderr));
        if (behavior.error) {
          const error = new Error("spawn failed");
          error.code = behavior.error;
          child.emit("error", error);
          return;
        }
        if (behavior.hang) return;
        child.emit("close", behavior.code ?? 0);
      });
    });
    calls.push({ command, args, options });
    return child;
  };
  return { spawnImpl, calls };
}

test("按平台和会话选择剪贴板工具", () => {
  assert.deepEqual(clipboardCandidates("darwin", {}).map((entry) => entry.command), ["pbcopy"]);
  assert.deepEqual(clipboardCandidates("win32", {}).map((entry) => entry.command), ["powershell.exe"]);
  assert.deepEqual(
    clipboardCandidates("linux", { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" }).map(
      (entry) => entry.command,
    ),
    ["wl-copy", "xclip"],
  );
  assert.deepEqual(
    clipboardCandidates("linux", { DISPLAY: ":0" }).map((entry) => entry.command),
    ["xclip", "wl-copy"],
  );
  assert.deepEqual(
    clipboardCandidates("linux", {}).map((entry) => entry.command),
    ["wl-copy", "xclip"],
  );
});

test("正文按原样经 stdin 传入，成功由退出码决定", async () => {
  const text = "第一行\r\n  缩进\n\tTab 😀 **Markdown**";
  const behaviors = { "wl-copy": { code: 0 } };
  const { spawnImpl, calls } = fakeSpawn(behaviors);
  const result = await copyText(text, {
    platform: "linux",
    env: { WAYLAND_DISPLAY: "wayland-0" },
    spawnImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(result.command, "wl-copy");
  assert.equal(calls[0].command, "wl-copy");
  assert.deepEqual(calls[0].args, []);
  assert.equal(calls[0].options.stdio[0], "pipe");
  assert.equal(behaviors["wl-copy"].input, text);
});

test("命令不存在时尝试下一个工具", async () => {
  const { spawnImpl, calls } = fakeSpawn({
    "wl-copy": { error: "ENOENT" },
    xclip: { code: 0 },
  });
  const result = await copyText("文本", {
    platform: "linux",
    env: { WAYLAND_DISPLAY: "wayland-0" },
    spawnImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(result.command, "xclip");
  assert.deepEqual(calls.map((call) => call.command), ["wl-copy", "xclip"]);
});

test("命令失败时报告 stderr 和退出码", async () => {
  const { spawnImpl } = fakeSpawn({
    "wl-copy": { code: 3, stderr: "no clipboard" },
    xclip: { code: 4, stderr: "no display" },
  });
  const result = await copyText("文本", {
    platform: "linux",
    env: { WAYLAND_DISPLAY: "wayland-0" },
    spawnImpl,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /wl-copy: no clipboard/);
  assert.match(result.error, /xclip: no display/);
});

test("超时会结束命令并报告失败", async () => {
  const { spawnImpl } = fakeSpawn({ "wl-copy": { hang: true } });
  const result = await copyText("文本", {
    platform: "linux",
    env: { WAYLAND_DISPLAY: "wayland-0" },
    spawnImpl,
    timeoutMs: 20,
    candidates: [{ command: "wl-copy", args: [] }],
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /超时/);
});
