'use strict';
const form = document.querySelector('form');
const fields = form.querySelector('fieldset');
const statusText = form.querySelector('output');
const controls = Array.from(form.querySelectorAll('input,select'));
const opacity = document.getElementById('opacity');
const panelTransparency = document.getElementById('panelTransparency');
function displayOpacity() {
  document.getElementById('panelPercent').textContent = panelTransparency.value + '%';
  document.getElementById('percent').textContent = opacity.value + '%';
}
opacity.addEventListener('input', displayOpacity);
panelTransparency.addEventListener('input', displayOpacity);

async function init() {
  await novadesk.ready;
  const options = await novadesk.options.get();
  for (const field of controls) {
    if (options?.[field.id] != null) field.value = options[field.id];
  }
  displayOpacity();
  fields.disabled = false;
  statusText.textContent = '';
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  fields.disabled = true;
  statusText.textContent = '正在保存…';
  try {
    const options = { ...await novadesk.options.get() };
    for (const field of controls) options[field.id] = Number(field.value);
    await novadesk.options.set(options);
    statusText.textContent = '已保存';
  } catch {
    statusText.textContent = '保存失败，请稍后重试';
  } finally {
    setTimeout(() => { fields.disabled = false; }, 1100);
  }
});
init().catch(() => { statusText.textContent = '无法读取设置，请在 NovaDesk 内打开本页'; });
