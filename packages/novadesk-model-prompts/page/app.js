(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const token = decodeURIComponent(location.hash.slice(1));
  const models = new Map(), rules = new Map();
  let selected = '', storedRevision, edits = 0, saving = false, loading = false;
  let catalog = '', catalogError = '';

  async function api(path, body) {
    if (!token) throw new Error('请从 NovaDesk 重新打开本插件。');
    const response = await fetch('api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
      body
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '本机服务连接失败。');
    return result;
  }

  function renderList(reveal = false) {
    const query = $('search').value.trim().toLowerCase();
    const items = new Map(models);
    for (const [id, rule] of rules) {
      if (items.has(id) || (!rule.prompt.trim() && id !== selected)) continue;
      items.set(id, { id, name: id.slice(id.indexOf('/') + 1), provider: id.split('/')[0], missing: true });
    }
    const list = document.createDocumentFragment();
    let active;
    for (const model of items.values()) {
      const { id, name, provider } = model;
      const source = provider === 'group' ? '路由组' : provider === 'auto' ? '自动路由组' : provider;
      if (query && !(name + ' ' + id + ' ' + source).toLowerCase().includes(query)) continue;
      const button = document.createElement('button');
      button.className = 'model';
      button.dataset.id = id;
      button.title = id;
      button.setAttribute('aria-pressed', String(id === selected));
      if (id === selected) active = button;
      const title = document.createElement('span'), sub = document.createElement('span');
      title.textContent = name;
      sub.textContent = model.missing && catalog ? '未开放' : source;
      button.append(title, sub);
      const rule = rules.get(id);
      if (rule?.prompt.trim()) {
        button.classList.add('configured');
        button.classList.toggle('paused', !rule.enabled);
        button.title += rule.enabled ? ' · 已配置' : ' · 已暂停';
      }
      list.append(button);
    }
    if (!list.children.length) list.append(query ? '没有匹配的模型' : catalog ? '暂无模型' : '');
    $('models').replaceChildren(list);
    if (reveal && active) active.scrollIntoView({ block: 'nearest' });
    $('empty').textContent = catalogError || (catalog ? '暂无可用模型' : '正在加载…');
  }

  function select(id) {
    if (!id || id === selected) return;
    const switching = !!selected;
    selected = id;
    const rule = rules.get(id);
    $('empty').hidden = true;
    $('editing').hidden = false;
    $('model-id').textContent = id;
    $('prompt').value = rule?.prompt || '';
    $('rule-enabled').checked = rule?.enabled !== false;
    $('position').value = rule?.position === 'prepend' ? 'prepend' : 'append';
    $('models').querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    if (switching && !reducedMotion.matches) {
      // Change the text immediately. Only the displayed value fades into place.
      for (const node of [$('model-id'), $('prompt')]) {
        node.animate([{ opacity: .55, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }],
          { duration: 180, easing: 'cubic-bezier(.23,1,.32,1)' });
      }
    }
  }

  async function refresh(event) {
    if (loading) return;
    loading = true;
    if (event?.type === 'click' && !reducedMotion.matches) {
      $('refresh').querySelector('svg').animate([{ transform: 'rotate(-180deg)' }, { transform: 'rotate(0)' }],
        { duration: 350, easing: 'ease-out' });
    }
    $('refresh').disabled = true;
    try {
      const { models: rows } = await api('models');
      const next = JSON.stringify(rows);
      catalogError = '';
      if (next === catalog) return;
      catalog = next;
      models.clear();
      for (const model of rows) models.set(model.id, model);
      if (storedRevision) {
        if (!selected) select(models.keys().next().value);
        renderList(true);
      }
    } catch {
      catalogError = '模型列表读取失败，请刷新重试。';
      $('empty').textContent = catalogError;
    } finally {
      $('refresh').disabled = false;
      loading = false;
    }
  }

  function changed(event) {
    edits++;
    $('save').textContent = '保存全部';
    $('save').disabled = saving;
    if (!$('editing').contains(event.target)) return;
    const old = rules.get(selected);
    const rule = { prompt: $('prompt').value, position: $('position').value, enabled: $('rule-enabled').checked };
    rules.set(selected, rule);
    if (!!old?.prompt.trim() !== !!rule.prompt.trim() || old?.enabled !== rule.enabled) renderList();
  }

  async function save() {
    if (!edits || saving || !storedRevision) return;
    saving = true;
    $('error').hidden = true;
    $('save').disabled = true;
    $('save').textContent = '保存中…';
    const version = edits;
    try {
      const state = {
        version: 2, enabled: $('enabled').checked, frequency: $('frequency').value,
        rules: Object.fromEntries([...rules].filter(([, rule]) => rule.prompt.trim()))
      };
      const body = JSON.stringify({ revision: storedRevision, state });
      if (new TextEncoder().encode(body).length > 8 * 1024 * 1024 - 2048) throw new Error('提示词总量超过 8 MB。');
      const saved = await api('state', body);
      storedRevision = saved.revision;
      if (version === edits) edits = 0;
    } catch (error) {
      $('error').textContent = '保存失败：' + error.message;
      $('error').hidden = false;
    } finally {
      saving = false;
      $('save').disabled = !edits;
      $('save').textContent = edits ? '保存全部' : '已保存';
    }
  }

  $('models').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    select(button.dataset.id);
    button.setAttribute('aria-pressed', 'true');
  });
  $('search').addEventListener('input', () => { $('models').scrollTop = 0; renderList(); });
  $('refresh').addEventListener('click', refresh);
  $('save').addEventListener('click', save);
  for (const id of ['enabled', 'frequency', 'rule-enabled', 'position', 'prompt']) {
    $(id).addEventListener(id === 'prompt' ? 'input' : 'change', changed);
  }
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); }
  });

  async function init() {
    await novadesk.ready;
    const pending = api('state');
    refresh();
    const state = await pending;
    storedRevision = state.revision;
    $('enabled').checked = state.enabled;
    if (state.frequency) $('frequency').value = state.frequency;
    $('enabled').disabled = $('frequency').disabled = $('search').disabled = false;
    for (const [id, rule] of Object.entries(state.rules)) rules.set(id, rule);
    select(rules.keys().next().value || models.keys().next().value);
    renderList(true);
    setInterval(() => { if (!document.hidden && novadesk.visible) refresh(); }, 5000);
  }
  init().catch(error => { $('empty').textContent = '连接 NovaDesk 失败：' + error.message; });
})();
