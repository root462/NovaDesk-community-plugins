import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { ChatflowsAiPlugin } from "../index.mjs"

export async function saveSmokeSession(file, auth) {
  const target = resolve(file)
  await mkdir(dirname(target), { recursive: true })
  const temporary = join(dirname(target), `.chatflowsai-session-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify({ access_token: auth.panelToken, refresh_token: auth.refresh, expires_at: auth.expires }) + "\n", { mode: 0o600, flag: "wx" })
    await rename(temporary, target)
  } finally { await rm(temporary, { force: true }) }
}

export async function runSmoke({ session, sessionFile, apiKey, browser = false, checkin = false, refresh = false, readOnly = false, model = "gpt-6.1-sol", directory, onCheck = () => {} } = {}) {
  assert.ok(!readOnly || !checkin && !refresh, "--read-only 不能与 --checkin、--refresh 同时使用")
  const root = directory ?? fileURLToPath(new URL("../.local/smoke/", import.meta.url))
  await mkdir(root, { recursive: true })
  const report = { site: "ChatflowsAI", at: new Date().toISOString(), checks: [] }
  const checked = name => { report.checks.push(name); onCheck(name) }
  let auth
  const plugin = await ChatflowsAiPlugin({ directory: root, client: { auth: { async set({ body }) {
    auth = body
    if (sessionFile && auth.panelToken) await saveSmokeSession(sessionFile, auth)
  } } } },
    { createKeysOnLogin: false, probeToolSupport: false })
  const keep = result => {
    assert.equal(result.type, "success", result.error)
    const { type: _type, ...value } = result
    auth = { type: result.key ? "api" : "oauth", ...value }
  }
  if (browser) {
    process.stderr.write("请在新打开的 ChatflowsAI 浏览器窗口登录，登录后将自动继续验证。\n")
    const login = await plugin.auth.methods[0].authorize()
    keep(await login.callback())
  }
  if (!browser && session) keep(await plugin.auth.methods[2].authorize({ accessToken: JSON.stringify(session), apiKey }))
  if (!browser && !session) keep(await plugin.auth.methods[1].authorize({ apiKey }))
  if (sessionFile && auth.panelToken) await saveSmokeSession(sessionFile, auth)
  checked("login")
  const keyResult = await plugin.auth.methods[1].authorize({ apiKey: auth.key ?? auth.access })
  assert.equal(keyResult.type, "success", keyResult.error)
  checked("api-key-login")
  if (refresh) {
    assert.ok(auth.refresh, "当前会话缺少 refresh_token")
    auth = { ...auth, ...await plugin.auth.refresh(auth) }
    checked("session-refresh")
  }
  const catalog = await plugin.provider.models({ models: {} }, { auth })
  assert.ok(Object.keys(catalog).length)
  report.models = Object.keys(catalog)
  checked("catalog")
  const usage = await plugin.auth.usage(async () => auth)
  assert.equal(usage.error, undefined, usage.error)
  report.usage = usage
  checked("usage")
  if (!readOnly) {
    assert.ok(catalog[model], `账号没有模型 ${model}`)
    const loader = await plugin.auth.loader(async () => auth)
    const request = async (input, { stream = false, tools, tool_choice } = {}) => {
      const response = await loader.fetch("https://ai.chatflowsai.com/v1/responses", { method: "POST", signal: AbortSignal.timeout(90000),
        headers: { "content-type": "application/json" }, body: JSON.stringify({ model, store: false, input, stream,
          reasoning: { effort: "low", summary: "auto" }, max_output_tokens: 512, ...(tools ? { tools, tool_choice } : {}) }) })
      assert.ok(response.ok, `模型 HTTP ${response.status}: ${(await response.clone().text()).slice(0, 1000)}`)
      if (!stream) {
        const value = await response.json()
        assert.equal(value.status, "completed", value.error?.message)
        return value
      }
      const text = await response.text()
      assert.ok(text.includes("response.completed"), text.slice(-1000))
      assert.ok(!text.includes('"type":"response.failed"'), text.slice(-1000))
      return text
    }
    const response = await request("Reply exactly OK.")
    assert.ok(response.output?.some(item => item.content?.some(part => part.text?.includes("OK"))))
    checked("response")
    await request("Reply exactly STREAM_OK.", { stream: true })
    checked("stream")
    const tool = { type: "function", name: "echo_probe", description: "Check connectivity", parameters: {
      type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false,
    }, strict: true }
    const called = await request("Call echo_probe with value=OK.", { tools: [tool], tool_choice: { type: "function", name: tool.name } })
    assert.ok(called.output?.some(item => item.type === "function_call" && item.name === tool.name))
    checked("tool-call")
    const marker = randomUUID()
    const history = steps => [
      { role: "user", content: `Project marker ${marker}. retry_limit=3. Keep running the numbered steps.` },
      { role: "assistant", content: "I will keep the marker and retry_limit=3." },
      { role: "user", content: "Correction: retry_limit=7." },
      ...Array.from({ length: steps }, (_, index) => [
        { type: "function_call", name: "echo_probe", call_id: `step-${index}`, arguments: JSON.stringify({ value: String(index + 1) }) },
        { type: "function_call_output", call_id: `step-${index}`, output: JSON.stringify({ step: index + 1, completed: true }) },
      ]).flat(),
      { role: "user", content: "Return only JSON containing project_marker, corrected retry_limit and last_step. Do not call tools." },
    ]
    for (const [steps, stream] of [[105, false], [205, false], [105, true]]) {
      const result = await request(history(steps), { stream, tools: [tool], tool_choice: "none" })
      const text = stream ? [...result.matchAll(/\"text\":\"((?:[^\"\\]|\\.)*)\"/g)].map(match => JSON.parse('"' + match[1] + '"')).join("\n") :
        result.output.flatMap(item => item.content ?? []).map(part => part.text ?? "").join("\n")
      assert.ok(text.includes(marker), text)
      assert.match(text, /retry_limit["'\s:]+7/)
      assert.match(text, new RegExp(`last_step["'\\s:]+${steps}`))
      if (!stream) assert.ok(!result.output.some(item => item.type === "function_call"))
      checked(`history-${steps}-${stream ? "stream" : "json"}`)
    }
  }
  if (checkin) {
    const result = await plugin.auth.checkin(async () => auth)
    assert.ok(["claimed", "done"].includes(result.outcome), result.message)
    const second = await plugin.auth.checkin(async () => auth)
    assert.equal(second.outcome, "done", second.message)
    report.checkin = result
    checked("checkin-and-confirm")
  }
  return { report, auth }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const browser = process.argv.includes("--browser")
  const defaultFile = fileURLToPath(new URL("../.local/smoke/chatflowsai.session.json", import.meta.url))
  const file = process.env.CHATFLOWSAI_SESSION_FILE ?? (browser || existsSync(defaultFile) ? defaultFile : undefined)
  const session = file && !browser ? JSON.parse(await readFile(file, "utf8")) : process.env.CHATFLOWSAI_ACCESS_TOKEN ? {
    access_token: process.env.CHATFLOWSAI_ACCESS_TOKEN, refresh_token: process.env.CHATFLOWSAI_REFRESH_TOKEN ?? "",
  } : undefined
  const refreshed = process.argv.includes("--refresh")
  const readOnly = process.argv.includes("--read-only")
  if (readOnly && browser) process.stderr.write("登录完成后仅查询实时模型目录、余额与签到状态，不调用模型、不续期、不签到。\n")
  const result = await runSmoke({ session, sessionFile: file, apiKey: process.env.CHATFLOWSAI_API_KEY, model: process.env.CHATFLOWSAI_MODEL,
    browser, checkin: process.argv.includes("--checkin"), refresh: refreshed, readOnly, onCheck: name => process.stderr.write(`通过：${name}\n`) })
  console.log(JSON.stringify(result.report, null, 2))
}
