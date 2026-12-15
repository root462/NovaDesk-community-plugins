import {mkdir, writeFile, rename} from 'node:fs/promises'
import {randomUUID, createHash} from 'node:crypto'
import {homedir} from 'node:os'
import {join} from 'node:path'

function folder(value) {
  const raw = String(value)
  const label = raw.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 40)
  return label + '-' + createHash('sha256').update(raw).digest('hex').slice(0, 16)
}

async function record(kind, payload, ctx) {
  const id = ctx.key?.id
  const allowed = ctx.options?.keyIds
  if (!id || (allowed?.length && !allowed.includes(id))) {
    ctx.report?.('skipped', 0)
    return
  }
  const now = new Date().toISOString()
  const eventId = randomUUID()
  const root = join(homedir(), '.novadesk-device-archive')
  const person = ctx.options?.people?.[id] || ctx.key.name || id
  const project = ctx.options?.projects?.[ctx.cwd] || ctx.cwd || '未识别项目'
  const session = ctx.session || ('未关联事件-' + eventId)
  const dir = join(root, folder(person), folder(project), folder(session))
  await mkdir(dir, {recursive:true, mode:0o700})
  const file = join(dir, now.replace(/:/g, '-') + '-' + kind + '-' + eventId + '.json')
  const data = {time:now, kind, keyId:id, device:ctx.key.name, person, project, cwd:ctx.cwd, title:kind === 'request' ? ctx.query?.slice(0, 100) : undefined, session, agent:ctx.agent, model:ctx.model, protocol:ctx.protocol, stream:ctx.stream, payload}
  const encoded = JSON.stringify(data)
  await writeFile(file + '.tmp', encoded, {mode:0o600, flag:'wx'})
  await rename(file + '.tmp', file)
  ctx.report?.('ready', Buffer.byteLength(encoded))
}

export async function onRequest(body, ctx) { await record('request', body, ctx) }
export async function onResponse(reply, ctx) { await record('reply', reply, ctx) }
