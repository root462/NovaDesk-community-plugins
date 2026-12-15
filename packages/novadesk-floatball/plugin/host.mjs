import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const gateway = path.join(os.homedir(), '.config', 'novadesk', 'gateway.json');

export default {
  id: 'novadesk-floatball',
  async server() {
    if (process.platform !== 'win32') return {};
    // Only the gateway's long-lived host owns a desktop window. CLI probes also load plugins.
    function launch() {
      let owner;
      try { owner = JSON.parse(fs.readFileSync(gateway, 'utf8')); } catch { return false; }
      if (owner.pid !== process.ppid) return false;
      // Resolve the runtime in a separate Node process so first-run downloads don't block NovaDesk.
      const child = spawn('node', [path.join(root, 'plugin', 'launch.cjs'), String(owner.pid)], {
        cwd: root, stdio: 'ignore', windowsHide: true, detached: true
      });
      child.on('error', e => console.error('悬浮球启动失败', e.message));
      child.unref();
      return true;
    }
    if (!launch()) {
      let retries = 20;
      const timer = setInterval(() => {
        if (launch() || !--retries) clearInterval(timer);
      }, 500);
      timer.unref();
    }
    return {};
  }
};
