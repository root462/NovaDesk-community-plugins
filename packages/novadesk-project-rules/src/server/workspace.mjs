import path from 'node:path';
import { Catalog } from '../projects/catalog.mjs';
import { StateStore } from '../projects/store.mjs';
import { loadSources } from '../projects/sources.mjs';
import { Problem } from '../errors.mjs';
import { projectsAPI } from './projects-api.mjs';
import { DocumentsAPI, validateOperation } from './documents-api.mjs';
import { Operations } from './operations.mjs';

async function readBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new Problem('unsupported-media-type', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Problem('limit', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Problem('invalid-json', 400); }
}

export async function createWorkspace({ stateDir, sourceLoader = loadSources, revealOptions } = {}) {
  const catalog = new Catalog({ store: new StateStore(path.join(stateDir, 'state.json')), sourceLoader });
  await catalog.load();
  const documents = new DocumentsAPI(catalog, { revealOptions });
  let operations;
  return {
    catalog,
    async handle(request, route, send, epoch) {
      operations ??= new Operations(epoch);
      const result = await projectsAPI(catalog, request, route, () => readBody(request));
      if (result) return send(200, { ...result, epoch });
      const graph = route.match(/^\/projects\/([a-f0-9]{64})\/graph$/);
      if (graph && request.method === 'GET') return send(200, await documents.graph(graph[1]));
      const document = route.match(/^\/projects\/([a-f0-9]{64})\/documents\/([^/]{1,128})$/);
      if (document && request.method === 'GET') return send(200, await documents.read(document[1], document[2]));
      const reveal = route.match(/^\/projects\/([a-f0-9]{64})\/documents\/([^/]{1,128})\/reveal$/);
      if (reveal && request.method === 'POST') {
        const body = await readBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new Problem('validation', 422, '资源管理器请求不接受路径或额外参数。');
        return send(200, await documents.reveal(reveal[1], reveal[2]));
      }
      const submit = route.match(/^\/projects\/([a-f0-9]{64})\/operations$/);
      if (submit && request.method === 'POST') {
        documents.project(submit[1]);
        const body = validateOperation(await readBody(request));
        const existing = operations.matching(submit[1], body);
        if (existing) return send(202, existing);
        const target = body.kind === 'create-entry' ? body.entryName : (await documents.node(submit[1], body.documentId)).path;
        return send(202, operations.submit(submit[1], target, body, () => documents.execute(submit[1], body)));
      }
      const operation = route.match(/^\/operations\/([A-Za-z0-9_-]{8,128})$/);
      if (operation && request.method === 'GET') return send(200, operations.get(operation[1]));
      throw new Problem('not-found', 404);
    },
  };
}
