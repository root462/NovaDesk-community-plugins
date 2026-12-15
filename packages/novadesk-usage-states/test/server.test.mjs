import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BIGMODEL } from "../lib/zhipu.mjs";
import { NAME, VERSION, startServer } from "../lib/server.mjs";

const CARDS = [{ provider: "a", name: "A", plan: "pro", windows: [{ name: "5 hours", used: 10 }] }];
const TEAM_REPLY = { success: true, data: { level: "max", limits: [
  { type: "CREDIT_LIMIT", unit: 3, number: 5, usage: 30000, currentValue: 0, remaining: 30000, percentage: 0 },
  { type: "CREDIT_LIMIT", unit: 6, number: 1, usage: 120000, currentValue: 6111, remaining: 113889, percentage: 5, nextResetTime: 1797500000000 },
] } };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// A service of its own on any free port, in a config folder of its own,
// with the gateway and Zhipu faked: nothing is asked of a real one.
async function start(t, { providers = [], zhipuAnswers = () => json({}, 500) } = {}) {
  const configDir = mkdtempSync(join(tmpdir(), "usage-states-"));
  t.after(() => rmSync(configDir, { recursive: true, force: true }));
  writeFileSync(join(configDir, "providers.json"), JSON.stringify({ providers }));
  const fetchImpl = async (url, init) => String(url).includes("/v1/novadesk/quotas")
    ? json({ object: "list", data: CARDS })
    : zhipuAnswers(url, init);
  const service = await startServer({ port: 0, configDir, gateways: ["http://127.0.0.1:1"], fetchImpl });
  t.after(service.close);
  return service;
}

