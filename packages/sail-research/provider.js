import manifest from './package.json' with {type:'json'}
import {origin,headers,json,poll,usage,failure} from './api.js'
import {replay} from './stream.js'

const id = 'sail-research'
// USD per million tokens: https://docs.sailresearch.com/pricing
function cost(input, cached, output) {
  return {input,output,cache:{read:cached}}
}
const models = {
  'deepseek-ai/DeepSeek-V4.1-Flash-1017': {name:'DeepSeek V4.1 Flash',
    prices:{asap:cost(0.09,0.006,0.30), balanced:cost(0.07,0.005,0.22), flex:cost(0.05,0.004,0.15)}},
  'deepseek-ai/DeepSeek-V4-Flash-0731': {name:'DeepSeek V4 Flash',
    prices:{asap:cost(0.09,0.02,0.18), balanced:cost(0.07,0.02,0.14), flex:cost(0.05,0.01,0.09)}},
  'moonshotai/Kimi-K3.1-Pro': {name:'Kimi K3.1 Pro',
    prices:{asap:cost(1.50,0.20,10.00), balanced:cost(1.20,0.15,8.00), flex:cost(0.70,0.10,6.00)}},
  'zai-org/GLM-5.3': {name:'GLM 5.3',
    prices:{asap:cost(0.98,0.18,3.08), balanced:cost(0.50,0.12,2.50), flex:cost(0.40,0.08,1.80)}},
  'zai-org/GLM-5.3-Flash': {name:'GLM 5.3 Flash',
    prices:{asap:cost(0.11,0.02,0.35), balanced:cost(0.08,0.02,0.28), flex:cost(0.05,0.01,0.18)}},
  'google/gemma-4-31B-it': {name:'Gemma 4 31B',
    prices:{asap:cost(0.40,0.20,0.60), balanced:cost(0.12,0.08,0.60), flex:cost(0.06,0.02,0.30)}},
  'nvidia/Gemma-4-31B-IT-NVFP4': {name:'Gemma 4 31B NVFP4',
    prices:{asap:cost(0.14,0.07,0.40), balanced:cost(0.11,0.06,0.32), flex:cost(0.07,0.04,0.20)}},
  'google/gemma-4-12B-it': {name:'Gemma 4 12B',
    prices:{asap:cost(0.30,0.15,2.00), balanced:cost(0.10,0.07,2.00), flex:cost(0.05,0.02,1.00)}},
  'Qwen/Qwen3.6-35B-A3B': {name:'Qwen3.6 35B-A3B',
    prices:{flex:cost(0.05,0.02,0.40)}},
}
const tierNames = {asap:'ASAP',balanced:'Balanced',flex:'Flex'}
export default async function sail(input, options) {
  const settings = {...manifest.novadesk.options,...options}
  const tiers = ['asap','balanced','flex']
  const defaultTier = ['adaptive','batch'].includes(settings.mode) ? 'flex' : settings.mode
  if (!tiers.includes(defaultTier)) throw Error('Invalid default Sail tier / Sail 默认档位无效')
  const catalog = {}
  const routes = new Map()
  for (const [model,{name,prices}] of Object.entries(models)) {
    const available = Object.keys(prices)
    catalog[model] = {name,serviceTiers:available,cost:prices[defaultTier] ?? prices.flex}
    routes.set(model,{model,available})
    for (const tier of available) {
      const alias = model + ':' + tier
      // Only a fixed foreground model can promise native Chat and Messages
      // before NovaDesk has seen the request's tier.
      // NovaDesk compares the last path component of the catalog name to the served model.
      const listedName = tierNames[tier]+'/'+model.slice(model.lastIndexOf('/')+1)
      catalog[alias] = {name:listedName,serviceTiers:[tier],cost:prices[tier],
        also:tier === 'flex' ? [] : ['@ai-sdk/openai-compatible','@ai-sdk/anthropic']}
      routes.set(alias,{model,available,tier})
    }
  }
  return {
    config(cfg) {
      cfg.provider ??= {}
      cfg.provider[id] = {name:'Sail Research',npm:'@ai-sdk/openai',api:origin+'/v1',models:catalog}
    },
    auth:{provider:id,methods:[{type:'api',label:'Sail Research API Key'}],usage,
      async loader(getAuth) {
        const {key} = await getAuth()
        if (!key) throw Error('Sign in to Sail Research on the Providers page / 请在供应商页登录 Sail Research')
        return {apiKey:key,baseURL:origin+'/v1',async fetch(url,init) {
          try {
            const path = new URL(url).pathname
            if (init.method !== 'POST') throw failure('Sail requires POST / Sail 只支持 POST',400)
            const params = JSON.parse(init.body)
            const route = routes.get(params.model)
            if (!route) throw failure('Unknown Sail model / 未知 Sail 模型',400)
            params.model = route.model
            let requested = params.service_tier
            const marker = 'novadesk-sail-storage/'
            if (Object.hasOwn(params,'novadesk_sail_stream')) {
              params.stream = params.novadesk_sail_stream
              delete params.novadesk_sail_stream
              if (!params.stream) delete params.stream_options
            }
            if (Array.isArray(params.tools)) {
              const markerTool = params.tools.at(-1)
              const flag = markerTool?.parameters?.properties?.store?.const
              if (markerTool?.name === '__novadesk_sail_storage' && typeof flag === 'boolean') {
                if (!flag) params.store = false
                requested ??= markerTool.parameters.properties.tier?.const
                params.tools.pop()
                if (!params.tools.length) delete params.tools
              }
            }
            if (typeof params.prompt_cache_key === 'string' && params.prompt_cache_key.startsWith(marker)) {
              const [allowStorage,originalKey,originalTier] = JSON.parse(params.prompt_cache_key.slice(marker.length))
              requested ??= originalTier
              if (!allowStorage) params.store = false
              if (originalKey === null) delete params.prompt_cache_key
              else params.prompt_cache_key = originalKey
            }
            if (requested == null || requested === 'auto') {
              requested = route.available.length === 1 ? route.available[0] : defaultTier
            }
            const tier = route.tier ?? (requested === 'default' ? 'asap' : requested)
            if (!route.available.includes(tier)) throw failure('Unsupported tier for this model / 该模型不支持服务档位 '+tier,400)
            if (!['/v1/responses','/v1/messages','/v1/chat/completions'].includes(path) ||
                (tier === 'flex' && path !== '/v1/responses')) throw failure('Unsupported endpoint for this tier / 该档位不支持此接口',400)
            if (tier !== 'flex') {
              const upstreamHeaders = headers(key)
              if (path === '/v1/messages') {
                const incoming = new Headers(init.headers)
                upstreamHeaders['anthropic-version'] = incoming.get('anthropic-version') || '2023-06-01'
                if (incoming.has('anthropic-beta')) upstreamHeaders['anthropic-beta'] = incoming.get('anthropic-beta')
              }
              const response = await fetch(origin+path,{method:'POST',headers:upstreamHeaders,redirect:'error',signal:init.signal,
                body:JSON.stringify({...params,service_tier:tier})})
              return withSentModel(response,route.model)
            }
            const {stream,stream_options,background,service_tier,...payload} = params
            const controller = new AbortController()
            const signal = init.signal ? AbortSignal.any([init.signal,controller.signal]) : controller.signal
            async function flex() {
              const first = await json(key,'/v1/responses',{...payload,background:true,store:true,service_tier:'flex'},signal)
              if (!first.id) throw failure('Sail returned no response ID / Sail 未返回响应 ID')
              return poll(key,'/v1/responses/'+encodeURIComponent(first.id),first,signal)
            }
            const result = flex()
            const response = stream ? replay(result,controller) : Response.json(await result)
            return withSentModel(response,route.model)
          } catch (e) {
            if (init.signal?.aborted) throw e
            return Response.json({error:{message:e.message,type:'sail_error'}},{status:e.status || 502})
          }
        }}
      }
    }
  }
}

function withSentModel(response, model) {
  // NovaDesk compares this wire ID with the model Sail reports in the body.
  const outgoing = new Response(response.body,response)
  outgoing.headers.set('X-NovaDesk-Sent-Model',model)
  return outgoing
}
