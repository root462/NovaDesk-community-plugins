import { DEFAULTS, applySample, decide, normalizeUrl, optionsToConfig, sanitizeConfig } from "./decision.mjs"
import { ownOptions, readChats, setProviderUrl } from "./novadesk.mjs"
import { probe } from "./probe.mjs"
import { loadConfig, loadState, saveConfig, saveState, seedConfig } from "./store.mjs"

const MAX_KEPT_URLS = 20

function newProviderState() {
  return {
    current: "",
    missing: false,
    lastSwitchAt: 0,
    lastSwitchReason: "",
    streak: 0,
    lastDecision: "",
    lastError: "",
    switches: 0,
    urls: {},
  }
}

async function pool(jobs, limit, run) {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, jobs.length) }, async () => {
    for (;;) {
      const index = next++
      if (index >= jobs.length) return
      await run(jobs[index])
    }
  })
  await Promise.all(workers)
}

// The config is a file of the plugin's own (the graphical UI writes it), read
// again before every round so a save shows at once. An older version kept it
// in the plugin's options (plugins.json): that is brought over once. With
// neither, the providers novadesk has now are taken as a first guess, and
// nothing is switched until a second URL is added.
export function createRunner({ dir, pluginDir, log }) {
  let cfg = null
  let source = ""
  let state = loadState(dir)
  let busy = false
  let timer = null
  let planned = 0
  let lastError = ""

  // refreshConfig picks the config up again and says where it came from: the
  // file the UI writes, else options an older version kept in plugins.json
  // (brought over once), else the providers novadesk has now.
  function refreshConfig() {
    const kept = loadConfig(dir)
    if (kept) {
      cfg = kept
      source = "file"
      return cfg
    }
    const options = ownOptions(pluginDir)
    if (
      options &&
      typeof options.providers === "object" &&
      options.providers !== null &&
      Object.keys(options.providers).length &&
      saveConfig(dir, optionsToConfig(options, cfg || DEFAULTS))
    ) {
      cfg = loadConfig(dir) || cfg
      source = "file"
      return cfg
    }
    const { chats } = readChats()
    cfg = seedConfig(chats)
    source = "seed"
    return cfg
  }

  function providerState(id) {
    state.providers[id] ||= newProviderState()
    return state.providers[id]
  }

  function prune() {
    for (const [id, ps] of Object.entries(state.providers)) {
      const wanted = new Set((cfg.providers[id]?.urls || []).map((u) => u.url))
      if (ps.current) wanted.add(ps.current)
      for (const url of Object.keys(ps.urls)) {
        if (!wanted.has(url)) delete ps.urls[url]
      }
      const keys = Object.keys(ps.urls)
      if (keys.length > MAX_KEPT_URLS) {
        for (const url of keys.slice(0, keys.length - MAX_KEPT_URLS)) delete ps.urls[url]
      }
      if (!cfg.providers[id]) delete state.providers[id]
    }
  }

  async function round(why) {
    if (busy) return { ok: false, skipped: true }
    busy = true
    const now = Date.now()
    try {
      cfg = refreshConfig()
      if (planned !== cfg.intervalSec) {
        planned = cfg.intervalSec
        schedule()
      }
      const { chats } = readChats(cfg.novadeskConfigDir)
      // Providers often share one upstream: each distinct URL is probed once
      // a round, and what it answers is given to every provider that uses it.
      const wanted = new Map()
      for (const [id, pc] of Object.entries(cfg.providers)) {
        const ps = providerState(id)
        ps.missing = !chats[id]
        ps.current = chats[id] ? normalizeUrl(chats[id]) : ""
        for (const entry of pc.urls) {
          if (!entry.enabled) continue
          if (!wanted.has(entry.url)) wanted.set(entry.url, [])
          wanted.get(entry.url).push(id)
        }
      }
      await pool([...wanted.keys()], cfg.concurrency, async (url) => {
        const sample = await probe(url, cfg.timeoutMs)
        for (const id of wanted.get(url)) {
          const ps = providerState(id)
          ps.urls[url] = applySample(ps.urls[url], sample, cfg.maxSamples, cfg.failRounds)
        }
      })
      for (const [id, pc] of Object.entries(cfg.providers)) {
        const ps = providerState(id)
        if (ps.missing) {
          ps.lastDecision = "provider-missing"
          continue
        }
        const verdict = decide({
          current: ps.current,
          urls: pc.urls,
          stats: ps.urls,
          now,
          lastSwitchAt: ps.lastSwitchAt,
          streak: ps.streak,
          cfg,
        })
        ps.streak = verdict.streak || 0
        ps.lastDecision = verdict.action === "switch" ? `${verdict.reason} -> ${verdict.to}` : verdict.reason
        if (verdict.action !== "switch" || !cfg.autoSwitch) continue
        const result = await setProviderUrl(id, verdict.to)
        if (result.ok) {
          ps.current = verdict.to
          ps.lastSwitchAt = now
          ps.lastSwitchReason = verdict.reason
          ps.switches = (ps.switches || 0) + 1
          ps.lastError = ""
          log(`${id} -> ${verdict.to} (${verdict.reason})`)
        } else {
          ps.lastError = result.error
          log(`${id}: could not switch: ${result.error}`)
        }
      }
      state.rounds = (state.rounds || 0) + 1
      state.lastRoundAt = now
      state.lastRoundWhy = why
      lastError = ""
      prune()
      saveState(dir, state)
      return { ok: true }
    } catch (err) {
      lastError = String(err?.name || err?.message || "error")
      log(`round failed: ${lastError}`)
      return { ok: false, error: lastError }
    } finally {
      busy = false
    }
  }

  function schedule() {
    clearTimeout(timer)
    planned = cfg?.intervalSec || planned
    timer = setTimeout(async () => {
      await round("timer")
      schedule()
    }, cfg.intervalSec * 1000)
    timer.unref?.()
  }

  return {
    start() {
      cfg = refreshConfig()
      log(`config from ${source}: ${Object.keys(cfg.providers).length} provider(s)`)
      schedule()
      void round("start")
    },
    stop() {
      clearTimeout(timer)
      timer = null
    },
    round,
    // setConfig keeps what the UI sent and probes with it at once.
    async setConfig(next) {
      const clean = sanitizeConfig(next, cfg || DEFAULTS)
      if (!saveConfig(dir, clean)) return { ok: false, error: "配置写不进去" }
      cfg = clean
      source = "file"
      if (planned !== cfg.intervalSec) {
        planned = cfg.intervalSec
        schedule()
      }
      log(`config saved: ${Object.keys(cfg.providers).length} provider(s)`)
      void round("save")
      return { ok: true, config: clean }
    },
    // seed is what a first run would take from novadesk: every provider whose
    // base URL names this plugin's vendor, each with the URL it has now.
    seed() {
      const { chats } = readChats()
      return seedConfig(chats).providers
    },
    // applyNow switches one provider to a URL the reader picked, whatever
    // the measurements say.
    async applyNow(id, url) {
      const clean = normalizeUrl(url)
      cfg = refreshConfig()
      if (!cfg?.providers[id]) return { ok: false, error: "unknown provider" }
      if (!clean) return { ok: false, error: "bad url" }
      const result = await setProviderUrl(id, clean)
      if (!result.ok) return result
      const ps = providerState(id)
      ps.current = clean
      ps.lastSwitchAt = Date.now()
      ps.lastSwitchReason = "manual"
      ps.switches = (ps.switches || 0) + 1
      ps.lastError = ""
      saveState(dir, state)
      log(`${id} -> ${clean} (manual)`)
      return { ok: true }
    },
    snapshot() {
      cfg = refreshConfig()
      const { path, chats } = readChats(cfg?.novadeskConfigDir)
      return {
        now: Date.now(),
        busy,
        lastError,
        dataDir: dir,
        providersFile: path,
        chats,
        config: cfg,
        configSource: source,
        state,
      }
    },
  }
}
