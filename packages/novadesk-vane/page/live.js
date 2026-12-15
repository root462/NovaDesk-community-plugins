'use strict'

const apiKey = document.querySelector('meta[name="vane-api"]').content
const archiveRecords = new Map(), traceRecords = new Map(), eventRecords = new Map(), samples = new Map()
let stream, windowRead, refreshTimer, completionTimer, sampleTimer, retryTimer, nextRender = 0, failures = 0, gatewayPID = null
let recordsChanged = false
let traceRead = null, terminalTimer, traceSeq = 0, traceAccess = 'loading'
let traceRefreshQueued = false
let reopening = false, noticedRestart = false

async function api(path, signal) {
  const response = await fetch(`api/${path}`, { signal, headers: { 'X-Vane-Key': apiKey }, cache: 'no-store' })
  if (response.status === 401 && pageVisible() && !signal.aborted && !reopening) {
    if (document.querySelector('#vane-options[open]')) {
      if (!noticedRestart) window.dispatchEvent(new Event('vane-service-renewed'));
      noticedRestart = true;
    } else {
      // WebKit can retain the document when reloading a sandboxed frame.
      reopening = true
      const next = new URL(location.href)
      next.searchParams.set('_vane', Date.now())
      next.searchParams.delete('_vane_retry')
      location.replace(next.href)
    }
  }
  if (!response.ok) throw Object.assign(Error(`Vane read ${response.status}`), { status: response.status })
  return response
}
const json = async (path, signal) => (await api(path, signal)).json()

