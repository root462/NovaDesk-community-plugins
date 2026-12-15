const el = (id) => document.getElementById(id);
const descriptions = {
  loading: ['正在检查', '正在读取本机连接状态。'],
  unknown: ['状态未知', '暂时无法读取连接状态，请刷新重试。'],
  disabled: ['未开启', '开启后台连接后，等待中继就绪即可生成二维码。'],
  unavailable: ['后台服务未就绪', '请稍候刷新，或关闭后台连接后重新开启。'],
  invalid_relay: ['配置无效', '请检查 NovaDesk 插件选项中的 relayUrl，修正后重启 NovaDesk。'],
  restart_required: ['等待应用配置', '后台任务仍使用旧中继。请关闭后台连接，再重新开启。'],
  connecting: ['正在连接', '请检查中继地址和服务是否可达。Mac 会自动重连。'],
  online: ['已连通', '可以生成二维码，配对新设备。'],
};
const codexProblems = {
  codex_unavailable: '没有找到 Codex 命令行。安装后重试；后台服务不读取终端的 PATH，也可按插件说明用 host-control 指定路径。',
  codex_tools_not_restricted: 'Codex 未确认已停用插件、MCP 和联网搜索，手机追问已被拒绝。',
};
let busy = false;
let expiry;
let previousDevices;
let pairingUntil = 0;
let pendingStatus;
let deviceToRevoke;

const issueLabel = '生成配对二维码';

async function call(action, id, allowUsage) {
  const response = await fetch('control', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ token: document.body.dataset.token, action, id, allowUsage }),
    credentials: 'omit',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error();
  const result = await response.json();
  if (result.error) throw new Error();
  return result;
}

function showStatus(status, canStop) {
  const [label, detail] = descriptions[status];
  el('status').textContent = `Mac 中继：${label}`;
  el('status').dataset.status = status;
  el('detail').textContent = detail;
  el('start').hidden = status !== 'disabled';
  el('retry').hidden = !['connecting', 'unavailable', 'unknown'].includes(status);
  el('stop').hidden = !canStop && !['online', 'connecting', 'unavailable', 'restart_required'].includes(status);
  el('issue').disabled = status !== 'online';
  el('pair-usage-option').hidden = status !== 'online';
}

function renderDevices(devices, status) {
  const serviceAvailable = ['online', 'connecting', 'restart_required'].includes(status);
  const key = JSON.stringify([devices, serviceAvailable]);
  if (key === previousDevices) return;
  previousDevices = key;
  el('empty').hidden = devices.length > 0;
  el('empty').textContent = serviceAvailable ? '暂无已授权设备。' : '暂时无法读取授权列表。';
  el('devices').replaceChildren(...devices.map((device) => {
    const row = document.createElement('li');
    const name = document.createElement('div');
    name.className = 'device-name';
    const label = document.createElement('span');
    label.textContent = device.label;
    const connection = document.createElement('span');
    connection.className = 'device-status';
    connection.dataset.connected = String(device.connected === true);
    connection.textContent = device.connected === true ? '当前已连接'
      : device.connected === false ? '当前未连接' : '连接状态未知';
    name.append(label, connection);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '撤销';
    button.setAttribute('aria-label', `撤销 ${device.label}`);
    button.addEventListener('click', () => {
      deviceToRevoke = device.id;
      el('confirm-label').textContent = `「${device.label}」将失去这台 Mac 的访问权限。`;
      el('confirm-revoke').showModal();
    });
    const actions = document.createElement('div');
    actions.className = 'actions';
    const usage = document.createElement('button');
    const allowed = device.allowUsage === true;
    usage.type = 'button';
    usage.className = 'device-usage';
    usage.textContent = allowed ? '用量已允许' : '用量未允许';
    usage.setAttribute('aria-label', `允许「${device.label}」查看用量`);
    usage.setAttribute('aria-pressed', String(allowed));
    usage.addEventListener('click', () => perform(
      () => call('usage.set', device.id, !allowed),
      allowed ? '已关闭该设备的用量访问。' : '已允许该设备查看用量。',
    ));
    actions.append(usage, button);
    row.append(name, actions);
    return row;
  }));
}

