import {commandFailure} from './operation-controls.mjs'
import { writeFileAtomic } from './fs-atomic.mjs'
import { resolveLocalDucoroHome } from './local-home.mjs'
import { mapLimit } from './performance.mjs'
// Total's additional resources. Never execute hook commands as a substitute
// for runtime events: a filesystem notification is not a tool/session event.
import { readFile, mkdir, rm, lstat } from 'node:fs/promises'
import { totalTargets } from './resource-fingerprint.mjs'
import { sha256 as hash } from './utils.mjs'
import { join } from 'node:path'

// Keep legacy ownership markers so upgrades can restore existing Profiles.
const BEGIN = '<!-- novadesk-ducoro-total:begin -->'
const END = '<!-- novadesk-ducoro-total:end -->'
const enabled = x => x && !x.offHere && x.disabled !== true && x.enabled !== false
const assigned = x => enabled(x) && Array.isArray(x.agents) && x.agents.includes('ducoro')
const list = value => Array.isArray(value) ? value : value?.agents ?? value?.bots
const readOptional = async path => {
  try { return await readFile(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e }
}

export function instructionBlock(text) {
  const body = text.trim()
  return body ? `\n\n${BEGIN}\n${body}\n${END}\n` : ''
}

export function combineInstructions(source, extra) {
  return [source, extra].filter(Boolean).join('\n\n').trim()
}

export function instructionsMatch(profile, block) {
  if (!block) return !profile.includes(BEGIN) && !profile.includes(END)
  // Ducoro may normalize blank lines at the profile's edges. Match the exact
  // managed content between markers, including all of its internal whitespace.
  const body = block.trim()
  const start = profile.indexOf(body)
  const end = start + body.length
  return start >= 0 && (start === 0 || profile[start - 1] === '\n') &&
    (end === profile.length || profile[end] === '\n' || profile.startsWith('\r\n', end)) &&
    profile.indexOf(BEGIN) === profile.lastIndexOf(BEGIN) &&
    profile.indexOf(END) === profile.lastIndexOf(END)
}

export function mergeInstructions(profile, previous, text) {
  if (typeof text === 'string' && (text.includes(BEGIN) || text.includes(END))) {
    throw Object.assign(Error('instruction text cannot contain managed markers'), { failureClass: 'conflict' })
  }
  const block = instructionBlock(text)
  if (previous && instructionsMatch(profile, previous)) {
    if (previous.trim() === block.trim()) return { profile, block }
    if (profile.includes(previous)) return { profile: profile.replace(previous, () => block), block }
    const updated = profile.replace(previous.trim(), () => block.trim())
    return { profile: updated.trim() ? updated : '', block }
  }
  if (!instructionsMatch(profile, '')) throw Error('instruction block edited or duplicated; retained')
  return { profile: profile + block, block }
}

export function renderSubagent(item) {
  if (!/^[a-z0-9][a-z0-9-]{1,49}$/.test(item.name) || ['default', 'main'].includes(item.name)) throw Error('invalid subagent name')
  if (typeof item.description !== 'string' || !item.description.trim() || typeof item.prompt !== 'string' || !item.prompt.trim()) throw Error('invalid subagent description or prompt')
  // NovaDesk's skills/MCP restrictions have no equivalent verified mapping in
  // Ducoro. Refuse them rather than silently giving a child broader access.
  if (item.skills?.length || item.mcp?.length) throw Error('subagent skill/MCP restrictions cannot be faithfully projected')
  const fields = { name: item.name, description: item.description }
  if (item.model) throw Error('NovaDesk subagent model ids require a Ducoro runtime mapping; omitted models inherit the parent')
  return '---\n' + Object.entries(fields).map(([k,v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n---\n' + item.prompt + '\n'
}

export function createTotalSync({ operations, opts, paths, run, save, getState, requestRetry, log }) {
  const problem = (report, key, message) => {
    report.errors.push({ resource: key, message })
    requestRetry('total-resource')
  }
  const call = async args => {
    const result = await run(args, { timeoutMs: 5000 })
    if (!result.ok) throw Object.assign(Error(`Ducoro ${args.slice(0, 2).join(' ')} failed`),commandFailure(result))
    return result.json
  }
  // Direct file writes are allowed by Ducoro only for named subagents on the
  // same daemon host. Reject remote CLI overrides and mismatched homes.
  const localHome = () =>
    resolveLocalDucoroHome({
      paths,
      run,
      notLocalMessage: 'subagent writes require the local Ducoro daemon',
      unavailableMessage: 'cannot verify local daemon home',
    })
  const safeDirectory = async (home, id) => {
    if (!/^agt-[a-zA-Z0-9-]+$/.test(id)) throw Error('invalid Ducoro Bot id')
    const agents = join(home, 'agents')
    const bot = join(agents, id)
    for (const path of [agents, bot]) {
      const info = await lstat(path)
      if (info.isSymbolicLink() || !info.isDirectory()) throw Error('subagent parent must be a local ordinary directory')
    }
    const dir = join(bot, 'subagents')
    await mkdir(dir, { recursive: true })
    if ((await lstat(dir)).isSymbolicLink()) throw Error('subagent directory must not be a symlink')
    return dir
  }
  return async library => {
    if (opts.dryRun) return { fullLibrarySupport: false, dryRun: true }
    const state = getState()
    state.total ??= { profiles: {}, files: {} }
    const owned = state.total
    const report = {
      version: 1, updatedAt: new Date().toISOString(),
      features: {
        instructions: { status: 'idle' }, mcp: { status: 'handled-by-basic-engine' },
        skills: { status: 'handled-by-basic-engine' },
        subagents: { status: 'conditional', reason: 'NovaDesk does not expose a Ducoro subagent assignment chip; use subagentNames explicitly. Local daemon required; no model or skill/MCP restrictions.' },
        hooks: { status: 'unsupported', reason: 'NovaDesk plugin library and Ducoro CLI expose no generic runtime hook adapter.' },
        rtk: { status: 'unsupported', reason: 'NovaDesk RTK installers do not support plugin Agents; Ducoro exposes no shell interception adapter.' },
      }, errors: [], targets: [],
      sessionReload: 'Configuration changes do not prove running sessions have reloaded. No automatic session restart.',
    }
    let instructionsActive
    let subagentsActive
    try {
      const instructionOn = opts.syncInstructions && assigned(library.instructions)
      const hasBotInstructions = opts.syncInstructions && Object.values(opts.botInstructions ?? {}).some(v => typeof v === 'string' && v.trim())
      instructionsActive = Boolean(instructionOn || hasBotInstructions)
      if (library.subagents != null && !Array.isArray(library.subagents)) throw Error('unrecognized subagents schema')
      const selectedSubagents = (library.subagents ?? []).filter(x => enabled(x) &&
        (assigned(x) || (Array.isArray(opts.subagentNames) && opts.subagentNames.includes(x.name))))
      subagentsActive = Boolean(opts.syncSubagents && selectedSubagents.length)
      const active = instructionsActive || subagentsActive
      const hasOwned = Object.keys(owned.profiles).length || Object.keys(owned.files).length
      if (active || hasOwned) {
        const all = list(await call(['agent', 'list']))
        if (!Array.isArray(all)) throw Error('unrecognized Ducoro Bot list response')
        const existingBotIds = new Set(all.map(a => a?.id).filter(Boolean))
        const targets = totalTargets(all, opts)
        const ids = new Set(targets.map(a => a.id))
        report.targets = [...ids]
        if (active && !targets.length) report.errors.push({ resource: 'targets', message: 'No target Bots: bind a Bot to the NovaDesk connection or configure targetAgents.' })
        let instructionText = ''
        let instructionReady = true
        let instructionError
        if (instructionOn) {
          try {
            // The Agent export is the official aggregate of named instruction
            // sets, external files and NovaDesk's marker ownership rules.
            const exported = await readOptional(paths.instructions)
            if (exported === null) throw Object.assign(Error('NovaDesk instruction export missing; run novadesk library sync'), {failureClass:'temporary'})
            const match = /<!-- novadesk:begin[^\n]*-->\r?\n([\s\S]*?)<!-- novadesk:end -->/.exec(exported)
            if (!match) throw Object.assign(Error('NovaDesk instruction export incomplete; retaining current instructions'), {failureClass:'temporary'})
            instructionText = match[1]
          } catch (e) { instructionReady = false; instructionError = e; problem(report, 'instructions', e.message) }
        }
        await mapLimit([...new Set([...ids, ...Object.keys(owned.profiles)])], 4, async (id) => {
          let operation;
          const desiredPayload = {
            selected: ids.has(id),
            instructionReady,
            instructionText,
            enabled: opts.syncInstructions,
            extra: opts.botInstructions?.[id],
          }
          try {
            if (!ids.has(id) && !existingBotIds.has(id)) {
              delete owned.profiles[id]
              await save([['total', 'profiles', id], ['total', 'files']])
              return
            }
            if (instructionOn && ids.has(id) && !instructionReady) {
              operation = operations ? await operations.begin('total',id,'instructions',desiredPayload,['instruction-export']) : true
              if (operation) await operations?.finish(operation,false,[],instructionError)
              report.errors.push({resource:`instructions:${id}`,message:instructionError.message})
              return
            }
            const desiredText = opts.syncInstructions && ids.has(id) ? combineInstructions(instructionText, opts.botInstructions?.[id]) : ''
            if (!desiredText && !Object.hasOwn(owned.profiles, id)) return
            const bot = await call(['agent', 'get', id])
            const record = bot?.agent ?? bot
            if (record.id !== id || typeof record.profile !== 'string') throw Error('unrecognized Ducoro Bot record')
            const entry = owned.profiles[id]
            const previous = entry?.pending && instructionsMatch(record.profile, entry.pending) ? entry.pending : entry?.block
            const next = mergeInstructions(record.profile, previous, desiredText)
            operation = operations ? await operations.begin('total',id,'instructions',desiredPayload,[],record.profile===next.profile && !entry?.pending && (entry?.block??'')===next.block) : true
            if (!operation) { if(record.profile!==next.profile || entry?.pending || (entry?.block??'')!==next.block)report.errors.push({resource:`instructions:${id}`,message:'Instruction change is paused or blocked by a previous failure'}); return }
            if (record.profile !== next.profile) {
              // Save the intended block before the RPC. After a lost response,
              // either the old or new exact block is recognizable on retry.
              owned.profiles[id] = { block: previous || next.block, pending: next.block }
              await save([['total', 'profiles', id], ['total', 'files']])
              await call(['agent', 'update', id, '--patch', JSON.stringify({ profile: next.profile })])
            }
            if (next.block) owned.profiles[id] = { block: next.block }
            else delete owned.profiles[id]
            if (operations) await operations.finish(operation, true, [['total', 'profiles', id], ['total', 'files']])
            else await save([['total', 'profiles', id], ['total', 'files']])
          } catch (e) {
            if (!operation && operations) {
              operation = await operations.begin('total',id,'instructions',desiredPayload,[])
              if (!operation) {
                report.errors.push({resource:`instructions:${id}`,message:e.message})
                return
              }
            }
            await operations?.finish(operation,false,[],e)
            problem(report, `instructions:${id}`, e.message)
          }
        })
        report.features.instructions.status = instructionsActive ? (instructionReady ? 'configured' : 'pending') : 'off'
        if ((opts.syncSubagents && selectedSubagents.length) || Object.keys(owned.files).length) {
          const home = await localHome()
          const wanted = new Map()
          for (const bot of targets) for (const item of opts.syncSubagents ? selectedSubagents : []) {
            const key = `${bot.id}/${item.name}`
            // Reserve selected-but-invalid definitions: retain the previous
            // version, and report the failure instead of treating it as removal.
            wanted.set(key, null)
            try { wanted.set(key, renderSubagent(item)) } catch (e) {
              const classified = e?.failureClass ? e : Object.assign(Error(e?.message ?? String(e)), { failureClass: 'conflict' })
              if (operations) {
                const op = await operations.begin('total', bot.id, `subagent:${key}`, { invalid: true, item }, ['local-daemon'])
                if (!op) {
                  report.errors.push({ resource: `subagent:${key}`, message: classified.message })
                  continue
                }
                await operations.finish(op, false, [], classified)
              }
              problem(report, `subagent:${key}`, classified.message)
            }
          }
          await mapLimit(Object.entries(owned.files).filter(([key]) => !wanted.has(key)), 4, async ([key, old]) => {
            let operation;
            try {
              if (!existingBotIds.has(old.botId)) {
                delete owned.files[key]
                await save([['total', 'files', key], ['total', 'profiles']])
                return
              }
              const dir = await safeDirectory(home, old.botId)
              if (!/^[a-z0-9][a-z0-9-]{1,49}$/.test(old.name)) throw Error('invalid owned subagent name')
              const path = join(dir, `${old.name}.md`)
              const current = await readOptional(path)
              if (current !== null && ![old.hash, old.pending].includes(hash(current))) throw Error('subagent edited by user; retained')
              operation = operations ? await operations.begin('total', old.botId, `subagent:${key}`, null, ['local-daemon']) : true
              if (!operation) {
                report.errors.push({ resource: `subagent:${key}`, message: 'Subagent change is paused or blocked by a previous failure' })
                return
              }
              if (current !== null && !(await lstat(path)).isSymbolicLink()) await rm(path)
              else if (current !== null) throw Error('subagent became a symlink; retained')
              delete owned.files[key]
              if (operations) await operations.finish(operation, true, [['total', 'files', key], ['total', 'profiles']])
              else await save([['total', 'files', key], ['total', 'profiles']])
            } catch (e) {
              if (!operation && operations) {
                operation = await operations.begin('total', old.botId, `subagent:${key}`, null, ['local-daemon'])
                if (!operation) {
                  report.errors.push({ resource: `subagent:${key}`, message: e.message })
                  return
                }
              }
              await operations?.finish(operation, false, [], e)
              problem(report, `subagent:${key}`, e.message)
            }
          })
          const byBot = new Map()
          for (const [key, content] of wanted) {
            if (content === null) continue
            const [botId, name] = key.split('/')
            let list = byBot.get(botId)
            if (!list) { list = []; byBot.set(botId, list) }
            list.push({ key, botId, name, content })
          }
          await mapLimit([...byBot.entries()], 4, async ([botId, items]) => {
            const writtenOps = []
            for (const { key, name, content } of items) {
              let operation;
              try {
                const dir = await safeDirectory(home, botId)
                const path = join(dir, `${name}.md`)
                const current = await readOptional(path)
                const old = owned.files[key]
                if (current !== null && ((await lstat(path)).isSymbolicLink() || !old || ![old.hash, old.pending].includes(hash(current)))) throw Error('subagent file belongs to user or was edited; retained')
                operation = operations ? await operations.begin('total',botId,`subagent:${key}`,content,['local-daemon'],current===content && !old?.pending && old?.hash===hash(content)) : true
                if (!operation) { if(current!==content || old?.pending || old?.hash!==hash(content))report.errors.push({resource:`subagent:${key}`,message:'Subagent change is paused or blocked by a previous failure'}); continue }
                if (current !== content) {
                  owned.files[key] = { botId, name, hash: old?.hash ?? hash(content), pending: hash(content) }
                  await save([['total', 'files', key], ['total', 'profiles']])
                  await writeFileAtomic(path, content, { mode: 0o600 })
                }
                const nextRecord = { botId, name, hash: hash(content) }
                writtenOps.push({ key, operation, nextRecord })
              } catch (e) {
                if (!operation && operations) {
                  operation = await operations.begin('total', botId, `subagent:${key}`, content, ['local-daemon'])
                  if (!operation) {
                    report.errors.push({ resource: `subagent:${key}`, message: e.message })
                    continue
                  }
                }
                await operations?.finish(operation,false,[],e)
                problem(report, `subagent:${key}`, e.message)
              }
            }
            if (writtenOps.length) {
              try {
                const readback = await call(['agent', 'subagents', botId])
                if (readback?.warnings?.length) throw Error('Ducoro reports subagent projection warnings; inspect agent subagents')
                for (const { key, operation, nextRecord } of writtenOps) {
                  owned.files[key] = nextRecord
                  if (operations) await operations.finish(operation, true, [['total', 'files', key], ['total', 'profiles']])
                  else await save([['total', 'files', key], ['total', 'profiles']])
                }
              } catch (e) {
                for (const { key, operation } of writtenOps) {
                  await operations?.finish(operation, false, [], e)
                  problem(report, `subagent:${key}`, e.message)
                }
              }
            }
          })
          report.features.subagents.status = 'configured-with-limitations'
        }
      }
    } catch (e) { problem(report, 'total', e.message) }
    if (report.errors.some(e => e.resource.startsWith('instructions') || (e.resource === 'targets' && instructionsActive) || (e.resource === 'total' && (instructionsActive ?? opts.syncInstructions) && report.features.instructions.status === 'idle'))) report.features.instructions.status = 'pending'
    if (report.errors.some(e => e.resource.startsWith('subagent') || (e.resource === 'targets' && subagentsActive) || (e.resource === 'total' && ((subagentsActive ?? opts.syncSubagents) || Object.keys(owned.files).length)))) report.features.subagents.status = 'pending'
    report.ok = report.errors.length === 0
    // Full support is deliberately false until both products expose adapters.
    report.fullLibrarySupport = false
    for (const error of report.errors) log(`Total ${error.resource}: ${error.message}`)
    return report
  }
}
