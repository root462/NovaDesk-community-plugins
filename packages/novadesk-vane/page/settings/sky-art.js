'use strict'

// Shared by the board, gallery and composition preview. Time is supplied by the caller.
const vaneSky = (() => {
  const tau = 2 * Math.PI
  const posters = new Map(), textures = new Map()
  const known = id => id === 'builtin-halo' || id === 'builtin-stars'
  function texture(key, size, draw) {
    if (!textures.has(key)) {
      const tile = document.createElement('canvas')
      tile.width = tile.height = size
      const ctx = tile.getContext('2d')
      ctx.translate(size/2,size/2); ctx.scale(size/2,size/2)
      draw(ctx)
      textures.set(key,tile)
    }
    return textures.get(key)
  }
  function radial(ctx, stops) {
    const ink = ctx.createRadialGradient(0,0,0,0,0,1)
    for (const [at,color] of stops) ink.addColorStop(at,color)
    ctx.fillStyle = ink; ctx.fillRect(-1,-1,2,2)
  }
  function corona(light) {
    return texture(`halo-${light}`,512,ctx=>{
      radial(ctx,light ? [[0,'#7091ac00'],[.5,'#719aba08'],[.61,'#669bb122'],[.65,'#628aa448'],[.666,'#ffffffeb'],[.682,'#82a2c36a'],[.75,'#98b5ce35'],[1,'#999ed000']]
        : [[0,'#7894cf00'],[.5,'#7e9fd312'],[.61,'#a0c1df29'],[.65,'#bfd7f65e'],[.666,'#e1f6ffde'],[.68,'#bbdcf773'],[.74,'#88b7f12e'],[1,'#878edb00']])
      ctx.globalCompositeOperation='destination-in'
      const shade=ctx.createLinearGradient(-.5,-.52,.57,.53)
      for (const [at,color] of [[0,'#fff'],[.41,'#ffffff99'],[.76,'#ffffff29'],[1,'#ffffff65']]) shade.addColorStop(at,color)
      ctx.fillStyle=shade;ctx.fillRect(-1,-1,2,2)
    })
  }
  function moon(ctx,x,y,r,time,light) {
    // A projected hemisphere. The terminator shrinks to a line at quarter moon,
    // then reverses curvature. Only the shading moves, never the circular rim.
    const phase = time*tau/26 + 1.04, cosine=Math.cos(phase)
    const side = Math.sin(phase) < 0 ? -1 : 1
    ctx.save();ctx.translate(x,y);ctx.scale(r,r)
    const gain=ctx.globalAlpha
    ctx.rotate(.33);ctx.scale(side,1)
    const face=ctx.createRadialGradient(0,.12,.04,0,0,1)
    face.addColorStop(0,light?'#f9ffff30':'#bddbff0d')
    face.addColorStop(.67,light?'#f4fbffd4':'#bbd9f841')
    face.addColorStop(.98,light?'#fffffffa':'#f4faffb0')
    face.addColorStop(1,'#e7f4ff00');ctx.fillStyle=face
    ctx.globalAlpha=gain*(light?.22:.125)
    for(let i=-2;i<=2;i++) {
      const k=cosine+i*.028*(1-cosine*cosine)
      ctx.beginPath();ctx.arc(0,0,1,-Math.PI/2,Math.PI/2)
      ctx.ellipse(0,0,Math.abs(k),1,0,Math.PI/2,-Math.PI/2,k>=0)
      ctx.closePath();ctx.fill()
    }
    ctx.restore()
    ctx.save();ctx.translate(x,y);ctx.rotate(time*.084)
    ctx.globalAlpha*=.59+.10*Math.cos(.48*time)-.08*cosine
    ctx.drawImage(corona(light),-1.5*r,-1.5*r,3*r,3*r)
    ctx.restore()
  }

  // A direct-mapped 6 x 6 cache per depth. At most 1100 logical pixels plus
  // two 22 px gutters fit in six 256 px cells, even across a corner.
  const counts=[16,8,4], drift=[.8,2.1,4.6], radii=[1.7,3.2,5.4]
  const colors=['#e8edff','#93caff','#ffdb9b','#ffab94','#70839e','#4a80aa','#b88a4d','#b07268']
  function hash(i) {
    i=Math.imul(i^(i>>>16),0x7feb352d);i=Math.imul(i^(i>>>15),0x846ca68b)
    return ((i^(i>>>16))>>>0)/4294967296
  }
  function cellAt(cache,layer,u,v) {
    const key=layer*36+((u%6+6)%6)*6+(v%6+6)%6
    const cell=cache[key]??={stars:new Float32Array(counts[layer]*7)}
    if(cell.u===u && cell.v===v)return cell.stars
    cell.u=u;cell.v=v
    const stars=cell.stars
    const seed=Math.imul(u,73856093)^Math.imul(v,19349663)^Math.imul(layer+1,83492791)
    const cx=hash(seed+151)*.64+.18,cy=hash(seed+152)*.64+.18
    for(let i=0;i<stars.length;i+=7){
      const s=seed+i, t=hash(s+2), tight=(i%3===0 && layer!==2)
      stars[i]=(tight?cx+.36*(hash(s)-.5):hash(s))*256
      stars[i+1]=(tight?cy+.36*(hash(s+1)-.5):hash(s+1))*256
      stars[i+2]=t<.53?0:t<.78?1:t<.92?2:3
      stars[i+3]=radii[layer]*(.62+hash(s+3)*.95)
      stars[i+4]=hash(s+4)*tau
      stars[i+5]=.72+hash(s+5)*1.31
      stars[i+6]=hash(s+6)
    }
    return stars
  }
  function spark(index,soft) {
    return texture(index*2+Number(soft),32,ctx=>{
      const c=colors[index]
      radial(ctx,[[0,index<4?'#fffefa':c],[soft?.15:.07,c+'ed'],[soft?.48:.34,c+'65'],[.76,c+'16'],[1,c+'00']])
    })
  }
  function comet(ctx,w,h,time,light,top) {
    const n=Math.floor(time/11), start=n*11+(n?1.8+hash(n+183)*3.8:2.2)
    const progress=(time-start)/.88
    if(progress<=0 || progress>=1)return
    const direction=hash(n+11)<.5?-1:1
    const dx=w*(.34+.14*hash(n+1)),dy=Math.min(.13*h,.24*dx)
    const x=w*(.42+.16*hash(n+182))+direction*dx*(progress-.5)
    const y=top+Math.max(0,h-top)*(.02+.032*hash(n+18))+dy*progress
    const length=dx*.47, size=Math.min(1.25,Math.max(.65,w/930))
    ctx.save();ctx.translate(x,y);ctx.scale(direction,1);ctx.rotate(Math.atan2(dy,dx))
    ctx.globalAlpha*=Math.sin(Math.PI*progress)**.72
    const tail=ctx.createLinearGradient(-length,0,0,0)
    tail.addColorStop(0,light?'#7996bc00':'#758aff00');tail.addColorStop(.66,light?'#4979a854':'#8ccaff66');tail.addColorStop(1,light?'#306498ed':'#e7f7fffa')
    ctx.fillStyle=tail
    const alpha=ctx.globalAlpha
    for (let i=3;i>=1;i--) {
      ctx.globalAlpha=alpha*(i===1?.92:.13)
      ctx.beginPath();ctx.moveTo(0,-size);ctx.lineTo(-length,-size*i*i*.62);ctx.lineTo(-length,size*i*i*.62);ctx.lineTo(0,size);ctx.fill()
    }
    const radius=10*size
    ctx.drawImage(spark(light?5:1,false),-radius,-radius,2*radius,2*radius)
    ctx.restore()
  }
  function stars(ctx,w,h,time,light,cache,top,flyby,bottom=h) {
    const scale=Math.max(.58,Math.max(w,h)/1100),W=w/scale,H=h/scale
    const gain=ctx.globalAlpha
    ctx.save();ctx.scale(scale,scale)
    for(let z=0;z<3;z++) {
      const dx=time*drift[z],dy=-dx*.28
      for(let u=Math.floor((dx-22)/256);u<=Math.floor((W+dx+22)/256);u++) {
        for(let v=Math.floor((dy-22)/256);v<=Math.floor((H+dy+22)/256);v++) {
          const a=cellAt(cache,z,u,v)
          for(let i=0;i<a.length;i+=7) {
            const x=u*256+a[i]-dx, y=v*256+a[i+1]-dy
            if(x< -22||x>W+22||y< -22||y>H+22)continue
            const phase=a[i+4]+time*a[i+5],pulse=(.5+.5*Math.sin(phase))**4
            const r=a[i+3]*(1+pulse*.54)
            const clearance=Math.min(y*scale-top,bottom-y*scale)
            const mask=Math.min(1,.48+Math.abs(x/W-.5)*2.2+Math.abs(y/H-.45)) * Math.max(.29,Math.min(1,.5+clearance/96))
            ctx.globalAlpha=gain*mask*(.16+a[i+6]*.38+pulse*.46)*(light?.86:1)
            ctx.drawImage(spark(a[i+2]+(light?4:0),a[i+6]>.51),x-r,y-r,2*r,2*r)
          }
        }
      }
    }
    ctx.restore()
    if(flyby!==null)comet(ctx,w,h,flyby,light,top)
  }
  function frame(canvas,id,light,cache,time) {
    const ctx=canvas.getContext('2d');ctx.clearRect(0,0,480,240)
    if(id==='builtin-halo')moon(ctx,240,120,85,time,light)
    else stars(ctx,480,240,time,light,cache,24,time)
  }
  function poster(id,light) {
    const key=id+light
    if(!posters.has(key)) {
      const canvas=document.createElement('canvas');canvas.width=480;canvas.height=240
      frame(canvas,id,light,[],0);posters.set(key,canvas.toDataURL());canvas.width=canvas.height=0
    }
    return posters.get(key)
  }
  function play(still,id,light,readSpeed) {
    const canvas=document.createElement('canvas'), cache=[]
    canvas.className='combo-effect look-play';canvas.setAttribute('aria-hidden','true')
    canvas.width=480;canvas.height=240;canvas.style.opacity=still.style.opacity;still.after(canvas)
    let raf=0,previous=0,time=0
    function tick(now) {
      if(!canvas.isConnected || document.hidden)return
      if(!previous || now-previous>=32){
        if(previous)time+=Math.min(80,now-previous)*readSpeed()/1000
        frame(canvas,id,light,cache,time);previous=now
      }
      raf=requestAnimationFrame(tick)
    }
    frame(canvas,id,light,cache,time);raf=requestAnimationFrame(tick)
    return ()=>{cancelAnimationFrame(raf);cache.length=0;canvas.remove();canvas.width=canvas.height=0}
  }
  return {known,moon,stars,poster,play}
})()
