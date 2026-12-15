// What does /zenstudio/api/user answer for a freshly signed-in cookie?
// Reads the browser-side sign-in from a live login: run it while a login
// window is open, or pass a cookie header you hold. Prints the JSON fields
// that matter, never the cookie.
//
//   bun scripts/probe-user.mjs

import { USER_PATH, ORIGIN } from "../lib/config.mjs"

const cookie = process.env.WORKRALLY_COOKIE
if (!cookie) {
  console.error("set WORKRALLY_COOKIE to a cookie header (or run a login first)")
  process.exit(2)
}

const res = await fetch(`${ORIGIN}${USER_PATH}`, {
  method: "GET",
  headers: { accept: "application/json", cookie, channel: "desktop" },
})
console.log("status:", res.status)
const text = await res.text()
console.log("content-type:", res.headers.get("content-type"))
console.log("body length:", text.length)
let json = null
try {
  json = JSON.parse(text)
} catch {
  console.log("not JSON; first 300 chars:", text.slice(0, 300))
}
if (json) {
  console.log("top-level keys:", Object.keys(json))
  console.log("has userInfo:", Boolean(json.userInfo), "has data.userInfo:", Boolean(json.data?.userInfo))
  console.log(
    "userInfo.keys:",
    JSON.stringify(Object.keys(json.userInfo ?? json.data?.userInfo ?? {})),
  )
  console.log("ecell:", JSON.stringify(json.userInfo?.profile?.ecell ?? json.data?.userInfo?.profile?.ecell))
  console.log("self.id:", JSON.stringify(json.userInfo?.corp?.self?.id ?? json.data?.userInfo?.corp?.self?.id))
}