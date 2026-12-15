// 普通脚本而非 module：NovaDesk 的沙盒 iframe 可能具有不透明 origin，module 加载会触发 CORS。
;(async () => {
  const ids = ['bing','ddg','ddg-lite','searxng','wikipedia','github','hackernews','npm','pypi','hex','openlibrary','crossref','arxiv','anysearch','tavily','firecrawl','you','exa','parallel','keenable']
  const scholar = ['openalex','s2','pubmed','europepmc','dblp','zenodo','doaj','chinaxiv','openaire','scholar']
  const keyed = ['brave','zhipu','serpbase','serper','serply','outcrawl','specstream','tapline','searchapi','serpapi','deepseek-tools','perplexity','tinyfish','jina','baidu','doubao','kimi','aliyun','metaso','yuanbao','webz']
  const failureClasses = [
    ['quota','额度/预算耗尽'],
    ['auth','鉴权失败'],
    ['bot-wall','反爬拦截'],
    ['transient','超时/网络/限流'],
    ['invalid-response','解析失败/0 结果'],
    ['unknown','其他未知'],
  ]
  const tools = [
    ['web_search','网页搜索','自动选择来源并在失败时回退'],
    ['advanced_search','高级搜索','按天、周、月或年筛选时间范围'],
    ['multi_search','并发搜索','并发多个来源并合并重复链接'],
    ['platform_search','平台搜索','GitHub、Hacker News、npm、PyPI、Wikipedia'],
    ['domain_search','领域搜索','软件包、图书、论文和代码仓库'],
    ['web_fetch','网页抓取','读取公开网页正文，拦截私网地址'],
    ['research','研究','搜索并抓取最多 3 个页面，生成证据包'],
    ['free_search_test','引擎诊断','对已启用引擎发起真实测试请求'],
    ['cache_search','缓存检索','搜索本进程缓存的结果和正文'],
    ['video_search','视频搜索','Bing Videos 与 DuckDuckGo Videos'],
    ['weather','天气','Open-Meteo 当前天气和最多 7 天预报'],
    ['scholar_fulltext','学术全文','按 DOI、URL 或检索词抓取开放获取全文'],
    ['scholar_citations','引用图谱','按 DOI 查询参考文献与被引论文'],
  ]
  const defaults = {
    mode:'auto',
    searchProfile:'off',
    enabled:ids.filter(x=>x!=='searxng'),
    fallback:['bing','ddg','ddg-lite','anysearch','tavily','you','wikipedia'],
    fallbackOn:failureClasses.map(([id])=>id),
    zhPool:['bing','ddg','wikipedia'],
    enPool:['bing','ddg','ddg-lite'],
    safeSearch:'moderate',
    bingMarket:'',
    blockedDomains:[],
    cache:true,
    cacheMinutes:5,
    extract:'off',
    maxResults:8,
    multiMaxEngines:0,
    multiMinSources:1,
    multiMaxResults:20,
    keylessFirst:true,
    searxngUrl:'',
    tavilyBaseUrl:'',
    perplexityBaseUrl:'',
    perplexityModel:'',
    zhipuSearchEngine:'search_std',
    metasoScope:'webpage',
    yuanbaoMode:0,
    yuanbaoSite:'',
    deepseekBaseUrl:'',
    deepseekSnippetMax:600,
    deepseekSnippetBudget:0,
    deepseekMinScore:0,
    disabledTools:[],
    extraTools:false,
  }
  const $ = id => document.getElementById(id)
  const split = s => s.split(',').map(x=>x.trim()).filter(Boolean)
  const count = (id, value) => { const el = $(id); if (el) el.textContent = String(value) }
  count('badge-total', ids.length + scholar.length + keyed.length)
  count('badge-free', ids.length + scholar.length)
  count('badge-keyed', keyed.length)
  count('badge-tools', tools.length)
  const status = (message, state = 'info') => {
    const el = $('status')
    el.textContent = message
    el.dataset.state = message ? state : ''
  }
  const content = $('content')
  const actions = document.querySelector('.actions')
  let scrollRaf = 0
  const syncScrollMode = () => {
    if (!content) return
    cancelAnimationFrame(scrollRaf)
    scrollRaf = requestAnimationFrame(() => {
      const natural = content.scrollHeight + (actions?.offsetHeight || 0)
      const scrollable = natural > 2300
      content.classList.toggle('scrollable', scrollable)
      if (!scrollable) content.scrollTop = 0
    })
  }
  if (content) content.addEventListener('wheel', event => {
    if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
    const max = content.scrollHeight - content.clientHeight
    if (max <= 0) return
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * content.clientHeight : event.deltaY
    const next = Math.max(0, Math.min(max, content.scrollTop + delta))
    // 内层还能滚动时由内层处理；到达边界后放行默认滚动，让 NovaDesk 设置页继续滚动。
    if (next === content.scrollTop) return
    event.preventDefault()
    content.scrollTop = next
  }, { passive: false })
  let cleanSnapshot = ''
  const snapshot = () => JSON.stringify({
    mode: $('mode').value,
    searchProfile: $('searchProfile').value,
    safeSearch: $('safeSearch').value,
    fallback: $('fallback').value,
    zhPool: $('zhPool').value,
    enPool: $('enPool').value,
    bingMarket: $('bingMarket').value,
    keylessFirst: $('keylessFirst').checked,
    maxResults: $('maxResults').value,
    cacheMinutes: $('cacheMinutes').value,
    cache: $('cache').checked,
    extract: $('extract').checked ? 'simple' : 'off',
    deepseekMinScore: $('deepseekMinScore').value,
    blockedDomains: $('blockedDomains').value,
    multiMaxEngines: $('multiMaxEngines').value,
    multiMinSources: $('multiMinSources').value,
    multiMaxResults: $('multiMaxResults').value,
    fallbackOn: [...$('fallbackOn').querySelectorAll('input:checked')].map(x => x.value),
    engines: [...$('engines').querySelectorAll('input:checked')].map(x => x.value),
    searxngUrl: $('searxngUrl').value,
    tavilyBaseUrl: $('tavilyBaseUrl').value,
    perplexityBaseUrl: $('perplexityBaseUrl').value,
    perplexityModel: $('perplexityModel').value,
    deepseekBaseUrl: $('deepseekBaseUrl').value,
    zhipuSearchEngine: $('zhipuSearchEngine').value,
    metasoScope: $('metasoScope').value,
    yuanbaoMode: $('yuanbaoMode').value,
    yuanbaoSite: $('yuanbaoSite').value,
    deepseekSnippetMax: $('deepseekSnippetMax').value,
    deepseekSnippetBudget: $('deepseekSnippetBudget').value,
    extraTools: $('extraTools').checked,
    disabledTools: [...$('tools').querySelectorAll('input:not(:checked)')].map(x => x.value),
  })
  const refreshDirty = () => {
    const dirty = Boolean(cleanSnapshot) && snapshot() !== cleanSnapshot
    $('dirty').hidden = !dirty
    $('save').classList.toggle('has-changes', dirty)
  }
  try {
    await novadesk.ready
    const o = { ...defaults, ...(await novadesk.options.get() || {}) }
    for (const id of ids) if (![...$('mode').options].some(option => option.value === id)) $('mode').add(new Option(id, id))
    $('engines').innerHTML = ids.map(id=>`<label data-filter-text="${id}"><input type="checkbox" value="${id}">${id}</label>`).join('')
    if ($('scholar')) $('scholar').innerHTML = scholar.map(id=>`<code data-filter-text="${id}">novadesk-free-search-port:${id}</code>`).join('')
    $('keyed').innerHTML = keyed.map(id=>`<code data-filter-text="${id}">novadesk-free-search-port:${id}</code>`).join('')
    $('fallbackOn').innerHTML = failureClasses.map(([id,label])=>`<label><input type="checkbox" value="${id}"><span>${label}</span></label>`).join('')
    $('tools').innerHTML = tools.map(([id,label,hint])=>`<label><input type="checkbox" value="${id}"><span><strong>${label}</strong><small class="hint">${hint}</small></span></label>`).join('')
    const setupFilter = (inputId, clearId, countId, emptyId, boxId) => {
      const input = $(inputId), clear = $(clearId), countEl = $(countId), empty = $(emptyId), box = $(boxId)
      if (!input || !clear || !countEl || !empty || !box) return
      const items = [...box.querySelectorAll('[data-filter-text]')]
      const apply = () => {
        const query = input.value.trim().toLowerCase()
        let shown = 0
        for (const item of items) {
          const match = !query || String(item.dataset.filterText || '').toLowerCase().includes(query)
          item.hidden = !match
          if (match) shown++
        }
        clear.hidden = !query
        countEl.textContent = query ? `显示 ${shown}/${items.length}` : ''
        empty.hidden = !query || shown > 0
        syncScrollMode()
      }
      input.addEventListener('input', apply)
      input.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        input.value = ''
        apply()
        input.focus()
      })
      clear.addEventListener('click', () => {
        input.value = ''
        apply()
        input.focus()
      })
      apply()
    }
    setupFilter('engineFilter', 'engineFilterClear', 'engineFilterCount', 'engineFilterEmpty', 'engines')
    setupFilter('scholarFilter', 'scholarFilterClear', 'scholarFilterCount', 'scholarFilterEmpty', 'scholar')
    setupFilter('keyedFilter', 'keyedFilterClear', 'keyedFilterCount', 'keyedFilterEmpty', 'keyed')
    const render = value => {
      for (const id of ['mode','searchProfile','safeSearch','cacheMinutes','maxResults','bingMarket','multiMaxEngines','multiMinSources','multiMaxResults','deepseekSnippetMax','deepseekSnippetBudget','deepseekMinScore','searxngUrl','tavilyBaseUrl','perplexityBaseUrl','perplexityModel','deepseekBaseUrl','zhipuSearchEngine','metasoScope','yuanbaoMode','yuanbaoSite']) $(id).value = value[id] ?? ''
      if (!['off','fast','balanced','deep'].includes($('searchProfile').value)) $('searchProfile').value = 'off'
      for (const id of ['zhPool','enPool','fallback','blockedDomains']) $(id).value = (value[id] || []).join(', ')
      $('cache').checked = value.cache !== false
      $('extract').checked = value.extract === 'simple'
      $('keylessFirst').checked = value.keylessFirst !== false
      $('extraTools').checked = value.extraTools === true
      $('engines').querySelectorAll('input').forEach(el => el.checked = (value.enabled || []).includes(el.value))
      $('fallbackOn').querySelectorAll('input').forEach(el => el.checked = (value.fallbackOn || defaults.fallbackOn).includes(el.value))
      const disabled = new Set(value.disabledTools || [])
      $('tools').querySelectorAll('input').forEach(el => el.checked = !disabled.has(el.value))
    }
    render(o)
    syncScrollMode()
    document.querySelectorAll('details').forEach(item => item.addEventListener('toggle', syncScrollMode))
    window.addEventListener('resize', syncScrollMode, { passive: true })
    cleanSnapshot = snapshot()
    status('', 'info')
    $('content').addEventListener('input', refreshDirty)
    $('content').addEventListener('change', refreshDirty)
    $('reset').onclick = () => {
      if ($('save').disabled) return
      render(defaults)
      refreshDirty()
      status('已恢复表单默认值；点击「保存设置」后才会写入 NovaDesk。', 'info')
    }
    $('save').onclick = async () => {
      if ($('save').disabled) return
      $('save').disabled = true
      $('reset').disabled = true
      $('save').setAttribute('aria-busy', 'true')
      status('正在保存…', 'info')
      try {
        const next = { ...o }
        for (const id of ['mode','searchProfile','safeSearch','bingMarket','searxngUrl','tavilyBaseUrl','perplexityBaseUrl','perplexityModel','deepseekBaseUrl','zhipuSearchEngine','metasoScope','yuanbaoSite']) next[id] = $(id).value.trim()
        for (const id of ['cacheMinutes','maxResults','multiMaxEngines','multiMinSources','multiMaxResults','deepseekSnippetMax','deepseekSnippetBudget','deepseekMinScore']) next[id] = Number($(id).value)
        next.yuanbaoMode = Number($('yuanbaoMode').value)
        for (const id of ['zhPool','enPool','fallback','blockedDomains']) next[id] = split($(id).value)
        next.cache = $('cache').checked
        next.extract = $('extract').checked ? 'simple' : 'off'
        next.keylessFirst = $('keylessFirst').checked
        next.extraTools = $('extraTools').checked
        next.enabled = [...$('engines').querySelectorAll('input:checked')].map(x=>x.value)
        next.fallbackOn = [...$('fallbackOn').querySelectorAll('input:checked')].map(x=>x.value)
        next.disabledTools = [...$('tools').querySelectorAll('input:not(:checked)')].map(x=>x.value)
        if (!next.enabled.length) throw new Error('请至少启用一个聚合来源')
        if (next.cacheMinutes < 0 || next.cacheMinutes > 60 || next.maxResults < 1 || next.maxResults > 20 || next.deepseekMinScore < 0 || next.deepseekMinScore > 3) throw new Error('缓存时间、结果数量或质量分超出允许范围')
        if (next.multiMaxEngines < 0 || next.multiMaxEngines > 20 || next.multiMinSources < 1 || next.multiMinSources > 10 || next.multiMaxResults < 1 || next.multiMaxResults > 100) throw new Error('Multi 并发参数超出允许范围')
        if (next.deepseekSnippetMax < 0 || next.deepseekSnippetMax > 10000 || next.deepseekSnippetBudget < 0 || next.deepseekSnippetBudget > 100000) throw new Error('DeepSeek 摘要上限或预算超出允许范围')
        if (next.bingMarket && !/^[a-z]{2}-[A-Z]{2}$/.test(next.bingMarket)) throw new Error('Bing 市场应留空或使用 zh-CN / en-US 这类格式')
        if (next.searxngUrl && !/^https?:\/\//i.test(next.searxngUrl)) throw new Error('SearXNG 地址必须以 http:// 或 https:// 开头')
        if (next.enabled.includes('searxng') && !next.searxngUrl) throw new Error('启用 SearXNG 时请填写实例地址')
        if (next.tavilyBaseUrl) {
          let endpoint
          try { endpoint = new URL(next.tavilyBaseUrl) } catch { throw new Error('Tavily 端点格式无效') }
          if (!['http:','https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error('Tavily 端点必须是无凭据的 http(s) 地址')
        }
        if (next.perplexityBaseUrl) {
          let endpoint
          try { endpoint = new URL(next.perplexityBaseUrl) } catch { throw new Error('Perplexity 端点格式无效') }
          if (!['http:','https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error('Perplexity 端点必须是无凭据的 http(s) 地址')
        }
        if (next.deepseekBaseUrl) {
          let endpoint
          try { endpoint = new URL(next.deepseekBaseUrl) } catch { throw new Error('DeepSeek 端点格式无效') }
          if (!['http:','https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error('DeepSeek 端点必须是无凭据的 http(s) 地址')
        }
        await novadesk.options.set(next)
        cleanSnapshot = snapshot()
        refreshDirty()
        status('已保存。请在插件列表中关闭并重新开启此插件，使工具读取新配置；启用扩展工具时会自动检查并补回本插件的 MCP 服务。', 'success')
      } catch (error) { status('保存失败：' + error.message, 'error') }
      finally {
        $('save').disabled = false
        $('reset').disabled = false
        $('save').removeAttribute('aria-busy')
      }
    }
  } catch (error) {
    status('无法加载 NovaDesk 设置桥接：' + error.message, 'error')
    for (const id of ['engines', 'fallbackOn', 'tools', 'keyed']) {
      const el = $(id)
      if (el && !el.childElementCount) el.innerHTML = '<span class="hint">设置桥接不可用，无法加载此区域。</span>'
    }
  }
})()
