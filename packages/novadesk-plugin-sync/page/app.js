import { resolveAction } from './plan-actions.js';
const $ = (id) => document.getElementById(id);
const text = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const nonce = document.querySelector('meta[name="control"]').content;
const panel = $('panel');
let state, preview, draft;
async function request(action, input) {
  let response, result;
  try {
    response = await fetch('api/' + action, {
      method: 'POST', signal: AbortSignal.timeout(120_000),
      headers: { 'Content-Type': 'application/json', 'X-Sync-Control': nonce },
      body: JSON.stringify(input),
    });
    result = await response.json();
  } catch (cause) {
    const detail = response ? `（本机 HTTP ${response.status}）` : '';
    throw Object.assign(Error(`未收到本机插件服务的完整响应${detail}。`),
      { uncertain: action === 'apply', interrupted: true, cause });
  }
  if (!response.ok) throw Object.assign(Error(result.error || `本机 HTTP ${response.status}`), {
    uncertain: !!result.uncertain, syncState: result.syncState,
    expired: response.status === 403 && result.code === 'page-expired',
    starting: response.status === 503 && result.code === 'starting',
  });
  return result;
}
// Retry status reads during handoff. Never replay a mutation on a lost response.
async function call(action, input = {}) {
  try { return await request(action, input); }
  catch (error) {
    if (!['status', 'preview', 'refresh'].includes(action) || (!error.starting && !error.interrupted)) throw error;
    for (const delay of [250, 500, 1000]) {
      await new Promise(resolve => setTimeout(resolve, delay));
      try {
        const current = await request('status', {});
        if (action === 'status') return current;
        break;
      } catch (probe) {
        if (!probe.starting && !probe.interrupted) throw probe;
      }
    }
    throw error;
  }
}

// Only a navigation intent travels across documents. No form values or plan IDs.
let resume = new URL(location.href).searchParams.get('syncResume');
function reopen(intent) {
  const url = new URL(location.href);
  url.searchParams.set('syncResume', intent);
  if (url.href === location.href) location.reload();
  else location.replace(url.href);
}
function recoveryAction(area, message, label, perform) {
  inlineError(area, message);
  const retry = document.createElement('button');
  retry.className = 'vane-button';
  retry.type = 'button';
  retry.textContent = label;
  retry.onclick = async () => {
    if (operating || retry.disabled) return;
    operating = true;
    const release = beginButtonActivity(retry, '正在读取', document);
    try { await perform(); } finally { release(); operating = false; }
  };
  area.append(' ', retry);
}
function handleExpiry(error, area, intent = 'home') {
  if (!error.expired) return false;
  clearTimeout(scheduleRefresh);
  if (!panel.open && !resume) {
    reopen(intent);
    return true;
  }
  const target = area || $('syncError');
  const hint = panel.open ? '重新打开会放弃当前未保存的内容。' : '页面需要重新连接。';
  recoveryAction(target, hint, '重新打开', () => reopen('home'));
  notify('页面连接已失效，请重新打开 Plugin Sync。', 'info');
  return true;
}
let feedbackId = 0;
function clearNotice() {
  feedbackId++;
  uiNotifications.dismiss();
}
const notify = (value, tone = 'success') => uiNotifications.show(panel.open ? panel : $('product'), value, { tone });
function inlineError(area, value) {
  if (!area) return;
  area.textContent = value;
  area.classList.toggle('ui-notification-inline', !!value);
}
function run(fn, area = () => $('dialogMessage')) {
  return async (e) => {
    try {
      await fn(e);
    } catch (err) {
      if (!handleExpiry(err, area())) inlineError(area(), err.message);
    }
  };
}
let operating = false;
function operation(label, perform, feedback) {
  return async (event) => {
    if (operating) return;
    const button = event.currentTarget;
    const form = button.closest('form');
    if (form && event.currentTarget.id !== 'disconnect' && !form.reportValidity()) return;
    clearNotice();
    operating = true;
    const end = beginButtonActivity(button, label, document);
    inlineError($(feedback), '');
    try {
      await perform(event);
    } catch (error) {
      if (!handleExpiry(error, $(feedback))) inlineError($(feedback), `${label.replace(/^正在/, '')}失败。${error.message}`);
    } finally {
      end();
      operating = false;
    }
  };
}
function bindOperation(id, label, perform, feedback = 'dialogMessage') {
  const control = $(id);
  reserveButtonActivity(control, label);
  control.onclick = operation(label, perform, feedback);
}
const options = (values, selected) =>
  Object.entries(values)
    .map(([k, v]) => `<option value="${text(k)}" ${k === selected ? 'selected' : ''}>${text(v)}</option>`)
    .join('');
const button = (label, attrs = '') =>
  `<button type="button" class="vane-button" ${attrs}>${text(label)}</button>`;
const icon = (label, name, attrs) =>
  `<button type="button" class="vane-button vane-button-icon" aria-label="${label}" title="${label}" ${attrs}><svg aria-hidden="true"><use href="#${name}"/></svg></button>`;
