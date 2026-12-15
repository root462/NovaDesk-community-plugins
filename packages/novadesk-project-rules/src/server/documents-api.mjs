import { Problem } from '../errors.mjs';
import { buildGraph } from '../rules/graph.mjs';
import { readDocument, identity } from '../files/read-document.mjs';
import { inspectPath } from '../files/path-policy.mjs';
import { saveDocument } from '../files/save-document.mjs';
import { createDocument } from '../files/create-document.mjs';
import { ENTRY_NAMES } from '../projects/project-roots.mjs';
import { revealDocument } from '../files/reveal-document.mjs';

export function publicDocument(document, id) {
  return { id, path: document.path, content: document.content, version: document.version, readOnly: document.readOnly, reason: document.reason };
}

export function validateOperation(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.operationId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(body.operationId)) throw new Problem('validation', 422);
  if (typeof body.kind !== 'string' || !['save', 'create-entry', 'create-reference'].includes(body.kind)) throw new Problem('validation', 422);
  const keys = { save: ['content', 'documentId', 'kind', 'operationId', 'version'], 'create-entry': ['entryName', 'kind', 'operationId'], 'create-reference': ['documentId', 'kind', 'operationId'] }[body.kind];
  if (!keys || Object.keys(body).sort().join() !== keys.join()) throw new Problem('validation', 422, '操作字段无效。');
  if (body.kind === 'create-entry' && !ENTRY_NAMES.includes(body.entryName)) throw new Problem('validation', 422);
  if (body.kind !== 'create-entry' && (typeof body.documentId !== 'string' || !body.documentId || body.documentId.length > 128)) throw new Problem('validation', 422);
  if (body.kind === 'save' && (typeof body.version !== 'string' || !body.version || body.version.length > 512 || typeof body.content !== 'string' || body.content.length > 1048576)) throw new Problem('validation', 422);
  return Object.fromEntries(keys.map(key => [key, body[key]]));
}

export class DocumentsAPI {
  constructor(catalog, { revealOptions } = {}) { this.catalog = catalog; this.revealOptions = revealOptions; this.graphs = new Map(); this.generations = new Map(); }
  project(id) {
    const project = this.catalog.projects.get(id);
    if (!project || this.catalog.settings.ignored.includes(id)) throw new Problem('not-found', 404);
    return project;
  }
  async graph(id) {
    const project = this.project(id);
    const generation = (this.generations.get(id) || 0) + 1;
    this.generations.set(id, generation);
    const graph = await buildGraph(project.path, id, { projectRoots: [...this.catalog.projects.values()].map(item => item.path) });
    if (this.generations.get(id) === generation) this.graphs.set(id, graph);
    return graph;
  }
  async node(projectId, documentId) {
    this.project(projectId);
    const graph = this.graphs.get(projectId) || await this.graph(projectId);
    const node = graph.nodes.find(item => item.id === documentId);
    if (!node) throw new Problem('not-found', 404);
    return node;
  }
  async read(projectId, documentId) {
    const project = this.project(projectId);
    const node = await this.node(projectId, documentId);
    if (node.status !== 'available') throw new Problem('unsafe-path', 403, '此文档不能读取。');
    return publicDocument(await readDocument(project.path, node.path), node.id);
  }
  async reveal(projectId, documentId) {
    const project = this.project(projectId);
    const node = await this.node(projectId, documentId);
    if (node.status !== 'available') throw new Problem('unsafe-path', 403, '只能定位当前可读取的项目内文件。');
    return revealDocument(project.path, node.path, { ...this.revealOptions, projectRoots: [...this.catalog.projects.values()].map(item => item.path) });
  }
  async createdResult(projectId, document) {
    try {
      const graph = await this.graph(projectId);
      let node = graph.nodes.find(item => item.path === document.path && item.status === 'available');
      if (!node) {
        const project = this.project(projectId);
        for (const candidate of graph.nodes.filter(item => item.status === 'available')) {
          const inspected = await inspectPath(project.path, candidate.path);
          if (inspected.exists && identity(inspected.stat) === identity(document.stat)) { node = candidate; break; }
        }
      }
      if (!node) throw new Error('result-unavailable');
      return publicDocument(document, node.id);
    } catch { throw new Problem('save-result-unknown', 503, '创建后的文档关系未确认；请勿重试。'); }
  }
  async execute(projectId, body) {
    const project = this.project(projectId);
    if (body.kind === 'create-entry') {
      return this.createdResult(projectId, await createDocument(project.path, body.entryName));
    }
    const node = await this.node(projectId, body.documentId);
    if (body.kind === 'save') {
      if (node.status !== 'available') throw new Problem('unsafe-path', 403);
      return publicDocument(await saveDocument(project.path, node.path, body.version, body.content), node.id);
    }
    if (node.status !== 'missing' || !node.createPlan.allowed) throw new Problem('unsafe-path', 403, '只能按已识别的安全缺失引用创建。');
    return this.createdResult(projectId, await createDocument(project.path, node.path));
  }
}
