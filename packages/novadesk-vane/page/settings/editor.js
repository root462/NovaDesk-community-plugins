'use strict'

mountVaneSettings()

function mountVaneSettings() {
  const endpointStatus = { observed: '已接入', enabled: '已启用', disabled: '已停用', unknown: '状态未知' }
  const endpoints = { agent: [], provider: [] }
  const automatic = Object.create(null)
  let draftIcons = {}, draftColors = {}
  let directoryState = 'loading', directoryRead, lastEndpoints = ''
  const directoryMessages = {
    loading: '正在读取供应商目录…',
    partial: '供应商目录暂不完整，已显示可读取和已观测的渠道。',
  }
  const roleFor = group => group === 'agent' ? 'client' : group
  function unpack(options) {
    const icons = {}, colors = {}
    for (const { role, id, source, value, color, urlColor } of options.overrides) {
      const key = `${role === 'client' ? 'agent' : role}:${id}`
      if (source) icons[key] = { mode: source, value, ...(urlColor !== undefined && { urlColor }) }
      if (color) colors[key] = color
    }
    return { ...options, period: options.window, icons, colors }
  }
  function pack(settings) {
    const { window, schemaVersion, overrides, ...fields } = vaneOptions.defaultOptions
    const values = Object.fromEntries(Object.keys(fields).map(key => [key, settings[key]]))
    const rows = [...new Set([...Object.keys(settings.icons), ...Object.keys(settings.colors)])].map(key => {
      const separator = key.indexOf(':')
      const role = roleFor(key.slice(0, separator)), id = key.slice(separator + 1)
      const icon = settings.icons[key], color = settings.colors[key]
      return { role, id, ...(icon && { source: icon.mode, value: icon.value, ...(icon.mode === 'url' && icon.urlColor !== undefined && { urlColor: icon.urlColor }) }), ...(color && { color }) }
    })
    return { ...values, schemaVersion, window: settings.period, overrides: rows }
  }
  const defaults = unpack(vaneOptions.defaultOptions)
  const maxNodePadding = 12
  const settingsTabs = ['general', 'appearance', 'nodes', 'icons', 'backup', 'about']
  const editScopes = {}
  const scopeNames = { embedded: '内嵌', standalone: '副屏' }
  const scopeChoices = (tab, label) => `<div class="vane-setting-choices vane-feature-scope" role="group" aria-label="${label}">${Object.entries(scopeNames).map(([key, name]) => `<label><input type="radio" name="${tab}Scope" value="${key}" data-scope-tab="${tab}"><span>${name}</span></label>`).join('')}</div>`
  const featureHeading = (tab, title) => `<header class="vane-feature-heading"><h3>${title}</h3>${scopeChoices(tab, title)}</header>`
  const scopeNotes = {
    icons: 'Agent 和供应商图库、图标绑定、图片地址和节点配色由内嵌与副屏共用。',
    backup: '备份和同步同时包含内嵌、副屏的设置及两端共用的外观和图库。',
  }
  const localIcons = { agent: new Map(), provider: new Map() }
  const defaultBackdrop = { enabled: true, light: '#dce7e9', dark: '#121b26' }
  let configuration, motionScale = 1, scope, ambient = 'standard', effectBrightness = 100
  const view = () => ({ themeMode: state.themeMode, motion: state.motion, period: state.period })
  let saved = unpack(preferences), before, activeTab = 'general'
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.id = 'vane-settings-button'
  trigger.className = 'icon-button'
  trigger.title = '设置'
  trigger.setAttribute('aria-label', '设置')
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m10 3-.6 2.4-2 .9-2.2-1.1-2 2 1.1 2.2-.9 2L1 12v2l2.4.6.9 2-1.1 2.2 2 2 2.2-1.1 2 .9L10 23h3l.6-2.4 2-.9 2.2 1.1 2-2-1.1-2.2.9-2L22 14v-2l-2.4-.6-.9-2 1.1-2.2-2-2-2.2 1.1-2-.9L13 3Z" transform="translate(1 0) scale(.92)"/><circle cx="12" cy="12" r="2.9"/></svg>'
  const standalone = $('open-standalone')
  const embedded = window.parent !== window
  const pageScope = embedded ? 'embedded' : 'standalone'
  scope = pageScope
  const writable = document.querySelector('meta[name="vane-options-writable"]')?.content === 'true'
  const version = document.querySelector('meta[name="vane-version"]')?.content || '0.4.0'
  const address = $('standalone-address')
  const apiURL = document.querySelector('meta[name="vane-service"]')?.content
  let settingsKey = apiKey
  const serviceRequest = (path, options = {}, key = settingsKey) => fetch(path, {
    cache: 'no-store', signal: AbortSignal.timeout(8000), ...options, headers: { 'X-Vane-Key': key, 'Content-Type': 'application/json' },
  })
  async function configurationRequest(path, { method = 'GET', body, activeOnly, ...request } = {}) {
    const url = new URL(`api/${path}`, location.href)
    url.searchParams.set('scope', scope)
    if (activeOnly) url.searchParams.set('appearance', 'active')
    const options = { method, ...request, ...(body !== undefined && { body: body instanceof Blob ? body : JSON.stringify(body) }) }
    let response = await serviceRequest(url, options)
    if (response.status === 401) {
      const page = await fetch(location.href, { cache: 'no-store', signal: AbortSignal.timeout(4000) })
      const html = new DOMParser().parseFromString(await page.text(), 'text/html')
      const key = html.querySelector('meta[name="vane-api"]')?.content
      if (key) { settingsKey = key; response = await serviceRequest(url, options) }
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}))
      const error = Error(detail.error || 'Vane 暂时无法保存或读取设置。')
      error.status = response.status
      throw error
    }
    return response
  }
  async function readPersisted(deriveUrls = true, activeOnly = false) {
    const next = await (await configurationRequest('config', { activeOnly })).json()
    if (!deriveUrls) return next
    const urls = [...new Set(next.options.overrides.filter(row => row.source === 'url' && !Object.hasOwn(row, 'urlColor')).map(row => row.value))].slice(0, 32)
    if (!urls.length) return next
    const colors = await Promise.all(urls.map(async url => ({ url, color: await vaneIconColors.fromSource(url) })))
    return (await configurationRequest('icon-colors', { method: 'POST', body: { colors }, activeOnly })).json()
  }
  standalone.addEventListener('click', async () => {
    try {
      if (location.origin !== apiURL) throw Error('Remote NovaDesk')
      const response = await serviceRequest('api/open-browser', { method: 'POST' })
      if (!response.ok) throw Error('Unavailable')
    } catch {
      const field = address.querySelector('input')
      field.value = `${apiURL}/`
      address.showPopover()
      field.select()
    }
  })
  standalone.after(trigger)
  standalone.hidden = !embedded || !saved.showStandaloneShortcut
  const dialog = document.createElement('dialog')
  dialog.id = 'vane-options'
  dialog.setAttribute('aria-labelledby', 'vane-options-title')
  const resetOption = description => writable ? `<div class="vane-setting-row vane-reset-option"><span><strong>默认设置</strong><small>${description}</small></span><button type="button" data-action="reset">恢复默认</button></div>` : ''
  dialog.innerHTML = `
    <header class="vane-options-head vane-settings-width">
      <div class="vane-options-heading"><button type="button" class="vane-settings-back" data-action="dismiss" aria-label="返回看板" title="保存并返回看板">${icon('back')}</button><h2 id="vane-options-title">设置</h2></div>
      <div class="vane-options-tabs" role="tablist" aria-label="设置分类">
        <button type="button" id="vane-tab-general" role="tab" data-tab="general" aria-controls="vane-general">常规</button>
        <button type="button" id="vane-tab-appearance" role="tab" data-tab="appearance" aria-controls="vane-appearance">外观方案</button>
        <button type="button" id="vane-tab-nodes" role="tab" data-tab="nodes" aria-controls="vane-nodes">节点展示</button>
        <button type="button" id="vane-tab-icons" role="tab" data-tab="icons" aria-controls="vane-icons">节点图标</button>
        <button type="button" id="vane-tab-backup" role="tab" data-tab="backup" aria-controls="vane-backup">备份同步</button>
        <button type="button" id="vane-tab-about" role="tab" data-tab="about" aria-controls="vane-about">关于</button>
      </div>
      <p class="vane-settings-status" role="status"></p>
      <button type="button" class="vane-button" data-action="refresh" hidden>读取已保存设置</button>
      <p class="vane-scope-note" id="vane-scope-note"></p>
    </header>
    <div class="vane-options-content">
      <div class="vane-settings-stack vane-settings-width" id="vane-general" role="tabpanel" aria-labelledby="vane-tab-general">
        <section class="vane-settings-section">
          <h3>看板</h3>
          ${Object.entries(scopeNames).map(([key, name]) => `<label class="vane-setting-row"><strong>${name}默认时间范围</strong><select name="${key}Period" data-period-scope="${key}"><option value="1">近 1 小时</option><option value="6">近 6 小时</option><option value="24">近 24 小时</option><option value="today">今天</option><option value="yesterday">昨天</option><option value="7d">近 7 天</option><option value="30d">近 30 天</option><option value="all">全部</option></select></label>`).join('')}
          <label class="vane-setting-row"><span><strong>显示独立网页快捷入口</strong><small>仅影响内嵌看板右上角的入口</small></span><input name="showStandaloneShortcut" type="checkbox" role="switch" aria-label="显示独立网页快捷入口"></label>
          ${resetOption('恢复两端的默认时段及独立网页快捷入口。')}
        </section>
      </div>
      <section class="vane-settings-width" id="vane-appearance" role="tabpanel" aria-labelledby="vane-tab-appearance" hidden>
        <div class="vane-appearance-scope">
          ${featureHeading('appearance', '画布外观')}
          <section class="vane-settings-section vane-backdrop-card" aria-label="画布底色">
            <div class="vane-setting-row" data-host-base><strong>底色</strong><span>沿用 NovaDesk</span></div>
            <label class="vane-setting-row" data-page-base><strong>独立底色</strong><input name="baseEnabled" type="checkbox" role="switch"></label>
            <div class="vane-setting-row vane-color-tools" data-page-colors><label>浅色 <input type="color" name="baseLight" aria-label="浅色底色"></label><label>深色 <input type="color" name="baseDark" aria-label="深色底色"></label></div>
          </section>
          ${resetOption('启用当前画布的内置默认方案。')}
        </div>
        <div id="vane-looks"></div><div data-look-controls><section class="vane-settings-section">
          <h3>外观</h3>
          <div class="vane-setting-row vane-choice-row" role="group" aria-labelledby="vane-theme-label">
            <strong id="vane-theme-label">主题</strong>
            <div class="vane-setting-choices">
              <label><input type="radio" name="theme" value="system"><span>跟随系统</span></label>
              <label><input type="radio" name="theme" value="light"><span>浅色</span></label>
              <label><input type="radio" name="theme" value="dark"><span>深色</span></label>
            </div>
          </div>
          ${vaneMaterialRow('canvasMaterial', '背景材质')}
          ${vaneMaterialRow('controlMaterial', '控件材质')}
          <div class="vane-setting-row vane-color-row">
            <span><strong>看板文字颜色</strong><small>适用于标题、数值和辅助文字</small></span>
            <div class="vane-color-tools"><input type="color" name="textColor" aria-label="看板文字颜色"><button type="button" data-action="auto-text">跟随主题</button></div>
          </div>
          <div class="vane-setting-row vane-padding-row" role="group" aria-labelledby="vane-padding-label">
            <span><strong id="vane-padding-label">图标留白</strong><small>图标到节点外圈的距离</small></span>
            <div class="vane-padding-controls">
              <input name="nodePadding" type="range" min="0" max="${maxNodePadding}" step="1" aria-label="图标留白" aria-valuetext="0 像素">
              <label class="vane-padding-number"><input name="nodePaddingNumber" type="number" min="0" max="${maxNodePadding}" step="1" inputmode="numeric" aria-label="图标留白像素值"><span aria-hidden="true">px</span></label>
            </div>
          </div>
          <div class="vane-appearance-sample"><span class="vane-appearance-icon"><img src="novadesk.svg" alt=""></span><span>NovaDesk</span></div>
        </section>
        <section class="vane-settings-section">
          <h3>动效</h3>
          <label class="vane-setting-row"><span><strong>播放动效</strong><small>遵循系统的减少动态设置</small></span><input name="motion" type="checkbox" role="switch"></label>
          <div class="vane-setting-row vane-padding-row" role="group" aria-labelledby="motion-speed-label">
            <span><strong id="motion-speed-label">整体速度</strong><small>控制整套动效的基础速度</small></span>
            <div class="vane-padding-controls"><input type="range" name="motionScaleRange" min="0.05" max="2" step="any" value="1" aria-label="动画速度滑块">
              <label class="vane-padding-number"><input type="number" name="motionScale" min="0" step="any" inputmode="decimal" value="1" aria-label="动画速度倍率"><span aria-hidden="true">×</span></label></div>
          </div>
        </section>
</div></section>
      <div class="vane-settings-stack vane-settings-width" id="vane-nodes" role="tabpanel" aria-labelledby="vane-tab-nodes" hidden>
        ${featureHeading('nodes', '节点展示')}
        <section class="vane-settings-section">
          <h3>节点数量与排序</h3>
          <label class="vane-setting-row vane-limit-row"><span><strong>每侧直显数量</strong><small>含固定节点，超出部分可在「其他节点」查看</small></span>
            <span class="vane-limit-controls"><input type="range" name="limit" min="1" max="6" step="1" value="4" aria-label="每侧直显数量"><output id="vane-limit-count" aria-hidden="true"></output></span>
          </label>
          <label class="vane-setting-row"><span><strong>排序方式</strong><small>按当前时段排序，固定节点优先</small></span><select name="nodeSort"><option value="requests">请求数最多</option><option value="tokens">Token 最多</option><option value="recent">最近有请求</option><option value="name">名称升序</option></select></label>
          <label class="vane-setting-row"><span><strong>显示空闲供应商</strong><small>加入已启用、当前时段无请求的供应商</small></span><input name="showIdle" type="checkbox" role="switch"></label>
        </section>
        <section class="vane-settings-section">
          <h3>固定节点</h3>
          <p class="vane-pin-note">勾选后，即使当前时段没有请求也会保留。</p>
          <p class="vane-pin-note vane-directory-status" role="status" hidden></p>
          <div data-pin-picker="client"></div>
          <div data-pin-picker="provider"></div>
        </section>
        ${writable ? `<section class="vane-settings-section">${resetOption('恢复当前画布的节点数量、排序及固定节点。')}</section>` : ''}
      </div>
      <div class="vane-settings-width" id="vane-icons" role="tabpanel" aria-labelledby="vane-tab-icons" hidden>
      </div>
      <div class="vane-settings-stack vane-settings-width" id="vane-backup" role="tabpanel" aria-labelledby="vane-tab-backup" hidden>
        <section class="vane-settings-section" id="vane-sync" aria-labelledby="vane-dav-title">
          <div class="vane-sync-heading"><h3 id="vane-dav-title">WebDAV 同步</h3><span class="vane-sync-badge" data-sync-connection></span></div>
          <p class="vane-sync-description">用 Vane 专用目录同步两端设置、外观和图库。</p>
          <div class="vane-sync-actions vane-sync-primary" data-sync-primary><button type="button" class="vane-apply" data-sync-action="now">立即同步</button></div>
          <div class="vane-sync-feedback"><p class="vane-sync-note" data-sync-message role="status"></p><button type="button" data-sync-action="readback" hidden>读取已恢复设置</button></div>
          <section class="vane-sync-review" data-sync-review aria-labelledby="vane-sync-review-title" hidden>
            <h4 id="vane-sync-review-title" tabindex="-1"></h4>
            <p class="vane-sync-description" data-sync-explanation></p>
            <p class="vane-sync-description" data-sync-draft hidden>本机有未保存的编辑。确认恢复后会保留这些草稿，可选择何时读取已保存的设置。</p>
            <dl><div><dt>本机</dt><dd data-sync-local></dd></div><div><dt>远端</dt><dd data-sync-remote></dd></div></dl>
            <p class="vane-sync-description" data-sync-changes></p>
            <fieldset data-sync-directions hidden><legend>同步方向</legend>
              <label><input type="radio" name="syncDirection" value="push">上传本机</label>
              <label><input type="radio" name="syncDirection" value="pull">恢复远端</label>
            </fieldset>
            <div class="vane-sync-actions"><button type="button" data-sync-action="cancel">取消</button><button type="button" class="vane-apply" data-sync-action="confirm">确认</button></div>
          </section>
          <div class="vane-sync-policy">
            <label class="vane-setting-row"><span><strong>自动同步</strong><small data-sync-mode-note></small></span><select name="davMode" aria-label="自动同步"><option value="off">关闭</option><option value="receive">自动接收</option><option value="both" hidden>自动双向</option></select></label>
            <label class="vane-setting-row" data-sync-interval hidden><span><strong>检查间隔</strong></span><select name="davInterval" aria-label="检查间隔"><option value="3">3 分钟</option><option value="15" selected>15 分钟</option><option value="30">30 分钟</option><option value="60">1 小时</option></select></label>
          </div>
          <details class="vane-sync-connection" open>
            <summary>连接详情</summary>
            <p class="vane-sync-note" data-sync-capability></p>
            <form autocomplete="off">
              <div class="vane-sync-fields">
                <label class="vane-sync-wide">目录地址<input name="davUrl" type="url" placeholder="https://dav.example.com/backups/vane/" required spellcheck="false"></label>
                <label>账号<input name="davAccount" type="text" placeholder="WebDAV 账号" spellcheck="false"></label>
                <label>应用密码<input name="davPassword" type="password" placeholder="WebDAV 应用密码"></label>
                <label class="vane-sync-wide">同步口令<input name="davPhrase" type="password" placeholder="用于加密同步快照"><small>使用与应用密码不同的口令。其他设备使用同一个口令。</small></label>
              </div>
              <div class="vane-sync-actions"><button type="submit">测试连接</button><button type="button" data-sync-action="pause" hidden>断开连接</button></div>
              <p data-connect-error class="ui-notification-inline" role="status"></p>
            </form>
          </details>
          <details class="vane-notification-result" data-sync-result hidden><summary></summary><ul></ul></details>
          <div class="vane-sync-foot"><div class="vane-sync-status"><p>最近同步 <span data-sync-recent></span></p><p data-sync-next-row hidden>下次检查 <span data-sync-next></span></p></div><div class="vane-sync-actions"><button type="button" data-sync-action="restore">从服务器恢复</button><button type="button" data-sync-action="undo" hidden>还原同步前配置</button></div></div>
        </section>
        <section class="vane-settings-section" aria-labelledby="vane-backup-title">
          <h3 id="vane-backup-title">本地备份</h3>
          <div class="vane-setting-row vane-backup-row"><span><strong>完整备份 ZIP</strong><small>包含内嵌与副屏设置、全部外观版本、效果原件、图标和绑定。恢复时也可读取旧版配置 JSON。</small></span><div class="vane-sync-actions"><button type="button" data-action="export">导出 ZIP</button><button type="button" data-action="import">恢复</button><input type="file" accept=".zip,.json" data-restore-file hidden></div></div>
          <p data-backup-error class="ui-notification-inline" role="status"></p>
          <details class="vane-notification-result" data-backup-result hidden><summary></summary><ul></ul></details>
        </section>
      </div>
      <section class="vane-settings-width" id="vane-about" role="tabpanel" aria-labelledby="vane-tab-about" hidden>
        <div class="vane-settings-section vane-about-card">
          <span class="vane-about-mark" aria-hidden="true"></span>
          <div><h3>Vane</h3><p>当前版本 <span>${version}</span></p></div>
          <a href="https://github.com/gzers/ezio-novadesk-plugins/releases/tag/vane-v${version}" target="_blank" rel="noopener noreferrer">发行说明 ↗</a>
        </div>
        <div class="vane-cli-intro"><h3>NovaDesk CLI 命令清单</h3><p>运行 <code>novadesk tools</code> 查询本机工具名称。直接安装 npm 包时使用下列名称。</p></div>
        <div data-cli-reference></div>
      </section>
    </div>`
  document.body.append(dialog)
  const message = text => { dialog.querySelector('.vane-settings-status').textContent = text }
  const cliReference = dialog.querySelector('[data-cli-reference]')
  for (const id of ['vane-general', 'vane-nodes', 'vane-backup']) mountVaneSelects(dialog.querySelector(`#${id}`))
  const field = name => dialog.querySelector(`[name="${name}"]`)
  const selectedValue = name => dialog.querySelector(`input[name="${name}"]:checked`).value
  const paddingSlider = field('nodePadding'), paddingNumber = field('nodePaddingNumber')
  const shell = $('chart').closest('.shell')
  const appearanceSample = dialog.querySelector('.vane-appearance-sample')
  let paddingFrame = 0
  function updateNodePadding(value) {
    paddingSlider.setAttribute('aria-valuetext', `${value} 像素`)
    const padding = `${value}px`
    if (shell.style.getPropertyValue('--node-padding') === padding) return
    for (const surface of [shell, appearanceSample]) surface.style.setProperty('--node-padding', padding)
    if (!paddingFrame) paddingFrame = requestAnimationFrame(() => {
      paddingFrame = 0
      drawWires()
    })
  }
  function commitPaddingNumber() {
    const value = paddingNumber.valueAsNumber
    if (Number.isFinite(value)) paddingSlider.value = String(Math.max(0, Math.min(maxNodePadding, Math.round(value))))
    paddingNumber.value = paddingSlider.value
    updateNodePadding(paddingSlider.value)
  }
  paddingSlider.addEventListener('input', () => {
    paddingNumber.value = paddingSlider.value
    updateNodePadding(paddingSlider.value)
  })
  paddingNumber.addEventListener('input', () => {
    if (paddingNumber.value && paddingNumber.validity.valid) {
      paddingSlider.value = paddingNumber.value
      updateNodePadding(paddingSlider.value)
    }
  })
  paddingNumber.addEventListener('blur', commitPaddingNumber)
  paddingNumber.addEventListener('keydown', event => {
    if (event.key === 'Enter') commitPaddingNumber()
  })
  function syncMotionControls(settings) {
    const available = settings.motion && !reducedMotion
    field('motionScale').disabled = !available
    syncVaneSelects(dialog)
  }
  let draftPins = structuredClone(defaults.nodeDisplay.pins)
  const pinRoles = {
    client: { group: 'agent', label: 'Agent', eligible: 'observed', statuses: { observed: '已接入', unobserved: '未接入' } },
    provider: { group: 'provider', label: '供应商', eligible: 'enabled', statuses: { enabled: '已启用', disabled: '已停用', unknown: '状态未知' } },
  }
  const pinPickers = {}
  function mountPinPicker(role, options) {
    const { group } = options
    const entries = []
    const picker = mountVaneNodePicker(dialog.querySelector(`[data-pin-picker="${role}"]`), { ...options, role, entries,
      emptyMessage(status, term) {
        if (term || status === 'fixed') return ''
        if (group === 'agent' && status === 'observed') {
          if (archiveState === 'loading') return '正在读取 Agent 请求记录…'
          if (archiveState === 'error') return '暂时无法读取请求记录，可切到全部状态。'
          return '尚未观测到已接入的 Agent，可切到全部状态。'
        }
        if (group === 'provider') {
          if (directoryMessages[directoryState]) return directoryMessages[directoryState]
          if (status === 'enabled' && endpoints.provider.some(entry => entry.status === 'unknown')) return '部分渠道启停状态未知，可切到全部状态。'
          if (status === 'enabled') return '暂未找到已启用的供应商，可切到全部状态。'
        }
        return ''
      },
      getIcon: entry => effectiveIcon(`${group}:${entry.id}`, draftIcons).src,
      onChange(changedRole, selected) {
        draftPins[changedRole] = selected
        previewNodeDisplay()
      },
    })
    return picker
  }
  const nodeDisplay = () => ({ limit: Number(field('limit').value), sort: field('nodeSort').value,
    showIdle: field('showIdle').checked, pins: structuredClone(draftPins) })
  const read = () => ({ canvasMaterial: selectedValue('canvasMaterial'), controlMaterial: selectedValue('controlMaterial'), period: field(`${scope}Period`).value, theme: selectedValue('theme'), ambient,
    motion: field('motion').checked, motionScale, effectBrightness,
    backdrop: { enabled: field('baseEnabled').checked, light: field('baseLight').value, dark: field('baseDark').value },
    showStandaloneShortcut: field('showStandaloneShortcut').checked,
    nodeDisplay: nodeDisplay(),
    icons: structuredClone(draftIcons), colors: structuredClone(draftColors),
    textColor: field('textColor').dataset.custom || '', nodePadding: Number(paddingSlider.value) })
  function generalFields(settings) {
    for (const key of Object.keys(scopeNames)) field(`${key}Period`).value = key === scope ? settings.period : configuration?.general?.[key]?.window ?? defaults.period
    field('showStandaloneShortcut').checked = configuration?.general?.embedded?.showStandaloneShortcut ?? settings.showStandaloneShortcut
  }
  function readGeneral() {
    return { embedded: { window: field('embeddedPeriod').value, showStandaloneShortcut: field('showStandaloneShortcut').checked },
      standalone: { window: field('standalonePeriod').value } }
  }
  function syncScopeControls() {
    for (const radio of dialog.querySelectorAll('[data-scope-tab]')) radio.checked = radio.value === (editScopes[radio.dataset.scopeTab] || pageScope)
    dialog.querySelector('[data-host-base]').hidden = scope !== 'embedded'
    dialog.querySelector('[data-page-base]').hidden = scope !== 'standalone'
    dialog.querySelector('[data-page-colors]').hidden = scope !== 'standalone' || !field('baseEnabled').checked
  }
  function populate(settings) {
    syncSpeed(settings.motionScale)
    ambient = settings.ambient
    effectBrightness = settings.effectBrightness
    const backdrop = settings.backdrop || defaultBackdrop
    field('baseEnabled').checked = backdrop.enabled
    field('baseLight').value = backdrop.light
    field('baseDark').value = backdrop.dark
    syncScopeControls()
    const display = settings.nodeDisplay
    field('limit').min = '1'
    field('limit').value = display.limit
    field('nodeSort').value = display.sort
    field('showIdle').checked = display.showIdle
    draftPins = structuredClone(display.pins)
    paddingSlider.value = settings.nodePadding
    paddingNumber.value = paddingSlider.value
    for (const key of ['theme', 'canvasMaterial', 'controlMaterial']) dialog.querySelector(`input[name="${key}"][value="${settings[key]}"]`).checked = true
    field('motion').checked = settings.motion
    draftIcons = structuredClone(settings.icons)
    draftColors = structuredClone(settings.colors)
    field('textColor').dataset.custom = settings.textColor
    updateAppearance(settings)
    applyIcons(draftIcons)
    if (activeTab === 'icons') library.refresh()
  }
  function setNodeIcon(id, choice) {
    if (choice) draftIcons[id] = choice
    else delete draftIcons[id]
    refreshEndpoints(read())
    applyIcons(draftIcons)
    render()
  }
  function syncNodeDisplayControls(display) {
    const limit = field('limit')
    limit.min = String(Math.max(1, display.pins.client.length, display.pins.provider.length))
    limit.setAttribute('aria-valuetext', `${display.limit} 个`)
    dialog.querySelector('#vane-limit-count').textContent = `${display.limit} 个`
    if (activeTab !== 'nodes') return
    const banks = nodeBanks(ledger(), liveFlows(), display)
    for (const [role, bank] of Object.entries(banks)) {
      const group = pinRoles[role].group
      const entries = endpoints[group].filter(entry => entry.group === group || display.pins[role].includes(entry.id)).map(entry => ({ ...entry,
        key: entry.id, status: entry.status || 'unobserved',
      }))
      const tallies = new Map(entries.map(entry => [entry.id, bank.tallies.get(dynamicNodes.get(`${role}:${entry.id}`))]))
      pinPickers[role] ??= mountPinPicker(role, pinRoles[role])
      pinPickers[role].update({ entries, selected: display.pins[role], limit: display.limit, tallies })
    }
  }
  function effectiveIcon(key, icons) {
    const group = key.slice(0, key.indexOf(':')), choice = icons[key]
    const entry = choice?.mode === 'library' ? iconsByKey.get(choice.value) || automatic[key] : automatic[key]
    const file = iconFile(entry || defaultNodeIcon(group, ''))
    const fallback = glyphSrc(file)
    const mainColor = choice?.mode === 'url' ? choice.urlColor : choice?.mode === 'local' ? localIcons[group].get(choice.value)?.mainColor : vaneIconColors.builtin(file)
    return { choice, entry, file, fallback, mainColor, src: choice?.mode === 'url' ? choice.value
      : choice?.mode === 'local' ? localIcons[group].get(choice.value)?.src || fallback : fallback }
  }
  function applyIcons(icons) {
    setIconOverrides(pack({ ...defaults, icons, colors: draftColors }).overrides)
  }
  function refreshEndpoints(settings) {
    const agents = new Map(findNodeIcons('agent', '').map(entry => [entry.id, entry.name]))
    agents.set('shared', '共用入口')
    agents.set('unknown', '来源未识别')
    const providers = new Map(providerDirectory)
    for (const node of Object.values(nodes)) {
      if (node.role === 'client' && !agents.has(node.stable)) agents.set(node.stable, node.name)
      if (node.role === 'provider' && node.stable && !providers.has(node.stable)) providers.set(node.stable, { name: node.name, status: 'unknown' })
    }
    for (const role of ['client', 'provider']) {
      const ids = [...settings.nodeDisplay.pins[role], ...Object.keys(settings.icons).concat(Object.keys(settings.colors))
        .filter(key => key.startsWith(`${role === 'client' ? 'agent' : role}:`)).map(key => key.slice(key.indexOf(':') + 1))]
      for (const id of ids) {
        if (role === 'client' && !agents.has(id)) agents.set(id, id)
        if (role === 'provider' && !providers.has(id)) providers.set(id, { name: id, status: 'unknown' })
      }
    }
    const editing = library?.editing()
    if (editing?.group === 'provider' && !providers.has(editing.id)) providers.set(editing.id, { name: editing.name, status: 'unknown' })
    endpoints.agent = [...agents].map(([id, name]) => ({ id, name, status: observedAgents.has(id) ? 'observed' : '', group: ['shared', 'unknown'].includes(id) ? 'generic' : 'agent' }))
    endpoints.provider = [...providers].map(([id, row]) => ({ id, ...row, group: 'provider' }))
    const order = { observed: 0, enabled: 0, disabled: 1, unknown: 2, '': 2 }
    for (const [group, entries] of Object.entries(endpoints)) {
      for (const entry of entries) {
        const entryIcon = entryFor(roleFor(group), entry.id, entry.name)
        const key = `${group}:${entry.id}`
        entry.aliases = entryIcon.aliases
        entry.supplierName = group === 'provider' && entryIcon.group === 'provider' ? entryIcon.name : ''
        automatic[key] = entryIcon
      }
      entries.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name))
    }
    if (activeTab === 'icons') library.refresh()
  }
  function refreshOpenEndpoints(force = false) {
    const version = `${endpointRevision}:${archiveState}:${directoryState}`
    if (!dialog.open || (!force && version === lastEndpoints)) return
    lastEndpoints = version
    const settings = read()
    refreshEndpoints(settings)
    applyIcons(draftIcons)
    syncNodeDisplayControls(settings.nodeDisplay)
    for (const status of dialog.querySelectorAll('.vane-directory-status')) {
      status.textContent = directoryMessages[directoryState] || ''
      status.hidden = !status.textContent
    }
  }
  function paletteColor(token) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  }
  function updateAppearance(settings) {
    applyVaneMaterials(settings)
    const root = document.documentElement
    root.dataset.ambient = settings.ambient
    root.dataset.presentation = pageScope
    const backdrop = settings.backdrop || defaultBackdrop
    root.dataset.base = pageScope === 'standalone' && backdrop.enabled ? 'on' : 'off'
    root.style.setProperty('--board-base-light', backdrop.light)
    root.style.setProperty('--board-base-dark', backdrop.dark)
    root.style.setProperty('--effect-gain', settings.effectBrightness / 100)
    state.effectBrightness = settings.effectBrightness
    updateNodePadding(settings.nodePadding)
    const color = settings.textColor
    shell.style.color = color
    for (const surface of [shell, appearanceSample]) surface.style.setProperty('--text', color || null)
    shell.style.setProperty('--soft', color ? `color-mix(in srgb, ${color} 88%, var(--page))` : null)
    shell.style.setProperty('--muted', color ? `color-mix(in srgb, ${color} 78%, var(--page))` : null)
    field('textColor').value = color || paletteColor('--text')
    dialog.querySelector('[data-action="auto-text"]').disabled = !color
  }
  function preview(settings) {
    state.themeMode = settings.theme === saved.theme ? before.themeMode : settings.theme
    applyTheme()
    applyIcons(settings.icons)
    updateAppearance(settings)
    state.motion = settings.motion === saved.motion ? before.motion : settings.motion
    state.motionScale = settings.motionScale
    state.ambient = settings.ambient
    state.nodeDisplay = settings.nodeDisplay
    syncMotionControls(settings)
    const period = settings.period === saved.period ? before.period
      : settings.period === state.period.key ? state.period : readPeriod(settings.period)
    if (period !== state.period) applyPeriod(period, { updateURL: false })
    else render()
    schedulePlayback()
    looks.draw()
    syncNodeDisplayControls(settings.nodeDisplay)
  }
  let tabSession = 0
  function selectTab(id) {
    if (activeTab !== id) {
      ++tabSession
      uiNotifications.dismiss(dialog)
    }
    const content = dialog.querySelector('.vane-options-content')
    if (activeTab !== id) content.scrollTop = 0
    if (id === 'about' && !cliReference.firstChild) vaneCli.mount(cliReference)
    if (id === 'icons') {
      if (library) library.refresh()
      else library = openIconLibrary()
    } else library?.close()
    looks.setVisible(id === 'appearance' && dialog.open)
    const note = dialog.querySelector('#vane-scope-note')
    note.textContent = scopeNotes[id] || ''
    note.hidden = !scopeNotes[id]
    if (id === 'backup') void sync.open()
    else if (activeTab === 'backup') sync.stop()
    if (id !== 'nodes') for (const picker of Object.values(pinPickers)) picker.close()
    content.dataset.panel = id
    activeTab = id
    if (id === 'nodes') syncNodeDisplayControls(nodeDisplay())
    if (dialog.open) syncMotionControls(read())
    for (const tab of dialog.querySelectorAll('[data-tab]')) {
      const selected = id === tab.dataset.tab
      tab.setAttribute('aria-selected', String(selected))
      tab.tabIndex = selected ? 0 : -1
      dialog.querySelector(`#${tab.getAttribute('aria-controls')}`).hidden = !selected
    }
  }
  let opening = false
  function loadLibrary(index) {
    vaneLocalIconSources.clear()
    vaneLocalIconColors.clear()
    for (const map of Object.values(localIcons)) map.clear()
    for (const entry of index) {
      const key = `local:${entry.id}`
      const params = new URLSearchParams({ digest: entry.digest, key: settingsKey })
      const src = `api/icon-image?${params}`
      localIcons[entry.role].set(key, { ...entry, key, src })
      for (const id of [entry.id, ...entry.aliases]) {
        vaneLocalIconSources.set(`${roleFor(entry.role)}:local:${id}`, src)
        vaneLocalIconColors.set(`${roleFor(entry.role)}:local:${id}`, entry.mainColor)
      }
    }
  }
  let savedDraft
  const fingerprint = () => JSON.stringify([read(), readGeneral(), looks.draft(), looks.activeId()])
  function acceptSettings(next) {
    const { options: canonical } = next
    const settings = { ...unpack(canonical), backdrop: next.backdrop }
    before = view()
    configuration = next
    loadLibrary(next.icons)
    refreshEndpoints(settings)
    generalFields(settings)
    populate(settings)
    looks.load(next.appearance)
    preview(settings)
    if (scope === pageScope) {
      if (settings.theme !== saved.theme || settings.period !== saved.period) {
        const url = new URL(location.href)
        if (settings.theme !== saved.theme) url.searchParams.delete('theme')
        if (settings.period !== saved.period) for (const name of ['window', 'from', 'to']) url.searchParams.delete(name)
        try { history.replaceState(null, '', url) } catch { /* Sandboxed host frames can disallow history changes. */ }
      }
      preferences = canonical
    }
    standalone.hidden = !embedded || !field('showStandaloneShortcut').checked
    saved = settings
    savedDraft = fingerprint()
  }
  async function reloadSaved() {
    acceptSettings(await readPersisted())
    dialog.querySelector('[data-action="refresh"]').hidden = true
  }
  async function openSettings(alreadyRead = false) {
    if (dialog.open || saving || opening) return
    opening = true
    editScopes.appearance = editScopes.nodes = pageScope
    before = view()
    message('')
    try { if (!alreadyRead) await reloadSaved() }
    catch {
      refreshEndpoints(saved)
      generalFields(saved)
      populate(saved)
      message('暂时无法读取最新设置。')
    } finally { opening = false }
    selectTab('general')
    uiNotifications.dismiss()
    dialog.showModal()
    if (!writable) message('此入口无法保存设置。请在 NovaDesk 的 Vane 概览中修改。')
    syncMotionControls(saved)
    dialog.querySelector('.vane-options-content').scrollTop = 0
    dialog.querySelector('[data-tab][aria-selected="true"]').focus({ preventScroll: true })
    refreshOpenEndpoints(true)
    void loadProviders()
  }
  trigger.addEventListener('click', () => openSettings())
  function previewNodeDisplay() {
    state.nodeDisplay = nodeDisplay()
    render()
    syncNodeDisplayControls(state.nodeDisplay)
  }
  function syncSpeed(value) {
    motionScale = value
    const slider = field('motionScaleRange')
    slider.min = String(Math.min(.05, value))
    slider.max = String(Math.max(2, value))
    slider.value = field('motionScale').value = String(value)
  }
  field('motionScale').addEventListener('blur', () => syncSpeed(motionScale))
  dialog.addEventListener('change', async event => {
    const control = event.target
    if (control.dataset.scopeTab) {
      const tab = control.dataset.scopeTab
      const next = control.value
      syncScopeControls()
      if (await changeScope(next)) {
        editScopes[tab] = next
        syncScopeControls()
      }
      return
    }
    if (control === field('baseEnabled')) syncScopeControls()
    if (control === paddingSlider || control === paddingNumber || control === field('limit') || control.closest('.vane-node-picker')) return
    if (control.closest('#vane-nodes')) previewNodeDisplay()
    else if (control.closest('#vane-general, .vane-appearance-scope, [data-look-controls]')) preview(read())
  })
  dialog.addEventListener('input', event => {
    const control = event.target
    if (control === field('limit')) previewNodeDisplay()
    else if (control === field('textColor')) {
      control.dataset.custom = control.value
      updateAppearance(read())
    } else if (['motionScale', 'motionScaleRange'].includes(control.name)) {
      const speed = Number(control.value)
      if (!Number.isFinite(speed) || speed <= 0) return
      if (control.name === 'motionScaleRange') syncSpeed(speed)
      else {
        const typed = control.value
        syncSpeed(speed)
        control.value = typed
      }
      preview(read())
    }
  })
  dialog.addEventListener('cancel', event => { if (event.target === dialog) { event.preventDefault(); void saveSettings() } })
  dialog.addEventListener('close', event => {
    if (event.target !== dialog) return
    ++tabSession
    uiNotifications.dismiss(dialog)
    sync.stop()
    for (const picker of Object.values(pinPickers)) picker.close()
    looks.setVisible(false)
    trigger.focus({ preventScroll: true })
  })
  motionPreference.addEventListener('change', () => { if (dialog.open) syncMotionControls(read()) })
  systemDark.addEventListener('change', () => { if (dialog.open && state.themeMode === 'system') updateAppearance(read()) })
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (activeTab === 'appearance' && !dialog.querySelector(':popover-open') && looks.dismiss()) event.preventDefault()
      return
    }
    if (!event.target.matches('[data-tab]') || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const index = settingsTabs.indexOf(activeTab)
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    const next = event.key === 'Home' ? settingsTabs[0] : event.key === 'End' ? settingsTabs.at(-1)
      : settingsTabs[(index + offset + settingsTabs.length) % settingsTabs.length]
    void chooseTab(next).then(changed => { if (changed) dialog.querySelector(`[data-tab="${next}"]`).focus() })
  })
  dialog.addEventListener('click', async event => {
    const tab = event.target.closest('[data-tab]')
    if (tab) { await chooseTab(tab.dataset.tab); return }
    switch (event.target.closest('[data-action]')?.dataset.action) {
      case 'auto-text':
        field('textColor').dataset.custom = ''
        updateAppearance(read())
        break
      case 'dismiss': await saveSettings(); break
      case 'reset': {
        if (!writable) break
        if (activeTab === 'appearance') {
          looks.activateDefault()
          break
        }
        const settings = read()
        if (activeTab === 'icons') { settings.icons = {}; settings.colors = {} }
        if (activeTab === 'nodes') settings.nodeDisplay = structuredClone(defaults.nodeDisplay)
        if (activeTab === 'general') {
          generalFields(defaults)
          field('embeddedPeriod').value = field('standalonePeriod').value = defaults.period
          field('showStandaloneShortcut').checked = true
        }
        populate(settings); preview(read())
        vaneFeedback.show('已恢复当前页默认设置。', 'success', event.target.closest('button'))
        break
      }
      case 'refresh':
        try { await reloadSaved(); message(''); vaneFeedback.show('已读取保存的设置。') }
        catch (error) { message(error.message) }
        break
      case 'import': restoreFile.click(); break
      case 'export': await exportSettings(); break
    }
  })
  let saving = false, switching = false
  async function changeScope(next) {
    if (saving || switching) return false
    if (scope === next) return true
    switching = true
    try {
      if (writable && fingerprint() !== savedDraft && !await saveSettings(false)) return false
      const previous = scope
      scope = next
      try {
        if (activeTab === 'appearance') looks.dismiss()
        await reloadSaved()
      } catch (error) {
        scope = previous
        message(error.message)
        return false
      }
      return true
    } finally { switching = false }
  }
  async function chooseTab(id) {
    if (!await changeScope(editScopes[id] || pageScope)) return false
    selectTab(id)
    return true
  }
  async function saveSettings(close = true) {
    if (saving || close && switching) return false
    if (!writable) { if (close) dialog.close(); return false }
    if (!configuration) { message('无法读取当前配置，草稿已保留。'); return false }
    commitPaddingNumber()
    if (close && fingerprint() === savedDraft) {
      const previous = scope
      saving = true
      try { scope = pageScope; await reloadSaved(); dialog.close(); return true }
      catch (error) { scope = previous; message(error.message); return false }
      finally { saving = false }
    }
    looks.save()
    const settings = read(), { client, provider } = settings.nodeDisplay.pins
    const appearance = looks.pendingChanges(configuration.appearance.versions)
    const options = pack(settings)
    const bindingsChanged = JSON.stringify(options.overrides) !== JSON.stringify(configuration.options.overrides)
    const payload = { generation: configuration.generation, ...(bindingsChanged && {options}), appearance, general: readGeneral(),
      display: { nodeDisplay: { ...settings.nodeDisplay, pins: { agent: client, provider } }, ...(scope === 'standalone' && { backdrop: settings.backdrop }) } }
    const content = dialog.querySelector('.vane-options-content')
    const refresh = dialog.querySelector('[data-action="refresh"]')
    saving = content.inert = true
    message('正在保存设置…')
    try {
      const next = await vaneSettingsSave.save(configuration, payload,
        async body => (await configurationRequest('config', { method: 'POST', body })).json(),
        () => readPersisted(false))
      acceptSettings(next)
      if (close) {
        if (pageScope !== scope) {
          const previous = scope
          scope = pageScope
          try { await reloadSaved() }
          catch {
            scope = previous
            message('设置已保存，当前看板暂时无法读回。请再次返回以重试。')
            return false
          }
        }
        dialog.close()
        trigger.focus({ preventScroll: true })
        vaneFeedback.show('设置已保存。')
      }
      refresh.hidden = true
      message('')
      return true
    } catch (error) {
      if (error.status === 409) refresh.hidden = false
      message(`保存失败，草稿已保留。${error.message}`)
      return false
    } finally { saving = content.inert = false }
  }

  const restoreFile = dialog.querySelector('[data-restore-file]')
  const transfer = document.createElement('dialog')
  transfer.className = 'vil-dialog vane-transfer-dialog'
  transfer.innerHTML = '<header class="vil-modal-head"><h3></h3><button type="button" class="vil-dismiss" aria-label="关闭">×</button></header><div class="vane-transfer-content"></div><p role="status"></p><footer class="vil-modal-foot"><button type="button" class="vane-apply">应用</button></footer>'
  dialog.append(transfer)
  transfer.querySelector('.vil-dismiss').onclick = () => transfer.close()
  function confirmTransfer(title, details, apply, rows = [], skipped = []) {
    const copy = transfer.querySelector('.vane-transfer-content')
    const status = transfer.querySelector('[role=status]')
    const button = transfer.querySelector('.vane-apply')
    transfer.querySelector('h3').textContent = title
    copy.textContent = details
    if (rows.length) {
      const list = document.createElement('ul')
      for (const row of rows) {
        const item = document.createElement('li')
        item.textContent = row
        list.append(item)
      }
      copy.append(list)
    }
    if (skipped.length) {
      const section = document.createElement('details')
      section.className = 'vane-notification-result'
      section.innerHTML = '<summary></summary><ul></ul>'
      vaneFeedback.result(section, `将跳过 ${skipped.length} 项`, skipped)
      copy.append(section)
    }
    status.textContent = ''
    button.onclick = async () => {
      button.disabled = true
      const close = transfer.querySelector('.vil-dismiss')
      close.disabled = true
      try {
        const success = await apply()
        transfer.close()
        if (success) vaneFeedback.show(success)
      }
      catch (error) { status.textContent = error.message }
      finally { close.disabled = button.disabled = false }
    }
    uiNotifications.dismiss()
    transfer.showModal()
  }
  transfer.addEventListener('cancel', event => {
    if (transfer.querySelector('.vane-apply').disabled) event.preventDefault()
  })
  const backupError = dialog.querySelector('[data-backup-error]')
  function backupResult(items) {
    vaneFeedback.result(dialog.querySelector('[data-backup-result]'), '最近备份操作', [new Date().toLocaleString(), ...items])
  }
  restoreFile.addEventListener('change', async () => {
    const file = restoreFile.files[0]
    restoreFile.value = ''
    if (!file || !configuration) return
    const session = tabSession
    backupError.textContent = ''
    const token = `generation=${configuration.generation}`
    try {
      const { result } = await (await configurationRequest(`restore?${token}&preview=1`, { method: 'POST', body: file })).json()
      if (session !== tabSession || !dialog.open) return
      const detail = result.legacy ? `${file.name} · 只导入文件给出的字段。` : `${file.name} · 将替换两端配置、${result.profiles} 个方案、${result.icons} 张图标和 ${result.bindings} 条节点关系。`
      let restored = false
      confirmTransfer('恢复 Vane 设置', detail, async () => {
        if (!restored) {
          await configurationRequest(`restore?${token}`, { method: 'POST', body: file })
          restored = true
          backupResult([`已恢复 ${file.name}`, `${result.profiles} 个方案 · ${result.icons} 张图标 · ${result.bindings} 条节点关系`, ...result.changes])
        }
        try { await reloadSaved() }
        catch { throw Error('文件已恢复，暂时无法读回。请重试读取。') }
        return '已恢复并读回设置。'
      }, result.legacy && !result.changes.length ? ['无需更改。'] : result.changes)
    } catch (error) { if (session === tabSession) backupError.textContent = `无法导入配置。${error.message}` }
  })
  async function exportSettings() {
    const session = tabSession
    backupError.textContent = ''
    try {
      if (embedded) {
        const info = await (await configurationRequest('backup', { method: 'POST' })).json()
        backupResult([`ZIP 已保存到 ${info.file}`])
        if (session === tabSession && dialog.open) vaneFeedback.show('备份已保存。')
        return
      }
      const response = await configurationRequest('backup')
      const href = URL.createObjectURL(await response.blob()), link = document.createElement('a')
      link.href = href; link.download = 'vane-backup.zip'; link.click()
      setTimeout(() => URL.revokeObjectURL(href), 1000)
      backupResult([`已请求浏览器下载 ${link.download}`])
      if (session === tabSession && dialog.open) vaneFeedback.show('备份文件已生成。')
    } catch (error) { if (session === tabSession) backupError.textContent = error.message }
  }
  async function updateLibrary(action, args, preview = false) {
    if (!configuration) throw Error('暂时无法读取图库。')
    const response = await configurationRequest('icon-change', { method: 'POST', body: { action, ...args, generation: configuration.generation, dry_run: preview } })
    const { result, generation } = await response.json()
    if (!preview) {
      const latest = await readPersisted(false)
      if (latest.generation !== generation) {
        dialog.querySelector('[data-action=refresh]').hidden = false
        throw Error('图库已更新，其他入口随后修改了设置。请读取最新配置。')
      }
      configuration = latest
      loadLibrary(latest.icons)
      for (const key of Object.keys(draftIcons)) {
        const role = key.slice(0, key.indexOf(':')), choice = draftIcons[key]
        if (choice.mode === 'local' && !localIcons[role].has(choice.value)) delete draftIcons[key]
      }
      applyIcons(draftIcons); library.refresh(); render()
    }
    return result
  }
  let library
  const openIconLibrary = () => mountVaneIconLibrary(dialog.querySelector('#vane-icons'), {
    dialog, endpoints, localIcons, automatic, retired: key => !iconsByKey.has(key), statuses: { ...endpointStatus, unobserved: '未接入' },
    binding: key => draftIcons[key], color: key => draftColors[key],
    defaultColor: (key, choice) => vaneIconColors.accent(effectiveIcon(key, { ...draftIcons, [key]: choice }).mainColor, document.documentElement.dataset.theme === 'light') || paletteColor('--neutral'),
    previewImage: (key, choice) => effectiveIcon(key, { ...draftIcons, [key]: choice }).src,
    sampleUrl: url => vaneIconColors.fromSource(url, true),
    image: key => effectiveIcon(key, draftIcons).src,
    applyChoice(key, choice, color) {
      if (color) draftColors[key] = color
      else delete draftColors[key]
      setNodeIcon(key, choice)
    },
    rename: (role, key, name) => updateLibrary('icon_rename', { role, icon_id: key.slice(6), name }),
    remove: (role, key) => updateLibrary('icon_remove', { role, icon_id: key.slice(6), unbind: true }),
    sync: () => { selectTab('backup'); dialog.querySelector('[data-action="export"]').focus() },
    resetOption: resetOption('还原 Agent 和供应商的自动图标及配色，保留图库。'),
    say: text => { if (dialog.open && activeTab === 'icons') vaneFeedback.show(text) },
    open(mode, role, stillHere) {
      const session = tabSession
      const errorField = dialog.querySelector('.vane-icon-io-status')
      const current = () => session === tabSession && dialog.open && stillHere() && !errorField.closest('[hidden]')
      errorField.textContent = ''
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/png,image/jpeg,image/webp'
      if (mode === 'folder') { input.webkitdirectory = true; input.multiple = true }
      input.onchange = async () => {
        try {
          const { manifest, errors } = await VaneIconLibrary.files(input.files, role)
          if (!manifest.assets.length) throw Error(errors.map(entry => `${entry.sourcePath} · ${entry.message}`).join('；'))
          const preview = await updateLibrary('icons_apply', { manifest }, true)
          if (!current()) return
          const rows = preview.assets.map(entry => `${entry.sourcePath || entry.name} · ${entry.status === 'add' ? '新增' : '复用'}`)
          const skipped = errors.map(entry => `${entry.sourcePath} · ${entry.message}`)
          confirmTransfer('导入图标', `${preview.added} 张新图标，复用 ${preview.reused} 张。`, async () => {
            const result = await updateLibrary('icons_apply', { manifest })
            library.show(role, 'library')
            const counts = `新增 ${result.added} 张，复用 ${result.reused} 张，更新 ${result.bound} 条绑定，跳过 ${errors.length + result.skipped} 项。`
            vaneFeedback.result(dialog.querySelector('[data-icons-result]'), '最近图标导入详情', [counts, ...skipped])
            return skipped.length ? `导入完成，跳过 ${skipped.length} 项。` : '图标导入完成。'
          }, rows, skipped)
        } catch (error) { if (current()) errorField.textContent = `导入失败。${error.message}` }
      }
      input.click()
    },
  })
  const looks = vaneLooks.mount(dialog.querySelector('#vane-looks'), defaults, {
    read, persist: () => saveSettings(false), exportFile: embedded ? async doc => {
      const info = await (await configurationRequest('appearance-export', { method: 'POST', body: doc })).json()
      return `方案已保存到 ${info.file}`
    } : null, speed: () => motionScale, editorChanged: () => { if (dialog.open) syncMotionControls(read()) },
    motion: () => dialog.open ? field('motion').checked : state.motion,
    ambient: () => ambient,
    applyBackground(settings) {
      ambient = settings.ambient
      effectBrightness = settings.effectBrightness
      state.ambient = ambient
      updateAppearance(read())
    },
    apply(appearance) {
      const settings = { ...read(), ...appearance }
      populate(settings); preview(settings)
    },
  })
  const sync = mountVaneWebDAV(dialog.querySelector('#vane-sync'), {
    writable,
    hasDraft: () => savedDraft !== undefined && fingerprint() !== savedDraft,
    async readback() {
      if (savedDraft === undefined || fingerprint() === savedDraft) {
        await reloadSaved()
        return true
      }
      confirmTransfer('读取已恢复设置', '读取后会放弃此设置页的未保存草稿。', async () => {
        await reloadSaved()
        sync.readbackComplete()
      })
      return false
    },
    async request(action, input) {
      const response = await configurationRequest('webdav', action ? {
        method: 'POST', body: { action, ...input }, signal: AbortSignal.timeout(120_000),
      } : {});
      return response.json();
    },
    async refresh(generation) {
      if (Number.isInteger(generation) && generation === configuration?.generation) return ''
      if (saving || !dialog.open) return ''
      const next = await readPersisted()
      if (saving || !dialog.open || next.generation === configuration?.generation) return ''
      if (savedDraft !== undefined && fingerprint() !== savedDraft) {
        dialog.querySelector('[data-action="refresh"]').hidden = false
        return '当前草稿已保留。可在这里读取已保存的设置。'
      }
      acceptSettings(next)
      return ''
    },
  })
  function loadProviders() {
    if (directoryRead) return directoryRead
    directoryRead = (async () => {
      try {
        const response = await serviceRequest('api/providers')
        if (!response.ok) throw Error('Provider directory unavailable')
        const data = await response.json()
        if (!Array.isArray(data.providers)) throw Error('Invalid provider directory')
        providerDirectory.clear()
        for (const provider of data.providers) {
          if (typeof provider.id !== 'string' || !provider.id || typeof provider.name !== 'string') continue
          const status = provider.enabled === true ? 'enabled' : provider.enabled === false ? 'disabled' : 'unknown'
          providerDirectory.set(provider.id, { name: provider.name, status })
        }
        directoryState = data.complete ? 'ready' : 'partial'
      } catch {
        providerDirectory.clear()
        directoryState = 'partial'
      }
      refreshOpenEndpoints(true)
      render()
    })().finally(() => { directoryRead = null })
    return directoryRead
  }
  async function refreshViewSettings() {
    if (document.documentElement.hasAttribute('data-starting')) return
    if (dialog.open || saving || opening) return
    try {
      const next = await readPersisted(true, true)
      if (!dialog.open && !saving && !opening && next.generation !== configuration?.generation) acceptSettings(next)
    } catch { /* The next settings opening retries the authoritative read. */ }
  }
  window.addEventListener('vane-service-renewed', () => {
    if (dialog.open) message('Vane 服务已更新。保存当前编辑并返回看板后，页面会重新连接。')
  })
  window.addEventListener('focus', refreshViewSettings)
  window.addEventListener('message', event => {
    if (embedded && event.source === parent && event.data?.novadesk === 1 && event.data?.event === 'visibility' && event.data.data?.visible === true) void refreshViewSettings()
  })
  window.addEventListener('vane-viewchange', () => refreshOpenEndpoints())
  void loadProviders()
  setIconOverrides(preferences.overrides)
  updateAppearance(saved)
  render()
  generalFields(saved)
  selectTab('general')
  async function openBoard() {
    try {
      const settingsEntry = new URLSearchParams(location.search).get('settings') === '1'
      const next = await readPersisted(true, !settingsEntry)
      if (!window.pluginStartup.waiting) return
      acceptSettings(next)
      if (!window.pluginStartup.ready()) return
      render()
      if (settingsEntry) {
        if (embedded) parent.postMessage({ novadesk: 1, method: 'size', params: { height: 660 } }, '*')
        await openSettings(true)
      }
    } catch (error) {
      console.error('Vane startup:', error.message)
      window.pluginStartup.fail('未能读取 Vane 配置，请重试。')
    }
  }
  void openBoard()
}
