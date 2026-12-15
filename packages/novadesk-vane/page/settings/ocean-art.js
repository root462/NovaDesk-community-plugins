// 深蓝 · The board and the single active preview share the same water textures.
const vaneOcean = (() => {
  const tau=Math.PI*2, id='builtin-ocean'
  // Standalone SVG fallback for exported mock combinations. Only an exact local
  // variant can opt in to the Canvas painter. No imported markup runs here.
  function fallback(bits) {
    const fish=bits&1 ? '<path fill="#326781" d="M72 90q9-5 16 0q-7 5-16 0l-4 3v-6zM54 96q7-4 13 0q-6 4-13 0l-3 2v-4z"/>' : ''
    const grass=bits&2 ? '<path fill="#135061" d="M4 240q20-17 9-51q19 28-2 51M15 240q5-25 26-31q-15 10-21 31M465 240q-8-25 5-39q-5 15 1 39"/>' : ''
    const reef='<path fill="#145267" fill-opacity=".56" d="M0 61l22 13 3 23 24 12 8 33 29 14 13 39 28 20 20 25H0ZM480 95l-20 12-17 39-40 9-6 35-37 50h120Z"/><path fill="none" stroke="#c68193" stroke-width="3" stroke-linecap="round" d="M27 103 31 75 19 61 18 47M30 82 51 63 52 49M39 73l2-17M21 63 10 60"/>'
    return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240"><defs><radialGradient id="sea" cx=".4" cy="0" r=".94"><stop stop-color="#59bdca" stop-opacity=".69"/><stop offset=".48" stop-color="#0c7395" stop-opacity=".43"/><stop offset="1" stop-color="#062445" stop-opacity=".38"/></radialGradient><linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ceeaff" stop-opacity=".25"/><stop offset="1" stop-color="#8bd7ff" stop-opacity="0"/></linearGradient></defs><rect width="480" height="240" fill="url(#sea)"/><path fill="url(#sun)" d="M145 0h25L75 208H8zM184 0h12l-23 196h-31zM210 0h6l33 180h-22z"/>${reef}${fish}${grass}</svg>`
  }
  const variants=Array.from({length:4},(_,i)=>({name:'深蓝.svg',svg:fallback(i)}))
  const index=new Map(variants.map((v,i)=>[v.svg,i]))
  const mode=effect=>effect && !effect.response && !effect.lightSvg ? index.get(effect.svg) : undefined
  const effect=bits=>variants[bits]
  function random(seed) {
    return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  }
  const rand=random(8763)
  const motes=Array.from({length:114},(_,i)=>({u:rand(),v:rand(),layer:i%3,shift:rand()*tau,rate:.7+.6*rand()}))
  const bubbles=Array.from({length:15},(_,i)=>({u:[.093,.194,.801,.91,.715][i%5]+rand()*.05,v:rand(),r:1.35+3.6*rand(),speed:.018+.015*rand(),shift:rand()*tau}))
  const school=Array.from({length:12},(_,i)=>({x:i*.020+.012*rand(),y:(rand()-.5)*(.02+.008*i),s:.53+rand()*.67,shift:rand()*tau}))
  const blades=Array.from({length:48},(_,i)=>({side:i%2,at:rand(),h:.04+.19*rand(),w:1.3+rand()*3.4,shift:rand()*tau}))
  const clamp=x=>Math.max(0,Math.min(1,x))
  const frac=x=>x-Math.floor(x)
  // The velocity and its integral use the same waves. Rooted animals bend
  // downstream. Free particles follow the displacement, even through a reversal.
  function current(t,x,y,drift=false) {
    const p=.87*t-2.3*x+1.22*y, q=1.51*t+1.64*x-3.1*y, r=.367*t+2.15*y+.7*x
    return drift ? -.63/.87*Math.cos(p)-.23/1.51*Math.cos(q)-.29/.367*Math.cos(r)
      : .63*Math.sin(p)+.23*Math.sin(q)+.29*Math.sin(r)
  }
  // The paired tip coordinates come from the same seed as the hard coral artwork.
  const tips=[
    [[96.6,79.6],[68.6,83.9],[150.4,85.4],[6.0,86.5],[109.0,86.5],[124.3,89.4],[36.5,89.5],[86.5,89.6],[51.6,93.4],[99.1,98.0],[151.2,100.2],[20.6,102.5],[82.6,104.1],[45.2,105.4],[61.9,106.1],[117.4,106.5],[163.3,108.9],[133.3,111.3],[15.2,114.4],[94.9,114.5],[146.2,118.0],[56.0,118.2],[77.4,119.0],[119.4,119.7],[32.5,122.9],[105.2,123.2]],
    [[73.4,198.8],[129.1,199.4],[163.2,204.7],[118.2,206.6],[86.4,206.7],[145.7,207.6],[99.5,207.7],[67.0,210.4],[130.6,212.4],[181.7,214.2],[53.9,215.2],[163.9,218.4],[107.2,219.6],[82.9,219.6],[142.0,220.3],[70.8,224.7],[94.9,225.4],[118.5,226.7],[39.2,228.0],[181.4,228.5],[55.0,231.2],[149.6,232.3],[131.8,232.8],[162.8,233.6],[107.7,234.4],[81.9,236.2]],
  ]
  const palette=[
    ['#102944','#125e67','#25b19c','#acffd2','#48f7b6'],
    ['#241d45','#9e4365','#ee8a7c','#ffe0a7','#ff9d73'],
    ['#141e45','#534581','#a67fd1','#ffd1f1','#d59cff'],
  ]
  // Use reef coordinates for the roots. A fixed set of strands is shared by
  // the board and gallery. Depth, curvature and lag are seeded once.
  function colony(x,y,height,colour,count,torch){
    const r=random(379*x+y)
    const strands=Array.from({length:count},(_,i)=>{
      const angle=tau*i*.381966, radial=Math.sqrt((i+.45)/count)
      const side=Math.cos(angle)*radial, depth=Math.sin(angle)*radial
      return {side,depth,phase:tau*r(),length:(.71+.48*r())*(1-.25*radial-.17*depth),
        thickness:(torch?.022:.034)*(.7+.59*r()),lag:.24+.51*r(),bend:r()-.5}
    }).sort((a,b)=>a.depth-b.depth)
    return {x,y,height,colour:palette[colour],strands,torch,ends:new Float32Array(count*3)}
  }
  const colonies=[
    [colony(49,313,70,0,32,true),colony(90,333,49,0,19,true),colony(153,349,46,2,31,false)],
    [colony(55,335,66,1,49,false),colony(117,349,46,1,27,false),colony(196,344,53,0,23,true)],
  ]
  function fan(ctx,i,t,u,v,push) {
    if(!water.fans.naturalWidth)return
    const rootX=i?94:28,rootY=i?252:202
    for(let k=0;k<3;k++) {
      const bend=current(t-.32-.19*k,u,v)*push
      const lift=.024*Math.sin(t*1.12+k*.91+i)
      ctx.save();ctx.translate(rootX,rootY)
      ctx.transform(1+lift,.036*bend,-(.114+.021*k)*bend,1-.038*bend*bend,0,0)
      ctx.drawImage(water.fans,340*k,270*i,340,270,-rootX,-rootY,340,270)
      ctx.restore()
    }
  }
  function softCoral(ctx,patch,t,u,v,push,alpha) {
    const {x,y,height,colour,strands,torch,ends}=patch
    ctx.save();ctx.translate(x,y);ctx.scale(height,height)
    const phase=x*.31+y*.116
    const swell=1+.056*Math.sin(t*1.33+phase)+.039*Math.cos(t*.72+phase)
    const velocity=push*current(t,u,v)
    const root=ctx.createRadialGradient(0,-.46,0,0,-.46,.89)
    root.addColorStop(0,colour[4]);root.addColorStop(1,colour[4]+'00')
    ctx.globalAlpha=alpha*.22;ctx.fillStyle=root;ctx.fillRect(-1,-1.36,2,1.82)
    const skin=ctx.createLinearGradient(0,.05,0,-.87)
    skin.addColorStop(0,colour[0]+'00');skin.addColorStop(.13,colour[1]+'33');skin.addColorStop(.49,colour[1]);skin.addColorStop(.91,colour[2]);skin.addColorStop(1,colour[3])
    const edge=ctx.createLinearGradient(0,0,0,-.64)
    edge.addColorStop(0,colour[3]+'00');edge.addColorStop(.3,colour[3]+'33');edge.addColorStop(1,colour[3])
    const shade=ctx.createLinearGradient(0,.05,0,-.44)
    shade.addColorStop(0,colour[0]+'00');shade.addColorStop(1,colour[0])
    // Batch the branches by depth. Reuse three numbers per tip for the cap pass.
    ctx.lineCap='round'
    for(let start=0;start<strands.length;start+=5){
      const limit=Math.min(start+5,strands.length),layer=strands[start]
      const opacity=alpha*(.82+.16*layer.depth), w=layer.thickness
      ctx.beginPath()
      for(let j=start;j<limit;j++){
        const a=strands[j],base=.18*a.depth+.08*a.bend
        const x0=a.side*(torch?.24:.46),len=a.length*swell*(1+.09*Math.cos(1.91*t+a.phase))
        const lagged=push*current(t-a.lag,u,v)
        const curl=Math.sin(2.17*t+a.phase)+.36*Math.cos(3.16*t+a.phase)
        const flex=torch?.56:.32,spread=a.side*(torch?.42:.57)
        const near=x0+spread*.41+velocity*flex*.43-.34*a.bend
        const far=x0+spread*.77+velocity*flex*1.17+.51*a.bend
        const end=x0+spread+len*(lagged*flex+.118*curl+.28*a.bend)
        const tip=base-len*(1-.16*lagged*lagged)+.084*curl+.095*a.side*a.side
        ctx.moveTo(x0,base)
        ctx.bezierCurveTo(near,base-len*.48,far,tip+.18*len-.09*curl,end,tip)
        ends[j*3]=end;ends[j*3+1]=tip;ends[j*3+2]=.6*lagged
      }
      ctx.globalAlpha=opacity*.54;ctx.strokeStyle=shade;ctx.lineWidth=w*2.79;ctx.stroke()
      ctx.globalAlpha=opacity;ctx.strokeStyle=skin;ctx.lineWidth=w*2.1;ctx.stroke()
      ctx.globalAlpha=opacity*.38;ctx.strokeStyle=edge;ctx.lineWidth=w*.72;ctx.stroke()
      ctx.fillStyle=colour[3];ctx.globalAlpha=opacity*(torch?1:.86)*(.84+.16*Math.cos(t*1.6+layer.phase))
      ctx.beginPath()
      for(let j=start;j<limit;j++){
        const end=ends[j*3],tip=ends[j*3+1],r=(w+strands[j].thickness)*.5
        ctx.moveTo(end,tip);ctx.ellipse(end,tip,r*(torch?1.39:1.1),r*(torch?1.6:1.34),ends[j*3+2],0,tau)
      }
      ctx.fill()
    }
    ctx.restore()
  }
  function polyps(ctx,i,t,u,v,push){
    const flow=push*current(t-.1,u,v)
    ctx.strokeStyle=i?'#a4d6f8':'#ffc7b4';ctx.lineCap='round';ctx.lineWidth=1.07
    ctx.beginPath()
    for(const [x,y] of tips[i]){
      const reach=1.8+1.36*Math.sin(t*1.67+x*.13+y*.54)+.28*Math.sin(t*2.17+x)
      const dx=reach*flow*.67
      ctx.moveTo(x,y);ctx.lineTo(x+dx-reach*.45,y-reach)
      ctx.moveTo(x,y);ctx.lineTo(x+dx+reach*.66,y-reach*.87)
    }
    ctx.stroke()
  }
  function texture(w,h,fn) {
    const c=document.createElement('canvas');c.width=w;c.height=h
    const ctx=c.getContext('2d'),image=ctx.createImageData(w,h),pixels=image.data
    for(let y=0,k=0;y<h;y++) for(let x=0;x<w;x++,k+=4) {
      pixels[k]=177;pixels[k+1]=244;pixels[k+2]=255;pixels[k+3]=255*clamp(fn(x/w,y/h))
    }
    ctx.putImageData(image,0,0)
    return c
  }
  // Spatial noise is evaluated only when the first consumer mounts. Surface
  // ripples and the sun shafts drift at different depths on the common clock.
  function makeTextures() {
    const r=random(79437),grid=Float32Array.from({length:16384},()=>r()-.5)
    function noise(x,y) {
      const a=Math.floor(x),b=Math.floor(y),i=a&127,j=(a+1)&127,k=(b&127)*128,l=((b+1)&127)*128
      let u=x-a,v=y-b;u*=u*(3-2*u);v*=v*(3-2*v)
      return (grid[k+i]*(1-u)+grid[k+j]*u)*(1-v)+(grid[l+i]*(1-u)+grid[l+j]*u)*v
    }
    const surface=texture(704,112,(u,v)=>{
      const x=(u-.43)*(16+8*v),y=v*15+v*v*13
      const dx=noise(x*.8,y*.52),dy=noise(x*1.38,y*.79)
      const n=noise(x+dy*1.4,y+dx*2.1)+.44*noise(x*2.7+dx,y*2.5)+.24*noise(x*5.2,y*4.6+dy)
      const specular=1/(1+260*(n-.19)*(n-.19))
      return (.22+n*.65+specular*.77)*Math.exp(-14*(u-.43)**2)*(1-v)**2
    })
    const shafts=texture(520,300,(u,v)=>{
      const a=(u-.48+.14*v)/(.32+v), f=a+.012*noise(a*5,v*3)
      const striation=.53+.44*noise(f*17,0)+.36*noise(f*49,1)+.22*noise(f*127,2)
      const bands=Math.exp(-41*(f+.21)**2)+.7*Math.exp(-196*(f-.114)**2)+.43*Math.exp(-96*(f-.352)**2)+.36*Math.exp(-60*(f+.57)**2)
      return bands*striation*(1-v)**2*(.9+.33*noise(u*9,v*8))
    })
    const images=['west','east','fans'].map(side=>{
      const img=new Image();img.crossOrigin='anonymous';img.src=`ocean/${side}.webp?v=reef-3`;return img
    })
    return {surface,shafts,reefs:images.slice(0,2),fans:images[2],ready:Promise.allSettled(images.map(img=>img.decode()))}
  }
  function ready() {return water.ready}
  let water,users=0,eviction
  function acquire() {
    clearTimeout(eviction)
    if(!water) water=makeTextures()
    users++
    let released=false
    return ()=>{
      if(released)return
      released=true
      if(--users)return
      // Reuse across rapid hover, toggle and card-to-detail transitions.
      eviction=setTimeout(()=>{
        if(users)return
        for(const c of [water.surface,water.shafts]) c.width=c.height=0
        water=null
      },450)
    }
  }
  function life(ctx,w,h,t,light,bits,gain,force) {
    const unit=Math.min(w,h*1.7)
    if(bits&1) {
      ctx.fillStyle=light?'#07536f':'#102140'
      const progress=frac(.37+t/76),x=progress*1.64-.19
      ctx.globalAlpha=gain*(light?.55:.43)*Math.min(1,progress*12,(1-progress)*12)
      for(const f of school){
        const pulse=t*2.9+f.shift
        const y=.142+.58*f.y+.015*Math.sin(t*.14)+.006*Math.sin(pulse*.55)
        ctx.save();ctx.translate(w*(x-f.x+.006*Math.sin(pulse*.46)),y*h)
        ctx.rotate(.12*Math.cos(pulse*.55)+.12*Math.cos(t*.14))
        const size=unit*.018*f.s;ctx.scale(size,size)
        const tail=-.51+.095*Math.sin(pulse*1.72)
        ctx.beginPath();ctx.moveTo(.56,0);ctx.bezierCurveTo(.31,-.20,.07,-.22,-.27,-.037)
        ctx.quadraticCurveTo(-.38,-.07,tail,-.18);ctx.lineTo(tail+.048,0);ctx.lineTo(tail,.18)
        ctx.quadraticCurveTo(-.38,.08,-.27,.037);ctx.quadraticCurveTo(.17,.27,.56,0);ctx.fill()
        ctx.beginPath();ctx.moveTo(-.13,-.1);ctx.lineTo(-.11,-.21);ctx.lineTo(.16,-.1);ctx.fill();ctx.restore()
      }
    }
    if(bits&2) {
      // The blades share a root on a rock shelf. Fade the bases into its shadow.
      const leaf=ctx.createLinearGradient(0,0,0,-1)
      leaf.addColorStop(0,light?'#14587300':'#091e3400')
      leaf.addColorStop(.33,light?'#0b5863':'#154455')
      leaf.addColorStop(1,light?'#47b4a7':'#387073')
      ctx.fillStyle=leaf
      for(const a of blades){
        const group=Math.floor(a.at*3),cluster=(group+.32)/3,spread=a.at*3-group-.5
        const anchor=(.022+cluster*.134+.029*spread)*Math.min(w,h*1.75)
        const x=a.side?w-anchor:anchor,y=h*(.577+.038*group+.028*a.side)
        const height=Math.min(h,unit)*a.h*(.64-.34*cluster),r=a.w*unit/1350
        const sway=force*current(t-.47,x/w,y/h)+.20*Math.sin(t*1.86+a.shift)
        const tip=x+height*(.31*sway+.13*Math.sin(a.shift)+.55*spread),mid=x+height*.15*force*current(t,x/w,y/h)
        ctx.globalAlpha=gain*(light?.62:.43)*(1-a.at*.62)
        ctx.save();ctx.translate(0,y);ctx.scale(1,height)
        ctx.beginPath();ctx.moveTo(x-r,0);ctx.bezierCurveTo(mid-r*1.8,-.45,tip-r*1.3,-.60,tip,-1)
        ctx.bezierCurveTo(tip+r*1.4,-.58,mid+r*1.9,-.36,x+r,0);ctx.fill();ctx.restore()
      }
    }
  }
  function paint(ctx,w,h,t,light,bits,level=1,header=0,slots=[]) {
    const gain=ctx.globalAlpha,unit=Math.min(w,h*1.6),scale=Math.max(.54,unit/1040)
    const force=.89+.18*clamp(level)
    const cx=w*((light?.425:.60)+.021*Math.sin(t*.25))
    ctx.save()
    const depth=ctx.createLinearGradient(0,0,0,h)
    // Day and night both have a water column. Leave the host base to the other effects.
    depth.addColorStop(0,light?'#10507a':'#122b49');depth.addColorStop(.41,light?'#084266':'#091b34');depth.addColorStop(1,light?'#041426':'#030a16')
    ctx.globalAlpha=light ? .96 : .95;ctx.fillStyle=depth;ctx.fillRect(0,0,w,h)
    ctx.save();ctx.translate(cx,-h*.084);ctx.scale(w,h)
    const glow=ctx.createRadialGradient(0,0,0,0,0,light?.83:.63)
    glow.addColorStop(0,light?'#70e6e6':'#c7dbff');glow.addColorStop(.29,light?'#1698ae':'#536da5');glow.addColorStop(1,light?'#06578a00':'#344d8300')
    ctx.globalAlpha=gain*(light?.62:.42);ctx.fillStyle=glow;ctx.fillRect(-1,0,2,1.2);ctx.restore()
    const flicker=.88+.12*Math.sin(t*.68)
    ctx.globalAlpha=gain*(light?.58:.31)*flicker
    ctx.drawImage(water.shafts,((light?-.055:.13)+.026*Math.sin(t*.16))*w,0,w*1.1,h*.96)
    ctx.globalAlpha=gain*(light?.29:.12)*(1.86-flicker)
    ctx.drawImage(water.shafts,((light?-.19:.055)+.035*Math.sin(t*.26))*w,0,w*1.24,h*(.66+.062*Math.sin(t*.25)))
    for(let i=0;i<2;i++) {
      ctx.globalAlpha=gain*(light?.63:.29)*(.74+.26*Math.sin(t*.76+i*3.14))
      ctx.drawImage(water.surface,w*(-.087+.027*Math.sin(.32*t+i*2)),h*(-.012+.008*Math.sin(t*.4+i)) + header*.61,w*(1.14+.055*i),h*(.16+.055*i+.019*Math.sin(t*.35+i)))
    }
    // Offset islands frame a clear channel. Rock and hard coral stay anchored.
    for(let i=0;i<2;i++){
      const reef=water.reefs[i]
      if(!reef.naturalWidth)continue
      const portrait=clamp(1.36-w/h)
      const rw=Math.min(w*(.302+.18*portrait),unit*.325+.16*portrait*w)*(i ? .84 : 1)
      const rh=Math.min(h*.84,rw*1.73)
      const x=(i ? w-rw : 0)+(i?1:-1)*portrait*rw*.19
      const y=Math.min(h*.445,h*.9-rh)
      const u=(x+rw*(i?.74:.18))/w,v=(y+.52*rh)/h,push=i?-force:force
      ctx.globalAlpha=gain*(light?.99:.64)
      ctx.save();ctx.translate(i?x+rw:x,y);ctx.scale((i?-rw:rw)/380,rh/540)
      fan(ctx,i,t,u,v,push)
      ctx.restore()
      ctx.drawImage(reef,x,y,rw,rh)
      ctx.save();ctx.translate(i?x+rw:x,y);ctx.scale((i?-rw:rw)/380,rh/540)
      ctx.globalAlpha=gain*(light?.82:.45)
      polyps(ctx,i,t,u,v,push)
      for(const patch of colonies[i]) softCoral(ctx,patch,t,u,v,push,gain*(light?.98:.63))
      ctx.restore()
      // A faint moving caustic crosses the upper branches, not the rock silhouette.
      ctx.globalAlpha=gain*(light?.092:.038)
      ctx.drawImage(water.surface,x+rw*((i?.08:-.46)+.09*Math.sin(t*.52+i)),y+rh*(.25+.052*Math.sin(t*.59+i)),rw*1.42,rh*.35)
    }
    const shade=ctx.createLinearGradient(0,h*.54,0,h)
    shade.addColorStop(0,light?'#06142500':'#050c1c00')
    shade.addColorStop(.37,light?'#051526b0':'#040c1bb0')
    shade.addColorStop(1,light?'#051022ed':'#040b17ed')
    ctx.globalAlpha=gain;ctx.fillStyle=shade;ctx.fillRect(0,h*.54,w,h*.46)
    if(bits) life(ctx,w,h,t,light,bits,gain,force)
    ctx.fillStyle=light?'#c3f4fa':'#c3d9ff'
    for(const m of motes){
      const u=frac(m.u+t*.0028*m.rate+.016*force*current(t-.13*m.layer,m.u,m.v,true)+.003*Math.sin(t*.72+m.shift))
      const v=frac(m.v-t*(.003+.002*m.layer)*m.rate+.004*Math.sin(t*.52+m.shift))
      const fade=Math.min(1,v*14,(1-v)*14,u*20,(1-u)*20)
      ctx.globalAlpha=gain*fade*(light?.29:.24)*(.46+.2*m.layer+.28*Math.cos(t*.77+m.shift))
      ctx.beginPath();ctx.arc(u*w,v*h,(.48+m.layer*.44)*scale*m.rate,0,tau);ctx.fill()
    }
    for(const b of bubbles){
      const v=frac(b.v+t*b.speed),u=b.u+.014*force*current(t-.19,b.u,1-v,true)+.008*Math.sin(t*1.18+b.shift)
      const r=b.r*scale*(.69+.43*v),x=u*w,y=h*(1-v)
      ctx.globalAlpha=gain*Math.min(1,v*10,(1-v)*8)*(.36+.64*level)
      ctx.lineWidth=Math.max(.56,r*.17);ctx.strokeStyle=light?'#a8e7ff40':'#a2bfff30'
      ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.stroke()
      ctx.strokeStyle=light?'#daffffac':'#d6e3ff88';ctx.beginPath();ctx.arc(x,y,r*.81,3.72,4.81);ctx.stroke()
    }
    // Reuse the card rectangles from the layout pass, independent of node drift.
    if(slots.length){
      const tint=light?'4,32,54':'5,18,38'
      const wash=ctx.createRadialGradient(0,0,0,0,0,1)
      wash.addColorStop(0,`rgba(${tint},.83)`)
      wash.addColorStop(.49,`rgba(${tint},.65)`)
      wash.addColorStop(1,`rgba(${tint},0)`)
      ctx.fillStyle=wash
      for(const rect of slots){
        const stacked=rect.width<rect.height*1.6
        const x=rect.x+rect.width*.5,y=rect.y+rect.height*(stacked?.74:.5)
        ctx.globalAlpha=gain*(.62+.38*clamp(4*y/h-1))
        ctx.save();ctx.translate(x,y);ctx.scale(rect.width*.69+36,rect.height*(stacked?.45:.72)+28)
        ctx.fillRect(-1,-1,2,2);ctx.restore()
      }
    }
    if(header){
      const cutoff=Math.min(h*.32,header+54)
      const canopy=ctx.createLinearGradient(0,0,0,cutoff)
      const tint=light?'3,17,34':'4,11,27'
      canopy.addColorStop(0,`rgba(${tint},.89)`)
      canopy.addColorStop(Math.min(.72,header/cutoff*.77),`rgba(${tint},.74)`)
      canopy.addColorStop(1,`rgba(${tint},0)`)
      ctx.globalAlpha=gain;ctx.fillStyle=canopy;ctx.fillRect(0,0,w,cutoff)
    }
    ctx.restore()
  }
  // At most four combinations per theme. Only the currently playing card owns a canvas.
  const posters=new Map()
  function sample() {
    const c=document.createElement('canvas');c.width=480;c.height=240
    return c
  }
  function frame(c,light,bits,time){
    const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);paint(ctx,c.width,c.height,time,light,bits)
  }
  function poster(img,light,bits) {
    const key=bits+(light?4:0)
    if(posters.has(key)){img.src=posters.get(key);return}
    const release=acquire()
    ready().then(()=>{
      if(!img.isConnected)return
      if(!posters.has(key)){
        const c=sample()
        frame(c,light,bits,0)
        const src=c.toDataURL('image/webp',.94)
        if(water.fans.naturalWidth && water.reefs.every(reef=>reef.naturalWidth))posters.set(key,src)
        c.width=c.height=0;img.src=src
        return
      }
      img.src=posters.get(key)
    }).finally(release)
  }
  function play(still,light,bits,readSpeed){
    const release=acquire(),c=sample()
    c.className='combo-effect look-play';c.setAttribute('aria-hidden','true');c.style.opacity=still.style.opacity
    still.after(c);frame(c,light,bits,0)
    let last=0,time=0,raf
    function tick(now){
      if(!c.isConnected || document.hidden)return
      if(!last || now-last>=32){
        if(last)time+=Math.min(80,now-last)*Math.min(1.45,readSpeed())/1000
        frame(c,light,bits,time);last=now
      }
      raf=requestAnimationFrame(tick)
    }
    raf=requestAnimationFrame(tick)
    return ()=>{cancelAnimationFrame(raf);c.remove();c.width=c.height=0;release()}
  }
  return {id,mode,effect,acquire,ready,paint,poster,play}
})()
