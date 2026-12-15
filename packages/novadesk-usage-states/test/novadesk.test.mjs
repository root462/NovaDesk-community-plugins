import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BIGMODEL, ZAI } from "../lib/zhipu.mjs";
import { configFolder, gatewayCandidates, readCards, readMarks, readProviders } from "../lib/novadesk.mjs";

const gone = (t, dir) => t.after(() => rmSync(dir, { recursive: true, force: true }));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("configFolder: the folder novadesk names, else where the environment keeps it, else the usual place", (t) => {
  const made = mkdtempSync(join(tmpdir(), "usage-states-"));
  gone(t, made);
  assert.equal(configFolder({ explicit: made, env: { NOVADESK_CONFIG_DIR: "/elsewhere" } }), made);
  assert.equal(configFolder({ explicit: join(made, "missing"), env: { NOVADESK_CONFIG_DIR: "/elsewhere" } }), "/elsewhere", "a folder that isn't there isn't one");
  assert.equal(configFolder({ env: { XDG_CONFIG_HOME: "/xdg" } }), join("/xdg", "novadesk"));
  assert.match(configFolder({ env: {} }), /[/\\]novadesk$/);
});

test("gatewayCandidates: the one asked for, NOVADESK_ADDR, the running gateway's own word, the old port", (t) => {
  const made = mkdtempSync(join(tmpdir(), "usage-states-"));
  gone(t, made);
  assert.deepEqual(gatewayCandidates({ configDir: made, env: {} }), ["http://127.0.0.1:3425"], "nothing known: novadesk's old port, once");

  writeFileSync(join(made, "gateway.json"), JSON.stringify({ addr: "127.0.0.1:45678", pid: 1, serves: "serve" }));
  const heard = ["http://127.0.0.1:4000", "http://127.0.0.1:45678", "http://127.0.0.1:3425"];
  assert.deepEqual(gatewayCandidates({ configDir: made, env: { NOVADESK_ADDR: "0.0.0.0:4000" } }), heard, "an address for every computer is asked on this one");
  assert.deepEqual(gatewayCandidates({ gateway: "http://127.0.0.1:4000/", configDir: made, env: { NOVADESK_ADDR: "0.0.0.0:4000" } }), heard, "asked for and NOVADESK_ADDR naming one gateway: once");

  writeFileSync(join(made, "gateway.json"), "{ not json");
  assert.deepEqual(gatewayCandidates({ configDir: made, env: { NOVADESK_ADDR: "somewhere else" } }), ["http://127.0.0.1:3425"]);
  assert.deepEqual(gatewayCandidates({ configDir: join(made, "no-such-folder"), env: {} }), ["http://127.0.0.1:3425"]);
});

test("readProviders: what the page asks of each provider in providers.json", (t) => {
  const made = mkdtempSync(join(tmpdir(), "usage-states-"));
  gone(t, made);
  const file = join(made, "providers.json");
  const write = (providers) => writeFileSync(file, JSON.stringify({ providers }));

  // a list, as novadesk keeps it
  write([
    { id: "team-a", name: "团队A", chat: "https://open.bigmodel.cn/api/coding/paas/v4", key: "fake-team-key", zhipuTeam: { org: " org-a ", project: "proj-a" } },
    { id: "own-b", name: "", anthropic: "https://api.z.ai/api/anthropic", key: "fake-own-key" },
    { id: "off-c", name: "关着的", chat: "https://open.bigmodel.cn/api/coding/paas/v4", key: "fake-off-key", off: true },
    { id: "other-d", name: "别家的", chat: "https://api.example.com/v1", key: "fake-other-key", off: true },
    { id: "many-e", name: "好几把Key", chat: "https://open.bigmodel.cn/api/coding/paas/v4", key: "fake-first-key", keys: [{ key: "fake-second-key", name: "second" }], zhipuTeam: { org: "org-e", project: "proj-e" } },
    { id: "sub-f", name: "", key: "", models: [] },
    { id: "hidden-g", name: "藏起来的", chat: "https://api.z.ai/api/anthropic", key: "fake-hidden-key", hidden: true },
    { name: "no id" },
    null,
  ]);
  assert.deepEqual(readProviders(made), [
    { id: "team-a", name: "团队A", off: false, hidden: false, keyed: true, zhipu: { root: BIGMODEL, key: "fake-team-key", org: "org-a", project: "proj-a" } },
    { id: "own-b", name: "own-b", off: false, hidden: false, keyed: true, zhipu: { root: ZAI, key: "fake-own-key", org: "", project: "" } },
    { id: "off-c", name: "关着的", off: true, hidden: false, keyed: true, zhipu: { root: BIGMODEL, key: "fake-off-key", org: "", project: "" } },
    { id: "other-d", name: "别家的", off: true, hidden: false, keyed: true, zhipu: null },
    { id: "many-e", name: "好几把Key", off: false, hidden: false, keyed: false, zhipu: null },
    { id: "sub-f", name: "sub-f", off: false, hidden: false, keyed: false, zhipu: null },
    { id: "hidden-g", name: "藏起来的", off: false, hidden: true, keyed: true, zhipu: { root: ZAI, key: "fake-hidden-key", org: "", project: "" } },
  ]);

  // a table by id, as older novadesks kept it
  write({ "team-a": { id: "team-a", chat: "https://open.bigmodel.cn/api/paas/v4", key: "fake-team-key" } });
  assert.deepEqual(readProviders(made).map((p) => [p.id, p.zhipu.root, p.zhipu.org]), [["team-a", BIGMODEL, ""]],
    "a key on Zhipu's host that names no team: asked for its own plan only while its provider is off");

  writeFileSync(file, "{ broken");
  assert.deepEqual(readProviders(made), []);
  assert.deepEqual(readProviders(join(made, "no-such-folder")), []);
});

