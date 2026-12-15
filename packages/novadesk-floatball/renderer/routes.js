'use strict';
(() => {
  const stage = document.getElementById('stage');
  const status = document.getElementById('flowState');
  const pause = document.getElementById('pause');
  const ns = 'http://www.w3.org/2000/svg';
  const hub = document.createElement('div');
  hub.className = 'hub';
  hub.append(document.querySelector('.brand svg').cloneNode(true));
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 346 162');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.classList.add('wires');
  stage.append(svg, hub);
  const names = new Map(),
    jobs = new Map(),
    reduced = matchMedia('(prefers-reduced-motion:reduce)');
  let paused = false;
  const slots = [];
  for (let i = 0; i < 6; i++) {
    const node = document.createElement('div');
    node.className = 'node ' + (i < 3 ? 'src' : 'dst');
    const y = 81 + ((i % 3) - 1) * 48;
    node.style.top = (y / 162) * 100 + '%';
    stage.append(node);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute(
      'd',
      i < 3 ? 'M107 ' + y + ' C142 ' + y + ' 132 81 173 81' : 'M173 81 C212 81 202 ' + y + ' 236 ' + y,
    );
    path.setAttribute('class', 'wire');
    svg.append(path);
    slots.push({ node, path, key: '', last: 0, count: 0 });
  }
  function paint(slot, key) {
    slot.key = key;
    const text = names.get(key) || key || (slots.indexOf(slot) < 3 ? '等待应用' : '等待线路');
    const span = document.createElement('span');
    span.className = 'ps-name';
    span.textContent = text;
    slot.node.title = text;
    if (key) slot.node.replaceChildren(brand(text), span);
    else slot.node.replaceChildren(span);
  }
  slots.forEach((s) => paint(s, ''));
  function findSlot(key, right) {
    const side = right ? slots.slice(3) : slots.slice(0, 3);
    const found =
      side.find((s) => s.key === key) ||
      side.filter((s) => !s.count && !s.reserved).sort((a, b) => a.last - b.last)[0];
    if (!found) return;
    if (found.key !== key) paint(found, key);
    found.last = Date.now();
    return found;
  }
  function reset() {
    for (const job of jobs.values()) {
      job.canceled = true;
      release(job.home);
      release(job.dest);
    }
    jobs.clear();
    stage.classList.remove('active');
  }
  async function travel(job, slot, back, color) {
    if (!slot || paused || reduced.matches || job.canceled || document.body.classList.contains('compact')) return;
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('r', '4');
    dot.style.fill = color;
    dot.style.filter = 'drop-shadow(0 0 3px ' + color + ')';
    svg.append(dot);
    slot.count++;
    slot.path.style.stroke = color;
    slot.node.style.setProperty('--flash', color);
    slot.node.classList.add('lit');
    const begin = performance.now(),
      length = slot.path.getTotalLength();
    await new Promise((resolve) => {
      function step(t) {
        if (job.canceled || paused || document.hidden || t >= begin + 450) return resolve();
        const v = Math.max(0, (t - begin) / 450);
        const pt = slot.path.getPointAtLength(length * (back ? 1 - v : v));
        dot.setAttribute('cx', pt.x);
        dot.setAttribute('cy', pt.y);
        requestAnimationFrame(step);
      }
      step(begin);
    });
    dot.remove();
    if (!--slot.count) {
      slot.path.style.stroke = '';
      slot.node.classList.remove('lit');
    }
  }
  function reserve(slot) {
    if (slot) slot.reserved = (slot.reserved || 0) + 1;
    return slot;
  }
  function release(slot) {
    if (slot) slot.reserved = Math.max(0, (slot.reserved || 0) - 1);
  }
  function update(r) {
    if (!r?.id) return;
    let job = jobs.get(r.id);
    if (!job) {
      if (jobs.size >= 32) return;
      job = {
        home: reserve(findSlot(r.agent || '应用', false)),
        attempt: 0,
        chain: Promise.resolve(),
        returned: false,
      };
      jobs.set(r.id, job);
      job.chain = travel(job, job.home, false, 'var(--accent)');
    }
    if (r.provider && r.attempt > job.attempt) {
      job.attempt = r.attempt;
      job.returned = false;
      job.chain = job.chain.then(() => {
        if (job.canceled) return;
        release(job.dest);
        job.dest = reserve(findSlot(r.provider, true));
        return travel(job, job.dest, false, 'var(--accent)');
      });
    }
    if (r.phase === 'attempt_done' && r.failed && !job.returned) {
      job.returned = true;
      job.chain = job.chain.then(() => travel(job, job.dest, true, 'var(--red)'));
    }
    if (['dropped', 'done'].includes(r.phase)) {
      const color = r.failed || r.phase === 'dropped' ? 'var(--red)' : 'var(--signal)';
      if (!job.returned) job.chain = job.chain.then(() => travel(job, job.dest, true, color));
      job.chain
        .then(() => travel(job, job.home, true, color))
        .finally(() => {
          if (jobs.get(r.id) === job) {
            jobs.delete(r.id);
            release(job.home);
            release(job.dest);
          }
        });
    }
  }
  pause.onclick = () => {
    paused = !paused;
    pause.textContent = paused ? '继续' : '暂停';
    stage.classList.toggle('paused', paused);
  };
  window.floatball.onRoutes((msg) => {
    const live = document.getElementById('live');
    if (!msg.agents) {
      live.textContent = msg.offline ? '路由重连中' : msg.stop ? '路由连接中' :
        msg.active ? '路由 · ' + msg.active + ' 个请求中' : '路由 · 空闲';
      live.classList.toggle('busy', msg.active > 0);
    }
    if (msg.offline || msg.stop) {
      reset();
      status.textContent = msg.stop ? '' : '连接重试中';
      return;
    }
    if (msg.agents) {
      [msg.agents, msg.providers].forEach((items, s) => {
        for (const item of items) {
          names.set(item.id, item.name);
          const side = slots.slice(s * 3, s * 3 + 3);
          const slot = side.find((n) => n.key === item.id) || side.find((n) => !n.key);
          if (slot) paint(slot, item.id);
        }
      });
      return;
    }
    if (msg.start) {
      reset();
      msg.start.forEach(update);
    }
    if (msg.route) update(msg.route);
    stage.classList.toggle('active', msg.active > 0);
    status.textContent = msg.active ? msg.active + ' 个请求中' : '等待请求';
  });
})();
