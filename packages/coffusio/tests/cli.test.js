import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, "src", "cli.js");

function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd: root });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    return { status: error.status, stdout: error.stdout || "", stderr: error.stderr || "" };
  }
}

test("preview CLI prints one JSON document describing the injection", () => {
  const result = run(["--text", "冷咖啡 脱壳加固", "--json"]);
  assert.equal(result.status, 0);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.injected, true);
  assert.ok(payload.instruction.includes("COFFUSIO:BEGIN v=0.4.0"));
  assert.ok(payload.instruction.includes("cra-unpack"));
  assert.equal(payload.instructionChars, payload.instruction.length);
});

test("preview CLI reports why manual activation skipped a turn", () => {
  const result = run(["--text", "随便聊聊", "--activation-mode", "manual", "--json"]);
  assert.equal(result.status, 2);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.injected, false);
  assert.match(payload.reason, /manual/);
});

test("preview CLI support all four wire protocols and option overrides", () => {
  for (const protocol of ["chat", "responses", "anthropic", "gemini"]) {
    const result = run(["--text", "冷咖啡 检查这个域名", "--protocol", protocol, "--channel", "network", "--work-mode", "reconstruct", "--json"]);
    assert.equal(result.status, 0, protocol + ": " + result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.protocol, protocol);
    assert.equal(payload.workMode, "reverse");
    assert.ok(payload.instruction.includes("COFFUSIO:BEGIN"));
  }
  const showBody = run(["--text", "冷咖啡", "--show-body", "--json"]);
  assert.equal(showBody.status, 0);
  assert.ok(JSON.parse(showBody.stdout).injectedBody.messages.length >= 2);
});

test("preview CLI rejects bad arguments with a JSON error", () => {
  const result = run(["--nope", "1", "--json"]);
  assert.equal(result.status, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, false);
  assert.equal(payload.code, "invalid_arguments");
  assert.match(payload.message, /unknown option/);
});