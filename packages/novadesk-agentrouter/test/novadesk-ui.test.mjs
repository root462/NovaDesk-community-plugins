// Optional integration test against a separately started NovaDesk + fake
// AgentRouter sandbox. Never run it against the user's production instance.
import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { ACCOUNT_PROMPTS } from "../src/account.mjs";
import { AgentRouterAuthPlugin } from "../src/index.mjs";

const siteLabels = ["AgentRouter 国际站（agentrouter.org）", "AgentRouter 国内站（ps.air-outer.com）"];
const [internationalSite, domesticSite] = siteLabels;
const fields = [
  ["AgentRouter 账号", "fixture-user", "text"],
  ["AgentRouter 密码（用于登录签到）", "fixture-password", "password"],
  ["API Key（可留空：自动查找或创建名为 novadesk 的模型 Key）", "sk-fixture-model", "password"],
  ["系统访问令牌（可留空：自动读取或创建）", "fixture-management", "password"],
];

// Offline guard: the labels this test types into must stay identical to what the
// plugin declares, so a wording change cannot silently invalidate the UI test.
test("UI labels match the declared auth methods and account prompts", async () => {
  const plugin = await AgentRouterAuthPlugin({});
  assert.deepEqual(plugin.auth.methods.map(method => method.label), siteLabels);
  assert.deepEqual(ACCOUNT_PROMPTS.map(prompt => prompt.message), fields.map(([label]) => label));
});

const url = process.env.NOVADESK_TEST_WEB_URL;
test("NovaDesk UI offers site buttons and four separate credential fields without browser authorization", { skip: !url }, async () => {
  const base = new URL(url);
  assert.ok(["localhost", "127.0.0.1"].includes(base.hostname), "UI tests require an isolated loopback sandbox");
  const module = process.env.PLAYWRIGHT_MODULE;
  assert.ok(module, "Set PLAYWRIGHT_MODULE to an externally installed playwright-core entry");
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    headless: true, args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    let popups = 0;
    context.on("page", p => { if (p !== page) popups++; });
    const posts = [];
    page.on("request", r => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname); });
    base.searchParams.set("k", process.env.NOVADESK_TEST_WEB_KEY || "");
    await page.goto(base.href, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "AgentRouter", exact: true }).click();
    await page.getByRole("button", { name: internationalSite, exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: domesticSite, exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: internationalSite, exact: true }).click();
    let completion;
    for (const [index, [label, value, type]] of fields.entries()) {
      const field = page.getByLabel(label, { exact: true });
      await field.waitFor({ state: "visible" });
      assert.equal(await field.getAttribute("type"), type);
      await field.fill(value);
      const completed = index === fields.length - 1
        ? page.waitForResponse(r => new URL(r.url()).pathname === "/api/plugin-signin" && r.request().method() === "POST")
        : null;
      await page.getByRole("button", { name: "Next", exact: true }).click();
      if (completed) {
        const response = await completed;
        const responseText = await response.text();
        assert.equal(response.status(), 200, responseText.slice(0, 500));
        completion = JSON.parse(responseText);
      }
    }
    await page.waitForFunction(() => !document.querySelector(".signing"));
    assert.equal(completion.state, "done");
    assert.equal(popups, 0);
    assert.equal(context.pages().length, 1);
    assert.equal(posts.filter(p => p === "/api/plugin-signin").length, 1);
    assert.equal(posts.some(p => /(oauth|authorize|callback|\/open)$/.test(p)), false);
    assert.equal(await page.getByRole("button", { name: "Next", exact: true }).count(), 0);
    if (process.env.NOVADESK_TEST_SCREENSHOT) await page.screenshot({ path: process.env.NOVADESK_TEST_SCREENSHOT, fullPage: true });
  } finally { await browser.close(); }
});
