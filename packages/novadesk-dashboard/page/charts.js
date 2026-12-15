/* novadesk-dashboard · charts.js
   零依赖 SVG 图表（沙箱禁外链，图表全部手写）。
   暴露 window.dashCharts = { barChart, donut }。
   barChart(container, items, opts)  — 周期对比柱图；items: [{ label, value, emphasis? }]
   donut(container, segments, opts)  — 占比环形图；segments: [{ label, value, color?, title? }] */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  function el(name, attrs) {
    var node = document.createElementNS(NS, name);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }
  function title(text) {
    var t = document.createElementNS(NS, 'title');
    t.textContent = text;
    return t;
  }

  /* ---------------- 周期对比柱图 ---------------- */
  function barChart(container, items, opts) {
    opts = opts || {};
    var fmt = opts.fmt || function (v) { return String(v); };
    container.innerHTML = '';

    var W = 640, H = 240;
    var padL = 10, padR = 10, padT = 28, padB = 32;
    var iw = W - padL - padR, ih = H - padT - padB;

    var svg = el('svg', {
      viewBox: '0 0 ' + W + ' ' + H,
      'class': 'trend-svg',
      role: 'img',
      preserveAspectRatio: 'xMidYMid meet'
    });

    var values = items.map(function (it) { return Number(it.value) || 0; });
    var max = Math.max.apply(null, values.concat([0]));

    if (!(max > 0)) {
      var empty = el('text', { x: W / 2, y: H / 2, 'class': 'empty-text' });
      empty.textContent = opts.empty || '—';
      svg.appendChild(empty);
      container.appendChild(svg);
      return;
    }

    var TICKS = 4;
    for (var i = 0; i <= TICKS; i++) {
      var v = max * i / TICKS;
      var y = padT + ih - ih * i / TICKS;
      svg.appendChild(el('line', { x1: padL, y1: y, x2: W - padR, y2: y, 'class': 'grid-line' }));
      var tick = el('text', { x: padL + 2, y: y - 4, 'class': 'grid-tick' });
      tick.textContent = fmt(v);
      svg.appendChild(tick);
    }

    var n = items.length;
    var slot = iw / n;
    var bw = Math.min(64, slot * 0.42);

    items.forEach(function (it, idx) {
      var value = Number(it.value) || 0;
      var h = Math.max(2, ih * value / max);
      var x = padL + slot * idx + (slot - bw) / 2;
      var y = padT + ih - h;
      var cx = x + bw / 2;

      var rect = el('rect', {
        x: x, y: y, width: bw, height: h, rx: 5,
        'class': 'bar' + (it.emphasis ? ' bar-hi' : '')
      });
      rect.appendChild(title((it.label || '') + ' · ' + fmt(value)));
      svg.appendChild(rect);

      var val = el('text', { x: cx, y: y - 7, 'class': 'bar-val' });
      val.textContent = fmt(value);
      svg.appendChild(val);

      var label = el('text', { x: cx, y: padT + ih + 20, 'class': 'bar-label' });
      label.textContent = it.label;
      svg.appendChild(label);
    });

    container.appendChild(svg);
  }

  /* ---------------- 占比环形图 ---------------- */
  function donut(container, segments, opts) {
    opts = opts || {};
    container.innerHTML = '';

    var SIZE = 168, R = 66, CX = SIZE / 2, CY = SIZE / 2;
    var C = 2 * Math.PI * R;
    var total = segments.reduce(function (s, x) { return s + Math.max(0, Number(x.value) || 0); }, 0);

    var svg = el('svg', { viewBox: '0 0 ' + SIZE + ' ' + SIZE, 'class': 'donut-svg', role: 'img' });

    if (!(total > 0)) {
      var empty = el('text', { x: CX, y: CY, 'class': 'empty-text' });
      empty.textContent = opts.empty || '—';
      svg.appendChild(empty);
      container.appendChild(svg);
      return;
    }

    var g = el('g', { transform: 'rotate(-90 ' + CX + ' ' + CY + ')' });
    var offset = 0;
    segments.forEach(function (seg) {
      var value = Math.max(0, Number(seg.value) || 0);
      if (value <= 0) return;
      var len = value / total * C;
      var c = el('circle', {
        cx: CX, cy: CY, r: R,
        'class': 'donut-seg',
        'stroke-dasharray': Math.max(0, len - 1) + ' ' + (C - len + 1),
        'stroke-dashoffset': -offset
      });
      c.style.stroke = seg.color;
      c.appendChild(title(seg.title || seg.label));
      g.appendChild(c);
      offset += len;
    });
    svg.appendChild(g);

    var num = el('text', { x: CX, y: CY - 1, 'class': 'donut-center-num' });
    num.textContent = opts.centerValue != null ? opts.centerValue : '';
    svg.appendChild(num);
    var label = el('text', { x: CX, y: CY + 15, 'class': 'donut-center-label' });
    label.textContent = opts.centerLabel || '';
    svg.appendChild(label);

    container.appendChild(svg);
  }

  window.dashCharts = { barChart: barChart, donut: donut };
})();
