import { Problem } from '../errors.mjs';
import path from 'node:path';

export function validateSettings(body) {
  if (!body || Object.keys(body).sort().join() !== 'ignored,scanRoots' || !Array.isArray(body.scanRoots) || body.scanRoots.length > 32 || body.scanRoots.some(value => typeof value !== 'string' || !value || value.length > 4096) || !Array.isArray(body.ignored) || body.ignored.length > 10000 || body.ignored.some(value => typeof value !== 'string' || !value || value.length > 128)) throw new Problem('validation', 422, '设置格式无效。');
  if (body.scanRoots.some(value => !path.isAbsolute(value))) throw new Problem('validation', 422, '扫描目录必须是绝对路径。');
  return body;
}

export async function projectsAPI(catalog, request, route, body) {
  if (route === '/catalog' && request.method === 'GET') return catalog.snapshot();
  if (route === '/refresh' && request.method === 'POST') return catalog.refresh();
  if (route === '/settings' && request.method === 'PUT') return catalog.updateSettings(validateSettings(await body()));
  return null;
}
