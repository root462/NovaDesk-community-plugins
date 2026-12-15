// One fold profile is shared by the board, the gallery posters and the active preview.
const vaneTide = (() => {
  const tau = Math.PI*2, count = 72, offset = Math.random()*tau
  const samples = () => new Float32Array(count)
  const cos = samples(), sin = samples()
  const angles = new Float64Array(7), radii = new Float64Array(7)
  const innerGap = new Float64Array(7), outerGap = new Float64Array(7)
  const bands = [-1, 0, 1].map(side => ({side, raw:samples(), r:samples(), shine:samples(), width:samples()}))
  for (let j=0;j<count;j++) {
    cos[j]=Math.cos(j*tau/count)
    sin[j]=Math.sin(j*tau/count)
  }

  // Six ordered extrema. Round each shoulder, including the seam at the first crest.
  function surface(phase,rotation) {
    for (let i=0;i<6;i++) {
      const a=i*tau/6, t=phase+a+offset
      angles[i]=a+.24*Math.sin(phase)+.18*Math.sin(t)+.05*Math.sin(2*phase-a)
      radii[i]=76*(1+(i%2 ? -1 : 1)*(.24+.10*Math.sin(t)+.022*Math.cos(2*phase-a)))
      innerGap[i]=(16+6.5*Math.sin(2*a+phase+offset)+2*Math.sin(3*a-.57*phase))*(.52+.48*radii[i]/76)
      outerGap[i]=18+7*Math.cos(2*a-.74*phase+offset)+3*Math.sin(3*a+.83*phase)
    }
    angles[6]=angles[0]+tau
    radii[6]=radii[0]
    innerGap[6]=innerGap[0]
    outerGap[6]=outerGap[0]
    // Interpolate the gaps at the same knots. Varying them independently at
    // each pixel can create a fourth small peak on a nearly flat shoulder.
    for (let j=0;j<count;j++) {
      const a=j*tau/count, angle=angles[0]+(a-angles[0]+tau)%tau
      let i=0
      while (i<5 && angle>angles[i+1]) i++
      const u=(angle-angles[i])/(angles[i+1]-angles[i])
      const h=.5-.5*Math.cos(Math.PI*u)
      const r=radii[i]+(radii[i+1]-radii[i])*h
      const inner=innerGap[i]+(innerGap[i+1]-innerGap[i])*h
      const outer=outerGap[i]+(outerGap[i+1]-outerGap[i])*h
      bands[0].raw[j]=r-inner
      bands[1].raw[j]=r
      bands[2].raw[j]=r+outer
    }
    for (const {raw,r} of bands) {
      for (let j=0;j<count;j++) {
        r[j]=(6*raw[j]+4*(raw[(j+count-3)%count]+raw[(j+3)%count])+raw[(j+count-6)%count]+raw[(j+6)%count])/16
      }
    }
    for (let j=0;j<count;j++) {
      const a=j*tau/count, screen=a+rotation
      const inner=bands[1].r[j]-bands[0].r[j], outer=bands[2].r[j]-bands[1].r[j]
      // Keep reflected light quiet along the horizontal approach to the hub.
      const vertical=Math.sin(screen)
      const strength=.22+.78*vertical*vertical
      for (const band of bands) {
        const s=band.side, gap=s<0?inner:s>0?outer:Math.min(inner,outer)
        const focus=Math.min(1,Math.max(0,(23-gap)/17))
        const wave=3*a+.72*phase+offset+1.06*s+.78*Math.sin(2*a-.46*phase+s)
        const lit=.5+.5*Math.cos(wave)
        const ripple=.5+.5*Math.cos(5*a-1.13*phase+s)
        band.shine[j]=(.014+.986*lit*lit)*(.53+.94*focus)*strength*(s===0?1:.76)
        band.width[j]=(.78+.70*ripple)*(1.15-.48*focus)
      }
    }
  }

  // Fill a tapered, closed strip between two smooth curves. The paths are
  // consumed immediately, so neither a path history nor per-frame SVG is needed.
  const x=samples(), y=samples()
  function rim(ctx,band,side,width,spread,shift) {
    for (let j=0;j<count;j++) {
      const w=band.width[j]
      const radius=band.r[j]+w*shift+side*(width*w+spread)*band.shine[j]
      x[j]=cos[j]*radius; y[j]=sin[j]*radius
    }
    const last=count-1
    ctx.moveTo((x[last]+x[0])/2,(y[last]+y[0])/2)
    for (let j=0;j<count;j++) {
      const k=(j+1)%count
      ctx.quadraticCurveTo(x[j],y[j],(x[j]+x[k])/2,(y[j]+y[k])/2)
    }
    ctx.closePath()
  }
  function ribbon(ctx,band,width,spread,shift,ink,alpha) {
    ctx.beginPath()
    rim(ctx,band,1,width,spread,shift)
    rim(ctx,band,-1,width,spread,shift)
    ctx.fillStyle=ink
    ctx.globalAlpha=alpha
    ctx.fill('evenodd')
  }
  // Broad washes drift in board space, independently of the rotating folds.
  const pools = [
    {light:'#80aaa9',dark:'#72b8ae',x:158,y:132},
    {light:'#a099b8',dark:'#9a91bd',x:151,y:170},
    {light:'#b6a0ac',dark:'#b495a1',x:173,y:128},
  ].map((pool,i) => ({...pool, period:30+7*i+Math.random()*4,
    phases:Array.from({length:4},()=>Math.random()*tau)}))
  const falloff = [[0,1],[.18,.90],[.38,.65],[.60,.31],[.80,.075],[.93,.01],[1,0]]
  const poolTiles = new Map()
  function poolTile(color) {
    if (poolTiles.has(color)) return poolTiles.get(color)
    const tile = document.createElement('canvas'); tile.width = tile.height = 160
    const ctx = tile.getContext('2d'), ink = ctx.createRadialGradient(80,80,0,80,80,80)
    for (const [at,alpha] of falloff) ink.addColorStop(at,color+Math.round(alpha*255).toString(16).padStart(2,'0'))
    ctx.fillStyle = ink; ctx.fillRect(0,0,160,160); poolTiles.set(color,tile)
    return tile
  }
  function poolPose(i,t) {
    const [a,b,c,d] = pools[i].phases
    return {x:36*Math.cos(i*tau/3)+52*Math.sin(t+a)+18*Math.sin(2*t+b),
      y:31*Math.sin(i*tau/3)+39*Math.sin(t+c)+17*Math.cos(2*t+d),
      angle:i*tau/3+.34*Math.sin(t+d)+.17*Math.cos(2*t+b)}
  }
  function poolOpacity(light) { return light ? .125 : .205 }
  function paint(ctx,span,rotation,light) {
    const gain=ctx.globalAlpha
    surface(rotation*1.5,rotation)
    ctx.scale(span/332,span/332)
    pools.forEach((pool,i)=>{
      const pose=poolPose(i,rotation*12/pool.period)
      ctx.save();ctx.translate(pose.x,pose.y);ctx.rotate(pose.angle)
      ctx.globalAlpha=gain*poolOpacity(light)
      ctx.drawImage(poolTile(light?pool.light:pool.dark),-pool.x,-pool.y,2*pool.x,2*pool.y)
      ctx.restore()
    })
    ctx.rotate(rotation)
    const ink=ctx.createLinearGradient(-75,-70,72,65)
    ink.addColorStop(0,light?'#408d8a':'#6fcec0')
    ink.addColorStop(.52,light?'#7966a3':'#a596dc')
    ink.addColorStop(1,light?'#b67689':'#e39aaf')
    const pearl=light?'#ffffff':'#d6f6fa'
    const sheen=gain*(light ? .58 : 1)
    for (const band of bands) {
      const s=band.side||1
      // The soft coloured shoulder faces the space between folds. The narrow
      // white ridge slides past it, picking up light as the gap closes.
      ribbon(ctx,band,4,19,-s*4,ink,sheen*.058)
      ribbon(ctx,band,3,12,-s*3,ink,sheen*.074)
      ribbon(ctx,band,2,7,-s*2,ink,sheen*.079)
      ribbon(ctx,band,1.4,3,-s,ink,sheen*(light ? .15 : .11))
      ribbon(ctx,band,3.5,1,0,pearl,sheen*.087)
      ribbon(ctx,band,1.75,.57,0,pearl,sheen*.16)
      ribbon(ctx,band,.85,.24,0,pearl,sheen*(light ? .55 : .35))
    }
  }
  const posters=new Map()
  function frame(canvas,light,angle) {
    const ctx=canvas.getContext('2d')
    ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.translate(canvas.width/2,canvas.height/2);ctx.scale(1,.82)
    ctx.globalAlpha=light ? .96 : .74
    paint(ctx,canvas.width*.83,angle,light)
  }
  function poster(light) {
    if (!posters.has(light)) {
      const canvas=document.createElement('canvas')
      canvas.width=480;canvas.height=240
      frame(canvas,light,0)
      posters.set(light,canvas.toDataURL())
      canvas.width=canvas.height=0
    }
    return posters.get(light)
  }
  function play(still,light,readSpeed) {
    const canvas=document.createElement('canvas')
    canvas.className='combo-effect look-play';canvas.setAttribute('aria-hidden','true')
    canvas.width=480;canvas.height=240;canvas.style.opacity=still.style.opacity
    still.after(canvas)
    let raf=0,previous=0,angle=0
    function tick(time) {
      if (!canvas.isConnected || document.hidden) return
      if (!previous || time-previous>=32) {
        if (previous) angle+=Math.min(80,time-previous)*Math.min(2,readSpeed())*tau/12000
        frame(canvas,light,angle)
        previous=time
      }
      raf=requestAnimationFrame(tick)
    }
    frame(canvas,light,angle)
    raf=requestAnimationFrame(tick)
    return () => {cancelAnimationFrame(raf);canvas.remove();canvas.width=canvas.height=0}
  }
  return {paint,poster,play}
})()
