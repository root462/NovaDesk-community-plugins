'use strict'

// Keep the select as the form value and draw the same options in a themed popup.
const vaneSelects = new WeakMap()
function mountVaneSelects(root) {
  if (!HTMLElement.prototype.showPopover) return
  for (const select of root.querySelectorAll('select')) {
    if (vaneSelects.has(select)) continue
    const shell = document.createElement('span')
    shell.className = 'vane-select'
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.className = 'vane-select-trigger'
    trigger.setAttribute('aria-haspopup', 'listbox')
    trigger.setAttribute('aria-expanded', 'false')
    const value = document.createElement('span')
    const menu = document.createElement('div')
    menu.className = 'vane-select-menu'
    menu.setAttribute('popover', 'auto')
    menu.id = `vane-select-${vaneSelectCount++}`
    menu.setAttribute('role', 'listbox')
    const label = select.getAttribute('aria-label') || select.labels[0]?.querySelector('strong, span')?.textContent.trim() || '选项'
    menu.setAttribute('aria-label', label)
    trigger.setAttribute('aria-controls', menu.id)
    trigger.append(value)
    shell.append(trigger, menu)
    select.after(shell)
    select.hidden = true
    const sync = () => {
      value.textContent = select.selectedOptions[0]?.text || ''
      trigger.disabled = select.disabled
      trigger.setAttribute('aria-label', `${label}，${value.textContent}`)
      if (select.disabled && menu.matches(':popover-open')) menu.hidePopover()
    }
    vaneSelects.set(select, sync)
    new MutationObserver(sync).observe(select, { attributes: true, childList: true, subtree: true })
    select.addEventListener('change', sync)
    const focus = index => menu.querySelectorAll('button:not(:disabled)')[index]?.focus({ preventScroll: true })
    function position() {
      const rect = trigger.getBoundingClientRect()
      const width = Math.min(innerWidth - 16, Math.max(rect.width, 154))
      menu.style.width = `${width}px`
      menu.style.left = `${Math.min(rect.left, innerWidth - width - 8)}px`
      const below = innerHeight - rect.bottom - 8
      const above = rect.top - 8
      menu.style.maxHeight = `${Math.min(270, Math.max(42, Math.max(below, above)))}px`
      menu.style.top = `${below >= menu.offsetHeight + 5 || below >= above ? rect.bottom + 5 : Math.max(8, rect.top - menu.offsetHeight - 5)}px`
    }
    function open() {
      const makeOption = option => {
        const item = document.createElement('button')
        item.type = 'button'
        item.textContent = option.text
        item.disabled = option.disabled || Boolean(option.closest('optgroup')?.disabled)
        item.dataset.value = option.value
        item.setAttribute('role', 'option')
        item.setAttribute('aria-selected', String(option.selected))
        return item
      }
      const entries = [...select.children].filter(element => !element.hidden).flatMap(element => {
        if (element.tagName === 'OPTION') return [makeOption(element)]
        if (element.tagName !== 'OPTGROUP') return []
        const options = [...element.children].filter(option => !option.hidden)
        if (!options.length) return []
        const group = document.createElement('div'), heading = document.createElement('span')
        group.setAttribute('role', 'group')
        group.setAttribute('aria-label', element.label)
        heading.className = 'vane-select-group-label'
        heading.textContent = element.label
        heading.setAttribute('aria-hidden', 'true')
        group.append(heading, ...options.map(makeOption))
        return [group]
      })
      menu.replaceChildren(...entries)
      if (!menu.childElementCount) return
      menu.showPopover()
      position()
      const selected = menu.querySelector('[aria-selected="true"]:not(:disabled)')
      selected?.focus({ preventScroll: true })
      selected?.scrollIntoView({ block: 'nearest' })
      if (!selected) focus(0)
    }
    trigger.addEventListener('click', () => menu.matches(':popover-open') ? menu.hidePopover() : open())
    trigger.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
      event.preventDefault()
      open()
    })
    menu.addEventListener('toggle', () => {
      trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open')))
    })
    menu.addEventListener('click', event => {
      const item = event.target.closest('[data-value]')
      if (!item) return
      select.value = item.dataset.value
      menu.hidePopover()
      trigger.focus({ preventScroll: true })
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    menu.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        menu.hidePopover()
        trigger.focus({ preventScroll: true })
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const options = [...menu.querySelectorAll('button:not(:disabled)')]
        const current = options.indexOf(document.activeElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : Math.max(0, Math.min(options.length - 1, current + (event.key === 'ArrowUp' ? -1 : 1)))
        options[next]?.focus({ preventScroll: true })
        options[next]?.scrollIntoView({ block: 'nearest' })
      } else if (event.key === 'Tab') {
        menu.hidePopover()
        trigger.focus({ preventScroll: true })
      }
    })
    window.addEventListener('resize', () => { if (menu.matches(':popover-open')) position() })
    sync()
  }
}
let vaneSelectCount = 0
function syncVaneSelects(root) {
  for (const select of root.querySelectorAll('select')) vaneSelects.get(select)?.()
}
