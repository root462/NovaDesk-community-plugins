'use strict'

// All four behaviours use the original plumage, lighting, masks and fold lines.
// The twig belongs to the beak in local coordinates. Keep it off the node surface.
let plumSerial=0
function addPlumSprig(svg){
  const uid=`plum-${++plumSerial}`
  const body=svg.querySelector('.bird-lift')
  const flower=(x,y,scale,rot)=>`<g transform="translate(${x} ${y}) rotate(${rot}) scale(${scale})">${[0,72,144,216,288].map((a,i)=>`<path transform="rotate(${a})" d="M0 1 Q-7 -3 -4.3 -8 C-2 -11 2 -10 4 -8 Q7 -3 0 1" fill="url(#${uid}-rose)"/>`).join('')}<circle r="2.2" fill="#ffcf74"/><path d="M0 0L0 -5M0 0L-3 2M0 0L4 1" fill="none" stroke="#fff2b0" stroke-width=".85"/></g>`
  body.insertAdjacentHTML('beforeend',`<defs>
    <linearGradient id="${uid}-rose" x1="0" x2=".25" y2="1"><stop stop-color="#ff8075"/><stop offset=".72" stop-color="#db2747"/><stop offset="1" stop-color="#ac153e"/></linearGradient></defs>
    <g class="plum" opacity="0">
      <path d="M-3 10Q-2 3 3 -6L8 -12L7 -25M7 -17L22 -23M6 -10L19 -12L25 -16" fill="none" stroke="#794334" stroke-width="2.1"/>
      <path d="M7 -17Q-5 -19 -5 -28Q5 -28 7 -17M13 -11Q18 -7 25 -7Q24 -13 13 -11" fill="#248d83"/>
      ${flower(9,-26,.96,19)}${flower(20,-14,.73,32)}
      <ellipse cx="24" cy="-24" rx="3.3" ry="4.5" fill="#ee5361" transform="rotate(40 24 -24)"/></g>`)
  return body.querySelector('.plum')
}
function vanePerch(svg,kind){
  const classic=kind==='classic',paper=kind==='paper'
  const root=svg.querySelector('.bird-bank,.spirit-lift,.crane-lift')
  let feet,sprig,previousBranch=0
  if(classic){
    feet=document.createElementNS('http://www.w3.org/2000/svg','g')
    feet.setAttribute('fill','none');feet.setAttribute('stroke','#566777')
    feet.setAttribute('stroke-linecap','round');feet.setAttribute('stroke-width','1.9')
    feet.innerHTML='<path d="M78 90L76 108L89 110M76 108L70 111M94 90L96 108L110 110M96 108L91 111"/>'
    root.before(feet)
  }
  // Standing, bowing and offering have separate paths for weight shift and wing closure.
  // Never restart a joint on interruption, even midway through a landing.
  const values=new Float64Array(7),speed=new Float64Array(7)
  let ready=false
  function stance(action,u){
    const phase=u*Math.PI*2, wave=Math.sin(phase), beat=Math.sin(phase*2), lift=.5-.5*Math.cos(phase)
    let rest=0,bow=0,reach=0,offer=0,fan=0,tilt=0,sway=0
    if(action==='fold'){
      rest=1;tilt=-18+5*wave;fan=5*beat;reach=lift
    }else if(action==='descend'){
      rest=1;bow=.46+.4*lift+.13*beat;tilt=1+49*bow;fan=-14*bow+3*beat;reach=lift
    }else if(action==='blossom'){
      rest=offer=1;reach=lift*lift;tilt=-6-14*reach+2*wave
      fan=12+10*reach+4*Math.sin(phase-.35)
      sway=10+17*reach+7*Math.sin(phase-.61)
    }
    return [rest,bow,reach,offer,fan,tilt,sway]
  }
  function draw(action,u,dt,still){
    if(action==='blossom')sprig ||= addPlumSprig(svg)
    const target=stance(action,u)
    // Settle the feet first, then let the head and the sprig follow.
    for(let i=0;i<values.length;i++){
      if(still||!ready){values[i]=target[i];speed[i]=0;continue}
      const w=i===0?.026:i===3||i===4?.016:i===5?.019:.023, delta=values[i]-target[i], v=speed[i]+w*delta, decay=Math.exp(-w*dt)
      values[i]=target[i]+(delta+v*dt)*decay
      speed[i]=(speed[i]-w*v*dt)*decay
      if(Math.abs(values[i])<.0001&&!target[i])values[i]=speed[i]=0
    }
    ready=true
    const [land,dip,breath,branch,spread,turn,bend]=values
    if(feet&&(land||feet.style.opacity!=='0')){
      if(branch!==previousBranch){
        const v=branch
        feet.firstElementChild.setAttribute('d',`M${78-10*v} ${90-10*v}L${76-7*v} ${108-3*v}l13 2m-13 -2l-6 3M${94-13*v} ${90-12*v}L${96-10*v} ${108-3*v}l${14-3*v} 2m${-14+3*v} -2l-5 3`)
        previousBranch=v
      }
      feet.style.opacity=land
      feet.setAttribute('transform',`translate(0 ${90*(1-land)}) scale(1 ${land})`)
    }
    if(sprig&&(branch||sprig.getAttribute('opacity')!=='0')){
      const show=Math.min(1,Math.max(0,(branch-.50)/.45))
      sprig.setAttribute('opacity',show)
      sprig.setAttribute('transform',`translate(150 58) rotate(${bend}) scale(${show})`)
    }
    const angle=paper?turn*.28:turn
    return {land,dip,breath,branch,spread,angle}
  }
  // Score the visible pose rather than the flying wing clip hidden by a perch.
  draw.distance=(id,u,clip,old,velocity,wingStep)=>{
    const [land,,breath,,fan,tilt]=stance(id,u), planted=values[0]
    const wing=(pose,r,b)=>pose[3]*(1-r)+(108+9*b)*r
    const delta=wing(clip,land,breath)-wing(old,planted,values[2])
    const pitch=clip[2]*(1-land)+tilt-old[2]*(1-planted)-values[5]
    const tail=clip[5]*(1-land)+fan-old[5]*(1-planted)-values[4]
    const opposite=velocity[3]*wingStep<0 && planted<.8 && !land
    return delta*delta+.56*pitch*pitch+.37*tail*tail+20*(breath-values[2])**2+(opposite?90:0)
  }
  return draw
}
