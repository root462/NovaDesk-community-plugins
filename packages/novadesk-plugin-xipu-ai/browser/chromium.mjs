import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { chromium } from 'playwright-core';

const gateway = 'xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn';
const hosts = [gateway, 'xipuai.xjtlu.edu.cn'];
const routes = { v3: '/v3/chat', modern: '/chat' };
const expiredMessage = 'School sign-in expired. Sign in to XIPU AI again.';
const maxRequest = 24 * 1024 * 1024;
const lifetime = 12 * 3600_000;

function schoolURL(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
}

function isLogin(url) {
  if (!url) return false;
  if (['uim.xjtlu.edu.cn', 'sso.xjtlu.edu.cn'].includes(url.hostname)) return true;
  if (!url.hostname.endsWith('.xjtlu.edu.cn')) return false;
  const loginHash = /^#!?\/login(?:[/?]|$)/i.test(url.hash);
  return /^\/por\/login(?:_psw)?\.csp$/i.test(url.pathname)
    || (/^\/portal(?:\/index\.html|\/)?$/i.test(url.pathname) && loginHash)
    || (hosts.includes(url.hostname) && (loginHash || /^\/(?:v3\/)?(?:login|logout)\/?$/i.test(url.pathname)));
}

function chatOrigin(value, path) {
  const url = schoolURL(value);
  return url && hosts.includes(url.hostname) && [path, path + '/'].includes(url.pathname) && !isLogin(url) ? url.origin : null;
}

async function launchBrowser() {
  // Playwright otherwise redirects chromium.launch() to the configured remote Selenium host.
  delete process.env.SELENIUM_REMOTE_URL;
  const options = { headless: false, chromiumSandbox: true, args: ['--enable-automation'],
    handleSIGTERM: false, handleSIGINT: false, handleSIGHUP: false };
  const explicit = process.env.XIPU_CHROMIUM_EXECUTABLE_PATH;
  if (explicit) {
    if (!isAbsolute(explicit)) throw new Error('XIPU_CHROMIUM_EXECUTABLE_PATH must be an absolute path.');
    try { return await chromium.launch({ ...options, executablePath: explicit }); }
    catch { throw new Error('Could not launch the browser at XIPU_CHROMIUM_EXECUTABLE_PATH.'); }
  }
  const candidates = [{ channel: 'chrome' }, { channel: 'msedge' }];
  const system = process.platform === 'win32'
    ? [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
      .map(root => join(root, 'Chromium', 'Application', 'chrome.exe'))
    : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'];
  try { system.push(chromium.executablePath()); } catch { /* Playwright has no bundled build for this platform. */ }
  for (const executablePath of system) {
    if (existsSync(executablePath)) candidates.push({ executablePath });
  }
  for (const candidate of candidates) {
    try { return await chromium.launch({ ...options, ...candidate }); } catch { /* Try the next installed browser. */ }
  }
  throw new Error('Could not launch Chrome, Edge or Chromium. Install a browser or set XIPU_CHROMIUM_EXECUTABLE_PATH.');
}

// Evaluated only on a handle belonging to the main document that passed the catalog check.
function inChat(doc, { origin, path }) {
  const url = new URL(location.href);
  return doc === document && window === window.top && location.origin === origin
    && !url.username && !url.password && (location.pathname === path || location.pathname === path + '/')
    && !/^#!?\/login(?:[/?]|$)/i.test(location.hash);
}

// The returned handle is private to Playwright. Page scripts and child frames receive no binding.
function startJob(install, command, legacyWeb) {
  let queue = [], wake;
  const dispatch = install({ legacyWeb, emit(event) {
    if (event.job !== command.job) return;
    queue.push(event);
    wake?.();
  } });
  dispatch(command);
  return {
    cancel() { dispatch({ type: 'cancel', job: command.job }); },
    async next() {
      if (!queue.length) await new Promise(resolve => { wake = resolve; });
      wake = undefined;
      const batch = queue;
      queue = [];
      return batch;
    }
  };
}

function catalogModels(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const seen = new Set(), models = [];
  for (const row of rows) {
    if (![row?.id, row?.name].every(value => typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f]/.test(value))
        || seen.has(row.id)) return null;
    seen.add(row.id);
    models.push({ id: row.id, name: row.name, ...(row.multimodal === true ? { multimodal: true } : {}) });
  }
  return Buffer.byteLength(JSON.stringify({ ready: true, models })) < 1024 * 1024 ? models : null;
}

