'use strict'

function vaneSilkArtwork(light = false) {
  // Keep the original Bézier centerline and rotate the strands around it in cross-section.
  const points = [
    [12, 157, 10, .78], [98, 174, -20, .91], [128, 40, 40, .84],
    [232, 93, 20, .73], [363, 190, -75, .89], [468, 80, 14, .79],
  ]
  const bundleWidth = 1.82
  const contour = (width, depth) => {
    const [start, first, second, bend, third, end] = points.map(([x, y, spread, profile]) =>
      `${x} ${(y + spread * (.5 + bundleWidth * (width - .5 + profile * depth))).toFixed(3)}`)
    return `M${start} C${first} ${second} ${bend} S${third} ${end}`
  }
  const rollDuration = '16s'
  const poses = Array.from({ length: 12 }, (_, step) => {
    const angle = step * Math.PI / 6
    return { cos: Math.cos(angle), sin: Math.sin(angle) }
  })
  const layers = [.98, -.66, -.94, .62]
  const strandCount = 55
  const threads = Array.from({ length: strandCount }, (_, i) => {
    const t = i / (strandCount - 1)
    const width = t - .5
    const depth = Math.sqrt(.25 - width * width) * layers[i % layers.length]
    const face = contour(t, 0)
    const roll = [face, ...poses.slice(1).map(({ cos, sin }) => contour(.5 + width * cos, depth * sin))]
    const interleaved = i % 3 !== 0
    const opacity = (.18 + .55 * Math.sin(Math.PI * t)) * (interleaved ? .61 : 1)
    const weight = interleaved ? .7 : i % 12 === 0 ? 1.8 : 1
    // The same rotation that moves a strand across the bundle also brings it toward or away from the viewer.
    const front = poses.map(({ cos, sin }) => depth * cos - width * sin)
    const light = front.map(z => (opacity * (.72 + .94 * z)).toFixed(2))
    const thickness = front.map(z => (weight * (.94 + .36 * z)).toFixed(2))
    const timing = `dur="${rollDuration}" repeatCount="indefinite"`
    return `<path id="silk-thread-${i}" d="${face}" opacity="${opacity.toFixed(2)}" stroke-width="${weight}">
      <animate attributeName="d" values="${[...roll, roll[0]].join(';')}" ${timing}/>
      <animate attributeName="opacity" values="${[...light, light[0]].join(';')}" ${timing}/>
      <animate attributeName="stroke-width" values="${[...thickness, thickness[0]].join(';')}" ${timing}/>
    </path>`
  })
  const glints = [15, 27, 39].map((thread, i) => {
    const shimmer = `dur="${9 + 2 * i}s" begin="-${2 + 2 * i}s" repeatCount="indefinite"`
    const gradient = `<linearGradient id="silk-sheen-${i}" gradientUnits="userSpaceOnUse" x1="-48" x2="48">
      <stop stop-color="#ffd1ae" stop-opacity="0"/><stop offset=".5" stop-color="#fff0dc"/><stop offset="1" stop-color="#ecc3e2" stop-opacity="0"/>
      <animateTransform attributeName="gradientTransform" type="translate" values="55 0;425 0;425 0" keyTimes="0;.6;1" ${shimmer}/>
    </linearGradient>`
    const sheen = `<use href="#silk-thread-${thread}" stroke="url(#silk-sheen-${i})" opacity="0">
      <animate attributeName="opacity" values="0;.02;.78;.1;0;0" keyTimes="0;.12;.34;.5;.6;1" ${shimmer}/>
    </use>`
    return { gradient, sheen }
  })
  const inks = light ? ['#b65d54','#c07160','#aa586e','#835994','#776098'] : ['#f2ab92','#f5b197','#e2a1ac','#ba95c9','#9b88c1']
  return `<defs>
    <linearGradient id="silk" gradientUnits="userSpaceOnUse" x1="15" x2="465">
      <stop stop-color="${inks[0]}" stop-opacity="0"/><stop offset=".24" stop-color="${inks[1]}" stop-opacity=".42"/>
      <stop offset=".47" stop-color="${inks[2]}" stop-opacity=".74"/><stop offset=".72" stop-color="${inks[3]}" stop-opacity=".48"/>
      <stop offset="1" stop-color="${inks[4]}" stop-opacity="0"/>
    </linearGradient>${glints.map(glint => glint.gradient).join('')}
  </defs><g fill="none" stroke="url(#silk)">
    ${threads.join('')}${glints.map(glint => glint.sheen).join('')}
    <animateTransform attributeName="transform" type="translate" values="0 0;0 5;0 0" dur="${rollDuration}" repeatCount="indefinite"/>
  </g>`
}

