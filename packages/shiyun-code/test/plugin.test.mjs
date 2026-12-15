import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as mod from "../index.mjs"
const { ShiyuncodePlugin, _internal: I } = mod
const MOCK_COOKIE = "session=unit-test-cookie"
const profile = { uuid: "account-1", nickname: "兑换码用户", balance: 7776, price_per_point: .001, prepaid: true, api_base_url: I.GATEWAY_BASE }
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } })
function mock(t, handler) {
  const old = globalThis.fetch
  t.after(() => { globalThis.fetch = old })
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    init.signal?.throwIfAborted()
    const u = new URL(String(url)); calls.push({ url: u, ...init })
    return handler(u, init)
  }
  return calls
}
function accountRoutes(url, init) {
  assert.equal(init.headers.cookie, MOCK_COOKIE)
  if (url.pathname === "/api/user/profile") return json({ ok: true, profile })
  if (url.pathname === "/api/user/token-key") return json({ ok: true, key: "sk-demo", api_base_url: I.GATEWAY_BASE })
  throw new Error(`Unexpected request: ${url.pathname}`)
}
const login = async plugin => (await plugin.auth.methods[1].authorize()).callback(`Cookie: ${MOCK_COOKIE}`)

test("manifest, icon and entry exports meet the host contract", async () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)))
  assert.equal(pkg.type, "module"); assert.equal(pkg.main, "./index.mjs")
  assert.ok(pkg.keywords.includes("opencode")); assert.ok(pkg.keywords.includes("novadesk-plugin"))
  assert.deepEqual(Buffer.from(pkg.novadesk.icon.split(",")[1], "base64"), readFileSync(new URL("../icon.png", import.meta.url)))
  assert.equal((await ShiyuncodePlugin({})).auth.icon, pkg.novadesk.icon)
  assert.deepEqual(Object.values(mod).filter(v => typeof v === "function"), [ShiyuncodePlugin])
})
test("Cookie parser accepts headers and JSON and rejects injected headers", () => {
  assert.equal(I.cookieFromInput("Cookie: session=abc==; cf=1"), "session=abc==; cf=1")
  assert.equal(I.cookieFromInput('{"Cookie":"session=abc"}'), "session=abc")
  for (const bad of ["", "junk", "session=a\r\nx-secret: leak", "{broken", "session=a; wrong"]) assert.equal(I.cookieFromInput(bad), "")
})
test("gateway must be HTTPS without credentials", () => {
  assert.equal(I.baseUrl("https://api.example/v1/"), "https://api.example/v1")
  for (const bad of ["http://api.example/v1", "https://u:p@api.example/v1", "javascript:bad", "https://api.example/v1?x=1"]) assert.throws(() => I.baseUrl(bad))
})
test("Cookie rotation and deletion preserve other cookies", () => {
  const h = new Headers(); h.append("set-cookie", "session=new; HttpOnly; Path=/")
  h.append("set-cookie", "gone=deleted; Max-Age=0; Path=/")
  assert.equal(I.mergeResponseCookies("session=old; other=1; gone=x", h), "session=new; other=1")
})
test("Cookie sign-in reads existing key with GET and stable UUID identity", async t => {
  const calls = mock(t, accountRoutes)
  const plugin = await ShiyuncodePlugin({})
  const flow = await plugin.auth.methods[0].authorize()
  assert.equal(flow.url, I.PANEL_SITE); assert.equal(flow.method, "code")
  const auth = await login(plugin)
  assert.equal(auth.type, "success"); assert.equal(auth.access, "sk-demo")
  assert.equal(auth.refresh, MOCK_COOKIE); assert.equal(auth.accountId, profile.uuid)
  assert.equal(auth.name, "兑换码用户"); assert.equal(auth.metadata.baseUrl, I.GATEWAY_BASE)
  assert.ok(calls.every(call => call.method === undefined && call.redirect === "error"))
})
test("rotated Cookie is used for token-key and stored in refresh", async t => {
  mock(t, (url, init) => {
    if (url.pathname.endsWith("profile")) return json({ profile }, 200, { "set-cookie": "session=new; HttpOnly" })
    assert.equal(init.headers.cookie, "session=new")
    return json({ key: "sk-demo" })
  })
  const auth = await login(await ShiyuncodePlugin({}))
  assert.equal(auth.refresh, "session=new")
})
test("invalid input, expired session, bad profile and missing key fail safely", async t => {
  let response = json({}, 401)
  const calls = mock(t, url => url.pathname.endsWith("profile") ? response.clone() : json({ ok: true }))
  const plugin = await ShiyuncodePlugin({})
  const flow = await plugin.auth.methods[1].authorize()
  assert.equal((await flow.callback("wrong")).type, "failed"); assert.equal(calls.length, 0)
  assert.match((await login(plugin)).error, /已过期/)
  response = json({ profile: { nickname: "missing uuid" } })
  assert.equal((await login(plugin)).type, "failed")
  response = json({ profile })
  assert.equal((await login(plugin)).type, "failed")
})
test("network failures do not reveal supplied Cookie or server body", async t => {
  mock(t, () => { throw new Error("session=secret sk-secret") })
  const auth = await login(await ShiyuncodePlugin({}))
  assert.equal(auth.type, "failed"); assert.doesNotMatch(auth.error, /session=|sk-secret/)
})
test("cancelled sign-in stops before another request", async t => {
  const ctl = new AbortController()
  const calls = mock(t, () => { ctl.abort(); return json({ profile }) })
  const flow = await (await ShiyuncodePlugin({})).auth.methods[1].authorize({}, { signal: ctl.signal })
  await assert.rejects(flow.callback("session=demo"), { name: "AbortError" })
  assert.equal(calls.length, 1)
})
test("loader isolates accounts, forwards streaming unchanged and never sends Cookie", async t => {
  const expected = new Response("data: hello\n\n", { headers: { "content-type": "text/event-stream" } })
  const calls = mock(t, (_u, init) => { assert.equal(init.headers.cookie, undefined); return expected })
  const plugin = await ShiyuncodePlugin({})
  const a = await plugin.auth.loader(async () => ({ access: "sk-a", refresh: MOCK_COOKIE, metadata: { baseUrl: "https://a.example/v1" } }))
  const b = await plugin.auth.loader(async () => ({ access: "sk-b", metadata: { baseUrl: "https://b.example/v1" } }))
  assert.equal(a.apiKey, "sk-a"); assert.equal(b.apiKey, "sk-b"); assert.notEqual(a.baseURL, b.baseURL)
  assert.equal(await a.fetch("https://a.example/v1/chat/completions", { method: "POST", headers: { authorization: "Bearer sk-a" } }), expected)
  assert.equal(calls.length, 1)
  await assert.rejects((await plugin.auth.loader(async () => null)).fetch("https://api.example"), { status: 401 })
})
test("loader restores missing key and persists it through host account API", async t => {
  const saved = []; mock(t, accountRoutes)
  const plugin = await ShiyuncodePlugin({ client: { auth: { set: async v => saved.push(v) } } })
  const opts = await plugin.auth.loader(async () => ({ type: "oauth", refresh: MOCK_COOKIE, metadata: { custom: "keep" } }))
  assert.equal(opts.apiKey, "sk-demo"); assert.equal(saved.length, 1)
  assert.equal(saved[0].path.id, I.PROVIDER); assert.equal(saved[0].body.metadata.custom, "keep")
})
test("refresh preserves account metadata and rejects expired session", async t => {
  mock(t, accountRoutes)
  const plugin = await ShiyuncodePlugin({})
  const auth = { type: "oauth", refresh: MOCK_COOKIE, accountId: "account-1", metadata: { custom: "keep" } }
  const next = await plugin.auth.refresh(auth)
  assert.equal(next.access, "sk-demo"); assert.equal(next.type, "oauth"); assert.equal(next.metadata.custom, "keep")
  globalThis.fetch = async () => json({}, 401)
  await assert.rejects(plugin.auth.refresh(auth), { signIn: "expired" })
})
test("usage shows zero balance, CNY estimate, total and exactly returned recent rows", async t => {
  mock(t, url => url.pathname.endsWith("profile") ? json({ profile: { ...profile, balance: 0 } }) : json({ total: 1628, items: [{ points: 0 }, { points: 1 }, { points: 36 }] }))
  const plugin = await ShiyuncodePlugin({})
  const usage = await plugin.auth.usage(async () => ({ refresh: MOCK_COOKIE }))
  assert.equal(usage.plan, "预付积分")
  assert.deepEqual(usage.windows.map(w => w.display), ["0 积分 · 约 ¥0.00", "1628 次", "37 积分"])
  assert.equal(usage.windows[2].name, "最近 3 次")
})
test("usage distinguishes expired session from upstream failure and keeps balance if recent fails", async t => {
  let status = 401
  mock(t, url => status === 200 && url.pathname.endsWith("profile") ? json({ profile }) : json({}, status === 200 ? 500 : status))
  const plugin = await ShiyuncodePlugin({}), get = async () => ({ refresh: MOCK_COOKIE })
  assert.equal((await plugin.auth.usage(get)).signIn, "expired")
  status = 500; assert.equal((await plugin.auth.usage(get)).signIn, undefined)
  status = 200; const result = await plugin.auth.usage(get)
  assert.match(result.windows[0].display, /7,776/); assert.equal(result.windows[1].aside, true)
})
test("models use actual public catalog capabilities and do not mislabel CNY as USD", async t => {
  mock(t, (_url, init) => {
    assert.equal(init.headers.authorization, undefined); assert.equal(init.headers.cookie, undefined)
    return json({ models: [{ model_id: "deepseek-v4.1-flash", max_input: 1048576, max_output: 393216, images: true, supports_tool: true, supports_reasoning: true, points_per_m: { input: 450 } }] })
  })
  const models = await (await ShiyuncodePlugin({})).provider.models({ models: {} })
  assert.equal(models["deepseek-v4.1-flash"].limit.context, 1048576)
  assert.equal(models["deepseek-v4.1-flash"].reasoning, true)
  assert.deepEqual(models["deepseek-v4.1-flash"].modalities.input, ["text", "image"])
  assert.equal(models["deepseek-v4.1-flash"].cost, undefined)
})
test("models fall back to authenticated /models then configured models", async t => {
  let gatewayOk = true
  mock(t, (url, init) => {
    if (url.hostname === "wb.vurio.ai") return json({}, 503)
    assert.equal(init.headers.authorization, "Bearer sk-demo"); assert.equal(init.headers.cookie, undefined)
    return json(gatewayOk ? { data: [{ id: "fallback-model" }] } : {}, gatewayOk ? 200 : 503)
  })
  const plugin = await ShiyuncodePlugin({}), provider = { models: { seed: { id: "seed" } } }, opts = { auth: { access: "sk-demo" } }
  assert.ok((await plugin.provider.models(provider, opts))["fallback-model"])
  gatewayOk = false; assert.equal(await plugin.provider.models(provider, opts), provider.models)
})
test("config preserves user configuration", async () => {
  const plugin = await ShiyuncodePlugin({})
  const cfg = {}; await plugin.config(cfg)
  assert.equal(cfg.provider.shiyuncode.api, I.GATEWAY_BASE)
  cfg.provider.shiyuncode = { custom: true }; await plugin.config(cfg)
  assert.deepEqual(cfg.provider.shiyuncode, { custom: true })
})
