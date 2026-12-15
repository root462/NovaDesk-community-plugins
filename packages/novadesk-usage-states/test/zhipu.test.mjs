import test from "node:test";
import assert from "node:assert/strict";
import { BIGMODEL, ZAI, askPlan, readPlan, teamHeaders, zhipuRoot } from "../lib/zhipu.mjs";

// The usage API's two replies, in the shape it sends them: a key's own
// plan, counting tokens, and a team's, counting credits.
const PERSONAL = {
  code: 200, msg: "Operation successful", success: true,
  data: {
    level: "max",
    limits: [
      { type: "TIME_LIMIT", unit: 5, number: 1, percentage: 2, nextResetTime: 1798000000000 },
      { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 0 },
      { type: "TOKENS_LIMIT", unit: 6, number: 1, percentage: 100, nextResetTime: 1797200000000 },
    ],
  },
};
const TEAM = {
  code: 200, msg: "Operation successful", success: true,
  data: {
    level: "max",
    limits: [
      { type: "CREDIT_LIMIT", unit: 3, number: 5, usage: 30000, currentValue: 0, remaining: 30000, percentage: 0 },
      { type: "CREDIT_LIMIT", unit: 6, number: 1, usage: 120000, currentValue: 6111, remaining: 113889, percentage: 5, nextResetTime: 1797500000000 },
    ],
  },
};
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("zhipuRoot: where a key's plan is told, by the host it serves", () => {
  assert.equal(zhipuRoot(["https://open.bigmodel.cn/api/coding/paas/v4"]), BIGMODEL);
  assert.equal(zhipuRoot([undefined, "https://api.z.ai/api/anthropic"]), ZAI);
  assert.equal(zhipuRoot(["https://api.example.com/v1"]), "");
  assert.equal(zhipuRoot(["not a url"]), "");
  assert.equal(zhipuRoot([]), "");
  assert.equal(zhipuRoot(undefined), "");
});

test("teamHeaders: the team's organization and project, as ZCode sends them", () => {
  assert.deepEqual(teamHeaders(BIGMODEL, "org-1", "proj-1"), {
    "Bigmodel-Organization": "org-1",
    "Bigmodel-Project": "proj-1",
    "Set-Language": "zh",
    "Accept-Language": "en-US,en",
  });
  assert.equal(teamHeaders(ZAI, "org-1", "proj-1")["Set-Language"], "en");
});

test("readPlan: a key's own plan — its windows by unit, a month's MCP calls aside", () => {
  const { plan, windows } = readPlan(JSON.stringify(PERSONAL));
  assert.equal(plan, "max");
  assert.deepEqual(windows, [
    { name: "MCP · Month", used: 2, resetsAt: new Date(1798000000000).toISOString(), aside: true },
    { name: "5 hours", used: 0, span: 18000 },
    { name: "7 days", used: 100, resetsAt: new Date(1797200000000).toISOString(), span: 604800 },
  ]);
});

test("readPlan: a team's plan, counting credits — the count beside each share", () => {
  const { plan, windows } = readPlan(JSON.stringify(TEAM), { team: true });
  assert.equal(plan, "GLM Coding Team");
  assert.deepEqual(windows, [
    { name: "5 hours", used: 0, amount: 30000, limit: 30000, unit: "credits", span: 18000 },
    { name: "7 days", used: 5, resetsAt: new Date(1797500000000).toISOString(), amount: 113889, limit: 120000, unit: "credits", span: 604800 },
  ]);
});

test("readPlan: a team's five hours come with no number, and are five", () => {
  const { windows } = readPlan(JSON.stringify({ success: true, data: { limits: [{ type: "CREDIT_LIMIT", unit: 3, number: 0, percentage: 40 }] } }), { team: true });
  assert.equal(windows[0].name, "5 hours");
  assert.equal(windows[0].span, 18000);
  assert.equal(windows[0].amount, undefined, "no count when the reply gives none");
});

test("readPlan: a limit of no known kind is named Allowance", () => {
  const { windows } = readPlan(JSON.stringify({ success: true, data: { limits: [{ type: "OTHER", unit: 9, percentage: 7 }] } }));
  assert.deepEqual(windows, [{ name: "Allowance", used: 7 }]);
});

