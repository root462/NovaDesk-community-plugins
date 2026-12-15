// Which credential a call uses, and refreshing it. Adapted from
// packages/goanyapi/src/auth.ts in novadesk-community/plugins (MIT).
import { randomUUID } from "node:crypto"
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { processExists } from "./proc.mjs"
import { refreshToken } from "./oauth.mjs"
import { PROVIDER } from "./types.mjs"

const REFRESH_LEAD = 60_000
const SAME_SESSION = (a, b) => a.access === b.access && a.refresh === b.refresh
const missing = () =>
  Object.assign(
    new Error(
      "Not signed in to box. Sign in on the box card in NovaDesk's Plugins page or with `novadesk plugin login simular-box`, or set BOX_API_KEY.",
    ),
    { signIn: "expired" },
  )

function valid(a) {
  if (!a || typeof a !== "object") return undefined
  if (a.type === "api" && typeof a.key === "string" && a.key) return a
  if (
    a.type === "oauth" &&
    typeof a.access === "string" &&
    a.access &&
    typeof a.refresh === "string" &&
    typeof a.expires === "number" &&
    Number.isFinite(a.expires) &&
    typeof a.clientId === "string" &&
    typeof a.tokenEndpoint === "string" &&
    typeof a.issuer === "string"
  )
    return a
  return undefined
}

export class Credentials {
  constructor(input, options = {}) {
    this.input = input
    this.options = options
    this.authPath = join(input.directory, "plugin-auth.json")
    this.lockPath = join(input.directory, "simular-box-refresh.lock")
  }

  // novadesk hands tools the signed-in account through ctx.getAuth; the auth
  // file is read when it does not (older hosts, the refresh lock below).
  async stored(ctx) {
    if (typeof ctx?.getAuth === "function") {
      const a = valid(await ctx.getAuth())
      if (a) return a
    }
    let raw
    try {
      raw = await readFile(this.authPath, "utf8")
    } catch (error) {
      if (error.code === "ENOENT") return undefined
      throw error
    }
    let value
    try {
      value = JSON.parse(raw)
    } catch {
      throw new Error("NovaDesk's plugin-auth.json cannot be read. Restore it before signing in again.")
    }
    const auth = value?.[PROVIDER]
    if (!auth) return undefined
    const a = valid(auth)
    if (!a) throw new Error("Invalid box sign-in. Sign in again in NovaDesk.")
    return a
  }

  async token(ctx) {
    const signal = ctx?.abort
    signal?.throwIfAborted()
    const override = this.options.apiKey?.trim() || process.env.BOX_API_KEY?.trim()
    if (override) return { token: override }
    const auth = await this.stored(ctx)
    if (auth?.type === "api") return { token: auth.key }
    if (auth?.type !== "oauth") throw missing()
    const oauth = auth.expires > 0 && auth.expires - REFRESH_LEAD <= Date.now() ? await this.renew(auth, signal) : auth
    return { token: oauth.access, oauth }
  }

  // One lock serializes tool-triggered and native refresh across NovaDesk's
  // CLI, gateway and overlapping plugin hosts: a refresh token is single-use.
  async lock(signal) {
    await mkdir(this.input.directory, { recursive: true })
    const owner = JSON.stringify({ pid: process.pid, id: randomUUID() })
    const started = Date.now()
    while (true) {
      signal?.throwIfAborted()
      try {
        const handle = await open(this.lockPath, "wx", 0o600)
        try {
          await handle.writeFile(owner)
        } finally {
          await handle.close()
        }
        return async () => {
          try {
            if ((await readFile(this.lockPath, "utf8")) === owner) await unlink(this.lockPath)
          } catch {}
        }
      } catch (error) {
        if (error.code !== "EEXIST") throw error
      }
      try {
        const raw = await readFile(this.lockPath, "utf8")
        const age = Date.now() - (await stat(this.lockPath)).mtimeMs
        let dead = false
        try {
          const holder = JSON.parse(raw)
          if (Number.isInteger(holder.pid) && holder.pid > 0) dead = !processExists(holder.pid)
        } catch {}
        if ((dead || age > 60_000) && (await readFile(this.lockPath, "utf8")) === raw) {
          await unlink(this.lockPath)
          continue
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error
      }
      if (Date.now() - started > 20_000) throw new Error("box session refresh is busy. Retry shortly.")
      await delay(25, undefined, { signal })
    }
  }

  async renew(was, signal) {
    const unlock = await this.lock(signal)
    try {
      const now = await this.stored()
      if (now?.type !== "oauth") throw missing()
      if (!SAME_SESSION(now, was)) return now
      const next = await refreshToken(now, signal)
      // A sign-out or a new sign-in while the request was in flight wins.
      const current = await this.stored()
      if (current?.type !== "oauth") throw missing()
      if (!SAME_SESSION(current, now)) return current
      await this.input.client.auth.set({ path: { id: PROVIDER }, body: next })
      return next
    } finally {
      await unlock()
    }
  }
}
