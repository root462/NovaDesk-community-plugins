const $ = id => document.getElementById(id);
const state = { data: null, selected: new Set(), dirty: false, revision: 0, saving: false, shortcutPending: false, loading: false, statusError: '', launching: new Set() };
const active = /^\/_launcher\/[a-f0-9]{64}\/$/.test(location.pathname);
const api = async (route, body) => {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error(body === undefined ? '状态请求超时，请重试。' : '请求超时；操作可能仍在执行，请刷新状态后再试。')); }, body === undefined ? 12000 : 60000); });
  const request = async () => {
    const res = await fetch(new URL(`api/${route}`, location.href), { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', redirect: 'error', signal: controller.signal });
    const data = await res.json(); if (!res.ok) throw new Error(data.error || '本地服务请求失败。'); return data;
  };
  try { return await Promise.race([request(), timeout]); }
  finally { clearTimeout(timer); }
};
function feedback(message, error = false) { $('feedback').hidden = false; $('feedback').className = error ? 'error' : 'success'; $('feedback').textContent = message; }
function badge(text, type = '') { const el = document.createElement('span'); el.className = `badge ${type}`; el.textContent = text; return el; }
function markDirty() { state.dirty = true; state.revision++; $('dirty').hidden = false; $('save').disabled = state.saving; }
function render() {
  const { rows, skin, startup } = state.data;
  $('count').textContent = rows.length;
  $('session-message').textContent = startup.message;
  const body = $('rows'); body.replaceChildren();
  if (!rows.length) { const tr = body.insertRow(); const td = tr.insertCell(); td.colSpan = 5; td.className = 'empty'; td.textContent = '没有发现配置。请先在 NovaDesk 配置智能体，然后刷新。'; }
  for (const row of rows) {
    const tr = body.insertRow();
    const name = tr.insertCell(); const title = document.createElement('strong'); title.textContent = row.name; name.append(title);
    const subtitle = document.createElement('small'); subtitle.textContent = row.kind === 'desktop' ? '桌面应用' : '终端智能体'; name.append(subtitle);
    const install = tr.insertCell(); install.append(badge(row.installed ? '已安装' : '未找到程序', row.installed ? '' : 'muted'), document.createTextNode(' '), badge(row.configured ? '已配置' : '未配置', row.configured ? 'blue' : 'muted'));
    const status = tr.insertCell(); status.append(badge(row.busy || state.launching.has(row.id) ? '正在启动' : row.running ? '运行中' : '未运行', row.running ? 'green' : 'muted'));
    if (row.result || !row.installed) { const detail = document.createElement('small'); detail.className = row.result?.outcome === 'error' ? 'error-text' : ''; detail.textContent = row.result?.message || row.unavailableReason; status.append(detail); }
    const toggleCell = tr.insertCell(); const label = document.createElement('label'); label.className = 'switch'; const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.checked = state.selected.has(row.id); toggle.disabled = !row.installed || !row.configured; toggle.setAttribute('aria-label', `随 NovaDesk 启动 ${row.name}`); toggle.addEventListener('change', () => { toggle.checked ? state.selected.add(row.id) : state.selected.delete(row.id); markDirty(); }); const thumb = document.createElement('span'); label.append(toggle, thumb); toggleCell.append(label);
    const action = tr.insertCell(); const button = document.createElement('button'); button.className = 'launch secondary'; button.textContent = state.launching.has(row.id) ? '启动中…' : row.running ? row.id === 'codex-desktop' ? '检查主题' : '已运行' : '启动'; button.disabled = !row.installed || row.busy || state.launching.has(row.id) || (row.running && row.id !== 'codex-desktop'); button.addEventListener('click', () => launch(row)); action.append(button);
  }
  $('skin-state').textContent = skin.availability === 'reachable' ? skin.enabled ? skin.phase === 'applied' ? '主题已应用' : skin.restartRequired ? '需要重启' : '主题已启用' : '主题未启用' : ({ absent: '未安装', disabled: '插件已停用', unreachable: '连接不可用', unknown: '状态未知' })[skin.availability] || '状态未知';
  $('skin-message').textContent = skin.message || '主题服务已连接。'; $('shortcut').disabled = state.shortcutPending || skin.availability !== 'reachable';
}
async function refresh({ silent = false } = {}) {
  if (!active || state.loading) return;
  const selectionRevision = state.revision;
  const selectionDirty = state.dirty || state.saving;
  state.loading = true; $('refresh').disabled = true;
  try {
    const data = await api('status');
    state.data = data;
    if (!state.dirty && !selectionDirty && selectionRevision === state.revision) state.selected = new Set(data.settings.autostart);
    if (state.statusError && $('feedback').textContent === state.statusError) $('feedback').hidden = true;
    state.statusError = '';
    render();
  }
  catch(e) { if (!silent || !state.data) { state.statusError = `状态读取失败：${e.message}`; feedback(state.statusError, true); } }
  finally { state.loading = false; $('refresh').disabled = false; }
}
async function launch(row) {
  if (state.launching.has(row.id)) return;
  state.launching.add(row.id); render();
  try {
    let result = await api('launch', { id: row.id });
    if (result.outcome === 'restart-required' && result.restartToken) {
      const dialog = $('restart-dialog'); $('restart-message').textContent = result.message; dialog.returnValue = ''; dialog.showModal();
      const choice = await new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
      if (choice === 'restart') result = await api('launch', { id: row.id, restartToken: result.restartToken });
      else { feedback('已保留当前 Codex 窗口。下次启动时可再次确认重启。'); return; }
    }
    feedback(result.message, result.outcome === 'error');
  } catch(e) { feedback(`${row.name} 启动失败：${e.message}`, true); }
  finally { state.launching.delete(row.id); render(); await refresh(); }
}
$('refresh').addEventListener('click', () => refresh());
$('save').addEventListener('click', async () => {
  if (state.saving) return;
  const revision = state.revision;
  const autostart = [...state.selected];
  state.saving = true; $('save').disabled = true;
  try {
    await api('settings', { autostart });
    if (state.revision === revision) { state.dirty = false; $('dirty').hidden = true; }
    feedback('启动设置已保存，将在下次打开 NovaDesk 桌面端时生效。');
    await refresh();
  }
  catch(e) { feedback(`保存失败：${e.message}`, true); }
  finally { state.saving = false; $('save').disabled = !state.dirty; }
});
$('cancel-restart').addEventListener('click', () => $('restart-dialog').close('cancel'));
$('confirm-restart').addEventListener('click', () => $('restart-dialog').close('restart'));
$('shortcut').addEventListener('click', async () => {
  if (state.shortcutPending) return;
  state.shortcutPending = true; $('shortcut').disabled = true;
  try { const r = await api('shortcut', {}); feedback(r.message || '已创建“Codex - DreamSkin”开始菜单快捷方式。'); }
  catch(e) { feedback(`创建失败：${e.message}`, true); }
  finally { state.shortcutPending = false; if (state.data) render(); else $('shortcut').disabled = false; }
});
if (active) { refresh(); setInterval(() => { if (!document.hidden) refresh({ silent: true }); }, 12000); }
else { $('boot-error').hidden = false; $('boot-error').textContent = '本地服务尚未连接。请在 NovaDesk 中启用 NovaDesk_Launcher_Enhance 并重新打开此页面；也可运行 npm start 后打开终端显示的本机地址。'; $('refresh').disabled = true; }
