import { associations } from './navigation.js';

const statuses = { missing: '缺失', external: '外部 · 未读取', invalid: '不可解析', inaccessible: '不可访问', limited: '未读取' };

export function renderRelations(container, graph, selected, choose) {
  container.replaceChildren();
  if (!graph || !selected) return 0;
  const related = associations(graph, selected);
  for (const [name, title] of [['incoming', '被引用'], ['outgoing', '引用了']]) {
    const heading = document.createElement('h3'); heading.textContent = title; container.append(heading);
    if (!related[name].length) { const empty = document.createElement('p'); empty.className = 'muted'; empty.textContent = '无'; container.append(empty); }
    for (const { node, edge } of related[name]) {
      const navigable = !['external', 'invalid'].includes(node.status);
      const button = document.createElement(navigable ? 'button' : 'div'); button.className = 'relation';
      const label = document.createElement('span'); label.textContent = `${node.path}${name === 'incoming' ? `:${edge.line}` : ''}`;
      const detail = document.createElement('small');
      const status = statuses[node.status] || '';
      detail.textContent = [name === 'outgoing' ? `第 ${edge.line} 行` : '', status, edge.cycle ? '循环引用' : ''].filter(Boolean).join(' · ');
      button.title = `${edge.raw}\n来源行：${edge.line}`;
      button.append(label, detail);
      if (navigable) button.addEventListener('click', () => choose(node, edge, name === 'incoming' ? edge.line : undefined));
      container.append(button);
    }
  }
  const note = document.createElement('p'); note.className = 'muted'; note.textContent = '关联基于最近一次扫描，未保存修改尚未纳入；不代表 Agent 已加载。'; container.append(note);
  return related.incoming.length + related.outgoing.length;
}
