// Optional real-client probes. Only synthetic prompts, temporary homes, no
// tools, and a loopback fake API are used. Never read the user's agent config.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { once } from "node:events";

function cleanEnvironment(env, home) {
  const isolated = { ...env };
  for (const key of Object.keys(isolated)) {
    if (/^(ANTHROPIC_|CLAUDE|OPENAI_|CODEX_)/i.test(key)) delete isolated[key];
  }
  return { ...isolated, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"), NO_PROXY: "127.0.0.1,localhost", DO_NOT_TRACK: "1" };
}

export async function probeClaude({ binary, gateway, sandbox }) {
  const directory = join(sandbox, "claude-client");
  const home = join(directory, "home");
  const cwd = join(directory, "workspace");
  await mkdir(home, { recursive: true }); await mkdir(cwd);
  const model = "native-claude/test-model";
  const env = { ...cleanEnvironment(process.env, home), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    ANTHROPIC_API_KEY: "local-test-key", ANTHROPIC_BASE_URL: gateway,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: model, ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: "100000" };
  const version = (await promisify(execFile)(binary, ["--version"], { env, cwd, windowsHide: true })).stdout.trim();
  const child = spawn(binary, ["--bare", "--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
    "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands",
    "--no-session-persistence", "--setting-sources", "", "--model", model, "--autocompact", "100000",
    "--debug-file", join(directory, "debug.log")], { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "", lines = "", waiter;
  const results = [];
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdout.on("data", chunk => {
    stdout += chunk; lines += chunk;
    let index;
    while ((index = lines.indexOf("\n")) >= 0) {
      const line = lines.slice(0, index); lines = lines.slice(index + 1);
      let value; try { value = JSON.parse(line); } catch { continue; }
      if (value.type === "result" && waiter) {
        const pending = waiter; waiter = undefined; results.push(value); pending.resolve(value);
      }
    }
  });
  child.on("error", error => waiter?.reject(error));
  child.on("exit", code => waiter?.reject(new Error(`Claude exited ${code}: ${stderr.slice(-2000)} ${stdout.slice(-2000)}`)));
  try {
    for (let turn = 1; turn <= 16; turn++) {
      let timer;
      const next = new Promise((resolve, reject) => {
        waiter = { resolve, reject };
        timer = setTimeout(() => reject(new Error(`Claude turn ${turn} timed out: ${stderr.slice(-1500)} ${stdout.slice(-1500)}`)), 45000);
      });
      child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: `Acceptance turn ${turn}. Reply OK only; do not use tools.` } }) + "\n");
      const result = await next.finally(() => clearTimeout(timer));
      assert.equal(result.is_error, false, `Claude turn ${turn}: ${JSON.stringify(result)}`);
    }
    child.stdin.end();
    await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 3000))]);
    return { version, turns: results.length, directory };
  } finally {
    if (child.exitCode === null) child.kill();
    await writeFile(join(directory, "stdout.jsonl"), stdout);
    await writeFile(join(directory, "stderr.log"), stderr);
  }
}

export async function probeCodex({ binary, gateway, sandbox }) {
  const directory = join(sandbox, "codex-client");
  const home = join(directory, "home");
  const cwd = join(directory, "workspace");
  await mkdir(home, { recursive: true }); await mkdir(cwd);
  const env = { ...cleanEnvironment(process.env, home), CODEX_HOME: join(home, ".codex"), LOCAL_API_KEY: "local-test-key" };
  await mkdir(env.CODEX_HOME);
  const exec = promisify(execFile);
  const version = (await exec(binary, ["--version"], { env, cwd, windowsHide: true })).stdout.trim();
  const config = ["-c", 'model_provider="local"', "-c", 'model="native-codex/test-model"',
    "-c", `model_providers.local={name="Loopback acceptance",base_url="${gateway}/v1",wire_api="responses",env_key="LOCAL_API_KEY"}`,
    "-c", "model_context_window=200000", "-c", "model_auto_compact_token_limit=100000", "-c", 'approval_policy="never"', "-c", 'sandbox_mode="read-only"'];
  for (let turn = 1; turn <= 16; turn++) {
    const args = [...config, "exec", ...(turn > 1 ? ["resume", "--last"] : []), "--skip-git-repo-check", "--json", `Acceptance turn ${turn}. Reply OK only; do not use tools.`];
    try {
      const pending = exec(binary, args, { env, cwd, windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024 });
      pending.child.stdin.end();
      const result = await pending;
      await writeFile(join(directory, `turn-${turn}.jsonl`), result.stdout);
      await writeFile(join(directory, `turn-${turn}.log`), result.stderr);
    } catch (error) {
      await writeFile(join(directory, `turn-${turn}.log`), `${error.stderr ?? ""}\n${error.stdout ?? ""}`);
      throw error;
    }
  }
  return { version, turns: 16, directory };
}
