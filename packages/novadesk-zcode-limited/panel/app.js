// The panel behind the "高峰期禁用" switch. The middleware reads the same
// option from ctx.options; this page only reads and writes it.
await novadesk.ready

const $box = document.getElementById("peakEnabled")
const $state = document.getElementById("state")
const $hint = document.getElementById("hint")
const $error = document.getElementById("error")

function show(el, text) {
  el.hidden = !text
  el.textContent = text || ""
}

function stateText(on) {
  const now = new Date()
  // The same window the middleware enforces, restated for humans; kept
  // here only to label the switch's current effect.
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000)
  const day = shifted.getUTCDay()
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
  const weekday = day >= 1 && day <= 5
  const inWindow = weekday && minute >= 14 * 60 && minute < 18 * 60
  const clock =
    shifted.getUTCHours().toString().padStart(2, "0") + ":" + shifted.getUTCMinutes().toString().padStart(2, "0")
  const weekdayName = "周" + "日一二三四五六"[day]
  if (on && inWindow) return `当前处于高峰时段（${weekdayName} ${clock}，UTC+8）：zcode 已被停用。`
  if (on) return `开关已开启；当前不在高峰时段（${weekdayName} ${clock}，UTC+8），zcode 照常可用。`
  return "开关未开启：zcode 在任何时段都照常可用。"
}

async function load() {
  $error.hidden = true
  try {
    const opts = await novadesk.options.get()
    const on = opts?.peakEnabled === true
    $box.checked = on
    show($state, stateText(on))
    show($hint, on ? "" : "勾选并保存后，从下一个请求起生效。")
  } catch (e) {
    show($error, "读取设置失败：" + (e && e.message ? e.message : String(e)))
  }
}

$box.addEventListener("change", async () => {
  $error.hidden = true
  const on = $box.checked
  try {
    const current = (await novadesk.options.get()) ?? {}
    const saved = await novadesk.options.set({ ...current, peakEnabled: on })
    if ((saved && saved.peakEnabled === true) !== on) throw new Error("保存的值没有生效，请重试")
    show($state, stateText(on))
    show($hint, on ? "已保存：从下一个请求起生效。" : "已保存：zcode 恢复可用。")
  } catch (e) {
    show($error, "保存失败：" + (e && e.message ? e.message : String(e)))
    $box.checked = !on
    return
  }
})

load()
