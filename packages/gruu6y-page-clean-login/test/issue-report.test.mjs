// The ready-to-submit issue report: the allowlist that keeps credentials out,
// the truncation that keeps the URL launchable, and the one URL the service
// admits.

import { expect, test } from "bun:test";
import {
  ISSUE_NEW_URL,
  MAX_NOTE_CHARS,
  MAX_URL_CHARS,
  buildIssueReport,
  buildIssueRequest,
  isAllowedIssueUrl,
  issueNewUrl,
  localized,
  oneLine,
  redactIssueText,
} from "../lib/issue-report.mjs";

const provider = {
  id: "antigravity",
  name: { en: "Google Antigravity", "zh-Hans": "Google Antigravity" },
  description: { "zh-Hans": "尚未实现登录。认证主机与回调端口是假定且未验证的。" },
  notice: { "zh-Hans": "" },
  authMethods: [{ type: "browser-oauth", label: "浏览器登录" }],
  sources: { local: true, novadesk: true, pluginPackage: "@gruu6y/page-clean-login" },
  pluginPackage: "@gruu6y/page-clean-login",
  // These are not part of the allowlist and must never reach the body.
  cookie: "SESSION=super-secret-value",
  token: "ghp_1234567890abcdef",
  proxyPassword: "hunter2",
};

const base = {
  provider,
  userNote: "点添加账号之后浏览器没有打开。",
  language: "zh-Hans",
  pluginVersion: "0.1.14",
  pluginScan: { available: true, scanned: true, error: null },
  platform: { platform: "win32", arch: "x64" },
  runtime: { name: "bun", version: "1.4.4" },
  now: new Date("2026-11-06T05:40:00.000Z"),
};

test("the body never carries a single credential-shaped field", () => {
  const report = buildIssueReport(base);
  for (const secret of ["SESSION", "super-secret-value", "ghp_", "hunter2"]) {
    expect(report.body).not.toContain(secret);
    expect(report.title).not.toContain(secret);
  }
});

test("the body names the card and the environment, and no longer a verification state", () => {
  const report = buildIssueReport(base);
  expect(report.body).toContain("antigravity");
  expect(report.body).toContain("浏览器登录");
  expect(report.body).toContain("win32 x64");
  expect(report.body).toContain("0.1.14");
  // The card shows no verification state, so the report has no row for one.
  expect(report.body).not.toContain("等待验证");
  expect(report.body).not.toContain("状态说明");
  expect(report.body).toContain("2026-11-06T05:40:00.000Z");
  expect(report.body).toContain("不含账号、cookie、令牌或代理凭据");
});

test("the title is filterable by provider id and carries the reporter's words", () => {
  const report = buildIssueReport(base);
  expect(report.title.startsWith("[antigravity]")).toBe(true);
  expect(report.title).toContain("浏览器没有打开");
});

test("a missing description is not a wall: the report still goes out", () => {
  const report = buildIssueReport({ ...base, userNote: "" });
  expect(report.title).toContain("[antigravity]");
  expect(report.body).toContain("未填写");
  expect(report.truncated).toBe(false);
});

test("a very long note is cut, and the cut is reported", () => {
  const report = buildIssueReport({ ...base, userNote: "啊".repeat(MAX_NOTE_CHARS * 3) });
  expect(report.body).not.toContain("啊".repeat(MAX_NOTE_CHARS + 10));
  expect(report.truncated).toBe(true);
});

test("oneLine flattens control characters and runs of whitespace", () => {
  expect(oneLine("a\u0000b\n\nc\t\td  ")).toBe("a b c d");
  expect(oneLine("x".repeat(400), 10)).toBe(`${"x".repeat(9)}…`);
});

test("localized prefers the reporter's language, then zh, then en", () => {
  const value = { en: "English", "zh-Hans": "简体", ja: "日本語" };
  expect(localized(value, "ja")).toBe("日本語");
  expect(localized(value, "zh-Hans")).toBe("简体");
  expect(localized({ en: "English" }, "ja")).toBe("English");
  expect(localized("plain", "ja")).toBe("plain");
  expect(localized(null, "ja")).toBe("");
});

test("the issue URL is our repo's new-issue form and nothing else", () => {
  expect(isAllowedIssueUrl(ISSUE_NEW_URL)).toBe(true);
  expect(isAllowedIssueUrl(`${ISSUE_NEW_URL}?title=a&body=b`)).toBe(true);
  expect(isAllowedIssueUrl("https://github.com/Gruu6y/novadesk-clean-login/issues")).toBe(false);
  expect(isAllowedIssueUrl("https://github.com/Gruu6y/novadesk-clean-login/issues/new/choose")).toBe(false);
  expect(isAllowedIssueUrl("https://github.com/someone-else/clean-login/issues/new")).toBe(false);
  expect(isAllowedIssueUrl("http://github.com/Gruu6y/novadesk-clean-login/issues/new")).toBe(false);
  expect(isAllowedIssueUrl("https://user:pass@github.com/Gruu6y/novadesk-clean-login/issues/new")).toBe(false);
  expect(isAllowedIssueUrl("file:///etc/passwd")).toBe(false);
  expect(isAllowedIssueUrl("javascript:alert(1)")).toBe(false);
  expect(isAllowedIssueUrl("not a url")).toBe(false);
  expect(isAllowedIssueUrl("")).toBe(false);
});

