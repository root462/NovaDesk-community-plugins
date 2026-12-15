function hasOwnEntry(map, key) {
  return map !== null && typeof map === 'object' && !Array.isArray(map)
    && Object.prototype.hasOwnProperty.call(map, key);
}

export function onRequest(body, ctx) {
  if (ctx.protocol !== 'responses') return;

  const agent = ctx.caller?.agent ?? ctx.agent;
  const options = ctx.options;
  if (typeof agent !== 'string' || typeof ctx.model !== 'string') return;

  const agentModels = hasOwnEntry(options, 'agentModels') ? options.agentModels : undefined;
  const agentModelMap = hasOwnEntry(agentModels, agent) ? agentModels[agent] : undefined;
  let tier;
  if (hasOwnEntry(agentModelMap, ctx.model)) {
    // 显式条目阻止共享规则回退，包括 passthrough 和无效档位。
    tier = agentModelMap[ctx.model];
  } else {
    const agents = options?.agents;
    const models = options?.models;
    if (!Array.isArray(agents)) return;
    if (!agents.includes(agent) && !(agent !== '' && agents.includes('*'))) return;
    if (!hasOwnEntry(models, ctx.model)) return;
    tier = models[ctx.model];
  }

  if (tier === 'fast' || tier === 'priority') {
    body.service_tier = 'priority';
  } else if (tier === 'ultrafast') {
    body.service_tier = 'ultrafast';
  } else {
    return;
  }
  return body;
}
