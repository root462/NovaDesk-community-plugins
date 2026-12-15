'use strict'

// A role supplies the statuses, eligible nodes and metrics. The picker only manages the selection UI.
let vanePickerCount = 0
function mountVaneNodePicker(host, { role, label, entries, eligible, statuses, getIcon, onChange, sortOptions = { name: '名称升序', requests: '请求数最多', tokens: 'Token 最多' }, mode = 'multiple', selectedLabel = '已固定', emptyMessage }) {
  const instance = ++vanePickerCount
  const multiple = mode === 'multiple'
  host.innerHTML = `
    <button type="button" class="vane-node-picker-trigger" data-mode="${mode}" aria-haspopup="dialog" aria-controls="vane-pick-${instance}">
      <span class="vane-node-picker-label"></span>
      <span class="vane-node-picker-summary"></span>
      ${multiple ? '<span class="vane-node-picker-count"></span>' : ''}
    </button>
    <dialog class="vane-node-picker" data-mode="${mode}" id="vane-pick-${instance}" aria-labelledby="vane-pick-title-${instance}">
      <header class="vane-node-picker-head"><h3 id="vane-pick-title-${instance}"></h3>${multiple ? '' : '<button type="button" data-picker-close>关闭</button>'}</header>
      <div class="vane-node-picker-controls">
        <input type="search" placeholder="搜索名称或 ID" autofocus>
        <select data-node-filter></select>
        <select data-node-sort aria-label="节点选择器排序">
        </select>
      </div>
      <div role="status" class="vane-node-picker-results"></div>
      <div class="vane-node-picker-list" role="${multiple ? 'group' : 'radiogroup'}"></div>
      ${multiple ? `<footer class="vane-node-picker-selection" aria-label="已选择">
        <div class="vane-node-picker-selection-head">
          <div><strong>已选择</strong><span class="vane-node-picker-quota" role="status" aria-atomic="true"></span></div>
          <span class="vane-node-picker-limit" role="status"></span>
        </div>
        <div class="vane-node-picker-selected"></div>
        <div class="vane-node-picker-actions">
          <small>拖动排序，点击移除 · Alt + ← / →</small>
          <button type="button" data-picker-close>完成</button>
        </div>
      </footer>` : ''}
    </dialog>`
  const picker = host.querySelector('dialog'), trigger = host.querySelector('.vane-node-picker-trigger')
  const search = picker.querySelector('input'), filter = picker.querySelector('[data-node-filter]'), sort = picker.querySelector('[data-node-sort]')
  const list = picker.querySelector('.vane-node-picker-list')
  const summary = trigger.querySelector('.vane-node-picker-summary')
  const count = trigger.querySelector('.vane-node-picker-count')
  const tray = picker.querySelector('.vane-node-picker-selected')
  const quota = picker.querySelector('.vane-node-picker-quota')
  const results = picker.querySelector('.vane-node-picker-results')
  const limitMessage = picker.querySelector('.vane-node-picker-limit')
  trigger.querySelector('.vane-node-picker-label').textContent = label
  picker.querySelector('h3').textContent = `选择${label}节点`
  search.setAttribute('aria-label', `搜索${label}`)
  filter.setAttribute('aria-label', `筛选${label}状态`)
  list.setAttribute('aria-label', `${label}节点`)
  filter.replaceChildren(new Option('全部状态', 'all'), ...(multiple ? [new Option(selectedLabel, 'fixed')] : []),
    ...Object.entries(statuses).map(([key, name]) => new Option(name, key)))
  filter.value = eligible
  sort.replaceChildren(...Object.entries(sortOptions).map(([key, name]) => new Option(name, key)))
  if (sort.length < 2) sort.remove()
  mountVaneSelects(picker)
  let state = { selected: [], limit: 4, tallies: new Map() }
  const byName = (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  let byId = new Map(entries.map(entry => [entry.key, entry]))
  function itemIcon(entry) {
    const image = document.createElement('img')
    image.src = getIcon(entry)
    image.alt = ''
    image.loading = 'lazy'
    return image
  }
  function makeChip(key, chip) {
    const entry = byId.get(key)
    chip.className = 'vane-node-picker-chip'
    chip.append(itemIcon(entry), entry.name)
    return chip
  }
  const selectionCount = () => Number.isFinite(state.limit) ? `${state.selected.length}/${state.limit}` : `${state.selected.length} 项`
  function drawSummary() {
    const chips = state.selected.map(key => makeChip(key, document.createElement('span')))
    summary.replaceChildren(...(chips.length ? chips : ['选择节点']))
    if (count) count.textContent = selectionCount()
  }
  function drawSelected() {
    const chips = state.selected.map(key => {
      const chip = makeChip(key, document.createElement('button'))
      chip.type = 'button'
      chip.dataset.selectedNode = key
      chip.setAttribute('aria-label', `移除 ${byId.get(key).name}`)
      chip.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight')
      return chip
    })
    tray.replaceChildren(...(chips.length ? chips : ['尚未选择节点']))
    const count = selectionCount()
    if (quota.textContent !== count) quota.textContent = count
    quota.toggleAttribute('data-full', state.selected.length >= state.limit)
  }
  function publish(selected, focusKey) {
    onChange(role, selected)
    if (focusKey) (tray.querySelector(`[data-selected-node="${CSS.escape(focusKey)}"]`) || search).focus({ preventScroll: true })
  }
  function moveSelected(key, index) {
    const from = state.selected.indexOf(key)
    if (index < 0 || index >= state.selected.length || index === from) return
    const selected = [...state.selected]
    selected.splice(from, 1)
    selected.splice(index, 0, key)
    publish(selected, key)
  }
  function drawList(focusKey) {
    if (!picker.open) return
    const term = search.value.trim().toLocaleLowerCase()
    const status = filter.value
    const selected = new Set(state.selected)
    const metric = sort.value
    const atLimit = multiple && selected.size >= state.limit
    const eligibleLabel = statuses[eligible]
    const matches = entries.filter(entry => (status === 'all' || (status === 'fixed' ? selected.has(entry.key) : entry.status === status)) &&
      [entry.name, entry.id, entry.supplierName || '', ...(entry.aliases || [])].some(value => value.toLocaleLowerCase().includes(term)))
    matches.sort((a, b) => {
      if (metric === 'name') return byName(a, b)
      return (state.tallies.get(b.key)?.[metric] ?? 0) - (state.tallies.get(a.key)?.[metric] ?? 0) || byName(a, b)
    })
    let focusTarget
    list.replaceChildren(...matches.map(entry => {
      const row = document.createElement('label'), text = document.createElement('span'), name = document.createElement('strong')
      const statusLabel = document.createElement('small'), check = document.createElement('input')
      row.className = 'vane-node-picker-option'
      row.dataset.nodeChoice = entry.key
      row.dataset.nodeStatus = entry.status
      text.className = 'vane-node-picker-identity'
      name.textContent = entry.name
      statusLabel.textContent = statuses[entry.status]
      text.append(name)
      if (entry.name.toLocaleLowerCase() !== entry.id.toLocaleLowerCase()) {
        const id = document.createElement('small')
        id.textContent = entry.id
        text.append(id)
      }
      check.type = multiple ? 'checkbox' : 'radio'
      if (!multiple) check.name = `vane-pick-value-${instance}`
      check.value = entry.key
      check.checked = selected.has(entry.key)
      const allowed = eligible === 'all' || entry.status === eligible
      check.disabled = !check.checked && (!allowed || atLimit)
      check.setAttribute('aria-label', entry.name)
      if (check.disabled) row.title = !allowed ? (multiple && Number.isFinite(state.limit) ? `可固定${eligibleLabel}的${label}` : statuses[entry.status]) : '已达到这一侧的固定上限'
      if (entry.key === focusKey) focusTarget = check
      row.append(itemIcon(entry), text, statusLabel, check)
      return row
    }))
    results.textContent = matches.length ? `${matches.length} 个节点` : emptyMessage?.(status, term) || '没有符合条件的节点'
    if (limitMessage) limitMessage.textContent = atLimit ? '固定名额已满' : ''
    if (focusKey) (focusTarget || search).focus({ preventScroll: true })
  }
  const redrawList = () => { drawList(); list.scrollTop = 0 }
  search.addEventListener('input', redrawList)
  filter.addEventListener('change', redrawList)
  sort.addEventListener('change', redrawList)
  function chooseOne(check) {
    if (multiple || !picker.open || !check.matches('input:checked') || check.disabled) return
    picker.close()
    onChange(role, [check.value])
  }
  list.addEventListener('click', event => chooseOne(event.target))
  list.addEventListener('change', event => {
    const check = event.target
    if (!multiple) return chooseOne(check)
    if (check.checked && (state.selected.length >= state.limit || byId.get(check.value)?.status !== eligible)) {
      check.checked = false
      return
    }
    const selected = check.checked ? [...state.selected, check.value] : state.selected.filter(key => key !== check.value)
    onChange(role, selected)
  })
  let drag, suppressPointerClick = false
  tray?.addEventListener('pointerdown', event => {
    const chip = event.target.closest('[data-selected-node]')
    if (!chip || event.button !== 0 || !event.isPrimary) return
    suppressPointerClick = false
    drag = { pointer: event.pointerId, chip, x: event.clientX, y: event.clientY, active: false, target: null }
    chip.setPointerCapture(event.pointerId)
  })
  tray?.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId) return
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return
    drag.active = true
    drag.chip.dataset.dragging = ''
    drag.target?.removeAttribute('data-drop-target')
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-selected-node]')
    drag.target = target && tray.contains(target) && target !== drag.chip ? target : null
    if (drag.target) drag.target.dataset.dropTarget = ''
  })
  function endDrag(event) {
    if (drag?.pointer !== event.pointerId) return
    const { active, chip, target } = drag
    drag = null
    chip.removeAttribute('data-dragging')
    target?.removeAttribute('data-drop-target')
    if (!active) return
    suppressPointerClick = true
    if (event.type === 'pointerup' && target) moveSelected(chip.dataset.selectedNode, state.selected.indexOf(target.dataset.selectedNode))
  }
  tray?.addEventListener('pointerup', endDrag)
  tray?.addEventListener('pointercancel', endDrag)
  tray?.addEventListener('lostpointercapture', endDrag)
  tray?.addEventListener('click', event => {
    if (suppressPointerClick && event.detail) return
    const key = event.target.closest('[data-selected-node]')?.dataset.selectedNode
    if (!key) return
    const index = state.selected.indexOf(key), remaining = state.selected.filter(id => id !== key)
    publish(remaining, remaining[Math.min(index, remaining.length - 1)])
    if (!remaining.length) search.focus({ preventScroll: true })
  })
  tray?.addEventListener('keydown', event => {
    const key = event.target.dataset.selectedNode
    if (!key || !event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    moveSelected(key, state.selected.indexOf(key) + (event.key === 'ArrowLeft' ? -1 : 1))
  })
  trigger.addEventListener('click', () => {
    picker.showModal()
    if (multiple) drawSelected()
    drawList()
    search.focus({ preventScroll: true })
  })
  picker.querySelector('[data-picker-close]').addEventListener('click', () => picker.close())
  picker.addEventListener('close', () => {
    if (!picker.open && (host.closest('dialog')?.open ?? true)) trigger.focus({ preventScroll: true })
  })
  picker.addEventListener('keydown', event => {
    if (!multiple && event.target.matches('input[type=radio]:enabled') && [' ', 'Enter'].includes(event.key)) {
      event.preventDefault()
      event.target.checked = true
      chooseOne(event.target)
      return
    }
    if (event.key !== 'Escape' || !picker.open) return
    event.preventDefault()
    event.stopPropagation()
    picker.close()
  })
  return {
    update(next) {
      const focused = picker.open && list.contains(document.activeElement) ? document.activeElement.value : undefined
      if (next.entries) {
        entries = next.entries
        byId = new Map(entries.map(entry => [entry.key, entry]))
      }
      state = next
      drawSummary()
      if (picker.open) {
        if (multiple) drawSelected()
        drawList(focused)
      }
    },
    close() { if (picker.open) picker.close() },
    destroy() {
      if (picker.open) picker.close()
      host.replaceChildren()
    },
  }
}
