'use strict'

const nodes = {
  gateway: { name: 'NovaDesk' },
  codex: { name: 'Codex' },
  claude: { name: 'Claude Code' },
  opencode: { name: 'OpenCode' },
  shared: { name: '共用入口' },
  unknown: { name: '来源未识别' },
}
const statusLabels = {
  ok: '已答复',
  fallback: '改道成功',
  active: '转发中',
  failure: '最终错误',
  partial: '记录不全',
  stale: '待同步',
  retry: '同渠道换席成功',
  cancel: '已取消',
}
const traces = Object.create(null)
const activityRows = new Map()
let archiveRows = [], archiveSummary = null, archiveP50 = null, archiveP50Series = [], timedCount = 0
let archiveState = 'loading', connection = 'connecting', snapshotAt = null, terminalSignal = null
let hostVisible = true, savingHostSettings = false
const pageVisible = () => hostVisible && !savingHostSettings && !document.hidden
const query = new URLSearchParams(location.search)
let preferences = vaneOptions.normalizeOptions(JSON.parse(decodeURIComponent(document.querySelector('meta[name="vane-options"]')?.content || '%7B%7D')))
setIconOverrides(preferences.overrides)
const themeNames = { system: '跟随系统', light: '浅色', dark: '深色' }
const systemDark = matchMedia('(prefers-color-scheme: dark)')
let hostDark
const resolveTheme = mode => mode === 'system' ? ((hostDark ?? systemDark.matches) ? 'dark' : 'light') : mode
const themeMode = Object.hasOwn(themeNames, query.get('theme')) ? query.get('theme') : preferences.theme || 'system'
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
let reducedMotion = motionPreference.matches
const portraitViewport = matchMedia('(orientation: portrait)')
const narrowInlineViewport = matchMedia('(max-width: 599px)')
const portraitDock = () => Boolean(lensStudy && portraitViewport.matches)
const state = {
  scene: 'live',
  period: readPeriod(query.get('window') || preferences.window, query.get('from'), query.get('to')),
  inspect: 'overview',
  ledgerView: 'recent',
  focus: null,
  focusPair: null,
  selected: null,
  attempt: null,
  themeMode,
  theme: resolveTheme(themeMode),
  motion: preferences.motion !== false,
  motionScale: preferences.motionScale,
  ambient: preferences.ambient,
  nodeDisplay: preferences.nodeDisplay,
  playback: null,
}
const $ = (id) => document.getElementById(id)
const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`
const number = (n) => n.toLocaleString('en-US')
function compact(n) {
  if (n === null) return '—'
  if (n >= 1000000) return `${Number((n / 1000000).toFixed(2))}M`
  if (n >= 1000) return `${Number((n / 1000).toFixed(1))}k`
  return number(n)
}
function millis(n) {
  return n < 1000 ? `${n} ms` : `${Number((n / 1000).toFixed(2))} s`
}
function ledger() { return archiveRows }
function totalRows(rows) {
  const totals = { count: 0, fail: 0, tokens: 0, hasMetering: false, known: 0, missing: 0, canceled: 0 }
  for (const row of rows) {
    totals.count += row.count
    totals.fail += row.fail
    totals.tokens += row.tokens
    totals.hasMetering ||= row.hasMetering ?? Boolean(row.known || row.tokens)
    totals.known += row.known
    totals.missing += row.missing
    totals.canceled += row.canceled
  }
  return totals
}
function percent(a, b) {
  return b ? `${((a / b) * 100).toFixed(1)}%` : '—'
}
function quantToken(stats) {
  return stats.hasMetering ? compact(stats.tokens) : '—'
}
function nameOf(id) {
  return nodes[id].name
}
function say(text) {
  $('announce').textContent = text
}
function renderMetrics(rows) {
  const total = totalRows(rows)
  const received = archiveSummary !== null
  const n = archiveState === 'ready' ? total.count : archiveSummary?.calls ?? 0
  const errors = archiveState === 'ready' ? total.fail : archiveSummary?.errors ?? 0
  const canceled = archiveState === 'ready' ? total.canceled : archiveSummary?.canceled ?? 0
  const denominator = Math.max(0, n - canceled)
  const ok = Math.max(0, denominator - errors)
  const pendingCount = archiveState !== 'ready' && archiveSummary?.requestCountPending
  const pendingValue = archiveState === 'loading' ? '计算中' : '—'
  const hits = archiveP50 === null ? archiveState === 'loading' && received ? '计算中' : '—' : (archiveP50 / 1000).toFixed(2)
  const period = state.period
  const start = period.key === 'all' ? archiveSummary?.earliest : period.start
  const stop = Math.min(period.end - 1, Date.now())
  $('window-range').textContent = start != null ? `${shortStamp(start)} — ${shortStamp(stop)}` : received ? '暂无留存记录' : '等待汇总'
  $('period-toggle').querySelector('span').textContent = period.key === 'all' ? '时间范围' : period.label
  $('period-toggle').setAttribute('aria-label', `选择时间范围，当前${period.label}`)
  document.querySelectorAll('[data-window]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.window === period.key)))
  const series = archiveSummary?.series || []
  const quickTokens = received && (archiveSummary.hasMetering || archiveSummary.input || archiveSummary.output) ? compact(archiveSummary.input + archiveSummary.output) : '—'
  const cards = [
    [
      '归档请求',
      pendingCount ? pendingValue : received ? number(n) : '—',
      '',
      pendingCount ? '等待完整账本核对客户端请求数' : `${number(ok)} 已答复 · ${number(errors)} 最终错误 · ${number(canceled)} 取消`,
      'purple',
      (x) => x.count,
      '按已去重、已有终态的客户端请求计数。',
    ],
    [
      'Token（不含缓存）',
      archiveState === 'ready' ? quantToken(total) : quickTokens,
      '',
      total.missing ? `${number(total.missing)} 个请求缺少计量` : '非缓存输入 + 输出',
      'teal',
      (x) => x.tokens,
      '取账本输入与输出之和，排除缓存读取和写入量。',
    ],
    [
      '终态成功率',
      pendingCount ? pendingValue : denominator ? ((ok / denominator) * 100).toFixed(1) : '—',
      denominator && !pendingCount ? '%' : '',
      '分母为已答复与最终错误',
      'gold',
      (x) => (x.count > x.canceled ? (x.count - x.canceled - x.fail) / (x.count - x.canceled) : null),
      '取消与进行中请求不参与。多个上游尝试只按一次最终结果计数。',
    ],
    [
      '首内容延迟 P50',
      hits,
      archiveP50 === null ? '' : 's',
      `${number(timedCount)} 条有效计时`,
      'blue',
      () => null,
      '先筛选有首内容计时的终态请求，再对当前窗口内的有效样本求中位数。',
    ],
  ]
  const captions = ['归档请求', '非缓存 Token', '成功率', '首内容 P50']
  const marks = ['list', 'layers', 'success', 'clock']
  $('archive-metrics').innerHTML = cards
    .map(([label, value, unit, note, color, get, title], index) => {
      const values = (index === 3 ? archiveP50Series : series.map(get)).filter(x => x !== null)
      let spark = ''
      if (n && values.length > 1 && !(pendingCount && (index === 0 || index === 2))) {
        const low = Math.min(...values),
          high = Math.max(...values),
          range = high - low
        const points = values
          .map(
            (v, i) =>
              `${((i * 86) / (values.length - 1) + 1).toFixed(1)},${(23 - (range ? (v - low) / range : 0.5) * 17).toFixed(1)}`,
          )
          .join(' ')
        spark = `<svg class="spark" viewBox="0 0 88 29" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="area-${index}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--${color})" stop-opacity=".33"/><stop offset="1" stop-color="var(--${color})" stop-opacity="0"/></linearGradient></defs><polygon fill="url(#area-${index})" points="1,29 ${points} 87,29"/><polyline fill="none" stroke="var(--${color})" stroke-width="1.5" stroke-linejoin="round" points="${points}"/></svg>`
      }
      return `<div class="metric"><button type="button" class="metric-trigger" data-reading="${index}" popovertarget="metric-detail" aria-label="${label} ${value}${unit}，查看口径">
        <span class="metric-label"><span class="metric-name">${captions[index]}</span>${icon(marks[index])}</span><span class="metric-value">${value}${unit ? `<small class="unit">${unit}</small>` : ''}</span></button>
        <template><header><b>${label}</b><span>${value}${unit}</span></header>${spark}<p class="metric-note">${note}</p><p>${title}</p></template></div>`
    })
    .join('')
}
function prepareReadouts() {
  const detail = $('metric-detail')
  let previous = null
  const align = () => {
    if (!previous) return
    const box = previous.getBoundingClientRect(), gap = 10
    const width = Math.min(260, innerWidth - gap * 2)
    detail.style.width = `${width}px`
    detail.style.left = `${Math.max(gap, Math.min(box.left, innerWidth - width - gap))}px`
    detail.style.top = `${Math.max(gap, Math.min(innerHeight - detail.offsetHeight - gap, box.bottom + 8))}px`
  }
  $('metrics').addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-reading]')
    if (!trigger) return
    event.preventDefault()
    if (detail.matches(':popover-open') && previous === trigger) { detail.hidePopover(); return }
    previous?.setAttribute('aria-expanded', 'false')
    previous = trigger
    trigger.setAttribute('aria-expanded', 'true')
    detail.replaceChildren(trigger.nextElementSibling.content.cloneNode(true))
    detail.showPopover({ source: trigger })
    align()
  })
  detail.addEventListener('toggle', () => {
    if (!detail.matches(':popover-open')) {
      previous?.setAttribute('aria-expanded', 'false')
      previous = null
    }
  })
  window.addEventListener('resize', align)
}

function paired(rows) {
  const groups = new Map()
  rows.forEach((row) => {
    const key = `${row.client}-${row.provider}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  })
  return Array.from(groups.values(), (group) => ({
    client: group[0].client,
    provider: group[0].provider,
    ...totalRows(group),
  })).filter((p) => p.count || p.hasMetering)
}
function relatedPairs(pairs) {
  return state.focus && state.focus !== 'gateway'
    ? pairs.filter((p) => p.client === state.focus || p.provider === state.focus)
    : pairs
}
function liveFlows() {
  if (!state.period.live || connection !== 'online') return []
  return [...activityRows.values()].map(row => {
    const item = traces[row.id], latest = item?.tries[row.attempt - 1], previous = item?.tries[row.attempt - 2]
    const provider = row.provider ? endpoint('provider', row.provider) : null
    const tracedModel = latest?.target === provider ? latest.upstream : ''
    return { id: row.id, client: endpoint('client', row.agent), provider, attempt: row.attempt, phase: row.phase,
      fromHub: row.phase === 'attempt' && row.attempt > 1, limited: row.status === 429, liveRate: outputRate(row),
      model: tracedModel || safeText(row.model) || null,
      turn: Boolean(previous && previous.target !== provider),
      seatChange: Boolean(previous?.seat && latest?.seat && previous.target === provider && previous.seat !== latest.seat) }
  })
}
function flowInFocus(flow) {
  if (state.inspect === 'record') return flow.id === state.selected
  return !state.focus || state.focus === 'gateway' || [flow.client, flow.provider].includes(state.focus)
}
function visibleFlows(live = liveFlows()) {
  const step = playbackStep()
  if (!step) return live
  const item = traces[state.selected]
  const last = step.attempt === item.tries.length - 1
  return [{ id: state.selected, client: item.client, provider: step.provider, replay: true,
    phase: !step.terminal ? 'attempt' : last ? 'responding' : 'attempt_done', fromHub: !step.terminal && step.attempt > 0, attempt: step.attempt, stepIndex: state.playback.index }]
}
function directionLabel(flow) {
  return flow.phase === 'responding' ? '← 回传' : flow.phase === 'attempt_done' ? '尝试结束' : '发出 →'
}
function playbackStep() {
  return state.playback ? state.playback.steps[state.playback.index] : null
}
function nodeSymbol(id) {
  return `<span class="node-symbol symbol-${id}" aria-hidden="true"${connection === 'offline' ? ' data-snapshot' : ''}><span class="node-figure">${nodeImage(id, true)}</span></span>`
}
function inspectedRoute() {
  const item = state.inspect === 'record' && traces[state.selected]
  if (!item) return null
  const index = playbackStep()?.attempt ?? state.attempt ?? item.tries.length - 1
  return {
    client: item.client,
    target: item.target,
    nodes: new Set([item.client, item.target, ...item.tries.map((attempt) => attempt.target)]),
    attempt: item.tries[index]?.target,
    index,
  }
}
function card(button, id, role, rows, peers, current, record, live) {
  const n = nodes[id], stats = totalRows(rows.filter((row) => row[role] === id))
  if (!button) {
    button = document.createElement('button')
    button.type = 'button'
    button.dataset.node = id
    button.dataset.role = role
    button.innerHTML = `${nodeSymbol(id)}<span class="node-copy"><span class="node-title">${n.name}</span><span class="node-value"><span></span> <small></small></span><small class="node-sub"></small></span>`
  }
  button.style.setProperty('--node-color', nodeColor(id))
  setNodeImage(button.querySelector('img'), nodeAsset(id))
  const traffic = current ? [] : live.filter(flow => (role === 'client' ? flow.client : flow.provider) === id)
  const title = button.querySelector('.node-title')
  if (title.textContent !== n.name) title.textContent = n.name
  delete title.dataset.concurrent
  const focus = state.inspect === 'node' && state.focus === id
  const req = `${number(stats.count)} 个请求`
  const coverage = stats.missing ? `，${number(stats.missing)} 个请求缺少计量` : ''
  const recordedEnd = record && (role === 'client' ? record.client === id : record.target === id)
  const activeAttempt = record?.attempt === id
  const replaying = current && (role === 'client' ? record?.client === id : current.provider === id)
  const pending = !current && role === 'provider' && live.some(flow => flow.provider === id && ['attempt', 'attempt_done'].includes(flow.phase))
  button.toggleAttribute('data-wired', stats.count > 0 || stats.hasMetering || traffic.length > 0 || Boolean(record?.nodes.has(id)))
  button.toggleAttribute('data-busy', traffic.length > 0)
  button.className = ['node-card', focus && 'is-focus', peers && !peers.has(id) && 'is-dim', recordedEnd && 'record-end', activeAttempt && 'active-attempt', replaying && 'replaying', pending && 'phase-port'].filter(Boolean).join(' ')
  button.setAttribute('aria-pressed', String(focus))
  button.title = `聚焦${n.name}，${req}，${stats.hasMetering ? number(stats.tokens) + ' 已计量 Token' : 'Token 未知'}${coverage}${activeAttempt ? `，正查看尝试 ${record.index + 1}` : ''}`
  if (traffic.length) button.title += `。${traffic.map(f => `${nameOf(f.client)} ${directionLabel(f)} ${f.provider ? nameOf(f.provider) : 'NovaDesk'}`).join('；')}`
  button.setAttribute('aria-label', button.title)
  button.querySelector('.node-symbol').toggleAttribute('data-snapshot', connection === 'offline')
  const unit = button.querySelector('.node-value small')
  const value = button.querySelector('.node-value > span'), sub = button.querySelector('.node-sub')
  unit.className = 'token-unit'
  if (role === 'client') {
    value.textContent = number(stats.count)
    unit.textContent = '请求'
    sub.textContent = traffic.length ? `${traffic.length} 路进行中` : id === 'shared' ? '共用入口' : ''
    sub.toggleAttribute('data-active', traffic.length > 0)
    sub.hidden = !sub.textContent
  } else {
    value.textContent = current ? '回放' : !state.period.live ? '历史' : connection === 'offline' ? '断开' : connection === 'connecting' ? '状态未知' : traffic.length ? '等待首内容' : '空闲'
    unit.textContent = ''
    sub.hidden = true
    if (!button.querySelector('.node-models')) {
      const models = document.createElement('span')
      models.className = 'node-models'
      models.hidden = true
      button.append(models)
    }
  }
  return button
}
function renderMap(rows) {
  const pairs = paired(rows),
    current = playbackStep(),
    relevant = relatedPairs(pairs),
    record = inspectedRoute()
  const peers = record?.nodes ?? (state.focus ? new Set(relevant.flatMap((p) => [p.client, p.provider])) : null)
  const live = liveFlows(), displayed = visibleFlows(live)
  const banks = nodeBanks(rows, live, state.nodeDisplay, record, state.focus)
  const clients = banks.client.visible, providers = banks.provider.visible
  const have = clients.length + providers.length > 0
  renderNodeOverflow(banks)
  const chart = $('chart')
  if (have && chart.dataset.empty !== 'false' && !$('plot').querySelector('.node-card')) playHubEntrance()
  chart.dataset.empty = String(!have)
  $('mobile-map').hidden = !have
  const arrivals = []
  renderNodeBank($('clients'), clients, 'client', rows, peers, current, record, live, arrivals)
  renderNodeBank($('providers'), providers, 'provider', rows, peers, current, record, live, arrivals)
  for (const symbol of $('plot').querySelectorAll('.node-card .node-symbol')) vaneNodeStyles.mount(symbol, vaneNodeStyles.current)
  vaneNodeStyles.routeRoll(displayed, state.inspect === 'record' ? state.selected : null)
  if (arrivals.length) {
    // The ledger and live snapshot can arrive separately while the opening shot is running.
    if (performance.now() < hubEntranceReadyAt()) {
      for (const card of $('plot').querySelectorAll('.node-card:not([inert])')) {
        if (nodePresence.has(card)) arrivals.push(card)
      }
    }
    staggerNodeArrivals(arrivals)
  }
  $('gateway').setAttribute('aria-pressed', String(state.inspect === 'node' && state.focus === 'gateway'))
  $('hub-sub').textContent = have ? `${clients.length} 个入口 · ${providers.length} 个渠道`
    : state.period.live ? '等待请求' : '时段内暂无请求'
  const mobileNode = (id) => {
    const focus = state.inspect === 'node' && state.focus === id
    return `<button type="button" class="mob-node${focus ? ' is-focus' : ''}" style="--node-color:${nodeColor(id)}" data-node="${id}" aria-pressed="${focus}">${nodeSymbol(id)}<span>${nameOf(id)}</span></button>`
  }
  $('mobile-map').innerHTML = pairs
      .map((p) => {
        const traffic = displayed.filter(flow => flow.client === p.client && flow.provider === p.provider)
        const active = !current && traffic.length > 0
        const directions = new Set(traffic.map(flow => flow.phase === 'responding' ? 'return' : 'send'))
        const direction = directions.size > 1 ? 'both' : [...directions][0] || ''
        const heads = (direction === 'return' ? '' : 'M13 2l4 4-4 4') + (['return', 'both'].includes(direction) ? 'M5 2 1 6l4 4' : '')
        const replaying =
          current && traces[state.selected].client === p.client && current.provider === p.provider
        const recorded = record && p.client === record.client && record.nodes.has(p.provider)
        const end = recorded && p.provider === record.target
        const attempt = recorded && p.provider === record.attempt
        const dim = record ? !recorded : state.focus && state.focus !== 'gateway' && p.client !== state.focus && p.provider !== state.focus
        const routeState = [replaying && '正在回放', traffic.map(directionLabel).join('、'), recorded && '所选请求的路径', end && '记录归属渠道', attempt && `正查看尝试 ${record.index + 1}`].filter(Boolean).join(' · ') || '经 NovaDesk 转发'
        const value = p.hasMetering ? quantToken(p) : '<span class="missing-meter">缺计量</span>'
        const visual = [dim && 'is-dim', active && 'active-row', replaying && 'replaying', recorded && 'record-row', end && 'record-end', attempt && 'active-attempt'].filter(Boolean).join(' ')
        return `<div class="mob-row ${visual}" data-pair="${p.client}-${p.provider}">${mobileNode(p.client)}<span class="mob-arrow" data-direction="${direction}" role="img" title="${routeState}" aria-label="${routeState}"><svg viewBox="0 0 20 12" aria-hidden="true"><path d="M1 6h16${heads}"/></svg></span>${mobileNode(p.provider)}<span class="mono" title="${number(p.count)} 个请求${p.missing ? `，${number(p.missing)} 条缺计量` : ''}">${value}${p.hasMetering && p.missing ? '<small class="partial-flag">已知部分</small>' : ''}</span></div>`
      })
      .join('')
  const status = $('live-state')
  status.className = 'live-state'
  if (current) {
    status.textContent = `回放 ${state.playback.index + 1}/${state.playback.steps.length} · ${directionLabel(displayed[0])} · ${nameOf(current.provider)}${current.seat ? ` · ${current.seat}` : ''}`
    status.classList.add('is-replay')
  } else if (!state.period.live) {
    status.textContent = '历史时段'
    status.classList.add('is-idle')
  } else if (connection !== 'online') {
    status.textContent = connection === 'connecting' ? '正在连接网关' : snapshotAt ? '实时断开 · 保留快照' : '网关不可达'
    status.classList.add('is-offline')
  } else if (live.length) {
    const replies = live.filter(flow => flow.phase === 'responding').length
    status.textContent = live.length === 1 ? (replies ? '1 条回传中' : '1 条转发中') : `${live.length} 条并发 · ${live.length - replies} 发出 / ${replies} 回传`
  } else {
    status.textContent = '0 条转发中'
    status.classList.add('is-idle')
  }
  const liveMetric = $('live-metric')
  const liveValue = current ? '回放' : !state.period.live ? '历史' : connection === 'offline' ? '断开'
    : connection === 'connecting' ? '—' : number(live.length)
  $('live-metric-value').textContent = liveValue
  liveMetric.toggleAttribute('data-active', !current && state.period.live && connection === 'online' && live.length > 0)
  liveMetric.setAttribute('aria-label', `实时并发，${status.textContent}，查看明细`)
  if (state.inspect !== 'record') {
    $('focus-caption').textContent = state.focus ? `已聚焦 ${nameOf(state.focus)}` : '点选节点查看分布'
  }
  if (state.focus === 'gateway') {
    const all = totalRows(rows)
    const measured = all.count ? all.known / all.count * 100 : 0
    $('focus-breakdown').innerHTML = `<div class="coverage-total"><span>窗口内已归档</span><strong>${number(all.count)} <small>个请求</small></strong></div>
      <div class="coverage-track" style="--measured:${measured}%" aria-hidden="true"></div>
      <div class="coverage-key"><span><i></i>已计量</span><b>${number(all.known)} <small>条</small></b><span>${percent(all.known, all.count)}</span></div>
      <div class="coverage-key missing"><span><i></i>计量缺失</span><b>${number(all.missing)} <small>条</small></b><span>${percent(all.missing, all.count)}</span></div>`
  } else if (state.focus) {
    const total = relevant.reduce((sum, p) => sum + p.tokens, 0)
    const missing = relevant.reduce((sum, p) => sum + p.missing, 0)
    const known = relevant.some((pair) => pair.hasMetering)
    const breakdown = relevant.slice().sort((a, b) => b.tokens - a.tokens).map((p) => {
      const id = p.client === state.focus ? p.provider : p.client
      const share = p.hasMetering ? percent(p.tokens, total) : '缺计量'
      return `<div class="breakdown-row" style="--node-color:${nodeColor(id)}">
        ${nodeSymbol(id)}<div class="breakdown-name"><strong>${nameOf(id)}</strong><small>${number(p.count)} 个请求</small></div><span class="breakdown-quantity">${quantToken(p)}</span><span class="breakdown-share">${share}</span>
        ${p.hasMetering && total ? `<span class="breakdown-track" aria-hidden="true"><i style="width:${share}"></i></span>` : ''}</div>`
    }).join('')
    $('focus-breakdown').innerHTML = `<div class="coverage-total"><span>${missing && known ? '已计量 Token · 已知部分' : '已计量 Token'}</span><strong>${known ? compact(total) : '—'}</strong></div>${breakdown}${missing ? `<small class="coverage-note">${number(missing)} 个请求缺少 Token 计量${known ? '，占比按已知部分计算' : ''}。</small>` : ''}`
  }
  requestAnimationFrame(drawWires)
}
// The old Desktop map used CSS pixels per second, independently of route length or request count.
const baseCurrentSpeed = 80
const replayStepMs = 1450
const flowClocks = new Map()
let paintedFlows = [], flowFrame = 0

