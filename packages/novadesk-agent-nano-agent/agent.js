// @entry NovaDesk owns writes and restores the original YAML on disconnect.
export const agent = {
  id: 'nano-agent',
  name: 'nano-agent',
  bin: 'nano-agent',
  config: '~/.nano-agent.yaml',
  format: 'yaml',
  model: 'model',
  prefix: 'novadesk-gateway:',
  library: {
    skills: '~/.nano-agent/skills/extra',
    instructions: '~/.nano-agent/AGENTS.md',
    mcp: '~/.nano-agent/mcp.json',
    mcpFormat: 'claude'
  },
  ua: ['nano-agent'],
  notice: 'Restart nano-agent to reload the gateway catalog.'
}

function settings(model) {
  const endpoints = model.native_endpoints || []
  const responses = endpoints.includes('/v1/responses') ||
    (!endpoints.length && model.id.startsWith('codex/'))
  const protocol = responses ? 'openai-responses'
    : endpoints.includes('/v1/messages') && !endpoints.includes('/v1/chat/completions')
      ? 'anthropic-messages' : 'openai-chat-completions'
  const result = { protocol }
  if (Number.isSafeInteger(model.context) && model.context >= 4096) {
    result.maxContextTokens = model.context
  }
  if (typeof model.images === 'boolean') {
    result.inputCapabilities = { image: model.images, audio: false, video: false }
  }
  if (responses && Array.isArray(model.efforts) && model.efforts.includes('medium')) {
    const levels = {}
    for (const level of ['low', 'medium', 'high', 'max']) {
      if (model.efforts.includes(level)) levels[level] = level
    }
    result.reasoning = { kind: 'effort', levels, effortPath: 'reasoning.effort' }
  }
  return result
}

export function connect({ gateway, model, models = [] }) {
  if (!gateway.url || !gateway.key || !model?.id) throw new Error('Missing gateway or model')
  const catalog = Object.create(null)
  for (const item of [...models, model]) {
    if (item.id) catalog[item.id] = settings(item)
  }
  return {
    'modelProfiles.novadesk-gateway': {
      baseUrl: gateway.url,
      apiKey: gateway.key,
      headers: { 'User-Agent': 'nano-agent' },
      defaultModel: model.id,
      models: catalog
    }
  }
}
