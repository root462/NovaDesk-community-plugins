'use strict'

// The bird and its lens see the same light positions in plot coordinates.
function createPlumage(bird) {
  // Only the playing sample gets live joints. The board owns the clock and light field.
  const board = bind(bird)
  let preview
  let key, phase, limited = false, elapsed = 0, exposure = 0
  let tailLight = 0, wingLight = 0, tailX = 18, amber = 0

  function signal(next, identity) {
    if (identity === key) return
    key = identity
    phase = next.phase
    limited = Boolean(next.limited)
    elapsed = exposure = 0
  }

  function paint(hub, radius, lights, replay, dt, still, energy) {
    const settle = still || phase === 'offline' || phase === 'empty'
    const mix = settle ? 1 : -Math.expm1(-dt / 84)
    elapsed += dt
    // An attempt illuminates the glass once. A replay supplies its own moving marker.
    // Sustained output uses the stream's fronts, including their actual speed and fade.
    let incident = lights
    if (phase === 'attempt' && !replay && !settle && elapsed < 840) {
      const t = elapsed / 840
      incident = [...lights, { x: hub.x + (2.4 * t - 1.2) * radius, y: hub.y + .08 * radius,
        strength: Math.sin(Math.PI * t) ** 2 }]
    }
    let onTail = 0, onWing = 0, position = 0
    for (const light of incident) {
      const u = (light.x - hub.x) / radius, v = (light.y - hub.y) / radius
      const t = light.strength * Math.exp(-3.7 * ((u + .43) ** 2 + (v - .17) ** 2))
      onTail += t
      onWing += light.strength * Math.exp(-4.2 * ((u - .10) ** 2 + (v + .03) ** 2))
      position += t * Math.max(0, Math.min(85, 83 * (u + .94)))
    }
    const gain = phase === 'responding' ? .28 + .72 * Math.exp(-exposure / 460) : 1
    exposure += dt * Math.min(1, onTail + onWing)
    tailLight += ((settle ? 0 : Math.min(1, onTail) * gain) - tailLight) * mix
    wingLight += ((settle ? 0 : Math.min(1, onWing) * gain) - wingLight) * mix
    if (onTail > .001) tailX += (position / onTail - tailX) * mix
    amber += (Number(limited) - amber) * (settle ? 1 : -Math.expm1(-dt / 245))

    vaneBirdMotion.paint(dt, still, energy, board, preview)
    return incident
  }

  function previewBird(sample) {
    setFlightSample(sample)
    preview = sample ? bind(sample) : null
  }

  function bind(bird) {
    const near = bird.querySelector('.bird-near-wing'), far = bird.querySelector('.bird-far-wing')
    const coverts = bird.querySelector('.bird-scapular')
    const hand = bird.querySelector('.bird-wingtip'), tail = bird.querySelector('.bird-tail')
    const body = bird.querySelector('.bird-lift'), face = bird.querySelector('.quill-face')
    const tailCatch = bird.querySelector('.tail-catch'), primary = bird.querySelector('.primary-catch')
    const shoulder = bird.querySelector('.shoulder-catch')
    const tailBand = bird.querySelector('[id$=lens-tail-flash]'), wingBand = bird.querySelector('[id$=lens-wing-flash]')
    const eye=bird.querySelector('.bird-eye')
    const feathers=tail.querySelectorAll(':scope > path')
    return function draw(fold, farFold, trim, wrist, fan, blink, land=0, branch=0) {
      const tip=wrist/100, spread=1-fold, sweep=56*fold
      const recovery=Math.max(0,tip-fold)
      const offer=(from,to)=>from+branch*(to-from)
      coverts.style.transform = `rotate(${offer(5 - sweep * .74,-24)}deg) scale(${1-.06*branch},${offer(1 - .28 * fold,.73)})`
      near.style.transform = `rotate(${offer(9 - sweep,-30-1.8*(tip-.88)*16)}deg) scale(${1-.17*branch},${offer(1 - .23 * fold - .26*land,.54)})`
      far.style.transform = `translate(${-10*farFold}px,${7*farFold*farFold+6*branch}px) rotate(${-7+48*farFold}deg) scale(${1-.39*farFold-.36*land},${1-.58*farFold-.34*land})`
      hand.style.transform = `rotate(${3-21*tip}deg) scale(${1-.09*tip-.17*recovery-.23*land},${1-.35*recovery-.28*land})`
      tail.style.transform = `rotate(${trim}deg)`
      feathers[1].style.transform = `rotate(${fan*.72}deg)`
      feathers[2].style.transform = `rotate(${-fan*.65}deg)`
      eye.style.transform=`scaleY(${1-.94*blink})`
      body.style.transform = `translate(${tip*1.8}px,${1-tip*4}px) rotate(${.8-tip*2.6}deg)`

      // The broad colour shift comes from the angle. Only one feather carries the silver edge.
      face.style.stopColor = `rgb(${27 + 24 * spread},${66 + 88 * spread},${111 + 41 * spread})`
      tailCatch.style.opacity = tailLight.toFixed(3)
      primary.style.opacity = (.13 + .32 * spread + .48 * spread * wingLight).toFixed(3)
      shoulder.style.opacity = Math.min(1, .04 + .77 * wingLight + .70 * amber).toFixed(3)
      shoulder.style.stroke = `rgb(${175 + 74 * amber},${245 - 65 * amber},${222 - 111 * amber})`
      tailBand.setAttribute('gradientTransform', `translate(${tailX.toFixed(2)} 0)`)
      wingBand.setAttribute('gradientTransform', `translate(0 ${(8 + 37 * fold + 8 * wingLight).toFixed(2)}) scale(1 ${(.48 + .67 * spread).toFixed(3)})`)
    }
  }
  return { signal, paint, previewBird }
}