test("the URL encodes spaces as %20, so a typed body survives the round trip", () => {
  const url = issueNewUrl({ title: "a b", body: "line one\nline two & more" });
  expect(url).not.toContain("+");
  const query = new URL(url).searchParams;
  expect(query.get("title")).toBe("a b");
  expect(query.get("body")).toBe("line one\nline two & more");
});

test("buildIssueRequest returns a URL that decodes back to the shown body", () => {
  const request = buildIssueRequest(base);
  expect(request.url.startsWith(`${ISSUE_NEW_URL}?`)).toBe(true);
  expect(request.url.length).toBeLessThanOrEqual(MAX_URL_CHARS);
  expect(request.overBudget).toBe(false);
  const query = new URL(request.url).searchParams;
  expect(query.get("body")).toBe(request.body);
  expect(query.get("title")).toBe(request.title);
  expect(query.get("labels")).toBe("user-report");
});

test("even a hostile note keeps the URL inside the launch budget", () => {
  // A note full of characters that expand under percent-encoding: if the
  // budget were only counted in characters, this would blow past the limit.
  const request = buildIssueRequest({ ...base, userNote: "🙂&\n".repeat(1500) });
  expect(request.url.length).toBeLessThanOrEqual(MAX_URL_CHARS);
  expect(isAllowedIssueUrl(request.url)).toBe(true);
});

test("sourceLine renders 已安装插件 when provider.pluginPackage is present or sources.pluginPackage is set", () => {
  const fromProviderPkg = buildIssueReport({
    ...base,
    provider: {
      ...provider,
      sources: { local: true },
      pluginPackage: "@gruu6y/page-clean-login",
    },
  });
  expect(fromProviderPkg.body).toContain("本地注册表 · 已安装插件");

  const fromSourcesFixture = buildIssueReport({
    ...base,
    provider: {
      ...provider,
      sources: { novadesk: true, pluginPackage: true },
      pluginPackage: "",
    },
  });
  expect(fromSourcesFixture.body).toContain("novadesk 名单 · 已安装插件");

  const fromMarketCard = buildIssueReport({
    ...base,
    provider: {
      ...provider,
      sources: { local: false, novadesk: false, market: true },
      pluginPackage: "@example/market-plugin",
    },
  });
  expect(fromMarketCard.body).toContain("novadesk 市场");
  expect(fromMarketCard.body).not.toContain("已安装插件");
});

test("redactIssueText scrubs emails, proxy credentials, sensitive URL params, and tokens while keeping safe URLs", () => {
  expect(redactIssueText("Contact alice.bob+1@example.com for details")).toBe(
    "Contact [redacted-email] for details",
  );
  expect(redactIssueText("proxy.example.com:8080:myuser:mypass failed")).toBe(
    "[redacted-proxy] failed",
  );
  expect(redactIssueText("[2001:db8::1]:1080:myuser:mypass failed")).toBe(
    "[redacted-proxy] failed",
  );
  expect(redactIssueText("myuser:mypass@proxy.example.com:8080 failed")).toBe(
    "[redacted-proxy] failed",
  );
  expect(redactIssueText("http://myuser:mypass@127.0.0.1:8080/test")).toBe(
    "[redacted-proxy]/test",
  );
  expect(
    redactIssueText(
      "Docs: https://github.com/Gruu6y/novadesk-clean-login/issues and callback https://auth.example.com/cb?code=sec_123&access_token=tok_456&api_key=ak_789&state=ok",
    ),
  ).toBe(
    "Docs: https://github.com/Gruu6y/novadesk-clean-login/issues and callback https://auth.example.com/cb?code=[redacted]&access_token=[redacted]&api_key=[redacted]&state=ok",
  );
  expect(
    redactIssueText(
      "Auth Bearer eyJhbGciOiJIUzI1NiJ9.abc.def ghp_1234567890abcdef sk-proj-abcdef123456 AIzaSyAbcDef123456",
    ),
  ).toBe("Auth [redacted-token] [redacted-token] [redacted-token] [redacted-token]");
});

test("buildIssueReport redacts sensitive strings in userNote, pluginScan.error, and title/body fields", () => {
  const report = buildIssueReport({
    ...base,
    userNote:
      "Login failed for user@example.com via 10.0.0.2:8080:bob:secretpass with https://auth.example.com/cb?token=abc123&code=xyz789 and Bearer tok_live_123",
    pluginScan: {
      available: true,
      scanned: false,
      error: "scan failed with ghp_secret123456 and sk-secret123456 for ops@corp.test via alice:pass123@proxy.corp.test:3128",
    },
  });

  for (const leaked of [
    "user@example.com",
    "secretpass",
    "abc123",
    "xyz789",
    "tok_live_123",
    "ghp_secret123456",
    "sk-secret123456",
    "ops@corp.test",
    "pass123",
  ]) {
    expect(report.body).not.toContain(leaked);
    expect(report.title).not.toContain(leaked);
  }
  expect(report.title).toContain("[redacted-email]");
  expect(report.body).toContain("token=[redacted]");
  expect(report.body).toContain("code=[redacted]");
  expect(report.body).toContain("[redacted-proxy]");
  expect(report.body).toContain("[redacted-token]");
});
