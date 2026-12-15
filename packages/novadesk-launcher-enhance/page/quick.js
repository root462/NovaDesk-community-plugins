(() => {
  const $ = id => document.getElementById(id);
  if (!/^\/_launcher\/[a-f0-9]{64}\/quick\.html$/.test(location.pathname)) return;
  let rows = [];
  let reading = false;
  const launching = new Set();
  const tell = (message, error = false) => { $('feedback').textContent = message; $('feedback').className = error ? 'error' : ''; };
  async function api(route, input) {
    const response = await fetch(new URL(`api/${route}`, location.href), {
      method: input === undefined ? 'GET' : 'POST',
      headers: input === undefined ? {} : { 'Content-Type': 'application/json' },
      body: input === undefined ? undefined : JSON.stringify(input),
      signal: AbortSignal.timeout(input === undefined ? 15_000 : 360_000), cache: 'no-store', redirect: 'error',
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '本地服务请求失败。');
    return result;
  }
  function render() {
    const buttons = rows.map(row => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'agent'; button.dataset.agent = row.id;
      const name = document.createElement('strong'); name.textContent = row.name;
      const status = document.createElement('small'); status.textContent = launching.has(row.id) || row.busy ? '正在启动…' : !row.installed ? '未安装' : row.running ? row.id === 'codex-desktop' ? '运行中 · 检查主题' : '已运行' : '启动';
      button.append(name, status); button.disabled = !row.installed || row.busy || launching.has(row.id) || (row.running && row.id !== 'codex-desktop');
      if (row.unavailableReason) button.title = row.unavailableReason;
      button.addEventListener('click', () => launch(row));
      return button;
    });
    $('quick-agents').replaceChildren(...buttons);
  }
  async function refresh() {
    if (reading) return;
    reading = true; $('refresh').disabled = true;
    try { const status = await api('status'); rows = status.rows; render(); tell(rows.length ? '选择 Agent 即可启动；运行中的应用不会重复开启。' : '未发现已配置的 Agent。请先在 NovaDesk 配置。'); }
    catch (error) { tell(`暂时无法读取启动入口：${error.message}，可点击刷新重试。`, true); }
    finally { reading = false; $('refresh').disabled = false; }
  }
  async function launch(row) {
    if (launching.has(row.id)) return;
    launching.add(row.id); render();
    try {
      let result = await api('launch', { id: row.id });
      if (result.outcome === 'restart-required' && result.restartToken) {
        const dialog = $('restart-dialog'); $('restart-message').textContent = result.message; dialog.returnValue = ''; dialog.showModal();
        const choice = await new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
        if (choice !== 'restart') { tell('已保留当前 Codex 窗口。'); return; }
        result = await api('launch', { id: row.id, restartToken: result.restartToken });
      }
      tell(result.message || '已发送启动请求。', result.outcome === 'error');
    } catch (error) { tell(`${row.name} 启动失败：${error.message}`, true); }
    finally { launching.delete(row.id); render(); }
  }
  $('cancel-restart').addEventListener('click', () => $('restart-dialog').close('cancel'));
  $('confirm-restart').addEventListener('click', () => $('restart-dialog').close('restart'));
  $('refresh').addEventListener('click', refresh);
  addEventListener('focus', refresh);
  setInterval(() => { if (!document.hidden && !launching.size) refresh(); }, 15_000);
  refresh();
})();
