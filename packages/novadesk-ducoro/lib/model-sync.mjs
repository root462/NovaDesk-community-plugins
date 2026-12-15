import {commandFailure} from './operation-controls.mjs'
import { stableRevision as preferenceRevision, stableStringify, trimmedString as str } from "./utils.mjs";
import { mapLimit } from "./performance.mjs";
// Reconcile Ducoro Bot addresses after a NovaDesk connection change. The wire
// model remains NovaDesk's ID; catalog references describe capabilities only.
const rows = value => Array.isArray(value) ? value : value?.agents ?? value?.bots
const record = value => value?.agent ?? value
const sameRefs = (a, b) => Object.keys({ ...a, ...b }).every(key => a?.[key] === b?.[key])

export const modelTarget = (opts, id, fallback) => opts.modelScope === 'agents' ? (opts.botModels?.[id] ?? fallback) : fallback
export const modelEligible = (opts, bot) => bot?.modelPreference?.connectionSlug === opts.connectionSlug && bot.modelPreference.runtime === 'pi-agent'
  && !(opts.pausedModels ?? []).includes(bot.id)
  && (!Array.isArray(opts.targetAgents) || !opts.targetAgents.length || opts.targetAgents.includes(bot.id))

function compatiblePreference(preference, model, info) {
  const next = { ...preference, model }
  const capability = info?.thinkingCapability
  const depths = Array.isArray(capability?.depths) ? capability.depths : []
  const levels = new Set(depths)
  if (capability?.canDisable) {
    levels.add('off')
    if (!depths.length) levels.add('on')
  }
  if (next.thinkingLevel && !levels.has(next.thinkingLevel)) delete next.thinkingLevel
  // The connection projection does not advertise speed support. On a model
  // change, use the target's default instead of carrying an unverified override.
  if (model !== preference.model) delete next.speedMode
  return next
}

const supersededError = () =>
  Object.assign(Error('model sync superseded by a gateway change'), {
    name: 'AbortError',
    code: 'GATEWAY_SUPERSEDED',
  })

