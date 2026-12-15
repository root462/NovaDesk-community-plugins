import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("./bridge.py", import.meta.url));

// 只通过标准输入传递请求，隔离项目目录和用户 Python 搜索路径。
export function runGuard(mode, payload, signal) {
  const args = ["-ISB", "-X", "utf8", bridge, mode];
  return new Promise((resolve, reject) => {
    const child = execFile("python3", args, { timeout: 7000, signal }, (error, stdout) => {
      if (error) {
        reject(new Error("Layer Guard failed. Check python3 (3.13+) and the plugin installation."));
        return;
      }
      resolve(stdout.trim());
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(payload) + "\n");
  });
}
