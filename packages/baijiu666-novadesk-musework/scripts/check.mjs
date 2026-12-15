import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const manifestText = readFileSync(new URL("../package.json", import.meta.url), "utf8")
const manifest = JSON.parse(manifestText)
const providerKey = Object.keys(manifest.novadesk.providers)[0]
const provider = manifest.novadesk.providers[providerKey]
const failures = []

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function check(name, run) {
  try {
    await run()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures.push(name)
    console.log(`FAIL ${name}: ${error.message}`)
  }
}

await check("package.json 可解析、type=module、语义化版本", () => {
  assert(manifest.type === "module", "type 不是 module")
  assert(/^\d+\.\d+\.\d+$/.test(manifest.version), `版本不合法：${manifest.version}`)
})

await check("novadesk.name 与唯一 provider 名一致且 ≤80 字节", () => {
  assert(Object.keys(manifest.novadesk.providers).length === 1, "provider 不是单个")
  assert(manifest.novadesk.name === provider.name, `novadesk.name=${manifest.novadesk.name} provider.name=${provider.name}`)
  assert(Buffer.byteLength(manifest.novadesk.name, "utf8") <= 80, "名字超过 80 字节")
})

await check("novadesk.icon 是 https 或 data:image 且 ≤1MB", () => {
  const icon = String(manifest.novadesk.icon)
  assert(icon.startsWith("https://") || icon.startsWith("data:image/"), "icon 来源不合法")
  if (icon.startsWith("data:image/")) {
    const base64 = icon.slice(icon.indexOf(",") + 1)
    assert(Math.floor((base64.length * 3) / 4) <= 1024 * 1024, "icon 超过 1MB")
  }
})

await check("maxConcurrency 若存在是 1–1000 整数", () => {
  if (!Object.hasOwn(manifest.novadesk, "maxConcurrency")) return
  const value = manifest.novadesk.maxConcurrency
  assert(Number.isInteger(value) && value >= 1 && value <= 1000, `maxConcurrency=${value}`)
})

await check("没有作废的 novadesk.carries", () => {
  assert(!Object.hasOwn(manifest.novadesk, "carries"), "仍有 novadesk.carries")
})

await check("每个 provider 有 name、https 官网、id 与键一致", () => {
  assert(provider.name, "缺 name")
  assert(/^https:\/\//.test(provider.website), "website 不是 https")
  assert(provider.id === providerKey, "provider.id 与键不一致")
})

await check("入口可导入，auth.provider 在清单里，config 写入 website", async () => {
  const { MuseWorkAuthPlugin } = await import("../index.mjs")
  const plugin = await MuseWorkAuthPlugin({}, {})
  assert(plugin.auth.provider === providerKey, `auth.provider=${plugin.auth.provider}`)
  const cfg = {}
  await plugin.config(cfg)
  assert(cfg.provider[providerKey].website === provider.website, "config 没有写入 website")
})

await check("登录 label 不含浏览器名", async () => {
  const { MuseWorkAuthPlugin } = await import("../index.mjs")
  const plugin = await MuseWorkAuthPlugin({}, {})
  for (const method of plugin.auth.methods) {
    assert(!/chrome|edge|夸克|browser/i.test(method.label), `label 含浏览器名：${method.label}`)
  }
})

await check("源码不写死渠道显示名", () => {
  const constants = readFileSync(new URL("../src/constants.mjs", import.meta.url), "utf8")
  assert(!/PROVIDER_NAME\s*=\s*"/.test(constants), "PROVIDER_NAME 写死了字面量")
  assert(!/PROVIDER\s*=\s*"musework"/.test(constants), "PROVIDER 写死了字面量")
  const index = readFileSync(new URL("../index.mjs", import.meta.url), "utf8")
  assert(!index.includes("package.json"), "index 自己读 package.json")
})

await check("源码无硬编码本机路径与 JWT", () => {
  const files = ["index.mjs", "src/constants.mjs", "src/browser.mjs", "src/catalog.mjs", "src/usage.mjs"]
  for (const file of files) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
    assert(!/C:\\\\Users|[A-Z]:\\\\AI\\\\|eyJ[A-Za-z0-9_-]{20,}/.test(text), `${file} 含本机路径或 JWT`)
  }
})

await check("不写 plugin-market.json 缓存", () => {
  for (const file of ["index.mjs", "src/catalog.mjs", "src/usage.mjs"]) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
    assert(!text.includes("plugin-market.json"), `${file} 引用了 plugin-market.json`)
  }
})

