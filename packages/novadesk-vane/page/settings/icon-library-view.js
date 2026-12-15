'use strict'

// The library holds artwork. A node binding refers to it by its stable key.
function mountVaneIconLibrary(host, options) {
  const roleNames = { agent: 'Agent', provider: '供应商' }
  const roleLabel = role => roleNames[role] + (role === 'agent' ? ' ' : '')
  const filterNames = { all: '全部', common: '通用', custom: '自定义' }
  const roleEntries = { agent: new Map(), provider: new Map() }
  const generic = { agent: ['terminal', 'shared', 'unknown', 'cube'], provider: ['gateway', 'local', 'cube', 'unknown'] }
  // One built-in entry per provider artwork. Relay identity belongs to the user's library.
  const providerProducts = ['codex', 'agy-cli', 'google', 'openai', 'anthropic', 'deepseek', 'qwen', 'moonshot', 'mistral', 'minimax', 'xai', 'zai', 'zhipu', 'stepfun', 'baidu-qianfan', 'longcat', 'nvidia', 'azure', 'bedrock', 'google-vertex', 'huaweicloud', 'tencent-cloud', 'volcengine', 'lmstudio', 'ollama', 'omlx', 'remote-novadesk']
  const builtin = Object.fromEntries(Object.keys(roleNames).map(role => {
    const available = role === 'provider' ? providerProducts.map(id => iconsByKey.get(`provider:${id}`)).filter(Boolean) : findNodeIcons(role, '')
    // Put connected Agents with artwork within reach of the first screen.
    if (role === 'agent') {
      const connected = new Set(options.endpoints.agent.filter(node => node.status === 'observed').map(node => node.id))
      available.sort((a, b) => Number(connected.has(b.id)) - Number(connected.has(a.id)) || Number(!!b.file) - Number(!!a.file))
    }
    return [role, [...generic[role].map(id => iconsByKey.get(`generic:${id}`)), ...available]]
  }))
  const el = (tag, cls, text) => {
    const item = document.createElement(tag)
    if (cls) item.className = cls
    if (text != null) item.textContent = text
    return item
  }
  const titleOf = entry => entry.name || entry.id
  const sourceName = choice => choice?.mode === 'local' ? (options.localIcons[role].has(choice.value) ? '自定义' : '缺少图片') : choice?.mode === 'url' ? '图片地址' : choice?.mode === 'library' ? (options.retired(choice.value) ? '需重新绑定' : '通用') : role === 'provider' ? '默认' : '自动匹配'
  const fits = (query, ...values) => values.some(value => String(value || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const button = (text, cls) => { const b = el('button', cls, text); b.type = 'button'; return b }
  const thumb = (src, cls) => { const image = el('img', cls); image.alt = ''; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer'; image.src = src; return image }
  const glyph = entry => entry.src || glyphSrc(iconFile(entry))
  const filterButtons = Object.entries(filterNames).map(([id, name]) => `<button type="button" data-asset-filter="${id}" aria-pressed="${id === 'all'}">${name}</button>`).join('')
  const searchMarkup = (label, placeholder) => `<label class="vil-search"><svg aria-hidden="true" viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m12.5 12.5 4 4"/></svg><input type="search" aria-label="${label}" placeholder="${placeholder}" autocomplete="off"></label>`
  let role = 'agent', view = 'library', filter = 'all', assetKey, targetKey, selectedChoice, currentColor
  let pickerFilter, restoreFocus, viewSession = 0

  host.innerHTML = `<nav class="vil-pages" role="tablist" aria-label="节点图标管理"><button type="button" data-lib-view="library" aria-pressed="true">图标库</button><button type="button" data-lib-view="bindings" aria-pressed="false">节点绑定</button><button type="button" data-lib-view="bulk" aria-pressed="false">批量配置</button></nav>
    <div class="vil-layout"><nav class="vil-rail" aria-label="节点角色"><div class="vil-role-list">
      <button type="button" data-lib-role="agent">${icon('system')}<span>Agent</span></button><button type="button" data-lib-role="provider">${icon('layers')}<span>供应商</span></button></div>
      <button type="button" class="vil-portability" data-lib-sync>${icon('branch')}<span>备份与同步</span></button></nav>
    <section class="vil-main" aria-labelledby="vil-title"><header class="vil-titlebar"><div><h3 id="vil-title" tabindex="-1"></h3><p class="vil-inventory"></p></div><div class="vil-action-wrap"><button type="button" class="vil-primary" data-lib-import aria-expanded="false"></button>
      <div class="vil-import-menu" hidden><button type="button" data-lib-io="single">单个图标</button><button type="button" data-lib-io="folder">文件夹批量导入</button></div></div></header>
      <div class="vil-tools"><div class="vil-filters" role="group" aria-label="图标来源筛选">${filterButtons}</div>${searchMarkup('搜索图库或节点', '搜索图标')}</div>
      <div class="vil-scroll" tabindex="0" role="region" aria-label="图标列表"></div><div class="vil-results">
        <div data-reset-bindings hidden>${options.resetOption}</div>
        <div data-import-feedback><p class="vane-icon-io-status ui-notification-inline" role="status"></p>
          <details class="vane-notification-result" data-icons-result hidden><summary></summary><ul></ul></details>
        </div></div></section></div><section id="vil-bulk" hidden>
      <h3>通过 NovaDesk CLI 配置图标</h3>
      <p>复制给 Agent，说明要改哪些节点，可附图片或路径。</p>
      <div class="vil-prompt-box"><p data-agent-prompt>${vaneCli.prompt}</p>
      <button type="button" class="vil-primary" data-copy-prompt>复制提示词</button><p class="ui-notification-inline" role="status"></p></div></section>`
  const tabs = [...host.querySelectorAll('[data-lib-view]')]
  const layout = host.querySelector('.vil-layout')
  layout.id = 'vil-catalog'; layout.setAttribute('role', 'tabpanel')
  const bulkPanel = host.querySelector('#vil-bulk')
  const prompt = bulkPanel.querySelector('[data-agent-prompt]')
  bulkPanel.querySelector('[data-copy-prompt]').onclick = async () => {
    const status = bulkPanel.querySelector('[role=status]')
    const session = viewSession
    status.textContent = ''
    try {
      await navigator.clipboard.writeText(prompt.textContent)
      if (session === viewSession) options.say('提示词已复制。')
    } catch {
      if (session !== viewSession) return
      const range = document.createRange(); range.selectNodeContents(prompt)
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
      if (vaneFeedback.copySelection()) options.say('提示词已复制。')
      else status.textContent = '复制失败。已选中提示词，可手动复制。'
    }
  }
  bulkPanel.setAttribute('role', 'tabpanel'); bulkPanel.setAttribute('aria-labelledby', 'vil-tab-bulk')
  for (const tab of tabs) {
    tab.id = `vil-tab-${tab.dataset.libView}`
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', tab.dataset.libView === 'bulk' ? bulkPanel.id : layout.id)
    tab.removeAttribute('aria-pressed')
  }
  host.querySelector('.vil-pages').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const index = tabs.indexOf(event.target)
    if (index < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
    tabs[next].click(); tabs[next].focus()
  })
  const surface = host.querySelector('.vil-scroll'), search = host.querySelector('input'), menu = host.querySelector('.vil-import-menu'), action = host.querySelector('[data-lib-import]')
  const picker = el('dialog', 'vil-dialog vil-picker')
  picker.setAttribute('aria-labelledby', 'vil-picker-title')
  picker.innerHTML = `<header class="vil-modal-head"><div><span class="vil-context"></span><h3 id="vil-picker-title" tabindex="-1">选择图标</h3></div><button type="button" class="vil-dismiss" aria-label="关闭选择器">${icon('close')}</button></header>
    <div class="vil-tools"><div class="vil-filters" role="group" aria-label="选择器来源筛选">${filterButtons}</div>${searchMarkup('搜索可选图标', '搜索图标')}</div>
    <p class="vil-missing-note" hidden></p>
    <div class="vil-pick-list" tabindex="0" role="region" aria-label="可选图标"></div>
    <details class="vil-extra"><summary>图片地址与节点配色</summary><div class="vil-extra-fields"><label>HTTPS 图片地址<input type="url" placeholder="https://…" autocomplete="off" spellcheck="false"></label><div><label>节点配色<input type="color"></label><button type="button" data-color-auto>跟随图标</button></div><p class="ui-notification-inline" role="status"></p></div></details>
    <footer class="vil-modal-foot"><span class="vil-color-preview" aria-label="节点配色预览"><img alt=""></span><button type="button" class="vil-quiet" data-use-auto>自动匹配</button><button type="button" class="vane-apply" data-use-icon>应用到节点</button></footer>`
  const details = el('dialog', 'vil-dialog vil-detail')
  details.setAttribute('aria-labelledby', 'vil-asset-title')
  details.innerHTML = `<header class="vil-modal-head"><div><span class="vil-context"></span><h3 id="vil-asset-title">图标详情</h3></div><button type="button" class="vil-dismiss" aria-label="关闭图标详情">${icon('close')}</button></header>
    <div class="vil-detail-body"><div class="vil-detail-identity"><span class="vil-art"></span><div><label class="vil-name-field">图标名称<input type="text" maxlength="100" autocomplete="off"></label><strong class="vil-read-name"></strong><small class="vil-asset-id"></small></div></div>
    <h4>使用此图标的节点</h4><div class="vil-uses"></div><div class="vil-detail-assign"></div><p class="vil-delete-message" role="status"></p></div>
    <footer class="vil-modal-foot"><button type="button" class="vil-danger" data-remove-icon>移除图标</button><button type="button" class="vane-apply" data-save-name>保存</button></footer>`
  options.dialog.append(picker, details)
  const pickList = picker.querySelector('.vil-pick-list'), pickQuery = picker.querySelector('input[type=search]'), urlInput = picker.querySelector('input[type=url]'), colorInput = picker.querySelector('input[type=color]')
  const extra = picker.querySelector('.vil-extra'), urlHint = extra.querySelector('p')
  const nameField = details.querySelector('.vil-name-field input'), removeButton = details.querySelector('[data-remove-icon]')
  const own = () => [...options.localIcons[role].values()].filter(entry => entry.role === role)
  const bindingsFor = entry => [...roleEntries[role]].filter(([key]) => {
    const choice = options.binding(key)
    return ['local', 'library'].includes(choice?.mode) && choice.value === entry.key
  })
  function setMenu(open) { menu.hidden = !open; action.setAttribute('aria-expanded', String(open)) }
  function activeFilters(container, value) { for (const b of container.querySelectorAll('[data-asset-filter]')) b.setAttribute('aria-pressed', String(b.dataset.assetFilter === value)) }
  function assetSection(label, entries, container, pick, selected) {
    if (!entries.length) return
    const section = el('section', 'vil-group'), head = el('h4', '', label), grid = el('div', 'vil-asset-grid')
    head.append(el('span', 'vil-group-count', String(entries.length)))
    for (const entry of entries) {
      const b = button('', 'vil-asset'), face = el('span', 'vil-art'), name = el('span', 'vil-asset-name', titleOf(entry))
      b.dataset.assetKey = entry.key
      b.title = entry.sourcePath || titleOf(entry)
      if (pick) b.setAttribute('aria-pressed', String(entry.key === selected))
      face.append(thumb(glyph(entry)))
      b.append(face, name)
      grid.append(b)
    }
    section.append(head, grid)
    container.append(section)
  }
  function drawAssets(container, source, term, picking) {
    const custom = own(), built = builtin[role]
    const matches = entry => fits(term, entry.name, entry.id, entry.key, entry.sourcePath, ...(entry.aliases || []))
    const selected = selectedChoice?.value || (selectedChoice === null && targetKey ? options.automatic[targetKey].key : '')
    container.replaceChildren()
    if (source !== 'common') assetSection('自定义', custom.filter(matches), container, picking, selected)
    if (source !== 'custom') assetSection('通用', built.filter(matches), container, picking, selected)
    if (!container.childElementCount) {
      const empty = el('div', 'vil-empty')
      empty.append(el('strong', '', term ? '没有匹配的图标' : `还没有${roleLabel(role)}自定义图标`), el('span', '', term ? '试试其他名称或 ID。' : (picking ? '可在图标库中导入图片。' : '可导入单个图片或整个文件夹。')))
      if (!term && !picking) {
        const add = button('导入图标', 'vil-inline-action'); add.onclick = () => { setMenu(true); menu.querySelector('button').focus() }; empty.append(add)
      }
      container.append(empty)
    }
  }
  function drawBindings() {
    const rows = el('div', 'vil-bind-list')
    for (const [key, entry] of roleEntries[role]) {
      const choice = options.binding(key), custom = choice?.mode === 'local' || choice?.mode === 'url'
      if ((filter === 'custom' && !custom) || (filter === 'common' && custom) || !fits(search.value, entry.name, entry.id, entry.supplierName, ...(entry.aliases || []))) continue
      const b = button('', 'vil-bind-row'), copy = el('span', 'vil-bind-copy'), from = el('span', 'vil-binding-type', sourceName(choice))
      b.dataset.bindKey = key
      const status = options.statuses[entry.status] || (role === 'agent' ? options.statuses.unobserved : '')
      copy.append(el('strong', '', entry.name), el('small', '', entry.id))
      if (status) copy.append(el('small', 'vil-node-status', status))
      const asset = choice?.mode === 'local' ? options.localIcons[role].get(choice.value) : choice?.mode === 'library' && !options.retired(choice.value) && iconsByKey.get(choice.value)
      const identity = el('span', 'vil-binding-identity')
      let assigned = asset ? titleOf(asset) : choice?.mode === 'local' ? choice.value.slice(6) : titleOf(options.automatic[key])
      if (choice?.mode === 'url') { try { assigned = new URL(choice.value).hostname } catch { assigned = choice.value } }
      identity.append(el('span', '', assigned), from)
      identity.title = choice?.value || options.automatic[key].key
      b.append(thumb(options.image(key)), copy, identity)
      const arrow = el('span', 'vil-row-arrow'); arrow.innerHTML = icon('chevron'); b.append(arrow)
      rows.append(b)
    }
    surface.replaceChildren(rows.childElementCount ? rows : el('p', 'vil-empty', '没有符合条件的节点。'))
  }
  function refresh() {
    for (const kind of Object.keys(roleEntries)) {
      roleEntries[kind] = new Map(options.endpoints[kind].map(entry => [`${kind}:${entry.id}`, entry]))
    }
    const isLibrary = view === 'library'
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', String(tab.dataset.libView === view))
      tab.tabIndex = tab.dataset.libView === view ? 0 : -1
    }
    if (view !== 'bulk') layout.setAttribute('aria-labelledby', `vil-tab-${view}`)
    host.querySelector('.vil-layout').hidden = view === 'bulk'
    host.querySelector('#vil-bulk').hidden = view !== 'bulk'
    if (view === 'bulk') return
    for (const b of host.querySelectorAll('[data-lib-role]')) b.setAttribute('aria-pressed', String(b.dataset.libRole === role))
    host.querySelector('#vil-title').textContent = `${roleLabel(role)}${isLibrary ? '图标' : '节点'}`
    const bindings = [...roleEntries[role].keys()].filter(key => options.binding(key)).length
    host.querySelector('.vil-inventory').textContent = isLibrary ? `共 ${own().length + builtin[role].length} 个图标` : `${roleEntries[role].size} 个节点 · ${bindings} 项手动绑定`
    search.placeholder = isLibrary ? '搜索图标' : '搜索节点或 ID'
    host.querySelector('[data-reset-bindings]').hidden = isLibrary
    host.querySelector('[data-import-feedback]').hidden = !isLibrary
    action.hidden = !isLibrary
    action.innerHTML = `${icon('import')}<span>导入图标</span>`
    activeFilters(host, filter)
    if (isLibrary) drawAssets(surface, filter, search.value, false)
    else drawBindings()
  }
  function focusAfterClose() {
    if (!picker.open && !details.open && options.dialog.open && restoreFocus) {
      const target = host.querySelector(restoreFocus) || action
      target.focus({ preventScroll: true })
    }
  }
  function modalEvents(dlg) {
    dlg.querySelector('.vil-dismiss').onclick = () => dlg.close()
    dlg.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); dlg.close() })
    dlg.addEventListener('click', event => { if (event.target === dlg) { const r = dlg.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dlg.close() } })
    dlg.addEventListener('close', focusAfterClose)
  }
  modalEvents(picker); modalEvents(details)
  function show(nextRole = role, nextView = view) {
    ++viewSession
    bulkPanel.querySelector('[role=status]').textContent = ''
    role = nextRole; view = nextView; filter = 'all'; search.value = ''; setMenu(false)
    surface.scrollTop = 0
    host.querySelector('.vane-icon-io-status').textContent = ''
    refresh()
  }
  function paintPicker() {
    activeFilters(picker, pickerFilter)
    drawAssets(pickList, pickerFilter, pickQuery.value, true)
  }
  function previewColor() {
    const color = currentColor || options.defaultColor(targetKey, selectedChoice)
    colorInput.value = color
    const preview = picker.querySelector('.vil-color-preview')
    preview.style.setProperty('--preview-color', color)
    const image = preview.querySelector('img')
    const source = options.previewImage(targetKey, selectedChoice)
    if (image.getAttribute('src') !== source) image.src = source
  }
  let pickGeneration = 0, pendingUrl
  function sampleUrl(url) {
    if (pendingUrl?.url !== url) pendingUrl = { url, color: options.sampleUrl(url) }
    return pendingUrl.color
  }
  function pick(key, preferred) {
    pickGeneration++
    pendingUrl = null
    targetKey = key
    role = key.slice(0, key.indexOf(':'))
    picker.querySelector('[data-use-auto]').textContent = role === 'provider' ? '使用默认图标' : '自动匹配'
    const endpoint = roleEntries[role].get(key)
    if (!endpoint) return
    selectedChoice = preferred || options.binding(key) || null
    currentColor = options.color(key) || ''
    previewColor()
    picker.querySelector('[data-color-auto]').disabled = !currentColor
    urlInput.value = selectedChoice?.mode === 'url' ? selectedChoice.value : ''
    urlInput.removeAttribute('aria-invalid'); urlHint.textContent = ''; extra.open = !!urlInput.value
    const missing = picker.querySelector('.vil-missing-note')
    const removed = selectedChoice?.mode === 'library' && options.retired(selectedChoice.value)
    const unavailable = selectedChoice?.mode === 'local' && !options.localIcons[role].has(selectedChoice.value)
    missing.textContent = removed ? '原内置图标已移除，当前使用默认图标。可在此重新绑定。' : unavailable ? '此设备缺少已绑定的图片。可从完整备份恢复，或重新选图。' : ''
    missing.hidden = !missing.textContent
    pickerFilter = 'all'; pickQuery.value = ''; pickList.scrollTop = 0
    picker.querySelector('.vil-context').textContent = `${roleNames[role]} / ${endpoint.name}`
    restoreFocus = `[data-bind-key="${CSS.escape(key)}"]`
    paintPicker(); picker.showModal(); picker.querySelector('h3').focus({ preventScroll: true })
  }
  function pickEntry(key) {
    selectedChoice = { mode: options.localIcons[role].has(key) ? 'local' : 'library', value: key }
    urlInput.value = ''; urlInput.removeAttribute('aria-invalid'); urlHint.textContent = ''
    previewColor()
    for (const b of pickList.querySelectorAll('[data-asset-key]')) b.setAttribute('aria-pressed', String(b.dataset.assetKey === key))
  }
  picker.addEventListener('click', async event => {
    const b = event.target.closest('button'); if (!b) return
    if (b.dataset.assetFilter) { pickerFilter = b.dataset.assetFilter; paintPicker(); pickList.scrollTop = 0; return }
    if (b.dataset.assetKey) return pickEntry(b.dataset.assetKey)
    if (b.hasAttribute('data-use-auto')) {
      selectedChoice = null; urlInput.value = ''; urlInput.removeAttribute('aria-invalid'); urlHint.textContent = ''; pickerFilter = 'all'; pickQuery.value = ''; paintPicker(); previewColor(); return
    }
    if (b.hasAttribute('data-color-auto')) { currentColor = ''; previewColor(); b.disabled = true; return }
    if (b.hasAttribute('data-use-icon')) {
      const typed = urlInput.value.trim()
      if (typed) {
        let parsed
        try { parsed = new URL(typed) } catch { /* report invalid input inline */ }
        if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) { extra.open = true; urlInput.setAttribute('aria-invalid', 'true'); urlHint.textContent = '请输入不含用户名和密码的 HTTPS 图片地址。'; urlInput.focus(); return }
        b.disabled = true
        const generation = pickGeneration
        const urlColor = await sampleUrl(parsed.href)
        b.disabled = false
        if (!picker.open || generation !== pickGeneration || urlInput.value.trim() !== typed) return
        selectedChoice = { mode: 'url', value: parsed.href, urlColor }
      } else if (selectedChoice?.mode === 'url') selectedChoice = null
      options.applyChoice(targetKey, selectedChoice, currentColor)
      picker.close(); refresh(); options.say(`已更新 ${roleEntries[role].get(targetKey)?.name || targetKey.split(':').slice(1).join(':')} 的图标。`)
    }
  })
  pickQuery.oninput = () => { paintPicker(); pickList.scrollTop = 0 }
  urlInput.oninput = () => { urlInput.removeAttribute('aria-invalid'); urlHint.textContent = '' }
  urlInput.onchange = async () => {
    const typed = urlInput.value.trim(), generation = pickGeneration
    let parsed
    try { parsed = new URL(typed) } catch { return }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return
    const urlColor = await sampleUrl(parsed.href)
    if (!picker.open || generation !== pickGeneration || urlInput.value.trim() !== typed) return
    selectedChoice = { mode: 'url', value: parsed.href, urlColor }
    previewColor()
  }
  colorInput.oninput = () => { currentColor = colorInput.value; previewColor(); picker.querySelector('[data-color-auto]').disabled = false }
  function inspect(key) {
    assetKey = key
    const custom = options.localIcons[role].has(key), entry = options.localIcons[role].get(key) || iconsByKey.get(key)
    const used = bindingsFor(entry)
    details.querySelector('.vil-context').textContent = `${roleNames[role]} / ${custom ? '自定义' : '通用'}`
    details.querySelector('.vil-art').replaceChildren(thumb(glyph(entry)))
    nameField.parentElement.hidden = !custom; nameField.value = titleOf(entry)
    nameField.removeAttribute('aria-invalid')
    const name = details.querySelector('.vil-read-name'); name.hidden = custom; name.textContent = titleOf(entry)
    details.querySelector('.vil-asset-id').textContent = [custom ? entry.id : entry.key, entry.sourcePath].filter(Boolean).join(' · ')
    const uses = details.querySelector('.vil-uses')
    uses.replaceChildren(...used.map(([nodeKey, endpoint]) => {
      const b = button(endpoint.name, 'vil-link-chip')
      b.onclick = () => { details.close(); show(role, 'bindings'); pick(nodeKey) }; return b
    }))
    if (!used.length) uses.textContent = '暂无节点使用'
    const assign = details.querySelector('.vil-detail-assign')
    const targets = [...roleEntries[role]].map(([key, e]) => ({ ...e, key, status: e.status || 'unobserved' }))
    const chooser = mountVaneNodePicker(assign, { role, label: roleNames[role], entries: targets, eligible: 'all', statuses: options.statuses, sortOptions: { name: '名称升序' }, mode: 'single', getIcon: e => options.image(e.key), onChange(_, [nodeKey]) {
      details.close(); show(role, 'bindings'); pick(nodeKey, { mode: custom ? 'local' : 'library', value: key })
    } })
    chooser.update({ entries: targets, selected: [], tallies: new Map(), limit: 1 })
    assign.querySelector('.vane-node-picker-label').textContent = '绑定到节点'
    removeButton.hidden = !custom; removeButton.textContent = '移除图标'; removeButton.dataset.confirm = 'false'
    details.querySelector('.vil-delete-message').textContent = ''
    details.querySelector('footer').hidden = !custom
    restoreFocus = `[data-asset-key="${CSS.escape(key)}"]`
    details.showModal(); details.querySelector('.vil-dismiss').focus({ preventScroll: true })
  }
  removeButton.onclick = async () => {
    const used = bindingsFor(options.localIcons[role].get(assetKey))
    if (removeButton.dataset.confirm !== 'true') {
      details.querySelector('.vil-delete-message').textContent = used.length ? `移除后，${used.length} 个绑定节点将恢复自动图标。` : '此图标将从图库移除。'
      removeButton.dataset.confirm = 'true'; removeButton.textContent = '确认移除'; return
    }
    const key = assetKey
    try { await options.remove(role, key); if (!details.open || key !== assetKey) return; details.close(); refresh(); options.say('已移除图标。') }
    catch (error) { if (details.open && key === assetKey) details.querySelector('.vil-delete-message').textContent = error.message }
  }
  details.querySelector('[data-save-name]').onclick = async () => {
    const name = nameField.value.trim()
    if (!name) { nameField.setAttribute('aria-invalid', 'true'); details.querySelector('.vil-delete-message').textContent = '请输入图标名称。'; nameField.focus(); return }
    const key = assetKey
    try { await options.rename(role, key, name); if (!details.open || key !== assetKey) return; details.close(); refresh(); options.say('图标名称已保存。') }
    catch (error) { if (details.open && key === assetKey) details.querySelector('.vil-delete-message').textContent = error.message }
  }
  host.addEventListener('click', event => {
    const b = event.target.closest('button'); if (!b) return
    if (b.dataset.libView) return show(role, b.dataset.libView)
    if (b.dataset.libRole) return show(b.dataset.libRole, view)
    if (b.dataset.assetFilter) { filter = b.dataset.assetFilter; surface.scrollTop = 0; refresh(); return }
    if (b.dataset.assetKey) return inspect(b.dataset.assetKey)
    if (b.dataset.bindKey) return pick(b.dataset.bindKey)
    if (b.hasAttribute('data-lib-sync')) return options.sync()
    if (b.hasAttribute('data-lib-import')) {
      setMenu(menu.hidden); if (!menu.hidden) menu.firstElementChild.focus(); return
    }
    if (b.dataset.libIo) {
      setMenu(false)
      action.focus({ preventScroll: true })
      const session = ++viewSession
      options.open(b.dataset.libIo, role, () => session === viewSession)
    }
  })
  options.dialog.addEventListener('pointerdown', event => { if (!event.target.closest('.vil-action-wrap')) setMenu(false) })
  host.addEventListener('keydown', event => { if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); event.stopPropagation(); setMenu(false); action.focus() } })
  options.dialog.addEventListener('focusin', event => { if (event.target !== options.dialog && !menu.hidden && !event.target.closest('.vil-action-wrap')) setMenu(false) })
  search.oninput = () => { refresh(); surface.scrollTop = 0 }
  refresh()
  return { show, refresh, pick, editing: () => picker.open ? roleEntries[role].get(targetKey) : undefined, commonIcon: (role, key) => builtin[role]?.find(entry => entry.key === key), close() { ++viewSession; if (picker.open) picker.close(); if (details.open) details.close(); setMenu(false) } }
}
