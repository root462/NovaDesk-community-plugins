import { realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readDocument, identity } from '../files/read-document.mjs';
import { createPlan } from '../files/create-policy.mjs';
import { budgets } from './budgets.mjs';
import { scanEntries } from './entry-scan.mjs';
import { extractReferences } from './references.mjs';
import { resolveReference } from './resolve-reference.mjs';

export async function buildGraph(projectRoot, projectId, options = {}) {
  const root = await realpath(projectRoot);
  const limit = budgets(options);
  const scanned = await scanEntries(root, options);
  const graph = { projectId, roots: [], nodes: [], edges: [], partial: scanned.partial, issues: [...scanned.issues] };
  const report = issue => {
    graph.partial = true;
    if (!graph.issues.includes(issue)) graph.issues.push(issue);
  };
  const nodes = new Map();
  const files = new Map();
  const visited = new Map();
  const outgoing = new Map();
  let bytes = 0;
  const idFor = value => createHash('sha256').update(projectId + '\0' + value).digest('hex');
  const visit = async (resolved, entry, depth, stack) => {
    if (options.signal?.aborted) { report('cancelled'); return undefined; }
    const fileIdentity = resolved.inspected?.exists ? identity(resolved.inspected.stat) : undefined;
    const key = fileIdentity ? files.get(fileIdentity) ?? resolved.key : resolved.key;
    let node = nodes.get(key);
    if (!node) {
      if (nodes.size >= limit.maxNodes) { report('graph-nodes'); return undefined; }
      node = { id: idFor(key), path: resolved.path, status: resolved.status, entry, createPlan: { allowed: false, reason: resolved.reason ?? '', target: resolved.path, directories: [] } };
      if (resolved.status === 'missing') node.createPlan = await createPlan(root, resolved.path);
      nodes.set(key, node);
      if (fileIdentity) files.set(fileIdentity, key);
      graph.nodes.push(node);
    }
    if (entry) node.entry = true;
    if (stack.has(node.id)) return node;
    if (resolved.status === 'inaccessible') report('document-access');
    if (resolved.status !== 'available') return node;
    if (depth > limit.maxReferenceDepth) { if (!visited.has(node.id)) node.status = 'limited'; report('reference-depth'); return node; }
    const cached = visited.get(node.id);
    if (cached && cached.depth <= depth) return node;
    let document = cached?.document;
    if (!document) {
      const size = resolved.inspected.stat.size;
      if (size > BigInt(limit.maxDocumentBytes)) { node.status = 'limited'; report('document-size'); return node; }
      if (bytes + Number(size) > limit.maxTotalBytes) { node.status = 'limited'; report('graph-bytes'); return node; }
      try { document = await readDocument(root, resolved.path); }
      catch (error) { node.status = error.code === 'limit' ? 'limited' : error.code === 'outside-project' ? 'external' : 'inaccessible'; report(error.code === 'limit' ? 'document-size' : 'document-access'); return node; }
      if (document.bytes.length > limit.maxDocumentBytes) { node.status = 'limited'; report('document-size'); return node; }
      if (bytes + document.bytes.length > limit.maxTotalBytes) { node.status = 'limited'; report('graph-bytes'); return node; }
      bytes += document.bytes.length;
    }
    visited.set(node.id, { depth, document });
    node.status = 'available';
    const branch = new Set(stack).add(node.id);
    const references = extractReferences(document.content);
    const existingEdges = outgoing.get(node.id) ?? [];
    outgoing.set(node.id, existingEdges);
    for (const [index, reference] of references.entries()) {
      if (options.signal?.aborted) { report('cancelled'); break; }
      if (!existingEdges[index] && graph.edges.length >= limit.maxEdges) { report('graph-edges'); break; }
      const target = await resolveReference(root, document.path, reference, options);
      const edge = existingEdges[index] ?? { from: node.id, to: '', line: reference.line, kind: reference.kind, raw: reference.raw, cycle: false };
      if (!existingEdges[index]) { existingEdges[index] = edge; graph.edges.push(edge); }
      const child = await visit(target, false, depth + 1, branch);
      if (!child) { graph.edges.splice(graph.edges.indexOf(edge), 1); delete existingEdges[index]; continue; }
      edge.to = child.id;
      edge.cycle ||= branch.has(child.id);
    }
    return node;
  };
  for (const entry of scanned.entries) {
    const resolved = await resolveReference(root, '', { target: entry, kind: 'code' }, options);
    const node = await visit(resolved, true, 0, new Set());
    if (node && !graph.roots.includes(node.id)) graph.roots.push(node.id);
  }
  if (options.signal?.aborted) report('cancelled');
  return graph;
}
