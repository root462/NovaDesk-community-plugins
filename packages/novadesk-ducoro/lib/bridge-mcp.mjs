import { mcpServerArgs } from "./mcp-update.mjs"
import { commandFailure } from "./operation-controls.mjs"
import { mapLimit } from "./performance.mjs"
import { defHash } from "./resource-fingerprint.mjs"
import { sha256, slugify } from "./resource-plan.mjs"
import { mcpCommand } from "./resource-scopes.mjs"
import { trimmedString as str } from "./utils.mjs"

// ducoro-cli cannot carry commas inside single-use --env/--header/--args
// flags; comma-bearing values move into the encrypted credential store and
// are referenced as {{credentials.slug}}.
const materializeSecrets = async (def, { run, dryRun = false, storedCredentials, pendingCredentials }) => {
  def.credentialRefs = []
  const conv = async (pairs, kind) => {
    const out = []
    for (const [k, v] of pairs) {
      if (v.includes(",")) {
        // ducoro-cli credential refs must be "<provider>:<variant>" in
        // kebab-case halves
        const cslug = `${def.slug}:${kind}-${slugify(k).slice(0, 25)}-${sha256(k).slice(0, 12)}`
        if (dryRun || storedCredentials?.get(cslug) === v) {
          out.push([k, `{{credentials.${cslug}}}`])
          def.credentialRefs.push(cslug)
          continue
        }
        const flightKey = `${cslug}\0${v}`
        let flight = pendingCredentials?.get(flightKey)
        if (!flight) {
          flight = run(
            ["credentials", "put", "--slug", cslug, "--kind", "mcp_credential", "--stdin"],
            { stdin: v, timeoutMs: 30_000 },
          )
            .then((r) => {
              if (!r.ok) throw Object.assign(Error("could not store MCP credential"), commandFailure(r))
              storedCredentials?.set(cslug, v)
            })
            .finally(() => {
              if (pendingCredentials?.get(flightKey) === flight) pendingCredentials.delete(flightKey)
            })
          pendingCredentials?.set(flightKey, flight)
        }
        await flight
        out.push([k, `{{credentials.${cslug}}}`])
        def.credentialRefs.push(cslug)
      } else {
        out.push([k, v])
      }
    }
    return out
  }
  if (def.env?.length) def.env = await conv(def.env, "env")
  if (def.headers?.length) def.headers = await conv(def.headers, "hdr")
  def.credentialRefs = [...new Set(def.credentialRefs)]
}

const validOwner = (id, mine) =>
  Boolean(mine) &&
  (mine.scope === "global" || /^agt-[A-Za-z0-9-]+$/.test(mine.scope ?? "")) &&
  typeof mine.slug === "string" &&
  id === `${mine.scope}:${mine.slug}`

