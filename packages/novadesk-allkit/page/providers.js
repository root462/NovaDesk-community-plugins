// provider tab 切换：WorkBuddy 走 allkit(原 wbkit) 渲染；其它 provider（MiniMax Code / Trae CN / Qoder CN）
// 走通用面板。每个 provider 支持卡片/紧凑（默认收起、点行展开），有 manual 的才显示「立即签到」。
//
// 作者：sunnychen
;(function () {
  const V = globalThis.ALLKIT || {}
  const provs = V?.providers || {}
  const provIds = Object.keys(provs)

  let active = 'workbuddy'
  // 总量条口径：已用 / 剩余。所有 provider 共用一个模式，切换后全局一致。
  let totalMode = 'used'
  // 跨脚本共享状态（app.js 建、这里用）：provider tab、账号密度、区域页签三处共用一份。
  // 兜底对象也带上 tab 与可用的订阅能力，避免 app.js 还没跑时这里直接崩。
  const UI = (globalThis.ALLKIT_UI ??= {
    provider: 'workbuddy',
    density: 'card',
    tab: 'all',
    listeners: [],
    onChange(fn) {
      this.listeners.push(fn)
    },
    emit(kind) {
      for (const fn of this.listeners) {
        try {
          fn(kind)
        } catch (e) {}
      }
    },
  })
  active = UI.provider || 'workbuddy'

  const el = (t, c, x) => {
    const n = document.createElement(t)
    if (c) n.className = c
    if (x != null) n.textContent = x
    return n
  }
  const fmtNum = (n) => (n == null ? '暂无' : Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 }))
  const fmtDate = (ms) => {
    const n = Number(ms)
    if (!Number.isFinite(n) || n <= 0) return '暂无'
    const d = new Date(n)
    const p = (x) => String(x).padStart(2, '0')
    return `${p(d.getFullYear()).slice(2)}/${p(d.getMonth() + 1)}/${p(d.getDate())}`
  }
  const loginDays = (ms) => {
    const n = Number(ms)
    if (!Number.isFinite(n) || n <= 0) return null
    return Math.ceil((n - Date.now()) / 864e5)
  }
  const OUT = { claimed: ['已签到', 'ok'], done: ['今天已签过', 'ok'], ineligible: ['无资格', 'warn'], inactive: ['未开启', 'warn'], failed: ['失败', 'bad'] }
  // 保活结果的中文标签（后端给的是 renewed/kept/...，页面只做展示映射）。
  const KA_OUT = { ok: '成功（已保活）', renewed: '已续期', kept: '无需续期', resting: '账号休息中', failed: '失败', expired: '已过期', skipped: '跳过' }
  const kaOutcome = (o) => KA_OUT[o] || o || '—'
  // 「今天已签」的判定：既包括 claimed（这次真领到了），也包括 done（状态页已显示签过）。
  // 只数当前区域页签下的账号 —— 切到国际版时国内账号不该再占分母。
  const claimedToday = (rows) =>
    (rows ?? []).filter((a) => a.checkin?.isToday && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done')).length
  // 脱敏镜像：后端写快照前已经抹过一遍，这里再抹一次，
  // 防的是旧版本写下的快照。规则与 lib/provider-keepalive.mjs 的 redactSecrets 一致。
  const redactSecrets = (t) => String(t ?? '')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/\b(sk-[A-Za-z0-9_-]{6,})/g, 'sk-***')
    .replace(/\b((?:refresh|access|id)?_?token|refresh|access)(\s*[=:]\s*)("?)[^\s",}&]+/gi, '$1$2$3***')
    .replace(/\b(api[_-]?key|secret|authorization)(\s*[=:]\s*)("?)[^\s",}&]+/gi, '$1$2$3***')
  const statusOf = (a) => {
    if (!a.checkin) return ['无记录', 'idle']
    const o = OUT[a.checkin.outcome] || [a.checkin.outcome || '未知', 'idle']
    if (!a.checkin.isToday) return [`上次 ${a.checkin.day}`, 'idle']
    return o
  }
  const initial = (a) => {
    const s = String(a.accountId || a.uid || '?').trim()
    const m = s.match(/[A-Za-z]/)
    return m ? m[0].toUpperCase() : s.slice(0, 1) || '?'
  }
  const dot = (cls, title) => {
    const d = el('span', `c-dot ${cls}`)
    d.title = title
    return d
  }
  function secKV(title, pairs) {
    const w = el('div', 'c-sec')
    w.append(el('div', 'c-sec-h', title))
    for (const p of pairs) {
      if (p == null || p === '') continue
      w.append(el('div', 'c-kv', p))
    }
    return w
  }

  function makeTabs() {
    let bar = document.getElementById('ptabs')
    if (bar) return bar
    bar = el('div', 'seg ptabs')
    bar.id = 'ptabs'
    const overview = document.querySelector('.overview')
    if (overview && overview.parentNode) overview.parentNode.insertBefore(bar, overview)
    else document.querySelector('main')?.prepend(bar)
    return bar
  }
  function paintTabs() {
    const bar = makeTabs()
    bar.replaceChildren()
    const items = [{ id: 'workbuddy', label: `WorkBuddy ${V?.totals?.accounts ?? (V?.accounts?.length || 0)}` }]
    for (const id of provIds) items.push({ id, label: `${provs[id].label} ${provs[id].stats?.total ?? provs[id].accounts?.length ?? 0}` })
    for (const it of items) {
      const b = el('button', `seg-btn${it.id === active ? ' on' : ''}`, it.label)
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-selected', it.id === active ? 'true' : 'false')
      b.onclick = () => {
        active = it.id
        UI.setProvider ? UI.setProvider(it.id) : (UI.provider = it.id)
        render()
      }
      bar.append(b)
    }
  }

  // provider 页签上的账号数按当前区域页签算：切到国际版后，
  // Trae/Qoder/MiniMax 这些只有国内版的 provider 计数应该是 0，而不是仍显示全量。
  function paintProviderTabCounts() {
    const bar = document.getElementById('ptabs')
    if (!bar) return
    const btns = bar.querySelectorAll('.seg-btn')
    let i = 0
    if (btns[i]) {
      const wb = (V?.accounts ?? []).filter((a) => UI.tab === 'all' || (a.region ?? 'cn') === UI.tab)
      btns[i].textContent = `WorkBuddy ${wb.length}`
      i += 1
    }
    for (const id of provIds) {
      const b = btns[i]
      i += 1
      if (!b) continue
      const rows = (provs[id].accounts ?? []).filter((a) => UI.tab === 'all' || (a.region ?? 'cn') === UI.tab)
      b.textContent = `${provs[id].label} ${rows.length}`
    }
  }

  function buildTotalBar(stats, mode, setMode) {
    const limit = Number(stats.totalLimit) || 0
    const remain = Number(stats.totalRemaining) || 0
    const used = Math.max(0, limit - remain)
    const up = limit > 0 ? (used / limit) * 100 : 0
    const rp = limit > 0 ? (remain / limit) * 100 : 0
    const pct = mode === 'remaining' ? rp : up
    const wrap = el('div', 'mm-total')
    const head = el('div', 'mm-total-head')
    head.append(el('span', 'mm-total-label', '总量进度'))
    const seg = el('div', 'seg')
    for (const opt of [['used', '已用'], ['remaining', '剩余']]) {
      const b = el('button', `seg-btn${opt[0] === mode ? ' on' : ''}`, opt[1])
      b.type = 'button'
      b.onclick = () => setMode(opt[0])
      seg.append(b)
    }
    head.append(seg)
    wrap.append(head)
    const bar = el('div', 'mm-bar')
    const fill = el('span', mode === 'remaining' ? 'rem' : null)
    fill.style.width = `${Math.min(pct, 100).toFixed(2)}%`
    bar.append(fill)
    wrap.append(bar)
    const nums = el('div', 'mm-total-nums')
    nums.append(el('b', null, mode === 'used' ? `已用 ${fmtNum(used)} 分` : `剩余 ${fmtNum(remain)} 分`))
    nums.append(el('span', null, `${pct.toFixed(2)}% / 共 ${fmtNum(limit)} 分`))
    wrap.append(nums)
    return wrap
  }

  function addMetric(host, k, v, subText) {
    const b = el('div', 'ov')
    b.append(el('div', 'ov-k', k))
    const vv = el('div', 'ov-v')
    vv.append(el('strong', null, String(v)))
    if (subText) vv.append(el('span', 'ov-sub', subText))
    b.append(vv)
    host.append(b)
  }
  // 按当前区域页签重算 provider 的统计口径。
  // 后端给的 p.stats 是全量数字，切到国内版/国际版后如果还用它，
  // 概览里的「账号数 / 剩余积分 / 今日所得」会跟下方列表对不上。
  function scopedStats(rows) {
    const num = (f) => rows.reduce((x, a) => x + (Number(a[f]) || 0), 0)
    const now = Date.now()
    // 可用判定跟后端一致：能自动续期的算可用；否则看登录/令牌到期时间。
    const usable = rows.filter((a) => {
      if (a.autoRenew) return true
      const at = Number(a.expires) || Number(a.tokenExpires) || 0
      return !at || at > now
    }).length
    let nearest = null
    for (const a of rows) {
      if (a.autoRenew) continue
      const at = Number(a.expires) || Number(a.tokenExpires) || 0
      if (!at || at <= now) continue
      if (!nearest || at < nearest.at) nearest = { at, accountId: a.accountId || a.uid, remaining: a.remaining }
    }
    return {
      total: rows.length,
      usable,
      totalLimit: num('limit'),
      totalRemaining: num('remaining'),
      todayEarned: num('todayEarned'),
      todayUsed: num('todayUsed'),
      nearestExpiry: nearest,
    }
  }

  function metricOverview(p, rows) {
    const s = scopedStats(rows)
    const ov = document.getElementById('overview')
    if (!ov) return
    ov.replaceChildren()
    addMetric(ov, '剩余积分', fmtNum(s.totalRemaining ?? 0), `/ ${fmtNum(s.totalLimit ?? 0)} 分`)
    addMetric(ov, '账号', String(s.total ?? 0), `可用 ${s.usable ?? 0}`)
    const ne = s.nearestExpiry
    const nearBox = el('div', 'ov')
    nearBox.append(el('div', 'ov-k', '最近到期'))
    const nv = el('div', 'ov-v')
    if (ne && ne.at) {
      const d = new Date(ne.at)
      const pp = (x) => String(x).padStart(2, '0')
      const dl = loginDays(ne.at)
      nv.append(el('strong', null, `${pp(d.getMonth() + 1)}/${pp(d.getDate())} ${pp(d.getHours())}:${pp(d.getMinutes())}`))
      nv.append(el('span', 'ov-sub', `${dl > 0 ? dl + ' 天后' : '已过期'} · …${String(ne.accountId || '').slice(-6)} 剩 ${fmtNum(ne.remaining)} 分`))
    } else if (rows.some((a) => a.autoRenew)) {
      // 全部账号自动续期时，访问令牌几小时一换，报「最近到期」会误导成今天到期，改报自动续期。
      nv.append(el('strong', null, '自动续期'))
      nv.append(el('span', 'ov-sub', '登录态有效，令牌到期由刷新令牌续期'))
    } else {
      nv.append(el('strong', null, '暂无'))
    }
    nearBox.append(nv)
    ov.append(nearBox)
    ov.append(buildTotalBar(s, totalMode, (m) => { totalMode = m; renderProvider(p) }))
    ov.append(el('div', 'mm-today-line', `今日所得 +${fmtNum(s.todayEarned ?? 0)} 分 · 今日消耗 ${fmtNum(s.todayUsed ?? 0)} 分`))
  }

  function detailBlock(a) {
    const d = el('div', 'mm-detail')
    const usage = el('div', 'mm-usage')
    const uh = el('div', 'mm-usage-head')
    uh.append(el('span', null, `已用 ${fmtNum(a.used)} / ${fmtNum(a.limit)}`))
    uh.append(el('b', null, `${a.usedPct ?? 0}%`))
    usage.append(uh)
    const bar = el('div', 'mm-bar')
    const fill = el('span')
    fill.style.width = `${Math.min(a.usedPct || 0, 100)}%`
    bar.append(fill)
    usage.append(bar)
    d.append(usage)
    // 自动续期的账号（如 MiniMax）不报令牌剩余天数：短命访问令牌由刷新令牌续期，报天数是误导。
    const autoRenew = Boolean(a.autoRenew)
    const tokenDead = Number(a.tokenExpires) > 0 && Number(a.tokenExpires) <= Date.now()
    const dl = autoRenew ? null : loginDays(a.expires)
    const leftCls = autoRenew ? '' : dl == null ? '' : dl <= 0 ? 'bad' : dl <= 3 ? 'warn' : ''
    const leftText = autoRenew
      ? '登录态：有效（自动续期）'
      : dl == null ? (tokenDead ? '登录已过期' : '登录未知') : dl <= 0 ? '登录已过期' : `登录剩余 ${dl} 天`
    const meta = el('div', 'mm-meta')
    meta.append(el('span', `mm-exp ${leftCls}`.trim(), leftText))
    if (!autoRenew) meta.append(el('span', 'mm-exp', `到期 ${fmtDate(a.expires)}`))
    d.append(meta)
    const line = el('div', 'mm-today')
    line.append(el('span', null, `今日所得 +${fmtNum(a.todayEarned)}`))
    line.append(el('span', null, `今日消耗 ${fmtNum(a.todayUsed)}`))
    line.append(el('span', null, `连签 ${a.checkin?.streak || 0} 天`))
    d.append(line)
    return d
  }

  function mmCard(a) {
    const card = el('article', 'mm-card')
    const top = el('div', 'card-top')
    const who = el('div', 'who')
    who.append(el('div', 'avatar', initial(a)))
    const names = el('div', 'names')
    names.append(el('strong', null, a.accountId || a.uid || a.key))
    names.append(el('span', 'sub', a.uid || a.key))
    who.append(names)
    top.append(who)
    const flags = el('div', 'flags')
    const st = statusOf(a)
    flags.append(el('span', `pill ${st[1]}`, st[0]))
    if (a.plan) flags.append(el('span', 'pill', a.plan))
    top.append(flags)
    card.append(top)
    const rem = el('div', 'mm-rem')
    rem.append(el('strong', null, fmtNum(a.remaining)))
    rem.append(el('span', null, `剩余 / 共 ${fmtNum(a.limit)}`))
    card.append(rem)
    card.append(detailBlock(a))
    return card
  }

  function compactRow(a) {
    const row = el('div', 'crow')
    const who = el('div', 'c-who')
    who.append(el('span', 'avatar sm', initial(a)))
    const names = el('div', 'c-names')
    names.append(el('strong', null, a.accountId || a.uid || a.key))
    const autoRenew = Boolean(a.autoRenew)
    const dl = autoRenew ? null : loginDays(a.expires)
    const loginLabel = autoRenew ? '登录态 有效（自动续期）' : dl != null ? `登录态 ${dl} 天` : '登录态未知'
    names.append(el('span', 'sub', [a.plan, loginLabel].filter(Boolean).join(' · ')))
    who.append(names)
    const bal = el('div', 'c-bal')
    const balTop = el('div', 'c-bal-top')
    balTop.append(el('strong', null, fmtNum(a.remaining)), el('span', 'c-bal-sub', `/ ${fmtNum(a.limit)}`))
    const meter = el('div', 'c-bal-meter')
    const fill = el('span')
    const pct = a.limit > 0 ? Math.max(2, Math.min(100, (a.remaining / a.limit) * 100)) : 2
    fill.style.width = `${pct}%`
    meter.append(fill)
    bal.append(balTop, meter)
    const dots = el('div', 'c-dots')
    dots.append(dot(autoRenew || dl === null || dl > 0 ? 'ok' : 'warn', '登录'))
    const st = statusOf(a)
    dots.append(dot(a.checkin && a.checkin.isToday && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done') ? 'ok' : '', st[0]))
    const chev = el('span', 'c-chevron')
    chev.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    row.append(who, bal, dots, chev)
    const detail = el('div', 'c-detail')
    const inner = el('div', 'c-detail-in')
    const grid = el('div', 'c-detail-grid')
    const left = el('div', 'c-col')
    left.append(secKV('登录态', autoRenew ? ['有效（自动续期）'] : [`到期 ${fmtDate(a.expires)}`, dl != null ? `剩 ${dl} 天` : '']))
    left.append(secKV('用量', [`已用 ${fmtNum(a.used)} / ${fmtNum(a.limit)}`, `${a.usedPct ?? 0}%`]))
    const right = el('div', 'c-col')
    right.append(secKV('每日签到', [st[0], a.checkin ? `连签 ${a.checkin.streak || 0} 天` : '']))
    right.append(secKV('今日', [`所得 +${fmtNum(a.todayEarned)}`, `消耗 ${fmtNum(a.todayUsed)}`]))
    grid.append(left, right)
    inner.append(grid)
    detail.append(inner)
    detail.setAttribute('aria-hidden', 'true')
    let open = false
    const apply = () => {
      detail.classList.toggle('open', open)
      detail.setAttribute('aria-hidden', String(!open))
      row.setAttribute('aria-expanded', String(open))
      chev.style.transform = open ? 'rotate(90deg)' : ''
    }
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return
      open = !open
      apply()
    })
    chev.addEventListener('click', (e) => {
      e.stopPropagation()
      open = !open
      apply()
    })
    apply()
    return [row, detail]
  }

  // 密度只有一套：复用账号页的 #density 控件（卡片 / 紧凑），
  // 两种视图都存 options.density，切 provider 不用换控件、也不会两套并存。
  function syncDensity() {
    const dens = document.getElementById('density')
    if (!dens) return
    dens.style.display = ''
    for (const b of dens.querySelectorAll('.density-btn')) {
      const want = b.textContent === (UI.density === 'compact' ? '紧凑' : '卡片')
      b.className = `density-btn${want ? ' on' : ''}`
    }
  }

  function buildTransferBlock(accountsHost, p) {
    const prev = document.getElementById('mmtransfer')
    if (prev) prev.remove()
    if (!accountsHost) return null
    const isMM = p.id === 'minimax-code'
    const tf = el('section', 'control transfer')
    tf.id = 'mmtransfer'
    tf.dataset.provider = p.id
    tf.innerHTML = `
      <div class="tf-top">
        <div class="tf-head">
          <span class="ctl-title">导入 / 导出账号</span>
          <span class="ctl-sub">导出成 ${p.label} JSON（含令牌）；导入先「预览」看将写多少，确认后再「确认写入」落库（自动备份）。</span>
        </div>
        <div class="tf-actions">
          <button type="button" class="btn" data-preview>导入到 novadesk</button>
          <button type="button" class="btn" data-commit hidden>确认写入</button>
          <button type="button" class="btn ghost" data-export>导出 JSON</button>
          <button type="button" class="btn ghost" data-toggle aria-expanded="false">展开</button>
        </div>
      </div>
      <textarea class="tf-text" data-text rows="4" spellcheck="false" hidden placeholder='粘贴账号 JSON：[{"uid":"…","access":"…","refresh":"…"}]'></textarea>
      <div class="tf-info" data-status></div>`
    accountsHost.insertAdjacentElement('afterend', tf)
    const ta = tf.querySelector('[data-text]')
    const toggle = tf.querySelector('[data-toggle]')
    const st = tf.querySelector('[data-status]')
    const importKey = isMM ? 'pendingMinimaxImport' : 'pendingProviderImport'
    const exportKey = isMM ? 'pendingMinimaxExport' : 'pendingProviderExport'
    toggle.onclick = () => {
      const show = ta.hidden
      ta.hidden = !show
      toggle.textContent = show ? '收起' : '展开'
      toggle.setAttribute('aria-expanded', show ? 'true' : 'false')
      if (show) ta.focus()
    }
    tf.querySelector('[data-preview]').onclick = async () => {
      const text = (ta.value || '').trim()
      if (!text) { st.textContent = '先把账号 JSON 粘到上面的框里（点「展开」）'; return }
      try {
        const opts = (await novadesk.options.get()) || {}
        const payload = isMM ? { at: Date.now(), text, dryRun: true } : { at: Date.now(), provider: p.id, text, dryRun: true }
        await novadesk.options.set({ ...opts, [importKey]: payload })
        st.textContent = '已提交，宿主重载后预览…'
        setTimeout(() => location.reload(), 7000)
      } catch { st.textContent = '提交失败（页面没有写权限）' }
    }
    const commitBtn = tf.querySelector('[data-commit]')
    commitBtn.onclick = async () => {
      try {
        const opts = (await novadesk.options.get()) || {}
        const stored = opts[importKey]
        if (!stored || !stored.text) { st.textContent = '没有可写入的预览内容，请重新粘贴并预览'; return }
        const payload = isMM
          ? { at: Date.now(), text: stored.text, dryRun: false }
          : { at: Date.now(), provider: p.id, text: stored.text, dryRun: false }
        await novadesk.options.set({ ...opts, [importKey]: payload })
        st.textContent = '已提交写入，宿主重载后生效…'
        setTimeout(() => location.reload(), 7000)
      } catch { st.textContent = '提交失败（页面没有写权限）' }
    }
    tf.querySelector('[data-export]').onclick = async () => {
      try {
        const opts = (await novadesk.options.get()) || {}
        const payload = isMM ? { at: Date.now() } : { at: Date.now(), provider: p.id }
        await novadesk.options.set({ ...opts, [exportKey]: payload })
        st.textContent = '已提交，宿主重载后导出…'
        setTimeout(() => location.reload(), 7000)
      } catch { st.textContent = '提交失败（页面没有写权限）' }
    }
    const tr = p.transfer || {}
    if (tr.lastImport) st.textContent = tr.lastImport.ok ? `上次导入：${tr.lastImport.dryRun === false ? '写入 ' + (tr.lastImport.written ?? 0) : '预览 ' + (tr.lastImport.toWrite ?? 0)} 个` : `上次导入失败：${tr.lastImport.error || ''}`
    if (tr.lastImport && tr.lastImport.ok && tr.lastImport.dryRun !== false) commitBtn.hidden = false
    if (tr.lastExport && tr.lastExport.ok) st.append(el('div', 'mm-tf-path', `上次导出：${tr.lastExport.count ?? 0} 个 · ${tr.lastExport.file || ''}`))
    return tf
  }

  // 保活条：开关 + 上次/下次 + 预警 + 立即保活。数据全部来自后端 keepaliveSummary，前端不算。
  function buildKeepaliveBar(p, mountHost) {
    let bar = document.getElementById('mmkeepalive')
    if (bar) bar.remove()
    const k = p.keepalive || {}
    const en = k.enabled !== false
    // 后端 keepaliveSummary 已给账号计数（total/ok/failed/resting/lastFailedLabel/needsRelogin），页面只读不算。
    const total = Number(k.total) || 0
    const okN = Number(k.ok) || 0
    const failN = Number(k.failed) || 0
    const restingN = Number(k.resting) || 0
    const hasRun = total > 0 && Number(k.lastAt) > 0
    bar = el('div', 'mm-kabar')
    bar.id = 'mmkeepalive'
    const info = el('div', 'mm-ka-info')
    // 只有「跑过且一个都没成功、还有失败」才标红；12 好 1 坏这种不整条红。
    const allBad = hasRun && okN === 0 && failN > 0
    info.append(el('span', `c-dot ${!en || allBad ? 'warn' : 'ok'}`))
    info.append(el('span', 'mm-ka-label', en ? '保活已开启' : '保活已关闭'))
    // 上次：跑过就按账号计数显示「X 成功 / Y 失败」，没跑过就「尚未保活」，不再拿单个坏号代表整家。
    let lastTxt
    if (hasRun) {
      const parts = [`${okN} 成功`]
      if (failN > 0) parts.push(`${failN} 失败`)
      if (restingN > 0) parts.push(`${restingN} 休息中`)
      lastTxt = `上次 ${fmtDate(k.lastAt)} · ${parts.join(' / ')}`
    } else {
      lastTxt = '尚未保活'
    }
    const nextTxt = k.nextAt ? `下次 ${fmtDate(k.nextAt)}` : '下次待排期'
    info.append(el('span', 'mm-ka-meta', `${lastTxt} · ${nextTxt}`))
    if (en && failN > 0) {
      // 点名最近失败的账号（如 135****2796），需重登的明确写出来：用户才知道是去重登、还是等重试。
      const who = String(k.lastFailedLabel || '').trim()
      const detail = redactSecrets(String(k.lastError || '')).replace(/\s+/g, ' ').trim()
      const head = who ? `${who}${k.needsRelogin ? ' 需重登' : ''}` : (k.needsRelogin ? '有账号需重登' : '有账号未续上')
      info.append(el('span', 'mm-ka-warn', detail ? `${head}：${detail}` : head))
    }
    bar.append(info)
    const acts = el('div', 'mm-ka-actions')
    const tog = el('button', 'btn', en ? '关闭保活' : '开启保活')
    tog.type = 'button'
    tog.onclick = async () => {
      tog.disabled = true
      tog.textContent = '提交…'
      try {
        const opts = (await novadesk.options.get()) || {}
        await novadesk.options.set({ ...opts, pendingKeepaliveToggle: { at: Date.now(), enabled: !en } })
        setTimeout(() => location.reload(), 4000)
      } catch { tog.disabled = false; tog.textContent = en ? '关闭保活' : '开启保活' }
    }
    const go = el('button', 'btn primary', '立即保活')
    go.type = 'button'
    // 不用 window.confirm：沙盒/自动化环境里会阻塞或被自动取消，改成两步点击确认（3 秒内再点一次才发）。
    let armed = false
    let armTimer = null
    go.onclick = async () => {
      if (!armed) {
        armed = true
        go.textContent = '确认保活？'
        armTimer = setTimeout(() => { armed = false; go.textContent = '立即保活' }, 3000)
        return
      }
      if (armTimer) clearTimeout(armTimer)
      armed = false
      go.disabled = true
      go.textContent = '已提交…'
      try {
        const opts = (await novadesk.options.get()) || {}
        await novadesk.options.set({ ...opts, pendingProviderKeepalive: { at: Date.now(), provider: p.id } })
        setTimeout(() => location.reload(), 9000)
      } catch { go.disabled = false; go.textContent = '立即保活' }
    }
    acts.append(tog, go)
    bar.append(acts)
    const host = mountHost || document.getElementById('accounts')
    if (host && host.parentNode) host.parentNode.insertBefore(bar, host)
    return bar
  }

  function renderProvider(p) {
    const accountsHost = document.getElementById('accounts')

    // 区域页签（全部/国内版/国际版）对 provider 面板同样生效。
    // provider 账号的区域字段由后端给（Trae/Qoder/MiniMax 都是国内版），
    // 切到国际版时这些 provider 的列表会空掉 —— 这是事实，不是 bug。
    const rows = (p.accounts ?? []).filter((a) => UI.tab === 'all' || (a.region ?? 'cn') === UI.tab)
    metricOverview(p, rows)

    // 签到条：只有支持手动签到的 provider 才给按钮；其余显示 NovaDesk 原生签到状态
    let bar = document.getElementById('mmcheckin')
    if (bar) bar.remove()
    bar = el('div', 'mm-checkinbar')
    bar.id = 'mmcheckin'
    bar.append(el('span', 'mm-checkin-info', `${p.label}：今日已签 ${claimedToday(rows)} / ${rows.length}`))
    if (p.manual) {
      const btn = el('button', 'btn primary', '立即签到')
      btn.type = 'button'
      btn.onclick = async () => {
        btn.disabled = true
        btn.textContent = '已提交…'
        try {
          const opts = (await novadesk.options.get()) || {}
          // 每个 provider 用自己的 pending 键，避免互相触发：
          // pendingCheckin 是 WorkBuddy 每日签到的键，pendingMinimaxCheckin 是 MiniMax 的。
          const next = p.id === 'minimax-code'
            ? { ...opts, pendingMinimaxCheckin: { at: Date.now() } }
            : { ...opts, pendingProviderCheckin: { at: Date.now(), provider: p.id } }
          await novadesk.options.set(next)
          setTimeout(() => window.location.reload(), 9000)
        } catch { btn.disabled = false; btn.textContent = '立即签到' }
      }
      bar.append(btn)
    } else {
      bar.append(el('span', 'mm-checkin-info', '由 NovaDesk 每日自动签到'))
    }
    if (accountsHost && accountsHost.parentNode) accountsHost.parentNode.insertBefore(bar, accountsHost)

    buildKeepaliveBar(p)

    syncDensity()
    if (accountsHost) {
      accountsHost.className = UI.density === 'compact' ? 'rows' : 'cards'
      accountsHost.replaceChildren()
      if (UI.density === 'compact') {
        for (const a of rows) { const [r, d] = compactRow(a); accountsHost.append(r); accountsHost.append(d) }
      } else {
        for (const a of rows) accountsHost.append(mmCard(a))
      }
    }
    const count = document.getElementById('count')
    if (count) count.textContent = String(rows.length)
    const lab = document.getElementById('provLabel')
    if (lab) lab.textContent = `${p.label} 账号`

    if (p.id === 'minimax-code' || p.id === 'trae-cn' || p.id === 'qoder-cn') {
      buildTransferBlock(accountsHost, p)
    } else {
      const oldTf = document.getElementById('mmtransfer')
      if (oldTf) oldTf.style.display = 'none'
    }
  }

  function renderWorkbuddy() {
    const bar = document.getElementById('mmcheckin')
    if (bar) bar.remove()
    const kab = document.getElementById('mmkeepalive')
    if (kab) kab.remove()
    const tf = document.getElementById('mmtransfer')
    if (tf) tf.style.display = 'none'
    try {
      if (typeof paintOverview === 'function') paintOverview()
      const ov = document.getElementById('overview')
      if (ov) {
        ov.append(buildTotalBar({ totalLimit: V?.totals?.size || 0, totalRemaining: V?.totals?.balance || 0 }, totalMode, (m) => { totalMode = m; renderWorkbuddy() }))
        ov.append(el('div', 'mm-today-line', `今日所得 +${fmtNum(V?.totals?.todayEarned ?? 0)} 分 · 今日消耗 ${fmtNum(V?.totals?.todayUsed ?? 0)} 分`))
        const kb = (V?.keepalive?.byProvider || {})['workbuddy'] || {}
        const kOn = V?.keepalive?.enabled !== false
        // WorkBuddy 也用和其他 provider 一样的保活条（默认开启、可关、可立即保活），
        // 避免它只有一行文字、看着像没开保活。
        buildKeepaliveBar({ id: 'workbuddy', label: 'WorkBuddy', keepalive: { ...kb, enabled: kOn } }, document.getElementById('accounts'))
      }
      if (typeof paintAccounts === 'function') {
        const host = document.getElementById('accounts')
        if (host) host.className = 'cards'
        paintAccounts()
      }
      if (typeof paintControl === 'function' && document.getElementById('control')) paintControl()
      if (typeof paintTravel === 'function' && document.getElementById('travel')) paintTravel()
      if (typeof paintTransfer === 'function' && document.getElementById('transfer')) paintTransfer()
      if (typeof paintFooter === 'function') paintFooter()
    } catch (e) {}
  }

  function render() {
    const isWB = active === 'workbuddy'
    // 摘要、趋势、批量三条是跨 provider 的公共信息，任何 tab 都要看得见；
    // 账号列表、签到、旅行、导入导出是 WorkBuddy 独有的，切到别的 provider 就收起来。
    const shared = new Set(['overview', 'allkit-servicebar', 'digest', 'trend', 'batch'])
    document.querySelectorAll('section').forEach((s) => {
      if (s.id === 'mmtransfer') {
        // provider 的导入导出（novadesk JSON）跟 WorkBuddy 的 wb-switch 导入导出是两回事，
        // 各自只在自己的 tab 出现，不并排。
        s.style.display = !isWB && provs[active] ? '' : 'none'
        return
      }
      if (shared.has(s.id)) return
      if (s.id === 'accounts' || s.querySelector('#accounts')) return
      s.style.display = isWB ? '' : 'none'
    })
    const seg = document.getElementById('seg')
    // 区域页签现在是全 provider 通用的（用户拍板：全部/国内版/国际版都要能选），
    // 所以不再跟着 provider 切换藏起来。
    if (seg) seg.style.display = ''
    // 密度只有一套，两个 tab 共用
    const dens = document.getElementById('density')
    if (dens) dens.style.display = ''
    document.body.classList.toggle('mm-active', !isWB)
    if (isWB) renderWorkbuddy()
    else if (provs[active]) renderProvider(provs[active])
    paintTabs()
    paintProviderTabCounts()
  }

  function init() {
    paintTabs()
    render()
  }
  // 区域页签变化时重画当前 provider 的账号列表。
  // app.js 的 #seg 点击会调 UI.setTab → emit('tab')，这里接住。
  // 注册放在顶层（不放在 init 里）：init 延后 600ms，用户点 tab 时订阅必须已经在。
  if (typeof UI.onChange === 'function') {
    UI.onChange((kind) => {
      if (kind === 'tab') render()
    })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 600))
  else setTimeout(init, 600)
})()
