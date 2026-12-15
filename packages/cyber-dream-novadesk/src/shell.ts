import { spawn } from "node:child_process";

/**
 * Hand a URL to the operating system's default browser.
 *
 * The sidebar page lives inside a sandboxed iframe without `allow-popups`, so
 * `target="_blank"` / `window.open()` are blocked by Chromium. The plugin host
 * (our local Bun service) is not sandboxed, so it can open the link the way the
 * user expects: as a new browser tab.
 *
 * Arguments are passed as an array (no shell interpolation); callers must still
 * validate the URL — see the origin/path checks in `server.ts`.
 */
export function openExternalUrl(url: string): boolean {
  const platform = process.platform;
  const [command, args] =
    platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];

  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}
