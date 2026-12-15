import { buildDirectoryTree } from './navigation.js';

const labels = { missing: '缺失', inaccessible: '不可访问', limited: '未读取' };
const issueLabels = {
  'entry-limit': '目录项扫描达到数量上限。', 'directory-depth': '部分目录超过扫描深度。',
  'directory-access': '部分子目录无法访问。', cancelled: '本次扫描已中断。',
  'document-size': '部分文档超过读取大小上限。', 'graph-nodes': '关联文档数量达到上限。',
  'graph-edges': '引用关系数量达到上限。', 'reference-depth': '部分引用超过追踪深度。',
  'graph-bytes': '本次文档读取总量达到上限。', 'document-access': '部分文档无法完整读取。',
};

export function renderRules(container, graph, selected, choose, folderState = new Map()) {
  container.replaceChildren();
  function files(directory, parent) {
    for (const node of directory.files) {
      const item = document.createElement('li');
      const button = document.createElement('button'); button.className = 'rule' + (node.id === selected ? ' selected' : '');
      button.dataset.documentId = node.id; button.setAttribute('aria-label', node.path); button.title = node.path;
      button.setAttribute('aria-current', node.id === selected ? 'true' : 'false');
      const title = document.createElement('span'); title.textContent = node.path.split('/').at(-1); button.append(title);
      const label = labels[node.status] || (node.entry ? '入口' : '');
      if (label) { const badge = document.createElement('small'); badge.textContent = label; button.append(badge); }
      button.addEventListener('click', () => choose(node)); item.append(button); parent.append(item);
    }
  }
  function folders(directory, parent) {
    for (const child of directory.directories) {
      const item = document.createElement('li'); const details = document.createElement('details'); details.className = 'directory';
      details.dataset.path = child.path;
      details.open = folderState.get(child.path) ?? !child.path.includes('/');
      details.addEventListener('toggle', () => folderState.set(child.path, details.open));
      const summary = document.createElement('summary'); summary.textContent = child.name; summary.title = child.path;
      const list = document.createElement('ul'); folders(child, list); files(child, list);
      details.append(summary, list); item.append(details); parent.append(item);
    }
  }
  const tree = buildDirectoryTree(graph); const list = document.createElement('ul');
  files(tree, list); folders(tree, list); container.append(list);
  if (!tree.files.length && !tree.directories.length) {
    const empty = document.createElement('p'); empty.className = 'empty';
    empty.textContent = graph.partial ? '暂未发现规则；扫描尚未完成。' : '暂无规则。新建一个空白入口，或保留现状。'; container.append(empty);
  }
}

export function renderScanStatus(container, graph) {
  container.hidden = !graph?.partial; container.replaceChildren();
  if (!graph?.partial) return;
  const summary = document.createElement('summary'); summary.textContent = '扫描未完成';
  const explanation = document.createElement('p'); explanation.textContent = '可能还有未发现的文件；已读取文件的内容不会因此截断。';
  const list = document.createElement('ul');
  for (const code of new Set(graph.issues || [])) {
    if (!Object.hasOwn(issueLabels, code)) continue;
    const item = document.createElement('li'); item.textContent = issueLabels[code]; list.append(item);
  }
  if (!list.children.length) { const item = document.createElement('li'); item.textContent = '部分目录或引用未能完成扫描，可稍后刷新重试。'; list.append(item); }
  container.append(summary, explanation, list);
}