function showFlowRate(route) {
  const label = $('flow-rate')
  if (!route) {
    if (!label.hidden) label.hidden = true
    return
  }
  if (label.hidden) label.hidden = false
  const rate = route.rate
  const value = rate == null ? '输出速率待测' : `输出约 ${Math.round(rate)} tok/s`
  if (label.textContent !== value) {
    label.textContent = value
    label.title = rate == null ? '等待可比较的输出估算，流光和背景光团以中性节奏运行。' : '当前回传链路每秒输出的 Token 数。'
  }
}
function routeClockRuns() {
  return state.motion && !reducedMotion && pageVisible()
}
const bankClock = { elapsed: 0, previousFrame: null, scale: preferences.motionScale }
const moodMotion = {
  empty: { drift: .30, orbit: .22 }, idle: { drift: .43, orbit: .34 },
  sending: { drift: .70, orbit: .64 }, responding: { drift: 1, orbit: 1 },
  history: { drift: .28, orbit: .21 }, offline: { drift: .18, orbit: .13 },
  replay: { drift: .65, orbit: .54 },
}
let driftRate = null
function smoothDrift(dt, target) {
  if (driftRate === null) driftRate = target
  const mix = -Math.expm1(-dt / 410)
  const delta = dt * target + (driftRate - target) * 410 * mix
  driftRate += (target - driftRate) * mix
  return delta
}
const orbitalField = $('orbital-field')
const orbitClock = { angle: 0, speed: null }
const backgroundMotion = { speed: 1, speedWeight: 1, maxSpeed: 2, flyby: null, paint: null }
const nodeLights = new Map()
const hubMotion = { x: 0, y: 0, style: '', parts: [], point: null, centerX: 0, centerY: 0, range: 1 }
const lastPortOffset = new WeakMap()
const lastPortGeometry = new WeakMap()
let wireEdges = []