const fmt = (t) => (t ? new Date(t).toLocaleString() : '尚未同步');
function panelMode(mode, title = '', body = '') {
  clearNotice();
  const settings = mode === 'settings';
  if (panel.open && settings !== panel.hasAttribute('data-plugin-settings')) panel.close();
  for (const [attr, on] of [
    ['data-plugin-settings', settings],
    ['data-sync-edit', mode === 'edit'],
    ['data-sync-preview', mode === 'preview'],
  ])
    panel.toggleAttribute(attr, on);
  panel.classList.toggle('vane-import-sheet', mode === 'dialog');
  $('settingsHead').hidden = $('settingsBody').hidden = !settings;
  $('actionHead').hidden = $('content').hidden = settings;
  for (const el of [$('actionHead'), $('content')])
    el.classList.toggle('vane-settings-width', !settings && mode !== 'dialog');
  panel.setAttribute('aria-labelledby', settings ? 'settingsTitle' : 'dialogTitle');
  $('dialogTitle').textContent = title;
  if (!settings) {
    $('content').innerHTML = body;
    mountVaneSelects($('content'));
  }
  if (!panel.open) {
    if (settings) panel.show();
    else panel.showModal();
  }
}
function close() {
  if (operating) return;
  if (preview && panel.hasAttribute('data-sync-edit')) return run(returnToPreview)();
  panel.close();
}
panel.addEventListener('cancel', (e) => {
  if (operating) { e.preventDefault(); return; }
  if (preview && panel.hasAttribute('data-sync-edit')) {
    e.preventDefault();
    close();
  }
});
$('close').onclick = $('settingsBack').onclick = close;
const errArea = '<small role="status" id="dialogMessage"></small>';
function confirmAction(title, body, label, cb, success, feedback = 'syncError') {
  panelMode(
    'dialog',
    title,
    `${body}${errArea}<footer>${button('取消', 'id="dismiss"')}${button(label, 'id="confirm" data-tone="warn"')}</footer>`,
  );
  $('dismiss').onclick = close;
  $('dismiss').focus();
  bindOperation('confirm', '正在处理', async () => {
    await cb();
    panel.close();
    await refreshAfter(feedback, success);
  });
}
new IntersectionObserver(
  ([e]) => document.querySelector('.sync-controls').toggleAttribute('data-floating', !e.isIntersecting),
  { root: document.querySelector('.home-scroll') },
).observe(document.querySelector('.scroll-marker'));
new ResizeObserver(([e]) =>
  document
    .querySelector('.home-scroll')
    .style.setProperty('--pinned-controls-height', `${e.target.offsetHeight}px`),
).observe(document.querySelector('.sync-controls'));
const modes = { manual: '手动', receive: '自动接收', both: '自动双向' };
const ways = { auto: '按差异决定', push: '推送', pull: '拉取', skip: '跳过' };
let statusRequest = 0, pollFailures = 0, scheduleRefresh;
async function refresh() {
  const sequence = ++statusRequest;
  let next;
  try { next = await call('status'); }
  catch (error) { if (sequence !== statusRequest) return; throw error; }
  if (sequence !== statusRequest) return;
  pollFailures = 0;
  state = next;
  draw();
}
async function refreshAfter(feedback, success = '', tone = 'success') {
  const devices = feedback === 'deviceResult';
  try {
    await refresh();
    if (devices) settings('devices');
    inlineError($(feedback), '');
    if (success) notify(success, tone);
  } catch (error) {
    if (devices) settings('devices');
    const area = $(feedback);
    const result = success || '操作已完成';
    if (error.expired) {
      recoveryAction(area, `${result}，请重新打开以更新状态。`, '重新打开', () => reopen('home'));
      return;
    }
    recoveryAction(area, `${result}，状态刷新失败。`, '重新读取状态', () => refreshAfter(feedback, success, tone));
  }
}
async function pollStatus() {
  if (operating || panel.open) {
    scheduleRefresh = setTimeout(pollStatus, 1500);
    return;
  }
  const sequence = statusRequest + 1;
  try { await refresh(); }
  catch (error) {
    if (sequence !== statusRequest) return;
    if (error.expired && !operating && !panel.open) {
      handleExpiry(error, $('syncError'));
      return;
    }
    pollFailures++;
    drawRecent();
    scheduleRefresh = setTimeout(pollStatus, Math.min(60_000, 2000 * 2 ** Math.min(5, pollFailures - 1)));
  }
}
function drawRecent() {
  const { recent, check, last, pending } = state;
  const detail = $('syncDetails');
  const label = pending || check?.kind === 'review' ? ' · 待核对' : check?.kind === 'failed' ? ' · 检查失败' : '';
  detail.hidden = !recent && !check && !pending && !pollFailures;
  $('syncDetailsTitle').textContent = `最近同步详情${label}${pollFailures ? ' · 状态暂未更新' : ''}`;
  const summary = recent ? `<p>${text(fmt(recent.at))} · 推送 ${recent.pushed} 项 · 拉取 ${recent.pulled} 项 · 跳过 ${recent.skipped} 项差异${recent.skippedPlugins.length ? `、${recent.skippedPlugins.length} 个插件` : ''}</p>` :
    last ? `<p>最近同步于 ${text(fmt(last))}。</p>` : '';
  const providers = recent?.restoredProviders.length ? '<p>供应商配置已写入本机。若 NovaDesk 仍显示旧配置，请到「模型 → 供应商」点击右上角的刷新按钮。</p>' : '';
  const checkDetails = check ? `<p>自动检查 ${text(fmt(check.at))} · ${text(check.message || '已完成')}</p>` : '';
  const skipped = recent?.skippedPlugins.length ? skippedList(recent.skippedPlugins) : '';
  $('syncDetailsBody').innerHTML = summary + skipped + providers + checkDetails +
    (pollFailures ? '<p>暂时无法读取检查状态，稍后自动重试。</p>' : '') +
    (pending ? '<p>上次同步结果待核对，请点击「预览差异」核对记录。</p>' : '');
}
function draw() {
  clearTimeout(scheduleRefresh);
  if (state.nextCheck || state.checking)
    scheduleRefresh = setTimeout(
      pollStatus,
      state.checking ? 1000 : Math.max(1000, state.nextCheck - Date.now() + 500),
    );
  $('connectionState').textContent = state.connected ? '已连接' : '未连接';
  $('syncTimes').textContent =
    '最近同步：' + fmt(state.last) + (state.nextCheck ? ' · 下次检查：' + fmt(state.nextCheck) : '');
  $('scheduleControls').innerHTML =
    `<div class="vane-setting-row"><label for="mode">运行方式</label><select id="mode">${options(modes, state.schedule.mode)}</select></div>` +
    (state.schedule.mode === 'manual'
      ? ''
      : `<div class="vane-setting-row"><label for="minutes">检查间隔</label><select id="minutes">${options(Object.fromEntries([3, 15, 30, 60].map((n) => [n, n + ' 分钟'])), String(state.schedule.minutes))}</select></div>`);
  mountVaneSelects($('scheduleControls'));
  $('scheduleControls').onchange = run(async () => {
    inlineError($('syncError'), '');
    clearNotice();
    await call('schedule', {
      mode: $('mode').value,
      minutes: Number($('minutes')?.value || state.schedule.minutes),
    });
    await refreshAfter('syncError');
  }, () => $('syncError'));
  for (const id of ['preview', 'syncNow', 'restore']) $(id).disabled = !state.connected;
  $('undo').disabled = !state.undo;
  drawItems();
  drawRecent();
}
function locationRow(s, pkg, local) {
  const loc = s.location || '',
    usable = !!loc && !s.reason && s.mode !== '待绑定';
  const open =
    usable && local
      ? icon(
          s.kind === 'directory' ? '打开文件夹' : '打开所在文件夹',
          'i-open-folder',
          `data-open="${text(s.id)}" data-pkg="${text(pkg)}"`,
        )
      : '';
  return `<tr><td>${text(s.scope)}</td><th scope="row">${text(s.label || s.id)}</th><td>${text(s.mode)}</td><td><code>${text(loc).replace(/([/\\])/g, '$1<wbr>')}</code><small>${text(s.reason)}</small></td><td><span class="path-actions">${usable ? icon('复制路径', 'i-copy-path', `data-copy="${text(loc)}"`) : ''}${open}</span></td></tr>`;
}
const table = (sources, pkg, local) =>
  `<table class="path-table"><colgroup><col class="path-purpose"><col class="path-identifier"><col class="path-mode"><col><col class="path-tools"></colgroup><thead><tr>${['用途', '标识', '绑定类型', '位置', '操作'].map((s) => `<th>${s}</th>`).join('')}</tr></thead><tbody>${sources.map((s) => locationRow(s, pkg, local)).join('')}</tbody></table>`;
