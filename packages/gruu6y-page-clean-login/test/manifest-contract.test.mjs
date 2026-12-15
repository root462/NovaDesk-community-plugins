import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (name) => readFileSync(join(root, name), "utf8").replaceAll("\r\n", "\n");

const pkg = JSON.parse(read("package.json"));
const zh = read("README.md");
const en = read("README.en.md");

test("package.json declares keepAlive and supported bun/node engines", () => {
  expect(pkg.novadesk?.page?.keepAlive).toBe(true);
  expect(pkg.engines?.bun).toBe(">=1.4.2");
  expect(pkg.engines?.node).toBe(">=20");
});

test("both READMEs document the 5th Assets tab and its data contract", () => {
  expect(zh).toContain("**供应商** · **代理 IP** · **账号** · **资产** · **使用说明**");
  expect(zh).toContain("| **资产 (`Assets`)** |");
  expect(en).toContain("**Providers** · **Proxy IPs** · **Accounts** · **Assets** · **Guide**");
  expect(en).toContain("| **Assets** |");

  for (const markdown of [zh, en]) {
    expect(markdown).toContain("google-mail");
    expect(markdown).toContain("microsoft-mail");
    expect(markdown).toContain("cn-phone");
    expect(markdown).toContain("apple-id");
    expect(markdown).toContain(".corrupt");
  }
});

test("both READMEs clarify fpgen download (1.56 MB) and unpacked disk (213 MB) sizes", () => {
  for (const markdown of [zh, en]) {
    expect(markdown).toContain("fpgen");
    expect(markdown).toContain("1.56 MB");
    expect(markdown).toContain("213 MB");
  }
});

test("both READMEs replace the obsolete SOCKS5-browser-only claim with the local bridge contract", () => {
  const obsoleteClaims = [
    "SOCKS5 只能带浏览器窗口",
    "SOCKS5 出口仅能接管浏览器窗口",
    "SOCKS5 covers the browser window only",
    "SOCKS5 proxies carry the browser window only",
  ];
  for (const markdown of [zh, en]) {
    for (const phrase of obsoleteClaims) {
      expect(markdown).not.toContain(phrase);
    }
    expect(markdown).toContain("HTTP-to-SOCKS5");
    expect(markdown).toContain("127.0.0.1");
  }
});

test("both READMEs document Wave 4 CLI commands, service.json discovery, and v0.3.0 capabilities", () => {
  for (const markdown of [zh, en]) {
    expect(markdown).toContain("accounts hosting enable");
    expect(markdown).toContain("check run");
    expect(markdown).toContain("proxies test-all");
    expect(markdown).toContain("service.json");
    expect(markdown).toContain("x-clean-login-client: 1");
    expect(markdown).toContain("window.novadesk?.onVisibility");
    expect(markdown).toContain("permissions.default.geo = 0");
    expect(markdown).toContain("codesign --force --deep --sign -");
  }
});
