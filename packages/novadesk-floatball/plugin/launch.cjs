'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const { readSettings } = require('../lib/settings');
const owner = Number(process.argv[2]);
const config = path.join(os.homedir(), '.config', 'novadesk');
const root = path.resolve(__dirname, '..');
if (Number.isSafeInteger(owner) && owner > 0 && readSettings(config, owner)) {
  const exe = require('electron');
  if (readSettings(config, owner)) {
    const child = spawn(exe, [root, '--novadesk-owner=' + owner], {
      cwd: root, stdio: 'ignore', detached: true
    });
    child.unref();
  }
}