function others() {
  return Object.values(state.devices).filter((d) => d.id !== state.id);
}
function drawItems() {
  const filter = $('sourceFilter').value;
  const items = state.items.filter((i) => filter === 'all' || (i.manual ? 'manual' : 'auto') === filter);
  $('count').textContent = items.length + ' 项';
  $('rows').innerHTML =
    items
      .map((i) => {
        const id = text(i.package);
        const other = others()
          .map((dev) => {
            const reported = (dev.paths || [])
              .filter((s) => s.package === i.package)
              .map((s) => ({ ...i.sources.find((src) => src.id === s.id), reason: null, ...s }));
            return `<section><strong>${text(dev.name)}</strong><small>${text(dev.id)} · ${text(fmt(dev.reportedAt))}</small>${reported.length ? table(reported, id, false) : '<p>该设备尚未上报此项路径。</p>'}</section>`;
          })
          .join('');
        return `<section class="row preview-item sync-card"><header><div class="item-directory"><div class="item-heading"><strong>${text(i.name)}</strong><span class="item-source">${i.manual ? '手动添加' : '自动发现'}</span></div><p class="item-description">${text(i.scope)}</p>${i.unavailable ? `<small>${text(i.unavailable)}</small>` : ''}</div><div class="list-actions">${i.manual ? button('删除', `data-remove="${id}" data-tone="warn"`) : ''}${button('编辑', `data-edit="${id}"`)}</div></header><div class="card-paths"><details class="profile-sources"><summary>同步路径（${i.sources.length}）</summary>${table(i.sources, i.package, true)}</details><details class="device-mappings"><summary>查看其他设备路径</summary>${other || '<p>此同步目录尚未登记其他设备。</p>'}</details></div></section>`;
      })
      .join('') || '<p>当前筛选下没有同步项。</p>';
}
$('sourceFilter').onchange = drawItems;
bindOperation('refreshItems', '正在刷新', async () => {
  const next = await call('refresh');
  ++statusRequest;
  state = next;
  pollFailures = 0;
  draw();
  notify('同步内容已刷新');
}, 'listError');
$('custom').onclick = () => edit(null);
function edit(item, bindingPlan = null) {
  if (item?.adapter === 'snapshot-manifest') {
    settings('webdav');
    return;
  }
  const manual = !bindingPlan && (!item || item.manual);
  const group = item?.package || 'custom-' + crypto.randomUUID();
  panelMode(
    'edit',
    item ? '编辑同步内容' : '添加同步内容',
    `<form id="editor"><div class="fields"><label class="field">名称<input name="name" required ${manual ? '' : 'readonly'} value="${text(item?.name)}"></label><label class="field wide">同步内容描述<input name="scope" ${manual ? '' : 'readonly'} value="${text(item?.scope)}"></label></div><div id="pathFields"></div>${manual ? button('添加路径', 'id="morePath"') : ''}${errArea}<footer><button type="button" id="saveItem" class="vane-button" data-tone="primary">保存</button></footer></form>`,
  );
  const form = $('editor');
  function add(s = { id: 'p-' + crypto.randomUUID(), kind: 'directory' }) {
    const section = document.createElement('fieldset');
    section.dataset.id = s.id;
    section.innerHTML = `<legend>${text(s.scope || '路径')}</legend><div class="fields"><label class="field wide">本机位置<input name="location" placeholder="${text(s.automatic || '绝对路径')}" value="${text(s.override)}">${s.automatic ? `<small>自动识别 · ${text(s.automatic)}</small>` : ''}</label>${manual ? `<label class="field">路径标识<input name="label" required value="${text(s.label)}"></label><label class="field">路径描述<input name="purpose" value="${text(s.scope)}"></label><label class="field">类型<select name="kind">${options({ directory: '目录', file: '文件' }, s.kind)}</select></label>` : ''}</div>${manual ? button('移除路径', 'data-tone="warn"') : ''}`;
    $('pathFields').append(section);
    mountVaneSelects(section);
    if (manual) {
      section.querySelector('button[data-tone]').onclick = () => section.remove();
      let lastSuggestion = '';
      section.elements.location.oninput = () => {
        const label = section.elements.label;
        if (label.value && label.value !== lastSuggestion) return;
        const base = section.elements.location.value.split(/[\\/]/).filter(Boolean).pop() || '';
        const taken = [...form.querySelectorAll('[name=label]')]
          .filter((input) => input !== label)
          .map((input) => input.value);
        let suggestion = base;
        for (let n = 2; suggestion && taken.includes(suggestion); n++) suggestion = `${base}-${n}`;
        label.value = lastSuggestion = suggestion;
      };
    }
  }
  for (const src of item?.sources || []) add(src);
  if (!item) add();
  if (manual) $('morePath').onclick = () => add();
  form.oninput = () => inlineError($('dialogMessage'), '');
  bindOperation('saveItem', '正在保存', async () => {
    const bindings = {},
      sources = [];
    for (const field of form.querySelectorAll('fieldset')) {
      const id = field.dataset.id;
      bindings[id] = field.elements.location.value.trim();
      if (manual)
        sources.push({
          id,
          label: field.elements.label.value.trim(),
          scope: field.elements.purpose.value.trim(),
          kind: field.elements.kind.value,
        });
    }
    await call(manual ? 'custom_save' : 'path_set', {
      plan: bindingPlan,
      item: group,
      package: group,
      name: form.elements.name.value,
      scope: form.elements.scope.value,
      sources,
      bindings,
    });
    if (bindingPlan) {
      try { await returnToPreview(); }
      catch (error) {
        if (handleExpiry(error, $('dialogMessage'))) return;
        panelMode('dialog', '路径已保存', `<p>预览刷新失败。请重新读取差异后确认同步。</p>${errArea}<footer>${button('重新预览', 'id="recheck"')}</footer>`);
        bindOperation('recheck', '正在读取预览', () => returnToPreview());
      }
    } else {
      panel.close();
      await refreshAfter('listError', '同步内容已保存');
    }
  });
}
function settings(tab = 'webdav') {
  panelMode('settings');
  for (const t of $('settingsHead').querySelectorAll('[role=tab]')) {
    const id = t.id.slice(4);
    t.setAttribute('aria-selected', String(id === tab));
    $('page-' + id).hidden = id !== tab;
    t.tabIndex = id === tab ? 0 : -1;
    t.onclick = () => settings(id);
    t.onkeydown = (e) => {
      const tabs = [...t.parentNode.querySelectorAll('[role=tab]')];
      const index = tabs.indexOf(t);
      const next = {
        Home: 0,
        End: tabs.length - 1,
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
      }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      tabs[next].click();
      tabs[next].focus();
    };
  }
  $('deviceResult').textContent = '';
  for (const status of $('cliExamples').querySelectorAll('[role="status"]')) status.textContent = '';
  if (tab === 'webdav') {
    const f = $('davForm');
    f.elements.deviceId.value = state.id;
    f.elements.deviceName.value = state.name;
    f.elements.url.value = state.url;
    f.elements.user.value = state.account;
    f.elements.pass.value = f.elements.phrase.value = '';
    f.elements.phrase.required = !state.connected;
    $('saveDav').disabled = true;
    $('disconnect').disabled = !state.connected;
    $('davResult').textContent = '';
  }
  if (tab === 'devices') {
    $('currentDevice').innerHTML =
      `${text(state.name)} <code>${text(state.id)}</code> ${button('编辑', 'id="rename"')}`;
    $('rename').onclick = () => {
      settings('webdav');
      $('davForm').elements.deviceName.focus();
    };
    $('otherDevices').innerHTML =
      others()
        .map(
          (d) =>
            `<div class="vane-setting-row"><span>${text(d.name)}<small>${text(d.id)} · ${text(fmt(d.reportedAt))}</small></span>${button('移除', `data-device="${text(d.id)}" data-tone="warn"`)}</div>`,
        )
        .join('') || '<p>尚无其他设备。</p>';
  }
  if (tab === 'supported') supported();
}
async function copyCode(code, status, label) {
  if (!code) return;
  clearNotice();
  const id = feedbackId;
  status.textContent = '';
  try {
    await navigator.clipboard.writeText(code.textContent);
    if (id !== feedbackId || !code.isConnected) return;
    notify('已复制');
  } catch {
    if (id !== feedbackId || !code.isConnected) return;
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = `${label}已选中，可使用系统复制快捷键。`;
    try {
      if (document.execCommand('copy')) {
        status.textContent = '';
        notify('已复制');
      }
    } catch {
      /* Keep the text selected for manual copying. */
    }
  }
}
const cliExamples = [
  ['查询本机工具名', 'novadesk tools'],
  ['查看同步状态', 'novadesk tool novadesk-plugin-sync_status'],
  ['列出同步项和本机路径', 'novadesk tool novadesk-plugin-sync_items_list'],
  [
    '绑定本机路径',
    'novadesk tool novadesk-plugin-sync_path_set --item novadesk-vane --source config --path "<本机 config.json 的完整路径>"',
  ],
  ['预览差异并取得计划 ID', 'novadesk tool novadesk-plugin-sync_preview --item vane'],
  [
    '处理一条差异',
    `novadesk tool novadesk-plugin-sync_resolve --plan "<计划 ID>" --key '<差异 key>' --action pull`,
  ],
  ['应用已确认的计划', 'novadesk tool novadesk-plugin-sync_apply --plan "<计划 ID>"'],
];
const cliList = $('cliExamples');
cliList.innerHTML = cliExamples
  .map(
    ([name, cmd]) => `
  <div class="cli-entry">
    <div class="cli-label"><strong>${text(name)}</strong><small role="status"></small></div>
    <div class="cli-snippet"><pre><code>${text(cmd)}</code></pre>
      <button type="button" class="vane-button vane-button-icon" title="复制命令" aria-label="复制命令：${text(name)}"><svg aria-hidden="true"><use href="#i-copy-path"/></svg></button>
    </div>
  </div>`,
  )
  .join('');
