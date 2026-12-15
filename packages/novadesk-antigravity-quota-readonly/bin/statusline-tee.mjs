#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { getCacheFile, getWrapperStateFile } from "../lib/paths.mjs";
import { atomicWriteJson, extractSnapshot, saveSnapshot, stripBom } from "../lib/cache.mjs";
import { readHookWebDav, syncWebDav, WEBDAV_HOOK_FILE } from "../lib/webdav.mjs";

function isNestedCall() {
  return process.env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_NESTED === "1";
}

function sameFilePath(a, b) {
  if (!a || !b) return false;
  const norm = (p) => {
    let resolved = path.resolve(p);
    try {
      resolved = fs.realpathSync(resolved);
    } catch {
      // keep path.resolve fallback
    }
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return norm(a) === norm(b);
}

export function readCompleteJson(stream = process.stdin, timeoutMs = 800) {
  return new Promise((resolve) => {
    let raw = "";
    let depth = 0;
    let inStr = false;
    let esc = false;
    let started = false;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.off("data", onData);
      stream.off("end", finish);
      stream.off("error", finish);
      try {
        stream.pause();
      } catch {
        // ignore
      }
      resolve(raw);
    };

    const timer = setTimeout(finish, timeoutMs);
    stream.setEncoding("utf8");
    const onData = (chunk) => {
      raw += chunk;
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];
        if (esc) {
          esc = false;
          continue;
        }
        if (inStr) {
          if (ch === "\\") esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') {
          inStr = true;
          continue;
        }
        if (ch === "{") {
          depth++;
          started = true;
        } else if (ch === "}") {
          depth--;
          if (started && depth === 0) {
            finish();
            return;
          }
        }
      }
    };
    stream.on("data", onData);
    stream.once("end", finish);
    stream.once("error", finish);
  });
}

function readChainedCommand(wrapperStateFile = getWrapperStateFile()) {
  try {
    const parsed = JSON.parse(fs.readFileSync(wrapperStateFile, "utf8"));
    if (parsed?.originalStatusLine?.enabled === false) return null;
    return typeof parsed?.chainedCommand === "string" && parsed.chainedCommand.trim()
      ? parsed.chainedCommand
      : null;
  } catch {
    return null;
  }
}

function readManagedState() {
  const file = new URL("../wrapper-state.json", import.meta.url);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof state.cacheFile !== "string" || !path.isAbsolute(state.cacheFile)) {
    throw new Error("Invalid managed hook cache path");
  }
  return state;
}

function recordCapture(status) {
  const file = fileURLToPath(new URL("../capture-status.json", import.meta.url));
  try {
    try {
      if (JSON.parse(fs.readFileSync(file, "utf8")).status === status) return;
    } catch {
      // The first invocation creates the diagnostic record.
    }
    atomicWriteJson(file, { status }, { silentOnBusy: true });
  } catch {
    // Diagnostics must not interrupt the terminal HUD.
  }
}

function forwardToChained(chainedCommand, rawInput) {
  if (!chainedCommand) return null;
  const res = spawnSync(chainedCommand, {
    shell: true,
    input: rawInput,
    encoding: "utf8",
    timeout: 3500,
    windowsHide: true,
    env: { ...process.env, NOVADESK_ANTIGRAVITY_QUOTA_READONLY_NESTED: "1" },
  });
  if (res.status === 0 && typeof res.stdout === "string") return res.stdout;
  return null;
}

function formatCompactLine(snapshot) {
  if (!snapshot) return "";
  const buckets = Object.values(snapshot.buckets || {}).filter((b) => !b.disabled);
  return buckets
    .slice(0, 4)
    .map((b) => {
      if (b.remainingFraction === null) return `${b.label}:${b.remainingAmount}`;
      const pct =
        b.remainingFraction > 0 && b.remainingFraction < 0.001
          ? "<0.1%"
          : `${Math.round(b.remainingFraction * 100)}%`;
      return `${b.label}:${pct}`;
    })
    .join(" | ");
}

async function main() {
  if (isNestedCall()) return;
  try {
    const managed = process.argv[2] === "--managed" ? readManagedState() : null;
    const raw = await readCompleteJson(process.stdin, 800);
    const cleaned = stripBom(raw).trim();
    // The installer verifies the real launcher without touching the cache or forwarding to a HUD.
    if (managed && process.env.NOVADESK_ANTIGRAVITY_QUOTA_HOOK_CHECK === "1") {
      if (JSON.parse(cleaned)?.probe === "statusline") process.stdout.write("novadesk-statusline-ok\n");
      return;
    }
    if (managed?.captureDisabled === true) {
      const forwarded = forwardToChained(managed.chainedCommand, raw);
      if (forwarded !== null) process.stdout.write(forwarded);
      return;
    }
    let snapshot = null;
    let savedSnapshot = null;
    let status = "invalidInput";
    try {
      const parsed = JSON.parse(cleaned);
      snapshot = extractSnapshot(parsed, "statusline");
      status = snapshot ? "writeFailed" : "noQuota";
      if (snapshot) {
        const saved = saveSnapshot(snapshot, {
          cacheFile: managed?.cacheFile ?? getCacheFile(), silentOnBusy: true, shared: managed?.customCache === true,
        });
        if (saved.lastGood?.updatedAt === snapshot.updatedAt && saved.lastGood.source === "statusline") {
          status = "saved";
          savedSnapshot = saved.lastGood;
        }
      }
    } catch {
      // Keep forwarding the input to the user's original HUD.
    }
    if (managed) recordCapture(status);

    const chained = managed ? managed.chainedCommand : readChainedCommand();
    const forwarded = forwardToChained(chained, raw);
    const line = formatCompactLine(snapshot);
    if (forwarded !== null) process.stdout.write(forwarded);
    else if (line) process.stdout.write(line + "\n");
    if (managed && savedSnapshot) {
      const file = fileURLToPath(new URL(`../${WEBDAV_HOOK_FILE}`, import.meta.url));
      const config = readHookWebDav(file);
      if (config) await syncWebDav(config, savedSnapshot, { timeoutMs: 1500 });
    }
  } catch {
    // Always exit 0 so agy never disables statusLine
  }
}

if (sameFilePath(process.argv[1], fileURLToPath(import.meta.url))) {
  main();
}
