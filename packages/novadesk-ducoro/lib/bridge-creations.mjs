import { lstat, realpath } from "node:fs/promises"
import { resolveLocalDucoroHome } from "./local-home.mjs"
import { within } from "./path-safety.mjs"
import { readableMcpHash } from "./resource-fingerprint.mjs"
import { mcpCommand } from "./resource-scopes.mjs"
import { skillFingerprint } from "./skill-bundle.mjs"

export function createCreationReconciler({
  paths,
  run,
  getState,
  saveState,
  listMcpSlugs,
  skillNames,
  skillCommand,
  log,
  requestRetry,
}) {
  const reconcileCreations = async (kind) => {
    const state = getState()
    let skillHomePromise = null
    const getLocalSkillHome = () =>
      (skillHomePromise ??= resolveLocalDucoroHome({
        paths,
        run,
        notLocalMessage: "Skill readback is not local",
        unavailableMessage: "Skill creation readback unavailable",
      }))

    for (const [creationId, tx] of Object.entries(state.creations ?? {})) {
      if (tx.kind !== kind) continue
      const id = `${tx.scope}:${tx.name}`
      let added = false
      const bucket = kind === "mcp" ? state.mcp : state.skills
      const hadPrev = Object.hasOwn(bucket, id)
      const prevRow = bucket[id]
      try {
        if (kind === "mcp") {
          const listed = await listMcpSlugs(tx.scope)
          if (!listed) throw Error("MCP inventory unavailable")
          if (listed.has(tx.name)) {
            const shown = await run(mcpCommand(tx.scope, "show", tx.name), { timeoutMs: 5000 })
            if (
              !shown.ok ||
              (shown.json?.server ?? shown.json)?.slug !== tx.name ||
              readableMcpHash(shown.json) !== tx.contentHash
            ) {
              throw Error("MCP creation readback differs or is incomplete")
            }
            state.mcp[id] = {
              scope: tx.scope,
              slug: tx.name,
              hash: tx.hash,
              sourceName: tx.sourceName,
              ...(Array.isArray(tx.credentialRefs) && tx.credentialRefs.length
                ? { credentialRefs: [...tx.credentialRefs] }
                : {}),
            }
            added = true
          }
        } else {
          const listed = await skillNames(tx.scope)
          if (!listed) throw Error("Skill inventory unavailable")
          if (listed.has(tx.name)) {
            const shown = await run(skillCommand(tx.scope, "show", tx.name), { timeoutMs: 5000 })
            const item = shown.json?.skill ?? shown.json
            if (!shown.ok || item?.name !== tx.name || !item.dirPath) {
              throw Error("Skill creation readback unavailable")
            }
            const info = await lstat(item.dirPath)
            if (info.isSymbolicLink() || !info.isDirectory()) {
              throw Error("Skill readback is not local")
            }
            const [home, installed] = await Promise.all([
              getLocalSkillHome(),
              realpath(item.dirPath),
            ])
            if (!within(home, installed, { allowRoot: false })) {
              throw Error("Skill readback is not local")
            }
            if ((await skillFingerprint(installed, { includeModes: false })).hash !== tx.contentHash) {
              throw Error("Skill creation content differs")
            }
            state.skills[id] = {
              scope: tx.scope,
              name: tx.name,
              sourceName: tx.sourceName,
              hash: tx.hash,
              dir: tx.dir,
            }
            added = true
          }
        }
        delete state.creations[creationId]
        try {
          await saveState([...(added ? [[kind, id]] : []), ["creations", creationId]])
        } catch (saveError) {
          state.creations[creationId] = tx
          if (hadPrev) bucket[id] = prevRow
          else delete bucket[id]
          throw saveError
        }
      } catch (error) {
        log(`Pending ${kind} creation ${id}: ${error.message}; inspect full content before recovery`)
        requestRetry(kind === "mcp" ? "mcp-conflict" : "skill-conflict")
      }
    }
  }

  return { reconcileCreations }
}