cliList.onclick = async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const row = button.closest('.cli-entry');
  for (const message of cliList.querySelectorAll('[role="status"]')) message.textContent = '';
  await copyCode(row.querySelector('code'), row.querySelector('[role="status"]'), '命令');
};

function supported() {
  const term = $('supportedSearch').value.trim().toLowerCase();
  const list = state.catalog.filter((i) =>
    JSON.stringify([i.package, i.name, i.resources]).toLowerCase().includes(term),
  );
  $('supportedCount').textContent = `${list.length} 个插件`;
  $('supportedPlugins').innerHTML = list
    .map((plugin) => {
      const resources = plugin.resources
        .map(
          (resource) =>
            `<li>${resource.name === plugin.name ? '' : `<strong>${text(resource.name)}</strong> · `}${text(resource.scope)}${resource.requirement ? `<small>${text(resource.requirement)}</small>` : ''}${resource.verification ? `<small>${text(resource.verification)}</small>` : ''}</li>`,
        )
        .join('');
      const sources = plugin.sources
        .map((source) => {
          const path = source.location || [plugin.root.relative, source.file].filter(Boolean).join('/');
          return `<li><code>${text(path)}</code><small>${text(source.scope)}</small></li>`;
        })
        .join('');
      return `<div class="supported-plugin"><details><summary>${text(plugin.name)}</summary>${plugin.name !== plugin.package ? `<small>${text(plugin.package)}</small>` : ''}<small>首次支持日期 · <time datetime="${plugin.supportedSince}">${plugin.supportedSince}</time></small>${plugin.minimumVersion ? `<p>同步所需版本 ${text(plugin.minimumVersion)} 及以上</p>` : ''}<ul>${resources}</ul><h4>预设同步内容</h4><ul>${sources}</ul><h4>恢复方式</h4><p>${text(plugin.restore)}</p><small>排除范围 · ${text(plugin.excludes.join('、'))}</small></details><a href="${text(plugin.projectUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${text(plugin.name)} 项目主页">项目主页</a></div>`;
    })
    .join('');
}
$('supportedSearch').oninput = supported;
$('connection').onclick = () => settings();
function config() {
  const f = $('davForm').elements;
  return {
    name: f.deviceName.value,
    url: f.url.value.trim(),
    account: f.user.value,
    password: f.pass.value,
    phrase: f.phrase.value,
  };
}
$('davForm').oninput = () => {
  clearNotice();
  $('davResult').textContent = '';
  $('saveDav').disabled = true;
};
bindOperation('testDav', '正在测试连接', async () => {
  $('saveDav').disabled = true;
  $('davResult').textContent = '';
  const input = config();
  const { writeMode } = await call('test', input);
  if (JSON.stringify(input) !== JSON.stringify(config())) return;
  $('saveDav').disabled = false;
  notify(writeMode === 'lock' ? '连接通过，使用 WebDAV 独占锁保护写入。' : '连接通过，使用强 ETag 保护写入。');
}, 'davResult');
bindOperation('saveDav', '正在保存连接', async () => {
  const input = config();
  const rename = state.connected && state.name !== input.name.trim() && state.url === input.url && state.account === input.account;
  await call('connect', input);
  $('saveDav').disabled = true;
  $('disconnect').disabled = false;
  $('davForm').elements.pass.value = $('davForm').elements.phrase.value = '';
  $('davForm').elements.phrase.required = false;
  await refreshAfter('davResult', rename ? '设备名称已更新' : '已连接并登记本机');
}, 'davResult');
bindOperation('disconnect', '正在断开连接', async () => {
  await call('disconnect');
  $('saveDav').disabled = $('disconnect').disabled = true;
  $('davForm').elements.phrase.required = true;
  await refreshAfter('davResult', '已断开 WebDAV 连接');
}, 'davResult');
$('undo').onclick = () =>
  confirmAction(
    '还原同步前配置',
    '<p>将还原最近一次拉取涉及的本机文件和配置字段。远端快照保留。</p>',
    '还原本机副本',
    () => call('undo'),
    '已还原本机配置',
  );
