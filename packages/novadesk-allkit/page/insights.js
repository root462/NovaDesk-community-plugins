// 体检摘要、用量趋势、批量操作。
//
// 数据全部来自插件写下的快照 page/data.js：页面在沙盒里没有网络，也读不到账号。
// 摘要、异常账号、趋势是插件算好的，这里只负责画；
// 只有「批量动作」会把意图写进 novadesk.options，由宿主在下次加载时执行。
//
// 作者：sunnychen
;(function () {
  if (typeof document === 'undefined') return
  const V = globalThis.ALLKIT
  const mp = globalThis.novadesk
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const DAY = 86400e3
  // 趋势窗口：7 天看近期，30 天看整月。纯页面状态，不落 options。
  let trendRange = 7
  // 趋势看哪个 provider：默认跟着上面的 provider tab 走，用户也可以在趋势图里单独切。
  // 跟着 tab 是默认行为，单独切是临时看一眼 —— 切 tab 后重新跟着走。
  let trendProvider = null
  // 跨脚本共享状态（app.js 建、这里用）：provider tab 变了要重画趋势和批量条。
  const UI = globalThis.ALLKIT_UI

  // provider id → 显示名。workbuddy 的账号不在 V.providers 里，单独给个名。
  const providerLabel = (id) => (id === 'workbuddy' ? 'WorkBuddy' : V?.providers?.[id]?.label || id)
  // 有趋势数据的 provider（后端按 provider 各出一份）
  const trendProviders = () => {
    const ids = ['workbuddy']
    for (const id of Object.keys(V?.usageByProvider ?? {})) ids.push(id)
    return ids.filter((id) => id === 'workbuddy' || V?.usageByProvider?.[id])
  }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = String(text)
    return n
  }
  const num = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 }))
  const svg = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v))
    return n
  }
  // 写 options：页面拿不到写权限时安静失败，由调用方改文案提示。
  const saveOpts = async (patch) => {
    const opts = (await mp.options.get()) || {}
    await mp.options.set({ ...opts, ...patch })
  }

  // ---- 体检摘要 -----------------------------------------------------------

  function paintDigest() {
    const host = document.getElementById('digest')
    if (!host) return
    host.replaceChildren()
    // 摘要跟着当前 provider tab + 区域 tab 走：只讲这一格自己的签到/异常/到期，
    // 不再拿全局数字冒充（用户 2026-12-07 拍板：provider+区域都跟）。
    const pid = UI?.provider || 'workbuddy'
    const reg = UI?.tab || 'all'
    const pick = (byProvider, global) => byProvider?.[pid]?.[reg] ?? byProvider?.[pid]?.all ?? global
    const dg = pick(V?.digestByProvider, V?.digest) ?? {}
    const health = pick(V?.healthByProvider, V?.health) ?? { abnormal: 0, items: [] }
    const alerts = pick(V?.alertsByProvider, V?.alerts) ?? []

    const line = el('div', 'digest-line')
    line.append(el('span', 'digest-text', dg.text || '插件还没写快照，刷新一次就会显示今天的情况'))
    if (health.abnormal > 0) line.append(el('span', 'digest-badge', `${health.abnormal} 个要处理`))
    host.append(line)

    const rows = []
    for (const it of health.items ?? []) rows.push({ name: it.label || it.key, reason: it.reason })
    for (const a of alerts ?? []) rows.push({ name: a.label || a.key, reason: a.text })
    // reminders 与 alerts 同源同阈值，登录/积分类条目完全重复；
    // 只有 alerts 里没有的「需本人完成」人工任务值得单列。reminders 是 WorkBuddy 专属，
    // 且没有区域字段，只在整个 WorkBuddy tab（全部区域）时并入，别的 provider/区域不串。
    if (pid === 'workbuddy' && reg === 'all') {
      for (const r of V?.reminders ?? []) {
        if (r.type === 'manual') rows.push({ name: r.account, reason: r.text })
      }
    }
    if (rows.length) {
      const list = el('div', 'digest-items')
      for (const r of rows.slice(0, 6)) {
        const item = el('div', 'digest-item')
        item.append(el('span', 'digest-item-name', r.name), el('span', 'digest-item-reason', r.reason))
        list.append(item)
      }
      host.append(list)
    }
  }

  // 账号数旁边的红点：只在真有异常账号时出现。数值跟着当前 provider + 区域走，
  // 而不是全局异常数——否则红点画在 WorkBuddy 账号数旁却统计了别家的异常。
  function paintHealthDot() {
    const dot = document.getElementById('health-dot')
    if (!dot) return
    const pid = UI?.provider || 'workbuddy'
    const reg = UI?.tab || 'all'
    const byProvider = V?.healthByProvider
    const scoped = byProvider?.[pid]?.[reg] ?? byProvider?.[pid]?.all
    const n = Number(scoped?.abnormal ?? V?.health?.abnormal) || 0
    dot.hidden = n === 0
    dot.textContent = String(n)
    dot.title = `${n} 个账号需要处理`
  }

  // ---- 用量趋势 -----------------------------------------------------------

  function trendChart(days) {
    const W = 320
    const H = 110
    const pad = 6
    const max = Math.max(...days.map((d) => Number(d.used) || 0), 1)
    const at = (d) => Date.parse(`${d.date}T00:00:00Z`)
    const first = at(days[0])
    const last = at(days[days.length - 1])
    const span = Math.max(1, last - first)
    const x = (d) => pad + ((at(d) - first) / span) * (W - pad * 2)
    const y = (u) => H - pad - ((Number(u) || 0) / max) * (H - pad * 2)

    // 缺日的区间要断开：缺口是没数据，不是消耗为 0，连成直线会骗人
    const segs = []
    let seg = []
    days.forEach((p, i) => {
      if (i > 0 && at(p) - at(days[i - 1]) > DAY * 1.5) {
        segs.push(seg)
        seg = []
      }
      seg.push(p)
    })
    segs.push(seg)

    const box = svg('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'trend-chart',
      preserveAspectRatio: 'none',
      role: 'img',
    })
    box.setAttribute('aria-label', `近 ${days.length} 天消耗折线，最高 ${num(max)}`)
    const line = svg('path', { fill: 'none', stroke: 'var(--accent)', 'stroke-width': '1.5', 'vector-effect': 'non-scaling-stroke' })
    const area = svg('path', { fill: 'var(--accent)', 'fill-opacity': '0.12', stroke: 'none' })
    for (const s of segs) {
      if (!s.length) continue
      const d = s.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(p).toFixed(2)} ${y(p.used).toFixed(2)}`).join(' ')
      line.setAttribute('d', `${line.getAttribute('d') || ''} ${d}`.trim())
      const close = `L ${x(s[s.length - 1]).toFixed(2)} ${H - pad} L ${x(s[0]).toFixed(2)} ${H - pad} Z`
      area.setAttribute('d', `${area.getAttribute('d') || ''} ${d} ${close}`.trim())
    }
    box.append(area, line)
    const lastPoint = days[days.length - 1]
    box.append(svg('circle', { cx: x(lastPoint).toFixed(2), cy: y(lastPoint.used).toFixed(2), r: '2.5', fill: 'var(--accent)' }))
    return box
  }

  function paintTrend() {
    const host = document.getElementById('trend')
    if (!host) return
    host.replaceChildren()
    const ids = trendProviders()
    if (!ids.length) {
      host.append(el('p', 'muted', '插件记录到用量之后，这里会画每日消耗'))
      return
    }
    // 当前 provider 没有趋势数据时，退回第一个有数据的 provider
    const cur = UI?.provider || 'workbuddy'
    if (!ids.includes(cur)) cur = ids[0]
    if (!trendProvider || !ids.includes(trendProvider)) trendProvider = cur
    const pid = trendProvider
    // 每个页签只讲自己的消耗：V.usage 是所有 provider 合并的曲线，
    // 拿它配某个 provider 的余额算「还能用几天」会把账算串。
    // 优先用按 provider 拆好的那份，只有它没有才退回合并值。
    const EMPTY = { days: [], burnPerDay7: 0, daysLeft: null }
    const usage = pid === 'workbuddy'
      ? (V?.usageByProvider?.workbuddy ?? V?.usage ?? EMPTY)
      : (V?.usageByProvider?.[pid] ?? EMPTY)

    const head = el('div', 'trend-head')
    head.append(el('span', 'trend-title', '用量趋势'))
    const headRight = el('div', 'trend-head-right')
    // provider 选择：跟 tab 同步，也能在图里单独切一个看
    const picker = el('div', 'trend-range')
    for (const id of ids) {
      const b = el('button', `trend-btn${id === pid ? ' on' : ''}`, providerLabel(id))
      b.type = 'button'
      b.onclick = () => {
        trendProvider = id
        paintTrend()
      }
      picker.append(b)
    }
    headRight.append(picker)
    const range = el('div', 'trend-range')
    for (const r of [7, 30]) {
      const b = el('button', `trend-btn${trendRange === r ? ' on' : ''}`, r === 7 ? '7 天' : '30 天')
      b.type = 'button'
      b.onclick = () => {
        trendRange = r
        paintTrend()
      }
      range.append(b)
    }
    headRight.append(range)
    head.append(headRight)
    host.append(head)

    const burn = Number(usage.burnPerDay7) || 0
    const left = usage.daysLeft
    const stats = el('div', 'trend-stats')
    stats.append(el('span', 'trend-stat', burn > 0 ? `近 7 天日均 ${num(burn)}` : '还没有消耗记录'))
    stats.append(el('span', 'trend-stat', left != null && left >= 0 ? `按这个速度还能用 ${left} 天` : '算不出还能用多久'))
    host.append(stats)

    const days = (usage.days ?? []).slice(-trendRange)
    if (!days.length) {
      host.append(el('p', 'muted', `${providerLabel(pid)} 还没有消耗记录`))
      return
    }
    host.append(trendChart(days))
    const axis = el('div', 'trend-axis')
    axis.append(el('span', null, days[0].date.slice(5)), el('span', null, days[days.length - 1].date.slice(5)))
    host.append(axis)
  }

  // ---- 批量操作 -----------------------------------------------------------

  // 两步确认：第一次点把文案换成「确认执行」，三秒内再点才真提交。
  // 页面沙盒里没有 window.confirm，所以用按钮自身的状态当确认。
  function confirmButton(host, label, patch, hint) {
    const btn = el('button', 'btn ghost batch-btn', label)
    btn.type = 'button'
    let armed = false
    let timer = null
    btn.onclick = async () => {
      if (!armed) {
        armed = true
        btn.textContent = '确认执行'
        btn.classList.add('confirm')
        timer = setTimeout(() => {
          armed = false
          btn.textContent = label
          btn.classList.remove('confirm')
        }, 3000)
        return
      }
      clearTimeout(timer)
      btn.disabled = true
      btn.textContent = '已提交…'
      const hintEl = host.querySelector('.batch-hint')
      if (hintEl) hintEl.textContent = '已提交，宿主重载后执行…'
      try {
        await saveOpts(patch())
        setTimeout(() => location.reload(), 6000)
      } catch {
        btn.disabled = false
        btn.textContent = label
        btn.classList.remove('confirm')
        if (hintEl) hintEl.textContent = '提交失败（页面没有写权限）'
      }
    }
    btn.title = hint || ''
    return btn
  }

  // 批量动作按当前 provider 分组：WorkBuddy tab 只给 WorkBuddy 的动作，
  // 切到 Trae / Qoder / MiniMax 就只给那个 provider 的动作，不把别的 provider 的按钮堆在下面。
  function batchItemsFor(provider) {
    const items = []
    if (provider === 'workbuddy') {
      if ((V?.accounts ?? []).length) {
        items.push({ label: '全部签到', patch: () => ({ pendingCheckin: { at: Date.now() } }), hint: '对所有 WorkBuddy 账号跑一轮强制签到' })
        items.push({ label: '全部旅行', patch: () => ({ pendingTravel: { at: Date.now() } }), hint: '猫猫旅行推进一步' })
      }
      items.push({ label: '全部保活', patch: () => ({ pendingProviderKeepalive: { at: Date.now(), all: true } }), hint: '每个可续期的账号发 1 次续期请求' })
      return items
    }
    const p = V?.providers?.[provider]
    if (!p) return items
    const n = p.accounts?.length ?? 0
    if (!n) return items
    if (provider === 'minimax-code') {
      items.push({ label: '全部签到', patch: () => ({ pendingMinimaxCheckin: { at: Date.now() } }), hint: '对所有 MiniMax Code 账号领每日积分' })
    } else {
      items.push({ label: '全部签到', patch: () => ({ pendingProviderCheckin: { at: Date.now(), provider } }), hint: `对所有 ${providerLabel(provider)} 账号领每日积分` })
    }
    items.push({ label: '全部保活', patch: () => ({ pendingProviderKeepalive: { at: Date.now(), provider } }), hint: `给 ${providerLabel(provider)} 的账号发续期请求` })
    return items
  }

  function paintBatch() {
    const host = document.getElementById('batch')
    if (!host) return
    host.replaceChildren()
    const provider = UI?.provider || 'workbuddy'
    const items = batchItemsFor(provider)
    if (!items.length) {
      host.hidden = true
      return
    }
    host.hidden = false
    for (const it of items) host.append(confirmButton(host, it.label, it.patch, it.hint))
    host.append(el('span', 'batch-hint', `批量动作只作用于 ${providerLabel(provider)}，点两次确认`))
  }

  function boot() {
    try {
      Promise.resolve(mp?.ready).then(() => {
        paintDigest()
        paintHealthDot()
        paintTrend()
        paintBatch()
        // 切 provider tab 或区域 tab 时：趋势、批量条、摘要、红点都要跟着当前格重画
        UI?.onChange?.(() => {
          trendProvider = null
          paintTrend()
          paintBatch()
          paintDigest()
          paintHealthDot()
        })
      }).catch(() => {})
    } catch {
      /* 沙盒外直接渲染 */
    }
  }

  boot()
})()
