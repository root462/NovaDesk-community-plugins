export const ENTRY_NAMES = new Set(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']);
export const EXCLUDED_DIRECTORIES = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.cache', '.venv', 'venv', '__pycache__', '.worktrees']);
export const LIMITS = Object.freeze({ maxEntries: 50000, maxDirectoryDepth: 32, maxDocumentBytes: 1024 * 1024, maxReferenceDepth: 32, maxNodes: 512, maxEdges: 2048, maxTotalBytes: 16 * 1024 * 1024 });

export function budgets(options = {}) {
  return Object.fromEntries(Object.entries(LIMITS).map(([name, maximum]) => [name, Number.isInteger(options[name]) && options[name] >= 0 ? Math.min(options[name], maximum) : maximum]));
}
