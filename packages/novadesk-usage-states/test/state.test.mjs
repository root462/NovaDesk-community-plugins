import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BIGMODEL, ZAI } from "../lib/zhipu.mjs";
import { assemble, createStateReader, slimCard } from "../lib/state.mjs";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const TEAM_REPLY = { success: true, data: { level: "max", limits: [
  { type: "CREDIT_LIMIT", unit: 3, number: 5, usage: 30000, currentValue: 0, remaining: 30000, percentage: 0 },
  { type: "CREDIT_LIMIT", unit: 6, number: 1, usage: 120000, currentValue: 6111, remaining: 113889, percentage: 5, nextResetTime: 1797500000000 },
] } };
const OWN_REPLY = { success: true, data: { level: "max", limits: [
  { type: "TIME_LIMIT", unit: 5, number: 1, percentage: 2, nextResetTime: 1798000000000 },
  { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 22, nextResetTime: 1797000000000 },
  { type: "TOKENS_LIMIT", unit: 6, number: 1, percentage: 49, nextResetTime: 1797200000000 },
] } };

const own = (root, key) => ({ root, key, org: "", project: "" });
const PROVIDERS = [
  { id: "sub", name: "订阅", off: false, hidden: false, keyed: false, zhipu: null },
  { id: "team-a", name: "团队A", off: false, hidden: false, keyed: true, zhipu: { root: BIGMODEL, key: "fake-team-a", org: "org-a", project: "proj-a" } },
  { id: "team-b", name: "团队B", off: false, hidden: false, keyed: true, zhipu: { root: BIGMODEL, key: "fake-team-b", org: "org-b", project: "proj-b" } },
  { id: "own-c", name: "个人C", off: false, hidden: false, keyed: true, zhipu: own(BIGMODEL, "fake-own-c") },
  { id: "own-off", name: "关着的", off: true, hidden: false, keyed: true, zhipu: own(ZAI, "fake-own-off") },
  { id: "own-broken", name: "关着且读不到", off: true, hidden: false, keyed: true, zhipu: own(BIGMODEL, "fake-broken") },
  { id: "other-off", name: "别家关着的", off: true, hidden: false, keyed: true, zhipu: null },
  { id: "other-on", name: "别家开着没卡", off: false, hidden: false, keyed: true, zhipu: null },
  { id: "hidden", name: "藏起来的", off: true, hidden: true, keyed: true, zhipu: null },
];
const CARDS = [
  { provider: "sub", name: "订阅", user: "someone@example.test", plan: "Free", windows: [{ name: "Credits", used: 50, aside: true }], key: "a key's fingerprint", daily: { days: [1, 2] } },
  { provider: "team-a", name: "团队A", plan: "max", windows: [{ name: "7 days", used: 100, resetsAt: "2026-12-14T07:32:36.983Z" }], key: "fingerprint" },
  { provider: "team-b", name: "团队B", plan: "max", windows: [{ name: "7 days", used: 51 }] },
  { provider: "own-c", name: "个人C", plan: "max", windows: [{ name: "5 hours", used: 22 }] },
];
// read, as the service asks Zhipu: team-b's and own-broken's keys fail
const read = async (z) => {
  if (z.key === "fake-broken") throw new Error("HTTP 500");
  if (z.key === "fake-team-b") throw Object.assign(new Error("HTTP 401: Invalid API key"), { refused: true });
  const readAt = "2026-12-11T03:00:00.000Z";
  return z.org
    ? { plan: "GLM Coding Team", windows: [{ name: "5 hours", used: 0 }, { name: "7 days", used: 5 }], readAt }
    : { plan: "max", windows: [{ name: "5 hours", used: 22 }], readAt };
};

test("slimCard: the page is told the reading, not the rest of the card", () => {
  assert.deepEqual(slimCard(CARDS[0]), {
    provider: "sub", name: "订阅", user: "someone@example.test", plan: "Free", windows: [{ name: "Credits", used: 50, aside: true }],
  });
  assert.deepEqual(slimCard({ provider: "x", windows: "not a list" }), { provider: "x", windows: [] });
});

