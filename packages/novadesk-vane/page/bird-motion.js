'use strict'

// The board and its one active preview use the existing visual clock.
const vaneBirdMotion = (() => {
  // Keep the detailed routing signal and the binding groups separate. A live
  // request can change phase without restarting its animation.
  const groups=[
    {id:'idle',label:'空闲',keys:['idle']},
    {id:'active',label:'请求中',keys:['arrival','dispatch','retry','output'],hint:'接收、发送、重试、回传'},
    {id:'success',label:'成功',keys:['success']},
    {id:'other',label:'其他结果',keys:['failure','cancel','dropped'],hint:'失败、取消、结果未知'},
  ]
  function defaults(choices){
    return Object.fromEntries(groups.flatMap(group=>group.keys.map(key=>[key,choices[group.id]])))
  }
  const library={
    classic:{name:'喜鹊',base:'glide',actions:new Map([['glide','轻展'],['fold','栖立小憩'],['descend','俯身啄食'],['blossom','衔梅报喜']]),
      recommended:defaults({idle:'fold',active:'glide',success:'blossom',other:'descend'})},
    spirit:{...vaneForms.catalog.spirit,
      recommended:defaults({idle:'flame',active:'glide',success:'lotus',other:'plume'})},
    paper:{...vaneForms.catalog.paper,
      recommended:defaults({idle:'sheet',active:'glide',success:'plane',other:'boat'})},
    frog:{name:'奶蛙',base:'frog',actions:vaneFrog.actions,
      recommended:defaults({idle:'frog-rest',active:'frog-laugh',success:'frog',other:'frog-guard'})},
  }
  const rigs=new WeakMap()
  let board, sample, signal = 'idle', activeIds = new Set()
  const liveKey = kind => sample?.kind === kind ? sample.track.key : board?.track.key ?? signal
  const changed = () => window.dispatchEvent(new Event('vane-form-idle'))
  function rig(svg,kind){
    if(kind==='frog')return {svg,player:vaneFrog.create(svg)}
    const prefix=kind==='paper'?'crane':'spirit'
    const part=id=>svg.querySelector(`.${prefix}-${id}`)
    svg.dataset.articulated=''
    return {svg,kind,form:vaneForms.catalog[kind]&&vaneForms.create(svg,kind),perch:vanePerch(svg,kind),crest:part('crest'),beak:part('beak'),bank:svg.querySelector('.bird-bank'),body:part('lift'),near:part('near'),far:part('far'),tail:part('tail'),
      neck:part('neck'),shade:svg.querySelectorAll('.crane-shade'),shadow:part('shadow'),glow:svg.querySelectorAll('.spirit-rays,.spirit-shine,.spirit-flare')}
  }
  function bind(svg,kind,bindings,rate=1,previous){
    const fixed=kind
    if(kind?.startsWith('frog'))kind='frog'
    if(!svg||!Object.hasOwn(library,kind))return null
    if(!rigs.has(svg))rigs.set(svg,rig(svg,kind))
    const rules = bindings?.[kind] || {}
    if (previous?.joint.svg === svg && previous.fixed === fixed && JSON.stringify(previous.rules) === JSON.stringify(rules)) {
      previous.rate = rate
      return previous
    }
    const slot = {joint:rigs.get(svg), kind, fixed, rules, rate, gate:vanePlayback.gate(), track:vanePlayback.create()}
    slot.track.route(slot, signal, false)
    return slot
  }
  function action(kind,rules,key,fixed){
    const id=rules?.[key]||library[kind].recommended[key]
    return !id||id==='fixed'?rules?.base||(kind==='frog'&&fixed)||library[kind].base:id
  }
  // Periodic Hermite curves with zero tangent at reversals, preserving joint limits.
  function slope(a,b){return a*b<=0?0:2*a*b/(a+b)}
  function sampleClip(clip,time,out){
    const duration=clip[0], last=clip.length-1
    let i=1
    while(i<last && clip[i+1][0]<=time)i++
    const a=clip[i], b=clip[i===last?1:i+1], before=clip[i===1?last:i-1], after=clip[i>=last-1?i-last+2:i+2]
    const gap=(x,y)=>y[0]-x[0]+(y[0]<=x[0]?duration:0)
    const length=gap(a,b), left=gap(before,a), right=gap(b,after)
    const t=(time-a[0])/length, s=1-t
    for(let k=1;k<a.length;k++){
      const step=(b[k]-a[k])/length, start=slope((a[k]-before[k])/left,step), end=slope(step,(after[k]-b[k])/right)
      out[k-1]=a[k]+(b[k]-a[k])*t*t*(3-2*t)+length*t*s*(s*start-t*end)
    }
  }
  // A new clip can interrupt another at any instant. Keep both position and velocity.
  // The damped joints chase the moving target, without queuing a transition per event.
  const response=[.022,.024,.026,.036,.035,.019,.026,.022,.058]
  // Search only when changing clips. Leave all joint velocities intact.
  function entry(j,id,clip){
    const probe=j.target, after=new Float64Array(9)
    let best=Infinity, start=0
    for(let i=0;i<48;i++){
      const t=i*clip[0]/48
      sampleClip(clip,t,probe);sampleClip(clip,t+12,after)
      const score=j.perch.distance(id,i/48,probe,j.values,j.velocity,after[3]-probe[3])
      if(score<best){best=score;start=t}
    }
    return start
  }
  function advance(j,clip,dt,still,id,transition){
    j.time=still?0:(j.time+dt)%clip[0]
    sampleClip(clip,j.time,j.target)
    const blinkAt=id==='seek'?810:id==='descend'?1280:clip[0]-.13*clip[0]
    j.target[8]=!still&&['glide','seek','descend','fold','blossom'].includes(id)?Math.exp(-(((j.time-blinkAt)/63)**2)):0
    if(!j.values||still){j.values=j.target.slice();j.velocity.fill(0);return}
    for(let i=0;i<response.length;i++){
      const w=response[i]*(transition||1), decay=Math.exp(-w*dt), offset=j.values[i]-j.target[i], c=j.velocity[i]+w*offset
      j.values[i]=j.target[i]+(offset+c*dt)*decay
      j.velocity[i]=(j.velocity[i]-w*c*dt)*decay
    }
  }
  function pose(slot,dt,rest,energy,classic){
    if(!slot)return
    const {joint:j,kind,rules}=slot
    const signal=slot.audition?'idle':slot.key===undefined?slot.track.key:slot.key
    const target=slot.audition||slot.track.current?.id||action(kind,rules,signal,slot.fixed)
    const manual=slot.key!==undefined||slot.track.current?.manual||slot.force
    slot.force=false
    slot.gate.select(slot,target,signal,manual,rest||!state.motion)
    const {id,key,limit}=slot.gate
    // A paused board receives zero-length paints for data changes. Show its
    // current target without leaving an unfinished fold on screen.
    if(j.form&&!dt&&!state.motion)rest=true
    const transitionDt=dt*(rules.transition||1)
    dt*=rules.speed||1
    if(j.player){j.player.paint(id,key,Math.min(dt,limit),rest,transitionDt);return}
    const clipId=j.form?'glide':id, clip=vaneBirdClips[kind][clipId]
    if(j.id!==id){
      j.id=id;j.svg.dataset.action=id
      if(j.time===undefined)j.time=0
      else if(!j.form&&j.values&&!rest)j.time=entry(j,clipId,clip)
      j.blendMs=j.values&&!rest?0:400
      j.target ||= new Float64Array(9)
      j.velocity ||= new Float64Array(9)
    }
    if(j.svg.dataset.poseState!==(key||'fixed'))j.svg.dataset.poseState=key||'fixed'
    const drive=key==='output'?Math.max(-.16,Math.min(.19,(energy-.68)*.65)):0
    j.drive=rest?0:(j.drive||0)+(drive-(j.drive||0))*(-Math.expm1(-dt/210))
    j.blendMs+=transitionDt
    const stride=Math.min(limit,dt*(1+j.drive))
    const open=j.form?j.form(id,stride,transitionDt,rest):1
    if(!j.form){
      const form=!rest&&j.blendMs<375?'changing':id
      if(j.svg.dataset.form!==form)j.svg.dataset.form=form
    }
    if(!open)return
    // Substeps keep fast playback and long frames on the same joint trajectories.
    let remaining=Math.min(stride,clip[0]*2)
    do {
      const step=Math.min(remaining,16)
      advance(j,clip,step,rest,clipId,!j.form&&j.blendMs<300?transitionDt/(dt||1):1)
      remaining-=step
    }while(remaining>0&&!rest)
    const {land,dip,breath,branch,spread,angle}=j.perch(clipId,j.time/clip[0],transitionDt,rest)
    const [x,y,pitch,near,far,tail,detail,accent,blink]=j.values
    const n=near/100, f=far/100, tuck=1-open
    const blend=(flight,ground)=>flight+(ground-flight)*land
    const trim=blend(tail,0)+spread
    const px=blend(x,kind==='classic'?-11*branch:-3*dip)
    const py=blend(y,kind==='classic'?-4+2*breath+branch*(6-3.5*breath):4*breath)
    const turn=blend(pitch,0)+angle
    const root=kind==='classic'?j.bank:j.body
    root.style.transform=`translate(${px}px,${py}px) rotate(${turn}deg) scale(${1-.12*branch})`
    if(kind==='classic'){
      classic?.(blend(n,1.08+.09*breath),blend(f,1),trim,blend(detail,85+12*breath),blend(accent,4),blink,land,branch)
    }else if(kind==='paper'){
      j.tail.style.transform=`rotate(${trim+land*12+38*tuck}deg)`
      j.neck.style.transform=`rotate(${blend(detail,-28+72*dip+6*breath)+68*tuck}deg)`
      j.beak.style.transform=`rotate(${blend(accent,7+15*breath)+55*tuck}deg)`
      j.near.style.transform=`skewX(${blend(-14+35*n,-19+9*breath)}deg) scaleY(${(.24+1.13*n)*open+.07*tuck})`
      j.far.style.transform=`skewX(${blend(23*f,-5+10*breath)}deg) scaleY(${(1-.64*f)*open+.12*tuck})`
      j.shade[0].style.opacity=.02+.18*f
      j.shade[1].style.opacity=.02+.13*n
      j.shadow.style.opacity=.38+.52*n
    }else{
      j.crest.style.transform=`rotate(${blend(detail,10+18*breath)}deg)`
      j.tail.style.transform=`rotate(${trim}deg) scaleX(${1-.04*n})`
      j.near.style.transform=`rotate(${4-40*n-56*tuck}deg) scaleY(${blend(1-.31*n,.74)})`
      j.far.style.transform=`rotate(${-12+26*f-42*tuck}deg) scaleY(${blend(1-.44*f,.51)})`
      for(const light of j.glow)light.style.opacity=Math.min(1,accent)
    }
  }
  // Read terminal events separately from the dominant flow. Concurrent
  // requests keep their main pose while one result is shown on top.
  let lastTerminal
  function route(){
    if(!window.vanePoseReview)return
    const flows=liveFlows(), chart=$('chart').dataset
    const arriving=flows.some(flow=>!activeIds.has(flow.id))
    activeIds=new Set(flows.map(flow=>flow.id))
    const resolved=window.vanePoseReview.resolve(chart,flows)
    const main=vanePlayback.results.has(resolved)?'idle':resolved
    const terminal=terminalSignal
    const ended=terminal && terminal!==lastTerminal && main && !activeIds.has(terminal.id)
    lastTerminal=terminal
    if(main===signal && !arriving && !ended)return
    signal=main
    for(const slot of [board,sample]){
      if(!slot)continue
      slot.track.route(slot,main,arriving)
      if(ended && !arriving && state.motion && !reducedMotion && pageVisible()){
        slot.track.result(slot,terminal.result||'dropped')
      }
    }
    changed()
  }
  window.addEventListener('vane-viewchange',route)
  function release(slot,next){
    const j=slot?.joint
    if(j?.player&&j.svg!==next){j.player.remove();rigs.delete(j.svg)}
  }
  function play(slot, dt, realMs, rest, energy, draw) {
    if (!slot) return
    const before = slot.track.current, oldId=slot.gate.id, pending=slot.gate.pending
    slot.track.tick(slot, dt, realMs, rest)
    pose(slot, dt, rest, energy, draw)
    slot.gate.observe(slot,rest||!state.motion)
    if (before !== slot.track.current || oldId!==slot.gate.id || pending!==slot.gate.pending) changed()
  }
  return {library, groups, action, liveKey,
    liveState(){return board && {kind:board.kind, key:board.track.key, rules:board.rules, fixed:board.fixed, playing:board.track.current}},
    get previewGate(){return sample?.gate},
    get boardGate(){return board?.gate},
    get previewAction(){ return sample?.track.current },
    get previewMain(){ return sample?.track.main },
    live(svg,kind,bindings){release(board,svg);board=bind(svg,kind,bindings,1,board);route()},
    sample(svg,kind,bindings,rate){release(sample,svg);sample=bind(svg,kind,bindings,rate,sample)},
    test(key,bindings,step,fixed,audition){
      if (!sample) return
      const rules = bindings?.[sample.kind] || {}
      if (sample.key !== key || sample.fixed !== fixed || sample.audition !== audition || JSON.stringify(sample.rules) !== JSON.stringify(rules)) sample.track.configure()
      sample.audition=audition
      if(fixed) sample.fixed=fixed
      sample.step=step;sample.key=key;sample.rules=rules
    },
    tryIdle(){
      if (!sample) return
      sample.track.improvise(sample,true)
      changed()
    },
    follow(){ if(sample){sample.track.reset();sample.force=true} },
    suspend(){
      for (const slot of [board,sample]) if(slot){slot.track.reset();slot.gate.clear()}
    },
    paint(dt,rest,energy,draw,preview){
      const realMs = dt / (state.motionScale || 1)
      play(board,dt,realMs,rest,energy,draw)
      if(sample){
        const elapsed=realMs*sample.rate
        play(sample,elapsed,realMs,rest,energy,preview)
        if(sample && !rest && sample.gate.settled)sample.step?.(elapsed,sample.gate)
      }
    },
  }
})()
