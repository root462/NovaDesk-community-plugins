import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { sandboxCommand } from "./sandbox.mjs";
import { verifiedResult } from "./protocol.mjs";

export async function runSearch(search, key, options, signal) {
  const state = options.stateDir ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"),
    "novadesk-commandcode-search", "runs");
  if (!isAbsolute(state)) throw new Error("stateDir must be an absolute path");
  await mkdir(state, { recursive: true, mode: 0o700 });
  const run = await mkdtemp(join(state, "search-"));
  await chmod(run, 0o700);
  try {
    const command = sandboxCommand(options, run, key, search);
    const stdout = await collect(command, signal);
    const network = (await readFile(join(run, "network.jsonl"), "utf8")).trim()
      .split("\n").map((line) => JSON.parse(line));
    const result = verifiedResult(stdout, network);
    if (options.stateDir) {
      await writeFile(join(state, basename(run) + ".json"), JSON.stringify({
        query: search.query, model: "deepseek/deepseek-v4.1-flash", network, text: result.text, usage: result.usage,
      }, null, 2), { mode: 0o600 });
    }
    return result;
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error(error.message.replaceAll(key, "[redacted]"));
  } finally {
    await rm(run, { recursive: true, force: true });
  }
}

export function collect({ command, args, env }, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Search cancelled", "AbortError"));
    const child = spawn(command, args, { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    let size = 0, failure;
    const kill = () => {
      try { process.kill(-child.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") failure ??= error; }
    };
    const stop = (message) => { failure ??= new Error(message); kill(); };
    const abort = () => { failure ??= new DOMException("Search cancelled", "AbortError"); kill(); };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => stop("CLI exceeded 105 seconds"), 105000);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) stop("CLI output exceeded 8 MiB");
        else if (stream === child.stdout) stdout.push(chunk);
      });
    }
    child.on("error", (error) => { failure = error; });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      kill();
      if (failure) return reject(failure);
      if (code !== 0) return reject(new Error(`CLI exited ${code}; no verified search answer`));
      resolve(Buffer.concat(stdout).toString());
    });
  });
}