test("assemble: a team's own windows, what stands in when they aren't read, and the rows novadesk has no card for", async () => {
  const rows = await assemble({ providers: PROVIDERS, cards: CARDS, read });
  const by = new Map(rows.map((r) => [r.provider, r]));

  assert.deepEqual(rows.map((r) => r.provider), ["sub", "team-a", "team-b", "own-c", "own-off", "own-broken", "other-off"], "novadesk's order, then the rows it has no card for");
  assert.equal(by.get("other-on"), undefined, "a provider that is on and has no card has no row");
  assert.equal(by.get("hidden"), undefined);

  // a provider that names its team: the team's windows, and what novadesk shows kept beside them
  assert.deepEqual(by.get("team-a"), {
    provider: "team-a", name: "团队A", plan: "GLM Coding Team", off: false, team: true, readAt: "2026-12-11T03:00:00.000Z",
    windows: [{ name: "5 hours", used: 0 }, { name: "7 days", used: 5 }],
    novadesk: { plan: "max", windows: [{ name: "7 days", used: 100, resetsAt: "2026-12-14T07:32:36.983Z" }] },
  });

  // the team's quota not read: novadesk's reading stands in, and the row says so
  assert.deepEqual(by.get("team-b"), {
    provider: "team-b", name: "团队B", plan: "max", off: false, team: true,
    windows: [{ name: "7 days", used: 51 }], teamError: "HTTP 401: Invalid API key", teamRefused: true,
  });

  // a key's own plan, as novadesk read it
  assert.deepEqual(by.get("own-c"), { provider: "own-c", name: "个人C", plan: "max", off: false, windows: [{ name: "5 hours", used: 22 }] });

  // switched off: novadesk reads nothing of it; a Zhipu key is read here
  assert.deepEqual(by.get("own-off"), { provider: "own-off", name: "关着的", off: true, windows: [{ name: "5 hours", used: 22 }], plan: "max", readAt: "2026-12-11T03:00:00.000Z", own: true });
  assert.deepEqual(by.get("own-broken"), { provider: "own-broken", name: "关着且读不到", off: true, windows: [], ownError: "HTTP 500" });
  assert.deepEqual(by.get("other-off"), { provider: "other-off", name: "别家关着的", off: true, windows: [] });

  const told = JSON.stringify(rows);
  for (const secret of ["fake-", "fingerprint", "daily", "org-a", "proj-a"]) assert.ok(!told.includes(secret), `the page isn't told ${secret}`);
});

test("assemble: a switched-off provider's card that novadesk still has is marked off", async () => {
  const providers = [{ id: "p", name: "P", off: true, hidden: false, keyed: true, zhipu: null }];
  const cards = [{ provider: "p", name: "P", plan: "pro", windows: [], off: false }];
  assert.deepEqual(await assemble({ providers, cards, read }), [{ provider: "p", name: "P", plan: "pro", windows: [], off: true }]);
  assert.deepEqual(await assemble({ providers: [], cards, read }), [{ provider: "p", name: "P", plan: "pro", windows: [], off: false }], "a provider the file doesn't name keeps its card as it is");
});

// A gateway of its own, answering what novadesk's does, and a fetch that
// stands in for the network: the gateway's cards, and Zhipu's two replies.
async function fakeNovaDesk(t, { cards = CARDS, providers = PROVIDERS } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "usage-states-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "providers.json"), JSON.stringify({ providers: providers.map((p) => ({
    id: p.id, name: p.name, off: p.off || undefined, hidden: p.hidden || undefined, key: p.zhipu?.key ?? (p.keyed ? "fake-plain-key" : ""),
    chat: p.zhipu ? p.zhipu.root + "/api/coding/paas/v4" : "https://api.example.com/v1",
    zhipuTeam: p.zhipu?.org ? { org: p.zhipu.org, project: p.zhipu.project } : undefined,
  })) }));
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: cards }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const gateway = `http://127.0.0.1:${server.address().port}`;
  const zhipu = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).startsWith(gateway)) return json({ object: "list", data: cards });
    zhipu.push(String(init.headers?.Authorization));
    if (init.headers?.Authorization === "fake-broken") return json({}, 500);
    if (init.headers?.Authorization === "fake-team-b") return json({ error: { message: "Invalid API key" } }, 401);
    return json(init.headers?.["Bigmodel-Project"] ? TEAM_REPLY : OWN_REPLY);
  };
  return { dir, gateway, zhipu, fetchImpl, options: { configDir: dir, gateways: [gateway], fetchImpl } };
}