function readCommands(input, receive, stop) {
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  let parts = [], length = 0;
  input.on('data', chunk => {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const part = chunk.subarray(start, newline < 0 ? chunk.length : newline);
      length += part.length;
      if (length > maxRequest) return stop('Parent request exceeded the size limit.');
      parts.push(part);
      if (newline < 0) return;
      let command;
      try { command = JSON.parse(utf8.decode(Buffer.concat(parts, length))); }
      catch { return stop('Invalid parent request.'); }
      parts = [];
      length = 0;
      receive(command);
      start = newline + 1;
    }
  });
  input.on('end', () => stop(length ? 'Incomplete parent request.' : 'Parent disconnected.'));
  input.on('error', () => stop('Parent disconnected.'));
}

async function minimize(page) {
  let session;
  try {
    session = await page.context().newCDPSession(page);
    const { windowId } = await session.send('Browser.getWindowForTarget');
    await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
  } catch { /* Some Linux window managers do not implement window state changes. */ }
  finally { await session?.detach().catch(() => {}); }
}

async function serve(frontend) {
  const path = routes[frontend];
  const otherPath = frontend === 'modern' ? routes.v3 : routes.modern;
  const [catalog, factory] = await Promise.all(['../catalog.js', './page.js'].map(file => readFile(new URL(file, import.meta.url), 'utf8')));
  const showLegacy = frontend === 'v3' && process.env.XIPU_LEGACY_WEB_SESSION === '1';
  const legacyWeb = showLegacy ? await readFile(new URL('./legacy-web.js', import.meta.url), 'utf8') : 'null';
  const probe = new Function('doc', 'route', `return (${inChat})(doc, route) ? (${catalog})() : null`);
  const start = new Function('doc', 'args', `return (${inChat})(doc, args.route) ? (${startJob})((${factory}), args.command, (${legacyWeb})) : null`);
  const end = Promise.withResolvers();
  const wallStart = Date.now(), monotonicStart = performance.now();
  const age = () => Math.max(Date.now() - wallStart, performance.now() - monotonicStart);
  let browser, context, ready, active, pending, poll, finished = false;
  const probing = new Set(), redirected = new WeakSet(), seen = new Set();
  const write = frame => process.stdout.write(JSON.stringify(frame) + '\n');
  const event = evt => write({ type: 'evt', evt });
  function jobError(job, message, code) {
    event({ job, kind: 'error', code, message, stage: code === 'school_auth_required' ? 'authentication' : 'connection' });
  }
  function stop(message, { expired = false, code } = {}) {
    if (finished) return;
    finished = true;
    for (const current of [active, pending]) {
      if (current) jobError(current.job, message, expired ? 'school_auth_required' : 'school_tab_disconnected');
    }
    write(expired && ready ? { expired: true } : { error: message, ...(code ? { code } : {}), ...(expired ? { expired: true } : {}) });
    end.resolve();
  }
  const expire = () => stop(expiredMessage, { expired: true });
  function usable() {
    if (finished || !ready) return false;
    const url = ready.page.url();
    if (age() >= lifetime || isLogin(schoolURL(url))) expire();
    else if (chatOrigin(url, path) !== ready.origin) stop('The signed-in page left chat.');
    return !finished;
  }
  function cancel(run) {
    run.handle.evaluate(handle => handle.cancel()).catch(() => {
      if (!finished && active === run) stop('The school worker disconnected during cancellation.');
    });
  }
  async function dispatch(command) {
    const run = active = { job: command.job, cancelling: false };
    try {
      run.handle = await ready.doc.evaluateHandle(start, { route: { origin: ready.origin, path }, command });
      if (!usable()) return;
      if (run.cancelling) cancel(run);
      while (active === run && usable()) {
        const batch = await run.handle.evaluate(handle => handle.next());
        if (!usable() || active !== run) return;
        for (const item of batch) {
          if (item?.job !== run.job || !['result', 'event', 'lifecycle', 'done', 'error'].includes(item.kind)) continue;
          const fields = ['kind', 'job', 'result', 'event', 'message', 'code', 'stage', 'http_status', 'school_code', 'attachment_index'];
          const writable = event(Object.fromEntries(fields.filter(key => Object.hasOwn(item, key)).map(key => [key, item[key]])));
          if (item.kind === 'done' || item.kind === 'error') {
            active = undefined;
            if (item.code === 'school_auth_required') expire();
            else if (pending) {
              const next = pending;
              pending = undefined;
              void dispatch(next);
            }
            return;
          }
          if (!writable) await once(process.stdout, 'drain');
          if (!usable()) return;
        }
      }
    } catch {
      if (!finished && active === run && usable()) stop('The signed-in chat document disconnected during the request.');
    } finally {
      await run.handle?.dispose().catch(() => {});
    }
  }
  function receive(command) {
    if (finished) return;
    const job = command?.job;
    if (typeof job !== 'string' || !job || Buffer.byteLength(job) > 128) return stop('Invalid parent request.');
    if (command.type === 'cancel') {
      if (pending?.job === job) {
        pending = undefined;
        event({ kind: 'done', job, message: 'The school request was cancelled.' });
      } else if (active?.job === job && !active.cancelling) {
        active.cancelling = true;
        if (active.handle) cancel(active);
      }
      return;
    }
    if (command.type !== 'req' || !['models', 'chat'].includes(command.op) || !command.payload
        || typeof command.payload !== 'object' || Array.isArray(command.payload)) return jobError(job, 'Invalid school request.', 'native_request_invalid');
    if (!ready) return jobError(job, 'School sign-in is still in progress.', 'tab_unavailable');
    if (!usable()) return;
    if (seen.has(job)) return stop('Duplicate school job identifier.');
    seen.add(job);
    const request = { type: 'req', job, op: command.op, payload: command.payload };
    if (!active) void dispatch(request);
    else if (active.cancelling && !pending) pending = request;
    else jobError(job, 'Another school request is active.', 'bridge_busy');
  }

  async function check(page) {
    if (finished || ready || probing.has(page)) return;
    const origin = chatOrigin(page.url(), path);
    const otherOrigin = chatOrigin(page.url(), otherPath);
    if (!origin && !otherOrigin) return;
    probing.add(page);
    let doc;
    try {
      if (otherOrigin) {
        if (await page.evaluate(() => document.readyState === 'loading') || finished || ready
            || chatOrigin(page.url(), otherPath) !== otherOrigin) return;
        if (redirected.has(page)) return stop('The school did not open the selected XIPU AI frontend.');
        redirected.add(page);
        await page.goto(otherOrigin + path, { waitUntil: 'commit' });
        return;
      }
      doc = await page.evaluateHandle(() => document);
      const result = await doc.evaluate(probe, { origin, path });
      if (finished || ready || !result || page.isClosed() || chatOrigin(page.url(), path) !== origin) return;
      if (!await doc.evaluate(inChat, { origin, path }) || finished || ready) return;
      if (result.expired) return expire();
      const models = catalogModels(result.models);
      if (!models) return stop(result.error || 'The school returned an invalid model catalog.');
      ready = { page, doc, origin };
      clearInterval(poll);
      for (const other of context.pages()) if (other !== page) void other.close().catch(() => {});
      if (showLegacy) await page.bringToFront().catch(() => stop('Could not show the legacy chat page.'));
      else await minimize(page);
      if (usable()) write({ ready: true, models });
    } catch {
      // A redirect can replace the document during its probe. A stable document's failed GET is final.
      if (doc && !page.isClosed() && await doc.evaluate(inChat, { origin, path }).catch(() => false) && !finished && !ready) {
        stop('The catalog could not be read in the school page.');
      }
    } finally {
      probing.delete(page);
      if (doc && ready?.doc !== doc) await doc.dispose().catch(() => {});
    }
  }
  function observe(page) {
    if (ready) {
      void page.close().catch(() => {});
      return;
    }
    page.on('popup', popup => {
      if (ready?.page === page && isLogin(schoolURL(popup.url()))) expire();
    });
    page.on('framenavigated', frame => {
      if (frame !== page.mainFrame() || finished) return;
      if (!ready) return void check(page);
      if (ready.page !== page || !usable()) return;
      // A same-document history update keeps the handle. A reload invalidates it.
      ready.doc.evaluate(doc => doc === document).then(same => {
        if (!same) stop('The signed-in chat document was replaced.');
      }).catch(() => stop('The signed-in chat document was replaced.'));
    });
    page.on('response', response => {
      if (ready?.page === page && response.status() === 401 && response.request().isNavigationRequest()
          && response.frame() === page.mainFrame() && chatOrigin(response.url(), path)) expire();
    });
    page.on('close', () => {
      if (ready?.page === page || !context.pages().length) stop('School window closed.');
    });
    page.on('crash', () => {
      if (!ready || ready.page === page) stop('The school browser page stopped.');
    });
    void check(page);
  }

  // Wall time also advances while the OS is suspended. This check performs no browser I/O.
  const clock = setInterval(() => {
    if (!ready && age() >= 570_000) stop('School sign-in timed out.', { code: 'login_timeout' });
    else if (age() >= lifetime) expire();
  }, 1000);
  const terminate = () => stop('School worker stopped.');
  process.once('SIGTERM', terminate);
  process.once('SIGINT', terminate);
  process.once('SIGHUP', terminate);
  process.stdout.on('error', terminate);
  readCommands(process.stdin, receive, stop);
  try {
    browser = await launchBrowser();
    if (finished) return;
    browser.on('disconnected', () => stop('School browser disconnected.'));
    context = await browser.newContext({ viewport: null, acceptDownloads: false });
    if (finished) return;
    context.on('page', observe);
    const page = await context.newPage();
    if (finished) return;
    poll = setInterval(() => { for (const tab of context.pages()) void check(tab); }, 750);
    page.goto('https://' + gateway + path, { waitUntil: 'commit' }).catch(error => {
      if (!ready && !page.isClosed() && !/ERR_ABORTED|interrupted by another navigation/i.test(error.message)) stop('Could not open the school entry page.');
    });
    await end.promise;
  } catch (error) {
    if (browser) stop('Could not open the private school browser.');
    else stop(error.message, { code: 'browser_unavailable' });
  } finally {
    clearInterval(poll);
    clearInterval(clock);
    process.stdin.destroy();
    await browser?.close().catch(() => {});
    process.removeListener('SIGTERM', terminate);
    process.removeListener('SIGINT', terminate);
    process.removeListener('SIGHUP', terminate);
  }
}

const [mode, id, frontend, ...extra] = process.argv.slice(2);
if (mode !== 'serve' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) || !Object.hasOwn(routes, frontend) || extra.length) {
  process.stdout.write('{"error":"Expected serve <uuid> v3|modern."}\n');
  process.exitCode = 2;
} else {
  try { await serve(frontend); }
  catch { process.stdout.write('{"error":"Could not load the school browser worker."}\n'); process.exitCode = 1; }
}
