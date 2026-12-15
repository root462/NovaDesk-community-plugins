'use strict'

// The composition browser previews the same effects and poses as the board.
const vaneComposition = (() => {
  const samples = {
    bird: [{id:'classic',name:'喜鹊'}, {id:'spirit',name:'灵鸟'}, {id:'paper',name:'纸鹤'}, {id:'frog',name:'奶蛙'}],
    nodes: vaneNodeStyles.presets,
  }
  // The four base actions share a single library card. The existing figure key records the choice.
  const stills = vanePoseReview.poses
  const knownFigure = id => stills.has(id) || samples.bird.some(row=>row.id===id)
  const cardId = id => stills.has(id) ? 'frog' : id
  const stillUrl = id => `figures/${id}.webp?v=12`
  function showStill(id,bindings) {
    if(!stills.has(id))return
    const hub=document.querySelector('.gateway .hub')
    let img=hub.querySelector('.figure-still')
    if(!img){img=new Image();img.className='figure-still';img.alt='';hub.append(img)}
    if(img.getAttribute('src')!==stillUrl(id))img.src=stillUrl(id)
    document.documentElement.dataset.lookBird='frog'
    vaneBirdMotion.live(img,id,bindings)
  }
  const icons = {
    profile:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    background:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
    bird:'M4 20 14 10M5 18l1-7 8-8a5 5 0 0 1 7 7l-8 8zM10 14h7',
    nodes:'M9 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 6l6 4M9 18l6-4',
    settings:'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8M7 4h4v4H7zM14 10h4v4h-4zM9 16h4v4H9z',
    check:'m5 12 4 4 10-10',close:'m6 6 12 12M18 6 6 18',
  }
  const icon = key => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`
  const names = {profile:'整套方案',background:'背景',bird:'中心形象',nodes:'节点样式',settings:'整体设置'}
  const sections = Object.keys(names)
  function init(root, opts) {
    const q = s => root.querySelector(s)
    const nav=q('[data-look-nav]'), grid=q('[data-look-grid]'), scroll=q('.look-body'), drawer=q('.look-drawer'), scrim=q('.look-scrim')
    const browser=q('[data-look-browser]'), heading=q('.look-body h3'), add=q('[data-look="new"]')
    const compact=matchMedia('(max-width:799px)')
    const svg = document.querySelector('.hub .flight-bird').cloneNode(true)
    svg.querySelectorAll('[style]').forEach(el=>el.removeAttribute('style'))
    const classic = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg))
    // Reuse a single live SVG across cards and drawers. Its paints must not resolve
    // to the board's gradients when previewing a different playback speed.
    svg.classList.add('classic-live')
    svg.setAttribute('aria-hidden','true')
    for (const def of svg.querySelectorAll('[id]')) def.id = `sample-${def.id}`
    for (const path of svg.querySelectorAll('[fill^="url(#"]')) {
      path.setAttribute('fill',path.getAttribute('fill').replace('url(#','url(#sample-'))
    }
    document.querySelector('.hub .flight-bird').insertAdjacentHTML('afterend',paperCrane()+spiritBird())
    const spirit = document.querySelector('.hub .spirit-bird')
    const crane = document.querySelector('.hub .paper-bird')
    const bodies={classic:document.querySelector('.hub .flight-bird'),spirit,paper:crane}
    let section='profile', filter='all', visible=false, target, restoreId, priorScroll=0, playing, restored, undo
    const groups=['background','bird','nodes']
    nav.innerHTML=sections.map(k=>`${k==='background'?'<p>当前搭配</p>':''}<button type="button" data-category="${k}">${icon(k)}<span>${names[k]}<small></small></span></button>`).join('')
    const filters=document.createElement('div');filters.className='combo-filter'
    filters.innerHTML=['全部','默认','自定义'].map((label,i)=>`<button type="button" data-look-filter="${['all','default','custom'][i]}">${label}</button>`).join('')
    heading.after(filters)
    browser.insertAdjacentHTML('afterend',`<section data-global-options hidden><header class="look-header"><h3>整体设置</h3><button type="button" data-look="save">保存新版本</button></header></section>`)
    const global=q('[data-global-options]')
    global.append(q('[data-look-controls]'),q('.vane-look-tokens'))
    const panel=document.createElement('section');panel.hidden=true;panel.dataset.lookPreview=''
    panel.innerHTML=`<header class="look-header"><h3 tabindex="-1"></h3><button type="button" class="combo-close" aria-label="关闭预览">${icon('close')}</button></header>
      <div class="combo-content" tabindex="0" role="region" aria-label="预设详情">
        <div class="combo-stage"></div><div class="combo-facts"></div>
        <details class="combo-history"><summary></summary><div></div></details>
      </div>
      <footer class="combo-footer"><div class="combo-commit"><button type="button" class="vane-button" data-tone="primary" data-choose></button><button type="button" class="vane-button" data-manage>编辑方案</button></div></footer>`
    const contentScroll=panel.querySelector('.combo-content')
    drawer.prepend(panel);drawer.id='look-detail-pane'
    const poseEditor=vanePoseReview.mount(panel.querySelector('.combo-stage'))
    const rail=document.createElement('div');rail.className='combo-actions';nav.after(rail)
    rail.innerHTML=`<button type="button" data-undo>撤销替换</button><button type="button" data-look="new">另存为…</button>`
    nav.append(rail)
    const editorSample=q('[data-editor-stage]')
    const source=(k,id)=>samples[k]?.find(row=>row.id===id)||samples[k]?.[0]
    function library(k) {
      if(samples[k])return samples[k]
      const list=opts.versions()
      if(k==='background') {
        const rows=new Map()
        for(const v of list){const id=opts.backgroundId(v.effect);if(!rows.has(id)) rows.set(id,{id,effect:v.effect,name:opts.group(v)==='default'?v.name:v.effect?.name?.replace(/\.svg$/i,'')||v.name,custom:opts.group(v)!=='default'})}
        return [...rows.values()]
      }
      const latest=new Map(list.filter(v=>!v.assetOnly).map(v=>[v.profileId,v]))
      return [...latest.values()]
    }
    const currentId=(k,v)=>k==='profile'?v.id:k==='background'?opts.backgroundId(v.effect):v[k]
    const partName=(k,v)=>k==='bird'&&stills.has(v.bird)?`奶蛙 · ${stills.get(v.bird)}`:k==='background'?library(k).find(row=>row.id===currentId(k,v))?.name||v.effect?.name||'回澜':source(k,v[k]).name
    function live(v) {
      const html=document.documentElement
      if(v.bird==='paper')crane.style.setProperty('--paper-rate',v.settings.motionScale)
      if(v.bird==='spirit')spirit.style.setProperty('--spirit-rate',v.settings.motionScale)
      if(stills.has(v.bird))showStill(v.bird,v.poseBindings)
      else html.dataset.lookBird=v.bird||'classic'
      if(!stills.has(v.bird)){
        vaneBirdMotion.live(bodies[v.bird],v.bird,v.poseBindings)
        document.querySelector('.gateway .hub .figure-still')?.remove()
      }
      vaneNodeStyles.select(v.nodes,v.nodeMotion)
    }
    function refreshNav() {
      const v=opts.current()
      for(const el of nav.querySelectorAll('[data-category]')) {
        const k=el.dataset.category
        el.setAttribute('aria-pressed',String(k===section))
        el.querySelector('small').textContent=k==='profile'?`${v.name} · v${v.revision}${opts.dirty()?' · 已调整':''}`:k==='settings'?'':partName(k,v)
      }
      rail.querySelector('[data-undo]').hidden=!undo
      live(v)
    }
    function combine(k,row){
      const v=opts.current()
      if(k==='profile')return row
      if(k==='background')return row.backgroundDraft ? {...v,effect:row.effect,settings:row.settings,backgroundTuning:row.backgroundTuning} : {...v,effect:row.effect}
      return {...v,[k]:row.id,nodeMotion:row.nodeMotion||v.nodeMotion}
    }
    const miniBird=v=>stills.has(v.bird)?`<img class="figure-still" src="${stillUrl(v.bird)}" alt="">`:v.bird==='spirit'?spiritBird():v.bird==='paper'?paperCrane():`<img class="classic-mark" src="${classic}" alt="">`
    let linkId = 0
    function ports(shape, pair) {
      const node = (file,i,bank) => `<i class="mini-node n${i}" data-bank="${bank}">${vaneNodeStyles.art(shape)}<img src="shared/icons/${file}.svg" alt=""></i>`
      if (pair) {
        const ink=`preview-wire-${++linkId}`
        return `<svg class="node-link" viewBox="0 0 300 150" aria-hidden="true">
          <defs><linearGradient id="${ink}" gradientUnits="userSpaceOnUse" x1="123" x2="177"><stop stop-color="#a5b6ff"/><stop offset="1" stop-color="#68bdb5"/></linearGradient></defs>
          <g stroke="url(#${ink})"><path d="M123 75H177"/><path d="M123 75H177" stroke-width="3"/></g><circle cx="123" cy="75" r="2.8"/>
        </svg>${node('codex-cloud',0,'client')}${node('channel-gateway',2,'provider')}`
      }
      return `<svg class="mini-wires" viewBox="0 0 300 150" aria-hidden="true"><g fill="none" stroke-width="1.9">
        <path stroke="#aa9cee" d="M65 28C101 28 93 75 150 75"/><path stroke="#dda38e" d="M65 75H150"/><path stroke="#a0b4cf" d="M65 122C101 122 93 75 150 75"/>
        <path stroke="#65c8bc" d="M150 75C207 75 199 28 235 28M150 75H235M150 75C207 75 199 122 235 122"/>
      </g></svg>${node('codex-cloud',0,'client')}${node('claudecode-color',4,'client')}${node('opencode',1,'client')}${[2,5,3].map(i=>node('channel-gateway',i,'provider')).join('')}`
    }
    const opacity=v=>v.settings.effectBrightness/100*(v.settings.ambient==='soft'?.48:1)
    function art(k,v,detail=false) {
      const el=document.createElement('span');el.className='look-art';el.dataset.kind=k
      if(k==='nodes'||k==='profile')el.dataset.shape=vaneNodeStyles.normal(v.nodes)
      el.style.setProperty('--node-rate',v.settings.motionScale)
      if(k==='profile'||k==='background') {
        el.dataset.tint=opts.backgroundId(v.effect)
        const img=new Image();img.className='combo-effect';img.alt='';if(!detail)img.loading='lazy'
        if((k==='background'&&!detail)||v.settings.ambient!=='off'){
          const ocean=vaneOcean.mode(v.effect)
          if(ocean!==undefined) vaneOcean.poster(img,opts.lightTheme(),ocean)
          else if(vaneSky.known(el.dataset.tint)) img.src=vaneSky.poster(el.dataset.tint,opts.lightTheme())
          else img.src=v.effect ? opts.imageUrl(opts.artwork(v.effect),true) : vaneTide.poster(opts.lightTheme())
          if(k==='profile'||detail)img.style.opacity=opacity(v)
          el.append(img)
        }
      }
      if(k==='profile'||k==='nodes')el.insertAdjacentHTML('beforeend',ports(el.dataset.shape,k==='nodes'))
      if(k==='profile'||k==='bird')el.insertAdjacentHTML('beforeend',`<i class="mini-hub" data-bird="${v.bird||'classic'}" style="--spirit-rate:${v.settings.motionScale};--paper-rate:${v.settings.motionScale}">${k==='profile'?vaneNodeStyles.art(el.dataset.shape,true):''}${miniBird(v)}</i>`)
      return el
    }
    const backgroundSpeed=v=>Math.min(opts.backgroundLimits(v.effect).cap,v.settings.motionScale*(v.backgroundTuning?.speed??1))
    let stopBackground,adjustSpeed
    function stop() {
      if(!playing)return
      vaneBirdMotion.sample(null)
      if(svg.parentNode){
        lensStudy?.previewBird(null)
        svg.remove()
      }
      stopBackground?.();stopBackground=null;adjustSpeed=null
      playing.classList.remove('is-playing')
      playing.querySelector('.look-play')?.remove()
      playing=null
    }
    function play(el,v) {
      stop()
      if(!visible||document.hidden)return
      el.querySelector('.action-poster')?.remove();delete el.dataset.still
      if(!opts.canAnimate()||!v.settings.motion){
        if(section==='bird'&&panel.contains(el)){el.dataset.still='';poseEditor.refresh()}
        return
      }
      playing=el;el.classList.add('is-playing')
      previewMotion(el,v,true)
      const poster=el.querySelector('.classic-mark')
      if(poster){
        poster.after(svg)
        lensStudy?.previewBird(svg,v.settings.motionScale)
      }
      const bird=el.querySelector('.mini-hub > :is(.flight-bird,.paper-bird,.spirit-bird,.figure-still)')
      if(bird){
        vaneBirdMotion.sample(bird,v.bird,v.poseBindings,v.settings.motionScale)
        if(section==='bird'&&panel.contains(el))poseEditor.refresh()
      }
      const still=el.querySelector('.combo-effect')
      if(!still)return
      let speed=backgroundSpeed(v)
      const ocean=vaneOcean.mode(v.effect)
      if(vaneSky.known(el.dataset.tint)){
        adjustSpeed=next=>{speed=next}
        stopBackground=vaneSky.play(still,el.dataset.tint,opts.lightTheme(),()=>speed)
        return
      }
      if(ocean!==undefined||!v.effect){
        adjustSpeed=next=>{speed=next}
        stopBackground=ocean!==undefined ? vaneOcean.play(still,opts.lightTheme(),ocean,()=>speed) : vaneTide.play(still,opts.lightTheme(),()=>speed)
        return
      }
      const img=still.cloneNode();img.loading='eager';img.classList.add('look-play')
      const response=v.effect.response
      const src=opts.artwork(v.effect)
      img.src=opts.imageUrl(src,!!response,speed)
      setEffectPreviewMotion(img,response,speed);still.after(img)
      // Keep the active picture and any foreground animation mounted during a drag.
      let timer
      adjustSpeed=next=>{
        if(response){setEffectPreviewMotion(img,response,next);return}
        clearTimeout(timer)
        timer=setTimeout(()=>{img.src=opts.imageUrl(src,false,next)},100)
      }
      stopBackground=()=>clearTimeout(timer)
    }
    function render() {
      stop();grid.replaceChildren();refreshNav()
      browser.hidden=section==='settings';global.hidden=!browser.hidden
      root.dataset.category=section
      if(browser.hidden||!visible)return
      const current=opts.current(), rows=library(section), id=currentId(section,current)
      if(root.dataset.drawer==='editor')renderEditor(current)
      heading.textContent=names[section]
      add.hidden=!['profile','background'].includes(section)
      add.textContent=section==='background'?'导入背景':'＋ 新增'
      add.dataset.look=section==='background'?'background-import':'new'
      filters.hidden=!!samples[section]
      for(const btn of filters.children)btn.setAttribute('aria-pressed',String(btn.dataset.lookFilter===filter))
      for(const row of rows) {
        const custom=section==='profile'?opts.group(row)==='custom'&&!row.demo:!!row.custom
        if(filter!=='all'&&(filter==='custom')!==custom)continue
        const selected=section==='profile'?row.profileId===current.profileId:row.id===(section==='bird'?cardId(id):id)
        if(section==='background' && row.id===vaneOcean.id && selected) row.effect=current.effect
        const v=selected&&['profile','bird'].includes(section)?current:combine(section,row)
        const card=document.createElement('button');card.type='button';card.className='look-card';card.dataset.lookId=section==='profile'?v.id:row.id
        card.setAttribute('aria-pressed',String(selected));card.setAttribute('aria-controls',drawer.id)
        const picture=art(section,v)
        card.innerHTML='<span class="look-caption"><strong></strong><small></small></span>'
        card.prepend(picture)
        card.querySelector('strong').textContent=section==='profile'?v.name:row.name
        card.querySelector('small').textContent=section==='background' && !custom ? (['builtin-stars',vaneOcean.id].includes(row.id)?'自然秘境':'抽象意境') : row.demo?'演示':section==='profile'?`v${v.revision}${selected&&opts.dirty()?' · 已调整':''}`:custom?'自定义':'默认'
        if(selected)picture.insertAdjacentHTML('beforeend',`<span class="combo-tick">${icon('check')}</span>`)
        card.onclick=()=>inspect(section==='profile'?v:row)
        card.onpointerenter=e=>{if(e.pointerType==='mouse'&&!root.dataset.drawer)play(picture,v)}
        card.onpointerleave=()=>{if(playing===picture)stop()}
        grid.append(card)
      }
      q('[data-look-empty]').hidden=!!grid.childElementCount
      q('[data-look-empty]').textContent=`还没有自定义${names[section]}。`
      syncLayout()
    }
    // The drawer owns a temporary copy. The board receives it only when the
    // user chooses this style. Sample loads never enter the saved profile.
    const motionPanel=document.createElement('section')
    motionPanel.className='node-tuning'
    panel.querySelector('.combo-stage').after(motionPanel)
    const loads=[['空闲',0,null],['单路',1,52],['高速',1,104],['并发',4,104]]
    const labels={speed:'动效速度',light:'光效亮度',rate:'速率响应',count:'并发响应'}
    let load=1
    function previewMotion(el,v,force=false) {
      if(!el?.dataset.shape || el.dataset.shape==='bare')return
      const [,count,rate]=loads[section==='nodes' && panel.contains(el)?load:1]
      const factors=vaneNodeStyles.response(vaneNodeStyles.tuning(v.nodeMotion,el.dataset.shape),count,rate)
      for(const surface of el.querySelectorAll('[data-finish]')) vaneNodeStyles.applyResponse(surface,factors,force)
    }
    function configureMotion(v,same,choose) {
      motionPanel.replaceChildren()
      motionPanel.hidden=section!=='nodes'
      if(motionPanel.hidden)return
      if(v.nodes==='bare') {
        target={...target,nodeMotion:v.nodeMotion}
        motionPanel.innerHTML='<p>极简仅显示图标和连线，不叠加节点动效。</p>'
        return
      }
      const original=opts.current().nodeMotion
      const initial=vaneNodeStyles.tuning(original,v.nodes)
      const draft={...initial}
      const renderControl=([key,label])=>{
        const [min,max]=vaneNodeStyles.limits[key]
        const attrs=`min="${min}" max="${max}" value="${draft[key]}"`
        return `<div class="node-factor" data-factor="${key}"><span>${label}</span><div class="vane-padding-controls"><input type="range" aria-label="${label}滑块" ${attrs} step="0.05"><label class="vane-padding-number"><input type="number" aria-label="${label}倍率" ${attrs} step="any" inputmode="decimal"><span aria-hidden="true">×</span></label></div></div>`
      }
      motionPanel.innerHTML=`<div class="node-loads" role="group" aria-label="模拟请求">${loads.map(([name],i)=>`<button type="button" data-load="${i}">${name}</button>`).join('')}</div>
        <p class="node-level"></p><div class="node-tuning-head"><strong>节点动效</strong><button type="button" data-reset-motion>恢复默认</button></div>
        ${Object.entries(labels).map(renderControl).join('')}<p>响应设为 0 可关闭对应联动。</p>`
      function refresh() {
        const changed=Object.keys(draft).some(k=>draft[k]!==initial[k])
        v.nodeMotion=vaneNodeStyles.adjusted(original,v.nodes,draft)
        target={...target,nodeMotion:v.nodeMotion}
        choose.disabled=same&&!changed
        choose.textContent=same?(changed?'应用调整':'当前使用中'):'使用此样式'
        const [,count,rate]=loads[load],f=vaneNodeStyles.response(draft,count,rate)
        const text=count?`${count} 路 × ${rate} tok/s`:'无请求'
        motionPanel.querySelector('.node-level').textContent=`模拟 ${text} · 速度 ${f.tempo.toFixed(2)}× · 亮度 ${f.light.toFixed(2)}×`
        for(const button of motionPanel.querySelectorAll('[data-load]'))button.setAttribute('aria-pressed',String(Number(button.dataset.load)===load))
        motionPanel.querySelector('[data-reset-motion]').disabled=Object.values(draft).every(x=>x===1)
        previewMotion(panel.querySelector('.combo-stage .look-art'),v)
      }
      for(const button of motionPanel.querySelectorAll('[data-load]'))button.onclick=()=>{load=Number(button.dataset.load);refresh()}
      for(const row of motionPanel.querySelectorAll('[data-factor]')) {
        const key=row.dataset.factor,[slider,num]=row.querySelectorAll('input')
        slider.oninput=()=>{draft[key]=slider.valueAsNumber;num.value=slider.value;refresh()}
        num.oninput=()=>{
          if(!Number.isFinite(num.valueAsNumber)||!num.validity.valid)return
          draft[key]=num.valueAsNumber;slider.value=num.value;refresh()
        }
        num.onblur=()=>{num.value=draft[key]}
      }
      motionPanel.querySelector('[data-reset-motion]').onclick=()=>{
        for(const key of Object.keys(draft))draft[key]=1
        for(const input of motionPanel.querySelectorAll('input'))input.value=1
        refresh()
      }
      refresh()
    }
    // The background drawer owns a draft until the fixed footer commits it.
    const backgroundPanel=document.createElement('section')
    backgroundPanel.className='node-tuning background-tuning'
    backgroundPanel.hidden=true
    motionPanel.after(backgroundPanel)
    function configureBackground(row,v,current,same,choose,stage) {
      const limits=opts.backgroundLimits(v.effect)
      const ocean=vaneOcean.mode(v.effect)!==undefined
      const canScale=!limits.independent || /<animate(?:Motion|Transform)?\b/i.test(v.effect.svg)
      const initial={ambient:current.settings.ambient,brightness:current.settings.effectBrightness,
        speed:current.backgroundTuning?.speed??1,response:current.backgroundTuning?.response??1,
        bits:vaneOcean.mode(current.effect)??0}
      const draft={...initial,...row.backgroundDraft,bits:vaneOcean.mode(v.effect)??0}
      const defaults={ambient:'standard',brightness:100,speed:1,response:1,bits:0}
      const fields=[['speed','动画速度',.05,2,.05,'×'],['brightness','背景亮度',0,100,1,'%'],['response','速率响应',0,100,1,'%']]
      const modes=[['standard','标准'],['soft','柔和'],['off','关闭']]
      function factor([key,label,min,max,step,unit]) {
        const attrs=`min="${min}" max="${max}"`
        return `<div class="node-factor" data-bg-factor="${key}"><span>${label}</span><div class="vane-padding-controls"><input type="range" aria-label="${label}滑块" ${attrs} step="${step}"><label class="vane-padding-number"><input type="number" aria-label="${label}" ${attrs} step="${unit==='%'?1:'any'}" inputmode="decimal"><span aria-hidden="true">${unit}</span></label></div></div>`
      }
      backgroundPanel.hidden=false
      backgroundPanel.innerHTML=`<div class="node-tuning-head"><strong>背景设置</strong><button type="button" data-reset-background>恢复默认</button></div>
        <div class="node-factor"><span>背景光</span><div class="vane-setting-choices" role="group" aria-label="背景光">${modes.map(([key,label])=>`<label><input type="radio" name="draft-ambient" value="${key}"><span>${label}</span></label>`).join('')}</div></div>
        ${fields.map(factor).join('')}
        <p data-bg-hint></p>
        ${ocean?`<div class="sea-options">${[[1,'远景鱼群'],[2,'海草']].map(([bit,label])=>`<label class="vane-setting-row"><span>${label}</span><input role="switch" type="checkbox" data-sea-bit="${bit}"></label>`).join('')}</div>`:''}`
      const reset=backgroundPanel.querySelector('[data-reset-background]')
      const radios=backgroundPanel.querySelectorAll('[name=draft-ambient]')
      const switches=backgroundPanel.querySelectorAll('[data-sea-bit]')
      const controls=fields.map(([key])=>{
        const [slider,num]=backgroundPanel.querySelectorAll(`[data-bg-factor=${key}] input`)
        const commit=value=>{
          draft[key]=key==='response'?value/100:value
          refresh(key)
        }
        slider.oninput=()=>{num.value=slider.value;commit(slider.valueAsNumber)}
        num.oninput=()=>{
          if(!num.validity.valid || !Number.isFinite(num.valueAsNumber))return
          slider.value=num.value;commit(num.valueAsNumber)
        }
        num.onblur=()=>{num.value=display(key)}
        num.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();num.blur()}}
        return {key,slider,num}
      })
      function display(key){return key==='response'?Math.round(100*draft[key]):draft[key]}
      function sync(){
        for(const {key,slider,num} of controls)slider.value=num.value=display(key)
        for(const radio of radios)radio.checked=radio.value===draft.ambient
        for(const toggle of switches)toggle.checked=!!(draft.bits&Number(toggle.dataset.seaBit))
      }
      for(const radio of radios)radio.onchange=()=>{draft.ambient=radio.value;refresh('ambient')}
      for(const toggle of switches)toggle.onchange=()=>{
        const bit=Number(toggle.dataset.seaBit)
        draft.bits=toggle.checked?draft.bits|bit:draft.bits&~bit
        refresh('bits')
      }
      reset.onclick=()=>{Object.assign(draft,defaults);sync();refresh('reset')}
      function refresh(key) {
        const off=draft.ambient==='off'
        for(const {key,slider,num} of controls){
          slider.disabled=num.disabled=off || (key==='speed'&&!canScale) || (key==='response'&&!limits.weight)
        }
        for(const toggle of switches)toggle.disabled=off
        const hint=backgroundPanel.querySelector('[data-bg-hint]')
        hint.textContent=off?'已关闭背景光，保留当前参数。':!canScale?'静态背景仅调节光效和亮度。':!limits.weight?'此背景未启用请求速率联动。':'0% 不跟随回传速度，100% 沿用预设。'
        v.settings={...current.settings,ambient:draft.ambient,effectBrightness:draft.brightness}
        v.backgroundTuning={}
        if(draft.speed!==1)v.backgroundTuning.speed=draft.speed
        if(draft.response!==1)v.backgroundTuning.response=draft.response
        if(ocean)v.effect=vaneOcean.effect(draft.bits)
        target={...row,effect:v.effect,settings:v.settings,backgroundTuning:v.backgroundTuning,backgroundDraft:{...draft}}
        const changed=Object.keys(initial).some(k=>draft[k]!==initial[k])
        choose.disabled=same&&!changed
        choose.textContent=same?(changed?'保存背景设置':'当前使用中'):'使用此背景'
        reset.disabled=Object.keys(defaults).every(k=>draft[k]===defaults[k])
        if(!key)return
        const old=stage.querySelector('.look-art')
        if(key==='speed')adjustSpeed?.(backgroundSpeed(v))
        else if(key==='brightness') {
          for(const img of old.querySelectorAll('.combo-effect'))img.style.opacity=opacity(v)
        } else if(key!=='response') {
          const next=art(old.dataset.kind,v,true)
          old.replaceWith(next);play(next,v)
        }
      }
      sync();refresh()
    }
    function inspect(row,bindingsDraft) {
      target=row
      load=1
      const v=combine(section,row), current=opts.current(), same=currentId(section,current)===row.id
      const name=section==='profile'?v.name:row.name
      panel.querySelector('h3').textContent=name+(row.demo?' · 演示':'')
      const stage=panel.querySelector('.combo-stage')
      const choose=q('[data-choose]')
      choose.disabled=same;choose.textContent=same?'当前使用中':({profile:'启用方案',bird:'使用此形象',nodes:'使用此样式',background:'使用此背景'})[section]
      backgroundPanel.hidden=true; backgroundPanel.replaceChildren()
      if(section==='background')configureBackground(row,v,current,same,choose,stage)
      const picture=art(['bird','background'].includes(section)?section:'profile',v,true)
      stage.replaceChildren(picture)
      poseEditor.clear()
      panel.querySelector('.figure-stills')?.remove()
      if(['bird','nodes','background'].includes(section)) {
        const toggle=document.createElement('button')
        toggle.type='button';toggle.className='bird-view';toggle.textContent=section==='nodes'?'看局部':'看搭配'
        toggle.onclick=()=>{
          const old=stage.querySelector('.look-art')
          const full=old.dataset.kind!=='profile'
          const next=art(full?'profile':section,v,true)
          old.replaceWith(next);play(next,v)
          toggle.textContent=full?({nodes:'看局部',bird:'看形象',background:'看背景'})[section]:'看搭配'
        }
        stage.append(toggle)
      }
      const facts=panel.querySelector('.combo-facts');facts.replaceChildren()
      for(const k of section==='background'?[]:groups){
        const line=document.createElement('div');line.innerHTML=`<span>${names[k]}</span><strong></strong>`
        line.querySelector('strong').textContent=partName(k,v)
        if(!same&&currentId(k,current)!==currentId(k,v))line.dataset.changed=''
        facts.append(line)
      }
      let controls, selectStill
      if(section==='bird') {
        controls=document.createElement('div')
        controls.className='figure-stills'
        controls.setAttribute('role','group');controls.setAttribute('aria-label',row.name+'基础形态')
        stage.after(controls)
      }
      if(section==='bird'&&row.id==='frog') {
        selectStill=id=>{
          v.bird=id
          target={id,name:partName('bird',v)}
          stage.querySelector('.figure-still').src=stillUrl(id)
          stage.querySelector('.mini-hub').dataset.bird=id
          const line=facts.children[groups.indexOf('bird')]
          line.querySelector('strong').textContent=target.name
          line.toggleAttribute('data-changed',current.bird!==id)
          poseEditor.select(id)
          for(const btn of controls.children)btn.setAttribute('aria-pressed',String(btn.dataset.still===id))
        }
        for(const [id,label] of stills) {
          const btn=document.createElement('button')
          btn.type='button';btn.dataset.still=id
          btn.innerHTML=`<img src="${stillUrl(id)}" alt=""><span>${label}</span>`
          btn.onclick=()=>selectStill(id)
          controls.append(btn)
        }
      }
      if(section==='bird'){
        poseEditor.open(row.id,controls,facts,bindingsDraft||current.poseBindings,bindings=>{
          target={...target,poseBindings:bindings}
          v.poseBindings=bindings
          const changed=JSON.stringify(bindings)!==JSON.stringify(current.poseBindings||{})
          choose.disabled=current.bird===target.id&&!changed
          choose.textContent=choose.disabled?'当前使用中':current.bird===target.id?'保存形象设置':changed?'使用形象与设置':'使用此形象'
        })
        if(selectStill)selectStill(stills.has(current.bird)?current.bird:row.id)
      }
      facts.hidden=section==='nodes'||section==='background'
      configureMotion(v,same,choose)
      q('[data-manage]').hidden=section!=='profile'||!same
      const history=q('.combo-history'), content=history.querySelector('div');content.replaceChildren();history.open=false
      if(section==='profile') {
        const versions=opts.versions().filter(item=>item.profileId===v.profileId).reverse()
        history.querySelector('summary').textContent=`版本历史 · ${versions.length}`
        for(const entry of versions){
          const b=document.createElement('button');b.type='button';b.textContent=`v${entry.revision}　${partName('background',entry)} · ${partName('bird',entry)} · ${partName('nodes',entry)}`
          b.disabled=entry.id===v.id;b.onclick=()=>inspect(entry);content.append(b)
        }
      }else{
        const refs=opts.versions().filter(entry=>!entry.assetOnly&&
          (section==='bird'?cardId(entry.bird):currentId(section,entry))===row.id)
        history.querySelector('summary').textContent=`引用此预设的方案版本 · ${refs.length}`
        for(const entry of refs){const line=document.createElement('p');line.textContent=`${entry.name} · v${entry.revision}${section==='bird'&&stills.has(entry.bird)?' · '+stills.get(entry.bird):''}`;content.append(line)}
      }
      q('.combo-commit').hidden=false;q('.combo-conflict')?.remove()
      page('preview',row.id);play(picture,v)
    }
    function use(saveFirst=true){
      const name=target.name
      if(section==='profile') {undo=null;opts.activate(target.id,saveFirst)}
      else {undo={section,v:opts.current()};opts.replace(section,target);vaneFeedback.show(section==='background' && opts.backgroundId(undo.v.effect)===target.id ? '背景设置已保存。' : section==='bird' && undo.v.bird===target.id ? '形象设置已保存。' : section==='nodes' && undo.v.nodes===target.id ? '节点动效已调整。' : `已换为${name}。`)}
      close(false);render();focusOrigin()
    }
    q('[data-choose]').onclick=()=>{
      if(section!=='profile'||!opts.dirty())return use()
      q('.combo-commit').hidden=true
      const block=document.createElement('section');block.className='combo-conflict';block.innerHTML='<p>切换前保留当前搭配的修改吗？</p><button type="button" class="vane-button" data-tone="primary">保存并切换</button> <button type="button" class="vane-button">放弃修改</button> <button type="button" class="vane-button">取消</button>'
      const [keep,drop,cancel]=block.querySelectorAll('button');keep.onclick=()=>use();drop.onclick=()=>use(false);cancel.onclick=()=>inspect(target);q('.combo-commit').after(block);keep.focus()
    }
    q('[data-undo]').onclick=()=>{const {section:k,v}=undo;undo=null;opts.replace(k,k==='background'?v:{id:v[k],nodeMotion:v.nodeMotion,poseBindings:v.poseBindings||{}});close(false);render();vaneFeedback.show('已撤销上一次替换。')}
    function syncLayout(){
      const open=!!root.dataset.drawer;drawer.inert=!open;scrim.hidden=!(open&&compact.matches);nav.inert=scroll.inert=!scrim.hidden
      for(const card of grid.children)card.setAttribute('aria-expanded',String(open&&card.dataset.lookId===restoreId))
    }
    function focusOrigin(){
      const el=[...grid.children].find(c=>c.dataset.lookId===restoreId)||nav.querySelector('[aria-pressed=true]')
      el?.focus({preventScroll:true})
    }
    function close(restore=false){
      if(!root.dataset.drawer)return false
      stop();backgroundPanel.replaceChildren();editorSample.replaceChildren();delete root.dataset.drawer;syncLayout();panel.querySelector('.combo-stage').replaceChildren();target=null
      scroll.scrollTop=priorScroll
      if(restore){focusOrigin();clearTimeout(restored);restored=setTimeout(()=>scroll.scrollTop=priorScroll,240)}
      opts.editorChanged();return true
    }
    function page(name,id){
      clearTimeout(restored);stop();if(!root.dataset.drawer)priorScroll=scroll.scrollTop
      restoreId=id;root.dataset.drawer=name
      for(const child of drawer.querySelectorAll(':scope > section'))child.hidden=!child.hasAttribute(`data-look-${name}`)
      syncLayout();drawer.scrollTop=0;contentScroll.scrollTop=0
      drawer.querySelector('section:not([hidden]) .look-header h3').focus({preventScroll:true});opts.editorChanged()
    }
    function show(next=filter,category=section){
      q('[data-look-error=background]').textContent=''
      close();clearTimeout(restored);if(category!==section||next!==filter)scroll.scrollTop=0
      section=category;filter=next;render();opts.editorChanged()
    }
    function renderEditor(v) {
      const picture=art('profile',v)
      editorSample.replaceChildren(picture)
      play(picture,v)
    }
    function edit(){
      panel.querySelector('.combo-stage').replaceChildren();target=null
      page('editor',opts.active().id)
      renderEditor(opts.current())
    }
    function dismiss(){const editing=root.dataset.drawer==='editor';const done=close(true);if(editing){render();focusOrigin()}return done}
    nav.querySelectorAll('[data-category]').forEach(el=>el.onclick=()=>show('all',el.dataset.category))
    filters.onclick=e=>{if(e.target.dataset.lookFilter)show(e.target.dataset.lookFilter)}
    q('.combo-close').onclick=scrim.onclick=dismiss;q('[data-manage]').onclick=edit
    function resumePreview(){
      stop()
      if(root.dataset.drawer==='editor') play(editorSample.querySelector('.look-art'),opts.current())
      else if(target && root.dataset.drawer==='preview') play(panel.querySelector('.combo-stage .look-art'),combine(section,target))
    }
    compact.addEventListener('change',syncLayout);document.addEventListener('visibilitychange',resumePreview);motionPreference.addEventListener('change',resumePreview)
    function refreshPalette(){
      const row=target;render()
      if(root.dataset.drawer!=='preview'||!row)return
      if(section==='bird') {
        const editing=!panel.querySelector('.pose-rules').hidden
        inspect(source('bird',cardId(row.id)),row.poseBindings)
        if(stills.has(row.id))panel.querySelector(`[data-still="${row.id}"]`).click()
        if(editing)panel.querySelector('[data-pose-view=rules]').click()
      }else inspect(row)
    }
    return {show,edit,dismiss,render,refreshPalette,refreshNav,reset(){undo=null;close()},newForm(){page('new')},setVisible(value){visible=value;if(!value){stop();close();grid.replaceChildren()}},openCategory(k){if(sections.includes(k))show('all',k)}}
  }
  return {init,knownFigure,cardId,showStill}
})()