test("state: what the page is given", async (t) => {
  const { options, zhipu } = await fakeNovaDesk(t);
  const state = await createStateReader(options)();
  assert.equal(state.gateway.error, "");
  assert.deepEqual(state.rows.map((r) => [r.provider, r.plan ?? "", r.teamError || r.ownError || ""]), [
    ["sub", "Free", ""],
    ["team-a", "GLM Coding Team", ""],
    ["team-b", "max", "HTTP 401: Invalid API key"],
    ["own-c", "max", ""],
    ["own-off", "max", ""],
    ["own-broken", "", "HTTP 500"],
    ["other-off", "", ""],
  ]);
  assert.deepEqual(zhipu.sort(), ["fake-broken", "fake-own-off", "fake-team-a", "fake-team-b"], "asked: the teams, and the switched-off Zhipu keys");
  assert.ok(!JSON.stringify(state).includes("fake-"), "no key reaches the page");
  assert.ok(Number.isFinite(Date.parse(state.now)));
});

test("state: a team's quota is asked once a minute, and not sooner for a refresh", async (t) => {
  const { options, zhipu } = await fakeNovaDesk(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const state = createStateReader(options);
  await state();
  assert.equal(zhipu.length, 4);
  await state();
  await state({ refresh: true });
  assert.equal(zhipu.length, 4, "within a minute, and sooner than five seconds after asking: not asked again");

  t.mock.timers.setTime(Date.now() + 6_000);
  await state({ refresh: true });
  assert.equal(zhipu.length, 8, "a refresh asks again five seconds after the last ask, the keys that failed included");
  await state();
  assert.equal(zhipu.length, 8, "and those readings stand a minute");
});

test("state: asked together while one is on its way", async (t) => {
  const { options, zhipu } = await fakeNovaDesk(t);
  const state = createStateReader({ ...options, fetchImpl: async (url, init) => {
    await new Promise((done) => setTimeout(done, 20));
    return options.fetchImpl(url, init);
  } });
  await Promise.all([state(), state(), state()]);
  assert.equal(zhipu.length, 4, "three asks of the page are one ask of Zhipu");
});

test("state: a gateway that doesn't answer is said, and the rows it has without it", async (t) => {
  const { options } = await fakeNovaDesk(t);
  const state = createStateReader({ ...options, gateways: ["http://127.0.0.1:1"] });
  const got = await state();
  assert.equal(got.gateway.url, "");
  assert.ok(got.gateway.error, "why");
  assert.deepEqual(got.rows.map((r) => r.provider), ["team-a", "team-b", "own-off", "own-broken", "other-off"], "the teams and the switched-off, with no card of novadesk's");
  assert.equal(got.rows[0].name, "团队A", "named from providers.json");
  assert.equal(got.rows[0].plan, "GLM Coding Team");
});

test("state: a provider with no mark of its own has the one novadesk's own page gives it", async (t) => {
  const { dir, options } = await fakeNovaDesk(t);
  writeFileSync(join(dir, "quotas.json"), JSON.stringify({
    "sub/someone": { at: "2026-12-11T03:00:00.000Z", quota: { provider: "sub", name: "订阅", icon: "openai", user: "someone", windows: [] }, spans: [] },
    "other-off/x": { at: "2026-12-11T03:00:00.000Z", quota: { provider: "other-off", icon: "https://marks.example.test/a.svg" } },
  }));
  const { rows } = await createStateReader(options)();
  assert.deepEqual(rows.filter((r) => ["sub", "other-off", "own-off"].includes(r.provider)).map((r) => [r.provider, r.icon ?? null]),
    [["sub", "openai"], ["own-off", null], ["other-off", null]], "a card's row has it; one that is no mark of novadesk's is left out");
});