async function startPreview(restore = false) {
  try {
    preview = await call('preview', { restore });
  } catch (error) {
    if (handleExpiry(error, $('syncError'), restore ? 'restore' : 'preview')) return;
    inlineError($('syncError'), error.uncertain
      ? `${error.message} 可再次点击当前入口核对结果。`
      : `预览读取失败。本次尚未提交同步。${error.message} 处理后可原位重试。`);
    return;
  }
  draft = structuredClone(preview.rules);
  renderPreview();
}
async function returnToPreview(reason) {
  const recheck = reason === 'recheck';
  const next = await call('preview', { restore: preview.restore, ...(recheck && { previousPlan: preview.id }) });
  const valid = new Set(next.items.filter(i => !i.unavailable).flatMap(i => i.resources.map(r => r.id)));
  next.rules.selected = draft.selected.filter((id) => valid.has(id));
  for (const id of [...valid, '@gemini'])
    if (draft.directions[id]) next.rules.directions[id] = draft.directions[id];
  if (reason) next.rules.files = {};
  else for (const r of next.rows) if (draft.files[r.key]) next.rules.files[r.key] = draft.files[r.key];
  preview = next;
  draft = structuredClone(next.rules);
  const note = recheck
    ? `${next.previousApplied ? '已确认上次同步写入。' : '同步记录未能确认上次写入。'} 请检查当前差异和逐文件选择。`
    : reason ? '已更新差异，请重新检查逐文件选择。' : '';
  renderPreview(note);
  if (recheck) await refreshAfter('dialogMessage');
}
function showPreviewRecovery(error) {
  const recheck = error.uncertain;
  panelMode('dialog', recheck ? '同步结果待核对' : '同步预览已失效',
    `<p>${text(error.message)}</p><p>${recheck ? '写入可能已经发生。请先核对同步记录和当前差异。' : '本次未应用同步。重新读取差异后再确认同步。'}</p>${errArea}<footer>${button(recheck ? '核对并重新预览' : '重新预览', 'id="recheck"')}</footer>`);
  bindOperation('recheck', recheck ? '正在核对' : '正在读取预览', () => returnToPreview(recheck ? 'recheck' : 'stale'));
  $('recheck').focus();
}
function skippedList(plugins) {
  return `<ul>${plugins.map((plugin) => `<li><strong>${text(plugin.name)}</strong><small>来源设备 · ${text(plugin.devices.join('、'))}</small><small>${text(plugin.reason)}</small></li>`).join('')}</ul>`;
}
function renderPreview(note = '') {
  const expanded = new Set([...panel.querySelectorAll('details[open]')].map((d) => d.dataset.fold));
  const scroll = panel.querySelector('.preview-items')?.scrollTop || 0;
  const selected = new Set(draft.selected);
  if (['ai-studio', 'gemini-web'].some((k) => selected.has(k))) selected.add('@gemini');
  const effective = (row) => resolveAction(row, draft, preview.restore);
  const unresolved = preview.rows.filter(
    (r) => selected.has(r.resource) && effective(r) === 'conflict',
  ).length;
  const fold = (key, label, body) =>
    `<details class="preview-disclosure" data-fold="${text(key)}" ${expanded.has(key) ? 'open' : ''}><summary>${text(label)}</summary>${body}</details>`;
  function pathDetails(src, resource, pkg) {
    const rows = preview.rows.filter((r) => r.resource === resource && r.source === src.id);
    return `<section class="preview-path"><strong>${text(src.scope)}</strong><small>${text(src.label || src.id)}</small><div class="path-display"><code>${text(src.location)}</code>${src.location && !src.reason ? icon('复制路径', 'i-copy-path', `data-copy="${text(src.location)}"`) : ''}${!src.reason && src.kind !== 'manifest' ? icon('打开文件夹', 'i-open-folder', `data-open="${text(src.id)}" data-pkg="${text(pkg)}"`) : ''}</div>${rows.map((r) => `<div class="preview-file"><div class="file-identity"><strong>${text(r.name)}</strong><small>${text({ push: '本机版本待推送', pull: '远端版本待拉取', conflict: '两端均有变化' }[r.action])}</small></div><dl class="file-versions"><div><dt>本机</dt><dd>${r.local ? '有记录' : '无记录'}</dd></div><div><dt>远端</dt><dd>${r.remote ? '有记录' : '无记录'}</dd></div></dl><select aria-label="${text(r.name)} 处理方式" data-file="${text(r.key)}">${options(preview.restore ? { auto: '沿用恢复规则', pull: '拉取', skip: '跳过' } : ways, draft.files[r.key] || 'auto')}</select></div>`).join('')}</section>`;
  }
  const applicable = preview.rows.filter(
    (r) => selected.has(r.resource) && ['push', 'pull'].includes(effective(r)),
  ).length;
  const cards = preview.items
    .filter((i) => !i.unavailable)
    .map((i) => {
      const resources = i.resources
        .map((r) => {
          const sources = i.sources.filter((s) => !s.shared && r.sourceIds.includes(s.id));
          if (r.delivery === 'manifest')
            return fold(
              i.package + r.id,
              '随快照携带 · ' + r.name,
              sources.map((s) => `<p>${text(s.scope)} · <code>${text(s.id)}</code></p>`).join(''),
            );
          const rows = preview.rows.filter((row) => row.resource === r.id),
            pending = rows.filter((row) => effective(row) === 'conflict').length;
          return `<section class="preview-resource"><header class="resource-heading"><label class="check"><input type="checkbox" data-pick="${text(r.id)}" ${selected.has(r.id) ? 'checked' : ''}>${text(r.name || i.name)}</label>${preview.restore ? '' : `<select aria-label="${text(r.name || i.name)} 同步方式" data-direction="${text(r.id)}">${options(ways, draft.directions[r.id] || 'auto')}</select>`}</header>${fold(r.id, `${sources.length} 条路径 · ${rows.length} 项差异 · ${pending} 项待决定`, sources.map((s) => pathDetails(s, r.id, i.package)).join(''))}</section>`;
        })
        .join('');
      const shared = i.sources
        .filter((s) => s.shared && i.resources.some((r) => selected.has(r.id)))
        .map((s) => {
          const pending = preview.rows.filter(r => r.resource === '@gemini' && r.source === s.id && effective(r) === 'conflict').length;
          return fold(i.package + s.id, `共用配置 · ${s.file}${pending ? ` · ${pending} 项待决定` : ''}`, pathDetails(s, '@gemini', i.package));
        })
        .join('');
      return `<section class="vane-settings-section preview-package">${i.resources.length > 1 || i.adapter === 'snapshot-manifest' ? `<header class="package-heading"><h3>${text(i.name)}</h3></header>` : ''}${resources}${shared}${i.sources.some((s) => s.reason) && i.adapter !== 'snapshot-manifest' ? button('绑定本机路径', `data-bind="${text(i.package)}"`) : ''}</section>`;
    })
    .join('');
  const all = preview.items.filter(i => !i.unavailable).flatMap((i) =>
    i.resources.filter((r) => r.delivery !== 'manifest').map((r) => r.id),
  );
  const blocked = !draft.selected.length ? '请勾选同步项。'
    : !preview.available.some(k => selected.has(k)) ? '请先绑定所选项的本机路径。'
    : unresolved ? '请展开标有待决定的路径或共用配置，选择文件处理方式。' : '';
  const skipped = preview.skippedPlugins || [];
  const exceptions = skipped.length ? `<section class="vane-settings-section sync-exceptions">${fold(
    'skipped-plugins', `将跳过 ${skipped.length} 个插件`,
    skippedList(skipped),
  )}</section>` : '';
  panelMode(
    'preview',
    preview.restore ? '从服务器恢复' : '同步内容预览',
    `<div class="preview-toolbar"><label class="check"><input type="checkbox" id="allItems" ${all.length && all.every((k) => selected.has(k)) ? 'checked' : ''}>全选</label>${preview.restore ? '' : `<label>统一方式 <select id="batch"><option value="">选择方式</option>${options(ways, '')}</select></label>`}</div><div class="preview-items" tabindex="0" role="region" aria-label="同步项与文件差异">${exceptions}${(preview.localIssues || []).map((v) => `<p>${text(v)}</p>`).join('')}${cards}</div>
    <footer class="vane-options-actions preview-actions">
      <small role="status" id="previewNote">${text([note, blocked].filter(Boolean).join(' '))}</small>
      ${errArea}
      <small id="planCount" role="status" aria-atomic="true"><span>${draft.selected.length} 项已选</span> · <span>${applicable} 项待应用</span> · <span class="${unresolved ? 'resource-pending' : ''}">${unresolved} 项待决定</span></small>
      ${button(preview.restore ? '确认恢复' : '同步', `id="apply" data-tone="primary" ${blocked ? 'disabled' : ''}`)}
    </footer>`,
  );
  panel.querySelector('.preview-items').scrollTop = scroll;
  $('allItems').indeterminate = all.some((k) => selected.has(k)) && !all.every((k) => selected.has(k));
  $('allItems').disabled = !all.length;
  for (const select of panel.querySelectorAll('[data-direction]'))
    select.disabled = !selected.has(select.dataset.direction);
  for (const select of panel.querySelectorAll('[data-file]'))
    select.disabled = !selected.has(JSON.parse(select.dataset.file)[0]);
  syncVaneSelects($('content'));
  $('allItems').onchange = (e) => {
    draft.selected = e.target.checked ? all : [];
    renderPreview();
  };
  if ($('batch'))
    $('batch').onchange = (e) => {
      if (!e.target.value) return;
      for (const id of draft.selected) draft.directions[id] = e.target.value;
      renderPreview();
    };
  bindOperation('apply', preview.restore ? '正在恢复' : '正在同步', async () => {
    let result;
    try {
      result = await call('apply', { plan: preview.id, rules: draft });
    } catch (error) {
      if (error.uncertain || error.syncState === 'preview-stale') showPreviewRecovery(error);
      else if (error.syncState === 'preview-read-failed') {
        const action = preview.restore ? '确认恢复' : '同步';
        inlineError($('dialogMessage'), `尚未开始写入。${error.message} 可原位点击「${action}」重试，当前选择已保留。`);
      } else throw error;
      return;
    }
    const restored = preview.restore;
    preview = draft = null;
    panel.close();
    state = { ...state, recent: result, last: result.at, check: null, pending: false };
    $('syncDetails').open = false;
    drawRecent();
    const changed = restored || result.pushed || result.pulled;
    await refreshAfter('syncError', restored ? '已从服务器恢复' : changed ? '同步已完成' :
      result.skipped ? '同步已完成，未更新文件' : '同步已完成，无文件需要更新', changed ? 'success' : 'info');
  });
}
$('content').addEventListener('change', (e) => {
  const d = e.target.dataset;
  if ('pick' in d) {
    draft.selected = draft.selected.filter((k) => k !== d.pick);
    if (e.target.checked) draft.selected.push(d.pick);
  } else if ('direction' in d) draft.directions[d.direction] = e.target.value;
  else if ('file' in d) draft.files[d.file] = e.target.value;
  else return;
  renderPreview();
});
for (const id of ['syncNow', 'preview']) bindOperation(id, '正在读取预览', () => startPreview(), 'syncError');
bindOperation('restore', '正在读取快照', () => startPreview(true), 'syncError');
panel.addEventListener('close', () => {
  if (!panel.open) { feedbackId++; uiNotifications.dismiss(panel); }
  if (preview && !panel.open) {
    const id = preview.id;
    preview = null;
    call('cancel', { plan: id }).catch(() => {});
  }
});
function pathFeedback(control) {
  const section = control.closest('tr')?.querySelector('code')?.parentElement ?? control.closest('.preview-path');
  let status = section.querySelector('[data-path-feedback]');
  if (!status) {
    status = document.createElement('small');
    status.dataset.pathFeedback = '';
    status.setAttribute('role', 'status');
    section.append(status);
  }
  return status;
}
document.addEventListener(
  'click',
  run(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.copy) {
      for (const previous of document.querySelectorAll('[data-path-feedback]')) inlineError(previous, '');
      const code = b.closest('tr, .path-display').querySelector('code');
      await copyCode(code, pathFeedback(b), '路径');
    }
    if (b.dataset.bind && preview)
      edit(
        preview.items.find((i) => i.package === b.dataset.bind),
        preview.id,
      );
    if (b.dataset.open) {
      const status = pathFeedback(b);
      inlineError(status, '');
      try { await call('open_folder', { item: b.dataset.pkg, source: b.dataset.open }); }
      catch (error) { if (!handleExpiry(error, status)) inlineError(status, `打开文件夹失败。${error.message}`); }
    }
    if (b.dataset.edit) edit(state.items.find((i) => i.package === b.dataset.edit));
    if (b.dataset.remove) {
      const i = state.items.find((i) => i.package === b.dataset.remove);
      confirmAction(
        '删除同步内容',
        `<p>移除「${text(i.name)}」及其同步规则，两端文件保留。</p>`,
        '删除',
        () => call('custom_delete', { item: i.package }),
        '已删除自定义同步项',
        'listError',
      );
    }
    if (b.dataset.device) {
      const d = state.devices[b.dataset.device];
      confirmAction(
        '移除设备',
        `<p>${text(d.name)} · ${text(d.id)}</p><ul>${d.paths
          .filter((s) => s.mode.startsWith('手动'))
          .map((s) => `<li>${text(s.location)}</li>`)
          .join('')}</ul><p>将清理登记与路径映射，保留文件与快照。</p>`,
        '确认移除',
        () => call('remove_device', { id: d.id }),
        '已移除设备',
        'deviceResult',
      );
    }
  }),
);
mountVaneSelects(document);
async function loadHome() {
  const retry = $('initialRetry');
  retry.hidden = retry.disabled = true;
  $('initialMessage').textContent = '正在读取同步状态…';
  try {
    await refresh();
    $('product').hidden = false;
    $('initialState').hidden = true;
    if (state.connected && ['preview', 'restore'].includes(resume)) {
      operating = true;
      const release = beginButtonActivity($(resume), '正在读取预览', document);
      try { await startPreview(resume === 'restore'); } finally { release(); operating = false; }
    }
    if (resume) {
      const url = new URL(location.href);
      url.searchParams.delete('syncResume');
      try { history.replaceState(null, '', url); } catch { /* Sandboxed host. */ }
      resume = null;
    }
  } catch (error) {
    if (error.expired && !resume) return reopen('home');
    $('initialMessage').textContent = `读取同步状态失败。${error.message}`;
    if (error.expired) {
      retry.textContent = '重新打开';
      retry.onclick = () => reopen('home');
    }
    retry.disabled = retry.hidden = false;
  }
}
$('initialRetry').onclick = loadHome;
loadHome();
