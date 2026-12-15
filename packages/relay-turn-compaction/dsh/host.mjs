import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync, watch } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { foldNodes, createPolicy, resolveConfig, providerIdsForRelayUrls } from './policy.mjs';

// Resolve shipped APIs from the running installation, including Desktop ASAR.
const installation = process.env.DSH_INSTALL_DIR || (process.resourcesPath && join(process.resourcesPath, 'app.asar/dsh/node_modules/@deepseek-ai/dsh'));
if (!installation) throw new Error('turn-compaction requires DSH_INSTALL_DIR or the Desktop runtime resource path');
const require = createRequire(join(installation, 'package.json'));
const { z } = require('zod');
const schema = require('@deepseek-ai/schemastery');
const { toolPairingBalancedBefore, toolPairingBalancedAfter } = require('@deepseek-ai/dsh-compaction');
export const name = 'turn-compaction';
export const inject = ['compaction', 'sessionProjections'];
const defaults = resolveConfig();
export const Config = schema.object({
  maxAssistantMessages: schema.number().step(1).min(2).default(defaults.maxAssistantMessages),
  retainAssistantMessages: schema.number().step(1).min(1).default(defaults.retainAssistantMessages),
  maxUnits: schema.number().step(1).min(2).default(defaults.maxUnits),
  retainUnits: schema.number().step(1).min(1).default(defaults.retainUnits),
  // NovaDesk provider ids differ per user, so resolve them from the relay
  // endpoint URLs in NovaDesk's providers.json instead of hard-coding an id.
  relayUrls: schema.array(schema.string().required()).default(defaults.relayUrls),
  autoDetectNovaDeskProviders: schema.boolean().default(defaults.autoDetectNovaDeskProviders),
  novadeskProvidersPath: schema.string().default(defaults.novadeskProvidersPath),
  // Optional simple user selection: e.g. providers: ['novadesk'],
  // models: ['*/gpt-6.3-astra']; '*' means every provider/model.
  providers: schema.array(schema.string().required()).default(defaults.providers),
  models: schema.array(schema.string().required()).default(defaults.models),
  routes: schema.array(schema.object({ provider: schema.string().required(), model: schema.string().required() })).default(defaults.routes),
});

// Read only provider ids + endpoint URLs from NovaDesk's providers.json. The
// file also contains API keys: parse it in memory, extract the ids whose URL
// belongs to a configured relay, and retain nothing else. Never log contents.
function novadeskProvidersCandidates(config) {
  const expand = path => path === '~' ? homedir()
    : path.startsWith('~/') || path.startsWith('~\\') ? join(homedir(), path.slice(2)) : path;
  if (config.novadeskProvidersPath) return [expand(config.novadeskProvidersPath)];
  if (process.env.NOVADESK_PROVIDERS_PATH) return [expand(process.env.NOVADESK_PROVIDERS_PATH)];
  const candidates = [];
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg && isAbsolute(xdg)) candidates.push(join(xdg, 'novadesk', 'providers.json'));
  candidates.push(join(homedir(), '.config', 'novadesk', 'providers.json'));
  return [...new Set(candidates)];
}

function createNovaDeskProviderDetector(config, logger) {
  if (!config.autoDetectNovaDeskProviders || !config.relayUrls.length) return () => [];
  let cache = { signature: '', ids: [], error: '' };
  let watching = false;
  const invalidate = () => { cache.signature = ''; };
  const watchCandidates = () => {
    if (watching) return;
    watching = true;
    // Provider add/delete/rename rewrites providers.json. Watch both the
    // file and its folder (atomic replacement can swap the inode), and also
    // stat on every pre-step below, so the next request sees the new id.
    for (const candidate of novadeskProvidersCandidates(config)) {
      for (const target of [candidate, dirname(candidate)]) {
        try {
          const watcher = watch(target, { persistent: false }, invalidate);
          watcher.on('error', () => {});
        } catch { /* stat check below still applies */ }
      }
    }
  };
  return () => {
    watchCandidates();
    try {
      const path = novadeskProvidersCandidates(config).find(candidate => existsSync(candidate));
      if (!path) throw new Error('NovaDesk providers.json not found');
      const stat = statSync(path);
      const signature = [path, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size].join('\0');
      if (signature === cache.signature) return cache.ids;
      if (stat.size > 16 * 1024 * 1024) throw new Error('NovaDesk providers.json is unexpectedly large');
      const data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
      const ids = providerIdsForRelayUrls(data, config.relayUrls);
      const changed = ids.join('\0') !== cache.ids.join('\0');
      cache = { signature, ids, error: '' };
      if (changed) {
        logger.info(ids.length
          ? `turn compaction: relay provider ids resolved from NovaDesk URLs: ${ids.join(', ')}`
          : 'turn compaction: no NovaDesk provider URL matched the configured relay URLs');
      }
      return ids;
    } catch (error) {
      if (cache.error !== error.message) {
        cache.error = error.message;
        cache.signature = '';
        logger.warn(`turn compaction: cannot auto-detect NovaDesk relay providers (${error.message}); manual routes/providers/models still apply`);
      }
      return cache.ids;
    }
  };
}

export async function apply(ctx, input) {
  const config = resolveConfig(input);
  const projection = await ctx.sessionProjections.register({
    key: 'localTurnCompactionSurface', stateVersion: 1,
    stateSchema: z.array(z.object({ seq: z.number().int().nonnegative(), kind: z.string() })),
    init: () => [],
    apply: foldNodes,
  });
  const policy = createPolicy(config, {
    read: session => projection.stateOf(session),
    route: (agent, provider) => { const config = agent.session.requestHeader()?.config; return config && { provider: provider ?? config.provider, model: config.model }; },
    warn: message => ctx.logger.warn(message),
    detectedProviderIds: createNovaDeskProviderDetector(config, ctx.logger),
    balancedBefore: toolPairingBalancedBefore,
    balancedAfter: toolPairingBalancedAfter,
    async compact(start, end, agent, signal) {
      const result = await ctx.compaction.compactRegion(start, end, agent, signal);
      ctx.logger.info(`turn budget compaction: ${agent.session.id}; shadowed ${result.shadowedSeqs.length} nodes`);
      return result;
    },
  });
  ctx.on('agent/pre-step', policy.preStep);
  ctx.on('agent/request-error', policy.requestError);
}