// SVG artwork doubles as a portable version of each preset and a gallery preview.
function vaneAppearancePresets(base, light = false) {
  const svg = (content, attributes = '') => `<svg${attributes} xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">${content}</svg>`
  const wave = svg(vaneSilkArtwork(light))
  const ringStops = light
    ? '<stop offset=".68" stop-color="#61879c" stop-opacity="0"/><stop offset=".86" stop-color="#61879c" stop-opacity=".32"/><stop offset=".89" stop-color="#61879c" stop-opacity=".57"/><stop offset=".902" stop-color="#f5fafb" stop-opacity=".82"/><stop offset=".918" stop-color="#7e8dae" stop-opacity=".52"/><stop offset="1" stop-color="#7e8dae" stop-opacity="0"/>'
    : '<stop offset=".68" stop-color="#789aae" stop-opacity="0"/><stop offset=".83" stop-color="#85b6c8" stop-opacity=".17"/><stop offset=".89" stop-color="#d5e2ef" stop-opacity=".76"/><stop offset=".92" stop-color="#b3bdde" stop-opacity=".46"/><stop offset="1" stop-color="#8ba4b9" stop-opacity="0"/>'
  const halo = svg(`<defs><radialGradient id="ring">${ringStops}</radialGradient><linearGradient id="direction" x1="0" y1="0" x2="1" y2=".8" gradientUnits="objectBoundingBox"><stop stop-color="white"/><stop offset=".42" stop-color="#b6b6b6"/><stop offset=".75" stop-color="#424242"/><stop offset="1" stop-color="#777"/></linearGradient><mask id="shade"><circle cx="240" cy="120" r="96" fill="url(#direction)"/></mask></defs><circle cx="240" cy="120" r="96" fill="url(#ring)" mask="url(#shade)" opacity=".88"><animate attributeName="opacity" values=".88;.55;.88" dur="12s" repeatCount="indefinite"/></circle>`)
  const clouds = [0,1,2].map(i => `<g transform="rotate(${i*120}) translate(58 0)"><g>
    <animateTransform attributeName="transform" type="rotate" from="0" to="${i===1?-360:360}" dur="${9+i*2}s" repeatCount="indefinite"/>
    <g><animateTransform attributeName="transform" type="scale" values=".86;1.08;.79;.86" dur="${6+i*.8}s" begin="-${i*2}s" repeatCount="indefinite"/>${vaneCloudArt.cloud(i,light)}</g></g></g>`)
  const reflection = svg(`<g transform="translate(240 120)"><g><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="12s" repeatCount="indefinite"/>${clouds.join('')}</g></g>`)
  // Seeded samples keep the positions stable when the user reopens the gallery.
  let seed = 47018
  function random() { seed = (Math.imul(1664525,seed)+1013904223)>>>0; return seed/4294967296 }
  // Draw one colour temperature per star; pulsation only changes light and radius.
  const starColors = [
    {until:.55, core:'#f2f0e8', halo:'#c6d0d9'}, // soft white
    {until:.76, core:'#b6d8ff', halo:'#639ff2'}, // ice blue
    {until:.92, core:'#ffe1a3', halo:'#e9ad59'}, // gold
    {until:1,   core:'#ffbe99', halo:'#eb885d'}, // pale orange
  ]
  const daylightStars = [['#8494aa','#7a89a0'],['#638bb0','#608abe'],['#b58a51','#c5955f'],['#af7968','#bc8978']]
  if (light) starColors.forEach((star,i) => { [star.core,star.halo] = daylightStars[i] })
  const starPaints = starColors.flatMap(({core,halo},tint) => [.10,.23,.36].map((shoulder,focus) =>
    `<radialGradient id="star-${tint}-${focus}">${light && focus > 0 ? `<stop stop-color="#fffaf2"/><stop offset="${shoulder * .63}" stop-color="${core}" stop-opacity=".92"/>` : `<stop stop-color="${core}"/>`}<stop offset="${shoulder}" stop-color="${core}" stop-opacity=".82"/><stop offset=".6" stop-color="${halo}" stop-opacity=".28"/><stop offset="1" stop-color="${halo}" stop-opacity="0"/></radialGradient>`)).join('')
  function starLayer(layer) {
    const stars = Array.from({length:[145,78,38][layer]},(_,i) => {
      const x = random()*520-20, y = i%3===0 ? 125+.18*(x-240)+(random()+random()-1)*85 : random()*272-16
      const radius = (.95+layer*.6) * (.8+random()*1.5)
      const temperature = random()
      const tint = starColors.findIndex(color => temperature < color.until)
      const focus = Math.floor(random()*3)
      const resting = .27+random()*.41
      let glow = ''
      if (random() < [.17,.36,.62][layer]) {
        const period = 4.8+random()*4.2, phase = random()*period
        const dim = .06+random()*.10
        const levels = [dim, .90+random()*.10, .26+random()*.12, .41+random()*.16, dim]
        const times = [0,.17+random()*.07,.45+random()*.10,.67+random()*.08,1]
        const timing = `keyTimes="${times.map(n=>n.toFixed(3)).join(';')}" calcMode="spline" keySplines="${Array(4).fill('.42 0 .58 1').join(';')}" begin="-${phase.toFixed(2)}s" dur="${period.toFixed(2)}s" repeatCount="indefinite"`
        glow = `<animate attributeName="opacity" values="${levels.map(n=>n.toFixed(2)).join(';')}" ${timing}/>`
        if (layer > 0) {
          const radii = [.84,1.55,1,1.13,.84].map(scale=>(radius*scale).toFixed(2))
          glow += `<animate attributeName="r" values="${radii.join(';')}" ${timing}/>`
        }
      }
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius.toFixed(2)}" opacity="${resting.toFixed(2)}" fill="url(#star-${tint}-${focus})">${glow}</circle>`
    }).join('')
    const rx = 4+layer*2, ry = 2+layer
    return `<g><animateMotion path="M0 0 a${rx} ${ry} -16 1 0 ${2*rx} 0 a${rx} ${ry} -16 1 0 -${2*rx} 0Z" dur="${96-layer*18}s" repeatCount="indefinite"/>${stars}</g>`
  }
  const stars = svg(`<defs>${starPaints}<radialGradient id="dust"><stop stop-color="#879dbb" stop-opacity=".14"/><stop offset="1" stop-color="#847caa" stop-opacity="0"/></radialGradient></defs><ellipse cx="225" cy="128" rx="238" ry="32" transform="rotate(10 225 128)" fill="url(#dust)"/>${[0,1,2].map(starLayer).join('')}`, ' data-vane-effect="starfield"')
  return [{...base,id:'default',revision:1}, ...[['reflection','流岚',reflection],['wave','霞纹',wave],['halo','月晕',halo],['stars','星空',stars]].map(([id,name,source])=>({...base,id:`builtin-${id}`,profileId:`builtin-${id}`,revision:1,name,effect:{name:`${name}.svg`,svg:source}}))]
}

function setEffectPreviewMotion(image, response, speed) {
  image.dataset.movement = response?.movement || ''
  if (response) image.style.setProperty('--preview-period', `${(response.movement === 'orbit' ? 12 : 24) / Math.min(response.maxSpeed,speed)}s`)
}