function renderCodex(codex) {
  const status = el('codex-status');
  el('codex-enable').hidden = !codex || codex.enabled;
  el('codex-disable').hidden = !codex?.enabled;
  if (!codex) {
    status.textContent = '状态未知';
    status.dataset.status = 'unknown';
    el('codex-detail').textContent = '暂时无法读取 Codex 设置。';
    return;
  }
  const problem = codex.problem && (codexProblems[codex.problem] ?? 'Codex 未能启动，请确认命令行可用后重试。');
  status.textContent = codex.enabled ? (problem ? '需要处理' : '已允许') : '未允许';
  status.dataset.status = codex.enabled ? (problem ? 'problem' : 'on') : 'off';
  if (problem) {
    el('codex-detail').textContent = problem;
  } else if (codex.enabled) {
    el('codex-detail').textContent = '已授权的手机可以查看 Codex 会话并发送只读追问，审批请求一律拒绝。' +
      (codex.activeTurns ? `正在执行 ${codex.activeTurns} 个追问。` : '');
  } else {
    el('codex-detail').textContent = '默认关闭。开启前手机无法读取任何 Codex 会话。';
  }
}

function clearPairing() {
  clearTimeout(expiry);
  pairingUntil = 0;
  el('pairing').hidden = true;
  el('qr').removeAttribute('src');
  el('link').value = '';
  el('issue').textContent = issueLabel;
}

async function refresh() {
  if (busy || pendingStatus) return;
  const request = {};
  pendingStatus = request;
  try {
    const { status, devices, pairingExpiresAt, codex, canStop } = await call('status');
    if (pendingStatus !== request) return;
    const relayStatus = Object.hasOwn(descriptions, status) ? status : 'unknown';
    showStatus(relayStatus, canStop);
    renderDevices(devices ?? [], relayStatus);
    renderCodex(codex);
    if (pairingUntil && (['invalid_relay', 'restart_required'].includes(status) ||
        (pairingExpiresAt !== pairingUntil && (status === 'online' || status === 'connecting')))) {
      clearPairing();
    }
  } catch {
    if (pendingStatus !== request) return;
    showStatus('unknown');
    renderDevices([], 'unknown');
    renderCodex();
  } finally {
    if (pendingStatus === request) pendingStatus = undefined;
  }
}

async function perform(action, success) {
  if (busy) return;
  busy = true;
  // Invalidate polls started before this action, even if they finish after it.
  pendingStatus = undefined;
  el('notice').textContent = '';
  try {
    await action();
    el('notice').textContent = success;
  } catch {
    el('notice').textContent = '操作未完成，请检查后台服务和中继后重试。';
  } finally {
    busy = false;
    void refresh();
  }
}

el('retry').addEventListener('click', refresh);
el('start').addEventListener('click', () => perform(() => call('start'), '正在启动后台连接。'));
el('stop').addEventListener('click', () => perform(async () => {
  await call('stop');
  clearPairing();
}, '后台连接已关闭。'));
el('issue').addEventListener('click', () => perform(async () => {
  const allowUsage = el('pair-usage').checked;
  el('pair-usage').checked = false;
  const { link, qr, expiresAt } = await call('issue', undefined, allowUsage);
  clearPairing();
  pairingUntil = expiresAt;
  el('link').value = link;
  el('qr').src = qr;
  el('pairing').hidden = false;
  el('issue').textContent = '重新生成配对二维码';
  expiry = setTimeout(() => {
    clearPairing();
    el('notice').textContent = '配对二维码已过期。';
  }, Math.max(0, expiresAt - Date.now()));
}, ''));
el('cancel').addEventListener('click', () => perform(async () => {
  await call('cancel');
  clearPairing();
}, '配对二维码已取消。'));
el('select-link').addEventListener('click', () => {
  el('link').focus();
  el('link').select();
  el('notice').textContent = '已选中链接，按 ⌘C 复制。';
});
el('keep-device').addEventListener('click', () => el('confirm-revoke').close());
el('revoke-device').addEventListener('click', () => {
  const id = deviceToRevoke;
  el('confirm-revoke').close();
  void perform(() => call('revoke', id), '设备权限已撤销。');
});
el('codex-enable').addEventListener('click', () => el('confirm-codex').showModal());
el('keep-codex-off').addEventListener('click', () => el('confirm-codex').close());
el('allow-codex').addEventListener('click', () => {
  el('confirm-codex').close();
  void perform(() => call('codex.enable'), '已允许手机使用 Codex。');
});
el('codex-disable').addEventListener('click', () => perform(() => call('codex.disable'), 'Codex 访问已关闭，进行中的追问已中断。'));
void refresh();
setInterval(refresh, 1500);
