// Pure platform policy for the panel launcher.
//
// NovaDesk treats every export of the plugin entry as another plugin factory, so
// this module is separate and has no I/O. Everything here is a function of the
// platform name, CPU architecture, and environment passed in, which keeps the
// matrix testable on any host.

import os from "node:os";
import path from "node:path";

// Stable asset names published by the release workflow. The plugin selects one
// of these; the versioned Debian names are patterns, not downloaded by the
// plugin.
export const ASSETS = Object.freeze({
  windowsZip: "novadesk-panel-windows-amd64.zip",
  macosDmg: "novadesk-panel-macos-universal.dmg",
  macosZip: "novadesk-panel-macos-universal.zip",
  linuxAmd64: "novadesk-panel-linux-amd64.tar.gz",
  linuxArm64: "novadesk-panel-linux-arm64.tar.gz",
  debAmd64: "novadesk-panel_<version>_amd64.deb",
  debArm64: "novadesk-panel_<version>_arm64.deb",
  installSh: "novadesk-panel-install.sh",
  sums: "SHA256SUMS",
});

const NOVADESK_PANEL_APP = "NovaDesk Panel.app";
const MACOS_INNER_BINARY = "NovaDesk Panel";

function pathFor(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

// Maps a Node platform/arch pair to the release asset and payload it needs.
// An unsupported pair returns null; callers report unsupported-platform.
export function targetFor(platform, arch) {
  if (platform === "win32" && arch === "x64") {
    return Object.freeze({
      os: "windows",
      platform,
      arch,
      kind: "zip",
      asset: ASSETS.windowsZip,
      binaryName: "novadesk-panel.exe",
    });
  }
  if (platform === "darwin" && (arch === "x64" || arch === "arm64")) {
    return Object.freeze({
      os: "macos",
      platform,
      arch,
      kind: "app",
      asset: ASSETS.macosZip,
      binaryName: MACOS_INNER_BINARY,
    });
  }
  if (platform === "linux" && (arch === "x64" || arch === "arm64")) {
    return Object.freeze({
      os: "linux",
      platform,
      arch,
      kind: "tar.gz",
      asset: arch === "x64" ? ASSETS.linuxAmd64 : ASSETS.linuxArm64,
      binaryName: "novadesk-panel",
    });
  }
  return null;
}

// The per-user data directory. Windows uses %APPDATA%, macOS Application
// Support, and Linux the XDG config directory.
export function dataDir(platform, env = process.env, home = os.homedir()) {
  const p = pathFor(platform);
  let base = "";
  if (platform === "win32") {
    base = env.APPDATA || (home ? p.join(home, "AppData", "Roaming") : "");
  } else if (platform === "darwin") {
    base = home ? p.join(home, "Library", "Application Support") : "";
  } else {
    const xdg = typeof env.XDG_CONFIG_HOME === "string" ? env.XDG_CONFIG_HOME : "";
    base = xdg && p.isAbsolute(xdg) ? xdg : home ? p.join(home, ".config") : "";
  }
  if (!base) {
    const error = new Error(
      `no data directory for ${platform}: set APPDATA/XDG_CONFIG_HOME or HOME`,
    );
    error.code = "no-config-dir";
    throw error;
  }
  return p.join(base, "NovaDeskPanel");
}

// Manual install locations, in the order the launcher prefers them. Windows
// keeps the NSIS spellings; macOS checks the app bundles; Linux follows the
// install.sh and deb layouts.
export function installerCandidates(
  platform,
  env = process.env,
  home = os.homedir(),
) {
  const p = pathFor(platform);
  if (platform === "win32") {
    const base =
      env.LOCALAPPDATA || (home ? p.join(home, "AppData", "Local") : "");
    if (!base) return [];
    const programs = p.join(base, "Programs");
    return [
      p.join(programs, "NovaDesk Panel", "NovaDesk Panel.exe"),
      p.join(programs, "NovaDesk-Panel", "NovaDesk-Panel.exe"),
      p.join(programs, "NovaDeskPanel", "NovaDeskPanel.exe"),
      p.join(programs, "novadesk-panel", "novadesk-panel.exe"),
    ];
  }
  if (platform === "darwin") {
    const candidates = [
      p.join("/Applications", NOVADESK_PANEL_APP, "Contents", "MacOS", MACOS_INNER_BINARY),
    ];
    if (home) {
      candidates.push(
        p.join(home, "Applications", NOVADESK_PANEL_APP, "Contents", "MacOS", MACOS_INNER_BINARY),
      );
    }
    return candidates;
  }
  if (platform !== "linux") return [];
  const candidates = [];
  if (home) {
    candidates.push(
      p.join(home, ".local", "novadesk-panel.app", "novadesk-panel"),
      p.join(home, ".local", "bin", "novadesk-panel"),
    );
  }
  candidates.push(
    p.join("/opt", "novadesk-panel", "novadesk-panel"),
    p.join("/usr", "local", "bin", "novadesk-panel"),
    p.join("/usr", "bin", "novadesk-panel"),
  );
  return candidates;
}

// The executable of a downloaded version inside <binRoot>/<version>/.
export function versionBinary(binRoot, version, platform) {
  const p = pathFor(platform);
  if (platform === "win32") {
    return p.join(binRoot, version, "novadesk-panel.exe");
  }
  if (platform === "darwin") {
    return p.join(binRoot, version, NOVADESK_PANEL_APP, "Contents", "MacOS", MACOS_INNER_BINARY);
  }
  return p.join(binRoot, version, "novadesk-panel");
}

// Returns the .app bundle for a macOS inner binary or app path, and "" for
// anything else. Forward slashes are used because macOS paths are POSIX.
export function appBundleOf(pathname) {
  const value = String(pathname || "").trim();
  if (!value) return "";
  const normalized = value.replace(/\\/g, "/").replace(/\/+$/, "");
  const inner = normalized.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/);
  if (inner) return inner[1];
  if (/\.app$/.test(normalized)) return normalized;
  return "";
}
