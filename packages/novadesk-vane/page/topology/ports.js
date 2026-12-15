'use strict'

const nodePresence = new WeakMap()
function portTimelineAt(card, now) {
  const phase = nodePresence.get(card)
  if (!phase) return 1
  const progress = Math.min(1, Math.max(0, (now - phase.start) / phase.duration))
  return phase.from + (phase.to - phase.from) * progress
}
// Each band eases independently. The gap between arrival and attachment lets the node settle.
function portStage(time, start, end) {
  const u = Math.max(0, Math.min(1, (time - start) / (end - start)))
  return u * u * (3 - 2 * u)
}
function setNodePresence(card, visible, now, delay = 0) {
  const previous = nodePresence.get(card)
  if (previous?.to === Number(visible)) return
  clearTimeout(previous?.timer)
  const from = previous ? portTimelineAt(card, now) : Number(!visible)
  const to = Number(visible)
  const phase = { from, to, start: now + delay, duration: Math.max(1, Math.abs(to - from) * (visible ? 1050 : 680)) }
  card.style.setProperty('--port-presence', portStage(from, 0, .50))
  nodePresence.set(card, phase)
  card.inert = !visible
  if (!visible) phase.timer = setTimeout(() => {
    const bank = card.parentElement
    card.remove()
    sizeNodeBank(bank)
    requestAnimationFrame(drawWires)
  }, phase.duration)
}
const hubFlightDuration = 1020
const hubBubbleDuration = 340
const hubRippleDuration = hubBubbleDuration + 90
let hubEntranceAt = null
let hubEntranceAnimations = []
function clearHubEntrance() {
  for (const animation of hubEntranceAnimations) animation.cancel()
  hubEntranceAnimations = []
  hubEntranceAt = null
  $('hub-arrival-ring').hidden = true
}
function hubSpiralKeyframes({ offsetWidth: width, offsetHeight: height }) {
  const segments = 48
  const turn = 2 * Math.PI
  let heading = 0
  return Array.from({ length: segments + 1 }, (_, step) => {
    if (step === segments) return { opacity: 1, transform: `translate(0, 0) rotate(${turn}rad) rotateX(0rad) scale(1)` }
    const progress = step / segments
    const radius = (1 - progress) ** 1.27
    const angle = -2.25 + turn * (1 - radius)
    const x = 1.66 * width * radius * Math.cos(angle)
    const y = 1.07 * height * radius * Math.sin(angle)
    // Follow the tangent. Rolling around the bird's forward axis turns its visible flank without reversing the beak.
    const dx = 1.66 * width * (-Math.cos(angle) - turn * radius * Math.sin(angle))
    const dy = 1.07 * height * (-Math.sin(angle) + turn * radius * Math.cos(angle))
    const delta = Math.atan2(dy, dx) - heading
    heading += Math.atan2(Math.sin(delta), Math.cos(delta))
    const roll = Math.PI * portStage(-dx / Math.hypot(dx, dy), -.35, .35)
    const approach = portStage(progress, .90, 1)
    const facing = heading + (turn - heading) * approach
    const scale = .16 + .84 * progress ** .86
    return {
      opacity: portStage(progress, 0, .16),
      transform: `translate(${x}px, ${y}px) rotate(${facing}rad) rotateX(${roll}rad) scale(${scale})`,
    }
  })
}
function playHubEntrance() {
  clearHubEntrance()
  if (!routeClockRuns()) return
  const gateway = $('gateway')
  $('hub-arrival-ring').hidden = false
  function animate(selector, keyframes, duration, delay = 0) {
    const animation = gateway.querySelector(selector).animate(keyframes, { duration, delay, fill: 'backwards' })
    hubEntranceAnimations.push(animation)
  }
  hubEntranceAt = performance.now()
  animate('.hub', hubSpiralKeyframes(gateway.querySelector('.hub')), hubFlightDuration)
  animate('.hub-lens', [
    { opacity: 0, transform: 'scale(.52)', easing: 'cubic-bezier(.17,.76,.39,1)' },
    { opacity: 1, transform: 'scale(1.04)', offset: .76, easing: 'ease-out' },
    { opacity: 1, transform: 'none' },
  ], hubBubbleDuration, hubFlightDuration)
  animate('.hub-arrival-ring', [
    { opacity: 0, transform: 'scale(.62)', easing: 'ease-out' },
    { opacity: .78, transform: 'scale(.98)', offset: .33, easing: 'ease-out' },
    { opacity: 0, transform: 'scale(1.38)' },
  ], hubRippleDuration, hubFlightDuration)
  animate('.hub-caption', [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 210, hubFlightDuration + 125)
}
function hubEntranceReadyAt() {
  return hubEntranceAt === null ? 0 : hubEntranceAt + hubFlightDuration + hubRippleDuration
}
function staggerNodeArrivals(cards) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const card = cards[i]
    cards[i] = cards[j]
    cards[j] = card
  }
  const now = Math.max(performance.now(), hubEntranceReadyAt())
  const spacing = Math.min(88, 520 / Math.max(1, cards.length - 1))
  cards.forEach((card, index) => {
    nodePresence.delete(card)
    setNodePresence(card, true, now, index * spacing)
  })
}
function sizeNodeBank(bank) {
  bank.style.setProperty('--rendered-nodes', Math.max(1, bank.childElementCount))
}
function renderNodeBank(bank, ids, role, rows, peers, current, record, live, arrivals) {
  const previous = new Map([...bank.children].map(button => [button.dataset.node, button]))
  const animate = routeClockRuns(), now = performance.now()
  const active = ids.map(id => {
    const existing = previous.get(id)
    const button = card(existing, id, role, rows, peers, current, record, live)
    previous.delete(id)
    if (animate && !existing) arrivals.push(button)
    else if (animate && button.inert) setNodePresence(button, true, now)
    else if (!animate) {
      clearTimeout(nodePresence.get(button)?.timer)
      nodePresence.delete(button)
      button.inert = false
    }
    return button
  })
  // Retain an exiting port at its old slot until the card and its edge have faded.
  for (const removed of previous.values()) {
    if (!animate) { clearTimeout(nodePresence.get(removed)?.timer); removed.remove(); continue }
    const index = Array.prototype.indexOf.call(bank.children, removed)
    active.splice(index, 0, removed)
    setNodePresence(removed, false, now)
  }
  active.forEach((button, index) => {
    if (bank.children[index] !== button) bank.insertBefore(button, bank.children[index] || null)
  })
  sizeNodeBank(bank)
}
function turningCurve(edge, seconds) {
  const a = edge.entry ? edge.port : edge.hub, b = edge.entry ? edge.hub : edge.port
  const dx = b.x - a.x, dy = b.y - a.y
  const tide = seconds * (.42 + edge.frequency * .065) + edge.phase
  const depth = edge.depth
  // Two smooth cubics share a wandering bend. Only the bend and its tangent drift;
  // the outer rim and the point hidden under the hub disk keep horizontal tangents.
  const slide = .49 + .073 * Math.sin(tide * .72) + .026 * Math.sin(tide * 1.26 + edge.phase)
  const progress = slide * slide * (3 - 2 * slide)
  const bow = depth * (.80 * Math.sin(tide) + .32 * Math.sin(tide * .59 + 1.8) + .13 * Math.sin(tide * 1.57 + edge.phase))
  const lateral = depth * (.35 * Math.sin(.69 * tide + .9) + .20 * Math.sin(1.22 * tide + edge.phase))
  const mx = a.x + dx * slide + lateral, my = a.y + dy * progress + bow
  const dxBend = dx * (.115 + .022 * Math.sin(tide * .84 + 1))
  const dyBend = dy * .235 + depth * .40 * Math.sin(tide * .79 + 1.7)
  const handle = dx * (.194 + .014 * Math.sin(tide * .54 + edge.phase))
  const c = edge.controls
  c[0] = a.x; c[1] = a.y
  c[2] = a.x + handle; c[3] = a.y
  c[4] = mx - dxBend; c[5] = my - dyBend
  c[6] = mx; c[7] = my
  c[8] = mx + dxBend; c[9] = my + dyBend
  c[10] = b.x - handle; c[11] = b.y
  c[12] = b.x; c[13] = b.y
  if (edge.link >= 1) return `M${a.x},${a.y} C${c[2]},${c[3]} ${c[4]},${c[5]} ${mx},${my} C${c[8]},${c[9]} ${c[10]},${c[11]} ${b.x},${b.y}`
  if (edge.link <= 0) return ''
  // Reveal a prefix from the moving node. Splitting the cubic keeps the tip on the final curve.
  const step = edge.entry ? 2 : -2
  let k = edge.entry ? 0 : 12
  let path = `M${c[k]},${c[k + 1]}`
  for (let remaining = edge.link * 2; remaining > 0; remaining -= 1, k += 3 * step) {
    const u = Math.min(1, remaining), v = 1 - u
    const part = axis => {
      const i = k + axis
      const p = c[i] * v + c[i + step] * u
      const q = c[i + step] * v + c[i + 2 * step] * u
      const r = c[i + 2 * step] * v + c[i + 3 * step] * u
      const pq = p * v + q * u
      return [p, pq, pq * v + (q * v + r * u) * u]
    }
    const x = part(0), y = part(1)
    path += ` C${x[0]},${y[0]} ${x[1]},${y[1]} ${x[2]},${y[2]}`
  }
  return path
}
// Extend the hub-to-slot ray past the plot until the whole node clears one side.
function arrivalOffset(cx, cy, cardRect, bounds, entry) {
  let dx = cx - hubMotion.centerX
  const dy = cy - hubMotion.centerY
  if (Math.abs(dx) + Math.abs(dy) < .01) dx = entry ? -1 : 1
  const left = cardRect.left - bounds.left, top = cardRect.top - bounds.top
  const gap = 8
  const toSide = dx > 0 ? (bounds.width - left + gap) / dx
    : dx < 0 ? (left + cardRect.width + gap) / -dx : Infinity
  const toEnd = dy > 0 ? (bounds.height - top + gap) / dy
    : dy < 0 ? (top + cardRect.height + gap) / -dy : Infinity
  const scale = Math.max(0, Math.min(toSide, toEnd))
  return { x: dx * scale, y: dy * scale }
}
function paintPort(edge, t, now, hubReady) {
  const beat = t * edge.frequency + edge.phase
  // One displacement drives the figure, label, reading and attachment. The touch target stays still.
  const blend = Math.exp(-Math.max(0, now - edge.relayoutAt) / 135)
  const timeline = portTimelineAt(edge.card, now)
  const presence = portStage(timeline, 0, .50)
  const travel = 1 - presence
  const x = edge.arrival.x * travel + edge.relayoutX * blend + edge.amplitude * (.54 * Math.sin(beat * .69 + edge.phase) + .18 * Math.sin(beat * 1.14))
  const y = edge.arrival.y * travel + edge.relayoutY * blend + edge.amplitude * (Math.sin(beat) + .22 * Math.sin(beat * 1.38 + edge.phase * .7))
  const shift = edge.offset
  edge.linkReadiness = hubReady ? portStage(timeline, .56, .93) : 0
  edge.traffic = hubReady ? portStage(timeline, .93, 1) : 0
  edge.liveTraffic = 0
  if (edge.presence !== presence) {
    edge.presence = presence
    edge.card.style.setProperty('--port-presence', presence)
    edge.light.style.setProperty('--port-presence', presence)
  }
  edge.driftX = x - edge.relayoutX * blend
  edge.driftY = y - edge.relayoutY * blend
  shift.x = Math.round(x * 100) / 100
  shift.y = Math.round(y * 100) / 100
  const transform = `translate(${shift.x}px, ${shift.y}px)`
  if (edge.transform !== transform) {
    // Keep the hit target fixed. Inherited per-frame CSS variables invalidate the whole card.
    for (const part of edge.driftingParts) part.style.transform = transform
    edge.transform = transform
  }
  edge.port.x = edge.x + shift.x
  edge.port.y = edge.y + shift.y
  edge.light.style.transform = `translate(${edge.port.x + edge.centerOffset}px, ${edge.port.y}px)`
}
function paintBranch(edge, t) {
  if (!edge.connected) return
  // A shared branch can open as soon as one of its matching routes is ready.
  let peerReadiness = edge.gatewayOnly ? 1 : 0
  for (const peer of edge.partners) peerReadiness = Math.max(peerReadiness, peer.linkReadiness)
  edge.link = Math.min(edge.linkReadiness, peerReadiness)
  const d = turningCurve(edge, t)
  if (edge.d !== d) {
    edge.d = d
    edge.wire.setAttribute('d', d)
    if (edge.livePort) {
      edge.livePort.setAttribute('cx', edge.port.x)
      edge.livePort.setAttribute('cy', edge.port.y)
    }
  }
}
