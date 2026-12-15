'use strict';
const fs = require('node:fs');
const path = require('node:path');

function readSettings(config, owner) {
  try {
    process.kill(owner, 0);
    const read = name => JSON.parse(fs.readFileSync(path.join(config, name), 'utf8'));
    if (read('gateway.json').pid !== owner) return null;
    const root = path.resolve(__dirname, '..').toLowerCase();
    const plugin = path.join(root, 'plugin');
    const entry = read('plugins.json').plugins.find(p =>
      typeof p.spec === 'string' && (
        [root, plugin].includes(path.resolve(p.spec).toLowerCase()) ||
        /^github:A11en4z\/novadesk-floatball(?:#.*)?$/i.test(p.spec)
      ));
    if (!entry || entry.off) return null;
    const { opacity, seconds, size, panelTransparency } = entry.options || {};
    return {
      panelTransparency: Number.isInteger(panelTransparency) && panelTransparency >= 0 && panelTransparency <= 95
        ? panelTransparency : 85,
      size: [48, 56, 64, 80].includes(size) ? size : 64,
      opacity: Number.isInteger(opacity) && opacity >= 40 && opacity <= 100 ? opacity / 100 : 1,
      pollMs: [30, 60, 120, 300].includes(seconds) ? seconds * 1000 : 60000
    };
  } catch {
    return null;
  }
}

module.exports = { readSettings };
