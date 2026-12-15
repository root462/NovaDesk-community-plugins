import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repositoryRoot = resolve(import.meta.dirname, '..');
const packageJson = JSON.parse(await readFile(resolve(repositoryRoot, 'package.json'), 'utf8'));

describe('NovaDesk plugin metadata', () => {
  it('registers the gateway middleware and existing tool server', async () => {
    expect(packageJson.keywords).toContain('novadesk-plugin');
    expect(packageJson.novadesk.middleware).toBe('./.novadesk-plugin/alux.middleware.js');
    expect(packageJson.exports['./server']).toBe('./.opencode-plugin/index.ts');

    await expect(readFile(resolve(repositoryRoot, packageJson.novadesk.middleware), 'utf8')).resolves.toContain('onRequest');
    await expect(readFile(resolve(repositoryRoot, packageJson.exports['./server']), 'utf8')).resolves.toContain('loadMcpServers');
  });

  it('keeps instruction injection opt-in and supports scoped matching', () => {
    expect(packageJson.novadesk.options.enabled).toBe(true);
    expect(packageJson.novadesk.options.inject_instructions).toBe(false);
    expect(packageJson.novadesk.options.models).toEqual(['*']);
    expect(packageJson.novadesk.options.agents).toEqual([]);
  });

  it('describes the NovaDesk middleware in package metadata', () => {
    expect(packageJson.novadesk.summary.en).toContain('middleware');
    expect(packageJson.novadesk.summary.en).toContain('NovaDesk');
  });
});
