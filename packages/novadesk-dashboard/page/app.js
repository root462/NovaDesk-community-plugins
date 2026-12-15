/* novadesk-dashboard · app.js
   沙箱页面内运行：数据只能来自 bridge.js 的 novadesk.read（usage:summary），
   无 fetch、无存储。文档未给出 usage:summary 的完整字段名，因此全部读取做防御性兼容，
   缺字段时显示 0 / 空态而不是报错；顶层兜底 catch 保证页面不进入“已停止工作”。 */
(function () {
  'use strict';

  var M = (typeof window.novadesk !== 'undefined' && window.novadesk) || (typeof novadesk !== 'undefined' ? novadesk : null);

  /* ---------------- i18n（跟随 novadesk.theme.lang） ---------------- */
  var STR = {
    zh: {
      title: '仪表盘', subtitle: 'NovaDesk 用量总览',
      today: '今日', d7: '近 7 天', d30: '近 30 天', all: '累计',
      calls: '调用数', errors: '错误数', tokens: 'Token 用量', cost: '费用（credits）',
      success: '成功率', avgCalls: '日均调用', perCost: '平均每次费用', activeModels: '活跃模型',
      trendTitle: '周期对比', metricCalls: '调用', metricTokens: 'Token', metricCost: '费用',
      modelsTitle: '模型分布',
      todayBar: '今日', d7Bar: '7 天日均', d30Bar: '30 天日均',
      perDay: '日均', vs7: '较 7 天日均', vs30: '较 30 天日均', newer: '新增',
      todayNote: '当日值', avgNote: '近 30 天均值', avgNoteAll: '累计日均',
      perCallTokens: 'Token/次', errCount: '错误', topModel: 'Top',
      other: '其他', modelsCap: '个模型',
      empty: '暂无数据', noModels: '所选周期暂无模型用量',
      foot: '数据来自 NovaDesk 网关用量汇总（usage:summary）· 仅统计经过 novadesk 的调用，不含本地会话日志调用，与内置用量页「全部请求」口径不同 · Token = 输入 + 输出 + 缓存读 · 费用为 credits 原值',
      readFail: '无法读取用量数据：请确认已授权本插件 usage:summary。',
      refresh: '刷新', auto: '每 30 秒自动刷新',
      updatedAt: '更新于'
    },
    en: {
      title: 'Dashboard', subtitle: 'NovaDesk usage at a glance',
      today: 'Today', d7: '7 days', d30: '30 days', all: 'All time',
      calls: 'Calls', errors: 'Errors', tokens: 'Tokens', cost: 'Cost (credits)',
      success: 'Success', avgCalls: 'Daily avg calls', perCost: 'Avg cost / call', activeModels: 'Active models',
      trendTitle: 'Period comparison', metricCalls: 'Calls', metricTokens: 'Tokens', metricCost: 'Cost',
      modelsTitle: 'Model distribution',
      todayBar: 'Today', d7Bar: '7d avg', d30Bar: '30d avg',
      perDay: 'daily avg', vs7: 'vs 7d avg', vs30: 'vs 30d avg', newer: 'new',
      todayNote: 'single day', avgNote: '30-day average', avgNoteAll: 'all-time daily avg',
      perCallTokens: 'tokens/call', errCount: 'errors', topModel: 'Top',
      other: 'Others', modelsCap: 'models',
      empty: 'No data yet', noModels: 'No model usage in this period',
      foot: 'Data from NovaDesk gateway usage (usage:summary) · gateway calls only — session-logged calls not included, differs from the built-in Usage page "all requests" · tokens = input+output+cacheRead · cost in credits',
      readFail: 'Cannot read usage data: grant this plugin usage:summary.',
      refresh: 'Refresh', auto: 'Auto refresh every 30s',
      updatedAt: 'Updated'
    }
  };
  var t = STR.zh;

  /* ---------------- 防御性字段提取 ---------------- */
  function num(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && isFinite(+v)) return +v;
    return undefined;
  }
  /* usage:summary 真实字段（0.1.2085 真机校准）：
     { period, since, calls, errors, input, output, cacheRead, cost(credits),
       models: [{ model, calls, input, output, cost }] }
     Token 用量口径 = input + output + cacheRead（novadesk 上报的全部 token 字段之和）。 */
  function tokOf(o) {
    return (num(o && o.input) || 0) + (num(o && o.output) || 0) + (num(o && o.cacheRead) || 0);
  }
  function modelsOf(s) {
    var arr = Array.isArray(s && s.models) ? s.models : [];
    return arr.map(function (m) {
      if (m == null) return null;
      if (typeof m === 'string') return { name: m, calls: 0, tokens: 0, cost: 0 };
      return {
        name: String(m.model || m.id || m.name || '—'),
        calls: num(m.calls) || 0,
        tokens: tokOf(m),
        cost: num(m.cost) || 0
      };
    }).filter(Boolean);
  }
  function summaryOf(s) {
    if (!s || typeof s !== 'object') return { calls: 0, errors: 0, tokens: 0, cost: 0, models: [] };
    return {
      calls: num(s.calls) || 0,
      errors: num(s.errors) || 0,
      tokens: tokOf(s),
      cost: num(s.cost) || 0,
      since: typeof s.since === 'string' && !isNaN(Date.parse(s.since)) ? s.since : num(s.since),
      models: modelsOf(s)
    };
  }

  /* ---------------- 格式化 ---------------- */
  function fmtInt(v) { return Math.round(v).toLocaleString('en-US'); }
  function fmtCompact(v) {
    var a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
    return String(Math.round(v * 100) / 100);
  }
  /* novadesk 的 cost 为 credits 数值（真机校准），不带 $ 符号 */
  function fmtCredits(v) {
    var a = Math.abs(v || 0);
    if (a >= 1e6) return fmtCompact(v);
    return (v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function fmtPct(v) { return (v * 100).toFixed(1) + '%'; }

  var METRIC_FMT = { calls: fmtCompact, tokens: fmtCompact, cost: fmtCredits };
  var STAT_FMT = { calls: fmtInt, errors: fmtInt, tokens: fmtCompact, cost: fmtCredits };
  var MODEL_LIST_FMT = { calls: fmtInt, tokens: fmtCompact, cost: fmtCredits };
  var METRIC_LABEL_KEY = { calls: 'metricCalls', tokens: 'metricTokens', cost: 'metricCost' };

  /* 排名色彩阶梯：accent 逐级混入背景色，主题安全；第 6 名起用中性色 */
  function ladderColor(i) {
    var mixes = [1, .78, .58, .42, .28];
    if (i < mixes.length) {
      return 'color-mix(in srgb, var(--accent) ' + Math.round(mixes[i] * 100) + '%, var(--bg))';
    }
    return 'color-mix(in srgb, var(--fg) 16%, transparent)';
  }

  /* ---------------- 卡片小图标（内联 SVG，非脚本，沙箱合规） ---------------- */
  function ico(paths) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }
  var ICONS = {
    calls: ico('<path d="M4 19V10"/><path d="M10 19V5"/><path d="M16 19v-7"/><path d="M22 19H2"/>'),
    errors: ico('<path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4"/><path d="M12 17h.01"/>'),
    tokens: ico('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6"/><path d="M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>'),
    cost: ico('<path d="M12 2v20"/><path d="M17 6.5H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6"/>'),
    avg: ico('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
    perCost: ico('<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/>'),
    models: ico('<path d="M12 2 2 7.5 12 13l10-5.5L12 2z"/><path d="M2 16.5 12 22l10-5.5"/><path d="M2 12 12 17.5 22 12"/>')
  };

  /* ---------------- 状态 ---------------- */
  var state = {
    period: 'all',
    metric: 'calls',
    modelMetric: 'calls',
    summaries: null,
    hasAll: false,
    failed: false,
    lang: 'zh',
    loading: false,
    autoRefresh: false,
    lastVals: {}
  };
  var AUTO_MS = 30000;
  var autoTimer = null;

  /* 周期天数：today/7d/30d 固定；'all'（累计）用 since 折算天数，供“日均”类指标使用 */
  function daysFor(period) {
    if (period === 'today') return 1;
    if (period === 'd7') return 7;
    if (period === 'd30') return 30;
    var since = state.summaries && state.summaries.all && state.summaries.all.since;
    var t0 = since == null ? NaN : (typeof since === 'number' ? since : Date.parse(since));
    if (isFinite(t0) && t0 > 0) {
      var d = Math.ceil((Date.now() - t0) / 86400000);
      if (d >= 1) return Math.min(d, 3650);
    }
    return 30;
  }

  function $(id) { return document.getElementById(id); }

  /* ---------------- bridge 读取 ---------------- */
  function getTheme() {
    if (!M) return Promise.resolve(null);
    try {
      var r = typeof M.ready === 'function' ? M.ready() : M.ready;
      var theme = (r && typeof r.then === 'function') ? r : Promise.resolve(r);
      return theme.catch(function () { return M.theme || null; });
    } catch (e) {
      return Promise.resolve(M.theme || null);
    }
  }
  function read(name, params) {
    if (!M || typeof M.read !== 'function') return Promise.reject(new Error('bridge unavailable'));
    return Promise.resolve(M.read(name, params));
  }
  function optionsGet() {
    try {
      if (M && M.options && typeof M.options.get === 'function') return Promise.resolve(M.options.get());
    } catch (e) { /* 旧宿主 */ }
    return Promise.resolve(null);
  }
  function optionsSet(o) {
    try {
      if (M && M.options && typeof M.options.set === 'function') {
        return Promise.resolve(M.options.set(o)).catch(function () { });
      }
    } catch (e) { /* 旧宿主 */ }
    return Promise.resolve();
  }
  function loadAll() {
    state.loading = true;
    return Promise.allSettled([
      read('usage:summary', { period: 'today' }),
      read('usage:summary', { period: '7d' }),
      read('usage:summary', { period: '30d' }),
      read('usage:summary', { period: 'all' })
    ]).then(function (rs) {
      var ok = function (r) { return r.status === 'fulfilled' ? r.value : null; };
      state.summaries = {
        today: summaryOf(ok(rs[0])),
        d7: summaryOf(ok(rs[1])),
        d30: summaryOf(ok(rs[2])),
        all: summaryOf(ok(rs[3]))
      };
      state.hasAll = rs[3].status === 'fulfilled';
      if (!state.hasAll && state.period === 'all') state.period = 'd30';
      state.failed = [rs[0], rs[1], rs[2], rs[3]].every(function (r) { return r.status !== 'fulfilled'; });
      touchUpdated();
    }).then(function () {
      state.loading = false;
    }, function () {
      state.loading = false;
    });
  }
  function touchUpdated() {
    var p = $('updated');
    if (!p) return;
    var locale = t === STR.zh ? 'zh-CN' : 'en-US';
    p.textContent = t.updatedAt + ' ' + new Date().toLocaleTimeString(locale, { hour12: false });
    p.hidden = false;
  }

  /* ---------------- i18n 应用 ---------------- */
  function applyLang(lang) {
    t = (lang && String(lang).toLowerCase().indexOf('zh') === 0) ? STR.zh : STR.en;
    document.documentElement.lang = t === STR.zh ? 'zh' : 'en';
    state.lang = t === STR.zh ? 'zh' : 'en';
    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute('data-i18n');
      if (t[key] != null) nodes[i].textContent = t[key];
    }
    var titles = document.querySelectorAll('[data-i18n-title]');
    for (var j = 0; j < titles.length; j++) {
      var tk = titles[j].getAttribute('data-i18n-title');
      if (t[tk] != null) titles[j].setAttribute('title', t[tk]);
    }
  }

  /* ---------------- 数字动画（尊重 prefers-reduced-motion） ---------------- */
  function reduced() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  /* ---------------- 数字动画 ----------------
     先同步落到最终值（任何 webview 都正确），再尝试 rAF 补间：
     某些内嵌 webview（窗口被遮挡、离屏合成）不调度或只调度极少 rAF，
     若依赖它更新文本会永远停在中间帧，因此必须另有 setTimeout 兜底落最终值。 */
  function animateValue(elm, key, to, fmt) {
    elm._fmt = fmt;
    var from = state.lastVals.hasOwnProperty(key) ? state.lastVals[key] : 0;
    state.lastVals[key] = to;
    elm.textContent = fmt(to);
    if (reduced() || from === to || !isFinite(from)) return;
    var t0 = null, D = 420, done = false;
    var finish = function () { if (!done) { done = true; elm.textContent = fmt(to); } };
    requestAnimationFrame(function step(now) {
      if (done) return;
      if (t0 == null) t0 = now;
      var p = Math.min(1, (now - t0) / D);
      elm.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step); else done = true;
    });
    setTimeout(finish, D + 160);
  }

  /* ---------------- 分段切换器 ---------------- */
  function buildSeg(el, items, getVal, onPick) {
    el.innerHTML = '';
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      if (it.value === getVal()) b.classList.add('on');
      b.addEventListener('click', function () {
        onPick(it.value);
        buildSeg(el, items, getVal, onPick);
      });
      el.appendChild(b);
    });
  }
  function buildSegs() {
    var periodItems = [];
    if (state.hasAll) periodItems.push({ value: 'all', label: t.all });
    periodItems.push(
      { value: 'today', label: t.today },
      { value: 'd7', label: t.d7 },
      { value: 'd30', label: t.d30 }
    );
    buildSeg($('period-seg'), periodItems, function () { return state.period; }, function (v) {
      state.period = v;
      renderStats();
      renderModels();
    });
    buildSeg($('metric-seg'), [
      { value: 'calls', label: t.metricCalls },
      { value: 'tokens', label: t.metricTokens },
      { value: 'cost', label: t.metricCost }
    ], function () { return state.metric; }, function (v) {
      state.metric = v;
      renderTrend();
    });
    buildSeg($('model-metric-seg'), [
      { value: 'calls', label: t.metricCalls },
      { value: 'tokens', label: t.metricTokens },
      { value: 'cost', label: t.metricCost }
    ], function () { return state.modelMetric; }, function (v) {
      state.modelMetric = v;
      renderModels();
    });
  }

  /* ---------------- 统计卡片（两排 8 卡，对应 sub2api 统计区） ---------------- */
  function baseline(metric, period) {
    var S = state.summaries;
    if (period === 'today') return { cur: S.today[metric], base: S.d7[metric] / 7, label: t.vs7 };
    if (period === 'd7') return { cur: S.d7[metric] / 7, base: S.d30[metric] / 30, label: t.vs30 };
    return null;
  }
  function deltaSpan(cur, base) {
    if (base > 0) {
      var d = (cur - base) / base;
      var cls = d >= 0 ? 'delta-up' : 'delta-down';
      var arrow = d >= 0 ? '▲' : '▼';
      return '<span class="' + cls + '">' + arrow + ' ' + fmtPct(Math.abs(d)) + '</span>';
    }
    if (cur > 0) return '<span class="delta-up">▲ ' + t.newer + '</span>';
    return '';
  }
  function ringSvg(pct) {
    var R = 15.5, C = 2 * Math.PI * R;
    var len = (pct != null ? Math.max(0, Math.min(1, pct)) : 0) * C;
    var color = pct == null ? 'var(--faint)'
      : pct >= 0.99 ? 'var(--ok)' : pct >= 0.95 ? 'var(--warn)' : 'var(--err)';
    return '<svg class="ring" viewBox="0 0 36 36" role="img" aria-hidden="true">' +
      '<circle class="ring-bg" cx="18" cy="18" r="' + R + '"/>' +
      '<circle class="ring-fg" cx="18" cy="18" r="' + R + '" style="stroke:' + color +
      ';stroke-dasharray:' + len + ' ' + (C - len) + ';transform:rotate(-90deg);transform-origin:center"/>' +
      '</svg>';
  }
  function statCard(o) {
    var card = document.createElement('div');
    card.className = 'stat';
    var iconHTML = o.ring ? ringSvg(o.ringPct)
      : '<span class="stat-ico">' + (ICONS[o.icon] || '') + '</span>';
    var labelHTML =
      '<div class="stat-label"><span class="label-text">' + iconHTML +
      '<span class="stat-note">' + o.label + '</span></span></div>';
    var valueHTML = '<div class="stat-value"></div>';
    var subHTML = '<div class="stat-sub">' + (o.sub || '') + '</div>';
    card.innerHTML = labelHTML + valueHTML + subHTML;
    var valEl = card.querySelector('.stat-value');
    if (o.text != null) valEl.textContent = o.text;
    else if (o.key) animateValue(valEl, o.key, o.value, o.fmt);
    return card;
  }

  function renderStats() {
    var box = $('stats');
    if (!state.summaries) return;
    var S = state.summaries;
    var s = S[state.period];
    var days = daysFor(state.period);
    var rate = s.calls > 0 ? 1 - Math.min(s.errors, s.calls) / s.calls : null;
    var sorted = (s.models || []).slice().sort(function (a, b) { return b.calls - a.calls; });
    var top = sorted[0];
    var topShare = (top && s.calls > 0) ? top.calls / s.calls : null;
    var perCall = s.calls > 0 ? s.cost / s.calls : null;
    var perTok = s.calls > 0 ? s.tokens / s.calls : null;

    box.innerHTML = '';

    /* 第一排：sub2api 用量四卡 */
    ['calls', 'errors', 'tokens', 'cost'].forEach(function (m) {
      var bl = baseline(m, state.period);
      var sub = '';
      if (bl) sub += deltaSpan(bl.cur, bl.base) + '<span class="stat-note">' + bl.label + '</span>';
      else sub += '<span class="stat-note">' + t.perDay + ' ' + STAT_FMT[m](s[m] / days) + '</span>';
      box.appendChild(statCard({
        icon: m, label: t[m], key: m, value: s[m],
        fmt: STAT_FMT[m],
        sub: sub
      }));
    });

    /* 第二排：衍生洞察四卡 */
    var rateSub = '<span class="stat-note">' + t.errCount + ' ' + fmtInt(s.errors) + '</span>';
    var avgSub, avgKey = 'avg-' + state.period, avgVal = s.calls / days;
    if (state.period === 'today') avgSub = '<span class="stat-note">' + t.todayNote + '</span>';
    else if (state.period === 'd7') {
      avgSub = deltaSpan(S.d7.calls / 7, S.d30.calls / 30) + '<span class="stat-note">' + t.vs30 + '</span>';
    } else if (state.period === 'all') avgSub = '<span class="stat-note">' + t.avgNoteAll + '</span>';
    else avgSub = '<span class="stat-note">' + t.avgNote + '</span>';

    var modelSub = top
      ? '<span class="stat-note">' + t.topModel + ' ' + top.name +
        (topShare != null ? ' · ' + fmtPct(topShare) : '') + '</span>'
      : '<span class="stat-note">' + t.noModels + '</span>';

    box.appendChild(statCard({
      ring: true, ringPct: rate, label: t.success, key: 'rate',
      value: rate == null ? 0 : rate, fmt: fmtPct,
      text: rate == null ? '—' : null, sub: rateSub
    }));
    box.appendChild(statCard({
      icon: 'avg', label: t.avgCalls, key: avgKey, value: avgVal, fmt: fmtInt, sub: avgSub
    }));
    box.appendChild(statCard({
      icon: 'perCost', label: t.perCost,
      text: perCall == null ? '—' : fmtCredits(perCall),
      sub: perTok != null
        ? '<span class="stat-note">≈ ' + fmtCompact(perTok) + ' ' + t.perCallTokens + '</span>'
        : ''
    }));
    box.appendChild(statCard({
      icon: 'models', label: t.activeModels, key: 'models',
      value: (s.models || []).length, fmt: fmtInt,
      text: (s.models || []).length >= 20 ? '20+' : null,
      sub: modelSub
    }));
  }

  /* ---------------- 周期对比柱图 ---------------- */
  function renderTrend() {
    var box = $('trend');
    if (!state.summaries) return;
    var S = state.summaries;
    var items = [
      { label: t.todayBar, value: S.today[state.metric], emphasis: true },
      { label: t.d7Bar, value: S.d7[state.metric] / 7 },
      { label: t.d30Bar, value: S.d30[state.metric] / 30 }
    ];
    window.dashCharts.barChart(box, items, { fmt: METRIC_FMT[state.metric], empty: t.empty });
  }

  /* ---------------- 模型分布：环形图 + 排名列表 ---------------- */
  function renderModels() {
    if (!state.summaries) return;
    var box = $('models');
    var metric = state.modelMetric;
    var fmt = MODEL_LIST_FMT[metric];

    var periodLabel = { all: t.all, today: t.today, d7: t.d7, d30: t.d30 }[state.period] || '';
    $('models-period').textContent = periodLabel;

    var list = (state.summaries[state.period].models || []).slice()
      .sort(function (a, b) { return (b[metric] || 0) - (a[metric] || 0); })
      .slice(0, 20);

    /* 环形图：Top 5 + 其他 */
    var donutSegs = [];
    var others = 0;
    list.forEach(function (m, i) {
      if (i < 5) {
        donutSegs.push({
          label: m.name, value: m[metric] || 0, color: ladderColor(i),
          title: m.name + ' · ' + fmt(m[metric] || 0)
        });
      } else others += m[metric] || 0;
    });
    if (others > 0) {
      donutSegs.push({ label: t.other, value: others, color: ladderColor(5), title: t.other + ' · ' + fmt(others) });
    }
    window.dashCharts.donut($('donut'), donutSegs, {
      empty: t.noModels,
      centerValue: fmt(state.summaries[state.period][metric]),
      centerLabel: t[METRIC_LABEL_KEY[metric]]
    });

    box.innerHTML = '';
    if (!list.length) {
      var d = document.createElement('div');
      d.className = 'empty';
      d.textContent = t.noModels;
      box.appendChild(d);
      return;
    }
    var maxV = Math.max.apply(null, list.map(function (m) { return m[metric] || 0; }).concat([0]));
    var total = list.reduce(function (s2, m) { return s2 + (m[metric] || 0); }, 0) || 1;

    list.forEach(function (m, i) {
      var v = m[metric] || 0;
      var row = document.createElement('div');
      row.className = 'model-row';

      var rank = document.createElement('span');
      rank.className = 'model-rank';
      rank.textContent = String(i + 1);

      var name = document.createElement('span');
      name.className = 'model-name';
      name.textContent = m.name;
      name.title = m.name;

      var track = document.createElement('div');
      track.className = 'model-track';
      var bar = document.createElement('div');
      bar.className = 'model-bar';
      bar.style.width = (maxV > 0 ? (v / maxV * 100) : 0) + '%';
      bar.style.background = ladderColor(i);
      track.appendChild(bar);

      var val = document.createElement('div');
      val.className = 'model-val';
      val.innerHTML = '<span>' + fmt(v) + '</span><span class="model-pct">' + fmtPct(v / total) + '</span>';

      row.appendChild(rank);
      row.appendChild(name);
      row.appendChild(track);
      row.appendChild(val);
      box.appendChild(row);
    });
  }

  /* ---------------- 提示与整体渲染 ---------------- */
  function showAlert(msg) {
    var a = $('alert');
    if (!a) return;
    a.textContent = msg;
    a.classList.remove('hidden');
  }
  function hideAlert() {
    var a = $('alert');
    if (a) a.classList.add('hidden');
  }
  function renderAll() {
    if (state.failed) showAlert(t.readFail); else hideAlert();
    renderStats();
    renderTrend();
    renderModels();
  }

  /* ---------------- 自动刷新（30s，开关持久化到插件 options） ---------------- */
  function setAuto(on, save) {
    state.autoRefresh = !!on;
    var btn = $('auto-toggle');
    if (btn) {
      btn.classList.toggle('on', !!on);
      btn.setAttribute('aria-pressed', String(!!on));
    }
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (on) {
      autoTimer = setInterval(function () {
        if (!state.loading) refresh(true);
      }, AUTO_MS);
    }
    if (save) optionsSet({ autoRefresh: !!on });
  }
  function refresh(silent) {
    var btn = $('refresh');
    if (btn && !silent) btn.classList.add('spin');
    var done = function () {
      if (btn && !silent) setTimeout(function () { btn.classList.remove('spin'); }, 400);
    };
    loadAll().then(renderAll).catch(function () { state.failed = true; renderAll(); }).then(done);
  }

  /* ---------------- 启动 ---------------- */
  function bindActions() {
    $('refresh').addEventListener('click', function () { refresh(false); });
    $('auto-toggle').addEventListener('click', function () { setAuto(!state.autoRefresh, true); });
  }

  function showFatal(err) {
    var a = $('alert');
    if (a) {
      a.textContent = 'Dashboard error: ' + ((err && err.message) || 'unknown');
      a.classList.remove('hidden');
    }
  }
  window.addEventListener('error', function (e) { showFatal(e); });

  var boot = getTheme()
    .then(function (theme) {
      applyLang(theme && typeof theme.lang === 'string' ? theme.lang : 'zh');
      if (M && typeof M.onTheme === 'function') {
        try {
          M.onTheme(function (th) {
            applyLang(th && th.lang);
            buildSegs();
            renderAll();
          });
        } catch (e) { /* 旧宿主可能没有 onTheme */ }
      }
      buildSegs();
      bindActions();
      return optionsGet().then(function (o) {
        setAuto(!!(o && o.autoRefresh), false);
        return loadAll().then(renderAll);
      });
    });

  boot.catch(function (err) {
    try { applyLang('zh'); buildSegs(); bindActions(); renderAll(); } catch (e) { /* 尽力渲染 */ }
    showFatal(err);
  });
})();
