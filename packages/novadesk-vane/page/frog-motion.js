'use strict'

// Skip the eight legacy entry frames on each strip. Keep decoded images
// only for the active board / preview and their next targets, never for the gallery.
const vaneFrog = (() => {
  const clips = new Map([
    ['frog',       [0,48,3240,'惊鸿一瞥']],
    ['frog-rest',  [1,48,3680,'打坐']],
    ['frog-laugh', [2,64,3120,'捧腹大笑']],
    ['frog-guard', [3,32,2400,'上掌下拳',20,600]],
  ])
  function load(id) {
    const [index,count,ms,,intro=0,introMs=0]=clips.get(id), img=new Image()
    img.decoding='async'
    img.src=`figures/acting/act-${index}.webp?v=12`
    // Only a cold start of guard plays the standalone hop after the loop.
    return {id,img,count,ms,index,intro,introMs,entering:intro>0}
  }
  // Follow the moving loops forward. Seated and planted loops have almost
  // symmetrical breathing, so ease them towards the next breath without waiting a full cycle.
  const exits = [[0,8,14,21,27,34,40], [0,24], [0,8,16,24,32,40,48,56], [0,16,24]]
  function handoff(source, target, frame) {
    const {index:i,count}=source, j=target.index, seats=i===1||j===1
    const anchor=exits[i].find(n=>n>=frame-1e-5) ?? count
    const lateral=(i===0&&j===2)||(i===2&&j===0)
    const name=lateral?`side-${i}-${anchor%count}`:`route-${i}-${anchor%count}-${j}`
    const img=new Image()
    img.decoding='async'
    img.src=`figures/acting/${name}.webp?v=${lateral?1:2}`
    const deep=i===2 && anchor>=40 && anchor<=56
    return {img,source,target,anchor,name,distance:anchor-frame,progress:0,velocity:1,
      frames:seats?30:24, duration:lateral?(deep?570:475):seats?730:j===3?610:540}
  }
  function create(poster){
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=288
    canvas.className='frog-player';canvas.setAttribute('aria-hidden','true')
    canvas.dataset.articulated='';canvas.hidden=true
    poster.after(canvas)
    const ctx=canvas.getContext('2d')
    let current,next,frame=0,last,route
    function drawFrame(img, columns, n, after, fraction, tag) {
      if (last===tag) return
      last=tag
      ctx.clearRect(0,0,288,288)
      // A small chest expansion remains legible at the 92 px hub size.
      // Anchor the crossed feet and keep route endpoints continuous.
      const breath=columns===8 && current.index===1 ? (1-Math.cos((frame/48)*2*Math.PI))*4
        : route?.source.index===1 && route.anchor===24 ? 4*(1+Math.cos(route.progress*Math.PI)) : 0
      const draw=i=>ctx.drawImage(img,(i%columns)*288,Math.floor(i/columns)*288,288,288,0,-breath,288,288+breath)
      if(fraction){
        ctx.globalAlpha=1-fraction
        draw(n)
        ctx.globalCompositeOperation='lighter'
        ctx.globalAlpha=fraction
        draw(after)
        ctx.globalAlpha=1
        ctx.globalCompositeOperation='source-over'
      }else draw(n)
      canvas.dataset.frame=tag
      canvas.hidden=false
    }
    function advanceRoute(id,dt,transitionDt) {
      const s=route
      const forward=id===s.target.id
      const back=id===s.source.id
      if (!s.progress) {
        if (!forward || (s.target.img.complete && !s.target.img.naturalWidth)) {
          frame%=current.count
          route=null
          if(forward)next=null
          return false
        }
        // A missing optional sheet must never strand a result on screen.
        if(s.img.complete && !s.img.naturalWidth && s.target.img.naturalWidth){
          current=s.target;current.entering=false;frame=0;next=route=null
          return false
        }
        // Ease into the next junction; never rewind the eye glint or laugh.
        const travel = s.anchor-frame
        if (travel>0) {
          const rate = s.source.count/s.source.ms
          const u = 1-travel/s.distance
          const catchUp = Math.max(0, s.distance/190-rate)
          const breath=s.source.index===1||s.source.index===3
          frame+=Math.min(travel,breath?transitionDt*s.distance/220:dt*rate+transitionDt*catchUp*6*u*(1-u))
        }
        if (frame<s.anchor || transitionDt<=0 || !s.img.naturalWidth || !s.target.img.naturalWidth) {
          const pos=frame%current.count, n=Math.floor(pos), f=Math.floor((pos-n)*5)/5
          drawFrame(current.img,8,8+n,8+(n+1)%current.count,f,`${current.index}-${8+n}-${f}`)
          return true
        }
      }
      // Redirect from the current pose. For a third target leave by the nearer
      // endpoint and let its own entrance take over, without queuing requests.
      const dir=forward ? 1 : back ? -1 : s.progress<.5 ? -1 : 1
      s.velocity += (dir-s.velocity)*(1-Math.exp(-transitionDt/31))
      // Brake before the end even if an interrupt arrived on the last frame.
      if (dir*s.velocity<0 && (s.progress<.09 || s.progress>.91)) s.velocity=0
      s.progress += s.velocity*transitionDt/s.duration
      if (s.progress>=1 || s.progress<=0) {
        current=s.progress>=1?s.target:s.source
        frame=s.progress>=1?0:s.anchor%current.count
        current.entering=false
        if (current.id===id) next=null
        else if (!next || next.id!==id) next=id===s.source.id?s.source:id===s.target.id?s.target:load(id)
        route=null
        return false
      }
      const pos=s.progress*(s.frames-1), n=Math.floor(pos), f=Math.floor((pos-n)*8)/8
      drawFrame(s.img,6,n,n+1,f,`${s.name}-${n}-${f}`)
      return true
    }
    const base=poster.getAttribute('src')
    function paint(id,key,dt,still,transitionDt=dt){
      if(canvas.dataset.poseState!==(key||'fixed'))canvas.dataset.poseState=key||'fixed'
      if(still){
        // Reduced motion / offline pages may not receive another frame after load.
        if(!canvas.hidden||canvas.dataset.action!==id){
          canvas.hidden=true;canvas.dataset.action=id
          poster.src=`figures/acting/frog-${id}.webp?v=12`
          current=next=last=route=null;frame=0
        }
        return
      }
      if(canvas.dataset.action!==id||(!current&&!next&&last!=='poster')){
        canvas.dataset.action=id
        next=current?.id===id?null:route?.target.id===id?route.target:load(id)
      }
      if(!current && next?.img.complete && !next.img.naturalWidth){
        // Keep a usable still if the first animated strip fails to load.
        poster.src=`figures/acting/frog-${id}.webp?v=12`
        next=null;last='poster'
        return
      }
      if(next?.img.naturalWidth&&!current){
        current=next;next=null;frame=0;dt=0
      }
      if(!current)return
      if(current.entering){
        // Only a first appearance uses the stand-alone hop. Arrivals on
        // dedicated routes already land in the planted stance.
        frame+=(next?transitionDt:dt)*current.intro/(next?145:current.introMs)
        if(frame>=current.intro){current.entering=false;frame=0}
      }else if(route||next){
        route ||= handoff(current,next,frame)
        if(advanceRoute(id,dt,transitionDt))return
      }else {
        frame=(frame+dt*current.count/current.ms)%current.count
        if(current.count-frame<1e-5)frame=0
      }
      const {count,intro,entering}=current
      const start=8+(entering?count:0)
      const end=start+(entering?intro:count)
      const n=start+Math.floor(frame)
      const fraction=Math.floor((frame%1)*5)/5
      const tag=`${current.index}-${n}-${fraction}`
      drawFrame(current.img,8,n,n+1===end?8:n+1,fraction,tag)
    }
    return {paint,get phase(){return current ? frame/current.count : undefined},get action(){return canvas.dataset.action},get crossing(){return route || next || current?.entering ? canvas.dataset.action : null},remove(){
      canvas.remove();canvas.width=canvas.height=0;current=next=route=null
      if(base===null)poster.removeAttribute('src')
      else if(poster.getAttribute('src')!==base)poster.src=base
    }}
  }
  return {create,actions:new Map([...clips].map(([id,row])=>[id,row[3]])),duration:id=>clips.get(id)[2]}
})()
