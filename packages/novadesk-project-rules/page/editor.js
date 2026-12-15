import { api, runOperation, onConnectionFailure } from './api.js';
import { EditorState } from './editor-state.js';
import { renderProjects } from './projects.js';
import { renderRules, renderScanStatus } from './rules.js';
import { defaultEntry } from './navigation.js';
import { renderRelations } from './relations.js';
import { scrollSourceToOffset } from './line-focus.js';
import { renderPreview } from './preview.js';
import { renderChanges } from './changes.js';
import { requestCreation } from './create.js';

const element = id => document.getElementById(id);
const state = new EditorState();
let catalog = { projects: [], sources: [], settings: { scanRoots: [], ignored: [] } };
let project = null;
let graph = null;
let selectedNode = null;
let view = 'source';
let selectionGeneration = 0;
let graphGeneration = 0;
let viewGeneration = 0;
let navigating = false;
let creating = false;
let revealing = false;
let reconnecting = false;
let connectionIssue = null;
let folderState = new Map();
let relationsOpen = false;
const statuses = { clean: '已保存', dirty: '未保存', loading: '读取中…', saving: '正在确认写入…', conflict: '磁盘冲突 · 内容已保留', error: '操作失败 · 内容已保留', unknown: '结果待确认 · 已锁定' };
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button[value]');
    if (button && dialog.contains(button)) { event.preventDefault(); dialog.close(button.value); }
  });
  dialog.querySelector('form').addEventListener('submit', event => event.preventDefault());
}

