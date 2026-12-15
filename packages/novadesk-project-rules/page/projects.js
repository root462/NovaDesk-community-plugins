export const projectStatus = { ready: '有规则', empty: '暂无规则', pending: '待扫描', inaccessible: '不可访问' };
export function renderProjects(container, projects, selected, query, choose) {
  container.replaceChildren();
  const search = query.toLocaleLowerCase();
  for (const project of projects.filter(project => `${project.name} ${project.path}`.toLocaleLowerCase().includes(search))) {
    const button = document.createElement('button'); button.className = 'project' + (project.id === selected ? ' selected' : '');
    button.title = project.path + '\n来源：' + project.sources.join('、'); button.setAttribute('aria-pressed', String(project.id === selected));
    const name = document.createElement('strong'); name.textContent = project.name;
    const status = document.createElement('span'); status.className = 'badge ' + project.status; status.textContent = projectStatus[project.status] + (project.partial ? ' · 未完成' : '');
    const directory = document.createElement('small'); directory.textContent = project.path;
    button.append(name, status, directory); button.addEventListener('click', () => choose(project)); container.append(button);
  }
  if (!container.children.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = query ? '没有匹配项目' : '尚未发现项目。可以在设置中添加扫描父目录。'; container.append(empty); }
}
