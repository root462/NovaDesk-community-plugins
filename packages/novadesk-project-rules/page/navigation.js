const entryOrder = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];
const comparePaths = (first, second) => first.path.localeCompare(second.path, 'en');

export function defaultEntry(graph) {
  const rank = node => entryOrder.includes(node.path) ? entryOrder.indexOf(node.path) : entryOrder.length;
  return graph.nodes.filter(node => node.entry && node.status === 'available' && entryOrder.includes(node.path)).sort((first, second) => rank(first) - rank(second) || comparePaths(first, second))[0];
}

export function buildDirectoryTree(graph) {
  const root = { name: '', path: '', directories: [], files: [] };
  const folders = new Map([['', root]]);
  const displayed = new Set();
  for (const node of graph.nodes) {
    if (displayed.has(node.id) || ['external', 'invalid'].includes(node.status)) continue;
    const parts = node.path.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || /[:\\]/.test(part))) continue;
    displayed.add(node.id);
    let parent = root;
    for (const name of parts.slice(0, -1)) {
      const path = parent.path ? `${parent.path}/${name}` : name;
      if (!folders.has(path)) {
        const directory = { name, path, directories: [], files: [] };
        parent.directories.push(directory); folders.set(path, directory);
      }
      parent = folders.get(path);
    }
    parent.files.push(node);
  }
  for (const directory of folders.values()) {
    directory.directories.sort(comparePaths);
    directory.files.sort((first, second) => Number(second.entry) - Number(first.entry) || comparePaths(first, second));
  }
  return root;
}

export function associations(graph, selected) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const incoming = []; const outgoing = [];
  for (const edge of graph.edges) {
    if (edge.to === selected && nodes.has(edge.from)) incoming.push({ node: nodes.get(edge.from), edge });
    if (edge.from === selected && nodes.has(edge.to)) outgoing.push({ node: nodes.get(edge.to), edge });
  }
  return { incoming, outgoing };
}