test("readCards: the readings the gateway kept, as it sends them", async () => {
  const cards = [
    { provider: "a", name: "A", windows: [{ name: "5 hours", used: 10 }], key: "a key's fingerprint", daily: { days: [] } },
    { provider: "b", name: "B", windows: [] },
    "junk",
    null,
    { name: "no provider" },
  ];
  const asked = [];
  const ok = async (url) => { asked.push(url); return json(cards); };
  assert.deepEqual(await readCards("http://127.0.0.1:4000/", { fetchImpl: ok }), cards.slice(0, 2), "a list, without what isn't a card");
  assert.deepEqual(asked, ["http://127.0.0.1:4000/v1/novadesk/quotas?kept=1"], "kept readings: the gateway asks no vendor");
  assert.deepEqual(await readCards("http://127.0.0.1:4000", { fetchImpl: async () => json({ object: "list", data: cards.slice(0, 1) }) }), cards.slice(0, 1), "a list wrapped, as the gateway sends it");

  const said = async () => json({ error: "a key is wanted" }, 401);
  assert.equal(await readCards("http://127.0.0.1:4000", { fetchImpl: said }).then(() => null, (e) => e.message), "gateway answered 401");
  assert.equal(await readCards("http://127.0.0.1:4000", { fetchImpl: async () => json({ object: "list" }) }).then(() => null, (e) => e.message), "the gateway's quotas aren't a list");
});
test("readProviders: a provider's mark, a name of one of novadesk's own, when it has one", (t) => {
  const made = mkdtempSync(join(tmpdir(), "usage-states-"));
  t.after(() => rmSync(made, { recursive: true, force: true }));
  writeFileSync(join(made, "providers.json"), JSON.stringify({ providers: [
    { id: "off-c", name: "关着的", key: "fake-off-key", off: true, icon: "zai" },
    { id: "odd-d", name: "别处的图", key: "fake-odd-key", icon: "https://marks.example.test/zai.svg" },
    { id: "none-e", name: "没有图", key: "fake-none-key" },
  ] }));
  assert.deepEqual(readProviders(made).map((p) => [p.id, p.icon]), [["off-c", "zai"], ["odd-d", undefined], ["none-e", undefined]], "a name alone: nothing the page would load from elsewhere");
});

test("readMarks: the mark novadesk's own Usage page gives each provider, from its last readings", (t) => {
  const made = mkdtempSync(join(tmpdir(), "usage-states-"));
  gone(t, made);
  assert.deepEqual([...readMarks(made)], [], "no readings kept yet: nothing");
  writeFileSync(join(made, "quotas.json"), JSON.stringify({
    "workbuddy/one": { at: "2026-12-11T03:00:00.000Z", quota: { provider: "workbuddy", name: "WorkBuddy", icon: "workbuddy-color", user: "one", windows: [] }, spans: [] },
    "a/two": { at: "2026-12-11T03:00:00.000Z", quota: { provider: "a", icon: "https://marks.example.test/a.svg", windows: [] } },
    "b/three": { at: "2026-12-11T03:00:00.000Z", quota: { provider: "b", icon: "generic" } },
    "c/four": { at: "2026-12-11T03:00:00.000Z", quota: { icon: "c-color" } },
    "d/five": "not an entry",
  }));
  assert.deepEqual([...readMarks(made)], [["workbuddy", "workbuddy-color"]], "a name of one of novadesk's marks by provider id; an address, its generic one and a card with no provider are left out");
  writeFileSync(join(made, "quotas.json"), "{not json");
  assert.deepEqual([...readMarks(made)], []);
});
