export function requestCreation(dialog, plan, entryName = '') {
  dialog.querySelector('[data-create-path]').textContent = plan.target;
  dialog.querySelector('[data-create-dirs]').textContent = plan.directories.length ? '将补建目录：\n' + plan.directories.join('\n') : '不需要补建目录。目标已存在时仅打开，不覆盖。';
  dialog.querySelector('[data-create-title]').textContent = entryName ? `新建 ${entryName}` : '创建缺失引用';
  return new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue === 'create'), { once: true }); dialog.returnValue = ''; dialog.showModal(); });
}
