'use strict';

function activity(r) {
  return {
    id: String(r.id),
    agent: r.agent,
    provider: r.provider,
    phase: r.phase,
    attempt: r.attempt,
    failed: !!r.failed,
  };
}

async function stream(base, signal, send) {
  const url = base + '/v1/novadesk/route-events';
  async function get(path, accept = 'application/json') {
    const result = await fetch(path, { signal, headers: { accept }, redirect: 'error' });
    if (!result.ok) throw new Error('HTTP ' + result.status);
    return result;
  }
  const snapshot = await (await get(url + '/snapshot')).json();
  send({ start: snapshot.routes.map(activity), active: snapshot.active });
  // Populate idle nodes using names only. No records or account identifiers cross IPC.
  get(base + '/v1/novadesk/usage/requests?period=today&limit=1')
    .then((r) => r.json())
    .then((data) => {
      const names = (rows) => (rows || []).slice(0, 3).map((x) => ({ id: x.id, name: x.name }));
      send({ agents: names(data.agents), providers: names(data.providers) });
    })
    .catch(() => {});
  const result = await get(url + '?after=' + encodeURIComponent(snapshot.cursor), 'text/event-stream');
  const decoder = new TextDecoder();
  let pending = '';
  for await (const bytes of result.body) {
    pending += decoder.decode(bytes, { stream: true });
    const blocks = pending.split(/\r?\n\r?\n/);
    pending = blocks.pop();
    for (const block of blocks) {
      if (/^event: reset/m.test(block)) throw new Error('reset');
      if (!/^event: route/m.test(block)) continue;
      const msg = JSON.parse(block.match(/^data: (.+)$/m)[1]);
      send({ route: activity(msg.route), active: msg.active });
    }
  }
}

function subscribe(base, send) {
  let closed = false,
    timer,
    controller;
  async function connect() {
    const current = (controller = new AbortController());
    const deliver = (data) => {
      if (!closed && !current.signal.aborted) send(data);
    };
    try {
      await stream(base, current.signal, deliver);
    } catch {}
    current.abort();
    if (!closed) {
      send({ offline: true });
      timer = setTimeout(connect, 5000);
    }
  }
  connect();
  return () => {
    closed = true;
    clearTimeout(timer);
    controller.abort();
  };
}
module.exports = { subscribe, stream };