// raw: one HTTP request as sent, with its headers as written
const raw = (port, path, headers = {}, method = "GET") => new Promise((done, reject) => {
  const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
    let body = "";
    res.on("data", (chunk) => { body += chunk; });
    res.on("end", () => done({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on("error", reject);
  req.end();
});

test("the page: its key in a meta tag, no script inline, and nothing but its own files allowed", async (t) => {
  const { port, key } = await start(t);
  const page = await raw(port, "/");
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /^text\/html/);
  assert.ok(page.body.includes(`<meta name="usage-states-key" content="${key}"`));
  assert.ok(!page.body.includes("<!--__KEY__-->"), "the placeholder is replaced");
  assert.doesNotMatch(page.body, /<script\b(?![^>]*\bsrc=)[^>]*>/i, "every script is a file");
  assert.equal(page.headers["cache-control"], "no-store");
  assert.equal(page.headers["x-content-type-options"], "nosniff");
  const policy = page.headers["content-security-policy"];
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /script-src 'self';/, "no inline script allowed, in the policy too");
  assert.match(policy, /connect-src 'self'/, "and no network but its own origin");
  assert.equal((await raw(port, "/index.html")).status, 200);

  for (const [file, type] of [["/app.js", /^text\/javascript/], ["/model.js", /^text\/javascript/], ["/style.css", /^text\/css/]]) {
    const got = await raw(port, file);
    assert.equal(got.status, 200, file);
    assert.match(got.headers["content-type"], type);
    assert.ok(got.body.length > 100, `${file} is the page's own file`);
  }
  assert.equal((await raw(port, "/lib/server.mjs")).status, 404, "only the page's files are served");
  assert.equal((await raw(port, "/package.json")).status, 404);
  assert.equal((await raw(port, "/nope")).status, 404);
  assert.equal((await raw(port, "/", {}, "POST")).status, 405);
});

test("the state: only with the key the page was given, and only to the page's frame", async (t) => {
  const { port, key } = await start(t);
  assert.equal((await raw(port, "/api/state")).status, 401);
  assert.equal((await raw(port, "/api/state", { "x-plugin-key": "not-the-key" })).status, 401);
  const header = await raw(port, "/api/state", { "x-plugin-key": key });
  assert.equal(header.status, 200);
  assert.equal(header.headers["access-control-allow-origin"], "null", "the frame is sandboxed: its origin is null");
  assert.equal(header.headers["cache-control"], "no-store");
  const state = JSON.parse(header.body);
  assert.deepEqual(state.rows, CARDS);
  assert.deepEqual(state.gateway, { url: "http://127.0.0.1:1", error: "" }, "the gateway asked is the one said");

  const bearer = await raw(port, "/api/state", { authorization: `Bearer ${key}` });
  assert.equal(bearer.status, 200);

  assert.equal((await raw(port, "/api/state", { "x-plugin-key": key, origin: "https://another.example" })).status, 403, "another site's page has no business here");
  const before = await raw(port, "/api/state", { origin: "null" }, "OPTIONS");
  assert.equal(before.status, 204);
  assert.equal(before.headers["access-control-allow-headers"], "x-plugin-key, authorization");
  assert.equal(before.headers["access-control-allow-methods"], "GET, OPTIONS");
  assert.equal((await raw(port, "/api/other", { "x-plugin-key": key })).status, 404);
  assert.equal((await raw(port, "/api/state", { "x-plugin-key": key }, "POST")).status, 404);
});

test("guards: another computer, another name", async (t) => {
  const { port, key } = await start(t);
  const byName = (host) => new Promise((done, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/ping", headers: { host } }, (res) => {
      res.resume();
      res.on("end", () => done(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(await byName(`127.0.0.1:${port}`), 200);
  assert.equal(await byName(`localhost:${port}`), 200);
  assert.equal(await byName("rebind.example:3462"), 421, "a name of another's, as a rebinding attack sends");
  const page = await raw(port, "/", { host: `attacker.example:${port}` });
  assert.equal(page.status, 421);
  assert.ok(!page.body.includes(key));
});

test("ping: who holds the port, told to anyone on this computer, and nothing more", async (t) => {
  const { port, key } = await start(t);
  const pong = JSON.parse((await raw(port, "/api/ping")).body);
  assert.deepEqual(pong, { service: NAME, version: VERSION });
  assert.ok(!JSON.stringify(pong).includes(key), "the key isn't in it");
});

test("the state: a team's windows for a provider that names its team, and never a key", async (t) => {
  const providers = [
    { id: "team-a", name: "团队A", chat: BIGMODEL + "/api/coding/paas/v4", key: "fake-team-key", zhipuTeam: { org: "org-fake", project: "proj-fake" } },
  ];
  const asked = [];
  const { port, key } = await start(t, { providers, zhipuAnswers: (url, init) => {
    asked.push({ url, org: init.headers["Bigmodel-Organization"], project: init.headers["Bigmodel-Project"] });
    return json(TEAM_REPLY);
  } });
  const state = JSON.parse((await raw(port, "/api/state", { "x-plugin-key": key })).body);
  assert.deepEqual(asked, [{ url: BIGMODEL + "/api/monitor/usage/quota/limit?type=2", org: "org-fake", project: "proj-fake" }]);
  assert.deepEqual(state.rows.map((r) => [r.provider, r.plan, r.team, r.windows.length]), [["a", "pro", undefined, 1], ["team-a", "GLM Coding Team", true, 2]]);
  const told = JSON.stringify(state) + (await raw(port, "/", { "x-plugin-key": key })).body;
  for (const secret of ["fake-team-key", "org-fake", "proj-fake"]) assert.ok(!told.includes(secret), `the page isn't told ${secret}`);
});

test("a port another of this plugin holds is taken over once it lets go; another program's is refused", async (t) => {
  const first = await start(t);
  const again = await startServer({ port: first.port, configDir: tmpdir(), gateways: ["http://127.0.0.1:1"], fetchImpl: async () => json({}) });
  t.after(() => again.close());
  assert.equal(again.listening, false, "the first holds it");
  assert.ok(again.key, "and this one has a key of its own for when it does");
  assert.match((await raw(first.port, "/")).body, new RegExp(`content="${first.key}"`), "the first still serves the page");

  await first.close();
  let page = null;
  for (let i = 0; i < 60 && !(page || "").body?.includes(`content="${again.key}"`); i++) {
    await new Promise((done) => setTimeout(done, 100));
    page = await raw(first.port, "/").catch(() => null);
  }
  assert.ok(page?.body.includes(`content="${again.key}"`), "taken over within seconds of the first letting go");
  assert.equal(again.listening, true);
  const state = JSON.parse((await raw(first.port, "/api/state", { "x-plugin-key": again.key })).body);
  assert.ok(Array.isArray(state.rows));

  await again.close();
  assert.equal(await raw(first.port, "/api/ping").then(() => "answered", () => "refused"), "refused", "and closed with it");

  const other = createServer((req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"service":"something-else"}'); });
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => other.close(done)));
  const err = await startServer({ port: other.address().port, configDir: tmpdir(), gateways: ["http://127.0.0.1:1"], fetchImpl: async () => json({}) }).then(() => null, (e) => e);
  assert.match(err.message, new RegExp(`^port ${other.address().port} is taken by another program\\. Set this plugin's "port" option to a free one: novadesk plugin options ${NAME}`));
});

test("a provider's mark: novadesk's own, by its name and kind; no other file of the plugin's is one", async (t) => {
  const { port } = await start(t);
  const svg = await raw(port, "/icons/zai.svg");
  assert.equal(svg.status, 200);
  assert.match(svg.headers["content-type"], /^image\/svg\+xml/);
  assert.match(svg.body, /<svg/);
  assert.equal((await raw(port, "/icons/zcode.png")).headers["content-type"], "image/png");
  assert.match((await raw(port, "/icons/zai.svg")).headers["cache-control"], /max-age=3600/);
  // a mask is asked for across origins, as a fetch is; the page's frame is of the origin "null".
  // Said whichever way the mark is asked for: a browser keeps a picture it
  // took of one (no origin said) and gives it to the mask's ask after
  assert.equal((await raw(port, "/icons/zai.svg", { Origin: "null" })).headers["access-control-allow-origin"], "null");
  assert.equal((await raw(port, "/icons/zai.svg")).headers["access-control-allow-origin"], "null");
  for (const path of ["/icons/no-such-mark.svg", "/icons/zai.png", "/icons/zai.svg/", "/icons/../package.json", "/ui/index.html", "/package.json", "/lib/server.mjs"]) {
    assert.equal((await raw(port, path)).status, 404, path);
  }
});
