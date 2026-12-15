import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// NovaDesk loads this as the package OpenCode-style plugin entry. It has no
// provider hooks; its job is to install the PowerShell wrapper once, on the
// machine that runs NovaDesk. The gateway middleware and the page do the rest.
export async function RtkForDsh() {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const dest = join(homedir(), ".local", "bin", "rtk-wrap.ps1");
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(here, "bin", "rtk-wrap.ps1"), dest);
  } catch (e) {
    console.error("[rtk-for-dsh] wrapper install failed: " + String(e && e.message || e));
  }
  return {};
}