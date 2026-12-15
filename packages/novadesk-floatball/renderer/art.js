'use strict';
const vectors = {
  quota: 'M21 12A9 9 0 1 1 12 3v9z M15 2.8A9 9 0 0 1 21.2 9H15z',
  usage: 'M4 19v-7m5 7V5m5 14v-9m5 9V2',
  route:
    'M4 7a2.5 2.5 0 1 0 0-.1M20 5a2.5 2.5 0 1 0 0-.1M20 19a2.5 2.5 0 1 0 0-.1M6.5 7c6 0 4-2 11-2M6.5 7c6 0 4 12 11 12',
  sync: 'M20 10a8 8 0 1 0-2 7M20 4v6h-6',
  close: 'M6 6l12 12M18 6 6 18',
  open: 'M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6M13 3h8v8m0-8L10 14',
  next: 'M9 6l6 6-6 6',
  flip: 'M4 8h15l-4-4m5 12H5l4 4',
  play: 'M6 4v16l13-8z',
  pause: 'M8 5v14m8-14v14',
  back: 'M20 12H4m7-7-7 7 7 7',
  check: 'M5 12l4 4 10-10',
};
const icon = (key, n = 16) =>
  '<svg viewBox="0 0 24 24" width="' +
  n +
  '" height="' +
  n +
  '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  vectors[key] +
  '"/></svg>';

let serial = 0;
function brand(name) {
  const key = String(name).toLowerCase();
  const map = [
    [/cursor/, 'cursor'],
    [/deepseek/, 'deepseek-color'],
    [/opencode/, 'opencode'],
    [/codex/, 'codex-color'],
    [/openai|chatgpt|gpt/, 'openai'],
    [/claude|anthropic/, 'claude-color'],
    [/gemini|google/, 'gemini-color'],
    [/minimax/, 'minimax-color'],
  ];
  const file = map.find(([rule]) => rule.test(key))?.[1];
  const img = document.createElement(file ? 'img' : 'span');
  img.className = 'logo' + (file && !file.endsWith('-color') ? ' mono' : '');
  if (file) {
    img.src = 'icons/' + file + '.svg';
    img.alt = '';
  } else img.textContent = String(name).slice(0, 1).toUpperCase();
  return img;
}
function chart(a) {
  const id = 'grad' + serial++,
    m = Math.max(1, ...a),
    pts = a.map((v, i) => [(i * 318) / Math.max(1, a.length - 1), 88 - (v * 80) / m]);
  let d = 'M' + pts[0];
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i],
      [u, v] = pts[i - 1];
    d += ' C' + [(u + x) / 2, v, (u + x) / 2, y, x, y];
  }
  return `<svg class="chart" viewBox="0 0 318 93" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".29"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>${[8, 35, 62, 89].map((y) => '<path d="M0 ' + y + 'H318" stroke="var(--line)" stroke-dasharray="3 3"/>').join('')}
 ${document.body.dataset.i === '1' ? pts.map(([x, y], i) => '<rect x="' + (x * 0.957 + 1) + '" y="' + y + '" width="' + (282 / a.length) * 0.81 + '" height="' + (90 - y) + '" rx="3" fill="' + (i === a.indexOf(m) ? 'var(--accent)' : 'color-mix(in srgb, var(--accent) 48%, transparent)') + '"><title>' + Number(a[i]) + '</title></rect>').join('') : `<path d="${d}V90H0Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="var(--accent)" stroke-linecap="round" stroke-width="2.4"/><circle cx="${pts[a.indexOf(m)][0]}" cy="8" r="4.5" fill="var(--accent)" stroke="var(--back)" stroke-width="2"/>`}</svg>`;
}
