'use strict'

function nodeBanks(rows, live, display, record, focus) {
  const banks = {}
  for (const role of ['client', 'provider']) {
    const tallies = new Map()
    for (const row of rows) {
      const id = row[role]
      const tally = tallies.get(id) || { requests: 0, tokens: 0, recent: 0 }
      tally.requests += row.count
      tally.tokens += row.tokens ?? 0
      tally.recent = Math.max(tally.recent, row.at)
      tallies.set(id, tally)
    }
    const pins = [...new Set(display.pins[role].map(id => endpoint(role, id, providerDirectory.get(id)?.name, false)))]
    const candidates = new Set([...tallies.keys(), ...live.map(flow => flow[role]).filter(Boolean), ...pins])
    if (role === 'provider' && display.showIdle) for (const [id, channel] of providerDirectory) if (channel.status === 'enabled') candidates.add(endpoint(role, id, channel.name, false))
    const byName = (a, b) => nameOf(a).localeCompare(nameOf(b)) || a.localeCompare(b)
    const ranked = [...candidates].filter(id => !pins.includes(id)).sort((a, b) => {
      const metric = display.sort
      return (metric === 'name' ? 0 : (tallies.get(b)?.[metric] ?? 0) - (tallies.get(a)?.[metric] ?? 0)) || byName(a, b)
    })
    const ordered = [...pins, ...ranked]
    const required = record ? (role === 'client' ? [record.client] : [...record.nodes].filter(id => id !== record.client)) : []
    if (focus && focus !== 'gateway' && nodes[focus]?.role === role) required.push(focus)
    // Keep the fixed nodes and inspected path accessible when the ordinary cutoff is low.
    const visible = ordered.slice(0, display.limit)
    for (const id of required) {
      if (visible.includes(id)) continue
      const replace = visible.findLastIndex(candidate => !pins.includes(candidate) && !required.includes(candidate))
      if (replace >= 0 && visible.length >= display.limit) visible.splice(replace, 1)
      visible.push(id)
    }
    // The focus can also be a trace-only node while its ledger row is still pending.
    const displayOrder = [...new Set([...ordered, ...required])]
    banks[role] = { visible: displayOrder.filter(id => visible.includes(id)), overflow: ordered.filter(id => !visible.includes(id)), total: displayOrder.length, tallies }
  }
  return banks
}
function renderNodeOverflow(banks) {
  const trigger = $('node-overflow-toggle'), list = $('node-overflow')
  const count = banks.client.overflow.length + banks.provider.overflow.length
  trigger.hidden = count === 0
  if (!count) {
    if (list.matches(':popover-open')) list.hidePopover()
    return
  }
  trigger.textContent = `其他 ${count} 个节点`
  list.innerHTML = Object.entries(banks).filter(([, bank]) => bank.overflow.length).map(([role, bank]) => `
    <section><h4>${role === 'client' ? 'Agent' : '供应商'}</h4>
      ${bank.overflow.map(id => `<button type="button" data-node="${id}"><span>${nameOf(id)}</span><small>${number(bank.tallies.get(id)?.requests ?? 0)} 个请求</small></button>`).join('')}
    </section>`).join('')
}