export function createMcpSync({
  opts = {},
  dryRun,
  run,
  getState,
  saveState,
  operations,
  diagnostics,
  requestRetry,
  log,
  warnOnce,
  errMsg,
  isNotFound,
  isSuperseded,
  reconcileCreations,
  onProbesSettled = () => {},
}) {
  const mcpListCache = new Map()
  const missingMcpScopes = new Set()
  const stagedMcpProbes = new Map()
  const pendingMcpProbes = new Map()
  const storedCredentials = new Map()
  const pendingCredentials = new Map()
  let forceMcpProbe = false
  let authorizedMcpSlugs = new Set()
  let probeDrain = null

  const queueProbe = (id, scope, slug) => {
    stagedMcpProbes.set(id, { scope, slug, roundId: diagnostics.token() })
  }

  const flushStagedProbes = () => {
    for (const [id, probe] of stagedMcpProbes) {
      pendingMcpProbes.set(id, probe)
    }
    stagedMcpProbes.clear()
  }

  const listMcpSlugs = async (scope) => {
    if (mcpListCache.has(scope)) return mcpListCache.get(scope)
    const r = await run(mcpCommand(scope, "list"), { timeoutMs: 30_000 })
    if (!r.ok) {
      if (scope !== "global" && isNotFound(r)) {
        missingMcpScopes.add(scope)
        const empty = new Map()
        mcpListCache.set(scope, empty)
        return empty
      }
      log(`mcp list (${scope}) failed: ${errMsg(r)}`)
      requestRetry("mcp-sync")
      return null
    }
    missingMcpScopes.delete(scope)
    const arr = Array.isArray(r.json?.servers)
      ? r.json.servers
      : Array.isArray(r.json)
        ? r.json
        : null
    if (!arr) {
      if (dryRun) return new Map()
      log("mcp list returned an unknown response; resource changes postponed")
      requestRetry("mcp-sync")
      return null
    }
    const map = new Map(arr.filter((s) => str(s?.slug)).map((s) => [s.slug, s]))
    mcpListCache.set(scope, map)
    return map
  }

  const addMcpServer = (scope, def) => {
    mcpListCache.delete(scope)
    missingMcpScopes.delete(scope)
    return run(
      mcpCommand(
        scope,
        "add",
        "--slug", def.slug,
        "--name", def.name,
        "--transport", def.transport,
        ...mcpServerArgs(def),
      ),
      { timeoutMs: 60_000 },
    )
  }

  const updateMcpServer = async (scope, slug, def) => {
    mcpListCache.delete(scope)
    missingMcpScopes.delete(scope)
    const current = await run(mcpCommand(scope, "show", slug), { timeoutMs: 30_000 })
    if (!current.ok) return current
    let args
    try {
      args = mcpServerArgs(def, true, current.json?.server ?? current.json)
    } catch (error) {
      return { ok: false, json: { error: { code: "configuration-conflict", message: error.message } } }
    }
    return run(
      mcpCommand(scope, "update", slug, "--name", def.name, "--transport", def.transport, ...args),
      { timeoutMs: 60_000 },
    )
  }

  const probeMcp = async (scope, slug, roundId) => {
    const r = await run(mcpCommand(scope, "probe", slug, "--timeout-ms", "15000"), { timeoutMs: 30_000 })
    if (r.ok) {
      const tools = r.json?.tools
      const n = Array.isArray(tools)
        ? tools.length
        : typeof r.json?.toolsCount === "number"
          ? r.json.toolsCount
          : null
      log(`mcp ${slug} probe ok${n != null ? ` (${n} tools)` : ""}`)
    } else {
      log(`mcp ${slug} probe failed: ${errMsg(r)}`)
      const isCurrent = diagnostics.isCurrentMcpRound
        ? diagnostics.isCurrentMcpRound(roundId)
        : diagnostics.isCurrent(roundId)
      if (isCurrent) requestRetry("mcp-probe")
    }
    await diagnostics.probeResult(roundId, r.ok)
    return r.ok
  }

  const drainMcpProbes = async () => {
    while (probeDrain) await probeDrain
    flushStagedProbes()
    if (!pendingMcpProbes.size) return
    let ran = false
    let allOk = true
    probeDrain = (async () => {
      const worker = async () => {
        while (pendingMcpProbes.size) {
          const next = pendingMcpProbes.entries().next()
          if (next.done) break
          const [id, { scope, slug, roundId }] = next.value
          pendingMcpProbes.delete(id)
          if (authorizedMcpSlugs.has(id)) {
            ran = true
            if (!(await probeMcp(scope, slug, roundId))) allOk = false
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, Math.max(1, pendingMcpProbes.size)) }, worker))
    })().finally(() => {
      probeDrain = null
      if (ran && allOk && !pendingMcpProbes.size && !stagedMcpProbes.size) onProbesSettled(true)
    })
    return probeDrain
  }

  const migrateMcpOwnership = async () => {
    const state = getState()
    let changed = false
    for (const [id, mine] of Object.entries(state.mcp)) {
      if (typeof mine === "string") {
        state.mcp[`global:${id}`] = { scope: "global", slug: id, hash: mine }
        delete state.mcp[id]
        changed = true
      } else if (!validOwner(id, mine)) {
        throw new Error("invalid MCP ownership state; scope changes postponed")
      }
    }
    if (changed) await saveState()
  }

  const removeOrphanedCredentials = async (state, candidates) => {
    if (!candidates.size) return
    const referenced = new Set()
    for (const row of Object.values(state.mcp ?? {})) {
      if (Array.isArray(row?.credentialRefs)) {
        for (const ref of row.credentialRefs) referenced.add(ref)
      }
    }
    for (const tx of Object.values(state.creations ?? {})) {
      if (tx?.kind === "mcp" && Array.isArray(tx?.credentialRefs)) {
        for (const ref of tx.credentialRefs) referenced.add(ref)
      }
    }
    const orphaned = [...candidates].filter((ref) => !referenced.has(ref))
    await mapLimit(orphaned, 4, async (cslug) => {
      storedCredentials.delete(cslug)
      const r = await run(["credentials", "rm", cslug], { timeoutMs: 30_000 })
      if (!r.ok && !isNotFound(r)) {
        log(`removing orphaned MCP credential ${cslug} failed: ${errMsg(r)}`)
      }
    })
  }

  const syncMcp = async ({ resourcePlan, desiredPlan }) => {
    await reconcileCreations("mcp")
    await migrateMcpOwnership()
    const state = getState()
    let incomplete = false
    const removedCredentialCandidates = new Set()
    const mcpScopes = opts?.syncLibraryMcp === false ? [] : resourcePlan.mcpScopes
    const wanted = new Map()
    for (const scope of mcpScopes) {
      for (const entry of desiredPlan.mcp.get(scope)?.values() ?? []) {
        if (entry.status === "unknown") {
          requestRetry("mcp-sync")
          incomplete = true
        }
        wanted.set(`${scope}:${entry.slug}`, { scope, slug: entry.slug, def: entry.definition })
      }
    }
    authorizedMcpSlugs = new Set(wanted.keys())
    const scopes = new Set([
      ...mcpScopes,
      ...Object.values(state.mcp).map((mine) => mine.scope),
    ])
    const current = new Map(
      await Promise.all([...scopes].map(async (scope) => [scope, await listMcpSlugs(scope)])),
    )

    // Apply every known revocation before additions. On a scope switch, a
    // failed old-layer cleanup must not be described as successful isolation.
    let revocationFailed = false
    const revocations = Object.entries(state.mcp).filter(([id]) => !wanted.has(id))
    await mapLimit(revocations, 4, async ([id, mine]) => {
      stagedMcpProbes.delete(id)
      pendingMcpProbes.delete(id)
      if (missingMcpScopes.has(mine.scope)) {
        for (const ref of mine.credentialRefs ?? []) removedCredentialCandidates.add(ref)
        delete state.mcp[id]
        await saveState([["mcp", id]])
        log(`removed MCP server ${mine.slug} (${mine.scope}; Bot no longer exists)`)
        return
      }
      if (!current.get(mine.scope)) {
        revocationFailed = true
        return
      }
      mcpListCache.delete(mine.scope)
      missingMcpScopes.delete(mine.scope)
      const r = await run(mcpCommand(mine.scope, "rm", mine.slug), { timeoutMs: 30_000 })
      if (r.ok || isNotFound(r)) {
        for (const ref of mine.credentialRefs ?? []) removedCredentialCandidates.add(ref)
        delete state.mcp[id]
        await saveState([["mcp", id]])
        log(`removed MCP server ${mine.slug} (${mine.scope}; no longer selected)`)
      } else {
        log(`removing MCP server ${mine.slug} (${mine.scope}) failed: ${errMsg(r)}`)
        requestRetry("mcp-sync")
        revocationFailed = true
      }
    })
    if (revocationFailed) {
      await removeOrphanedCredentials(state, removedCredentialCandidates)
      return { incomplete: true }
    }

    await mapLimit([...wanted.entries()], 4, async ([id, { scope, slug, def: source }]) => {
      if (isSuperseded()) {
        incomplete = true
        return
      }
      if (missingMcpScopes.has(scope)) {
        requestRetry("mcp-sync")
        incomplete = true
        return
      }
      const layer = current.get(scope)
      if (!source || !layer || state.creations?.[`mcp:${id}`]) {
        incomplete = true
        return
      }
      if (layer.has(slug) && !state.mcp[id]) {
        warnOnce(`mcp:${id}`, `MCP slug "${slug}" (${scope}) belongs to the user; skipped`)
        requestRetry("mcp-conflict")
        incomplete = true
        return
      }
      // Each scope receives its own copy: materializing credential references
      // in one Bot must not change another Bot's source digest.
      const def = structuredClone(source)
      const hash = defHash(def)
      const mine = state.mcp[id]
      const changed = !layer.has(slug) || mine?.hash !== hash
      const operation = await operations.begin("mcp", scope, slug, hash, ["revoke-mcp"], !changed)
      if (!changed) {
        if (operation) await operations.finish(operation)
        if (forceMcpProbe || layer.get(slug)?.connectionStatus !== "connected") {
          queueProbe(id, scope, slug)
        }
        return
      }
      if (!operation) {
        incomplete = true
        return
      }
      try {
        await materializeSecrets(def, { run, dryRun, storedCredentials, pendingCredentials })
      } catch (error) {
        await operations.finish(operation, false, [], error)
        log(`mcp ${slug} (${scope}) skipped: could not store its credential`)
        requestRetry("mcp-sync")
        incomplete = true
        return
      }
      const nextCredentialRefs = [...new Set(def.credentialRefs ?? [])]
      if (!layer.has(slug)) {
        state.creations ??= {}
        state.creations[`mcp:${id}`] = {
          kind: "mcp",
          scope,
          name: slug,
          sourceName: source.name,
          hash,
          contentHash: defHash(def),
          ...(nextCredentialRefs.length ? { credentialRefs: nextCredentialRefs } : {}),
        }
        await saveState([["creations", `mcp:${id}`]])
      }
      const r = layer.has(slug)
        ? await updateMcpServer(scope, slug, def)
        : await addMcpServer(scope, def)
      if (r.ok) {
        const prevCredentialRefs = Array.isArray(mine?.credentialRefs) ? mine.credentialRefs : []
        for (const ref of prevCredentialRefs) {
          if (!nextCredentialRefs.includes(ref)) removedCredentialCandidates.add(ref)
        }
        state.mcp[id] = {
          scope,
          slug,
          hash,
          sourceName: source.name,
          ...(nextCredentialRefs.length ? { credentialRefs: nextCredentialRefs } : {}),
        }
        const hadCreation = Boolean(
          state.creations && Object.hasOwn(state.creations, `mcp:${id}`),
        )
        if (hadCreation) delete state.creations[`mcp:${id}`]
        await operations.finish(operation, true, [
          ["mcp", id],
          ...(hadCreation ? [["creations", `mcp:${id}`]] : []),
        ])
        queueProbe(id, scope, slug)
      } else {
        await operations.finish(operation, false, [], Object.assign(Error(errMsg(r)), commandFailure(r)))
        log(`saving MCP server ${slug} (${scope}) failed (kept for retry): ${errMsg(r)}`)
        requestRetry("mcp-sync")
        incomplete = true
      }
    })
    await removeOrphanedCredentials(state, removedCredentialCandidates)
    return { incomplete }
  }

  const clearProbes = () => {
    authorizedMcpSlugs.clear()
    stagedMcpProbes.clear()
    pendingMcpProbes.clear()
  }

  return {
    listMcpSlugs,
    invalidateListCache: () => {
      mcpListCache.clear()
      missingMcpScopes.clear()
      storedCredentials.clear()
      pendingCredentials.clear()
    },
    syncMcp,
    drainMcpProbes,
    hasPendingProbes: () =>
      stagedMcpProbes.size > 0 || pendingMcpProbes.size > 0 || probeDrain !== null,
    clearProbes,
    setForceProbe: (value) => { forceMcpProbe = value },
  }
}