function lightForNode(id, diameter, dimmed, active) {
  let light = nodeLights.get(id)
  if (!light) {
    light = document.createElement('i')
    light.className = 'node-light'
    light.dataset.light = id
    if (lensStudy) light.append(document.createElement('i'))
    if (id !== 'gateway') light.style.setProperty('--node-color', `${nodeColor(id)}`)
    $('node-lights').append(light)
    nodeLights.set(id, light)
  }
  light.style.setProperty('--source-size', `${diameter}px`)
  light.classList.toggle('is-dim', dimmed)
  light.classList.toggle('is-active', active)
  return light
}

function paintOrbit(elapsedMs, responding, rate) {
  // Desktop's twelve-second turn is the reference at 52 tok/s. Integrate angular
  // speed so a new sample, an interrupted ramp or a pause never resets the angle.
  const measured = rate == null ? 2 / 3 : Math.min(2, Math.max(.45, rate / 52))
  const mood = $('chart').dataset.mood
  const scale = responding && mood === 'responding' ? 1 + backgroundMotion.speedWeight * (measured - 1)
    : (moodMotion[mood] || moodMotion.idle).orbit
  const target = Math.min(backgroundMotion.maxSpeed, scale * state.motionScale * backgroundMotion.speed) * Math.PI / 6
  if (orbitClock.speed === null) orbitClock.speed = target
  const seconds = elapsedMs / 1000
  const tau = .44
  const mix = -Math.expm1(-seconds / tau)
  orbitClock.angle += target * seconds + (orbitClock.speed - target) * tau * mix
  orbitClock.speed += (target - orbitClock.speed) * mix
  if (backgroundMotion.flyby !== null) {
    const cruising = Math.min(1, state.motionScale * backgroundMotion.speed)
    backgroundMotion.flyby += seconds * Math.min(backgroundMotion.maxSpeed, Math.max(cruising, orbitClock.speed * 6 / Math.PI))
  }
  if (!lensStudy) orbitalField.style.setProperty('--orbit-phase', `${orbitClock.angle.toFixed(5)}rad`)
  backgroundMotion.paint?.(orbitClock.angle * 6 / Math.PI)
}

