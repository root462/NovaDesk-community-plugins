export function changedLines(before, after, limit = 4000) {
  const original = before.split('\n'); const edited = after.split('\n'); let prefix = 0;
  while (prefix < original.length && prefix < edited.length && original[prefix] === edited[prefix]) prefix++;
  let suffix = 0;
  while (suffix < original.length - prefix && suffix < edited.length - prefix && original[original.length - 1 - suffix] === edited[edited.length - 1 - suffix]) suffix++;
  const removed = original.slice(prefix, original.length - suffix); const added = edited.slice(prefix, edited.length - suffix);
  const lines = [...removed.map(text => ({ kind: 'removed', text: '- ' + text })), ...added.map(text => ({ kind: 'added', text: '+ ' + text }))];
  return { lines: lines.slice(0, limit), partial: lines.length > limit, start: prefix + 1 };
}
export function renderChanges(container, before, after) {
  container.replaceChildren(); const result = changedLines(before, after);
  const heading = document.createElement('p'); heading.textContent = result.lines.length ? `相对当前磁盘 · 第 ${result.start} 行起` : '与当前磁盘内容一致'; container.append(heading);
  for (const line of result.lines) { const row = document.createElement('div'); row.className = line.kind; row.textContent = line.text; container.append(row); }
  if (result.partial) { const note = document.createElement('p'); note.textContent = '差异超过 4000 行，仅显示部分；未执行保存。'; container.append(note); }
}
