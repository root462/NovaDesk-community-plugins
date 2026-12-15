// The one place the service hands a URL to the operating system. These tests
// assert the shape of that hand-off: an allowlist before anything spawns, a
// single argv entry instead of a shell string, and no wait on a GUI program.

import { EventEmitter } from "node:events";
import { expect, test } from "bun:test";
import {
  describeOpen,
  isAllowedSignInUrl,
  isPrivateOrLoopbackHost,
  openCommand,
  openExternal,
} from "../lib/open-external.mjs";
import { ISSUE_NEW_URL } from "../lib/issue-report.mjs";

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.unrefed = false;
  }
  unref() {
    this.unrefed = true;
  }
}

function fakeSpawn(outcome = "spawn") {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new FakeChild();
    queueMicrotask(() => {
      if (outcome === "error") child.emit("error", new Error("spawn ENOENT"));
      else child.emit("spawn");
    });
    return child;
  };
  return { spawnImpl, calls };
}

const url = `${ISSUE_NEW_URL}?title=a&body=b%20c`;

test("each platform gets its own opener, and the URL is one argv entry", () => {
  expect(openCommand("win32", url)).toEqual({ command: "explorer.exe", args: [url] });
  expect(openCommand("darwin", url)).toEqual({ command: "open", args: [url] });
  expect(openCommand("linux", url)).toEqual({ command: "xdg-open", args: [url] });
  // The query string is passed through untouched: `&` must not become a shell
  // separator, which is why win32 does not go through `cmd /c start`.
  expect(openCommand("win32", url).args).toHaveLength(1);
  expect(describeOpen("linux", url)).toBe(`xdg-open ${url}`);
});

test("a URL outside the allowlist never reaches spawn", async () => {
  const { spawnImpl, calls } = fakeSpawn();
  for (const bad of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://github.com/someone-else/clean-login/issues/new",
    "https://github.com/Gruu6y/novadesk-clean-login/issues",
  ]) {
    await expect(openExternal(bad, { spawnImpl })).rejects.toMatchObject({
      code: "url-not-allowed",
      status: 400,
    });
  }
  expect(calls).toHaveLength(0);
});

test("the allowed URL is spawned detached and unreferenced", async () => {
  const { spawnImpl, calls } = fakeSpawn("spawn");
  const opened = await openExternal(url, { spawnImpl, platform: "win32" });
  expect(opened).toMatchObject({ ok: true, command: "explorer.exe", url });
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toBe("explorer.exe");
  expect(calls[0].args).toEqual([url]);
  expect(calls[0].options).toMatchObject({ detached: true, stdio: "ignore", windowsHide: true });
});

test("a spawn failure becomes a readable 502, not an unhandled error", async () => {
  const { spawnImpl } = fakeSpawn("error");
  await expect(openExternal(url, { spawnImpl })).rejects.toMatchObject({
    code: "spawn-failed",
    status: 502,
  });
});

test("the native sign-in door opens a provider's https sign-in page", async () => {
  const { spawnImpl, calls } = fakeSpawn();
  const oauth = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&redirect_uri=http%3A%2F%2Flocalhost%3A1455&state=s";
  // The issue-report default still refuses it: that path is not widened.
  await expect(openExternal(oauth, { spawnImpl })).rejects.toMatchObject({ code: "url-not-allowed" });
  expect(calls).toHaveLength(0);
  const opened = await openExternal(oauth, { spawnImpl, platform: "linux", allowAnyHttps: true });
  expect(opened).toEqual({ ok: true, command: "xdg-open", url: oauth });
  expect(calls).toHaveLength(1);
  expect(calls[0].args).toEqual([oauth]);
});

test("allowAnyHttps still refuses every non-https or credentialed URL", async () => {
  const { spawnImpl, calls } = fakeSpawn();
  for (const bad of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "http://accounts.google.com/o/oauth2/auth",
    "https://user:pass@accounts.google.com/",
    "data:text/html,<script>1</script>",
    "not a url",
    "",
  ]) {
    expect(isAllowedSignInUrl(bad)).toBe(false);
    await expect(openExternal(bad, { spawnImpl, allowAnyHttps: true })).rejects.toMatchObject({
      code: "url-not-allowed",
      status: 400,
    });
  }
  expect(isAllowedSignInUrl(undefined)).toBe(false);
  expect(calls).toHaveLength(0);
});

test("isPrivateOrLoopbackHost blocks loopback, RFC1918, link-local, ULA, IPv4-mapped IPv6, and bypasses", () => {
  for (const blocked of [
    "localhost",
    "sub.localhost",
    "localhost.",
    "127.0.0.1",
    "127.255.255.254",
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "::1",
    "[::1]",
    "::",
    "[::]",
    "fe80::1",
    "[fe80::1]",
    "febf::1",
    "fc00::1",
    "fd12:3456::1",
    "::ffff:127.0.0.1",
    "[::ffff:7f00:1]",
    "::ffff:10.0.0.1",
    "[::ffff:a00:1]",
    "::ffff:169.254.169.254",
    "::ffff:192.168.1.1",
    "2130706433",
    "0x7f000001",
    "0177.0.0.1",
    "127.1",
    "0x7f.0.0.1",
    "intranet",
    "",
  ]) {
    expect(isPrivateOrLoopbackHost(blocked), blocked).toBe(true);
  }

  for (const allowed of [
    "accounts.google.com",
    "auth.openai.com",
    "github.com",
    "172.15.255.255",
    "172.32.0.1",
    "192.167.1.1",
    "2606:4700:4700::1111",
  ]) {
    expect(isPrivateOrLoopbackHost(allowed), allowed).toBe(false);
  }
});

test("isAllowedSignInUrl and openExternal block SSRF private/loopback/metadata/bypass URLs", async () => {
  const { spawnImpl, calls } = fakeSpawn();
  for (const bad of [
    "https://localhost/login",
    "https://app.localhost/login",
    "https://127.0.0.1:8443/login",
    "https://0.0.0.0/login",
    "https://10.0.0.1/login",
    "https://172.16.0.1/login",
    "https://192.168.1.1/login",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/login",
    "https://[::]/login",
    "https://[fe80::1]/login",
    "https://[fc00::1]/login",
    "https://[fd00::1]/login",
    "https://[::ffff:127.0.0.1]/login",
    "https://[::ffff:10.0.0.1]/login",
    "https://[::ffff:7f00:1]/login",
    "https://2130706433/login",
    "https://0x7f000001/login",
    "https://0177.0.0.1/login",
    "https://127.1/login",
    "https://intranet/login",
  ]) {
    expect(isAllowedSignInUrl(bad), bad).toBe(false);
    await expect(openExternal(bad, { spawnImpl, allowAnyHttps: true })).rejects.toMatchObject({
      code: "url-not-allowed",
      status: 400,
    });
  }
  for (const good of [
    "https://accounts.google.com/o/oauth2/v2/auth",
    "https://auth.openai.com/authorize",
    "https://github.com/login/oauth/authorize",
  ]) {
    expect(isAllowedSignInUrl(good), good).toBe(true);
  }
  expect(calls).toHaveLength(0);
});
