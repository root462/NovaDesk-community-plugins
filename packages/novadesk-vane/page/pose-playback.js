'use strict'

// The board and its single visible preview each own one track. Only the board
// clock advances it. A result never changes the request data or the ledger.
const vanePlayback = (() => {
  const intervals = { low: [40, 75], normal: [15, 40], high: [6, 15] }
  const results = new Set(['success','failure','cancel','dropped'])
  function crossing(joint){
    if(joint?.player)return joint.player.crossing
    return joint?.svg.dataset.form==='changing'?joint.id:null
  }
  function duration(kind, id, rules) {
    const period = vaneForms.catalog[kind]?.periods[id] ??
      (kind === 'frog' ? vaneFrog.duration(id) : vaneBirdClips[kind][id][0])
    return period / (rules?.speed || 1)
  }
  // Fractions of the visible loop. The frog's points map to real strip exits.
  // Folded forms use their own clock; flight uses the wing joints instead.
  const exits = {
    frog: {frog:[0,8/48,34/48,40/48], 'frog-rest':[0,.5], 'frog-laugh':[0,.5], 'frog-guard':[0,.5,.75]},
    classic: {glide:[0,1110/3220,2170/3220], fold:[0,.5], descend:[.83,.94], blossom:[0,.83]},
    spirit: {flame:[0,.5], plume:[0,.5], glide:[0,2160/4230], lotus:[.42,.92]},
    paper: {sheet:[0,.5], plane:[.44,.94], glide:[0,2450/3740], boat:[.04,.46]},
  }
  const modes = ['instant','natural','complete']
  const epsilon = 1e-6
  function gate(){
    let id, key, pending, phase, turns=0, limit=Infinity, settled=false
    function clear(){id=key=pending=phase=undefined; turns=0; settled=false;limit=Infinity}
    function select(slot,target,signal,manual,still){
      const {kind,rules}=slot, mode=rules.switchMode || 'complete'
      limit=Infinity
      pending=undefined
      if(still)clear()
      if(id===target){
        key=signal
        // Auto-returning tracks can ask for their next pose at the wrap.
        // Land on the boundary instead of drifting past it by one RAF.
        if(settled && turns<1-epsilon && (slot.track.current || slot.step))
          limit=(1-turns)*duration(kind,id)
        return
      }
      if(id && !manual && !still && mode!=='instant' && signal!=null && key!=null){
        pending=target
        if(!settled)return
        // The next eligible marker is measured from the actual entry phase,
        // including partial loops. Clamp the final step, even on a slow frame.
        const need=mode==='complete'?Math.max(0,1-turns):0
        let distance=Infinity
        for(const marker of exits[kind][id]){
          let delta=marker-phase
          delta+=Math.ceil(need-delta-epsilon)
          distance=Math.min(distance,delta)
        }
        if(distance>epsilon){limit=distance*duration(kind,id);return}
      }
      clear();id=target;key=signal
    }
    function observe(slot,still){
      const j=slot.joint
      if(still || crossing(j)){phase=undefined;settled=false;turns=0;return}
      const pos=j.player ? j.player.phase : j.form && id!=='glide' ? j.form.phase : j.time/duration(slot.kind,id)
      if(!Number.isFinite(pos)){clear();return}
      if(settled){
        const delta=pos-phase
        turns+=delta < -epsilon ? delta+1 : Math.max(0,delta)
      }
      phase=pos;settled=true
    }
    return {select,observe,clear,get id(){return id},get key(){return key},get pending(){return pending},
      get limit(){return limit},get turns(){return turns},get phase(){return phase},get settled(){return settled}}
  }
  function choices(kind, rules, fixed) {
    const resolve = key => vaneBirdMotion.action(kind, rules, key, fixed)
    const other = ['failure','cancel','dropped'].map(resolve)
    const all = [...vaneBirdMotion.library[kind].actions.keys()]
    return rules.idleActions ?? all.filter(id => !other.includes(id))
  }
  function wait(rules) {
    const [min, max] = intervals[rules.frequency || 'normal']
    return 1000 * (min + Math.random() * (max - min))
  }
  function create() {
    let main = 'idle', current = null, remaining = 0, waitMs = 0
    let pool = [], previous, anchor
    function reset() {
      current = null
      remaining = waitMs = 0
    }
    function route(slot, key, arriving) {
      if (results.has(key)) {
        main = 'idle'
        // A terminal signal supersedes an autonomous action.
        if (current?.key !== key || current?.autonomous) reset()
        result(slot, key)
        return
      }
      const crossed = !main || (main === 'idle') !== (key === 'idle')
      main = key
      if (!key || crossed || (arriving && current && (!current.autonomous || slot.gate.id!==current.id))) reset()
      if (current?.autonomous) {
        if (current.id === vaneBirdMotion.action(slot.kind, slot.rules, key, slot.fixed)) reset()
        else current.key = key
      }
    }
    function result(slot, key) {
      if (!main || !results.has(key) || slot.key !== undefined || slot.audition) return
      if (current && !current.autonomous && current.key === key) return
      const {kind, rules, fixed} = slot
      const id = vaneBirdMotion.action(kind, rules, key, fixed)
      current = {key, id}
      remaining = rules.fullResult === false ? 900 : duration(kind, id, rules)
      waitMs = 0
    }
    function improvise(slot, preview = false) {
      const {kind, rules, fixed} = slot
      if (rules.autonomy === false || (!preview && current)) return
      // Skip the action already on screen. Keep the deck across ordinary flow
      // updates, including new request IDs while the board remains busy.
      const primary = vaneBirdMotion.action(kind, rules, main, fixed)
      if (anchor !== primary) { anchor = primary; pool = [] }
      if (!pool.length) pool = choices(kind, rules, fixed).filter(id => id !== primary)
      if (!pool.length) return
      const candidates = pool.length > 1 ? pool.filter(id => id !== previous) : pool
      const id = candidates[Math.floor(Math.random() * candidates.length)]
      pool.splice(pool.indexOf(id), 1)
      previous = id
      current = {key:main, id, autonomous:true, manual:preview}
      remaining = duration(kind, id, rules)
      waitMs = 0
    }
    function tick(slot, dt, realMs, still) {
      if (still || slot.key !== undefined || slot.audition) {
        if (current || waitMs) reset()
        return
      }
      if (dt <= 0) return
      if (current) {
        // Start the visible hold after the actual handoff. The first tick
        // can precede the first paint of a freshly requested action.
        if (slot.joint && (crossing(slot.joint) || (slot.joint.player ? slot.joint.player.action : slot.joint.id) !== current.id)) {
          return
        }
        remaining -= dt
        const whole = current.autonomous || slot.rules.fullResult !== false
        if (whole ? slot.gate.turns >= 1-epsilon : remaining <= 0) {
          if(!whole)slot.force=true // preserve a legacy short result only on return
          reset()
        }
      } else if (slot.gate.id===vaneBirdMotion.action(slot.kind,slot.rules,main,slot.fixed) && !slot.gate.pending && !crossing(slot.joint) && main && (main === 'idle' || slot.rules.busyActions !== false) && slot.rules.autonomy !== false) {
        if (!waitMs) waitMs = wait(slot.rules)
        waitMs -= realMs
        if (waitMs <= 0) {
          waitMs = 0
          improvise(slot)
        }
      }
    }
    return {route, result, improvise, tick, reset,
      configure() { pool = []; reset() },
      get main() { return main },
      get key() { return current?.key ?? main },
      get current() { return current },
    }
  }
  return {gate, modes, exits, crossing, intervals, results, choices, duration, create}
})()