function outputRate(route) {
  const pair = samples.get(`${route.id}:${route.attempt}`)
  if (!pair?.previous || performance.now() - pair.observed > 3500) return null
  const { current, previous } = pair
  const elapsed = current.contentAt - previous.contentAt, tokens = current.estTok - previous.estTok
  return elapsed > 0 && tokens > 0 && previous.estTok > 0 ? tokens * 1000 / elapsed : null
}
function scheduleRender() {
  if (nextRender || !pageVisible()) return
  nextRender = requestAnimationFrame(() => {
    nextRender = 0
    if (recordsChanged) syncRecords()
    render()
  })
}
function evidence(r, current) {
  const target = endpoint('provider', r.provider || current?.provider || '', r.providerName)
  const when = r.at ?? current?.at
  const tries = (r.tries || []).map(t => ({ ...t, target: endpoint('provider', t.provider, t.providerName), seat: safeText(t.seat),
    selected: safeText(t.selected), actualProvider: safeText(t.upstream), upstream: safeText(t.wire || t.model || t.selected), served: safeText(t.served),
    ms: t.ms || null, first: t.first || null,
    result: `${{ active: '等待上游', ok: '已答复', failure: '尝试失败', cancel: '已取消' }[t.state] || '结果未留存'}${t.httpStatus ? ` · HTTP ${t.httpStatus}` : ''}`,
  }))
  return { ...r, at: when, date: dateParts(when), time: clockStamp(when), client: endpoint('client', r.agent || current?.agent || ''),
    target, tries, model: safeText(r.model || current?.model), served: safeText(r.served),
    phase: current?.phase || r.phase, duration: r.ms ? r.ms / 1000 : null, ttft: r.ttft ? r.ttft / 1000 : null }
}
function activityOutcome(row) {
  if (row.failed) return 'failure'
  if (row.status === 499) return 'cancel'
  return row.status >= 400 ? 'failure' : row.status ? 'ok' : ''
}
function applyAttemptEnd(tries, row) {
  const index = row.attempt - 1, attempt = tries[index]
  if (attempt?.state !== 'active' || (row.provider && attempt.target !== endpoint('provider', row.provider))) return
  tries[index] = { ...attempt, state: activityOutcome(row), httpStatus: row.status, ms: row.ms || attempt.ms,
    result: row.status ? `尝试结束 · HTTP ${row.status}` : '尝试结束' }
}
function syncRecords() {
  recordsChanged = false
  const merged = new Map(archiveRecords)
  for (const [id, event] of eventRecords) if (!merged.has(id)) merged.set(id, event)
  for (const [id, trace] of traceRecords) {
    const previous = merged.get(id)
    const terminal = trace.status === 'active' && previous && previous.status !== 'active' ? previous : null
    let record = { ...trace, usage: trace.usage?.length ? trace.usage : previous?.usage, cost: previous?.cost }
    if (terminal) {
      record = { ...record, status: terminal.status, phase: terminal.phase, duration: terminal.duration ?? record.duration,
        ttft: terminal.ttft ?? record.ttft, target: terminal.target, httpStatus: terminal.httpStatus || record.httpStatus }
      const attemptEnd = eventRecords.get(id)?.attemptEnd
      if (attemptEnd) {
        record.tries = record.tries.slice()
        applyAttemptEnd(record.tries, attemptEnd)
      }
    }
    merged.set(id, record)
  }
  for (const row of activityRows.values()) {
    const previous = merged.get(row.id)
    if (previous && previous.status !== 'active') continue
    const active = evidence({ ...row, status: 'active', source: 'activity' }, row)
    const tries = previous?.tries.slice() ?? []
    if (row.attempt === tries.length + 1 && row.provider && row.phase !== 'attempt_done') {
      tries.push({ target: active.target, upstream: '', state: 'active', ms: null, first: null, result: '等待上游' })
    }
    const attempt = tries[row.attempt - 1]
    if (row.phase === 'attempt_done') applyAttemptEnd(tries, row)
    else if (row.phase === 'responding' && attempt?.state === 'active' && (!row.provider || attempt.target === active.target)) {
      tries[row.attempt - 1] = { ...attempt, first: attempt.first || row.ttft || null, result: '正在接收上游输出' }
    }
    const first = attempt?.offset != null && row.ttft ? (attempt.offset + row.ttft) / 1000 : null
    merged.set(row.id, { ...(previous ?? active), target: row.provider ? active.target : previous?.target ?? active.target,
      phase: row.phase, ttft: previous?.ttft ?? first, tries })
  }
  const opened = state.inspect === 'record' && traces[state.selected]
  if (opened && inPeriod(opened.at)) {
    const current = merged.get(opened.id)
    if (!current || (opened.source === 'trace' && !traceRecords.has(opened.id))) {
      const status = opened.status !== 'active' && opened.status !== 'stale' ? opened.status : current?.status ?? 'stale'
      merged.set(opened.id, { ...opened, cost: current?.cost ?? opened.cost, status,
        duration: opened.duration ?? current?.duration ?? null, ttft: opened.ttft ?? current?.ttft ?? null, heldSnapshot: true })
    }
  }
  for (const key of Object.keys(traces)) if (!merged.has(key)) delete traces[key]
  for (const [id, item] of merged) traces[id] = item
}

