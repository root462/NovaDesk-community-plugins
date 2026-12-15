'use strict'

// Shared by the board, node swatches and combination previews. Geometry stays
// within the existing port. The right bank mirrors the material, never the logo.
const vaneNodeStyles = (() => {
  const presets = [
    {id:'glass',name:'琉璃'}, {id:'glow',name:'辉光'}, {id:'bare',name:'极简'},
    {id:'wing',name:'流羽'}, {id:'mist',name:'烟岚'}, {id:'prism',name:'棱晶'},
  ]
  const known = id => presets.some(item => item.id === id)
  const normal = id => known(id) ? id : 'glass'
  let serial = 0
  // Six joined facets share a drifting interior point. The ends of the wires
  // stay pinned while the four other vertices breathe out of phase.
  const prism = (() => {
    const inset=(points,radius)=>points.map(point=>point.map(n=>50+(n-50)*radius))
    const bevel=(points,width)=>[...points,points[0],...inset([...points,points[0]],1-width).reverse()]
    const frames = Array.from({length:9}, (_,i) => {
      const t=i/8, a=2*Math.PI*t, wave=(n)=>Math.sin(a+n)
      const rim=[[0,50],[24+8*wave(.3),10+6*wave(1.8)],[71+9*wave(2.7),10+5*wave(4.1)],
        [100,50],[72+7*wave(4.8),89+6*wave(2.8)],[28+7*wave(2.3),89+7*wave(.5)]]
      const centre=[49+10*wave(1.6),50+12*wave(3.2)]
      const parts=rim.map((point,j)=>({kind:'face',points:[point,rim[(j+1)%6],centre],
        light:[.32,.17,.35,.24,.29,.16][j]+.085*wave(j*1.27)}))
      const cut=inset(rim,.98-.90*t*t*(3-2*t))
      parts.push({kind:'ridge',points:bevel(cut,.075),light:.68*Math.sin(Math.PI*t)**2})
      parts.push({kind:'rim',points:bevel(rim,.028),light:.69+.08*wave(.42)})
      return parts
    })
    const coords = points => points.map(point => point.map(n => `${+n.toFixed(3)}%`).join(' ')).join(',')
    return frames[0].map(({kind},i) => {
      const cuts = frames.map((f,k) => `--cut${k}:${coords(f[i].points)};--light${k}:${f[i].light.toFixed(3)}`).join(';')
      return `<i class="crystal-${kind}" style="${cuts}"></i>`
    }).join('')
  })()
  function painting(style, hub) {
    if (style === 'glow') return '<i class="halo-echo"></i>'
    if (style === 'wing') {
      const id = `plume-${++serial}`
      const defs = `<defs>
        <linearGradient id="${id}" x2="94%" y2="70%"><stop stop-color="currentColor" stop-opacity=".06"/><stop offset=".43" stop-color="currentColor" stop-opacity=".66"/><stop offset=".88" stop-color="currentColor" stop-opacity=".19"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient>
        <linearGradient id="${id}-edge"><stop stop-color="currentColor" stop-opacity="0"/><stop offset=".42" stop-color="currentColor" stop-opacity=".65"/><stop offset=".67" stop-color="var(--facet)" stop-opacity=".9"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient>
      </defs>`
      // Each vane pivots around the same root, with a separate edge highlight.
      // The side port's feather root is at the wire, but its sheen ends
      // behind the icon. The centre feathers already end at the bird.
      const edgeTop=hub ? 'M-54 -23 C-23 -24 -18 5 0 0' : 'M-54 -23 Q-42 -23 -33 -16'
      const edgeBase=hub ? 'M-61 18 Q-49 31 -16 12 Q-6 3 0 0' : 'M-61 18 Q-53 27 -33 20'
      const feather = `<g class="barbs"><g transform="translate(67 34)" fill="url(#${id})">
        <path class="plume top" d="M-54 -23 C-23 -24 -18 5 1 0 Q-9 5 -27 -8 Q-40 -19 -54 -23Z"/>
        <path class="plume crest" d="M-42 -32 C-19 -14 -24 -7 1 0 Q-19 -1 -42 -32Z"/>
        <path class="plume base" d="M-61 18 Q-49 31 -16 12 Q-6 3 1 0 Q-6 -3 -31 13 T-61 18Z"/>
        <path class="plume tip" d="M-51 27 Q-18 27 -9 7 Q-24 17 -51 27Z"/>
        <path class="plume top" d="M-54 -23 C-23 -24 -18 5 1 0" stroke="url(#${id}-edge)" fill="none"/>
        <path class="plume base" d="M-61 18 Q-49 31 -16 12 Q-6 3 1 0" stroke="url(#${id}-edge)" fill="none"/>
        <path class="plume top vane-sheen" pathLength="100" d="${edgeTop}"/>
        <path class="plume base vane-sheen" pathLength="100" d="${edgeBase}"/>
      </g></g>`
      // Reverse the centre: roots under the bird, tips facing the incoming banks.
      const body = hub ? `<g transform="translate(-13 2) scale(.6 .94)">${feather}</g>
        <g transform="translate(81 2) scale(-.6 .94)">${feather}</g>` : feather
      return `<svg viewBox="0 0 68 68" aria-hidden="true">${defs}${body}</svg>`
    }
    if (style === 'mist') return `<svg viewBox="0 0 68 68" aria-hidden="true" fill="currentColor">
      <g class="vapour">
        <path class="wisp" d="M-4 44C8 49 11 14 33 16S54 39 71 32C58 47 35 23 26 29S6 57-4 44Z"/>
        <path class="wisp" d="M3 11C28 1 38 16 42 28S58 52 68 49C58 65 34 46 33 33S19 11 3 11Z"/>
        <path class="wisp" d="M63 28C53 28 48 50 35 53S11 40 4 36C19 63 39 68 51 45Q59 31 63 28Z"/>
      </g>
      <g fill="none" stroke="var(--facet)" stroke-linecap="round">
        <path class="smoke-trail" pathLength="100" d="M72 34C53 39 42 8 19 21S12 54 34 34"/>
        <path class="smoke-trail" pathLength="100" d="M-6 43C14 36 11 59 36 51S49 25 34 34"/>
      </g>
    </svg>`
    if (style === 'prism') return prism
    return ''
  }
  const art = (style, hub = false) => style === 'glass' ? '<span class="lens-glint" data-finish="glass" aria-hidden="true"></span>' : `<span aria-hidden="true" class="node-surface" data-finish="${style}">${painting(style, hub)}</span>`
  function mount(symbol, style, hub = false) {
    const surface = symbol.querySelector(':scope > [data-finish]')
    if (surface?.dataset.finish === style) return
    surface?.remove()
    symbol.insertAdjacentHTML('afterbegin',art(style, hub))
    // Derive timing once from identity so reordering a bank cannot restart its rhythm.
    let seed=2166136261
    for(const char of hub?'gateway':symbol.parentElement.dataset.node)seed=Math.imul(seed^char.charCodeAt(0),16777619)
    const material=symbol.firstElementChild
    material.style.setProperty('--port-phase',`${-((seed>>>0)%6700)/1000}s`)
    material.style.setProperty('--cadence',(.88+((seed>>>9)%27)/100).toFixed(2))
    material.style.setProperty('--lean',`${((seed>>>17)%19)-9}deg`)
  }
  const html = document.documentElement
  let selected='glass'
  function paint() {
    const style=selected
    if (html.dataset.lookNodes === style) return
    html.dataset.lookNodes=style
    mount(document.querySelector('#plot .hub-lens'),style,true)
    for (const el of document.querySelectorAll('#plot .node-card .node-symbol')) mount(el,style)
  }
  // Style overrides belong to a combination revision. Empty maps keep the
  // old defaults and do not turn a standard profile into a custom one.
  const limits = {speed:[.1,2], light:[.1,2], rate:[0,2], count:[0,2]}
  const defaults = {speed:1,light:1,rate:1,count:1}
  const tuning = (all,id) => ({...defaults,...all?.[id]})
  function validate(all) {
    const record = obj => obj && typeof obj==='object' && !Array.isArray(obj)
    return record(all) && Object.entries(all).every(([id,values]) => known(id) && id!=='bare' && record(values) &&
      Object.entries(values).every(([k,n]) => Object.hasOwn(limits,k) && Number.isFinite(n) && n>=limits[k][0] && n<=limits[k][1]))
  }
  function adjusted(all,id,values) {
    const next = {...all}
    if (Object.keys(defaults).every(k=>values[k]===1)) delete next[id]
    else next[id] = {...values}
    return next
  }
  // Mean per measured stream separates throughput from concurrency. A pending
  // response counts once, but must not be treated as a zero-speed reading.
  function response(params, count, rate) {
    const speed = !count || !Number.isFinite(rate) ? 0 : Math.tanh((rate-52)/52) * params.rate
    const load = (count ? Math.min(1,Math.log2(count)/2) : -.62) * params.count
    const clamp = (x,min,max) => Math.max(min,Math.min(max,x))
    return {
      tempo: +clamp(params.speed * (1+.45*speed+.38*load),.1,3).toFixed(3),
      light: +clamp(params.light * (1+.24*speed+.31*load),.1,2).toFixed(3),
    }
  }
  const applied = new WeakMap()
  function applyResponse(surface, values, force=false) {
    if (!surface || surface.dataset.finish==='bare') return
    const previous=applied.get(surface)
    if (previous?.light!==values.light) {
      surface.style.setProperty('--port-light',values.light)
    }
    // Change the playback clock, not the CSS duration. The latter would
    // change the visible phase at each new throughput sample.
    if (force || previous?.tempo!==values.tempo) {
      for(const a of surface.getAnimations({subtree:true})) {
        if (/^(port-|prism-)/.test(a.animationName)) a.updatePlaybackRate(values.tempo)
      }
    }
    applied.set(surface,values)
  }
  let overrides={}, traffic=[]
  function sampleTraffic(measure, force=false) {
    for (const {port,flows} of traffic) {
      const surface=port.querySelector('[data-finish]')
      if (!surface || surface.dataset.finish==='bare') continue
      const rates=flows.map(measure).filter(Number.isFinite)
      const mean=rates.length ? rates.reduce((a,b)=>a+b,0)/rates.length : null
      applyResponse(surface,response(tuning(overrides,surface.dataset.finish),flows.length,mean),force)
    }
  }
  function refresh() { sampleTraffic(outputRate,true) }
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',refresh)
  // Follow the selected route first, then the majority at each end. Keep the
  // last direction on ties and during idle, so requests ending do not flip it.
  function setRoll(port, score, fallback) {
    const direction = score ? (score > 0 ? 'out' : 'in') : port.dataset.roll || fallback
    if (port.dataset.roll === direction) return
    const surface = port.querySelector('[data-finish]')
    const rolling = surface && port.dataset.roll ? surface.getAnimations({subtree:true}) : []
    port.dataset.roll = direction
    // Reverse at the current material phase, including during a paused replay.
    for (const animation of rolling) {
      if (!/^(prism-|port-)/.test(animation.animationName)) continue
      const {delay,duration} = animation.effect.getTiming()
      if (animation.currentTime === null || !Number.isFinite(duration) || duration <= 0) continue
      const t = animation.currentTime - delay
      const reflected = (Math.floor(t/duration)+1)*duration - t
      animation.currentTime = delay + Math.ceil(-delay/duration)*duration + reflected
    }
  }
  function routeRoll(flows, selected) {
    const routes = flows.filter(flow => flow.phase !== 'attempt_done')
    function balance(list, role) {
      const focus = list.find(f => f.id === selected)
      return (focus ? [focus] : list).reduce((sum,f) => {
        const returning = f.phase === 'responding'
        const output = role === 'provider' ? returning : role === 'client' ? !returning : !!f.provider && !returning
        return sum + (output ? 1 : -1)
      },0)
    }
    traffic=[]
    for (const card of document.querySelectorAll('#plot .node-card')) {
      const {role,node} = card.dataset
      const connected = routes.filter(f => f[role] === node && !(role === 'client' && f.fromHub))
      traffic.push({port:card,flows:connected.filter(f=>!f.replay)})
      setRoll(card,balance(connected,role),role === 'provider' ? 'in' : 'out')
    }
    traffic.push({port:document.getElementById('gateway'),flows:routes.filter(f=>!f.replay)})
    setRoll(document.getElementById('gateway'),balance(routes,'gateway'),'out')
  }
  return {presets,normal,known,art,mount,routeRoll,sampleTraffic,limits,tuning,validate,adjusted,response,applyResponse,get current(){return selected}, select(id,options={}){selected=normal(id);overrides=options;paint();refresh()}}
})()