function message(text = '', notice = false) { const target = element(notice ? 'notice' : 'editor-message'); target.textContent = text; target.hidden = !text; }
onConnectionFailure(error => { connectionIssue = error; message(error.message, true); paintEditor(); });
function paintProjects() { renderProjects(element('projects'), catalog.projects, project?.id, element('search').value, chooseProject); }
function paintRules() {
  if (graph) renderRules(element('rules'), graph, selectedNode?.id, chooseNode, folderState);
  renderScanStatus(element('scan-status'), graph);
  const count = renderRelations(element('relations'), graph, selectedNode?.id, chooseNode);
  element('relations-toggle').textContent = count ? `关联 ${count}` : '关联';
  element('relations-toggle').hidden = !selectedNode;
  element('relations-toggle').setAttribute('aria-expanded', String(relationsOpen && Boolean(selectedNode)));
  element('relations').hidden = !relationsOpen || !selectedNode;
}
function revealFolders(path) {
  const parts = path.split('/');
  for (let depth = 1; depth < parts.length; depth += 1) folderState.set(parts.slice(0, depth).join('/'), true);
}
async function updateGraph(projectId = project.id, selection = selectionGeneration) {
  const generation = ++graphGeneration;
  const result = await api(`/projects/${projectId}/graph`);
  if (generation === graphGeneration && selection === selectionGeneration && project?.id === projectId) {
    graph = result; paintRules();
    if (!selectedNode && !state.document && state.status === 'empty' && !creating) {
      const initial = defaultEntry(graph);
      if (initial) await openNode(initial);
    }
    return true;
  }
  return false;
}
function paintEditor() {
  const document = state.document;
  element('file-path').textContent = document?.path || selectedNode?.path || '尚未打开文件';
  element('file-state').textContent = state.locked ? statuses[state.status] : document ? document.readOnly ? '只读' : statuses[state.status] || '' : '';
  element('save').disabled = !document || document.readOnly || !state.hasUnsaved || state.locked || Boolean(connectionIssue);
  element('source').readOnly = !document || document.readOnly || state.locked || state.status === 'loading';
  element('editor-empty').hidden = Boolean(document);
  for (const name of ['source', 'preview', 'changes']) element(name).hidden = !document || view !== name;
  element('reload-file').hidden = !document || state.locked;
  element('new-entry').disabled = !project || state.locked || Boolean(connectionIssue);
  element('reconnect').hidden = !connectionIssue;
  element('reconnect').disabled = state.locked || creating || reconnecting;
  element('reveal-file').hidden = !selectedNode && !document;
  element('reveal-file').disabled = !document || state.locked || state.status === 'loading' || revealing || Boolean(connectionIssue);
  element('encoding').textContent = document?.readOnly ? '只读 · 原文件未修改' : 'Markdown · UTF-8';
  element('position').textContent = document ? `${state.content.split('\n').length} 行` : '';
  document?.reason && message(document.reason);
}
function setDocument(document) {
  state.loaded(state.generation, document); selectedNode = graph?.nodes.find(node => node.id === document.id) || { id: document.id, path: document.path };
  revealFolders(document.path);
  element('source').value = state.content; view = 'source'; message(document.reason); paintEditor(); paintRules();
  documentViewButtons();
}
function documentViewButtons() { for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === view)); }
async function protect() {
  if (state.locked) { message('当前操作结果尚未确认。请保留内容，不要切换或重复提交。'); return false; }
  if (!state.hasUnsaved) return true;
  const dialog = element('unsaved');
  if (dialog.open) return false;
  const choice = await new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }); dialog.returnValue = 'cancel'; dialog.showModal(); });
  if (choice === 'discard') { state.discard(); return true; }
  if (choice === 'save') return save();
  return false;
}
async function navigate(action) {
  if (connectionIssue) return message(connectionIssue.message, true);
  if (navigating || creating) return;
  navigating = true;
  try { if (await protect()) await action(); } catch (error) { message(error.message); } finally { navigating = false; }
}
async function reconnect() {
  if (state.locked || creating || reconnecting) return;
  reconnecting = true; paintEditor();
  try {
    if (state.hasUnsaved) {
      const dialog = element('reconnect-confirm');
      const choice = await new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }); dialog.returnValue = 'cancel'; dialog.showModal(); });
      if (choice !== 'discard') return;
    }
    if (state.locked || creating) return;
    state.discard(); location.reload();
  } finally { reconnecting = false; paintEditor(); }
}
async function chooseProject(next) {
  if (next.id === project?.id) return;
  return navigate(async () => {
    state.clear(); selectedNode = null; graph = null; project = next; ++selectionGeneration;
    folderState = new Map(); relationsOpen = false;
    element('project-name').textContent = project.name; element('project-path').textContent = project.path;
    element('rules').replaceChildren(); message(); paintProjects(); paintEditor(); paintRules();
    await updateGraph();
  });
}
function focusLine(line) {
  if (!line || !state.document) return;
  view = 'source'; documentViewButtons(); paintEditor();
  const source = element('source'); const lines = source.value.split('\n');
  const index = Math.max(0, Math.min(line - 1, lines.length - 1));
  const offset = lines.slice(0, index).reduce((total, text) => total + text.length + 1, 0);
  source.focus(); source.setSelectionRange(offset, offset + lines[index].length);
  scrollSourceToOffset(source, offset);
}
async function openNode(node, edge, line) {
  state.clear(); selectedNode = node; relationsOpen = false; revealFolders(node.path); message(); paintRules(); paintEditor();
  if (node.status === 'available') {
    const generation = state.beginLoad(); paintEditor();
    try { const result = await api(`/projects/${project.id}/documents/${node.id}`); if (state.loaded(generation, result)) { setDocument(result); focusLine(line); } }
    catch (error) { if (generation === state.generation) { state.status = 'error'; message(error.message); paintEditor(); } }
  } else {
    const labels = { missing: '文件缺失。', external: '项目外引用，仅展示路径；未读取目标内容。', invalid: '路径无法明确解析，未读取。', inaccessible: '无法访问文件。', limited: '达到扫描限制，此文件未完成读取。' };
    message((labels[node.status] || '不可读取。') + (edge ? ` 来自第 ${edge.line} 行：${edge.raw}` : ''));
    if (node.status === 'missing' && node.createPlan?.allowed) {
      const button = document.createElement('button'); button.textContent = '创建并编辑'; button.addEventListener('click', () => createFile({ kind: 'create-reference', documentId: node.id }, node.createPlan)); element('editor-message').append(button);
    }
  }
}
async function chooseNode(node, edge, line) {
  if (node.id === state.document?.id) { if (line) focusLine(line); else element('source').focus(); return; }
  return navigate(() => openNode(node, edge, line));
}
async function revealCurrentFile() {
  if (!state.document || state.locked || state.status === 'loading' || revealing || connectionIssue) return;
  const documentId = state.document.id; const projectId = project.id; const selection = selectionGeneration;
  revealing = true; paintEditor();
  try { await api(`/projects/${projectId}/documents/${documentId}/reveal`, 'POST', {}); }
  catch (error) { if (selection === selectionGeneration && state.document?.id === documentId) message(error.message); }
  finally { revealing = false; paintEditor(); }
}
async function save() {
  if (connectionIssue) { message(connectionIssue.message, true); return false; }
  if (!state.document || state.document.readOnly || state.locked) return false;
  if (!state.hasUnsaved) return true;
  const generation = state.beginSave(); const projectId = project.id; const selection = selectionGeneration; message(); paintEditor();
  try {
    const result = await runOperation(project.id, { kind: 'save', documentId: state.document.id, version: state.document.version, content: state.content }, () => { element('file-state').textContent = '正在确认写入…'; });
    if (state.saved(generation, result)) { element('source').value = state.content; message(); paintEditor(); }
    try { await updateGraph(projectId, selection); }
    catch { if (selection === selectionGeneration) message('文件已保存，但引用图刷新失败。可稍后刷新。'); }
    return true;
  } catch (error) { state.failed(error.code); message(error.message); paintEditor(); return false; }
}
async function refresh() {
  if (state.locked) return message('写入结果待确认，暂不能刷新。', true);
  element('refresh').disabled = true;
  try {
    const result = await api('/refresh', 'POST'); catalog = result; paintProjects();
    element('source-status').textContent = result.sources.map(source => `${({ sessions: '会话', library: 'Library', scan: '目录' })[source.name] || source.name}：${({ ok: '可用', unavailable: '不可用', limited: '覆盖受限' })[source.status]}`).join(' · ');
    message(result.warning, true);
    if (project) await updateGraph();
  } catch (error) { message(error.message, true); }
  finally { element('refresh').disabled = false; }
}
async function showView(next) {
  if (!state.document) return;
  const requestGeneration = ++viewGeneration;
  view = next; documentViewButtons(); paintEditor();
  if (next === 'preview') renderPreview(element('preview'), state.content);
  if (next === 'changes') {
    const generation = state.generation; const content = state.content;
    try { const disk = await api(`/projects/${project.id}/documents/${state.document.id}`); if (generation === state.generation && view === 'changes' && requestGeneration === viewGeneration && content === state.content) renderChanges(element('changes'), disk.content, content); }
    catch (error) { message(error.message); }
  }
}
async function createFile(payload, plan) {
  if (connectionIssue || creating || !await protect()) return;
  if (connectionIssue || state.locked || reconnecting) return;
  creating = true;
  try {
    if (!await requestCreation(element('confirm-create'), plan, payload.entryName)) return;
    if (connectionIssue || state.locked || reconnecting) return;
    state.clear(); state.status = 'saving'; message(); paintEditor();
    const document = await runOperation(project.id, payload);
    setDocument(document);
    try { await updateGraph(); } catch { message('文件已创建，引用图刷新失败。'); }
    const current = catalog.projects.find(item => item.id === project.id); if (current) current.status = 'ready';
    paintProjects();
  } catch (error) { state.failed(error.code); message(error.message); paintEditor(); }
  finally { creating = false; paintEditor(); }
}
async function newEntry() {
  if (connectionIssue || !project || !await protect()) return;
  const dialog = element('entry-picker');
  const choice = await new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }); dialog.returnValue = ''; dialog.showModal(); });
  if (choice !== 'choose') return;
  const entryName = element('entry-name').value;
  await createFile({ kind: 'create-entry', entryName }, { target: project.path.replace(/[\\/]$/, '') + '/' + entryName, directories: [] });
}
async function settings() {
  if (state.locked) return message('请先确认写入结果。', true);
  const dialog = element('settings'); element('scan-roots').value = catalog.settings.scanRoots.join('\n'); element('ignored-projects').replaceChildren();
  for (const id of catalog.settings.ignored) { const label = document.createElement('label'); const input = document.createElement('input'); input.type = 'checkbox'; input.value = id; label.append(input, '重新显示 ' + id.slice(0, 12)); element('ignored-projects').append(label); }
  if (!catalog.settings.ignored.length) element('ignored-projects').textContent = '无';
  element('ignore-current').disabled = !project;
  const result = await new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }); dialog.returnValue = ''; dialog.showModal(); });
  if (result !== 'apply') return;
  const restored = [...dialog.querySelectorAll('#ignored-projects input:checked')].map(input => input.value);
  try { catalog = await api('/settings', 'PUT', { scanRoots: element('scan-roots').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean), ignored: catalog.settings.ignored.filter(id => !restored.includes(id)) }); await refresh(); }
  catch (error) { message(error.message, true); }
}
element('ignore-current').addEventListener('click', async () => {
  element('settings').close('cancel');
  await navigate(async () => {
    catalog = await api('/settings', 'PUT', { ...catalog.settings, ignored: [...new Set([...catalog.settings.ignored, project.id])] });
    state.clear(); project = null; graph = null; selectedNode = null; relationsOpen = false; ++selectionGeneration;
    element('project-name').textContent = '规则文档'; element('project-path').textContent = '选择一个项目'; element('rules').replaceChildren(); message(); paintEditor(); paintProjects(); paintRules();
  });
});
element('source').addEventListener('input', () => {
  let content = element('source').value;
  if (state.document?.content.includes('\r\n') && !/(?<!\r)\n/.test(state.document.content)) content = content.replaceAll('\n', '\r\n');
  state.change(content); paintEditor();
});
element('save').addEventListener('click', save);
element('refresh').addEventListener('click', refresh);
element('reconnect').addEventListener('click', reconnect);
element('search').addEventListener('input', paintProjects);
element('new-entry').addEventListener('click', newEntry);
element('settings-button').addEventListener('click', settings);
element('reveal-file').addEventListener('click', revealCurrentFile);
element('relations-toggle').addEventListener('click', () => { relationsOpen = !relationsOpen; paintRules(); });
element('collapse-projects').addEventListener('click', () => document.querySelector('.workspace').classList.toggle('collapsed'));
element('reload-file').addEventListener('click', () => navigate(async () => {
  const generation = state.beginLoad(); paintEditor();
  try { const document = await api(`/projects/${project.id}/documents/${state.document.id}`); if (state.loaded(generation, document)) setDocument(document); }
  catch (error) { if (generation === state.generation) { state.status = 'error'; message(error.message); paintEditor(); } }
}));
for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => showView(button.dataset.view));
document.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!element('save').disabled) save(); } });
window.addEventListener('beforeunload', event => { if (state.hasUnsaved || state.locked) { event.preventDefault(); event.returnValue = ''; } });
async function checkDisk() {
  if (document.hidden || !state.document || state.locked || navigating || creating) return;
  const generation = state.generation; const baseline = state.document.version;
  try {
    const disk = await api(`/projects/${project.id}/documents/${state.document.id}`);
    if (generation !== state.generation || state.locked || state.document?.version !== baseline) return;
    if (disk.version !== state.document.version) {
      if (state.hasUnsaved) { state.status = 'conflict'; message('磁盘文件已变化，编辑内容已保留。请查看改动或明确放弃后重新读取。'); paintEditor(); }
      else { state.loaded(generation, disk); element('source').value = state.content; paintEditor(); if (view === 'preview') renderPreview(element('preview'), state.content); }
    }
  } catch {}
}
const poll = setInterval(checkDisk, 15000);
window.addEventListener('pagehide', () => clearInterval(poll), { once: true });
paintEditor();
api('/catalog').then(result => { catalog = result; paintProjects(); return refresh(); }).catch(error => message(error.message, true));
