'use strict'

// The existing frog portrait ID doubles as its base action in legacy combinations.
window.vanePoseReview = (() => {
  const poses = new Map([['frog','惊鸿一瞥'],['frog-rest','打坐'],['frog-laugh','捧腹大笑'],['frog-guard','上掌下拳']])
  const states = [
    ['idle','空闲'], ['arrival','收到请求'], ['dispatch','首次发送'],
    ['retry','重试 / 改道'], ['output','内容回传'],
    ['success','最终成功'], ['failure','最终失败'],
    ['cancel','已取消'], ['dropped','结果未知'],
  ]
  const keys=states.map(row=>row[0])
  const thumbnail=(figure,id)=>`figures/acting/${figure}-${id}.webp?v=15`
  const birds=vaneBirdMotion.library
  // Older combinations referenced a different action for every routing event.
  const previous={bird:{rise:'soar',beat:'soar',bank:'descend',sail:'glide',seek:'fold'},
    frog:{'frog-parry':'frog-guard','frog-wave':'frog','frog-sigh':'frog-rest','frog-pray':'frog-rest','frog-peek':'frog'}}
  const renamed={
    spirit:{fold:'flame',descend:'plume',soar:'lotus'},
    paper:{fold:'sheet',descend:'boat',ball:'boat',soar:'plane'},
    classic:{soar:'blossom'},
  }
  function actionId(id,value){
    const aliases=id==='frog'?previous.frog:previous.bird
    const old=Object.hasOwn(aliases,value)?aliases[value]:value
    const map=Object.hasOwn(renamed,id)&&renamed[id]
    return map&&Object.hasOwn(map,old)?map[old]:old
  }
  function migrate(bindings){
    if(!record(bindings))return bindings
    for(const [id,rules] of Object.entries(bindings)){
      if(!record(rules))continue
      for(const [key,value] of Object.entries(rules)){
        if(typeof value==='string')rules[key]=actionId(id,value)
      }
    }
    return bindings
  }
  const record = value => value && typeof value==='object' && !Array.isArray(value)
  function valid(bindings) {
    return record(bindings) && Object.entries(bindings).every(([id,rules])=>{
      if(!record(rules)||!Object.hasOwn(birds,id))return false
      const actions=birds[id].actions
      return Object.entries(rules).every(([key,pose])=>{
        if (key==='fullResult' && Object.hasOwn(rules,'switchMode')) return false
        if (key==='fullResult' || key==='autonomy' || key==='busyActions') return typeof pose === 'boolean'
        if (key==='switchMode') return vanePlayback.modes.includes(pose)
        if (key==='frequency') return Object.hasOwn(vanePlayback.intervals, pose) && typeof pose==='string'
        if (key==='idleActions') return Array.isArray(pose) && new Set(pose).size===pose.length && pose.every(id=>actions.has(id))
        if (key==='speed' || key==='transition') return Number.isFinite(pose)&&pose>=.25&&pose<=3
        if (key==='base') return id!=='frog'&&actions.has(pose)
        return keys.includes(key)&&(pose==='fixed'||actions.has(pose))
      })
    })
  }
  function resolve({mood,signal,result,attempt},active=[]) {
    if(['history','offline','replay'].includes(mood))return null
    const step = flow => flow.phase==='responding'?'output':flow.phase==='attempt_done'||flow.attempt>1?'retry':
      flow.phase==='attempt'?'dispatch':flow.phase==='started'?'arrival':null
    const busy = new Set(active.map(step))
    for(const key of ['output','retry','dispatch','arrival'])if(busy.has(key))return key
    if(signal==='done')return ['success','failure','cancel'].includes(result)?result:'dropped'
    if(signal==='dropped'||signal==='unknown')return 'dropped'
    return step({phase:signal,attempt})||'idle'
  }
  let preview
  function caption(id,bindings,key,fixed){
    const bird=birds[id], action=vaneBirdMotion.action(id,bindings?.[id],key,fixed)
    return `${key?states.find(row=>row[0]===key)[1]:'基础形态'} → ${bird.actions.get(action)}`
  }
  // Mount shared select popovers once per drawer. Reopening a card only resets its draft.
  function mount(stage) {
    const tabs=document.createElement('div'), sheet=document.createElement('section')
    tabs.className='node-loads pose-tabs';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','形象设置')
    tabs.innerHTML='<button type="button" data-pose-view="fixed">基础形态</button><button type="button" data-pose-view="rules">状态绑定</button>'
    sheet.className='pose-rules'
    sheet.innerHTML=`<section class="pose-switch">
      <strong>动作切换方式</strong>
      <div class="node-loads" role="group" aria-label="动作切换方式" aria-describedby="pose-switch-hint">
        <button type="button" data-switch-mode="instant">即时响应</button>
        <button type="button" data-switch-mode="natural">自然切换</button>
        <button type="button" data-switch-mode="complete">完整播放</button>
      </div>
      <p id="pose-switch-hint"></p>
      </section>
      <div class="pose-tools"><button type="button" data-pose-all>全部用基础</button><button type="button" data-pose-reset>恢复推荐</button></div>
      <div class="pose-list"></div>
      <p data-unused-actions role="status" hidden></p>
      <div class="pose-behavior">
        <label class="vane-setting-row"><strong>自主动作</strong><input type="checkbox" role="switch" data-autonomy></label>
        <div data-idle-options>
          <label class="vane-setting-row"><span><strong>请求中也穿插</strong><small>播完回到请求动作，实际请求状态不变。</small></span><input type="checkbox" role="switch" data-busy-actions aria-label="请求中也穿插"></label>
          <div class="pose-frequency"><span>出现频率</span><div class="node-loads" role="group" aria-label="自主动作频率"><button type="button" data-frequency="low">偶尔</button><button type="button" data-frequency="normal">适中</button><button type="button" data-frequency="high">频繁</button></div></div>
          <p data-interval></p>
          <div class="pose-range"><strong>动作范围</strong><button type="button" data-all-actions>全部参与</button><button type="button" data-try-idle>试播一次</button></div>
          <div class="pose-pool" role="group" aria-label="自主动作范围"></div>
          <p data-pool-hint></p>
        </div>
      </div>
      <details><summary>并发与回退规则</summary><p>回传、重试、发送、接收依次优先。已有分阶段绑定在重新选择时按组更新。</p><p>请求和连线实时更新。等待切换时只保留最新目标，相同动作继续播放。手动试播会直接切换。</p><p>连播四态时，前三个动作播到约三分之一就会收到切换信号。预览下方的细线表示首轮进度。</p><p>轮换已选动作，跳过当前主动作。每轮不重复，播完回到当前状态。历史、回放和离线时使用基础形态。</p></details>`
    tabs.hidden=sheet.hidden=true
    const follow=document.createElement('button')
    follow.type='button';follow.dataset.livePose='';follow.textContent='跟随请求';follow.hidden=true
    sheet.querySelector('.pose-tools').prepend(follow)
    const sequence=document.createElement('button')
    sequence.type='button';sequence.dataset.poseSequence='';sequence.textContent='连播四态'
    const nowPlaying=document.createElement('span')
    nowPlaying.className='pose-now'
    sequence.title='按当前方式模拟连续切换，点击状态行可直接试播。'
    const progress=document.createElement('div')
    progress.className='pose-progress';progress.setAttribute('aria-hidden','true')
    const meter=document.createElement('span');progress.append(meter)
    let cycling=false, audition, order, tour, lastProgress
    function step(dt,gate){
      if(sheet.hidden)return
      const round=gate.turns
      if(!progress.hidden && lastProgress!==Math.min(round,1)){
        lastProgress=Math.min(round,1)
        meter.style.transform=`scaleX(${lastProgress})`
      }
      if (gate.pending) return
      if (!cycling && picked && round>=1-1e-6) setPreview(undefined)
      if (!cycling || gate.id!==audition) return
      // Ask for the next pose one third of the way through, so the same
      // four-pose demo visibly distinguishes the three release policies.
      const next=tour[tour.indexOf(audition)+1]
      if(round < (next?1/3:1)-1e-6)return
      audition=next;cycling=!!next
      update()
    }
    function setPreview(key){
      cycling=false;audition=undefined;picked=key;update()
    }
    sequence.onclick=()=>{
      vaneBirdMotion.follow()
      if(cycling){setPreview(undefined);return}
      vaneBirdMotion.previewGate?.clear()
      cycling=true;picked=undefined;audition=tour[0];update()
    }
    function syncMotion(){
      sequence.disabled=reducedMotion||!state.motion||stage.querySelector('.look-art')?.dataset.still!==undefined
      if(sequence.disabled){cycling=false;audition=undefined}
      sequence.textContent=sequence.disabled?'动效已停':cycling?'停止连播':'连播四态'
      sequence.setAttribute('aria-pressed',String(cycling))
    }
    motionPreference.addEventListener('change',refresh)
    stage.before(tabs);stage.after(sheet)
    const content = stage.closest('.combo-content')
    const history = content.querySelector('.combo-history')
    function layoutRules(visible) {
      if (visible) sheet.append(history)
      else content.append(history)
      content.scrollTop = sheet.scrollTop = 0
    }
    let figure, saved, isBird, picked, recommended
    const prior=()=>saved?.[figure]||{}
    let fixed, draft, change, controls, facts
    const timing=document.createElement('div')
    timing.className='node-tuning form-timing';timing.hidden=true
    const rates=[['speed','动画速度'],['transition','过渡速度']].map(([key,label])=>{
      const box=document.createElement('div');box.className='node-factor'
      const attrs='min="0.25" max="3" value="1"'
      box.innerHTML=`<span>${label}</span><div class="vane-padding-controls"><input type="range" aria-label="${label}滑块" ${attrs} step="0.05"><label class="vane-padding-number"><input type="number" aria-label="${label}倍率" ${attrs} step="any" inputmode="decimal"><span aria-hidden="true">×</span></label></div>`
      timing.append(box)
      const [range,num]=box.querySelectorAll('input')
      range.oninput=()=>{num.value=range.value;draft[key]=range.valueAsNumber;update()}
      num.oninput=()=>{if(num.validity.valid&&Number.isFinite(num.valueAsNumber)){range.value=num.value;draft[key]=num.valueAsNumber;update()}}
      num.onblur=()=>{num.value=draft[key]??1}
      return {key,range,num}
    })
    const rows=vaneBirdMotion.groups.map(({id,label,keys:members,hint})=>{
      const row=document.createElement('div'), select=document.createElement('select')
      row.className='pose-row';row.dataset.poseGroup=id
      const img=new Image(30,30);img.alt=''
      const test=document.createElement('button')
      test.type='button';test.dataset.try=id;test.hidden=true
      const title=document.createElement('span');title.textContent=label
      if(hint){
        const detail=document.createElement('small');detail.textContent=hint;title.append(detail)
      }
      test.setAttribute('aria-label',`试播${label}`)
      const previewGroup=()=>{
        const live=vaneBirdMotion.liveKey(figure)
        const key = members.includes(live) ? live : members[0]
        vaneBirdMotion.follow()
        vaneBirdMotion.previewGate?.clear()
        setPreview(key)
      }
      test.onclick=previewGroup
      test.append(title,img)
      row.append(test)
      select.setAttribute('aria-label',`${label}的绑定`)
      select.onchange=()=>{
        for(const key of members)draft[key]=select.value
        previewGroup()
      }
      row.append(select);sheet.querySelector('.pose-list').append(row)
      return {members,select,test,img}
    })
    const switches=[...sheet.querySelectorAll('[data-switch-mode]')]
    const advice={instant:'状态变化时立即衔接下一个动作。',natural:'等到下一个合适的姿态再切换。',complete:'至少播完一轮，再从合适的姿态切换。'}
    const autonomy = sheet.querySelector('[data-autonomy]')
    const busyActions = sheet.querySelector('[data-busy-actions]')
    const allActions = sheet.querySelector('[data-all-actions]')
    const optionsPanel = sheet.querySelector('[data-idle-options]')
    const pool = sheet.querySelector('.pose-pool')
    const tryIdle = sheet.querySelector('[data-try-idle]')
    busyActions.onchange = () => { draft.busyActions = busyActions.checked; setPreview(undefined) }
    allActions.onclick = () => { draft.idleActions = [...order]; setPreview(undefined) }
    for(const button of switches)button.onclick=()=>{
      delete draft.fullResult
      draft.switchMode=button.dataset.switchMode
      update()
    }
    autonomy.onchange = () => { draft.autonomy = autonomy.checked; setPreview(undefined) }
    for (const button of sheet.querySelectorAll('[data-frequency]')) {
      button.onclick = () => { draft.frequency = button.dataset.frequency; setPreview(undefined) }
    }
    pool.onclick = event => {
      const button = event.target.closest('[data-idle-action]')
      if (!button) return
      const chosen = new Set(vanePlayback.choices(figure,draft,fixed))
      const id = button.dataset.idleAction
      if (chosen.has(id)) chosen.delete(id)
      else chosen.add(id)
      draft.idleActions = order.filter(id => chosen.has(id))
      setPreview(undefined)
    }
    tryIdle.onclick = () => { setPreview(undefined); vaneBirdMotion.tryIdle() }
    function syncBehavior() {
      const mode=draft.switchMode||'complete'
      for(const button of switches)button.setAttribute('aria-pressed',String(button.dataset.switchMode===mode))
      sheet.querySelector('#pose-switch-hint').textContent=advice[mode]+(draft.fullResult===false?' 沿用旧设置，结果短暂显示。':'')
      autonomy.checked = draft.autonomy !== false
      busyActions.checked = draft.busyActions !== false
      optionsPanel.hidden = !autonomy.checked
      const frequency = draft.frequency || 'normal'
      for (const button of sheet.querySelectorAll('[data-frequency]')) button.setAttribute('aria-pressed', String(button.dataset.frequency === frequency))
      const [low,high] = vanePlayback.intervals[frequency]
      sheet.querySelector('[data-interval]').textContent = `${busyActions.checked?'空闲或持续请求':'持续空闲'} ${low}–${high} 秒后穿插一次。`
      const primary = vaneBirdMotion.action(figure,draft,vaneBirdMotion.previewMain,fixed)
      const choices = vanePlayback.choices(figure,draft,fixed)
      for (const button of pool.children) {
        const id = button.dataset.idleAction
        button.setAttribute('aria-pressed', String(choices.includes(id)))
      }
      const bound = new Set(keys.map(key => vaneBirdMotion.action(figure,draft,key,fixed)))
      const unused = order.filter(id => !bound.has(id) && !(autonomy.checked && choices.includes(id)))
      const warning = sheet.querySelector('[data-unused-actions]')
      warning.hidden = !unused.length
      warning.textContent = unused.length ? `不会自动播放：${unused.map(id => birds[figure].actions.get(id)).join('、')}。可改绑或加入自主动作。` : ''
      allActions.disabled = choices.length === order.length
      tryIdle.disabled = sequence.disabled || !choices.some(id => id !== primary)
      const hint = sheet.querySelector('[data-pool-hint]')
      hint.textContent = !choices.length ? '未选动作，仅按状态绑定播放。'
        : choices.every(id => id === primary) ? '所选动作正在播放，换个动作即可试播。'
        : !draft.idleActions ? '默认不穿插「其他结果」的动作。选「全部参与」可轮到所有动作。'
        : '自动跳过当前主动作。穿插仅改变形象，不表示请求结果。'
      hint.hidden = !hint.textContent
    }
    mountVaneSelects(sheet)
    let exported
    function refresh(){
      if(!tabs.hidden){
        syncMotion()
        sequence.hidden=nowPlaying.hidden=sheet.hidden
        progress.hidden=sheet.hidden||sequence.disabled
        if(!vaneBirdMotion.previewGate?.settled){lastProgress=0;meter.style.transform='scaleX(0)'}
        vaneBirdMotion.test(sheet.hidden?null:picked,exported,sheet.hidden?null:step,fixed,audition)
        syncBehavior()
        const stateKey=picked??vaneBirdMotion.liveKey(figure)
        nowPlaying.textContent=cycling?`${tour.indexOf(audition)+1} / 4 · ${birds[figure].actions.get(audition)}`:caption(figure,exported,stateKey,fixed)
        const playing = vaneBirdMotion.previewAction
        if (playing?.autonomous && !cycling && picked===undefined) nowPlaying.textContent = `自主动作 · ${birds[figure].actions.get(playing.id)}`
        const gate=vaneBirdMotion.previewGate
        const actions=birds[figure].actions
        if(!sequence.disabled && gate?.pending && (cycling || picked===undefined)){
          nowPlaying.textContent=`${actions.get(gate.id)} → ${actions.get(gate.pending)}`
        }
        const poster=stage.querySelector('.look-art[data-still] .mini-hub')
        if(poster){
          const id=vaneBirdMotion.action(figure,exported?.[figure],sheet.hidden?null:stateKey,fixed)
          let icon=poster.querySelector('.action-poster')
          if(!icon){icon=new Image();icon.alt='';icon.className='action-poster';poster.append(icon)}
          icon.src=thumbnail(figure,id)
        }
        for(const {test,members} of rows)test.setAttribute('aria-pressed',String(!cycling&&members.includes(stateKey)))
        follow.setAttribute('aria-pressed',String(!cycling&&picked===undefined))
        follow.textContent=!cycling&&picked===undefined?'跟随请求':'恢复跟随'
      }
    }
    function update(){
      const edits={}
      if (draft.switchMode && draft.switchMode!=='complete') edits.switchMode=draft.switchMode
      if (!draft.switchMode && draft.fullResult===false) edits.fullResult=false
      if (draft.autonomy === false) edits.autonomy = false
      if (draft.busyActions === false) edits.busyActions = false
      if (draft.frequency && draft.frequency !== 'normal') edits.frequency = draft.frequency
      if (draft.idleActions) edits.idleActions = [...draft.idleActions]
      for(const {key} of rates)if(draft[key]&&draft[key]!==1)edits[key]=draft[key]
      if(isBird&&fixed!==birds[figure].base)edits.base=fixed
      // Keep existing per-phase overrides intact until the user changes a group.
      for(const key of keys){
        if(draft[key]&&draft[key]!==recommended[key])edits[key]=draft[key]
      }
      for(const {members,select,img} of rows){
        const choices=new Set(members.map(key=>edits[key]??recommended[key]))
        const mixed=choices.size>1, choice=choices.values().next().value
        const legacy=select.querySelector('[data-legacy]')
        if(mixed&&!legacy){
          const option=new Option('保留旧绑定','')
          option.dataset.legacy='';option.disabled=true;select.prepend(option)
        }else if(!mixed)legacy?.remove()
        select.value=mixed?'':choice
        img.hidden=mixed
        const url=thumbnail(figure,choice==='fixed'?fixed:choice)
        if(img.getAttribute('src')!==url)img.src=url
      }
      syncVaneSelects(sheet)
      if(isBird)for(const button of controls.children)button.setAttribute('aria-pressed',String(button.dataset.shortcut===fixed))
      sheet.querySelector('[data-pose-all]').disabled=draft.autonomy===false&&rows.every(({select})=>select.value==='fixed')
      sheet.querySelector('[data-pose-reset]').disabled=![...keys,'autonomy','busyActions','fullResult','switchMode','idleActions','frequency'].some(k=>Object.hasOwn(edits,k))
      exported={...saved}
      if(Object.keys(edits).length)exported[figure]=edits
      else delete exported[figure]
      preview={id:fixed,bindings:edits,figure,exported,picked,audition:cycling?birds[figure].actions.get(audition):null}
      change(exported)
      refresh()
      window.dispatchEvent(new Event('vane-pose-draft'))
    }
    function show(rulesView) {
      if(!rulesView){cycling=false;audition=undefined;picked=undefined}
      layoutRules(rulesView)
      sheet.hidden=!rulesView
      stage.hidden=false
      if(controls)controls.hidden=rulesView
      timing.hidden=facts.hidden=rulesView
      for(const btn of tabs.children)btn.setAttribute('aria-pressed',String((btn.dataset.poseView==='rules')===rulesView))
      refresh()
    }
    follow.onclick=()=>{ vaneBirdMotion.follow(); setPreview(undefined) }
    tabs.onclick=e=>{if(e.target.dataset.poseView)show(e.target.dataset.poseView==='rules')}
    sheet.querySelector('[data-pose-reset]').onclick=()=>{for(const k of [...keys,'autonomy','busyActions','fullResult','switchMode','idleActions','frequency'])delete draft[k];setPreview(undefined)}
    sheet.querySelector('[data-pose-all]').onclick=()=>{for(const k of keys)draft[k]='fixed';draft.autonomy=false;setPreview(undefined)}
    for(const event of ['vane-viewchange','vane-form-idle'])window.addEventListener(event,()=>{if(stage.closest('[data-drawer=preview]')&&!sheet.hidden)refresh()})
    return {
      refresh,
      clear(){layoutRules(false);cycling=false;audition=undefined;stage.hidden=false;timing.hidden=tabs.hidden=sheet.hidden=true;sheet.querySelector('details').open=false},
      open(id,buttons,summary,bindings,onChange){
        controls=buttons;facts=summary;change=onChange;figure=id;saved=bindings||{};draft={...prior()};picked=undefined
        isBird=id!=='frog';const spec=birds[id]
        buttons.after(timing)
        for(const {key,range,num} of rates)range.value=num.value=draft[key]??1
        order=[...spec.actions.keys()]
        // Start with request → success so the first change compares the same
        // event in each strategy, even if a user has duplicated bindings.
        tour=[...new Set(['output','success','idle','failure'].map(k=>spec.recommended[k]).concat(order))]
        pool.replaceChildren(...order.map(action => {
          const button = document.createElement('button')
          button.type = 'button'
          button.dataset.idleAction = action
          const img = new Image(34,34)
          img.alt = ''; img.src = thumbnail(id, action)
          button.append(img, spec.actions.get(action))
          return button
        }))
        recommended=spec.recommended
        follow.hidden=false
        const options=()=>[...spec.actions].map(([key,name])=>new Option(name,key))
        for(const {select,test} of rows){
          test.hidden=false
          select.replaceChildren(new Option('沿用基础','fixed'),...options())
        }
        stage.append(sequence,nowPlaying,progress)
        tabs.hidden=false;show(false)
        if(isBird){
          fixed=draft.base||spec.base
          for(const action of order){
            const button=document.createElement('button')
            button.type='button';button.dataset.shortcut=action
            button.innerHTML=`<img alt="" src="${thumbnail(id,action)}"><span>${spec.actions.get(action)}</span>`
            button.onclick=()=>{fixed=action;update()}
            controls.append(button)
          }
          update()
        }
      },
      select(id){fixed=id;update()},
    }
  }
  function liveCaption(){
    const data=vaneBirdMotion.liveState()
    const gate=vaneBirdMotion.boardGate
    if(data && gate?.pending)return `${birds[data.kind].actions.get(gate.id)} → ${birds[data.kind].actions.get(gate.pending)}`
    if (data?.playing?.autonomous) return `自主动作 · ${birds[data.kind].actions.get(data.playing.id)}`
    return data?caption(data.kind,{[data.kind]:data.rules},data.key,data.fixed):''
  }
  return {liveCaption,liveKey:vaneBirdMotion.liveKey,get previewCaption(){return document.querySelector('.pose-now')?.textContent},poses,valid,migrate,actionId,mount,keys,resolve,caption,get draft(){return preview}}
})()
