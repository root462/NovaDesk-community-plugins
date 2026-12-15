'use strict'

function mountVaneWebDAV(panel, { request, refresh, readback, hasDraft, writable }) {
  const find = selector => panel.querySelector(selector)
  const action = name => find(`[data-sync-action="${name}"]`)
  const form = find('form')
  const { davUrl: server, davAccount: account, davPassword: password, davPhrase: phrase } = form.elements
  const interval = find('[name="davInterval"]'), mode = find('[name="davMode"]')
  const both = mode.querySelector('[value="both"]')
  const scheduleMode = status => status.minutes ? status.mode === 'both' ? 'both' : 'receive' : 'off'
  const currentPolicy = () => ({ minutes: mode.value === 'off' ? 0 : Number(interval.value),
    mode: mode.value === 'receive' ? last?.mode === 'follow' ? 'follow' : 'receive' : mode.value === 'both' ? 'both' : last?.mode || 'both' })
  const connection = find('.vane-sync-connection')
  const test = form.querySelector('[type="submit"]')
  const review = find('[data-sync-review]'), title = review.querySelector('h4')
  const radios = find('[data-sync-directions]')
  const choices = [...radios.querySelectorAll('input')]
  const confirm = action('confirm')
  const times = new Intl.DateTimeFormat(undefined, {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
  const fileTimes = new Intl.DateTimeFormat(undefined, {dateStyle:'short',timeStyle:'short'})
  const results = { push:'已上传本机配置', pull:'已恢复远端配置', equal:'已一致', undo:'已还原本机配置' }
  const periods = { '1':'近 1 小时', '6':'近 6 小时', '24':'近 24 小时', '7d':'近 7 天', '30d':'近 30 天', today:'今天', yesterday:'昨天', all:'全部' }
  const presets = {default:'回澜','builtin-reflection':'流岚','builtin-wave':'霞纹','builtin-halo':'月晕','builtin-stars':'星空'}
  let last, polling, reviewAction = 'now', pending = null, busy = false, dirty = false, session = 0

  function feedback(text, error = false, retry = false) {
    const message = find('[data-sync-message]')
    message.textContent = text
    message.dataset.error = String(error)
    action('readback').hidden = !retry
  }
  const selected = () => choices.find(choice => choice.checked)?.value
  function syncConfirm() {
    const direction = selected()
    confirm.disabled = busy || !!last?.running || !direction
    const explanation = find('[data-sync-explanation]')
    const risk = last?.pending?.manual && direction === 'push' ? ' 两台设备同时上传时可能互相覆盖。请固定由一台设备上传。' : ''
    explanation.textContent = `${explanation.dataset.summary || ''}${risk}`
    find('[data-sync-draft]').hidden = direction !== 'pull' || !hasDraft()
  }
  function describe(value, changed, time, local, isDefault = false) {
    if (!value) return '暂无配置快照'
    const details = Object.entries(value.displays).map(([scope, item]) => {
      const {profileId,revision} = item.active
      return `${scope === 'embedded' ? '内嵌' : '副屏'} · ${periods[item.window] || item.window} · 每侧 ${item.limit} 个 · ${presets[profileId] || `自定义 v${revision}`}`
    })
    const condition = isDefault ? '仅默认设置' : changed === null ? '尚无共同同步版本' : changed ? '自上次同步后已修改' : '自上次同步后无修改'
    const stamp = time ? fileTimes.format(time) : '未知'
    return `${condition}\n${local ? '配置更新' : '服务器文件更新'} · ${stamp}\n${value.icons} 张图标 · ${value.bindings} 条绑定 · ${value.revisions} 个外观修订\n${details.join('\n')}`
  }
  const connectionError = find('[data-connect-error]')
  let resultKey = ''
  function showResult({ last: recent, backgroundFailure, undo }) {
    const key = JSON.stringify([recent, backgroundFailure, undo])
    if (resultKey === key) return
    resultKey = key
    const details = find('[data-sync-result]')
    const rows = []
    if (backgroundFailure) rows.push(`${fileTimes.format(backgroundFailure.at)} · 后台同步失败。${backgroundFailure.message} 可用「立即同步」重试。`)
    if (recent) {
      rows.push(`${fileTimes.format(recent.at)} · ${results[recent.result]}`)
      const snapshot = recent.snapshot
      if (snapshot) rows.push(`${snapshot.icons} 张图标 · ${snapshot.bindings} 条绑定 · ${snapshot.revisions} 个外观修订`)
      if (recent.archived) rows.push('上传前的远端快照已在本机留档。')
    }
    if (undo) rows.push('保留了恢复前的本机快照，可选择「还原同步前配置」。')
    if (rows.length) vaneFeedback.result(details, '最近同步详情', rows)
    else details.hidden = true
  }
  function draw(status) {
    showResult(status)
    last = status
    const { enabled, running, configured, last: recent, next, pending: plan } = status
    const badge = find('[data-sync-connection]')
    badge.textContent = running ? '同步中…' : enabled ? '已连接' : configured ? '已断开' : '未连接'
    badge.dataset.connected = String(enabled)
    const disabled = busy || running || !writable
    test.disabled = disabled
    for (const field of [server, account, password, phrase]) field.disabled = disabled
    test.textContent = busy && connection.open ? '处理中…' : configured && !enabled ? '重新连接' : '测试连接'
    both.hidden = both.disabled = !status.autoBoth && !(status.mode === 'both' && status.minutes && status.canSchedule)
    if (enabled && !dirty) {
      mode.value = scheduleMode(status)
      if (status.minutes) interval.value = String(status.minutes)
    }
    const automatic = mode.value !== 'off'
    mode.disabled = interval.disabled = disabled || !!plan
    find('[data-sync-interval]').hidden = !automatic
    find('[data-sync-next-row]').hidden = !automatic || !enabled
    find('[data-sync-capability]').textContent = status.capabilityNote || ''
    find('[data-sync-mode-note]').textContent = mode.value === 'receive'
      ? status.waiting ? '正在等待服务器上的首份备份，届时会自动接收。' : '按间隔接收服务器更新，覆盖前会保留本机副本。'
      : mode.value === 'both' ? '按间隔同步两端更新，两端都有改动时由你确认。' : '需要时可用「立即同步」。'
    syncVaneSelects(panel)
    for (const name of ['now','restore']) action(name).disabled = disabled || !enabled || dirty
    action('pause').hidden = !enabled
    action('pause').disabled = disabled
    action('undo').hidden = !status.undo || !!plan
    action('undo').disabled = disabled
    action('readback').disabled = disabled || !!plan
    action('restore').hidden = !!plan
    action('cancel').disabled = disabled
    action('now').textContent = running ? '同步中…' : '立即同步'
    find('[data-sync-primary]').hidden = !!plan
    review.hidden = !plan
    find('[data-sync-recent]').textContent = recent ? `${times.format(recent.at)} · ${results[recent.result]}` : '尚未同步'
    find('[data-sync-next]').textContent = plan ? '等待确认' : next ? times.format(next) : '—'
    if (!plan) { pending = null; return }
    if (pending !== plan.token) {
      pending = plan.token
      const choose = plan.directions.length > 1, pull = plan.directions[0] === 'pull'
      title.textContent = !plan.restore && plan.conflict && choose ? '两端都有修改' : choose ? '选择首次同步方向' : pull ? '恢复远端配置' : '上传本机配置'
      const reason = plan.restore ? '' : plan.localDefault && pull ? '本机只有默认设置。' : !choose && plan.localChanged === false && plan.remoteChanged ? '只有服务器有更新。' : !choose && plan.localChanged && plan.remoteChanged === false ? '只有本机有更新。' : ''
      find('[data-sync-explanation]').dataset.summary = reason + (choose ? '选择要保留的一端，执行前会保留即将被替换的快照。' : pull ? '将使用远端快照恢复本机，执行前会保留当前配置。' : plan.remote ? '将上传本机快照，执行前会保留远端旧快照。' : '远端目录没有 Vane 快照，确认后将创建快照。')
      find('[data-sync-local]').textContent = describe(plan.local, plan.localChanged, plan.localTime, true, plan.localDefault)
      find('[data-sync-remote]').textContent = describe(plan.remote, plan.remoteChanged, plan.remoteTime, false)
      find('[data-sync-changes]').textContent = `影响范围 · ${plan.changes.join('、')}`
      radios.hidden = !choose
      for (const choice of choices) choice.checked = !choose && choice.value === plan.directions[0]
    }
    syncConfirm()
  }
  function loadFields(status) {
    dirty = false
    interval.value = String(status.minutes || 15)
    mode.value = scheduleMode(status)
    server.value = status.url
    account.value = status.account
    password.value = phrase.value = ''
    password.placeholder = status.passwordSaved ? '已保存 · 输入新值可替换' : 'WebDAV 应用密码'
    phrase.placeholder = status.phraseSaved ? '已保存 · 输入新值可替换' : '用于加密同步快照'
    connection.open = !status.enabled
  }
  async function poll(opening = false) {
    if (busy || panel.getClientRects().length === 0) return
    const token = session
    try {
      const status = await request()
      if (token !== session || busy) return
      if (opening && !dirty) loadFields(status)
      draw(status)
      if (status.running || !action('readback').hidden) return
      const update = await refresh(status.generation)
      if (token !== session || busy) return
      if (update) feedback(`磁盘上的配置已更新。${update}`, false, true)
    } catch (error) { if (opening && token === session) feedback(error.message, true) }
  }
  function readbackComplete() { feedback(''); vaneFeedback.show('已读取保存的设置。') }
  async function send(command, payload) {
    if (busy || !writable) return
    const token = session
    const current = () => token === session && panel.getClientRects().length > 0
    busy = true
    if (command === 'now' || command === 'restore') reviewAction = command
    if (last) draw(last)
    connectionError.textContent = ''
    feedback('')
    try {
      if (command === 'readback') {
        if (await readback() && current()) readbackComplete()
        return
      }
      const result = await request(command, payload)
      if (!current()) return
      if (command === 'connect' || command === 'pause') loadFields(result.status)
      draw(result.status)
      if (result.preview) { review.scrollIntoView({block:'nearest'}); title.focus({preventScroll:true}); return }
      if (command === 'cancel') return
      if (result.empty) { feedback('本机只有默认设置，服务器也没有 Vane 快照。请先在配置完整的设备上传。'); return }
      const success = command === 'connect' ? '连接成功。' : command === 'pause' ? '已断开连接。服务器备份继续保留。'
        : command === 'policy' ? '自动同步设置已保存。' : command === 'undo' ? '已还原本机配置，同步已停用。'
        : result.direction === 'pull' ? '已从服务器恢复到本机。' : result.direction === 'push' ? '已上传本机配置。' : '本机与远端一致。'
      if (result.direction === 'pull' || command === 'undo' || result.unchanged) {
        try {
          const update = await refresh(result.status.generation)
          if (!current()) return
          if (update) { feedback(success + update, false, true); return }
        } catch {
          if (current()) feedback(`${success}页面暂时无法读回，可重试读取。`, true, true)
          return
        }
      }
      vaneFeedback.show(success)
    } catch (error) {
      if (!current()) return
      if (command === 'connect') { connection.open = true; connectionError.textContent = error.message }
      else if (command === 'readback') feedback('页面暂时无法读回，可重试读取。', true, true)
      else feedback(error.message, true)
      // Reconcile expired plans without overwriting the submitted fields or failure.
      try { const status = await request(); if (current()) draw(status) } catch {}
    } finally {
      busy = false
      if (current() && last) {
        draw(last)
        if (command === 'cancel') action(reviewAction).focus()
      } else if (panel.getClientRects().length) void poll(true)
    }
  }
  form.addEventListener('input', () => { dirty = true; connectionError.textContent = ''; if (last) draw(last) })
  function connect(event) {
    event.preventDefault()
    if (!form.reportValidity()) return
    void send('connect', { url: server.value, account: account.value, password: password.value, phrase: phrase.value, ...currentPolicy() })
  }
  // Sandboxed NovaDesk frames allow scripts but can block native form submission.
  test.addEventListener('click', connect)
  form.addEventListener('submit', connect)
  for (const field of [interval,mode]) field.addEventListener('change', () => {
    if (last?.enabled && !dirty) void send('policy', currentPolicy())
    else if (last) draw(last)
  })
  radios.addEventListener('change', syncConfirm)
  panel.addEventListener('click', event => {
    const command = event.target.closest('[data-sync-action]')?.dataset.syncAction
    if (!command) return
    void send(command, command === 'confirm' ? { token: pending, direction: selected() } : {})
  })
  draw({minutes:0,mode:'both'})
  return {
    readbackComplete,
    async open() {
      clearInterval(polling)
      const token = ++session
      // Activate after the tab becomes visible.
      await Promise.resolve()
      if (token !== session) return
      await poll(true)
      if (token === session) polling = setInterval(poll, 3000)
    },
    stop() { session++; clearInterval(polling); dirty = false; password.value = phrase.value = '' },
  }
}
