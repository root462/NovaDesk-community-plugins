// NovaDesk Route A bridge: mounts the shared DSH/Antigravity React panel inside NovaDesk,
// defaulting to all applied & available NovaDesk agents and exposing NovaDesk providers.
(function () {
  const hash = new URLSearchParams(location.hash.slice(1));
  const token = hash.get('token') || '';
  const hostLang = hash.get('lang') || 'zh';

  const syncTheme = window.__meleteApplyNovaDeskTheme || (() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const t = params.get('theme');
    const isDark = t === 'dark' || (t !== 'light' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const targets = [document.documentElement, document.body].filter(Boolean);
    for (const el of targets) {
      if (isDark) el.setAttribute?.('data-ds-dark-theme', 'true');
      else el.removeAttribute?.('data-ds-dark-theme');
    }
  });
  syncTheme();
  if (!window.__meleteApplyNovaDeskTheme) window.addEventListener?.('hashchange', syncTheme);

  if (!token) {
    document.body.innerHTML = '<div style="padding:32px;font-family:system-ui;text-align:center"><h2>Melete</h2><p>请从 NovaDesk 中重新打开 Melete。<br>Open Melete from NovaDesk to connect securely.</p></div>';
    return;
  }

  const rawFetch = window.fetch.bind(window);
  let cachedState = { agents: [], providers: [], settings: {}, reviews: [], job: null };
  let selectedAgents = [];
  let activeJobId = '';

  async function novadeskApi(path, opts = {}) {
    const res = await rawFetch('/api/' + path, {
      ...opts,
      headers: {
        'x-melete-token': token,
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(data.error || ('http-' + res.status));
    return data;
  }

  function jsonResp(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  }

  function defaultSelectedAgents(s) {
    const avail = (s.agents || []).filter(a => a.available).map(a => a.id);
    const appliedAvail = (s.agents || []).filter(a => a.available && a.applied).map(a => a.id);
    if (Array.isArray(s.settings?.agents)) return s.settings.agents;
    return appliedAvail.length ? appliedAvail : avail;
  }

  function toSharedJob(job) {
    const reading = job?.stage === 'connecting' || (job?.stage === 'stage1' &&
      Object.values(job.sourcesStatus || {}).every(source => source.stage === 'discovering'));
    const state = {
      running: job?.stage === 'saving' ? 'saving' : reading ? 'reading' : 'writing',
      completed: 'done', partial_failed: 'partial_failed',
      failed: 'error', cancelled: 'cancelled', interrupted: 'error',
    }[job?.state] || 'idle';
    return {
      state, error: job?.error || '', detail: job?.detail || '', reviewId: job?.reviewId || '',
      failedSources: job?.failedSources || [], stats: job?.stats || null, progress: job?.progress || null,
      reading: job?.reading || null,
      stage: job?.stage || '', sourcesStatus: job?.sourcesStatus || null,
    };
  }

  function toSharedState(s) {
    cachedState = s;
    selectedAgents = defaultSelectedAgents(s);
    const provModels = (s.providers || []).map(p => ({ id: p.id, name: p.name || p.id }));
    const agentModels = (s.agents || []).filter(a => a.available).map(a => ({ id: a.id, name: a.name || a.id }));
    const models = provModels.length ? provModels : agentModels;
    const currentModel = s.settings?.provider || agentModels.filter(m => selectedAgents.includes(m.id)).map(m => m.name).join(' + ');
    if (s.job?.id) activeJobId = s.job.id;
    return {
      version: s.version || '',
      release: s.release || '2026.12.10 · Kairos Pro',
      packageName: s.packageName || 'novadesk-plugin-melete',
      platform: s.platform || '',
      updateKey: s.updateKey,
      updateChannel: s.updateChannel,
      edition: 'NovaDesk',
      lensVersion: s.lensVersion || '',
      framework: s.framework || { id: 'melete-lens', name: { zh: '照见图谱', en: 'Lens', ko: '조견 도표' }, version: s.lensVersion || '' },
      changelog: s.changelog || '',
      changelogs: s.changelogs || null,
      models: models.map(m => m.id),
      model: currentModel,
      agents: s.agents || [],
      providers: s.providers || [],
      selectedAgents,
      settings: {
        language: s.settings?.language || 'auto',
        checkUpdatesOnOpen: s.settings?.checkUpdatesOnOpen === true,
        style: s.settings?.style || 'auto',
        theme: s.settings?.theme || 'auto',
        occasionalSwitch: s.settings?.occasionalSwitch !== false,
        defaultDays: s.settings?.defaultDays ?? null,
        highlightsAndMaxims: s.settings?.highlightsAndMaxims !== false,
        model: currentModel,
        provider: s.settings?.provider || '',
        agents: selectedAgents,
      },
      job: toSharedJob(s.job),
      reviews: (s.reviews || []).map(r => ({
        id: r.id,
        title: r.title || '',
        range: typeof r.range === 'string' ? r.range : r.rangeLabel || '',
        rangeKind: r.rangeKind,
        createdAt: r.createdAt || Date.now(),
        format: r.format || 'json',
      })),
    };
  }

  function formatRange(range) {
    if (!range || typeof range !== 'object') return range || '';
    const format = stamp => new Date(stamp).toLocaleDateString('sv');
    return range.since ? format(range.since) + ' ~ ' + format(range.until) : format(range.until);
  }

  window.fetch = async function (input, init = {}) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!url.startsWith('/melete/')) return rawFetch(input, init);
    const parsed = new URL(url, location.href);
    const sub = parsed.pathname.slice('/melete/'.length);
    const method = (init.method || 'GET').toUpperCase();
    const bodyObj = init.body ? JSON.parse(init.body) : {};

    try {
      if (sub === 'state' && method === 'GET') {
        const s = await novadeskApi('state');
        return jsonResp(toSharedState(s));
      }
      if (sub === 'review' && method === 'GET') {
        const id = parsed.searchParams.get('id') || '';
        const report = await novadeskApi('review?id=' + encodeURIComponent(id));
        if (report.format === 'markdown') return jsonResp(report);
        const withCoordinates = cards => (cards || []).map(card => ({
          ...card,
          evidence: (card.evidence || []).map(e => ({
            ...e, where: [e.source || report.meta.source, e.sessionId, '#' + e.seq].join(' · '),
          })),
        }));
        const meta = { ...report.meta, range: report.meta.rangeLabel || formatRange(report.meta.range), by: report.meta.model, edition: 'NovaDesk' };
        return jsonResp({
          ...report, meta, mirrors: withCoordinates(report.mirrors), society: withCoordinates(report.society), self: withCoordinates(report.self),
          ai_side: { ...report.ai_side, mirrors: withCoordinates(report.ai_side?.mirrors) },
          tooling: Object.fromEntries(Object.entries(report.tooling || {}).map(([key, card]) => [key, card && withCoordinates([card])[0]])),
        });
      }
      if (sub === 'job' && method === 'GET') {
        const job = activeJobId ? await novadeskApi('job?id=' + encodeURIComponent(activeJobId)) : null;
        return jsonResp(toSharedJob(job));
      }
      if (sub === 'cancel' && method === 'POST') {
        await novadeskApi('cancel', { method: 'POST', body: { id: activeJobId } });
        return jsonResp({ ok: true });
      }
      if (sub === 'job/resolve' && method === 'POST') {
        const job = await novadeskApi('job/resolve', { method: 'POST', body: { id: activeJobId, action: bodyObj.action } });
        return jsonResp(toSharedJob(job));
      }
      if (sub === 'review' && method === 'POST') {
        const range = bodyObj.range || { kind: 'days', days: bodyObj.days };
        const job = await novadeskApi('jobs', { method: 'POST', body: {
          sources: bodyObj.sources || selectedAgents,
          provider: bodyObj.provider ?? cachedState.settings?.provider ?? '',
          rangeKind: range.kind, year: range.year, days: range.days,
          includeRecentYtd: Boolean(range.includeRecentYtd),
          since: range.from ? new Date(range.from + 'T00:00:00').getTime() : undefined,
          until: range.to ? new Date(range.to + 'T23:59:59.999').getTime() : undefined,
          intention: bodyObj.intention || '',
          highlightsAndMaxims: bodyObj.highlightsAndMaxims !== false,
          language: bodyObj.lang || hostLang,
        } });
        activeJobId = job.id;
        return jsonResp({ ok: true, id: job.id }, 202);
      }
      if (sub === 'check-update' && method === 'POST') {
        return jsonResp(await novadeskApi('check-update', { method: 'POST', body: bodyObj }));
      }
      if (sub === 'settings' && method === 'POST') {
        const patch = { ...bodyObj };
        if (patch.model) patch.provider = patch.model;
        await novadeskApi('settings', { method: 'POST', body: patch });
        return jsonResp(toSharedState(await novadeskApi('state')).settings);
      }
      if (sub === 'delete-review' && method === 'POST') {
        await novadeskApi('review?id=' + encodeURIComponent(bodyObj.id || ''), { method: 'DELETE' });
        return jsonResp({ ok: true });
      }
      if (sub === 'delete-all' && method === 'POST') {
        await novadeskApi('data/clear', { method: 'POST', body: { confirm: 'DELETE_MELETE_NOVADESK' } });
        return jsonResp({ ok: true });
      }
      if (sub === 'context' && method === 'GET') {
        const where = parsed.searchParams.get('where') || '';
        const [source, sessionId, seq] = where.split(' · ');
        const context = await novadeskApi('context', { method: 'POST', body: {
          id: parsed.searchParams.get('id'), source, sessionId, seq: Number(seq?.slice(1)),
        } });
        return jsonResp({ found: Array.isArray(context.items), items: context.items?.map(item => ({ ...item, isTarget: item.seq === Number(seq?.slice(1)) })) });
      }
      if (sub === 'share/save' && method === 'POST') {
        const filename = String(bodyObj.filename || '').replace(/-DSH-/g, '-NovaDesk-');
        return jsonResp(await novadeskApi('share/save', { method: 'POST', body: { ...bodyObj, filename } }));
      }
      if (sub === 'share/reveal' && method === 'POST') {
        const filename = String(bodyObj.filename || '').replace(/-DSH-/g, '-NovaDesk-');
        return jsonResp(await novadeskApi('share/reveal', { method: 'POST', body: { filename } }));
      }
      if (sub === 'export/review' && method === 'POST') {
        const includeSelf = bodyObj.includeSelf === false ? '0' : '1';
        const style = encodeURIComponent(bodyObj.style || '');
        const res = await novadeskApi(`export?id=${encodeURIComponent(bodyObj.id || '')}&hideProjects=${bodyObj.hideProjects ? '1' : '0'}&showVerifiedSources=${bodyObj.showVerifiedSources ? '1' : '0'}&includeSelf=${includeSelf}&style=${style}`);
        return jsonResp({ ok: true, filename: res.filename, includeSelf: bodyObj.includeSelf !== false });
      }
      return jsonResp({ error: 'not-found' }, 404);
    } catch (err) {
      return jsonResp({ error: err.message || String(err) }, 400);
    }
  };

  const saveFailures = new Map([
    ['这次没有保存上。完全退出 DSH（⌘Q）再打开，新风格就能用了。', '这次没有保存上，请点右上角刷新按钮重试。'],
    ['This was not saved. Quit DSH completely (⌘Q) and reopen it, then try again.', 'This was not saved. Refresh the Melete tab and try again.'],
    ['保存できませんでした。DSH を完全に終了（⌘Q）して開き直してから、もう一度お試しください。', '保存できませんでした。Melete のタブを再読み込みして、もう一度お試しください。'],
    ['No se guardó. Cierra DSH por completo (⌘Q), vuelve a abrirlo e inténtalo de nuevo.', 'No se guardó. Recarga la pestaña de Melete e inténtalo de nuevo.'],
    ['Non enregistré. Quittez complètement DSH (⌘Q), rouvrez-le, puis réessayez.', 'Échec de l’enregistrement. Actualisez l’onglet Melete, puis réessayez.'],
    ['Nicht gespeichert. Beende DSH vollständig (⌘Q), öffne es erneut und versuche es noch einmal.', 'Nicht gespeichert. Lade den Melete-Tab neu und versuche es erneut.'],
    ['Не сохранилось. Полностью закройте DSH (⌘Q), откройте снова и повторите.', 'Не сохранилось. Обновите вкладку Melete и повторите попытку.'],
    ['Não foi salvo. Feche o DSH por completo (⌘Q), abra de novo e tente outra vez.', 'Não foi salvo. Atualize a aba do Melete e tente novamente.'],
  ]);

  function rewriteNovaDeskPrivacyText(text) {
    if (typeof text !== 'string' || !text.includes('DSH')) return text;
    return text
      .replace(/由 DSH 当前模型/g, '由 NovaDesk 当前模型')
      .replace(/你在 DSH 里选的模型/g, '你在 NovaDesk 里选的模型')
      .replace(/\bcurrent DSH model\b/g, 'current NovaDesk model')
      .replace(/\bconfigured DSH model\b/g, 'configured NovaDesk model')
      .replace(/現在のDSHモデル/g, '現在のNovaDeskモデル')
      .replace(/DSHで選んだモデル/g, 'NovaDeskで選んだモデル')
      .replace(/modelo actual de DSH/g, 'modelo actual de NovaDesk')
      .replace(/elegido en DSH/g, 'elegido en NovaDesk')
      .replace(/modèle DSH actuel/g, 'modèle NovaDesk actuel')
      .replace(/choisi dans DSH/g, 'choisi dans NovaDesk')
      .replace(/aktuelle DSH-Modell/g, 'aktuelle NovaDesk-Modell')
      .replace(/gewählte DSH-Modell/g, 'gewählte NovaDesk-Modell')
      .replace(/текущей модели DSH/g, 'текущей модели NovaDesk')
      .replace(/выбранной модели DSH/g, 'выбранной модели NovaDesk')
      .replace(/modelo atual do DSH/g, 'modelo atual do NovaDesk')
      .replace(/escolhido no DSH/g, 'escolhido no NovaDesk');
  }

  window.__ModuleLoader__ = {
    load(definition) {
      const { React, createRoot } = window.MeleteReactRuntime;
      const wrappedReact = Object.assign(Object.create(React), {
        createElement(type, props, ...children) {
          if (type === 'p' && props?.className === 'mel-err' && saveFailures.has(children[0])) {
            children[0] = saveFailures.get(children[0]);
          } else if (type === 'p' && props?.className === 'mel-sub' && props.style?.margin === 0) {
            children[0] = rewriteNovaDeskPrivacyText(children[0]);
          } else if (type === 'div' && props?.className === 'mel-note') {
            const note = children[1];
            if (note?.type === 'span') children[1] = React.cloneElement(note, null, rewriteNovaDeskPrivacyText(note.props.children));
          }
          return React.createElement(type, props, ...children);
        },
      });
      const plugin = definition.factory(() => wrappedReact);
      let Page = null;
      const subs = new Set();
      plugin.apply({
        effect() {},
        locale: {
          bind: () => () => '',
          getSnapshot: () => ({ active: hostLang }),
          subscribe: fn => { subs.add(fn); return () => subs.delete(fn); },
        },
        slots: {
          inject: (slot, render) => { if (slot === 'main') render(); },
          register: (_cfg, comp) => { Page = comp; },
        },
      });
      const rootEl = document.getElementById('root') || document.body;
      if (Page) createRoot(rootEl).render(React.createElement(Page));
    },
  };
})();
