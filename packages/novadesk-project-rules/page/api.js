const token = document.querySelector('meta[name="rules-token"]').content;
export const epoch = document.querySelector('meta[name="rules-epoch"]').content;
const base = new URL(document.querySelector('meta[name="rules-api"]').content, location.href);
let connectionHandler = () => {};
export function onConnectionFailure(handler) { connectionHandler = handler; }
function connectionError(message, code) {
  const error = new Error(message); error.code = code;
  connectionHandler(error); return error;
}
export async function api(route, method = 'GET', body) {
  let response;
  try { response = await fetch(new URL(route.replace(/^\//, ''), base), { method, headers: { 'x-rules-token': token, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30000) }); }
  catch { throw connectionError('无法连接插件服务。请保留未保存内容后重新连接；保存或创建请求不会自动重试。', 'connection-lost'); }
  if (response.headers.get('x-rules-epoch') !== epoch) throw connectionError('插件服务已变更，当前页面会话已失效。请保留内容后重新连接；旧写操作结果仍需确认。', 'save-result-unknown');
  let result;
  try { result = await response.json(); }
  catch { throw connectionError('无法完整读取插件服务响应。请保留内容后重新连接；保存或创建请求不会自动重试。', 'connection-lost'); }
  if (!response.ok) { const error = new Error(result.message); error.code = result.error; error.status = response.status; error.definite = response.status >= 400 && response.status < 500; if (response.status === 401) connectionHandler(error); throw error; }
  return result;
}
export async function runOperation(projectId, payload, onPending) {
  const operationId = crypto.randomUUID();
  let operation;
  try { operation = await api(`/projects/${projectId}/operations`, 'POST', { ...payload, operationId }); }
  catch (error) {
    if (error.definite && !['save-result-unknown', 'unauthorized', 'unknown-operation'].includes(error.code)) throw error;
    onPending?.();
  }
  for (let attempt = 0; attempt < 120; attempt++) {
    if (operation?.state === 'succeeded') return operation.result;
    if (operation?.state === 'failed') { const error = new Error(operation.message); error.code = operation.error; throw error; }
    if (operation?.state === 'unknown') break;
    onPending?.(); await new Promise(resolve => setTimeout(resolve, 500));
    try { operation = await api('/operations/' + operationId); } catch { break; }
  }
  const error = new Error('操作结果待确认。输入和切换已锁定，请复制保留当前内容；不要重复提交。服务重启或记录缺失不代表失败。');
  error.code = 'save-result-unknown'; throw error;
}