export function createModelSync({ operations, opts, run, getState, save, requestRetry, log, isCurrent = () => true, onStatus = () => {} }) {
  const call = async args => {
    if (!isCurrent()) throw supersededError()
    const result = await run(args, { timeoutMs: 30_000 })
    if (!result.ok) throw Object.assign(Error('Ducoro command failed'),commandFailure(result))
    return result.json
  }
  const clearMigration = async () => {
    const state = getState()
    if (!state.modelMigration || opts.dryRun) return
    delete state.modelMigration
    await save([['modelMigration']])
  }
  // Persist a transition before replacing the connection default. Otherwise
  // an RPC failure/restart could forget which Bots followed the old selection.
  const prepare = async (slug, target, previous) => {
    if (opts.dryRun) return
    if (!opts.syncAgentModels || !target) {
      await clearMigration()
      return
    }
    const state = getState()
    const pending = state.modelMigration?.slug === slug ? state.modelMigration : null
    const from = new Set([...(pending?.from ?? []), pending?.target, previous].filter(id => id && id !== target))
    if (!from.size && !pending) {
      if (state.modelMigration && state.modelMigration.slug !== slug) await clearMigration()
      return
    }
    state.modelMigration = { slug, target, from: [...from] }
    await save([['modelMigration']])
  }
  const sync = async connection => {
    if (opts.dryRun) return
    if (!opts.syncAgentModels) {
      await clearMigration()
      onStatus('disabled', { targets: [], count: 0 })
      return
    }
    if (!connection) {
      await clearMigration()
      onStatus('skipped', { skipReason: 'not-selected', targets: [], count: 0 })
      return
    }
    const { slug } = connection
    const target = str(connection.defaultModel) || null
    const models = Array.isArray(connection.models) ? connection.models : []
    const state = getState()
    if (state.modelMigration && (state.modelMigration.slug !== slug || !target)) {
      delete state.modelMigration
      await save([['modelMigration']])
    }
    if (target && models.length && !models.includes(target)) throw Error('selected model is absent from the saved connection catalog')
    const migration = target && state.modelMigration?.slug === slug && state.modelMigration.target === target ? state.modelMigration : null
    const all = rows(await call(['agent', 'list']))
    if (!Array.isArray(all)) throw Error('unrecognized Ducoro Bot list response')
    const eligible = bot => modelEligible({...opts,connectionSlug:slug},bot)
    const bots = all.filter(eligible)
    const syncBots = bots.filter(bot => Boolean(modelTarget(opts, bot.id, target)))
    if (!syncBots.length) {
      if (state.modelMigration) {
        delete state.modelMigration
        await save([['modelMigration']])
      }
      onStatus(bots.length ? 'skipped' : 'configured', { ...(bots.length ? { skipReason: 'not-selected' } : {}), targets: [], count: 0 })
      return
    }
    onStatus('unknown', { targets: syncBots.map(bot => bot.id), count: syncBots.length })
    const status = await call(['connections', 'list', '--with-status'])
    const connections = Array.isArray(status) ? status : status?.connections
    const route = connections?.find(c => c.slug === slug)
    // Capabilities must belong to the route just saved, not a stale projection.
    if (!route || str(route.defaultModel) !== str(target) || str(route.baseUrl) !== str(connection.baseUrl)
      || JSON.stringify([...(route.models ?? [])].sort()) !== JSON.stringify([...models].sort())
      || !sameRefs(route.modelCapabilityRefs, connection.modelCapabilityRefs)
      || !Array.isArray(route.availableModelInfos)) throw Error('connection capability projection unavailable or changed; Bot sync deferred')
    const infos = route.availableModelInfos
    let complete = true
    const connectionSpec = {
      slug,
      baseUrl: connection.baseUrl ?? null,
      defaultModel: target,
      models: [...models].sort(),
      modelCapabilityRefs: connection.modelCapabilityRefs ?? {},
    }
    await mapLimit(syncBots, 4, async bot => {
      let operation
      const desired = {connection:connectionSpec,model:modelTarget(opts,bot.id,target),guard:opts.modelGuards?.[bot.id]}
      try {
        // The roster is only an index. Re-read the full preference so an
        // operator's recent route/control changes are not replaced by old data.
        const current = record(await call(['agent', 'get', bot.id]))
        if (current?.id !== bot.id) throw Error('unrecognized Ducoro Bot record')
        if (!eligible(current)) return
        const preference = current.modelPreference
        const model = modelTarget(opts,bot.id,target)
        if (models.length && !models.includes(model)) throw Error('assigned model unavailable; existing preference retained')
        const guard = opts.modelGuards?.[bot.id]
        if (guard?.model === model && preference.model !== model && preferenceRevision(preference) !== guard.revision) throw Error('Bot configuration changed after review; retained')
        const info = infos.find(info => info.id === model)
        if (!info) throw Error('effective model capabilities unavailable; Bot sync deferred')
        const next = compatiblePreference(preference, model, info)
        const unchanged = JSON.stringify(next) === JSON.stringify(preference)
        operation = operations ? await operations.begin('gateway',bot.id,'model',desired,['connection'],unchanged) : true
        if (!operation) {
          if (!unchanged) complete = false
          return
        }
        if (unchanged) { await operations?.finish(operation); return }
        await call(['agent', 'update', bot.id, '--patch', JSON.stringify({ modelPreference: next })])
        const verified = record(await call(['agent', 'get', bot.id]))
        if (verified?.id !== bot.id || !verified.modelPreference
          || Object.keys({ ...next, ...verified.modelPreference }).some(key => stableStringify(next[key]) !== stableStringify(verified.modelPreference[key]))) {
          throw Error('Bot model preference readback differs; reconciliation required')
        }
        const state = getState()
        state.modelApplied ??= {}
        state.modelApplied[bot.id] = { model: next.model, updatedAt: new Date().toISOString() }
        if (operations) await operations.finish(operation, true, [['modelApplied', bot.id]])
        else await save([['modelApplied', bot.id]])
        log(`Bot ${bot.id} model synchronized: ${preference.model} -> ${model}${preference.thinkingLevel && !next.thinkingLevel ? ' (unsupported thinking override cleared)' : ''}`)
      } catch (error) {
        if (error?.code === 'GATEWAY_SUPERSEDED' || !isCurrent()) throw supersededError()
        if (!operation && operations) {
          operation = await operations.begin('gateway', bot.id, 'model', desired, ['connection'])
          if (!operation) {
            complete = false
            return
          }
        }
        await operations?.finish(operation,false,[],error)
        complete = false
        log(`Bot ${bot.id} model sync deferred: ${error.message}`)
        requestRetry('bot-model-sync')
      }
    })
    if (complete && (migration || state.modelMigration)) {
      delete state.modelMigration
      await save([['modelMigration']])
    }
    onStatus(complete ? 'configured' : 'pending', { targets: syncBots.map(bot => bot.id), count: syncBots.length })
  }
  return { prepare, sync }
}
