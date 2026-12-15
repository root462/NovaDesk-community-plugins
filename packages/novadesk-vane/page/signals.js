'use strict'

function routeSignal() {
  const step = playbackStep()
  if (step) {
    const record = traces[state.selected], attempt = record.tries[step.attempt]
    const previous = record.tries[step.attempt - 1]
    const last = step.terminal && step.attempt === record.tries.length - 1
    return {
      phase: last ? 'done' : step.terminal ? 'attempt_done' : 'attempt',
      limited: !last && step.terminal && attempt.httpStatus === 429,
      result: last ? (record.status === 'failure' ? 'failure' : record.status === 'cancel' ? 'cancel' : 'success') : null,
      turn: Boolean(!step.terminal && previous && previous.target !== attempt.target),
      seatChange: Boolean(!step.terminal && previous && previous.target === attempt.target && previous.seat && attempt.seat && previous.seat !== attempt.seat),
      client: record.client, provider: attempt.target,
    }
  }
  if (!state.period.live) return { phase: 'idle' }
  const active = liveFlows().filter(flowInFocus)
  if (active.length) return active.find(flow => flow.phase === 'responding') || active[0]
  if (connection === 'offline') return { phase: 'offline' }
  return terminalSignal || { phase: 'idle' }
}

// An interrupted transition restarts from the currently painted values. The wing clock keeps its phase.
const flightEnergy = { started: .29, attempt: .51, responding: .7, attempt_done: .27, done: .2, dropped: .12, idle: .19, unknown: .15, offline: 0, empty: 0 }
const flightChannels = ['energy', 'turn', 'calm', 'success', 'failure', 'cancel', 'trace-lost']
const flightBlend = { current: null, from: null, target: null, elapsed: 0, previous: null, frame: 0, rate: null }
const blendDuration = 760

function targetsForSignal(signal) {
  const rate = flightBlend.rate
  const energy = signal.phase === 'responding' && Number.isFinite(rate)
    ? .52 + .44 * Math.max(0, Math.min(1, (rate - 20) / 84))
    : flightEnergy[signal.phase]
  return [energy, signal.turn ? 1 : signal.seatChange ? .35 : 0, connection === 'offline' ? 1 : 0,
    Number(signal.result === 'success'), Number(signal.result === 'failure'), Number(signal.result === 'cancel'), Number(signal.phase === 'dropped')]
}

// The settings dialog sits outside #chart, so the sample cannot inherit its bank angle.
let flightSample = null
function setFlightSample(sample) {
  flightSample = sample
  if (sample) {
    for (const key of ['--flight-turn', '--flight-failure']) {
      sample.style.setProperty(key, $('chart').style.getPropertyValue(key))
    }
  }
}

function applyFlight(values) {
  const chart = $('chart')
  flightChannels.forEach((channel, index) => {
    const value = values[index].toFixed(3)
    const key = `--flight-${channel}`
    if (chart.style.getPropertyValue(key) === value) return
    chart.style.setProperty(key, value)
    if (flightSample && (channel === 'turn' || channel === 'failure')) flightSample.style.setProperty(key, value)
  })
  flightBlend.current = values
}

function advanceFlight(now) {
  flightBlend.frame = 0
  if (flightBlend.previous !== null) flightBlend.elapsed += now - flightBlend.previous
  flightBlend.previous = now
  const t = Math.min(1, flightBlend.elapsed / blendDuration)
  const mix = t * t * (3 - 2 * t)
  applyFlight(flightBlend.target.map((value, i) => flightBlend.from[i] + (value - flightBlend.from[i]) * mix))
  if (t < 1) flightBlend.frame = requestAnimationFrame(advanceFlight)
  else flightBlend.previous = null
}

function updateFlight(signal = routeSignal()) {
  const target = targetsForSignal(signal)
  const changed = !flightBlend.target || target.some((value, i) => value !== flightBlend.target[i])
  if (changed) {
    flightBlend.from = flightBlend.current || target
    flightBlend.target = target
    flightBlend.elapsed = 0
    flightBlend.previous = null
  }
  const staticPose = reducedMotion || signal.phase === 'empty'
  if (staticPose || !flightBlend.current || !state.motion || !pageVisible()) {
    cancelAnimationFrame(flightBlend.frame)
    flightBlend.frame = 0
    flightBlend.previous = null
    if (staticPose || !flightBlend.current || changed) {
      applyFlight(target)
      flightBlend.elapsed = blendDuration
    }
  } else if (!flightBlend.frame && flightBlend.elapsed < blendDuration) {
    flightBlend.frame = requestAnimationFrame(advanceFlight)
  }
}

function setFlightRate(rate) {
  if (flightBlend.rate === rate) return
  flightBlend.rate = rate
  updateFlight()
}
