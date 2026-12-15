// 面板顶部条：只有「刷新」，没有后台服务了。
// 面板数据是插件加载时写的一份快照；点刷新 = 改一次 options（refreshAt）→ 宿主重载插件
// → 重新生成 page/data.js → 页面整页重载拿新快照。沙盒页自己连不了网，只能这么刷。
//
// 刷新会重新问各 provider 上游要一次额度（Trae / Qoder / MiniMax 也一样），
// 不是只重画 WorkBuddy；所以要等新快照落地再重载页面。
;(async () => {
  if (typeof document === 'undefined') return
  const mp = globalThis.novadesk
  let opts = {}
  try {
    if (mp?.ready) await mp.ready
    if (mp?.options?.get) opts = (await mp.options.get()) || {}
  } catch {}

  const V = globalThis.ALLKIT || {}
  const generated = V.generatedAt ? new Date(V.generatedAt).toLocaleString('zh-CN', { hour12: false }) : '—'

  // 快照生成时间（毫秒）；读不到就是 0。
  const genMs = () => Date.parse(globalThis.ALLKIT?.generatedAt || '') || 0

  const host = document.querySelector('header.top') || document.body.firstElementChild
  if (!host) return

  const bar = document.createElement('section')
  bar.id = 'allkit-servicebar'
  bar.className = 'svc'
  bar.innerHTML = `
    <div class="svc-text">快照时间：<b data-gen>${escapeHtml(generated)}</b>
      <span class="svc-hint">页面只读快照；刷新会重新拉各 provider 的实时额度</span></div>
    <button data-refresh class="btn svc-btn"><span class="spin" data-spin hidden></span><span data-label>刷新</span></button>`
  host.insertAdjacentElement('afterend', bar)
  const genEl = bar.querySelector('[data-gen]')
  const btn = bar.querySelector('[data-refresh]')
  const spin = bar.querySelector('[data-spin]')
  const label = bar.querySelector('[data-label]')
  const setBusy = (busy) => {
    if (spin) spin.hidden = !busy
    if (label) label.textContent = busy ? '刷新中…' : '刷新'
    if (btn) btn.disabled = busy
  }

  // 宿主重载插件会让这个页面重新加载一次，轮询循环会跟着断掉。
  // 所以「等新快照」这件事不能只写在点击回调里：每次页面启动都要看
  // refreshAt 对应的快照有没有落地，没落地就接着等。
  const pendingAt = Number(opts?.refreshAt) || 0

  // 同一个 refreshAt 只等一次。等不到就重载页面，若不记账会变成
  // 「重载 → 再等 → 再重载」的死循环，所以把等过的 refreshAt 记在会话存储里。
  const WAIT_KEY = 'allkit-refresh-wait'
  const waitKey = () => {
    try { return sessionStorage.getItem(WAIT_KEY) || '' } catch { return '' }
  }
  const markWait = (v) => {
    try { sessionStorage.setItem(WAIT_KEY, String(v)) } catch {}
  }

  btn?.addEventListener('click', async () => {
    setBusy(true)
    try {
      if (genEl) genEl.textContent = '刷新中…（重载插件并重生成快照）'
      if (!mp?.options?.set) {
        try { location.reload() } catch {}
        return
      }
      const cur = (await mp.options.get?.()) || opts || {}
      const stamp = Date.now()
      markWait(stamp)
      await mp.options.set({ ...cur, refreshAt: stamp })
      // 插件重载后新快照的 generatedAt 会晚于 stamp；等到就整页重载。
      await waitForSnapshot(stamp)
      try { location.reload() } catch {}
    } catch (e) {
      setBusy(false)
      if (genEl) genEl.textContent = '刷新失败：' + (e?.message ?? e)
    }
  })

  /**
   * 等一次快照生成（生成时间晚于 stamp）。
   * 页面沙盒里 connect-src 是 'none'，fetch 不通；但 script-src 允许同源脚本，
   * 所以用「再加载一次 data.js」来探新快照——它会重新覆盖 globalThis.ALLKIT。
   * 超时返回 false，调用方照常重载页面，至少让「快照时间」是新的。
   */
  async function waitForSnapshot(stamp, deadlineMs = 45000) {
    const deadline = Date.now() + deadlineMs
    for (;;) {
      await sleep(1200)
      const fresh = await probeSnapshot()
      if (fresh && fresh >= stamp) return true
      if (Date.now() > deadline) return false
    }
  }

  function probeSnapshot() {
    return new Promise((resolve) => {
      const s = document.createElement('script')
      s.src = `data.js?probe=${Date.now()}`
      s.onload = () => resolve(genMs())
      s.onerror = () => resolve(0)
      document.head.appendChild(s)
    })
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  // 刷新已被点过、但这次页面加载时快照还没落地（宿主重载把页面换掉了）：
  // 接着等，等到了再重载一次，页面才会显示新数值。
  if (pendingAt && genMs() < pendingAt && waitKey() !== String(pendingAt)) {
    markWait(pendingAt)
    setBusy(true)
    if (genEl) genEl.textContent = '刷新中…（等新快照）'
    waitForSnapshot(pendingAt).then(() => {
      try { location.reload() } catch {}
    })
  } else if (genMs() >= pendingAt && pendingAt) {
    // 快照已经比 refreshAt 新，这轮刷新完成了，把记账清掉。
    markWait('')
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  }
})()