await check("浏览器登录只用 browser-runtime，不自建 spawn/taskkill/profile", () => {
  const text = readFileSync(new URL("../src/browser.mjs", import.meta.url), "utf8")
  assert(text.includes("launchChromiumLoginWindow"), "没有用统一启动器")
  assert(!/child_process/.test(text), "browser.mjs 仍直接起进程")
  assert(!/taskkill|mkdtempSync|rmSync/.test(text), "browser.mjs 仍自己清理 profile")
})

await check("额度窗口按 8.2 判定表与白名单输出", async () => {
  const { _internal } = await import("../src/usage.mjs")
  const whitelist = new Set([
    "name", "used", "amount", "limit", "unit", "display", "resetsAt", "resetSecs",
    "span", "model", "models", "notModels", "family", "pool", "aside", "runsOutAt",
    "runsOut", "outlasts", "credits", "balance", "balanceText", "free", "marker",
  ])
  const samples = [[100, 91], [0, 1200], [0, 0], [-1, 5], [null, null], [300, null], [null, 40]]
  for (const [total, remaining] of samples) {
    const window = _internal.quotaWindowOf("积分", total, remaining)
    for (const key of Object.keys(window)) assert(whitelist.has(key), `多余字段 ${key}`)
    const carriesBalance = Object.hasOwn(window, "balance")
    assert(!(carriesBalance && Object.hasOwn(window, "limit")), "余额窗口不能带 limit")
    if (Object.hasOwn(window, "limit")) {
      assert(window.limit > 0, "limit ≤ 0 不得画条")
      assert(!Object.hasOwn(window, "display"), "画条窗口不带 display")
      assert(Object.hasOwn(window, "amount") && Object.hasOwn(window, "used"), "画条窗口缺 amount 或 used")
    }
    if (carriesBalance) assert(/^\d+(\.\d+)?$/.test(window.balanceText), `balanceText=${window.balanceText}`)
  }
  const source = readFileSync(new URL("../src/usage.mjs", import.meta.url), "utf8")
  assert(!/toLocaleString/.test(source), "usage.mjs 仍用 toLocaleString")
})

await check("模型 entries 有 limit、attachment=false、image 有依据", async () => {
  const { staticModels } = await import("../src/catalog.mjs")
  for (const [id, model] of Object.entries(staticModels())) {
    assert(model.limit.context > 0 && model.limit.output > 0, `${id} limit 为 0`)
    assert(model.capabilities.attachment === false, `${id} attachment 应为 false`)
    assert(typeof model.capabilities.input.image === "boolean", `${id} image 不是布尔`)
    assert(model.free === false || model.free === true, `${id} 缺 free`)
    assert(model.free === true || Number.isFinite(model.rate), `${id} 缺 rate`)
  }
})

await check("CHANGELOG 有验证记录", () => {
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8")
  assert(/### 验证/.test(changelog), "缺验证小节")
  assert(/node --test/.test(changelog), "缺测试命令")
})

await check("没有未跟踪的源码与测试文件", () => {
  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    encoding: "utf8",
  })
  const untracked = status.split(/\r?\n/).filter((line) => line.startsWith("??"))
  assert(untracked.length === 0, `未跟踪：${untracked.join(" | ")}`)
})

if (failures.length > 0) {
  console.log(`\n${failures.length} 项未通过`)
  process.exit(1)
}
console.log("\n全部通过")