function paintHub(seconds, now) {
  if (!hubMotion.point) return
  const range = hubMotion.range
  const x = range * (2.55 * Math.sin(seconds * .65 + .34) + .53 * Math.sin(seconds * .91 + 2.15))
  const y = range * (3.03 * Math.sin(seconds * .82 + 2.05) + .63 * Math.sin(seconds * .49 + .24))
  hubMotion.x = Math.round(x * 100) / 100
  hubMotion.y = Math.round(y * 100) / 100
  const style = `${hubMotion.x}px ${hubMotion.y}px`
  if (hubMotion.style !== style) {
    for (const part of hubMotion.parts) part.style.translate = style
    hubMotion.style = style
  }
  hubMotion.point.x = hubMotion.centerX + hubMotion.x
  hubMotion.point.y = hubMotion.centerY + hubMotion.y
  const position = `translate(${hubMotion.point.x}px, ${hubMotion.point.y}px)`
  orbitalField.style.transform = position
  hubMotion.light.style.transform = position
  const glass = hubEntranceAt === null ? 1
    : portStage(now - hubEntranceAt, hubFlightDuration, hubFlightDuration + hubBubbleDuration)
  if (hubMotion.glassPresence !== glass) {
    hubMotion.glassPresence = glass
    hubMotion.light.style.setProperty('--port-presence', glass)
  }
  if (hubEntranceAt !== null && now >= hubEntranceReadyAt() + 125) clearHubEntrance()
}
function curveSample(edge, u, point, tangent = false) {
  const c = edge.controls, k = u <= .5 ? 0 : 6
  const t = k === 0 ? u * 2 : u * 2 - 1, s = 1 - t
  const h0 = s * s * s, h1 = 3 * s * s * t, h2 = 3 * s * t * t, h3 = t * t * t
  point.x = h0 * c[k] + h1 * c[k + 2] + h2 * c[k + 4] + h3 * c[k + 6]
  point.y = h0 * c[k + 1] + h1 * c[k + 3] + h2 * c[k + 5] + h3 * c[k + 7]
  if (tangent) {
    const dx = s * s * (c[k + 2] - c[k]) + 2 * s * t * (c[k + 4] - c[k + 2]) + t * t * (c[k + 6] - c[k + 4])
    const dy = s * s * (c[k + 3] - c[k + 1]) + 2 * s * t * (c[k + 5] - c[k + 3]) + t * t * (c[k + 7] - c[k + 5])
    point.angle = Math.atan2(dy, dx) * 180 / Math.PI
  }
  return point
}
// Each active edge is measured once per frame, even when requests share it. Every luminous stroke and tracer uses these exact same cubics.
function measureCurrent(edge) {
  const arc = edge.distances, point = edge.sample
  let lastX = edge.controls[0], lastY = edge.controls[1]
  for (let i = 1; i < arc.length; i++) {
    curveSample(edge, i / (arc.length - 1), point)
    arc[i] = arc[i - 1] + Math.hypot(point.x - lastX, point.y - lastY)
    lastX = point.x
    lastY = point.y
  }
  return arc[arc.length - 1]
}
function currentPosition(edge, distance, point, tangent = false) {
  const arc = edge.distances, steps = arc.length - 1
  let low = 1, high = steps
  while (low < high) {
    const middle = (low + high) >>> 1
    if (arc[middle] < distance) low = middle + 1
    else high = middle
  }
  const i = low, part = (distance - arc[i - 1]) / (arc[i] - arc[i - 1] || 1)
  return curveSample(edge, (i - 1 + part) / steps, point, tangent)
}
function routePosition(route, first, at, point, tangent = false) {
  const forward = route.returning ? route.length - at : at
  const edge = route.exit && forward > first ? route.exit : route.entry
  const along = edge === route.exit ? forward - first : forward
  const lane = route.lanes.get(edge) || 0
  currentPosition(edge, along, point, tangent || lane !== 0)
  if (lane) {
    const angle = point.angle * Math.PI / 180
    const offset = lane * Math.min(1, along / 18, (edge.length - along) / 18)
    point.x -= Math.sin(angle) * offset
    point.y += Math.cos(angle) * offset
  }
  if (tangent && route.returning) point.angle += 180
  return point
}

