'use strict';
const get = id => document.getElementById(id);
get('cancel').onclick = () => window.close();
window.addEventListener('keydown', e => { if (e.key === 'Escape') window.close(); });

async function initPicker() {
  const data = await window.floatball.getPlans();
  document.body.dataset.i = String(data.theme);
  if (data.error || !data.items.length) {
    get('empty').hidden = false;
    get('empty').textContent = data.error ? '额度读取失败，请刷新后再试。' : '暂未读取到套餐，请稍后重试。';
    get('auto').disabled = get('all').disabled = true;
    return;
  }
  const keys = data.items.map(p => p.key);
  let rotation = new Set(keys.filter(key => !data.rotation || data.rotation.includes(key)));
  let summary = new Set(keys.filter(key => data.summary?.includes(key)));
  let all = !data.rotation, auto = !data.summary;
  function update() {
    for (const box of document.querySelectorAll('input')) {
      const mini = box.name === 'summary';
      box.checked = (mini ? summary : rotation).has(box.value);
      box.disabled = mini && !box.checked && summary.size >= data.summaryLimit;
    }
    get('all').setAttribute('aria-pressed', all);
    get('auto').setAttribute('aria-pressed', auto);
    const error = !rotation.size ? '请至少选择一个悬浮球套餐' :
      !auto && !summary.size ? '请选择简约套餐或自动前五' : '';
    get('status').textContent = error || (rotation.size === 1 && !all ? '固定显示' :
      '轮播 ' + rotation.size + ' 个') + ' · ' + (auto ? '自动前五' : '简约 ' + summary.size + '/' + data.summaryLimit);
    get('save').disabled = !!error;
  }
  for (const {key,name,number,plan,user} of data.items) {
    const row = get('items').insertRow();
    const title = [name + ' ' + number, plan].filter(Boolean).join(' · ');
    const th = document.createElement('th');
    th.scope = 'row';
    const account = document.createElement('div');
    account.className = 'account';
    account.title = [title,user].filter(Boolean).join(' · ');
    const text = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = title;
    text.append(strong);
    if (user) {
      const small = document.createElement('small');
      small.textContent = user;
      text.append(small);
    }
    account.append(brand(name), text);
    th.append(account);
    row.append(th);
    for (const name of ['rotation','summary']) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.name = name;
      box.value = key;
      box.setAttribute('aria-label', (name === 'rotation' ? '悬浮球 ' : '简约卡片 ') + account.title);
      box.onchange = () => {
        const selected = name === 'rotation' ? rotation : summary;
        if (box.checked) selected.add(key);
        else selected.delete(key);
        if (name === 'rotation') all = false;
        else auto = false;
        update();
      };
      label.append(box);
      row.insertCell().append(label);
    }
  }
  get('all').onclick = () => { rotation = new Set(keys); all = true; update(); };
  get('auto').onclick = () => { summary.clear(); auto = true; update(); };
  get('save').onclick = async () => {
    get('save').disabled = true;
    if (await window.floatball.savePlans(all ? null : [...rotation], auto ? null : [...summary])) {
      window.close();
    } else {
      get('status').textContent = '保存失败，请重新打开设置';
      get('save').disabled = false;
    }
  };
  update();
}
initPicker().catch(() => { get('status').textContent = '加载失败，请重新打开设置'; });
