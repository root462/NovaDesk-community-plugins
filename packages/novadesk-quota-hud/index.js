import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startBackground } from './server/background.mjs';
import { defaultPort } from './server/service.mjs';
import { novadeskDir } from './server/paths.mjs';
import { matchesSpec } from './server/lifecycle.mjs';

// The port this plugin's page is served on: the user's `port` option, else the
// package default. A host that serves no pages (a CLI command such as
// `novadesk plugin update`) is handed a free port instead; starting a second
// service there would fight the app's window and rewrite its launcher.
function pagePort() {
  try {
    const list = JSON.parse(readFileSync(join(novadeskDir(), 'plugins.json'), 'utf8'));
    const mine = (list.plugins || []).find(entry => matchesSpec(entry?.spec));
    // A spec this copy cannot resolve (an unusual install form) tells us
    // nothing: return null so an app host is never mistaken for a command.
    if (!mine) return null;
    const configured = Number(mine.options?.port);
    if (Number.isInteger(configured) && configured > 0 && configured < 65536) return configured;
    return defaultPort;
  } catch { return null; }
}

export default {
  id: 'quota-hud',
  server(_input, options = {}) {
    const port = Number(options?.port);
    const configured = pagePort();
    if (Number.isInteger(port) && port > 0 && configured !== null && port !== configured) {
      // A command's host: nothing to serve for the page, nothing to start.
      return {};
    }
    startBackground(options || {});
    return {};
  },
};
