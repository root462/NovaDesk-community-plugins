// The one place this service hands a URL to the operating system.
//
// A novadesk page is embedded in <iframe sandbox="allow-scripts">, so the page
// cannot open a link itself: no allow-popups, no allow-forms, no top
// navigation. The service can, and this module is the whole of that power.
//
// It is deliberately narrow:
//   * the URL is checked against an allowlist before anything is spawned, so a
//     page cannot turn this into an arbitrary-URL or arbitrary-program launch
//     ("file:", "javascript:", another host, or a path with credentials);
//   * the URL is passed as a single argv entry, never through a shell, so `&`,
//     spaces and quotes in a query string cannot become another command;
//   * the child is detached and unreferenced: the browser outlives the request
//     and the service never waits on a GUI program.

import { spawn } from "node:child_process";
import { isAllowedIssueUrl } from "./issue-report.mjs";

export class OpenExternalError extends Error {
  constructor(message, code = "open-external", status = 502) {
    super(message);
    this.name = "OpenExternalError";
    this.code = code;
    this.status = status;
  }
}

// explorer.exe on Windows rather than `cmd /c start`: it is launched directly
// by CreateProcess, so no shell parses the URL, and its command line limit
// (32767) is far above the one we enforce on the issue URL. `open` and
// `xdg-open` take the URL as a plain argument, which is the same property.
export function openCommand(platform, url) {
  if (platform === "win32") return { command: "explorer.exe", args: [url] };
  if (platform === "darwin") return { command: "open", args: [url] };
  return { command: "xdg-open", args: [url] };
}

function isPrivateIpv4(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6(addr) {
  const parts = addr.split("::");
  if (parts.length > 2) return null;
  if (parts.length === 2 && parts[0].includes(".")) return null;

  const parseSegment = (segment) => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const groups = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const octets = token.split(".");
        if (octets.length !== 4) return null;
        const nums = octets.map((o) => (/^\d{1,3}$/.test(o) ? Number(o) : -1));
        if (nums.some((n) => n < 0 || n > 255)) return null;
        groups.push((nums[0] << 8) | nums[1], (nums[2] << 8) | nums[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  if (parts.length === 1) {
    const groups = parseSegment(parts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const head = parseSegment(parts[0]);
  const tail = parseSegment(parts[1]);
  if (!head || !tail || head.length + tail.length >= 8) return null;
  const zeros = new Array(8 - head.length - tail.length).fill(0);
  return [...head, ...zeros, ...tail];
}

// Reject loopback, private RFC1918, link-local / cloud metadata, IPv6 ULA,
// IPv4-mapped IPv6, and single-label / numeric-only IP bypasses.
export function isPrivateOrLoopbackHost(hostname) {
  if (typeof hostname !== "string") return true;
  let host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host) return true;
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  if (!host || /[\s/%]/.test(host)) return true;

  if (host === "localhost" || host.endsWith(".localhost")) return true;

  if (host.includes(":")) {
    const groups = parseIpv6(host);
    if (!groups) return true;
    const isZeroPrefix = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
    // :: (unspecified) and ::1 (loopback)
    if (isZeroPrefix && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
      return true;
    }
    // ::ffff:0:0/96 (IPv4-mapped IPv6) and ::a.b.c.d (IPv4-compatible IPv6)
    if (isZeroPrefix && (groups[5] === 0xffff || groups[5] === 0)) {
      return isPrivateIpv4(groups[6] >> 8, groups[6] & 0xff);
    }
    // fe80::/10 link-local
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    // fc00::/7 ULA
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // ff00::/8 multicast
    if ((groups[0] & 0xff00) === 0xff00) return true;
    return false;
  }

  // Single-label hostnames (including integer/hex IPs like 2130706433, 0x7f000001)
  if (!host.includes(".")) return true;

  // Canonicalize dotted numeric forms (octal/hex/shortened IPv4 such as 0177.0.0.1, 127.1)
  const labels = host.split(".");
  if (labels.every((label) => /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(label))) {
    let canonical;
    try {
      canonical = new URL(`https://${host}`).hostname;
    } catch {
      return true;
    }
    const octets = canonical.split(".");
    if (octets.length !== 4 || octets.some((o) => !/^\d{1,3}$/.test(o))) return true;
    const nums = octets.map(Number);
    if (nums.some((n) => n < 0 || n > 255)) return true;
    return isPrivateIpv4(nums[0], nums[1]);
  }

  return false;
}

// A sign-in link printed by novadesk's own `accounts add` (accounts.google.com,
// auth.openai.com, ...). Any public https page, and nothing else: no
// `javascript:`, no `file:`, no plain http, no credentials in the authority,
// and no loopback/private/link-local SSRF targets.
export function isAllowedSignInUrl(url) {
  if (typeof url !== "string" || url.length > 8192) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
    return false;
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) return false;
  return true;
}

// `allowAnyHttps` is for the native sign-in door only; the default stays the
// GitHub new-issue page, so the issue-report path is not widened.
export async function openExternal(url, options = {}) {
  const {
    platform = process.platform,
    spawnImpl = spawn,
    allowAnyHttps = false,
    allow = allowAnyHttps ? isAllowedSignInUrl : isAllowedIssueUrl,
    detached = true,
  } = options;

  if (!allow(url)) {
    throw new OpenExternalError(
      allowAnyHttps
        ? "拒绝打开这个地址：只允许 https 登录页面。"
        : "拒绝打开这个地址：只允许 GitHub 的新建 issue 页面。",
      "url-not-allowed",
      400,
    );
  }

  const { command, args } = openCommand(platform, url);
  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const child = spawnImpl(command, args, {
        detached,
        stdio: "ignore",
        windowsHide: true,
      });
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        reject(new OpenExternalError(`无法启动系统浏览器：${error?.message || error}`, "spawn-failed"));
      });
      child.once("spawn", () => {
        if (settled) return;
        settled = true;
        try {
          child.unref?.();
        } catch {
          /* an already-exited child cannot be unreferenced; harmless */
        }
        resolve();
      });
    });
  } catch (error) {
    if (error instanceof OpenExternalError) throw error;
    throw new OpenExternalError(`无法启动系统浏览器：${error?.message || error}`, "spawn-failed");
  }

  return { ok: true, command, url };
}

// Test helper: the command shape without spawning anything.
export function describeOpen(platform, url) {
  const { command, args } = openCommand(platform, url);
  return `${command} ${args.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(" ")}`;
}
