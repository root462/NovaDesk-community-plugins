'use strict'

const dayMs = 86400000
const hourMs = 3600000
const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone
let zone, dateFormat, clockFormat, dayStart = 0, calendarReady = false
function setDisplayZone(timeZone = systemZone, hour = 0) {
  dayStart = Number.isInteger(hour) && hour >= 0 && hour <= 6 ? hour : 0
  if (dateFormat && timeZone === zone) return false
  try { dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }) }
  catch { timeZone = systemZone; dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }) }
  clockFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, timeStyle: 'medium' })
  zone = timeZone
  return true
}
setDisplayZone(systemZone)
const dateParts = at => dateFormat.format(at)
const clockStamp = at => clockFormat.format(at)
const shortStamp = at => `${dateParts(at).slice(5).replace('-', '.')} ${clockStamp(at).slice(0, 5)}`
const periodNames = { '1': '近 1 小时', '6': '近 6 小时', '24': '近 24 小时', today: '今天', yesterday: '昨天', '7d': '近 7 天', '30d': '近 30 天', all: '全部', custom: '自定日期' }

function shiftDay(day, amount) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * dayMs).toISOString().slice(0, 10)
}
function ledgerDay(at) {
  const civil = dateParts(at)
  return dayStart && Number(clockStamp(at).slice(0, 2)) < dayStart ? shiftDay(civil, -1) : civil
}
function ledgerWallTime(at) {
  return Date.parse(`${dateParts(at)}T${clockStamp(at)}Z`) - dayStart * hourMs
}
function ledgerInstant(wall) {
  // NovaDesk uses Go's time.Date in a zone shifted by dayStart. Go checks the
  // offset at its first estimate once more, including for a skipped or repeated hour.
  const estimate = wall + (wall - ledgerWallTime(wall))
  return wall + (estimate - ledgerWallTime(estimate))
}
function dayBoundary(day) {
  return ledgerInstant(Date.parse(`${day}T00:00:00Z`))
}
function addLedgerDays(at, days) {
  // AddDate preserves the actual local hour if a DST gap normalized midnight.
  return ledgerInstant(ledgerWallTime(at) + days * dayMs)
}
function validDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && shiftDay(day, 0) === day
}
function readPeriod(key, from, to) {
  if (!Object.hasOwn(periodNames, key)) key = '24'
  const now = Date.now(), today = ledgerDay(now)
  let start, end = Infinity, request = key
  if (key === 'custom') {
    // A deep link can be tomorrow on this device and already today in NovaDesk.
    if (!validDay(from) || !validDay(to) || from > to || (calendarReady && to > today)) return readPeriod('24')
    start = dayBoundary(from)
    end = addLedgerDays(dayBoundary(to), 1)
    request = `${from}..${to}`
  } else if (key === 'all') start = -Infinity
  else if (key === 'yesterday') {
    const day = shiftDay(today, -1)
    start = dayBoundary(day)
    end = addLedgerDays(start, 1)
    request = `${day}..${day}`
  } else if (key === 'today' || key.endsWith('d')) {
    start = dayBoundary(today)
    if (key !== 'today') start = addLedgerDays(start, 1 - parseInt(key, 10))
  } else {
    start = now - Number(key) * hourMs
    request = `last:${key}h`
  }
  return { key, start, end, from, to, request, label: periodNames[key], live: end > now }
}
function inPeriod(time) {
  return time >= state.period.start && time < state.period.end
}
function applyPeriod(period, { updateURL = true } = {}) {
  stopPlayback(false)
  state.period = period
  if (updateURL) {
    // Preserve the range if the page must reload after a host service handover.
    const url = new URL(location.href)
    url.searchParams.set('window', period.key)
    for (const key of ['from', 'to']) {
      if (period[key]) url.searchParams.set(key, period[key])
      else url.searchParams.delete(key)
    }
    try { history.replaceState(null, '', url) } catch { /* An opaque host can disallow history writes. */ }
  }
  selectArchive()
  if (state.inspect === 'record' && !scopedRequests().some(item => item.id === state.selected)) {
    state.inspect = state.focus ? 'node' : 'overview'
    state.attempt = null
  }
  if (state.focus) {
    state.focus = state.focusPair = null
    state.inspect = 'overview'
  }
  const picker = $('period-picker')
  if (picker.matches(':popover-open')) picker.hidePopover()
  render()
  if (updateURL) {
    $('period-toggle').focus({ preventScroll: true })
    vaneFeedback.show(`统计窗口已切换为${period.label}。`, 'info')
  }
}
function preparePeriodPicker() {
  const picker = $('period-picker'), trigger = $('period-toggle'), form = $('period-form')
  const error = form.querySelector('[data-period-error]')
  const from = form.elements.from, to = form.elements.to
  for (const key of ['all', 'today', 'yesterday', '1', '6', '24', '7d', '30d']) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.window = key
    button.textContent = periodNames[key]
    picker.querySelector('.period-presets').append(button)
  }
  const align = () => {
    const r = trigger.getBoundingClientRect()
    picker.style.left = `${Math.max(8, Math.min(innerWidth - picker.offsetWidth - 8, r.right - picker.offsetWidth))}px`
    picker.style.top = `${Math.max(8, Math.min(innerHeight - picker.offsetHeight - 8, r.bottom + 6))}px`
  }
  for (const input of [from, to]) input.max = ledgerDay(Date.now())
  picker.addEventListener('beforetoggle', event => {
    const open = event.newState === 'open'
    trigger.setAttribute('aria-expanded', String(open))
    if (open) {
      const today = ledgerDay(Date.now())
      for (const input of [from, to]) input.max = today
      from.value = state.period.from || today
      to.value = state.period.to || today
      error.textContent = ''
      to.setCustomValidity('')
    }
  })
  picker.addEventListener('toggle', () => { if (picker.matches(':popover-open')) align() })
  form.addEventListener('input', () => { to.setCustomValidity(''); error.textContent = '' })
  form.addEventListener('invalid', event => { error.textContent = event.target.validationMessage }, true)
  const applyDates = event => {
    event.preventDefault()
    to.setCustomValidity(from.value > to.value ? '结束日期须等于或晚于开始日期' : '')
    if (form.checkValidity()) applyPeriod(readPeriod('custom', from.value, to.value))
    else form.querySelector(':invalid:not(fieldset)')?.focus()
  }
  // NovaDesk embeds pages with allow-scripts. Complete the local selection on
  // button activation because the frame's sandbox blocks native form submission.
  form.querySelector('[type="submit"]').addEventListener('click', applyDates)
  form.addEventListener('submit', applyDates)
  window.addEventListener('resize', () => { if (picker.matches(':popover-open')) align() })
}
