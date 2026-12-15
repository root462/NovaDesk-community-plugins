// novadesk-zcode-limited — novadesk gateway middleware.
//
// What it does
//
// ZCode (z.ai / BigModel GLM Coding Plan) bills plan usage at double rate
// during its peak hours: Monday to Friday, 14:00–18:00, UTC+8. This
// middleware, behind its "高峰期禁用" switch, keeps novadesk away from the
// zcode provider for the whole window, so no peak-priced request is sent.
//
// How it keeps novadesk away
//
// Two hooks, both only when the switch is on and the clock says peak:
//
//   onAccount  — every subscription account the router is about to try is
//     offered here first. A zcode account returns { skip: true }, so the
//     router goes on to the next account (or API key) without sending
//     anything to zcode and without resting the account. When nothing else
//     can take the request, novadesk answers the agent its usual
//     "no account is available" instead of a peak-priced 429.
//
//   onRequest  — a request naming an explicit zcode model
//     ("zcode/glm-5.2", and pi's bare "zcode") would never reach onAccount:
//     such requests go to their provider directly. It is rejected 403 with
//     a message saying why and where to turn the switch off.
//
// Runs in novadesk's own gateway process (moejs): standard JavaScript only —
// no timers, no fetch, no Node API. Console output goes to novadesk's log.
// Hooks must stay pure and fast; every value read comes in through ctx.

export const PAUSE_CODE = "zcode_peak_hours"

// The window, in UTC+8 minutes-of-day (the hooks compare the shifted
// clock below): 14*60 = 840 is 14:00, 18*60 = 1080 is 18:00. UTC+8 has no
// daylight saving, so the fixed shift stays exact forever. The end is
// excluded, as ZCode bills it.
const WINDOW_START = 14 * 60 // 14:00 UTC+8
const WINDOW_END = 18 * 60 // 18:00 UTC+8, excluded

// clock is the time the hooks read. It is a seam, nothing more: novadesk has
// no timers, so the middleware itself never changes it — the tests set it
// to run the hooks against fixed moments.
let clock = () => new Date()
export function setClock(fn) {
  clock = typeof fn === "function" ? fn : () => new Date()
}

// isPeak tells whether the moment `at` (a Date or a timestamp) falls into
// Mon–Fri 14:00–18:00 UTC+8. Exposed for the tests; novadesk calls it with
// a fresh clock each time.
export function isPeak(at = clock()) {
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return false
  // shift to UTC+8 first, then read the local-of-that-zone day and minute:
  // Mon 23:30 UTC+8 is Sunday in UTC and must not read as a weekday here.
  const shifted = new Date(d.getTime() + 8 * 3600 * 1000)
  const day = shifted.getUTCDay() // 0 Sun … 6 Sat
  if (day < 1 || day > 5) return false
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
  return minute >= WINDOW_START && minute < WINDOW_END
}

// on turns the user's option into a plain boolean. The switch is opt-in:
// no option saved yet ("options 不写时中间件运行时没有选项"), an older
// novadesk without options, or any non-true value all read as off, and the
// middleware then does nothing at all.
function on(options) {
  return options?.peakEnabled === true
}

// providerOf reads the provider a model id names: "zcode/glm-5.2" is
// zcode, a bare "zcode" is zcode too. novadesk writes the model as
// "<provider>/<model>" on the gateway; the lowercase compare is a courtesy
// for clients that pick an odd case. Not exported: middleware modules only
// hand their named hook exports to novadesk.
function providerOf(model) {
  if (typeof model !== "string") return ""
  const m = model.trim().toLowerCase()
  if (!m) return ""
  const i = m.indexOf("/")
  return i > 0 ? m.slice(0, i) : m
}

function isZcodeModel(model) {
  return providerOf(model) === "zcode"
}

// accountProvider reads a seat's provider id, tolerating both the plain
// string the gateway hands over and a shaped object, should a novadesk
// version grow one: only a value that certainly names zcode skips.
function accountProvider(account) {
  if (!account) return ""
  const p = account.provider
  if (typeof p === "string") return p.trim().toLowerCase()
  if (p && typeof p.id === "string") return p.id.trim().toLowerCase()
  return ""
}

function peakMessage(code) {
  return (
    `ZCode is paused by "高峰期禁用" (peak-hours off): ${code}. ` +
    "ZCode bills its GLM Coding Plan double Mon–Fri 14:00–18:00 (UTC+8), so this middleware keeps novadesk off zcode for the whole window; " +
    "the window ends at 18:00 Beijing time. Turn the switch off in 设置 › 插件 › ZCode 高峰期禁用 to use zcode now."
  )
}

export function onRequest(body, ctx) {
  if (!on(ctx?.options)) return
  if (!isPeak()) return
  const model = body?.model
  if (!isZcodeModel(model)) return
  const msg = peakMessage(PAUSE_CODE)
  console.log(`zcode-limited: peak hours — rejected model ${model} (${ctx?.agent ?? "agent"})`)
  return ctx.reject(403, msg)
}

export function onAccount(account, ctx) {
  if (!on(ctx?.options)) return
  if (!isPeak()) return
  if (accountProvider(account) !== "zcode") return
  console.log(`zcode-limited: peak hours — skipped a zcode account for ${ctx?.model ?? "a request"}`)
  return { skip: true }
}

// Named exports novadesk ignores; the tests and the panel's docs import them.
export const _internal = { WINDOW_START, WINDOW_END, providerOf, accountProvider, on, peakMessage }
