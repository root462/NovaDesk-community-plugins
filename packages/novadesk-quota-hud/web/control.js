const token = document.querySelector('meta[name="quota-control"]').content;
const status = document.getElementById('status');
const result = document.getElementById('result');
const openButton = document.getElementById('open');
const closeButton = document.getElementById('close');
let busy = false, running = null;
async function request(path, body) {
  const response = await fetch(new URL(path, location.href), { method: body ? 'POST' : 'GET',
    headers: { 'x-quota-control': token, ...(body ? { 'content-type':'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  let data = {};
  try { data = await response.json(); } catch { /* keep the status */ }
  if (!response.ok) {
    const error = Error(data.error || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}
function reloadForToken() {
  const url = new URL(location.href);
  if (url.searchParams.has('retry')) return false;
  url.searchParams.set('retry', '1');
  location.replace(url.href);
  return true;
}
function clearRetry() {
  const url = new URL(location.href);
  if (!url.searchParams.has('retry')) return;
  url.searchParams.delete('retry');
  try { history.replaceState(null, '', url.href); } catch { /* reload will clear it */ }
}
function render() {
  status.textContent = running === null ? '无法读取窗口状态' : running ? '悬浮窗已打开' : '悬浮窗已关闭';
  openButton.disabled = busy || running === true;
  closeButton.disabled = busy || running !== true;
}
async function refresh() {
  if (busy) return;
  try { running = (await request('control/state')).running; clearRetry(); render(); }
  catch (error) {
    if (error.status === 403 && reloadForToken()) return;
    running = null; render();
    result.textContent = error.status === 403 ? '控制凭证已失效，请重新打开插件入口。' : `${error.message}，请重新打开插件入口。`;
  }
}
async function toggle(open) {
  if (busy || running === open) return;
  busy = true; render(); result.textContent = open ? '正在打开…' : '正在关闭…';
  try { running = (await request('control/float', { open })).running; result.textContent = running ? '已打开悬浮窗。' : '已关闭悬浮窗。'; }
  catch (error) { result.textContent = `操作失败：${error.message}`; }
  finally { busy = false; render(); }
}
openButton.onclick = () => toggle(true);
closeButton.onclick = () => toggle(false);
setInterval(refresh, 2000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
refresh();
