#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { detectOfficialFix } from "./lib/fix.js";
import { stopFilePath } from "./lib/novadesk-home.js";
import { purgeReported } from "./lib/purge.js";
import { startWatcher } from "./lib/scan.js";

function logger(env) {
  const file = env.ORCA_AGY_USAGE_LOG_FILE || path.join(path.dirname(stopFilePath(env)), "orca-agy-usage.log");
  return (level, message) => {
    const line = `${new Date().toISOString()} ${level} ${message}\n`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, line);
    } catch {
      // stderr still has the line
    }
    fs.writeSync(2, line);
  };
}

function wrapLog(env, appLog) {
  const log = logger(env);
  return (level, message) => {
    log(level, message);
    if (typeof appLog === "function") {
      Promise.resolve(appLog({ service: "orca-agy-usage", level, message })).catch(() => {});
    }
  };
}

// NovaDesk loads this once. Only this function is exported, so the host does not
// treat helpers as extra plugins.
export default async function orcaAgyUsage(input) {
  startWatcher({
    log: wrapLog(process.env, input?.client?.app?.log),
    detectFix: () => detectOfficialFix(process.env),
  });
  return {};
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (entry === import.meta.url) {
  const env = process.env;
  const log = logger(env);
  const purge = process.argv.includes("--purge");
  const once = process.argv.includes("--once");
  if (purge && once) {
    log("error", "不要同时使用 --purge 和 --once。");
    process.exit(2);
  }
  if (purge) {
    try {
      const result = purgeReported(env);
      log(
        "info",
        result.missing
          ? `没有找到 ${result.file}，未改用量文件。已停止再 POST。停止标记：${result.stop}`
          : result.removed
            ? `已从 ${result.file} 删除 ${result.removed} 条本插件的 reported 行，并停止再 POST。停止标记：${result.stop}`
            : `${result.file} 里没有本插件的 reported 行。已停止再 POST。停止标记：${result.stop}`,
      );
      process.exit(0);
    } catch (err) {
      log("error", err?.message || String(err));
      process.exit(1);
    }
  } else {
    startWatcher({
      log,
      once,
      exitOnStop: true,
      detectFix: () => detectOfficialFix(env),
    }).then(() => {
      if (once) process.exit(0);
    }).catch((err) => {
      log("error", err?.message || String(err));
      process.exit(1);
    });
  }
}
