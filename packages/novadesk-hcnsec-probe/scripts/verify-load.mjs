// 模拟 novadesk 加载插件：它会把入口文件导出的**每一个函数**都当插件调用一次。
// 用 novadesk 自带的 bun 跑：
//   ~/.cache/novadesk/bun/<ver>/novadesk-bun.exe scripts/verify-load.mjs
const mod = await import("../index.mjs")

console.log("exports:", Object.keys(mod))

let bad = 0
for (const [k, v] of Object.entries(mod)) {
  if (typeof v !== "function") continue
  try {
    const hooks = await v({}, {})
    const shape = hooks && typeof hooks === "object" ? Object.keys(hooks).join(",") : typeof hooks
    console.log(`  call ${k} -> ${shape}`)
  } catch (e) {
    bad += 1
    console.error(`  FAIL ${k}: ${e.message}`)
  }
}
console.log(bad ? `\n${bad} 个导出被当插件调用时抛错` : "\n全部导出调用正常")
process.exit(bad ? 1 : 0)