function selectArchive() {
  clearTimeout(completionTimer)
  completionTimer = 0
  archiveRows = []
  archiveSummary = null
  archiveP50 = null
  archiveP50Series = []
  timedCount = 0
  archiveState = 'loading'
  archiveRecords.clear()
  syncRecords()
  refreshArchive()
}
async function refreshArchive() {
  clearTimeout(refreshTimer)
  windowRead?.abort()
  if (!pageVisible()) return
  const controller = new AbortController()
  windowRead = controller
  const { signal } = controller
  const readIsCurrent = () => windowRead === controller && !signal.aborted
  let selected = state.period
  try {
    const result = await json(`summary?window=${encodeURIComponent(selected.request)}`, signal)
    if (!readIsCurrent()) return
    calendarReady = true
    if (setDisplayZone(result.timeZone, result.dayStart)) {
      for (const records of [archiveRecords, eventRecords, traceRecords]) {
        for (const record of records.values()) {
          record.date = dateParts(record.at)
          record.time = clockStamp(record.at)
        }
      }
    }
    selected = readPeriod(selected.key, selected.from, selected.to)
    if (selected.request !== state.period.request) {
      state.period = selected
      selectArchive()
      return
    }
    state.period = selected
    if (archiveState !== 'ready') {
      archiveSummary = result
      scheduleRender()
    }
    const full = await json(`archive?window=${encodeURIComponent(selected.request)}`, signal)
    if (!readIsCurrent()) return
    archiveSummary = { ...full.summary, earliest: full.earliest }
    archiveP50 = full.p50
    archiveP50Series = full.p50Series
    timedCount = full.timed
    archiveRows = full.pairs.map(row => ({ ...row, client: endpoint('client', row.agent), provider: endpoint('provider', row.provider, row.providerName) }))
    archiveRecords.clear()
    for (const r of full.records) archiveRecords.set(r.id, evidence(r))
    archiveState = 'ready'
    syncRecords()
    scheduleRender()
    window.dispatchEvent(new Event('vane-endpoints'))
    // Roll time windows forward during quiet periods, too.
    if (state.period.live) refreshTimer = setTimeout(refreshArchive, 60000)
  } catch {
    if (!readIsCurrent()) return
    archiveState = 'error'
    scheduleRender()
    refreshTimer = setTimeout(refreshArchive, 4000)
  } finally {
    if (windowRead === controller) windowRead = null
  }
}
function queueArchive() {
  if (completionTimer || !state.period.live) return
  // A busy stream still refreshes the ledger periodically. A single completion
  // never restarts an archive read already in progress.
  completionTimer = setTimeout(() => {
    completionTimer = 0
    if (windowRead) queueArchive()
    else if (state.period.live) refreshArchive()
  }, 1500)
}
function sessionMatches(signal) { return stream?.signal === signal && !signal.aborted && pageVisible() }
async function readTrace(signal) {
  if (traceRead?.signal === signal) return traceRead.job
  const job = (async () => {
    try {
      let delta = await json(`trace?after=${traceSeq}`, signal)
      if (!sessionMatches(signal)) return
      if (gatewayPID !== null && gatewayPID !== delta.pid) {
        samples.clear()
        eventRecords.clear()
        traceRecords.clear()
        delta = await json('trace', signal)
        if (!sessionMatches(signal)) return
      }
      traceAccess = 'ready'
      const { routes, ids, seq, pid } = delta
      gatewayPID = pid
      traceSeq = seq
      const currentIDs = new Set(ids)
      for (const id of traceRecords.keys()) if (!currentIDs.has(id)) traceRecords.delete(id)
      for (const record of routes) {
        if (!record.id || record.at === null) continue
        const active = activityRows.get(record.id)
        if (active?.phase === 'responding' && active.attempt === record.tries.length) {
          const key = `${record.id}:${active.attempt}`
          const old = samples.get(key)
          if (record.contentAt > (old?.current.contentAt || 0)) samples.set(key, { previous: old?.current, current: record, observed: performance.now() })
        }
        traceRecords.set(record.id, evidence(record, active))
      }
      const liveSampleKeys = new Set([...activityRows.values()].map(row => `${row.id}:${row.attempt}`))
      for (const key of samples.keys()) if (!liveSampleKeys.has(key)) samples.delete(key)
      syncRecords()
      scheduleRender()
    } catch (error) {
      if (!sessionMatches(signal)) return
      traceAccess = error.status === 403 ? 'denied' : 'unavailable'
      scheduleRender()
    }
  })()
  traceRead = { signal, job }
  try { await job } finally {
    if (traceRead?.job === job) {
      traceRead = null
      if (traceRefreshQueued && sessionMatches(signal)) {
        traceRefreshQueued = false
        void readTrace(signal)
      }
    }
  }
}
function sampleActive(signal) {
  if (sampleTimer || !sessionMatches(signal) || ![...activityRows.values()].some(r => r.phase === 'responding')) return
  sampleTimer = setTimeout(async () => {
    sampleTimer = 0
    await readTrace(signal)
    sampleActive(signal)
  }, 750)
}
function setTerminal(row, status) {
  terminalSignal = { phase: row.phase, id: row.id, result: status === 'ok' ? 'success' : status === 'stale' ? null : status }
  clearTimeout(terminalTimer)
  terminalTimer = setTimeout(() => { terminalSignal = null; scheduleRender() }, 900)
}
function receive(row, signal) {
  if (!row.id || !row.phase || row.at === null) return
  snapshotAt = Date.now()
  const terminal = row.phase === 'done' || row.phase === 'dropped'
  if (terminal) {
    const last = activityRows.get(row.id)
    const attemptEnd = last?.phase === 'attempt_done' && last.attempt === row.attempt ? last : null
    activityRows.delete(row.id)
    const status = row.phase === 'dropped' ? 'stale' : activityOutcome(row) || 'ok'
    setTerminal(row, status)
    eventRecords.set(row.id, evidence({ ...row, status, source: 'activity', ttft: 0, httpStatus: row.status, attemptEnd }))
    if (eventRecords.size > 60) eventRecords.delete(eventRecords.keys().next().value)
    if (row.phase === 'done') queueArchive()
  } else rememberActivity(row)
  if (terminal || row.phase === 'attempt_done' || row.phase === 'attempt') {
    if (traceRead?.signal === signal) traceRefreshQueued = true
    else void readTrace(signal)
  }
  sampleActive(signal)
  // Keep every event in arrival order, but merge its records once for the next visible frame.
  recordsChanged = true
  scheduleRender()
}
function rememberActivity(row) {
  activityRows.set(row.id, row)
  if (row.agent) endpoint('client', row.agent)
  if (row.provider) endpoint('provider', row.provider)
}
async function follow(signal, cursor) {
  const response = await api(`events?after=${encodeURIComponent(cursor)}`, signal)
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = ''
  try {
    while (sessionMatches(signal)) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let end
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (block.startsWith('event: reset')) return
        if (block.startsWith('event: route')) receive(JSON.parse(block.slice(block.indexOf('data: ') + 6)), signal)
      }
    }
  } finally { await reader.cancel().catch(() => {}) }
}
async function connect() {
  stream?.abort()
  if (!pageVisible()) return
  const controller = new AbortController()
  stream = controller
  const { signal } = controller
  try {
    const snapshot = await json('snapshot', AbortSignal.any([signal, AbortSignal.timeout(12000)]))
    if (!sessionMatches(signal)) return
    activityRows.clear()
    samples.clear()
    traceRecords.clear()
    traceSeq = 0
    traceRefreshQueued = false
    traceAccess = 'loading'
    for (const row of snapshot.routes) if (row.id && row.at !== null) rememberActivity(row)
    snapshotAt = Date.now()
    connection = 'online'
    failures = 0
    refreshArchive()
    void readTrace(signal)
    sampleActive(signal)
    syncRecords()
    scheduleRender()
    await follow(signal, snapshot.cursor)
  } catch {
    // If the gateway restarts or a cursor falls out of retention, resnapshot.
  }
  if (!sessionMatches(signal)) return
  connection = 'offline'
  clearTimeout(sampleTimer)
  sampleTimer = 0
  scheduleRender()
  retryTimer = setTimeout(connect, Math.min(10000, 500 * 2 ** failures++))
}
function visibilityChanged() {
  if (pageVisible()) {
    scheduleRender() // Resume the visual clock even while a fresh snapshot is pending.
    if (!stream || stream.signal.aborted) void connect()
    return
  }
  vaneBirdMotion.suspend()
  stream?.abort()
  windowRead?.abort()
  clearTimeout(refreshTimer)
  clearTimeout(completionTimer)
  completionTimer = 0
  clearTimeout(sampleTimer)
  sampleTimer = 0
  clearTimeout(retryTimer)
  clearTimeout(terminalTimer)
  terminalSignal = null
  cancelAnimationFrame(nextRender)
  nextRender = 0
  if (connection === 'online') connection = 'offline'
  renderMotion()
  drawWires()
  schedulePlayback()
}
document.addEventListener('visibilitychange', visibilityChanged)
window.addEventListener('pagehide', () => { hostVisible = false; visibilityChanged() })
window.addEventListener('pageshow', () => { hostVisible = true; visibilityChanged() })
window.addEventListener('message', event => {
  const message = event.data
  if (window.parent === window || event.source !== window.parent || message?.novadesk !== 1) return
  if (message.event === 'visibility' && typeof message.data?.visible === 'boolean') {
    hostVisible = message.data.visible
    visibilityChanged()
  }
})
void connect()