// The fronts are phase-spaced within one responding request. Each front's own wake is clipped at the entry.
const liveTrains = [
  { fronts: 2, gaps: [12], ribbon: 16 },
  { fronts: 3, gaps: [9, 25], ribbon: 27 },
  { fronts: 4, gaps: [7, 17, 31], ribbon: 42 },
]
const trainPhases = [0, .5, .25, .75]
const trainFadeMs = 480
function trainAppearance(route, rate, length) {
  const clock = route.clock
  const tier = rate == null ? 1 : rate < 40 ? 0 : rate < 78 ? 1 : 2
  const spec = liveTrains[tier]
  // Three banks of lights occupy quarter, half, quarter intervals. Preserve their physical clearance.
  const minGap = Math.min(52, Math.max(36, route.entry.amplitude * 8))
  const capacity = length >= minGap * 4 ? 4 : length >= minGap * 2 ? 2 : 1
  const count = Math.min(spec.fronts, capacity)
  const signature = `${tier}-${count}`
  let blend = clock.train
  if (!blend || blend.signature !== signature) {
    const levels = trainPhases.map((_, i) => Number(i < count))
    const gaps = [0, 1, 2].map((i) => spec.gaps[i] ?? 0)
    const tails = gaps.map((gap) => Number(gap > 0))
    const target = [...levels, ...tails, ...gaps, spec.ribbon]
    const from = blend ? blend.values.slice() : target
    blend = clock.train = { signature, target, from, values: from.slice(), started: blend ? clock.elapsed : clock.elapsed - trainFadeMs }
  }
  const t = Math.min(1, Math.max(0, (clock.elapsed - blend.started) / trainFadeMs))
  const eased = t * t * (3 - 2 * t)
  for (let i = 0; i < blend.values.length; i++) blend.values[i] = blend.from[i] + (blend.target[i] - blend.from[i]) * eased
  return { tier, count, values: blend.values }
}
function updateOpacity(element, strength) {
  const opacity = strength.toFixed(3)
  if (element.getAttribute('opacity') !== opacity) element.setAttribute('opacity', opacity)
}
const tracerSizes = [2.45, 1.86, 1.38], fronts = [3.1, 2.9, 2.75, 2.65]
const tracers = tracerSizes.map((r, i) => `<g class="current-tracer" opacity="${.90 - i * .20}"><circle class="tracer-bloom" r="${r * 2.3}"/><circle r="${r}"/></g>`).join('')
const clusterMark = fronts.map(r => `<g class="current-cluster"><path class="current-ribbon"/>${tracers}<circle class="current-halo" r="${r * 3}"/><circle class="current-glass" r="${r * 1.45}"/><circle class="current-core" r="${r}"/></g>`)
function poolMark(radius, compact, dispatch) {
  return `<g class="light-pool${dispatch ? ' dispatch-pool' : ''}"><circle class="pool-far" r="${radius * (compact ? 14 : 21)}"/><circle class="pool-near" r="${radius * (compact ? 7.5 : 10.2)}"/></g>`
}
// A speed change may crossfade two densities. Grow only to the highest visible front.
function trainCluster(route, index) {
  if (route.clusters[index]) return route.clusters[index]
  let group = route.marker.children[index], pool = route.lightLayer.children[index]
  if (!group) {
    route.marker.insertAdjacentHTML('beforeend', clusterMark[index])
    group = route.marker.lastElementChild
    if (index === 0) group.setAttribute('transform', 'translate(0 0)')
  }
  if (!pool) {
    route.lightLayer.insertAdjacentHTML('beforeend', poolMark(fronts[index], route.compact, false))
    pool = route.lightLayer.lastElementChild
  }
  return route.clusters[index] = { group, pool, light: lensStudy ? { x: 0, y: 0, strength: 0 } : null,
    particles: group.querySelectorAll('.current-tracer'), ribbon: group.querySelector('.current-ribbon') }
}
function paintTrain(route, first, distance, length, rate) {
  const { tier, count, values } = trainAppearance(route, rate, length)
  const lead = routePosition(route, first, distance, route.headPoint)
  const originX = lead.x, originY = lead.y
  route.marker.setAttribute('transform', `translate(${originX} ${originY})`)
  if (route.marker.dataset.density !== String(tier)) route.marker.dataset.density = tier
  if (route.marker.dataset.fronts !== String(count)) route.marker.dataset.fronts = count
  for (let i = 0; i < fronts.length; i++) {
    const weight = values[i], visible = weight > .001
    if (!visible && i >= route.marker.childElementCount && i >= route.lightLayer.childElementCount) break
    const cluster = trainCluster(route, i)
    if (cluster.visible !== visible) {
      cluster.group.style.display = visible ? '' : 'none'
      cluster.pool.style.display = cluster.group.style.display
      cluster.visible = visible
    }
    if (!visible) continue
    // Existing fronts keep their phases through a speed change. Only the new front's opacity changes.
    const at = i === 0 ? distance : (distance + length * trainPhases[i]) % length
    // The marker already places the leading cluster at the head of the train.
    const head = i === 0 ? lead : routePosition(route, first, at, route.headPoint)
    const x = head.x, y = head.y
    if (i > 0) cluster.group.setAttribute('transform', `translate(${x - originX} ${y - originY})`)
    const portFade = Math.min(1, Math.max(0, Math.min(at, length - at) / 6))
    let poolShare = 1
    if (lensStudy) {
      // Transfer the broad reflection onto the receiving glass. The head remains visible.
      const clearance = Math.min(at, Math.max(0, Math.abs(at - (route.returning ? length - first : first)) - route.hubRadius), length - at)
      poolShare = .16 + .84 * Math.min(1, clearance / route.portReach)
      cluster.light.x = x
      cluster.light.y = y
      cluster.light.strength = weight * portFade * route.emphasis
    }
    updateOpacity(cluster.group, weight * portFade)
    cluster.pool.setAttribute('transform', `translate(${x} ${y})`)
    updateOpacity(cluster.pool, weight * portFade * poolShare)
    for (let j = 0; j < cluster.particles.length; j++) {
      const particle = cluster.particles[j], intensity = values[4 + j], behind = values[7 + j]
      const present = intensity > .001 && at >= behind
      const display = present ? '' : 'none'
      if (particle.style.display !== display) particle.style.display = display
      if (present) {
        const point = routePosition(route, first, at - behind, route.trailPoint)
        particle.setAttribute('transform', `translate(${point.x - x} ${point.y - y})`)
        updateOpacity(particle, (.9 - j * .2) * intensity * Math.min(1, (at - behind) / 4))
      }
    }
    const reach = Math.min(at, values[10])
    let wake = 'M0 0'
    for (let j = 1; j <= 8; j++) {
      const point = routePosition(route, first, at - reach * j / 8, route.trailPoint)
      wake += `L${point.x - x},${point.y - y}`
    }
    cluster.ribbon.setAttribute('d', wake)
  }
}
function advanceFlow(route, dt, visualDt) {
  const { clock, entry, exit, returning, replay } = route
  clock.elapsed += dt
  clock.visualElapsed += visualDt
  const rate = returning && !replay ? outputRate(route) : null
  const first = entry.length, length = first + (exit?.length || 0)
  route.length = length
  if (!length) return rate
  if (route.phase === 'attempt_done') clock.fraction = 1
  else if (replay) clock.fraction = Math.min(1, clock.elapsed / replayStepMs)
  else if (returning) {
    const speed = baseCurrentSpeed * (rate == null ? 1 : Math.min(1.9, Math.max(.55, rate / 52)))
    const previous = clock.speed ?? speed, blend = -Math.expm1(-visualDt / 250)
    const travel = visualDt / 1000 * speed + (previous - speed) * .25 * blend
    clock.speed = previous + (speed - previous) * blend
    clock.fraction = (clock.fraction + travel / length) % 1
  } else {
    // An attempt is a single dispatch. Hold at the receiving port until the next event.
    clock.fraction = Math.min(1, clock.visualElapsed / Math.min(4200, Math.max(1050, length / .14)))
  }
  const at = clock.fraction * length
  if (route.clusters) paintTrain(route, first, at, length, rate)
  else {
    const point = routePosition(route, first, at, route.headPoint, true)
    route.marker.setAttribute('transform', `translate(${point.x} ${point.y}) rotate(${point.angle})`)
    route.pool.setAttribute('transform', `translate(${point.x} ${point.y})`)
    route.marker.classList.toggle('at-port', clock.fraction === 1)
    route.lamp.x = point.x
    route.lamp.y = point.y
    route.lamp.strength = route.emphasis * (clock.fraction === 1 ? .28 : .82)
  }
  return rate
}
function paintCurrent(now) {
  flowFrame = 0
  const running = routeClockRuns() && $('chart').dataset.motion === 'on'
  const floating = running && Boolean(hubMotion.point)
  const dt = floating && bankClock.previousFrame !== null ? Math.max(0, now - bankClock.previousFrame) : 0
  const sample = Math.min(80, dt)
  const acceleration = -Math.expm1(-sample / 160)
  const visualDt = sample * state.motionScale + (bankClock.scale - state.motionScale) * 160 * acceleration
  bankClock.scale += (state.motionScale - bankClock.scale) * acceleration
  const mood = moodMotion[$('chart').dataset.mood] || moodMotion.idle
  bankClock.elapsed += smoothDrift(visualDt, mood.drift)
  bankClock.previousFrame = floating ? now : null
  const seconds = bankClock.elapsed / 1000
  const hubReady = now >= hubEntranceReadyAt()
  paintHub(seconds, now)
  for (const edge of wireEdges) paintPort(edge, seconds, now, hubReady)
  for (const edge of wireEdges) {
    paintBranch(edge, seconds)
    if (edge.distances) edge.length = measureCurrent(edge)
  }
  const replying = []
  for (const route of paintedFlows) {
    // The request clock starts once the two endpoints and their branches are ready.
    const connection = Math.min(route.clientEdge.traffic, route.providerEdge?.traffic ?? 1)
    if (route.connection !== connection) {
      route.connection = connection
      for (const layer of [route.marker, route.lightLayer]) layer.style.opacity = connection * Number(layer.getAttribute('opacity'))
    }
    if (connection === 0) continue
    route.rate = advanceFlow(route, dt, visualDt)
    if (!route.replay && route.returning && flowInFocus(route)) {
      replying.push(route)
      route.clientEdge.liveTraffic = Math.max(route.clientEdge.liveTraffic, connection)
      if (route.providerEdge) route.providerEdge.liveTraffic = Math.max(route.providerEdge.liveTraffic, connection)
    }
  }
  for (const edge of wireEdges) {
    if (edge.livePort && edge.livePortOpacity !== edge.liveTraffic) {
      edge.livePort.style.opacity = edge.liveTraffic
      edge.livePortOpacity = edge.liveTraffic
    }
  }
  const rates = replying.map(route => route.rate).filter(Number.isFinite)
  const rate = rates.length ? Math.max(...rates) : null
  showFlowRate(replying.length === 1 ? replying[0] : null)
  setFlightRate(rate)
  if (hubMotion.point) {
    paintOrbit(hubReady && state.ambient !== 'off' ? sample : 0, replying.length > 0, rate)
    lensStudy?.paint(orbitClock.angle, hubMotion, wireEdges, paintedFlows, state.theme, visualDt, reducedMotion)
  }
  if (floating) flowFrame = requestAnimationFrame(paintCurrent)
}
function frontCurrents(plot, size) {
  let front = $('current-overlay')
  if (!front) {
    front = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    front.id = 'current-overlay'
    front.setAttribute('aria-hidden', 'true')
    plot.append(front)
  }
  front.setAttribute('viewBox', size)
  return front
}
// Keep live particles and gradients attached when a trace sample only changes a readout.
const wireMarkup = new WeakMap()
function updateWireLayer(layer, markup) {
  if (layer.firstChild && wireMarkup.get(layer) === markup) return
  layer.innerHTML = markup
  wireMarkup.set(layer, markup)
}
function drawWires() {
  if (!paintedBoard) return
  const svg = $('wires'), plot = $('plot'), bounds = plot.getBoundingClientRect()
  const current = playbackStep(), live = liveFlows(), record = inspectedRoute()
  const replay = Boolean(current), flows = visibleFlows(live)
  const clockKey = flow => `${state.scene}-${flow.replay ? 'replay-' + flow.stepIndex : 'live'}-${flow.id}-${flow.attempt || 0}-${flow.phase}`
  const keys = flows.map(clockKey)
  const retained = new Set(replay ? [...keys, ...live.map(clockKey)] : keys)
  for (const key of flowClocks.keys()) if (!retained.has(key)) flowClocks.delete(key)
  cancelAnimationFrame(flowFrame)
  wireEdges = []
  paintedFlows = []
  hubMotion.point = null
  if (!bounds.width || !bounds.height || !svg.getBoundingClientRect().width) {
    svg.replaceChildren()
    $('current-overlay')?.replaceChildren()
    $('node-lights').replaceChildren()
    nodeLights.clear()
    bankClock.previousFrame = null
    paintCurrent(performance.now())
    return
  }
  // Read layout in one pass. All frame updates below use this baseline and a shared mathematical displacement.
  const cards = [...plot.querySelectorAll('.node-card')]
  const rects = cards.map(card => card.querySelector('.node-symbol').getBoundingClientRect())
  const slots = cards.map(card => card.getBoundingClientRect())
  const gate = $('gateway'), bird = gate.querySelector('.hub-visual').getBoundingClientRect()
  const hub = { x: bird.left + bird.width * .5 - bounds.left, y: bird.top + bird.height * .5 - bounds.top }
  hubMotion.parts = gate.querySelectorAll(':scope > .hub-visual, :scope > .hub-caption')
  hubMotion.point = hub
  hubMotion.centerX = hub.x - hubMotion.x
  hubMotion.centerY = hub.y - hubMotion.y
  hubMotion.range = Math.min(1.18, Math.max(.71, bird.width / 98))
  hubMotion.light = lightForNode('gateway', bird.width, false, !replay && live.some(f => f.phase === 'responding'))
  lensStudy?.layout(plot, bounds, bird, cards, rects, cards.map(card => card.getBoundingClientRect()))
  const rows = ledger(), pairs = paired(rows), links = relatedPairs(pairs)
  const values = cards.map((card) => totalRows(rows.filter((row) => row[card.dataset.role] === card.dataset.node)))
  const max = Math.max(1, ...values.map((value) => value.tokens))
  const gradients = [], branchLights = [], edges = [], overlays = [], seams = []
  const geometry = new Map(), departingRoutes = []
  const compact = bounds.width < 660
  cards.forEach((card, i) => {
    const rect = rects[i]
    if (!rect.width || !rect.height) return
    const id = card.dataset.node, role = card.dataset.role, entry = role === 'client', val = values[i]
    const offset = lastPortOffset.get(card) || { x: 0, y: 0 }
    lastPortOffset.set(card, offset)
    const radius = Math.max(0, rect.width / 2 - .74)
    const x = rect.left + rect.width / 2 - bounds.left - offset.x + (entry ? radius : -radius)
    const y = rect.top + rect.height / 2 - bounds.top - offset.y
    const previous = lastPortGeometry.get(card)
    const order = previous?.order ?? i
    const moved = previous && (previous.x !== x || previous.y !== y)
    const animate = routeClockRuns() && previous?.plotWidth === bounds.width && previous?.plotHeight === bounds.height
    const relayoutX = animate && previous ? (moved ? previous.port.x - x - previous.driftX : previous.relayoutX) : 0
    const relayoutY = animate && previous ? (moved ? previous.port.y - y - previous.driftY : previous.relayoutY) : 0
    const relayoutAt = moved ? performance.now() : previous?.relayoutAt ?? 0
    const edge = { order, plotWidth: bounds.width, plotHeight: bounds.height, relayoutX, relayoutY, relayoutAt, driftX: previous?.driftX || 0, driftY: previous?.driftY || 0, id, card, entry, hub, x, y, port: { x, y }, offset,
      controls: new Float64Array(14), sample: { x, y },
      arrival: arrivalOffset(x + (entry ? -radius : radius), y, slots[i], bounds, entry),
      depth: Math.min(25, Math.max(8, Math.abs(hub.x - x) * .073)),
      phase: order * 2.4, frequency: 1.08 + (order % 4) * .13, amplitude: Math.min(6.2, Math.max(3.0, rect.width * .097)) }
    edge.driftingParts = card.querySelectorAll('.node-symbol, .node-title, .node-value, .node-sub, .model-speed, .model-caption')
    lastPortGeometry.set(card, edge)
    geometry.set(id, edge)
    wireEdges.push(edge)
    card.toggleAttribute('data-channel-port', id === $('chart').dataset.channel)
    card.toggleAttribute('data-entry-port', id === $('chart').dataset.entry)
    const recordEdge = record?.nodes.has(id)
    const focused = record ? recordEdge : !state.focus || links.some((pair) => pair[role] === id)
    const playbackEdge = current && (entry ? record?.client === id : current.provider === id)
    const activeHere = !current && live.filter(f => flowInFocus(f) && (entry ? f.client : f.provider) === id)
    const liveEdge = activeHere && activeHere.some(f => f.phase === 'responding')
    edge.centerOffset = entry ? -radius : radius
    edge.light = lightForNode(id, rect.width, !focused || (replay && !playbackEdge), Boolean(focused && liveEdge))
    const retiring = card.inert && previous
    edge.connected = retiring ? previous.connected : card.hasAttribute('data-wired')
    edge.partners = new Set()
    edge.gatewayOnly = retiring && previous.gatewayOnly
    if (!edge.connected) return
    if (retiring) {
      for (const partner of previous.partners) {
        departingRoutes.push(entry ? [id, partner.id] : [partner.id, id])
      }
    }

    const opacity = !focused || (current && !playbackEdge) ? '.16' : '.87'
    const width = retiring ? previous.width : val.hasMetering ? 2.7 + 3.9 * val.tokens / max : 2.8
    edge.width = width
    edge.metered = retiring ? previous.metered : val.hasMetering
    const dashed = !edge.metered ? ' stroke-dasharray="5 8"' : ''
    const color = `${nodeColor(id)}`, curve = `#branch-${id}`
    const innerColor = entry ? 'var(--confluence-in)' : 'var(--confluence-out)'
    gradients.push(`<linearGradient id="wire-${id}" gradientUnits="userSpaceOnUse"><stop stop-color="${color}" stop-opacity=".96"/><stop offset=".32" stop-color="${color}" stop-opacity=".83"/><stop offset=".73" stop-color="${innerColor}" stop-opacity=".94"/><stop offset="1" stop-color="${innerColor}" stop-opacity=".78"/></linearGradient>`)
    const signalLight = liveEdge && (focused || record)
    const waitingEdge = lensStudy && focused && activeHere && activeHere.some(f => f.phase === 'attempt')
    if (signalLight) {
      gradients.push(`<linearGradient id="light-${id}" gradientUnits="userSpaceOnUse"><stop stop-color="${color}"/><stop offset=".52" stop-color="var(--river-active-color)"/><stop offset="1" stop-color="var(--river-active-tip)"/></linearGradient>`)
    }
    const glow = signalLight ? `url(#light-${id})` : color
    const cast = playbackEdge ? 'var(--gold)' : recordEdge ? 'var(--record-ink)' : signalLight ? glow : `url(#wire-${id})`
    const spread = lensStudy ? (compact ? 7 : 11) : (compact ? 16 : 25)
    // Draw all broad reflections first, so overlapping light also tints the surface behind adjacent branches.
    branchLights.push(`<use data-presence="${id}" class="river-reflection${signalLight ? ' responding-reflection' : ''}${playbackEdge ? ' replay-reflection' : ''}" href="${curve}" stroke="${cast}" stroke-width="${width + spread}" opacity="${focused && (!current || playbackEdge) ? 1 : .22}"/>`)
    edges.push(`<g class="route-edge${signalLight ? ' responding-edge' : waitingEdge ? ' waiting-edge' : ''}" data-edge="${id}" data-presence="${id}" opacity="${opacity}" fill="none" stroke-linecap="round"><use class="river-shadow" href="${curve}" stroke-width="${width + 1.7}"/><use class="river-glow" href="${curve}" stroke="${glow}" stroke-width="${width + (signalLight ? 5.5 : 4)}"/><g stroke="url(#wire-${id})" stroke-width="${width}"><path id="branch-${id}" class="meter-wire"${dashed}/></g></g>`)
    seams.push(`<use data-presence="${id}" class="current-thread${signalLight ? ' responding-thread' : ''}" href="${curve}" stroke="${glow}" opacity="${signalLight ? '.95' : focused ? '.72' : '.12'}"/>`)
    if (recordEdge) overlays.push(`<g class="record-wire${record.attempt === id ? ' active-attempt' : ''}" data-record-edge="${id}"><use href="${curve}"/></g>`)
    if (playbackEdge) overlays.push(`<g class="replay-wire"><use href="${curve}"/></g>`)
    else if (liveEdge && (focused || record)) seams.push(`<circle class="live-port" data-port="${id}" r="2.3"/>`)
  })
  function connectRoute(clientId, providerId) {
    const client = geometry.get(clientId)
    if (!client?.connected) return
    if (!providerId) {
      client.gatewayOnly = true
      return
    }
    const provider = geometry.get(providerId)
    if (!provider?.connected) return
    client.partners.add(provider)
    provider.partners.add(client)
  }
  for (const pair of [...pairs, ...live, ...flows]) connectRoute(pair.client, pair.provider)
  if (record) for (const provider of record.nodes) {
    if (provider && provider !== record.client) connectRoute(record.client, provider)
  }
  for (const [client, provider] of departingRoutes) connectRoute(client, provider)
  const size = `0 0 ${bounds.width} ${bounds.height}`
  for (const [id, light] of nodeLights) {
    if (id !== 'gateway' && !geometry.has(id)) {
      light.remove()
      nodeLights.delete(id)
    }
  }
  svg.setAttribute('viewBox', size)

  const front = frontCurrents(plot, size)
  const travellingLights = []
  const usedEdges = new Map()
  const arrowMark = '<circle class="current-halo" r="9"/><path class="current-tail" d="M-22 0 Q-8 -2 0 0 Q-8 2 -22 0Z" fill="currentColor"/><path class="packet-head" d="M-5 -3.5 4 0 -5 3.5 -2 0Z" fill="currentColor"/><circle class="port-bead" r="3" fill="currentColor"/>'
  seams.push('<defs><radialGradient id="current-bloom"><stop stop-color="var(--current-color)" stop-opacity=".8"/><stop offset=".37" stop-color="var(--current-color)" stop-opacity=".45"/><stop offset="1" stop-color="var(--current-color)" stop-opacity="0"/></radialGradient></defs>')
  flows.forEach((flow, i) => {
    const client = geometry.get(flow.client), provider = geometry.get(flow.provider)
    if (!client?.connected || client.card.inert || (flow.provider && (!provider?.connected || provider.card.inert))) return
    const entry = flow.fromHub ? provider : client, exit = flow.fromHub ? null : provider
    if (!entry) return
    const returning = flow.phase === 'responding', train = returning && !replay
    const key = keys[i]
    if (!flowClocks.has(key)) flowClocks.set(key, { elapsed: 0, visualElapsed: 0, fraction: train ? (.16 + i * .29) % 1 : 0, speed: null })
    const emphasis = flowInFocus(flow) ? 1 : .13
    const route = { ...flow, entry, exit, clientEdge: client, providerEdge: provider, returning, key, compact, clock: flowClocks.get(key), lanes: new Map(), emphasis,
      hubRadius: bird.width / 2, portReach: Math.max(18, Math.abs(entry.centerOffset)), headPoint: { x: 0, y: 0 }, trailPoint: { x: 0, y: 0 } }
    paintedFlows.push(route)
    for (const edge of [entry, exit].filter(Boolean)) {
      if (!usedEdges.has(edge)) usedEdges.set(edge, [])
      usedEdges.get(edge).push(route)
    }
    const direction = returning ? 'return' : 'send'
    const cls = replay ? 'current-replay' : train ? 'live-pulse' : 'dispatch-pulse'
    seams.push(`<g class="current-marker ${cls}" data-flow="${key}" data-request="${flow.id}" data-direction="${direction}" opacity="${emphasis}">${train ? '' : arrowMark}</g>`)
    travellingLights.push(`<g class="travelling-light" data-compact="${compact}" data-flow="${key}" opacity="${emphasis / Math.sqrt(flows.length)}">${train ? '' : poolMark(3.3, compact, true)}</g>`)
  })
  for (const [edge, routes] of usedEdges) {
    edge.distances = new Float64Array(57)
    routes.forEach((route, i) => route.lanes.set(edge, (i - (routes.length - 1) / 2) * (compact ? 5 : 8)))
  }
  const reflectionRadius = lensStudy ? 4 : compact ? 5.3 : 8.4
  const bleed = lensStudy ? 48 : 0
  const poolColor = replay ? 'var(--gold)' : 'var(--cast-color)'
  const stops = [[0, .96], [.31, .78], [.62, .37], [.87, .085], [1, 0]]
  const poolGradient = [['pool-paint', poolColor], ['dispatch-paint', 'var(--gold)']].map(([id, color]) =>
    `<radialGradient id="${id}">${stops.map(([offset, alpha]) => `<stop offset="${offset}" stop-color="${color}" stop-opacity="${alpha}"/>`).join('')}</radialGradient>`).join('')
  // A single soft pass for the whole network; moving pools use radial paints and need no blur filter.
  updateWireLayer(svg, `<defs>${gradients.join('')}<filter id="river-diffusion" filterUnits="userSpaceOnUse" x="${-bleed}" y="${-bleed}" width="${bounds.width + 2 * bleed}" height="${bounds.height + 2 * bleed}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${reflectionRadius}"/></filter>${poolGradient}</defs><g class="river-reflections" fill="none" stroke-linecap="round" filter="url(#river-diffusion)">${branchLights.join('')}</g>${travellingLights.join('')}${edges.join('')}${overlays.join('')}`)
  updateWireLayer(front, seams.join(''))
  for (const edge of wireEdges) {
    for (const gradient of [$(`wire-${edge.id}`), $(`light-${edge.id}`)]) {
      if (!gradient) continue
      gradient.setAttribute('x1', edge.x)
      gradient.setAttribute('y1', edge.y)
      gradient.setAttribute('x2', hub.x)
      gradient.setAttribute('y2', hub.y)
    }
    edge.wire = $(`branch-${edge.id}`)
    edge.livePort = front.querySelector(`[data-port="${edge.id}"]`)
  }
  for (const route of paintedFlows) {
    const selector = `[data-flow="${route.key}"]`
    route.marker = front.querySelector(selector)
    route.lightLayer = svg.querySelector(selector)
    if (!route.returning || replay) {
      route.pool = route.lightLayer.firstElementChild
      route.lamp = { warm: true, strength: 0, x: 0, y: 0 }
    } else route.clusters = []
  }
  paintCurrent(performance.now())
}
function applyTheme() {
  const previousTheme = state.theme
  document.documentElement.dataset.theme = state.theme = resolveTheme(state.themeMode)
  $('theme').innerHTML = icon({ system: 'system', light: 'sun', dark: 'moon' }[state.themeMode])
  $('theme').setAttribute('aria-label', `本页主题（${themeNames[state.themeMode]}）`)
  for (const button of $('theme-picker').querySelectorAll('[data-theme-choice]')) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === state.themeMode))
  }
  if (previousTheme !== state.theme && document.querySelector('.node-card')) render()
  else if (lensStudy && hubMotion.point && !flowFrame) drawWires()
}
// Keep the outgoing panel out of layout and hit testing while its surface fades.
let inspectedKey = '', detailAnimation
function animateInspector(key, departing) {
  const previous = inspectedKey
  const panel = $('inspector'), surface = panel.firstElementChild
  const moving = state.motion && pageVisible() && !reducedMotion
  if (key === inspectedKey && moving) return
  inspectedKey = key
  detailAnimation?.cancel()
  panel.removeAttribute('data-leaving')
  if (!moving) return
  if (portraitDock()) {
    // CSS crossfades the two persistent reading surfaces. Only a change within
    // an already visible detail needs its own content transition.
    if (previous && key) detailAnimation = surface.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 170 })
    return
  }
  if (!key && !departing) return
  if (departing) {
    for (const [prop, value] of Object.entries({ left: departing.left, top: departing.top, width: departing.width, height: departing.height })) {
      panel.style.setProperty(`--exit-${prop}`, `${value}px`)
    }
    panel.dataset.leaving = ''
  }
  const below = matchMedia('(max-aspect-ratio: 1/1), (max-width: 849px)').matches && !matchMedia('(min-width: 600px) and (max-height: 560px)').matches
  const offset = below ? 'translateY(9px)' : 'translateX(12px)'
  const frames = [{ transform: offset, opacity: 0 }, { transform: 'none', opacity: 1 }]
  detailAnimation = surface.animate(departing ? frames.reverse() : frames, { duration: departing ? 135 : 210, easing: 'cubic-bezier(.22,.72,.22,1)' })
  detailAnimation.onfinish = () => panel.removeAttribute('data-leaving')
}

