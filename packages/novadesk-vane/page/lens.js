// Material study. The backdrop and the lenses sample the same painted light field.
const lensStudy = new URLSearchParams(location.search).get('design') === 'classic' ? null : createLensStudy()

function createLensStudy() {
  document.documentElement.dataset.design = 'lens'
  const stage = document.createElement('canvas')
  stage.className = 'glass-field'
  const field = stage.getContext('2d')
  stage.setAttribute('aria-hidden', 'true')
  document.body.prepend(stage)
  const plumage = createPlumage(document.querySelector('.hub .flight-bird'))
  let surfaces = new Map()
  let sampledGlass = true
  let width, height, scaleX, scaleY, plotLeft, plotTop, plotBottom, span
  const washes = new Map()
  let ambientElapsed = 0
  const pool = { x: 0, y: 0, level: 0, tint: null, strength: null }
  const backdrop = document.getElementById('vane-effect-backdrop')
  const fieldMoods = {
    empty: [[96, 139, 178], .62], idle: [[93, 151, 166], .73],
    sending: [[177, 147, 111], .89], responding: [[96, 192, 176], 1],
    history: [[123, 128, 175], .56], offline: [[115, 128, 151], .44],
    replay: [[195, 150, 106], .84],
  }
  const glassState = new WeakMap()
  function surface(element, diameter) {
    let canvas = element.querySelector('.glass-sample')
    if (!canvas) {
      canvas = document.createElement('canvas')
      canvas.className = 'glass-sample'
      canvas.setAttribute('aria-hidden', 'true')
      element.prepend(canvas)
    }
    const size = sampledGlass ? Math.max(8, Math.ceil(diameter * Math.min(1.5, devicePixelRatio))) : 0
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size
      canvas.height = size
    }
    let optics = glassState.get(canvas)
    if (!optics) {
      optics = { ctx: canvas.getContext('2d'), x: 0, y: 0, warm: 0 }
      glassState.set(canvas, optics)
    }
    optics.size = size
    optics.diameter = diameter
    return optics
  }

  let labelSlots
  function layout(plot, bounds, bird, cards, rects, slots) {
    labelSlots=slots
    // The optics use plot coordinates; the light field also runs under the type and controls.
    const viewport = stage.getBoundingClientRect()
    width = viewport.width
    height = viewport.height
    plotLeft = bounds.left - viewport.left
    plotTop = bounds.top - viewport.top
    plotBottom = plotTop + bounds.height
    span = Math.min(bounds.width * .98, bounds.height * 1.68)
    const fieldScale = Math.min(1, 900 / Math.max(width, height))
    const w = Math.ceil(width * fieldScale), h = Math.ceil(height * fieldScale)
    if (stage.width !== w) stage.width = w
    if (stage.height !== h) stage.height = h
    scaleX = w / width
    scaleY = h / height
    sampledGlass = vaneNodeStyles.current === 'glass' && !vaneOptics.reduced.matches
    surfaces = new Map(cards.map((card, i) => [card.dataset.node, surface(card.querySelector('.node-symbol'), rects[i].width)]))
    surfaces.set('gateway', surface(plot.querySelector('.hub-lens'), bird.width))
  }

  // Cache the broad, quiet colour behind the interface; only the routing light moves.
  function ambientWash(light) {
    if (washes.has(light)) return washes.get(light)
    const tile = document.createElement('canvas')
    tile.width = tile.height = 256
    const ctx = tile.getContext('2d')
    const pigments = light ? ['119,108,176', '77,151,151', '179,131,106'] : ['91,87,166', '55,133,135', '152,104,133']
    const pools = light
      ? [[.08, .11, .67, .12], [.97, .40, .73, .13], [.34, .97, .61, .075]]
      : [[.09, .12, .61, .06], [.92, .38, .7, .065], [.40, .96, .53, .035]]
    pools.forEach(([x, y, radius, opacity], i) => {
      const glow = ctx.createRadialGradient(x * 256, y * 256, 0, x * 256, y * 256, radius * 256)
      glow.addColorStop(0, `rgba(${pigments[i]},${opacity})`)
      glow.addColorStop(.52, `rgba(${pigments[i]},${opacity * .45})`)
      glow.addColorStop(1, `rgba(${pigments[i]},0)`)
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, 256, 256)
    })
    washes.set(light, tile)
    return tile
  }

  let effectKind = '', oceanMode, releaseOcean
  // Each lobe keeps its own phase for the lifetime of the board.
  const seeds = Array.from({length: 8}, () => Math.random() * 2 * Math.PI)
  function tide(phase, i) {
    return .62 * Math.sin(phase * (1.13 + i*.043) + seeds[i]) + .38 * Math.sin(phase*.71 + seeds[(i+3)%8])
  }
  function paintClouds(x, y, angle, light) {
    for (let i=0; i<3; i++) {
      const tile = vaneCloudArt.texture(i,light)
      if (!tile) continue
      const turn = angle + i * Math.PI * 2/3
      const size = span * (.92 + .20*tide(angle,i))
      field.save()
      field.translate(x + Math.cos(turn)*span*.20, y + Math.sin(turn)*span*.14)
      field.rotate(turn * [1.4,-.91,1.72][i])
      field.globalAlpha *= light ? .53 : .72
      field.drawImage(tile,-size/2,-size/2,size,size)
      field.restore()
    }
  }

  const skyCells = []

  function paintField(angle, hub, focus, light, mix) {
    // Lighting follows the actual responding channel. Inactive scenes return to ambient light.
    const targetX = focus ? (focus.x - hub.x) * .52 : 0
    const targetY = focus ? (focus.y - hub.y) * .52 : 0
    pool.x += (targetX - pool.x) * mix
    pool.y += (targetY - pool.y) * mix
    pool.level += (Number(Boolean(focus)) - pool.level) * mix
    const x = hub.x + plotLeft, y = hub.y + plotTop
    field.setTransform(scaleX, 0, 0, scaleY, 0, 0)
    field.clearRect(0, 0, width, height)
    const [moodTint, strength] = fieldMoods[document.getElementById('chart').dataset.mood] || fieldMoods.idle
    pool.tint ??= [...moodTint]
    pool.strength ??= strength
    pool.strength += (strength - pool.strength) * mix
    for (let i = 0; i < 3; i++) pool.tint[i] += (moodTint[i] - pool.tint[i]) * mix
    if (state.ambient === 'off' || state.effectBrightness === 0) {
      skyCells.length = 0
      if(releaseOcean){releaseOcean();releaseOcean=null}
      return
    }
    if (effectKind === 'ocean') {
      if(!releaseOcean){
        const lease=releaseOcean=vaneOcean.acquire()
        vaneOcean.ready().then(()=>{if(releaseOcean===lease && !flowFrame) requestAnimationFrame(drawWires)})
      }
      field.save()
      field.globalAlpha=.68+.32*pool.strength
      vaneOcean.paint(field,width,height,angle*6/Math.PI,light,oceanMode,pool.level,Math.max(44,plotTop),labelSlots)
      field.restore()
      return
    }
    if (effectKind) {
      field.save()
      field.globalAlpha = pool.strength
      field.drawImage(ambientWash(light),0,0,width,height)
      if (effectKind === 'reflection') paintClouds(x,y,angle,light)
      if (effectKind === 'halo') vaneSky.moon(field,x,y,span*.27,angle*6/Math.PI,light)
      if (effectKind === 'stars') vaneSky.stars(field,width,height,angle*6/Math.PI,light,skyCells,plotTop,reducedMotion ? null : backgroundMotion.flyby,plotBottom)
      field.restore()
      return
    }
    // In light mode the broad atmosphere sits behind the moving highlights.
    if (light) paintAtmosphere(x, y, angle, light)
    field.save()
    field.translate(x, y)
    field.scale(1, .82)
    field.globalAlpha = pool.strength * (light ? .72 + .24 * pool.level : 1)
    vaneTide.paint(field,span,angle,light)
    field.restore()
    if (!light) paintAtmosphere(x, y, angle, light)
  }

  function paintAtmosphere(x, y, angle, light) {
    const cx = x + pool.x, cy = y + pool.y
    const shade = field.createRadialGradient(cx, cy, 0, cx, cy, span * .49)
    if (light) {
      shade.addColorStop(0, `rgba(242,249,247,${.36 + .1 * pool.level})`)
      shade.addColorStop(.57, 'rgba(242,249,247,.16)')
      shade.addColorStop(1, 'rgba(242,249,247,0)')
    } else {
      shade.addColorStop(0, `rgba(0,0,0,${.78 - .47 * pool.level})`)
      shade.addColorStop(.57, `rgba(0,0,0,${.8 - .22 * pool.level})`)
      shade.addColorStop(1, `rgba(0,0,0,.85)`)
    }
    // Attenuate the light itself so the surface beneath remains visible.
    if (!light) field.globalCompositeOperation = 'destination-out'
    field.fillStyle = shade
    field.fillRect(0, 0, width, height)
    field.globalCompositeOperation = 'source-over'
    field.drawImage(ambientWash(light), 0, 0, width, height)
    // A much wider reflection shares the orbit and fades through the header and ledger.
    const reach = Math.max(width, height) * .75
    const spillX = cx + Math.cos(angle) * span * .14, spillY = cy + Math.sin(angle) * span * .14
    const spill = field.createRadialGradient(spillX, spillY, 0, spillX, spillY, reach)
    const tint = pool.tint.map(value => Math.round(value)).join(',')
    spill.addColorStop(0, `rgba(${tint},${light ? .02 + pool.level * .036 : .028 + pool.level * .065})`)
    spill.addColorStop(1, `rgba(${tint},0)`)
    field.fillStyle = spill
    field.fillRect(0, 0, width, height)
  }

  function paintLens(port, x, y, lights, mix, projection, light, glass = true) {
    if (!port || !port.diameter) return
    const { ctx, size, diameter } = port
    const r = size / 2
    let vectorX = 0, vectorY = 0, totalLight = 0, warmLight = 0
    for (const point of lights) {
      const dx = point.x - x, dy = point.y - y
      const distance = Math.hypot(dx, dy)
      // Soften the direction through the optical centre; normalizing a zero-length
      // vector would flip a full-strength glint from one side to the other.
      const intensity = point.strength * Math.exp(-distance / (diameter * .54))
      totalLight += intensity
      if (point.warm) warmLight += intensity
      const divisor = Math.max(distance, diameter * .35)
      vectorX += intensity * dx / divisor
      vectorY += intensity * dy / divisor
    }
    const ceiling = Math.max(1, Math.hypot(vectorX, vectorY))
    port.x += (vectorX / ceiling - port.x) * mix
    port.y += (vectorY / ceiling - port.y) * mix
    port.warm += (warmLight / Math.max(.015, totalLight) - port.warm) * mix
    const tint = `${Math.round(125 + 121 * port.warm)},${Math.round(250 - 48 * port.warm)},${Math.round(221 - 93 * port.warm)}`
    const near = Math.hypot(port.x, port.y)
    const incidence = Math.atan2(port.y, port.x)
    const pressureX = port.x * diameter * .08, pressureY = port.y * diameter * .08
    if (projection) {
      projection.style.setProperty('--cast-color', `rgb(${tint})`)
      projection.style.opacity = Math.min(light ? .44 : .8, near * (light ? .9 : 1.6)).toFixed(3)
      const offset = diameter * .53
      projection.style.transform = `translate(-50%, -50%) rotate(${incidence}rad) translateX(${offset}px)`
    }
    if (!glass) return
    vaneOptics.refract(ctx, stage, (x+plotLeft)*scaleX, (y+plotTop)*scaleY,
      diameter*scaleX, diameter*scaleY, pressureX*scaleX, pressureY*scaleY)
    if (near < .006) return
    const incidenceX = r * (1 + .84 * Math.cos(incidence)), incidenceY = r * (1 + .84 * Math.sin(incidence))
    const cast = ctx.createRadialGradient(incidenceX, incidenceY, 0, incidenceX, incidenceY, r * (light ? .65 : .91))
    cast.addColorStop(0, `rgba(${tint},${Math.min(.78,near * .92)})`)
    cast.addColorStop(1, `rgba(${tint},0)`)
    ctx.fillStyle = cast
    ctx.fillRect(0, 0, size, size)
    // The opposite side concentrates a narrower, secondary reflection.
    if (near > .01) {
      ctx.save()
      ctx.translate(r, r)
      ctx.rotate(incidence + Math.PI)
      ctx.beginPath()
      ctx.ellipse(0, 0, r * .945, r * .94, 0, -.34, .31)
      ctx.strokeStyle = `rgba(192,251,251,${Math.min(.9, near * 1.5)})`
      ctx.lineWidth = r * (.012 + near * .032)
      ctx.lineCap = 'round'
      ctx.stroke()
      ctx.restore()
    }
  }

  function paint(angle, hub, edges, routes, theme, elapsedMs, staticPose) {
    if (!stage.width || !stage.height) return
    // The route clock stops during pause and while hidden. The material never
    // has to catch up with wall time, even on a high-refresh secondary display.
    const mood = document.getElementById('chart').dataset.mood
    const ambient = ['empty', 'idle', 'history', 'offline'].includes(mood)
    ambientElapsed += elapsedMs
    if (ambient && !staticPose && elapsedMs > 0 && ambientElapsed < 32) return
    elapsedMs = ambientElapsed
    ambientElapsed = 0
    const mix = staticPose ? 1 : -Math.expm1(-elapsedMs / 115)
    const lights = []
    let weight = 0, x = 0, y = 0
    for (const route of routes) {
      if (route.connection < 1) continue
      for (const cluster of route.clusters || []) if (cluster.visible && cluster.light) lights.push(cluster.light)
      if (route.lamp) lights.push(route.lamp)
      if (!route.replay && route.providerEdge && route.phase !== 'attempt_done') {
        const w = route.emphasis * (route.returning ? 1 : .32)
        x += route.providerEdge.port.x * w
        y += route.providerEdge.port.y * w
        weight += w
      }
    }
    const light = theme === 'light'
    paintField(angle, hub.point, weight ? { x: x / weight, y: y / weight } : null, light, mix)
    if (backgroundMotion.paint) {
      const gain = pool.strength.toFixed(3)
      if (backdrop.style.getPropertyValue('--background-state-gain') !== gain) backdrop.style.setProperty('--background-state-gain',gain)
    } else if (backdrop.style.getPropertyValue('--background-state-gain')) backdrop.style.removeProperty('--background-state-gain')
    const brightness = state.effectBrightness ?? 100
    if (brightness < 100) {
      field.globalCompositeOperation = 'destination-out'
      field.fillStyle = `rgba(0,0,0,${1-brightness/100})`
      field.fillRect(0,0,width,height)
      field.globalCompositeOperation = 'source-over'
    }
    const useGlass = sampledGlass && !vaneOptics.reduced.matches
    for (const edge of edges) {
      paintLens(surfaces.get(edge.id), edge.port.x + edge.centerOffset, edge.port.y, lights, mix, edge.light.firstElementChild, light, useGlass)
    }
    const glass = surfaces.get('gateway')
    const incident = plumage.paint(hub.point, glass.diameter / 2, lights, routes.some(route => route.replay), elapsedMs, staticPose, flightBlend.current[0])
    paintLens(glass, hub.point.x, hub.point.y, incident, mix, hub.light.firstElementChild, light, useGlass)
  }
  vaneOptics.reduced.addEventListener('change', () => requestAnimationFrame(drawWires))
  return { layout, paint, signal: plumage.signal, previewBird: plumage.previewBird,
    setEffect(kind,light,bits) {
      oceanMode=bits
      if(kind!=='ocean' && releaseOcean){releaseOcean();releaseOcean=null}
      if (kind === effectKind && (kind !== 'reflection' || vaneCloudArt.texture(0,light))) return
      if (kind !== 'stars') skyCells.length=0
      backgroundMotion.flyby = kind==='stars' ? 0 : null
      effectKind = kind
      if (kind === 'reflection') vaneCloudArt.prepare(light).then(() => {
        if (effectKind === kind && !flowFrame) requestAnimationFrame(drawWires)
      })
    } }
}
