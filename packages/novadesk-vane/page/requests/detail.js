'use strict'

const requestReadings = new Map(), requestRowMarkup = new WeakMap(), requestDetailParts = new Map()
let renderedRequest
const detailEscape = value => String(value ?? '').replace(/[&<>"']/g, letter => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[letter])
const detailTime = ms => Number.isFinite(ms) ? millis(ms < 10 ? Math.round(ms * 10) / 10 : Math.round(ms)) : '未记录'
const recordedMs = seconds => seconds == null ? null : Math.round(seconds * 1000)
const disclosure = (id, label, summary, content, open = false) => `<details class="ir-disclosure" data-pane="${id}"${open ? ' open' : ''}><summary><strong>${label}</strong><span>${summary}</span></summary>${content}</details>`
function detailFacts(rows) {
  return `<dl class="ir-facts">${rows.map(([label, value, emphasis]) => `<div><dt>${label}</dt><dd${emphasis ? ' data-emphasis' : ''}>${detailEscape(value || '未记录')}</dd></div>`).join('')}</dl>`
}
function detailBar(parts, formatter, label) {
  if (!parts.length) return ''
  return `<div class="ir-segments" role="img" aria-label="${label}">${parts.map(([, value, color]) => `<i style="--amount:${value};--ink:var(--${color})"></i>`).join('')}</div>
    <ul class="ir-key">${parts.map(([name, value, color]) => `<li><i style="--ink:var(--${color})"></i>${name} <b>${formatter(value)}</b></li>`).join('')}</ul>`
}
function routeBasis(item) {
  const routing = { order: '顺序尝试', rotate: '轮换', usage: '按用量', smart: '智能路由' }
  const ruleText = rule => rule?.index ? `规则 ${rule.index}${rule.use ? ` · ${detailEscape(rule.use)}` : ''}${rule.unready ? ' · 首选不可用' : ''}` : ''
  const summary = [detailEscape(item.group?.name), item.group?.routing && (routing[item.group.routing] || detailEscape(item.group.routing)), ruleText(item.rule)].filter(Boolean)
  const route = item.tries.map(t => nameOf(t.target))
  if (item.status === 'fallback') summary.push(`${route[0]} → ${route.at(-1)} · 改道后答复`)
  else if (item.status === 'retry') summary.push('同一渠道切换席位后答复')
  else if (item.order?.length === 1) summary.push('记录中只有 1 个候选')
  const reasons = [...(item.nested || []).map(entry => [detailEscape(entry.name), ruleText(entry.rule)].filter(Boolean).join(' · '))]
  if (item.pinned) reasons.push('请求指定了席位')
  if (item.affinity?.kept) reasons.push('按会话亲和保留原席位')
  const candidate = entry => [entry.providerName || entry.provider, entry.seat, entry.model].filter(Boolean).map(detailEscape).join(' · ')
  const candidates = item.order?.length ? disclosure('candidates', '候选顺序', `${item.order.length} 项`,
    `<ol class="ir-evidence">${item.order.map((entry, i) => `<li><small>${i + 1}</small> ${candidate(entry)}</li>`).join('')}</ol>`) : ''
  const excluded = item.excluded?.length ? disclosure('excluded', '未入选候选', `${item.excluded.length} 项`,
    `<ul class="ir-evidence">${item.excluded.map(entry => `<li><b>${candidate(entry)}</b><br><span>${entry.reasons.join('、') || '原因未留存'}</span></li>`).join('')}</ul>`) : ''
  const coverage = item.heldSnapshot ? '当前保留所读快照' : item.source === 'trace' ? '含近期轨迹' : item.source === 'ledger' ? '仅有账本' : '活动事件'
  const noTrace = traceAccess === 'loading' ? '正在读取近期轨迹。' : traceAccess === 'denied' ? '当前宿主拒绝读取尝试轨迹。' : traceAccess === 'unavailable' ? '尝试轨迹暂不可用。' :
    item.status === 'active' ? '等待尝试轨迹。' : '尝试过程未留存。'
  const explanation = [...summary, ...reasons].filter(Boolean).join(' · ')
  return `<p class="ir-reason"><span class="ir-coverage">${coverage}</span>${explanation ? ` ${explanation}` : ''}${!item.tries.length ? ` ${noTrace}` : ''}</p>${candidates}${excluded}`
}
function attemptTable(item, selected, step) {
  if (!item.tries.length) return ''
  const knownOffsets = item.tries.some(t => Number.isFinite(t.offset) && Number.isFinite(t.ms))
  const total = knownOffsets ? Math.max(recordedMs(item.duration) || 0, ...item.tries.map(t => Number.isFinite(t.offset) ? t.offset + (t.ms || 0) : 0)) : 0
  const rows = item.tries.map((t, i) => {
    const pending = step && (i > selected || (i === selected && !step.terminal))
    const status = pending ? i === selected ? '已发出' : '等待回放' : t.httpStatus === 429 ? '429 限流' :
      ({ ok: '已答复', failure: t.httpStatus ? `HTTP ${t.httpStatus}` : '失败', cancel: '已取消', active: '进行中' })[t.state] || '未留存'
    const tone = pending ? '' : t.httpStatus === 429 ? 'warn' : t.state === 'failure' ? 'bad' : t.state
    const lane = total ? `<span class="ir-lane" aria-hidden="true">${pending || t.ms == null || !Number.isFinite(t.offset) ? '' : `<i style="--start:${100 * t.offset / total}%;--length:${100 * t.ms / total}%"></i>`}</span>` : ''
    const seat = t.seat ? ` · ${detailEscape(t.seat)}` : ''
    const timing = pending ? '' : `${t.offset == null ? '' : `，发起于 ${detailTime(t.offset)}`}${t.ms == null ? '' : `，耗时 ${detailTime(t.ms)}`}`
    return `<li><button type="button" class="ir-attempt" data-timing-attempt="${i}" data-outcome="${tone}" aria-pressed="${i === selected}"${step ? ' disabled' : ''}
      aria-label="尝试 ${i + 1}，${nameOf(t.target)}${seat}，${status}${timing}"><span class="ir-attempt-name">${nodeImage(t.target)}<span>${nameOf(t.target)}${seat ? `<small>${seat}</small>` : ''}</span></span><span class="ir-outcome">${status}</span>${lane}<time>${pending || t.ms == null ? '—' : detailTime(t.ms)}</time></button></li>`
  }).join('')
  const canReplay = ['ok','fallback','failure','retry','cancel'].includes(traceStatus(item))
  const actions = step ? `<span class="ir-muted">${state.playback.index + 1} / ${state.playback.steps.length}</span><button type="button" data-replay="next">下一步</button><button type="button" data-replay="stop">停止</button>` :
    canReplay ? '<button type="button" data-replay="start">回放</button>' : ''
  return `<section class="ir-section" aria-label="路由尝试"><div class="ir-section-head"><h4>路由尝试 <small>${item.tries.length} 次</small></h4><div class="ir-actions">${actions}</div></div>
    ${total ? `<div class="ir-axis"><span>自请求发起</span><span class="ir-axis-track">0 <span>${detailTime(total)}</span></span></div>` : ''}
    <ol class="ir-attempts"${total ? ' data-timed' : ''}>${rows}</ol></section>`
}
function attemptTimes(t, step, next) {
  if (!t || (step && !step.terminal)) return ''
  const facts = [t.result, t.first && `首内容 ${detailTime(t.first)}`, t.firstText && `首次正文 ${detailTime(t.firstText)}`]
  if (next?.offset != null && t.offset != null && t.ms != null && next.offset > t.offset + t.ms) {
    facts.push(`间隔 ${detailTime(next.offset - t.offset - t.ms)} 后发起下一次尝试`)
  }
  const n = t.net
  const parts = n ? [['等候席位', t.queued, 'muted'], ['网关', n.gateway, 'purple'], ['前置请求', n.before, 'gold'], ['连接与发送', n.request, 'gold'],
    ['等待首字节', n.wait, 'blue'], ['首字节至首内容', n.head && t.first && t.first - n.head, 'teal'],
    ['后续输出', t.ms && t.first && t.ms - t.first, 'coral'], ['读取回复', n.head && !t.first && t.ms && t.ms - n.head, 'muted']] : []
  const measured = parts.filter(([, ms]) => ms >= 0.1)
  return `<div class="ir-timing"><p class="ir-attempt-note">${facts.filter(Boolean).map(detailEscape).join(' · ')}</p>${detailBar(measured, detailTime, '单次尝试分段耗时')}</div>`
}
function modelEvidence(item, t, step, selected) {
  const ledger = item.source === 'ledger'
  const sent = ledger ? item.wire : t?.upstream, choice = ledger ? item.selected : t?.selected
  const reported = step && !step.terminal ? '' : t?.served || (selected === item.tries.length - 1 ? item.served : '')
  const last = selected === item.tries.length - 1
  const swapped = reported && (t?.swapped || (last && item.swapped))
  const routed = reported && (t?.routed || (last && item.routed))
  const fields = [['客户端请求', ledger ? item.requested : item.model]]
  if (choice && choice !== sent) fields.push(['选定模型', choice])
  if (sent) fields.push([choice === sent ? '选定并发出' : '发往上游', sent])
  if (t || reported) fields.push(['厂商回报', reported, swapped])
  const provider = ledger ? item.upstream : t?.actualProvider
  if (provider) fields.push(['上游归属', provider])
  return `<section class="ir-section ir-model" aria-label="模型链路"><div class="ir-section-head"><h4>模型链路</h4>${swapped || routed ? `<span class="ir-warning">${routed ? '上游路由组回报' : '回报模型有差异'}</span>` : ''}</div>${detailFacts(fields)}</section>`
}
function usageEvidence(item, t) {
  const sum = (item.usage || []).reduce((total, u) => {
    total.input += u.input; total.read += u.read; total.write += u.write; total.output += u.output
    if (!u.cacheUnknown) { total.cacheInput += u.input + u.read + u.write; total.cacheRead += u.read; }
    return total
  }, { input: 0, read: 0, write: 0, output: 0, cacheInput: 0, cacheRead: 0 })
  const tokens = sum.input + sum.read + sum.write + sum.output
  const hit = sum.cacheInput ? (100 * sum.cacheRead / sum.cacheInput).toFixed(2) + '%' : null
  const fields = item.usage?.length ? [['非缓存输入', number(sum.input)], ['缓存读取', number(sum.read)], ['缓存写入', number(sum.write)], ['输出', number(sum.output)], ['缓存命中', hit]] : []
  if (item.effort) fields.push(['请求推理强度', item.effort]);
  if (t?.effort) fields.push(['实际推理强度', t.effort]);
  if (item.tier || t?.tier) fields.push(['服务档位', t?.tier || item.tier]);
  if (t?.tierServed && t.tierServed !== t.tier) fields.push(['回报档位', t.tierServed]);
  if (item.cost != null) fields.push(['终态账本费用', `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(item.cost)}`]);
  if (item.speed) fields.push([item.speed.lowerBound ? '输出速度下限' : '完成后速度', `${item.speed.lowerBound ? '≥ ' : ''}${item.speed.value} tok/s`]);
  const label = item.source === 'ledger' ? '终态账本用量' : '请求用量'
  return fields.length ? disclosure('usage', label, `${tokens ? `${compact(tokens)} Token` : ''}${hit ? ` · 缓存 ${hit}` : ''}`, detailFacts(fields), true) : ''
}
function contextEvidence(prompt) {
  if (!prompt) return ''
  const ratio = prompt.window ? Math.round(prompt.tokens / prompt.window * 100) : null
  const measured = `总量${prompt.counted ? '已计数' : '为估算'}${prompt.turns ? ` · ${number(prompt.turns)} 轮` : ''}`
  const capacity = ratio === null ? '' : `<div class="ir-capacity" role="progressbar" aria-label="上下文已用空间" aria-valuenow="${Math.min(100, ratio)}" aria-valuemin="0" aria-valuemax="100"><i style="--share:${Math.min(100, ratio)}%"></i></div>`
  const items = prompt.items?.length ? `<ul class="ir-context-items">${prompt.items.map(item => `<li><span>${detailEscape(item.kind)} <small>${detailEscape(item.label)}</small></span><b>${number(item.tokens)}</b></li>`).join('')}</ul>` : ''
  return disclosure('context', '上下文', `${compact(prompt.tokens)}${ratio === null ? '' : ` / ${compact(prompt.window)}`} Token${ratio === null ? '' : ` · ${ratio}%`}`,
    `${capacity}<p class="ir-muted">${measured}</p>${detailBar(prompt.parts, number, '输入按类别分布')}${items}<p class="ir-muted">分类和大项用量为估算。</p>`)
}
function updateRequestSpeed(flow) {
  const reading = $('trace-detail').querySelector('[data-ir-speed]')
  if (!reading || state.inspect !== 'record') return
  flow ??= liveFlows().find(entry => entry.id === state.selected)
  const value = Number.isFinite(flow?.liveRate) ? `约 ${Math.round(flow.liveRate)} tok/s` : '待测'
  if (reading.textContent !== value) reading.textContent = value
}
function renderDetail() {
  const item = traces[state.selected], detail = $('trace-detail'), step = playbackStep()
  if (!item) return
  const selected = step?.attempt ?? Math.min(state.attempt ?? item.tries.length - 1, item.tries.length - 1)
  const attempt = item.tries[selected], active = liveFlows().find(flow => flow.id === state.selected)
  const status = traceStatus(item), accordion = detail.parentElement === $('requests')
  $('chart').dataset.routeCoverage = item.tries.length ? 'trace' : 'ledger'
  if (!accordion) $('detail-meta').innerHTML = `<span class="ir-status" data-outcome="${status}">${active ? directionLabel(active) : statusLabels[status]}</span><time>${item.time}</time>`
  const reading = requestReadings.get(state.selected)
  const openPanes = reading?.open ?? new Set(['usage'])
  const metrics = [['总耗时', recordedMs(item.duration)], ['首内容', recordedMs(item.ttft)], ['首次正文', item.firstText || null], ['请求脱敏', item.masking || null]].filter(([, value]) => value != null)
  const responding = active?.phase === 'responding'
  if (renderedRequest !== state.selected) { requestDetailParts.clear(); detail.replaceChildren(); }
  detail.dataset.request = state.selected
  detail.dataset.replaying = String(Boolean(step))
  const parts = {
    summary: metrics.length || responding ? `<dl class="ir-metrics">${metrics.map(([name, value]) => `<div><dt>${name}</dt><dd>${detailTime(value)}</dd></div>`).join('')}${responding ? '<div><dt>实时回传</dt><dd data-ir-speed>待测</dd></div>' : ''}</dl>` : '',
    reason: routeBasis(item),
    attempts: attemptTable(item, selected, step),
    timing: attemptTimes(attempt, step, item.tries[selected + 1]),
    model: modelEvidence(item, attempt, step, selected),
    usage: usageEvidence(item, attempt),
    context: contextEvidence(item.prompt),
  }
  if (!requestDetailParts.size) {
    const content = document.createElement('div')
    content.className = 'ir-content'
    for (const name of Object.keys(parts)) {
      const element = document.createElement('div')
      requestDetailParts.set(name, { element, markup: null })
      content.append(element)
    }
    detail.append(content)
  }
  for (const [name, markup] of Object.entries(parts)) drawPart(name, markup, openPanes)
  if (!accordion) detail.scrollTop = reading?.scroll ?? 0
  renderedRequest = state.selected
  updateRequestSpeed(active)
}

function renderRequestRows(ids, markup, empty) {
  const list = $('requests'), detail = $('trace-detail')
  const node = state.focus
  const expanded = node && state.inspect === 'record' ? state.selected : null
  if ((!expanded || !ids.includes(expanded)) && detail.parentElement === list) {
    $('ir-node-detail').after(detail)
  }
  if (!ids.length) {
    delete list.dataset.node
    if (!list.firstElementChild?.classList.contains('list-empty') || list.firstElementChild.outerHTML !== empty) list.innerHTML = empty
    return
  }
  const existing = new Map([...list.querySelectorAll(':scope > [data-record]')].map(button => [button.dataset.record, button]))
  const rows = new Map(ids.map((id, i) => {
    const pressed = state.inspect === 'record' && id === state.selected
    let button = existing.get(id)
    if (!button || requestRowMarkup.get(button) !== markup[i]) {
      const template = document.createElement('template')
      template.innerHTML = markup[i]
      const next = template.content.firstElementChild
      if (button) {
        for (const [index, child] of [...button.children].entries()) {
          const updated = next.children[index]
          if (!child.isEqualNode(updated)) child.replaceWith(updated.cloneNode(true))
        }
      } else button = next
      requestRowMarkup.set(button, markup[i])
    }
    const activeAttribute = node ? 'aria-expanded' : 'aria-pressed'
    if (button.getAttribute(activeAttribute) !== String(pressed)) button.setAttribute(activeAttribute, String(pressed))
    button.removeAttribute(node ? 'aria-pressed' : 'aria-expanded')
    const target = node ? (pressed ? 'trace-detail' : null) : 'inspector'
    if (target && button.getAttribute('aria-controls') !== target) button.setAttribute('aria-controls', target)
    if (!target) button.removeAttribute('aria-controls')
    return [id, button]
  }))
  // Keep existing rows in place while one of them is being read. Incoming
  // requests take the next available positions until the row is closed.
  const order = expanded && list.dataset.node === node
    ? [...existing.keys()].filter(id => rows.has(id)).concat(ids.filter(id => !existing.has(id)))
    : ids
  list.dataset.node = node || ''
  const children = order.flatMap(id => id === expanded ? [rows.get(id), detail] : [rows.get(id)])
  let sibling = list.firstElementChild
  for (const child of children) {
    if (child === sibling) sibling = sibling.nextElementSibling
    else list.insertBefore(child, sibling)
  }
  while (sibling) {
    const next = sibling.nextElementSibling
    sibling.remove()
    sibling = next
  }
}
function revealRequest(id, expanded = true) {
  const row = visibleButton('record', id)
  if (!row) return
  const viewport = $('ir-node-detail')
  const visible = viewport.getBoundingClientRect(), button = row.getBoundingClientRect()
  const end = expanded ? button.bottom + 80 : button.bottom
  if (button.top < visible.top) viewport.scrollTop += button.top - visible.top
  else if (end > visible.bottom) viewport.scrollTop += end - visible.bottom
  row.focus({ preventScroll: true })
}
function captureRequestReading() {
  const detail = $('trace-detail')
  const request = detail.dataset.request
  if (!request || $('chart').dataset.inspect !== 'record') return
  const previous = requestReadings.get(request)
  const attempt = Number(detail.querySelector('.ir-attempt[aria-pressed=true]')?.dataset.timingAttempt)
  // A disclosure can first appear when its data arrives, such as usage at stream completion.
  const open = previous?.open ?? new Set(['usage'])
  for (const pane of detail.querySelectorAll('details[data-pane]')) {
    if (pane.open) open.add(pane.dataset.pane)
    else open.delete(pane.dataset.pane)
  }
  requestReadings.set(request, {
    attempt: detail.dataset.replaying === 'true' || !Number.isInteger(attempt) ? previous?.attempt : attempt,
    open,
    scroll: detail.parentElement === $('requests') ? previous?.scroll : detail.scrollTop,
  })
}
function drawPart(name, markup, openPanes) {
  const part = requestDetailParts.get(name)
  if (part.markup === markup) return
  part.markup = markup
  const focused = part.element.contains(document.activeElement) && document.activeElement.closest('details')?.dataset.pane
  part.element.innerHTML = markup
  for (const disclosure of part.element.querySelectorAll('details')) {
    disclosure.open = openPanes.has(disclosure.dataset.pane)
    if (disclosure.dataset.pane === focused) disclosure.querySelector('summary')?.focus({ preventScroll: true })
  }
}
function layoutRequestPanel() {
  const node = Boolean(state.focus)
  const body = $('ir-node-detail')
  const history = $('history')
  const target = node ? body : $('chart')
  if (history.parentElement !== target) {
    target.append(history)
    if (node) body.scrollTop = 0
  }
  body.hidden = !node
  $('ir-related-title').hidden = !node
  history.querySelector('.ledger-switch').hidden = node
}
