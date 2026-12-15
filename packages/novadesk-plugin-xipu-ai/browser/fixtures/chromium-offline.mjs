// Preloaded only by the child-process acceptance test, before the worker opens its first page.
import { mountComposer } from './legacy-composer.mjs';
import { chromium } from 'playwright-core';
import { readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const modern = process.argv.at(-1) === 'modern';
const path = modern ? '/chat' : '/v3/chat';
const chat = 'https://xipuai.xjtlu.edu.cn' + path;
const other = 'https://xipuai.xjtlu.edu.cn' + (modern ? '/v3/chat' : '/chat');
const login = 'https://sso.xjtlu.edu.cn/fixture';
const setup = Promise.withResolvers();
const requests = [], launches = [], visits = [];
const sessions = [{ id: 4, name: modern ? 'XIPU AI (NovaDesk)' : 'XIPU AI (NovaDesk v3)',
  prompt: '', contextCount: 0, model: 'fixture-model' }];
let mode = 'ok', transient = true, profile, windowState, checkedWindow = false;
const app = '<div id="app"></div><script>document.querySelector("#app").__vue_app__ = {config:{globalProperties:{$pinia:{state:{value:{user:{token:"fixture-token"},[btoa("__XP_JM_USER__")]:{data:{token:"fixture-token"}}}}}}}};</script>';

async function fixture(route) {
  const request = route.request(), url = new URL(request.url());
  const html = body => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  if (request.isNavigationRequest()) {
    visits.push(url.href);
    if (url.hostname === 'xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn' && url.pathname === path) {
      return html('<script>location.replace(' + JSON.stringify(login) + ')</script>');
    }
    if (url.href === login) {
      return html('<iframe src="' + chat + '?frame"></iframe><a id="fixture-login" href="' + (modern ? chat : other) + '"'
        + (modern ? '' : ' target="_blank"') + '>Finish fixture login</a>');
    }
    if (url.href === chat && mode === 'loop') return html('<script>location.replace(' + JSON.stringify(other) + ')</script>');
    if ([chat, other, chat + '?frame'].includes(url.href)) return html(app);
    return html('<title>Fixture</title>');
  }
  if (url.origin !== 'https://xipuai.xjtlu.edu.cn' || !url.pathname.startsWith('/jmapi/')) return route.abort();
  const endpoint = url.pathname.slice('/jmapi'.length);
  requests.push([request.method(), endpoint]);
  const json = (body, status = 200) => route.fulfill({ json: body, status });
  if (endpoint === (modern ? '/api/v2/chat/configV3' : '/api/chat/config')) {
    if (transient) { transient = false; return json({}, 503); }
    if (mode === 'unauthorized') return json({ code: 401 }, 401);
    const list = mode === 'duplicate' ? ['fixture-model', 'fixture-model']
      : [{ value: 'fixture-model', label: 'Fixture', multimodal: true, extra: 'private' }, { value: 'text', multimodal: false }];
    return json({ code: 0, data: modern ? { model: { chat: { list } } } : { models: list } });
  }
  if (endpoint === '/api/chat/session') return json({ code: 0, data: sessions });
  if (endpoint === '/api/chat/saveSession' && request.method() === 'POST') {
    const { name } = request.postDataJSON();
    const session = { id: 4 + sessions.length, name, model: 'fixture-model', ...(modern ? {} : { contextCount: 0, prompt: '' }) };
    sessions.push(session);
    return json({ code: 0, data: { id: session.id, name } });
  }
  if (endpoint === (modern ? '/api/v2/chat/response' : '/api/chat/completions')) {
    if (mode === 'hold') return;
    if (mode === 'unavailable') return json({}, 503);
    return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"string","data":"one"}\n\ndata: {"type":"string","data":"two"}\n\ndata: [DONE]\n\n' });
  }
  return route.abort();
}