test("readPlan: the refusals are told apart", () => {
  const envelope = (code, msg) => JSON.stringify({ success: false, code, msg });
  const expired = (() => { try { return readPlan(envelope(1002, "令牌已过期或错误")); } catch (err) { return err; } })();
  assert.equal(expired.refused, true);
  assert.equal(expired.message, "令牌已过期或错误");
  const codeString = (() => { try { return readPlan(envelope("1005", "")); } catch (err) { return err; } })();
  assert.equal(codeString.refused, true, "a code sent as text is a code too");
  assert.equal(codeString.message, "key refused");
  const busy = (() => { try { return readPlan(envelope(1303, "频率过高")); } catch (err) { return err; } })();
  assert.equal(busy.rateLimited, true);
  assert.equal(busy.refused, undefined);
  assert.match(busy.message, /rate limited \(1303\): 频率过高/);
  const other = (() => { try { return readPlan(envelope(500, "something else")); } catch (err) { return err; } })();
  assert.equal(other.message, "something else");
  const nameless = (() => { try { return readPlan(envelope(0, "")); } catch (err) { return err; } })();
  assert.equal(nameless.message, "no plan in the reply");
});

test("readPlan: a reply that tells no plan", () => {
  const fail = (text) => { try { return readPlan(text) && "read"; } catch (err) { return err.message; } };
  assert.equal(fail("<html>502 Bad Gateway</html>"), "the reply isn't JSON");
  assert.equal(fail("null"), "no plan in the reply");
  assert.equal(fail(JSON.stringify({ code: 200, msg: "no plan", data: null })), "no plan");
  assert.equal(fail(JSON.stringify({ success: true, data: { level: "pro" } })), "no plan in the reply");
});

test("askPlan: the team query is type=2 with the team in the headers; a key's own has neither", async () => {
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push({ url, headers: init.headers });
    return url.endsWith("?type=2") ? reply(TEAM) : reply(PERSONAL);
  };
  const team = await askPlan({ root: BIGMODEL, key: "fake.key", org: "org-1", project: "proj-1", fetchImpl });
  assert.equal(asked[0].url, "https://open.bigmodel.cn/api/monitor/usage/quota/limit?type=2");
  assert.equal(asked[0].headers.Authorization, "fake.key", "Zhipu takes the bare key");
  assert.equal(asked[0].headers["Bigmodel-Organization"], "org-1");
  assert.equal(asked[0].headers["Bigmodel-Project"], "proj-1");
  assert.equal(team.plan, "GLM Coding Team");
  assert.equal(team.windows.length, 2);
  assert.ok(Number.isFinite(Date.parse(team.readAt)), "says when it was read");

  const own = await askPlan({ root: ZAI, key: "fake.key", fetchImpl });
  assert.equal(asked[1].url, "https://api.z.ai/api/monitor/usage/quota/limit");
  assert.equal(asked[1].headers["Bigmodel-Organization"], undefined);
  assert.equal(own.plan, "max");

  // a team half-named is no team: the key's own plan is asked
  await askPlan({ root: BIGMODEL, key: "fake.key", org: "org-1", project: "", fetchImpl });
  assert.ok(!asked[2].url.includes("type=2"));
});

test("askPlan: a status over 300 is an error with the vendor's reason, and 401 a refused key", async () => {
  const refuse = async () => reply({ error: { message: "Invalid API key" } }, 401);
  const err = await askPlan({ root: BIGMODEL, key: "fake.key", fetchImpl: refuse }).then(() => null, (e) => e);
  assert.equal(err.message, "HTTP 401: Invalid API key");
  assert.equal(err.refused, true);

  const down = async () => new Response("bad gateway", { status: 502 });
  assert.equal((await askPlan({ root: BIGMODEL, key: "fake.key", fetchImpl: down }).then(() => null, (e) => e)).message, "HTTP 502");
  assert.equal((await askPlan({ root: BIGMODEL, key: "fake.key", fetchImpl: down }).then(() => null, (e) => e)).refused, undefined);

  const long = async () => reply({ message: "x".repeat(300) }, 500);
  assert.match((await askPlan({ root: BIGMODEL, key: "fake.key", fetchImpl: long }).then(() => null, (e) => e)).message, /^HTTP 500: x{200}…$/);
});
