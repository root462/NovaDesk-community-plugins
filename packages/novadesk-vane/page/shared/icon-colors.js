'use strict';
// Shared pixel sampling: bounded grid, alpha-weighted chromatic hue buckets.
// Neutral artwork deliberately returns null so the theme supplies the accent.
globalThis.vaneIconColors = (() => {
  const hex = /^#[0-9a-f]{6}$/i;
  function dominant({ data, width, height }) {
    const bins = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0, count: 0 }));
    const cols = Math.min(width, 48), rows = Math.min(height, 48);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = 4 * (Math.floor((y + .5) * height / rows) * width + Math.floor((x + .5) * width / cols));
      const [r, g, b, a] = data.subarray(i, i + 4);
      const max = Math.max(r, g, b), min = Math.min(r, g, b), spread = max - min;
      if (a < 64 || max < 24 || spread < 18) continue;
      const hue = max === r ? (g - b) / spread : max === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
      const bin = bins[Math.floor((hue + 6.125) * 4) % bins.length];
      const weight = a / 255 * Math.sqrt(spread / 255);
      bin.weight += weight; bin.count++;
      bin.r += weight * r; bin.g += weight * g; bin.b += weight * b;
    }
    let best = bins[0];
    for (const bin of bins) if (bin.weight > best.weight) best = bin;
    if (best.count < Math.max(1, Math.ceil(cols * rows * .004))) return null;
    return '#' + [best.r, best.g, best.b].map(v => Math.round(v / best.weight).toString(16).padStart(2, '0')).join('');
  }
  const pending = new Map();
  function fromSource(src, refresh = false) {
    if (!refresh && pending.has(src)) return pending.get(src);
    const promise = new Promise(resolve => {
      const img = new Image();
      if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      const timer = setTimeout(() => finish(null), 1800);
      function finish(color) {
        clearTimeout(timer); img.onload = img.onerror = null;
        img.removeAttribute('src'); resolve(color);
      }
      img.onerror = () => finish(null);
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.min(48, img.naturalWidth); canvas.height = Math.min(48, img.naturalHeight);
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const color = dominant(ctx.getImageData(0, 0, canvas.width, canvas.height));
          canvas.width = canvas.height = 0;
          finish(color);
        } catch { finish(null); }
      };
      img.src = src;
    });
    pending.set(src, promise);
    if (pending.size > 256) pending.delete(pending.keys().next().value);
    return promise;
  }
  const valid = color => typeof color === 'string' && hex.test(color);
  function builtin(file) {
    if (file.startsWith('data:image/svg+xml,')) return decodeURIComponent(file).match(/fill="(#[0-9a-f]{6})"/i)?.[1] || null;
    return globalThis.vaneBuiltinIconColors?.[file] ?? null;
  }
  function accent(color, light) {
    if (!valid(color)) return null;
    const target = light ? [24, 34, 53] : [255, 255, 255];
    const amount = light ? .24 : .32;
    return '#' + target.map((channel, index) => Math.round(parseInt(color.slice(1 + index * 2, 3 + index * 2), 16) * (1 - amount) + channel * amount).toString(16).padStart(2, '0')).join('');
  }
  return { dominant, fromSource, valid, builtin, accent };
})();