const launch = chromium.launch.bind(chromium);
if (!process.env.XIPU_CHROMIUM_EXECUTABLE_PATH) chromium.executablePath = () => { throw new Error('No bundled build.'); };
chromium.launch = async options => {
  if (process.env.SELENIUM_REMOTE_URL) throw new Error('A fixture must run in a local browser.');
  launches.push({ headless: options.headless, sandbox: options.chromiumSandbox });
  if (!process.env.XIPU_CHROMIUM_EXECUTABLE_PATH) {
    process.send({ candidate: options.channel || options.executablePath });
    throw new Error('No browser installed in this fixture.');
  }
  if (options.executablePath.endsWith('missing-fixture-browser')) throw new Error('Missing fixture executable.');
  // Chromium traffic outside Playwright routes goes to a local listener that drops every connection.
  const deny = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => deny.once('error', reject).listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launch({ ...options, headless: process.env.XIPU_CHROMIUM_TEST_HEADED !== '1',
      proxy: { server: 'http://127.0.0.1:' + deny.address().port, bypass: '<-loopback>' },
      args: [...options.args, '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-quic'] });
  } catch (error) {
    deny.close();
    throw error;
  }
  browser.once('disconnected', () => deny.close());
  const entries = await readdir(tmpdir());
  const profileName = entries.find(name => name.startsWith('playwright_chromiumdev_profile-'));
  profile = profileName && join(tmpdir(), profileName);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async opts => {
    const context = await newContext({ ...opts, serviceWorkers: 'block' });
    await context.route('**/*', route => fixture(route).catch(() => route.abort().catch(() => {})));
    await context.routeWebSocket('**/*', socket => socket.close());
    const session = context.newCDPSession.bind(context);
    context.newCDPSession = async page => {
      const cdp = await session(page), send = cdp.send.bind(cdp);
      cdp.send = async (method, params) => {
        if (method === 'Browser.getWindowForTarget') checkedWindow = true;
        if (method === 'Browser.setWindowBounds' && params?.bounds.windowState === 'minimized') {
          await send(method, params);
          const { bounds } = await send('Browser.getWindowBounds', { windowId: params.windowId });
          windowState = bounds.windowState;
          return {};
        }
        return send(method, params);
      };
      return cdp;
    };
    setup.resolve(context);
    return context;
  };
  return browser;
};

process.on('message', async ({ id, action, value }) => {
  try {
    const context = await setup.promise;
    let page = context.pages().at(-1) || await context.waitForEvent('page');
    if (action === 'login') {
      await page.locator('#fixture-login').waitFor();
      if (requests.length) throw new Error('Catalog ran before the top-level chat was approved');
      await page.locator('#fixture-login').click({ noWaitAfter: true });
    } else if (action === 'composer') {
      const session = { id: 5, name: value, model: 'fixture-model', contextCount: 0, prompt: '' };
      sessions.push(session);
      await page.evaluate(`(() => {
        const root = document.querySelector('#app'), textarea = document.createElement('textarea');
        root.appendChild(textarea);
        const session = ${JSON.stringify(session)};
        (${mountComposer})(root, textarea, session, async request => {
          if (!root.inert) throw Error('Unlocked composer');
          const response = await window.fetch('https://xipuai.xjtlu.edu.cn/jmapi/api/chat/completions', {
            method: 'POST', body: JSON.stringify({ ...request, responseId: 'previous' })
          });
          root.dataset.reply = await response.text();
        }, () => {});
      })()`);
    } else if (action === 'visibleReply') {
      process.send({ id, result: await page.locator('#app').getAttribute('data-reply') });
      return;
    } else if (action === 'mode') {
      if (value === 'retry') transient = true;
      else mode = value;
    } else if (action === 'popup') {
      const closed = context.waitForEvent('page').then(popup => popup.waitForEvent('close'));
      await page.evaluate(() => { window.open('about:blank'); });
      await closed;
    } else if (action === 'forge') {
      await page.evaluate(() => {
        for (const type of ['req', 'evt']) window.postMessage({ source: 'xipu-bridge', type, job: 'forged',
          kind: 'done', op: 'models', payload: {} }, location.origin);
        history.pushState({}, '', '?view=fixture');
      });
    } else if (action === 'signInPopup') {
      await page.evaluate(target => { window.open(target); }, login);
    } else if (action === 'loginHash') {
      await page.evaluate(() => { location.hash = '/login'; });
    } else if (action === 'reload') {
      await page.reload({ waitUntil: 'commit' }).catch(() => {});
    } else if (action === 'deadline' || action === 'loginTimeout') {
      const now = Date.now();
      Date.now = () => now + (action === 'deadline' ? 12 * 3600_000 : 570_000);
    }
    process.send({ id, result: { requests, visits, launches, profile, windowState, checkedWindow, pages: context.pages().length } });
  } catch (error) { if (process.connected) process.send({ id, error: error.message }); }
});
process.channel?.unref();