function renderInspector(departing) {
  const overview = state.inspect === 'overview', record = state.inspect === 'record', item = traces[state.selected]
  const nodePanel = Boolean(state.focus), accordion = record && nodePanel
  const chart = $('chart')
  chart.dataset.inspect = state.inspect
  chart.toggleAttribute('data-accordion', accordion)
  layoutRequestPanel()
  chart.dataset.dock = overview ? 'history' : 'detail'
  chart.dataset.dockMotion = state.motion && !reducedMotion ? 'on' : 'off'
  $('history').inert = record && !accordion && (portraitDock() || narrowInlineViewport.matches)
  animateInspector(overview ? '' : nodePanel ? `node-${state.focus}` : `record-${state.selected}`, departing)
  $('inspector').inert = overview
  $('close-detail').hidden = false
  $('inspector').hidden = overview
  $('reset-focus').hidden = overview
  $('record-key').hidden = !record || !item
  if (overview) {
    if (!archiveRows.length && !activityRows.size) $('focus-caption').textContent = ''
    return
  }
  $('trace-detail').hidden = !record
  $('focus-breakdown').hidden = !nodePanel
  const backLabel = nodePanel && record ? `返回${nameOf(state.focus)}` : '返回全图'
  $('reset-focus').innerHTML = `${icon('back')}<span>${backLabel}</span>`
  $('reset-focus').title = backLabel
  if (record && item && !accordion) {
    $('detail-kind').textContent = '单次请求 · 路由解释'
    const flow = visibleFlows().find(f => f.id === state.selected)
    const arrow = flow?.phase === 'responding' ? '←' : '→'
    const endpoint = flow?.provider ?? item.target
    if (lensStudy) {
      $('detail-title').innerHTML = `${nodeImage(item.client)}${nameOf(item.client)} <span class="detail-arrow">${arrow}</span> ${nodeImage(endpoint)}${nameOf(endpoint)}`
    } else $('detail-title').textContent = `${nameOf(item.client)} ${arrow} ${nameOf(endpoint)}`
    const attempt = playbackStep()?.attempt ?? state.attempt ?? item.tries.length - 1
    $('focus-caption').textContent = item.tries[attempt]
      ? `尝试 ${attempt + 1} / ${item.tries.length} · ${nameOf(item.tries[attempt].target)}`
      : '已标出归属渠道 · 尝试过程未留存'
    renderDetail()
  } else if (state.focus) {
    const coverage = state.focus === 'gateway' ? '计量覆盖' : '流量分布'
    $('detail-kind').textContent = coverage
    $('detail-title').textContent = nameOf(state.focus)
    if (lensStudy) {
      const mark = document.createElement('img')
      mark.alt = ''
      if (state.focus === 'gateway') { mark.src = 'novadesk.svg'; mark.className = 'novadesk-detail-mark' }
      else setNodeImage(mark, nodeAsset(state.focus))
      $('detail-title').prepend(mark)
    }
    $('detail-meta').textContent = state.period.label
    if (accordion && item) renderDetail()
  }
}
function renderMotion() {
  const signal = routeSignal()
  const flight = state.playback ? 'replay' : connection === 'offline' ? 'offline' : liveFlows().length ? 'live' : 'idle'
  const live = liveFlows()
  const chart = $('chart')
  const mood = state.playback ? 'replay' : connection !== 'online' ? 'offline' : !state.period.live ? 'history'
    : live.some(flow => flow.phase === 'responding') ? 'responding' : live.length ? 'sending'
    : chart.dataset.empty === 'true' ? 'empty' : 'idle'
  chart.dataset.mood = mood
  const moving = routeClockRuns()
  if (!moving && hubEntranceAt !== null) clearHubEntrance()
  $('chart').dataset.flight = flight
  $('chart').dataset.motion = moving ? 'on' : 'off'
  lensStudy?.signal(signal, state.playback ? `replay-${state.selected}-${state.playback.index}` : `${state.scene}-${signal.id || signal.phase}`)
  $('chart').dataset.signal = signal.phase
  $('chart').dataset.result = signal.result || ''
  $('chart').dataset.channel = signal.provider || ''
  $('chart').dataset.entry = signal.client || ''
  updateFlight(signal)
  const button = $('motion')
  button.disabled = reducedMotion
  const label = reducedMotion ? '减少动态' : state.motion ? '暂停动效' : '开启动效'
  button.innerHTML = icon(moving && !button.disabled ? 'pause' : 'play')
  button.setAttribute('aria-label', label)
  button.setAttribute('aria-pressed', String(moving && !button.disabled))
  button.title = label
}
function captureFocus() {
  const el = document.activeElement
  if (!el || !el.dataset) return null
  for (const attr of ['node', 'record', 'replay', 'timingAttempt'])
    if (el.dataset[attr]) return { attr, value: el.dataset[attr], pair: el.closest('[data-pair]')?.dataset.pair }
  return null
}
function visibleButton(attr, value, pair) {
  const attribute = attr.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
  const selector = `[data-${attribute}="${value}"]`
  const inPreviousRow = pair && document.querySelector(`[data-pair="${pair}"] ${selector}`)
  const available = (button) => button?.offsetWidth && !button.closest('[inert]')
  if (available(inPreviousRow)) return inPreviousRow
  return [...document.querySelectorAll(selector)].find(available)
}
function restoreFocus(prior) {
  if (!prior || document.activeElement !== document.body) return
  const el = visibleButton(prior.attr, prior.value, prior.pair)
  const fallback = prior.attr === 'replay' ? document.querySelector('[data-replay]') : null
  ;(el || fallback)?.focus({ preventScroll: true })
}
let paintedBoard = false
function render() {
  if (document.documentElement.hasAttribute('data-starting') || (!paintedBoard && !pageVisible())) return
  paintedBoard = true
  captureRequestReading()
  const departing = lensStudy && !portraitDock() && state.inspect === 'overview' && !$('inspector').hidden
    ? $('inspector').firstElementChild.getBoundingClientRect() : null
  const before = captureFocus(),
    rows = ledger()
  if ($('metric-detail').matches(':popover-open')) $('metric-detail').hidePopover()
  if (state.inspect === 'record' && !scopedRequests().some(item => item.id === state.selected)) state.inspect = state.focus ? 'node' : 'overview'
  renderMetrics(rows)
  renderTraces()
  renderMap(rows)
  renderLedgerView()
  renderInspector(departing)
  renderModelReadings()
  renderMotion()
  restoreFocus(before)
  window.dispatchEvent(new Event('vane-viewchange'))
}
function changeFocus(id, pair, focusDetail) {
  stopPlayback(false)
  state.focus = state.focus === id && state.inspect === 'node' ? null : id
  state.focusPair = state.focus ? pair : null
  state.inspect = state.focus ? 'node' : 'overview'
  state.attempt = null
  render()
  if (state.focus && focusDetail) $('detail-title').focus({ preventScroll: true })
  say(state.focus ? `聚焦${nameOf(state.focus)}，已显示窗口分布。` : '已回到全部路径。')
}
function returnLevel(toOverview = false) {
  const record = state.inspect === 'record', previous = record ? state.selected : state.focus
  const parentNode = state.focus
  const returnToNodeButton = !record || (toOverview && parentNode)
  const fromPair = returnToNodeButton ? state.focusPair : null
  stopPlayback(false)
  if (!record || toOverview) {
    if (fromPair) state.ledgerView = 'paths'
    state.focus = null
    state.focusPair = null
  }
  state.inspect = state.focus ? 'node' : 'overview'
  state.attempt = null
  render()
  const target = returnToNodeButton ? visibleButton('node', parentNode, fromPair)
    : visibleButton('record', previous) || (state.focus && $('detail-title'))
  if (target) {
    target.focus({ preventScroll: true })
    const rect = target.getBoundingClientRect()
    if (record && state.focus) revealRequest(previous, false)
    else if (!portraitDock() && (rect.bottom <= 0 || rect.top >= innerHeight)) target.scrollIntoView({ block: 'nearest' })
  }
  say(state.focus ? `已返回${nameOf(state.focus)}的相关请求。` : '已回到全部路径。')
}
let playbackTimer = 0
function stopPlayback(renderAfter = true) {
  clearTimeout(playbackTimer)
  playbackTimer = 0
  state.playback = null
  if (renderAfter) {
    render()
    if (!$('vane-options')?.open) vaneFeedback.show('回放已结束。', 'info')
  }
}
function schedulePlayback() {
  clearTimeout(playbackTimer)
  playbackTimer = 0
  if (state.playback && routeClockRuns()) {
    const elapsed = paintedFlows.find(f => f.replay && f.id === state.selected && f.stepIndex === state.playback.index)?.clock.elapsed || 0
    playbackTimer = setTimeout(nextPlayback, Math.max(0, replayStepMs - elapsed))
  }
}
function nextPlayback() {
  if (!state.playback) return
  if (state.playback.index + 1 >= state.playback.steps.length) {
    stopPlayback()
    return
  }
  state.playback.index++
  render()
  schedulePlayback()
}
function startPlayback() {
  const item = traces[state.selected]
  if (!item || !['ok', 'fallback', 'failure', 'retry', 'cancel'].includes(traceStatus(item)) || !item.tries.length)
    return
  const steps = item.tries.flatMap((attempt, i) => [
    { attempt: i, provider: attempt.target, seat: attempt.seat, label: '发起尝试', terminal: false },
    { attempt: i, provider: attempt.target, seat: attempt.seat, label: attempt.result, terminal: true },
  ])
  state.playback = { steps, index: 0 }
  render()
  schedulePlayback()
  vaneFeedback.show(`开始回放 · ${steps.length} 步`, 'info')
}
{
  const liveMetric = $('live-metric'), detail = $('live-metric-detail')
  const alignLiveDetail = () => {
    const { right, bottom } = liveMetric.getBoundingClientRect()
    const gap = 8
    detail.style.left = `${Math.max(gap, Math.min(right - detail.offsetWidth, innerWidth - gap - detail.offsetWidth))}px`
    detail.style.top = `${Math.max(gap, Math.min(bottom + gap, innerHeight - gap - detail.offsetHeight))}px`
  }
  detail.addEventListener('toggle', () => {
    const opened = detail.matches(':popover-open')
    liveMetric.setAttribute('aria-expanded', String(opened))
    if (opened) alignLiveDetail()
  })
  const compactToolbar = matchMedia('(max-width: 900px), (orientation: portrait)')
  const metrics = $('metrics'), range = document.querySelector('.overview .window-group')
  const toolbar = document.querySelector('.overview .controls')
  function syncMetricOrder() {
    const active = document.activeElement
    if (compactToolbar.matches) toolbar.after(metrics)
    else range.before(metrics)
    if (metrics.contains(active)) active.focus({ preventScroll: true })
    if (detail.matches(':popover-open')) alignLiveDetail()
  }
  compactToolbar.addEventListener('change', syncMetricOrder)
  addEventListener('resize', () => { if (detail.matches(':popover-open')) alignLiveDetail() })
  syncMetricOrder()
}
{
  const button = $('fullscreen')
  const iconUse = button.querySelector('use')
  button.hidden = window.top !== window
  if (!button.hidden) button.disabled = !document.fullscreenEnabled
  if (button.disabled) button.title = '当前窗口不支持全屏'
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement)
    const label = active ? '退出全屏' : '进入全屏'
    button.setAttribute('aria-label', label)
    button.title = label
    iconUse.setAttribute('href', active ? '#i-exit-fullscreen' : '#i-fullscreen')
  })
  button.addEventListener('click', async () => {
    $('fullscreen-error').textContent = ''
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      $('fullscreen-error').textContent = '当前窗口无法切换全屏，请重试。'
    }
  })
}
const themePicker = $('theme-picker')
function alignThemePicker() {
  const button = $('theme').getBoundingClientRect()
  themePicker.style.left = `${Math.max(8, button.right - themePicker.offsetWidth)}px`
  themePicker.style.top = `${Math.max(8, Math.min(button.bottom + 8, innerHeight - themePicker.offsetHeight - 8))}px`
}
themePicker.addEventListener('toggle', () => { if (themePicker.matches(':popover-open')) alignThemePicker() })
themePicker.addEventListener('click', event => {
  const choice = event.target.closest('[data-theme-choice]')
  if (!choice) return
  state.themeMode = choice.dataset.themeChoice
  applyTheme()
  themePicker.hidePopover()
  $('theme').focus({ preventScroll: true })
})
systemDark.addEventListener('change', () => { if (state.themeMode === 'system') applyTheme() })
addEventListener('message', event => {
  if (parent === window || event.source !== parent || event.data?.novadesk !== 1 || event.data.event !== 'theme' || typeof event.data.data?.dark !== 'boolean') return
  hostDark = event.data.data.dark
  if (state.themeMode === 'system') applyTheme()
})
window.addEventListener('resize', () => { if (themePicker.matches(':popover-open')) alignThemePicker() })
$('motion').addEventListener('click', () => {
  state.motion = !state.motion
  render()
  schedulePlayback()
})
$('reset-focus').addEventListener('click', () => returnLevel())
mountVaneSelects($('request-filters'))
$('request-filters').addEventListener('change', () => {
  requestFilters.model = $('request-model-filter').value
  requestFilters.status = $('request-status-filter').value
  if (state.inspect === 'record' && !(traces[state.selected] && matchesRequestFilters(traces[state.selected]))) returnLevel()
  else render()
})
$('close-detail').addEventListener('click', () => returnLevel(true))
document.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.ledger) {
    state.ledgerView = button.dataset.ledger
    render()
    return
  }
  if (button.dataset.window) {
    applyPeriod(readPeriod(button.dataset.window))
    return
  }
  if (button.dataset.node) {
    if (button.closest('#node-overflow')) $('node-overflow').hidePopover()
    changeFocus(button.dataset.node, button.closest('[data-pair]')?.dataset.pair, lensStudy && event.detail === 0)
    return
  }
  if (button.hasAttribute('data-timing-attempt')) {
    state.attempt = Number(button.dataset.timingAttempt)
    render()
    return
  }
  if (button.dataset.record) {
    if (lensStudy && state.inspect === 'record' && state.selected === button.dataset.record) {
      returnLevel()
      return
    }
    stopPlayback(false)
    state.attempt = requestReadings.get(button.dataset.record)?.attempt ?? null
    state.selected = button.dataset.record
    state.inspect = 'record'
    render()
    if (state.focus) revealRequest(state.selected)
    else $('detail-title').focus({ preventScroll: true })
    say('已展开这次请求。')
    return
  }
  if (button.dataset.replay === 'start') startPlayback()
  if (button.dataset.replay === 'next') nextPlayback()
  if (button.dataset.replay === 'stop') stopPlayback()
})
// A tap on the surrounding canvas dismisses; a drag, text selection, or a
// control interaction belongs to its original target. A popover gets first dismissal.
if (lensStudy) {
  const outside = (target) => !target.closest('button,select,input,label,a,[popover],.inspector-inner')
  let press = null
  document.addEventListener('pointerdown', (event) => {
    press = event.isPrimary && event.button === 0 && state.inspect !== 'overview' && outside(event.target) && !document.querySelector(':popover-open')
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null
  }, true)
  document.addEventListener('pointermove', (event) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 9) press = null
  }, { passive: true })
  document.addEventListener('pointercancel', () => { press = null })
  document.addEventListener('click', (event) => {
    const tapped = press && event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 9
    press = null
    if (tapped && state.inspect !== 'overview' && outside(event.target) && !window.getSelection()?.toString()) returnLevel(true)
  })
}
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (document.fullscreenElement) return
  if (document.querySelector(':popover-open')) return
  if (state.playback) {
    stopPlayback()
    return
  }
  if (state.inspect !== 'overview') returnLevel()
})
motionPreference.addEventListener('change', (event) => {
  reducedMotion = event.matches
  render()
  schedulePlayback()
})
const layoutObserver = new ResizeObserver(() => requestAnimationFrame(drawWires))
if (lensStudy) portraitViewport.addEventListener('change', render)
narrowInlineViewport.addEventListener('change', render)
layoutObserver.observe($('plot'))
if (lensStudy) layoutObserver.observe(document.body)
prepareReadouts()
preparePeriodPicker()
applyTheme()
render()
