import { existsSync } from 'node:fs';

const bundledRuntime = new URL('../../runtime/', import.meta.url);
const runtime = existsSync(bundledRuntime) ? bundledRuntime : new URL('../../../', import.meta.url);

export const {
  createWorktreeHandlers,
  extractDiffPaths,
  loadWorktreeHandlers,
  parseStructuredDiff,
} = await import(new URL('novadesk_plugin/lib/worktree-api.mjs', runtime));
