import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import './chromium-offline.mjs';

const marker = process.env.XIPU_TEST_STALLED;
process.send = ({ error }) => {
  if (error) throw new Error(error);
  writeFileSync(marker + '.open', '');
};
process.emit('message', { action: process.env.XIPU_TEST_PRELOGIN === '1' ? 'snapshot' : 'login' });

function processGroup(pid) {
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
  return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
}

const launch = chromium.launch.bind(chromium);
chromium.launch = async options => {
  const browser = await launch(options);
  const cdp = await browser.newBrowserCDPSession();
  const close = browser.close.bind(browser);
  browser.close = async () => {
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    const pid = processInfo.find(entry => entry.type === 'browser').id;
    const args = readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0');
    const profile = args.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
    writeFileSync(marker, JSON.stringify({
      pid, profile, browserGroup: processGroup(pid), workerGroup: processGroup(process.pid),
      processes: processInfo.map(entry => entry.id)
    }));
    process.kill(pid, 'SIGSTOP');
    return close();
  };
  return browser;
};
