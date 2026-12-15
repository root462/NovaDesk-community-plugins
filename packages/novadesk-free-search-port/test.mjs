import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { ensurePluginMcp, FreeSearchPlugin, pluginStillEnabled, removePluginMcp } from './index.mjs'

const context = () => ({ abort: new AbortController().signal })
const json = value => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
const npmData = { objects: [{ package: { name: 'react', version: '19.0.0', description: 'UI library', links: { npm: 'https://www.npmjs.com/package/react' } } }] }
const originalFetch = globalThis.fetch
const withFetch = async (mock, action) => { globalThis.fetch = mock; try { return await action() } finally { globalThis.fetch = originalFetch } }

test('NovaDesk 只声明 settings 面板，不注册独立插件页面', () => {
  const p = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
  assert.equal(p.novadesk.name, '免费搜索')
  assert.ok(Buffer.byteLength(p.novadesk.name, 'utf8') <= 80)
  assert.match(p.novadesk.summary.zh, /51/)
  assert.match(p.novadesk.summary.zh, /21/)
  assert.ok(Buffer.byteLength(p.novadesk.summary.zh, 'utf8') <= 300)
  assert.ok(p.novadesk.summary.en)
assert.equal(p.version, '0.10.4')
  assert.equal(p.novadesk.panels[0].slot, 'settings')
  assert.equal(p.novadesk.panels[0].file, 'page/index.html')
  assert.equal(p.novadesk.page, undefined)
  assert.match(p.novadesk.icon,/^data:image\/svg\+xml;base64,/)
  const icon=readFileSync(new URL('./page/icon.svg',import.meta.url),'utf8')
  assert.equal(Buffer.from(p.novadesk.icon.split(',')[1],'base64').toString('utf8'),icon)
  assert.ok(icon.length<1_000_000)
  // NovaDesk 的插件检索按 GitHub topic:novadesk-plugin 抓取，npm 侧按 keywords 匹配；
  // 标签缺失时插件在 NovaDesk 的插件搜索里完全不可见。
  assert.ok(p.keywords.includes('novadesk-plugin'))
  assert.ok(p.keywords.includes('novadesk'))
})

test('设置页来源筛选只改变显示，滚轮到边界后联动外层', () => {
  const html = readFileSync(new URL('./page/index.html', import.meta.url), 'utf8')
  const js = readFileSync(new URL('./page/app.js', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./page/style.css', import.meta.url), 'utf8')
  assert.match(html, /id="engineFilter"/)
  assert.match(html, /id="keyedFilter"/)
  assert.match(html, /id="engineFilterEmpty"/)
  assert.match(html, /id="keyedFilterEmpty"/)
  assert.match(js, /data-filter-text="\$\{id\}"/)
  assert.match(js, /item\.hidden = !match/)
  assert.match(js, /countEl\.textContent = query \? `显示 \$\{shown\}\/\$\{items\.length\}` : ''/)
  assert.doesNotMatch(js, /snapshot\(\)[\s\S]{0,600}engineFilter/, 'filter must not enter saved snapshot')
  assert.match(js, /到达边界后放行默认滚动/)
  assert.match(js, /if \(next === content\.scrollTop\) return[\s\S]{0,160}event\.preventDefault\(\)/)
  assert.match(js, /const scrollable = natural > 2300/)
  assert.match(js, /classList\.toggle\('scrollable', scrollable\)/)
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none !important/)
  assert.match(css, /\.content\.scrollable/)
  assert.match(css, /overscroll-behavior:\s*auto/)
})

test('工具注册、定向搜索与缓存命中', async () => {
  const { tool } = await FreeSearchPlugin({}, { enabled: ['npm'], mode: 'npm', extraTools:true })
  assert.equal(Object.keys(tool).length, 13)
  for (const id of ['web_search','advanced_search','multi_search','platform_search','domain_search','web_fetch','research','free_search_test','cache_search','video_search','weather','scholar_fulltext','scholar_citations'])
    assert.match(tool[id].description, /^免费搜索（Free Search）：/, id)
  assert.match(tool.web_fetch.description, /私网/)
  assert.deepEqual(tool.web_search.args.required,['query'])
  assert.throws(()=>tool.web_search.execute({},context()),/Missing required argument: query/)
  let calls = 0
  await withFetch(async () => { calls++; return json(npmData) }, async () => {
    const a = JSON.parse(await tool.platform_search.execute({ query:'react test 1', platform:'npm' },context()))
    const b = JSON.parse(await tool.platform_search.execute({ query:'react test 1', platform:'npm' },context()))
    assert.equal(a.results[0].title,'react · 19.0.0')
    assert.equal(b.cached,true)
    assert.equal(calls,1)
  })
})

test('NovaDesk 原生 search hook 免密钥注册、尊重结果数量', async () => {
  const hooks = await FreeSearchPlugin({}, {enabled:['npm'],mode:'npm'})
  assert.equal(hooks.tool,undefined)
  assert.equal(Object.keys(hooks.search).length,52)
  assert.equal(hooks.search.free.keyOptional,true)
  let calls = 0
  await withFetch(async()=>{ calls++; return json(npmData) },async()=>{
    const pages=await hooks.search.free.execute({query:'novadesk native search',count:1,key:''},context())
    assert.deepEqual(await hooks.search.free.execute({query:'novadesk native search',count:1,key:''},context()), pages)
    assert.equal(calls,1)
    assert.equal(pages.length,1)
    assert.equal(pages[0].title,'react · 19.0.0')
    assert.equal(pages[0].text,'UI library')
  })
})

test('独立原生搜索通道不依赖 MCP，并由 NovaDesk 管理可选密钥', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],keylessFirst:false})
  let authorization=''
  await withFetch(async (_url,init)=>{authorization=init.headers.authorization;return json({results:[{url:'https://example.com/t',title:'Tavily result',content:'snippet'}]})},async()=>{
    const pages=await hooks.search.tavily.execute({query:'native keyed search',count:1,key:'novadesk-stored-key'},context())
    assert.equal(authorization,'Bearer novadesk-stored-key')
    assert.equal(pages[0].title,'Tavily result')
  })
})

test('可选密钥来源默认先走匿名档，显式关闭后才优先使用密钥', async () => {
  const calls=[]
  const mock=async (_url,init)=>{calls.push(init.headers);return json({results:[{url:'https://example.com/keyless',title:'Keyless first',content:'anonymous'}]})}
  const defaults=await FreeSearchPlugin({}, {enabled:[]})
  await withFetch(mock,async()=>{
    const pages=await defaults.search.tavily.execute({query:'keyless default',count:1,key:'stored-key'},context())
    assert.equal(pages[0].title,'Keyless first')
  })
  assert.equal(calls.length,1)
  assert.equal(calls[0].authorization,undefined)
  assert.equal(calls[0]['x-tavily-access-mode'],'keyless')

  calls.length=0
  const keyFirst=await FreeSearchPlugin({}, {enabled:[],keylessFirst:false})
  await withFetch(mock,async()=>{
    await keyFirst.search.tavily.execute({query:'key first',count:1,key:'stored-key'},context())
  })
  assert.equal(calls.length,1)
  assert.equal(calls[0].authorization,'Bearer stored-key')
  assert.equal(calls[0]['x-tavily-access-mode'],undefined)
})

test('NovaDesk 独立搜索通道按密钥隔离冷却与结果缓存', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],keylessFirst:false})
  let calls=0
  await withFetch(async (_url,init)=>{calls++;return init.headers.authorization==='Bearer rejected' ? new Response('invalid',{status:401}) : json({results:[{url:'https://example.com/ok',title:'Account result',content:'verified'}]})},async()=>{
    await assert.rejects(hooks.search.tavily.execute({query:'per-key isolate',count:1,key:'rejected'},context()),e=>e.status===401)
    const pages=await hooks.search.tavily.execute({query:'per-key isolate',count:1,key:'valid'},context())
    assert.equal(pages[0].title,'Account result')
    assert.equal(calls,2)
  })
})

test('SearXNG 直接使用 NovaDesk 搜索 API 配置的实例地址', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  assert.equal(hooks.search.searxng.url,true)
  let requested=''
  await withFetch(async url=>{requested=String(url);return json({results:[{url:'https://example.com/page',title:'SearXNG source',content:'snippet'}]})},async()=>{
    const pages=await hooks.search.searxng.execute({query:'native SearXNG',count:1,url:'https://93.184.216.34'},context())
    assert.equal(pages[0].title,'SearXNG source')
    assert.match(requested,/93\.184\.216\.34\/search\?/)
  })
})

test('原生搜索拒绝带凭据、控制字符或非网页协议的结果链接', async () => {
  const hooks=await FreeSearchPlugin({}, {})
  const bad=['javascript:alert(1)','https://user:pass@example.com/','https://example.com/\u202ehidden']
  await withFetch(async()=>json({objects:bad.map((url,i)=>({package:{name:`bad${i}`,version:'1',links:{npm:url}}}))}),async()=>{
    await assert.rejects(hooks.search.npm.execute({query:'unsafe result links',count:3},context()),/No results/)
  })
})

test('NovaDesk 请求的结果数量参与缓存标识，不会把 1 条命中当成 3 条', async () => {
  const hooks=await FreeSearchPlugin({}, {})
  let calls=0
  await withFetch(async()=>{calls++;return json({objects:[1,2,3].map(i=>({package:{name:`item-${i}`,version:'1',links:{npm:`https://www.npmjs.com/package/item-${i}`}}}))})},async()=>{
    const args={query:'native count cache regression'}
    const one=await hooks.search.npm.execute({...args,count:1},context())
    const three=await hooks.search.npm.execute({...args,count:3},context())
    assert.equal(one.length,1)
    assert.equal(three.length,3)
    assert.equal(calls,2)
  })
})

test('失败回退不会把禁用的引擎当作平台结果', async () => {
  const { tool } = await FreeSearchPlugin({}, { enabled:['bing','npm'], mode:'bing', fallback:['npm'], extraTools:true })
  await withFetch(async url => String(url).includes('bing.com') ? new Response('temporary failure',{status:503}) : json(npmData), async () => {
    const a=JSON.parse(await tool.web_search.execute({query:'fallback test 2'},context()))
    assert.equal(a.engine,'npm')
    assert.equal(a.fallback,true)
    const b=JSON.parse(await tool.platform_search.execute({query:'blocked platform',platform:'github'},context()))
    assert.equal(b.results.length,0)
  })
})

test('并发去重合并两个引擎的来源', async () => {
  const { tool }=await FreeSearchPlugin({}, { enabled:['npm','github'], mode:'multi', enPool:['npm','github'], extraTools:true })
  await withFetch(async url => String(url).includes('npmjs.org') ? json(npmData) : json({items:[{html_url:'https://www.npmjs.com/package/react',full_name:'react',description:'second source'}]}), async () => {
    const r=JSON.parse(await tool.multi_search.execute({query:'merge test 3'},context()))
    assert.equal(r.results.length,1)
    assert.deepEqual(r.results[0].engines.sort(),['github','npm'])
  })
})

test('并发结果按可注册域名轮转，减少单站点占满首屏', async () => {
  const { tool }=await FreeSearchPlugin({}, { enabled:['npm','github'], mode:'multi', enPool:['npm','github'], extraTools:true })
  await withFetch(async url => String(url).includes('npmjs.org')
    ? json({objects:['react','vue'].map(name=>({package:{name,version:'1',links:{npm:`https://www.npmjs.com/package/${name}`}}}))})
    : json({items:[{html_url:'https://github.com/example/project',full_name:'example/project',description:'repository'}]}),async()=>{
      const r=JSON.parse(await tool.multi_search.execute({query:'site diversity test'},context()))
      assert.deepEqual(r.results.map(x=>new URL(x.url).hostname),['www.npmjs.com','github.com','www.npmjs.com'])
    })
})

test('网页抓取拒绝回环地址，且不发起任何网络请求', async () => {
  const { tool }=await FreeSearchPlugin({}, {extraTools:true})
  await withFetch(async () => { throw Error('network must not be called') }, async () => {
    await assert.rejects(tool.web_fetch.execute({url:'http://127.0.0.1/private'},context()),/Private or local/)
    await assert.rejects(tool.web_fetch.execute({url:'http://169.254.169.254/latest/meta-data/'},context()),/Private or local/)
  })
})

test('网页抓取拒绝文档保留地址和映射私网地址', async () => {
  const { tool }=await FreeSearchPlugin({}, {extraTools:true})
  await withFetch(async () => { throw Error('network must not be called') }, async () => {
    for(const url of ['http://192.0.2.1/example','http://198.51.100.7/example','http://203.0.113.9/example','http://[::ffff:127.0.0.1]/','http://[::ffff:7f00:1]/','http://[::ffff:0a00:1]/'])
      await assert.rejects(tool.web_fetch.execute({url},context()),/private|reserved|Private|local/i)
  })
})

test('网页抓取拒绝 NAT64、6to4 与 Teredo 过渡地址', async () => {
  const { tool }=await FreeSearchPlugin({}, {extraTools:true})
  await withFetch(async () => { throw Error('network must not be called') }, async () => {
    for(const url of ['http://[64:ff9b::a9fe:a9fe]/','http://[64:ff9b::808:808]/','http://[64:ff9b:1::1]/','http://[2002:7f00:1::]/','http://[2001::1]/'])
      await assert.rejects(tool.web_fetch.execute({url},context()),/private|reserved|Private|local/i)
  })
})

test('网页抓取仍允许公网 IPv6 与公网 IPv4 映射地址', async () => {
  const { tool }=await FreeSearchPlugin({}, {extraTools:true})
  const seen=[]
  await withFetch(async url => {
    seen.push(String(url))
    return new Response('<html><body>public page</body></html>',{headers:{'content-type':'text/html'}})
  }, async () => {
    for(const url of ['http://[2606:4700:4700::1111]/','http://[::ffff:808:808]/'])
      assert.match(JSON.parse(await tool.web_fetch.execute({url},context())).content,/public page/)
  })
  assert.equal(seen.length,2)
})

test('超大响应被截断前拒绝，而不是读取后静默返回', async () => {
  const { tool }=await FreeSearchPlugin({}, { enabled:['npm'], extraTools:true })
  await withFetch(async () => json({objects:[{package:{name:'x',description:'x'.repeat(2_100_000)}}]}), async () => {
    const r=JSON.parse(await tool.platform_search.execute({query:'large test 4',platform:'npm'},context()))
    assert.equal(r.mode,'failed')
    assert.match(r.failures[0],/Response too large/)
  })
})

test('Parallel MCP 可跳过 SSE 通知并解析带来源的结果', async () => {
  const { tool }=await FreeSearchPlugin({}, { enabled:['parallel'], mode:'parallel', extraTools:true })
  const message={jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:JSON.stringify({results:[{url:'https://example.com/p',title:'Parallel result',excerpts:['evidence']} ]})}]}}
  await withFetch(async () => new Response(`data: ${JSON.stringify({jsonrpc:'2.0',method:'notifications/progress'})}\n\ndata: ${JSON.stringify(message)}\n\n`,{headers:{'content-type':'text/event-stream'}}),async()=>{
    const r=JSON.parse(await tool.web_search.execute({query:'parallel test 5'},context()))
    assert.equal(r.engine,'parallel')
    assert.equal(r.results[0].snippet,'evidence')
  })
})

test('Keenable MCP 正确解析文本格式与发布日期', async () => {
  const { tool }=await FreeSearchPlugin({}, { enabled:['keenable'],mode:'keenable', extraTools:true })
  await withFetch(async () => json({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:'Title: Keenable result\nURL: https://example.com/k\nPublished: 2026-01-01\nSnippets:\npublic source'}]}}),async()=>{
    const r=JSON.parse(await tool.web_search.execute({query:'keenable test 6'},context()))
    assert.equal(r.results[0].title,'Keenable result')
    assert.equal(r.results[0].date,'2026-01-01')
  })
})

test('Hex.pm 与 Open Library 免费来源可解析并参与聚合', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:['hex','openlibrary'],mode:'hex'})
  const requests=[]
  await withFetch(async (url,init)=>{
    requests.push({url:String(url),init})
    if(String(url).includes('hex.pm'))return json([{name:'phoenix',latest_stable_version:'1.7.0',latest_version:'1.7.0',meta:{description:'Web framework'},downloads:{all:123456}}])
    return json({docs:[{key:'/works/OL123W',title:'The Book',author_name:['Ada Lovelace'],first_publish_year:2020,edition_count:3}]})
  },async()=>{
    const hex=await hooks.search.hex.execute({query:'phoenix',count:1},context())
    assert.equal(hex[0].url,'https://hex.pm/packages/phoenix')
    assert.match(hex[0].text,/Web framework/)
    assert.match(hex[0].text,/downloads 123456/)
    const book=await hooks.search.openlibrary.execute({query:'the book',count:1},context())
    assert.equal(book[0].url,'https://openlibrary.org/works/OL123W')
    assert.equal(book[0].age,'2020')
    assert.match(book[0].text,/Ada Lovelace/)
    assert.match(book[0].text,/3 editions/)
    const aggregate=await hooks.search.free.execute({query:'phoenix aggregate',count:1},context())
    assert.equal(aggregate[0].url,'https://hex.pm/packages/phoenix')
  })
  const hexRequest=new URL(requests.find(x=>x.url.includes('hex.pm')).url)
  assert.equal(hexRequest.pathname,'/api/packages')
  assert.equal(hexRequest.searchParams.get('search'),'phoenix')
  assert.equal(hexRequest.searchParams.get('per_page'),'1')
  const bookRequest=new URL(requests.find(x=>x.url.includes('openlibrary.org')).url)
  assert.equal(bookRequest.pathname,'/search.json')
  assert.equal(bookRequest.searchParams.get('limit'),'1')
  assert.match(bookRequest.searchParams.get('fields'),/key,title/)
})

test('research 抓取正文并允许 cache_search 检索证据', async () => {
  const { tool }=await FreeSearchPlugin({}, {enabled:['npm'],mode:'multi',enPool:['npm'],extraTools:true})
  await withFetch(async url => String(url).includes('npmjs.org')
    ? json({objects:[{package:{name:'evidence',version:'1.0',links:{npm:'https://93.184.216.34/page'}}}]})
    : new Response('<html><body>unique-evidence-phrase is a verified statement.</body></html>',{headers:{'content-type':'text/html'}}),async()=>{
      const r=JSON.parse(await tool.research.execute({question:'evidence test 7',depth:1},context()))
      assert.equal(r.documents.length,1)
      assert.match(r.documents[0].content,/unique-evidence-phrase/)
      const cached=JSON.parse(await tool.cache_search.execute({query:'unique-evidence-phrase'},context()))
      assert.equal(cached.documents[0].url,'https://93.184.216.34/page')
    })
})

test('DDG Lite 支持单引号 class 与 href 在前的网页结构', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['ddg-lite'],mode:'ddg-lite',extraTools:true})
  await withFetch(async()=>new Response('<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fddg" class=\'result-link\'>DDG source</a>'),async()=>{
    const r=JSON.parse(await tool.web_search.execute({query:'ddg parser test 8'},context()))
    assert.equal(r.results[0].url,'https://example.com/ddg')
  })
})

test('Bing 结果解包跳转链接并返回真实来源', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['bing'],mode:'bing',extraTools:true})
  const encoded=Buffer.from('https://example.com/source').toString('base64url')
  await withFetch(async()=>new Response(`<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${encoded}">Actual result</a></h2><p>source text</p></li>`),async()=>{
    const r=JSON.parse(await tool.web_search.execute({query:'bing parser test 9'},context()))
    assert.equal(r.results[0].url,'https://example.com/source')
  })
})

test('21 个密钥来源均默认关闭，注册为独立搜索 API 且要求密钥', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  const keyed=['brave','zhipu','serpbase','serper','serply','outcrawl','specstream','tapline','searchapi','serpapi','deepseek-tools','perplexity','tinyfish','jina','baidu','doubao','kimi','aliyun','metaso','yuanbao','webz']
  for(const id of keyed){
    assert.equal(hooks.search[id].keyOptional,false,id)
    assert.match(hooks.search[id].keysURL,/^https:\/\//,id)
  }
  assert.equal(hooks.search.free.keyOptional,true)
  const aggregateIds=['bing','ddg','ddg-lite','searxng','wikipedia','github','hackernews','npm','pypi','hex','openlibrary','crossref','arxiv','anysearch','tavily','firecrawl','you','exa','parallel','keenable']
  assert.equal(Object.keys(hooks.search).length,aggregateIds.length+10+keyed.length+1)
  await withFetch(async()=>{throw Error('network must not be called')},async()=>{
    for(const id of keyed)await assert.rejects(hooks.search[id].execute({query:'missing key',count:1,key:''},context()),/requires an API key/)
  })
})

const keyedCases = [
  ['brave',()=>json({web:{results:[{url:'https://example.com/brave',title:'Brave source',description:'brave snippet',page_age:'2026-01-02T00:00:00Z'}]}}),init=>init.headers['x-subscription-token']==='stored-key'&&String(init.body||'')==='',/example\.com\/brave/],
  ['zhipu',()=>json({search_result:[{link:'https://example.com/zhipu',title:'Zhipu source',content:'zhipu snippet',publish_date:'2026-01-03'}]}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).search_query==='native fixture',/example\.com\/zhipu/],
  ['serpbase',()=>json({status:0,organic:[{link:'https://example.com/serpbase',title:'SerpBase source',snippet:'serpbase snippet'}]}),init=>init.headers['X-API-Key']==='stored-key'&&JSON.parse(init.body).q==='native fixture',/example\.com\/serpbase/],
  ['serper',()=>json({organic:[{link:'https://example.com/serper',title:'Serper source',snippet:'serper snippet',date:'2026-01-06'}]}),init=>init.headers['X-API-KEY']==='stored-key'&&JSON.parse(init.body).q==='native fixture'&&JSON.parse(init.body).num===1&&JSON.parse(init.body).hl==='en'&&JSON.parse(init.body).gl==='us',/example\.com\/serper/],
  ['serply',()=>json({results:[{link:'https://example.com/serply',title:'Serply source',description:'serply snippet'}]}),init=>init.headers['X-Api-Key']==='stored-key'&&String(init.url).includes('q=native+fixture'),/example\.com\/serply/],
  ['outcrawl',()=>json({hits:[{url:'https://example.com/outcrawl',title:'Outcrawl source',snippet:'outcrawl snippet'}]}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).query==='native fixture',/example\.com\/outcrawl/],
  ['specstream',()=>json({data:{sources:[{url:'https://example.com/specstream',title:'SpecStream source',snippet:'specstream snippet',published:'2026-01-04'}]}}),init=>init.headers.authorization==='Bearer stored-key'&&String(init.url).includes('q=native+fixture'),/example\.com\/specstream/],
  ['tapline',()=>json({results:[{url:'https://example.com/tapline',title:'Tapline source',description:'tapline snippet',published_at:'2026-01-08T00:00:00Z'}]}),init=>init.headers['X-API-Key']==='stored-key'&&String(init.url).includes('query=native+fixture'),/example\.com\/tapline/],
  ['serpapi',()=>json({organic_results:[{link:'https://example.com/serpapi',title:'SerpApi source',snippet:'serpapi snippet',date:'2026-01-09'}]}),init=>{const u=new URL(String(init.url));return u.hostname==='serpapi.com'&&u.pathname==='/search.json'&&u.searchParams.get('engine')==='google'&&u.searchParams.get('q')==='native fixture'&&u.searchParams.get('hl')==='en'&&u.searchParams.get('gl')==='us'&&u.searchParams.get('num')===null&&u.searchParams.get('api_key')==='stored-key'},/example\.com\/serpapi/],
  ['deepseek-tools',()=>json({results:[{url:'https://example.com/deepseek',title:'DeepSeek source',summary:'deepseek summary',snippet:'deepseek snippet',date:'2026-01-05T00:00:00Z'}]}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).query==='native fixture',/example\.com\/deepseek/],
  ['perplexity',()=>json({citations:['https://example.com/perplexity'],choices:[{message:{content:'perplexity answer'}}]}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).model==='sonar',/example\.com\/perplexity/],
  ['tinyfish',()=>json({results:[{url:'https://example.com/tinyfish',title:'TinyFish source',snippet:'tinyfish snippet'}]}),init=>init.headers['X-API-Key']==='stored-key'&&String(init.url).includes('query=native+fixture'),/example\.com\/tinyfish/],
  ['jina',()=>json({data:[{url:'https://example.com/jina',title:'Jina source',description:'jina snippet'}]}),init=>init.headers.authorization==='Bearer stored-key'&&String(init.url).includes('q=native+fixture'),/example\.com\/jina/],
  ['baidu',()=>json({references:[{url:'https://example.com/baidu',title:'Baidu source',content:'baidu snippet'}]}),init=>init.headers.authorization==='Bearer stored-key'&&Array.isArray(JSON.parse(init.body).resource_type_filter),/example\.com\/baidu/],
  ['doubao',()=>json({Result:{WebResults:[{Url:'https://example.com/doubao',Title:'Doubao source',Summary:'doubao snippet'}]}}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).SearchType==='web',/example\.com\/doubao/],
  ['kimi',()=>json({search_results:[{url:'https://example.com/kimi',title:'Kimi source',chunks:[{text:'kimi snippet'}]}]}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).text_query==='native fixture',/example\.com\/kimi/],
  ['aliyun',()=>json({result:{content:[{type:'text',text:JSON.stringify({pages:[{url:'https://example.com/aliyun',title:'Aliyun source',snippet:'aliyun snippet'}]})}]}}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).params.name==='search_pro',/example\.com\/aliyun/],
  ['metaso',()=>json({webpages:[{link:'https://example.com/metaso',title:'Metaso source',summary:'metaso snippet'}]}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).scope==='webpage',/example\.com\/metaso/],
  ['yuanbao',()=>json({Response:{Pages:[JSON.stringify({url:'https://example.com/yuanbao',title:'Yuanbao source',passage:'yuanbao snippet'})]}}),init=>init.headers.authorization==='Bearer stored-key'&&JSON.parse(init.body).Query==='native fixture',/example\.com\/yuanbao/],
  ['webz',()=>json({posts:[{url:'https://example.com/webz',title:'Webz source',summary:'webz snippet',published:'2026-01-07T10:00:00Z',thread:{site:'example.com'}}]}),init=>init.headers.authorization==='Bearer stored-key'&&!String(init.url).includes('stored-key')&&String(init.url).includes('/api/news?')&&String(init.url).includes('sort=relevancy'),/example\.com\/webz/],
]

for(const [id,mock,check,urlPattern] of keyedCases){
  test(`${id} 离线响应可解析并正确携带鉴权`,async()=>{
    const hooks=await FreeSearchPlugin({},{enabled:[]})
    let requestInfo=null
    await withFetch(async (url,init)=>{requestInfo={url:String(url),...init};return mock()},async()=>{
      const pages=await hooks.search[id].execute({query:'native fixture',count:1,key:'stored-key'},context())
      assert.ok(check(requestInfo),`${id} request shape`)
      assert.equal(pages.length,1,id)
      assert.match(pages[0].url,urlPattern,id)
      assert.equal(pages[0].age.includes('2026-01'),id==='brave'||id==='zhipu'||id==='serper'||id==='specstream'||id==='tapline'||id==='serpapi'||id==='deepseek-tools'||id==='webz')
    })
  })
}

test('SearchApi 使用 Google SERP 接口、时间过滤并解析跳转 token', async()=>{
  const hooks=await FreeSearchPlugin({},{enabled:[]})
  const calls=[]
  await withFetch(async (url,init)=>{
    calls.push({url:String(url),init})
    if(String(url).includes('engine=google_resolve'))return json({results:[{id:'0',link:'https://example.com/resolved'}]})
    return json({organic_results:[
      {link:'https://www.google.com/goto?url=encrypted',link_token:'TOKEN_A',title:'Wrapped source',snippet:'wrapped snippet',date:'Jan 2, 2026'},
      {link:'https://example.com/direct',title:'Direct source',snippet:'direct snippet',date:'Jan 3, 2026'},
    ]})
  },async()=>{
    const pages=await hooks.search.searchapi.execute({query:'native fixture',count:2,timeRange:'week',key:'stored-key'},context())
    assert.equal(pages.length,2)
    assert.equal(pages[0].url,'https://example.com/resolved')
    assert.equal(pages[0].age,'2026-01-02')
    assert.equal(pages[1].url,'https://example.com/direct')
    assert.equal(pages[1].age,'2026-01-03')
  })
  assert.equal(calls.length,2)
  const search=new URL(calls[0].url)
  assert.equal(search.searchParams.get('engine'),'google')
  assert.equal(search.searchParams.get('num'),'2')
  assert.equal(search.searchParams.get('hl'),'en')
  assert.equal(search.searchParams.get('gl'),'us')
  assert.equal(search.searchParams.get('time_period'),'last_week')
  assert.equal(calls[0].init.headers.authorization,'Bearer stored-key')
  const resolve=new URL(calls[1].url)
  assert.equal(resolve.searchParams.get('engine'),'google_resolve')
  assert.deepEqual(JSON.parse(calls[1].init.body).results,[{link_token:'TOKEN_A',id:'0'}])

  await withFetch(async (url)=>{
    if(String(url).includes('engine=google_resolve'))return new Response('resolve unavailable',{status:500})
    return json({organic_results:[{link:'https://www.google.com/goto?url=fallback',link_token:'TOKEN_B',title:'Fallback',snippet:'kept'}]})
  },async()=>{
    const pages=await hooks.search.searchapi.execute({query:'native fixture fallback',count:1,key:'stored-key'},context())
    assert.equal(pages[0].url,'https://www.google.com/goto?url=fallback')
  })
})

test('SerpApi 使用 Google SERP 接口、tbs 时间过滤并脱敏密钥', async()=>{
  const hooks=await FreeSearchPlugin({},{enabled:[]})
  const calls=[]
  await withFetch(async (url,init)=>{
    calls.push({url:String(url),init})
    return json({organic_results:[
      {link:'https://example.com/serpapi-one',title:'SerpApi source',snippet:'serpapi snippet',date:'Dec 1, 2026'},
      {link:'https://example.com/serpapi-two',title:'SerpApi second',snippet:'second snippet',date:'3 days ago'},
    ]})
  },async()=>{
    const pages=await hooks.search.serpapi.execute({query:'native fixture',count:2,timeRange:'week',key:'stored-key'},context())
    assert.equal(pages.length,2)
    assert.equal(pages[0].url,'https://example.com/serpapi-one')
    assert.equal(pages[0].age,'2026-12-01')
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(pages[1].age))
  })
  assert.equal(calls.length,1,'SerpApi 不做二次解析请求')
  const search=new URL(calls[0].url)
  assert.equal(search.origin+search.pathname,'https://serpapi.com/search.json')
  assert.equal(search.searchParams.get('engine'),'google')
  assert.equal(search.searchParams.get('q'),'native fixture')
  assert.equal(search.searchParams.get('hl'),'en')
  assert.equal(search.searchParams.get('gl'),'us')
  assert.equal(search.searchParams.get('num'),null,'SerpApi 不支持 num 参数')
  assert.equal(search.searchParams.get('tbs'),'qdr:w')
  assert.equal(search.searchParams.get('api_key'),'stored-key')
  assert.equal(calls[0].init.redirect,'error')

  await withFetch(async ()=>{
    const error=new Error('fetch failed: https://serpapi.com/search.json?api_key=stored-key')
    throw error
  },async()=>{
    await assert.rejects(hooks.search.serpapi.execute({query:'native fixture failure',count:1,key:'stored-key'},context()),error=>{
      assert.ok(!String(error.message).includes('stored-key'),'错误信息不得包含密钥')
      assert.match(String(error.message),/SerpApi request failed/)
      return true
    })
  })

  await withFetch(async ()=>new Response('{"error":"Invalid API key"}',{status:401}),async()=>{
    await assert.rejects(hooks.search.serpapi.execute({query:'native fixture unauthorized',count:1,key:'stored-key'},context()),/SerpApi API key is invalid \(HTTP 401\)/)
  })
})

test('Tapline 时间过滤映射为 freshness，密钥只走请求头', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  let request=null
  await withFetch(async (url,init)=>{request={url:String(url),headers:init.headers};return json({results:[{url:'https://example.com/tapline-time',title:'Tapline time',description:'snippet',published_at:'2026-01-08'}]})},async()=>{
    const pages=await hooks.search.tapline.execute({query:'tapline time',count:1,timeRange:'week',key:'stored-key'},context())
    assert.equal(pages[0].url,'https://example.com/tapline-time')
  })
  const u=new URL(request.url)
  assert.equal(u.searchParams.get('freshness'),'past_week')
  assert.equal(u.searchParams.get('query'),'tapline time')
  assert.equal(request.headers['X-API-Key'],'stored-key')
  assert.ok(!request.url.includes('stored-key'))
})

test('Exa 免密钥 MCP 结果按请求的时间窗过滤', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:['exa']})
  const fresh=new Date().toISOString().slice(0,10)
  const body=text=>JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text}]}})
  const content=`Title: Old\nURL: https://example.com/old\nPublished: 2020-01-01\nHighlights:\nold\n\nTitle: Fresh\nURL: https://example.com/fresh\nPublished: ${fresh}\nHighlights:\nfresh`
  await withFetch(async()=>new Response(body(content),{headers:{'content-type':'application/json'}}),async()=>{
    const pages=await hooks.search.exa.execute({query:'exa time window',count:5,key:'',timeRange:'week'},context())
    assert.deepEqual(pages.map(x=>x.url),['https://example.com/fresh'])
  })
  await withFetch(async()=>new Response(body(content),{headers:{'content-type':'application/json'}}),async()=>{
    const pages=await hooks.search.exa.execute({query:'exa no time window',count:5,key:''},context())
    assert.deepEqual(pages.map(x=>x.url),['https://example.com/old','https://example.com/fresh'])
  })
})

test('HTTP 429 错误带 Retry-After 提示', async () => {
  const get=await FreeSearchPlugin({}, {enabled:['openlibrary']})
  await withFetch(async()=>new Response('rate limited',{status:429,headers:{'retry-after':'33'}}),async()=>{
    await assert.rejects(get.search.openlibrary.execute({query:'retry after get',count:1,key:''},context()),/HTTP 429 retry-after: 33s/)
  })
  const post=await FreeSearchPlugin({}, {enabled:[]})
  await withFetch(async()=>new Response('rate limited',{status:429,headers:{'retry-after':'Wed, 21 Oct 2026 07:28:00 GMT'}}),async()=>{
    await assert.rejects(post.search.serper.execute({query:'retry after post',count:1,key:'retry-after-post-key'},context()),/HTTP 429 retry-after: Wed, 21 Oct 2026 07:28:00 GMT/)
  })
})

test('DeepSeek 质量分原样透传，可选最低分过滤且过滤为空时明确报错', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],deepseekMinScore:0})
  const rows=[{url:'https://example.com/ds-high',title:'High',summary:'high text',rerank_score:2.4,authority:3,site_name:'example.com'},{url:'https://example.com/ds-low',title:'Low',snippet:'low text',rerank_score:0.4,authority:-1}]
  await withFetch(async()=>json({results:rows}),async()=>{
    const pages=await hooks.search['deepseek-tools'].execute({query:'deepseek quality',count:2,key:'stored-key'},context())
    assert.equal(pages.length,2)
    assert.match(pages[0].text,/score 2\.4 · authority 3/)
    assert.match(pages[1].text,/score 0\.4 · authority -1/)
    assert.ok(!pages[0].text.includes('score 2.400000'))
  })
  const filtered=await FreeSearchPlugin({}, {enabled:[],deepseekMinScore:1.5})
  await withFetch(async()=>json({results:rows}),async()=>{
    const pages=await filtered.search['deepseek-tools'].execute({query:'deepseek quality high',count:2,key:'stored-key'},context())
    assert.equal(pages.length,1)
    assert.equal(pages[0].url,'https://example.com/ds-high')
  })
  const empty=await FreeSearchPlugin({}, {enabled:[],deepseekMinScore:2.5})
  await withFetch(async()=>json({results:rows}),async()=>{
    await assert.rejects(empty.search['deepseek-tools'].execute({query:'deepseek quality none',count:2,key:'stored-key'},context()),/none of the 2 candidates reached rerank_score 2\.5/)
  })
})

test('Webz.io 新闻搜索：毫秒时间窗、31 天历史标记与 Bearer 鉴权', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  let requested=''
  await withFetch(async url=>{requested=String(url);return json({posts:[{url:'https://example.com/webz-range',title:'Webz range',summary:'range snippet',published:'2026-02-01T00:00:00Z'}]})},async()=>{
    const pages=await hooks.search.webz.execute({query:'webz range',count:5,key:'stored-key'},context())
    assert.equal(pages.length,1)
    assert.equal(pages[0].age,'2026-02-01')
    const u=new URL(requested)
    assert.equal(u.pathname,'/api/news')
    assert.equal(u.searchParams.get('size'),'5')
    assert.equal(u.searchParams.get('sort'),'relevancy')
    assert.equal(u.searchParams.get('allowNewsHistory'),null)
    assert.ok(Math.abs(Number(u.searchParams.get('ts'))-(Date.now()-31*86400000))<60000)
  })
  await withFetch(async()=>json({not_posts:[]}),async()=>{
    await assert.rejects(hooks.search.webz.execute({query:'webz malformed',count:1,key:'stored-key'},context()),/no posts array/)
  })
})

test('新增密钥来源不进入聚合默认池或语言池', async () => {
  const hooks=await FreeSearchPlugin({},{enabled:['brave','tapline','npm'],mode:'multi',enPool:['brave','tapline','npm'],extraTools:true})
  const {tool}=hooks
  await withFetch(async url=>String(url).includes('npmjs.org')?json(npmData):json({web:{results:[]}}),async()=>{
    const r=JSON.parse(await tool.multi_search.execute({query:'aggregate isolation'},context()))
    assert.ok(r.engines.includes('npm'))
    assert.ok(!r.engines.includes('brave'))
    assert.ok(!r.engines.includes('tapline'))
  })
  assert.equal(hooks.search.free.keyOptional,true)
})

test('Serper 结果缺少密钥时不联网，且不进入聚合池', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:['serper','npm'],mode:'multi',enPool:['serper','npm'],extraTools:true})
  assert.equal(hooks.search.serper.keyOptional,false)
  await withFetch(async()=>{throw Error('network must not be called')},async()=>{
    await assert.rejects(hooks.search.serper.execute({query:'serper without key',count:1,key:''},context()),/requires an API key/)
  })
  await withFetch(async url=>String(url).includes('npmjs.org')?json(npmData):json({organic:[]}),async()=>{
    const r=JSON.parse(await hooks.tool.multi_search.execute({query:'serper aggregate isolation'},context()))
    assert.ok(r.engines.includes('npm'))
    assert.ok(!r.engines.includes('serper'))
  })
})

test('Tavily 自定义端点规范化，只把密钥发往该地址', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],keylessFirst:false})
  assert.equal(hooks.search.tavily.url,true)
  let requested=''
  await withFetch(async (url,init)=>{requested=String(url);return json({results:[{url:'https://example.com/tavily-custom',title:'Custom Tavily',content:'custom snippet'}]})},async()=>{
    const pages=await hooks.search.tavily.execute({query:'tavily custom endpoint',count:1,key:'stored-key',url:'https://search.example.com/tavily?token=1#frag'},context())
    assert.equal(requested,'https://search.example.com/tavily/search')
    assert.equal(pages[0].title,'Custom Tavily')
  })
  await withFetch(async()=>{throw Error('network must not be called')},async()=>{
    await assert.rejects(hooks.search.tavily.execute({query:'tavily bad scheme',count:1,key:'stored-key',url:'ftp://search.example.com'},context()),/http\(s\)/)
    await assert.rejects(hooks.search.tavily.execute({query:'tavily bad credentials',count:1,key:'stored-key',url:'https://user:secret@search.example.com'},context()),/credential-free/)
  })
})

test('网页抓取先剥离脚本样式等噪声，正文预算留给内容', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['npm'],mode:'npm',extraTools:true})
  const noise='x'.repeat(20000)
  const html='<html><head><style>'+noise+'</style><script>SCRIPT_NOISE</script></head><body><!--HTML_COMMENT--><noscript>NOSCRIPT_NOISE</noscript><template>TEMPLATE_NOISE</template><p>UNIQUE BODY TEXT</p><img src="data:image/png;base64,'+'A'.repeat(600)+'"></body></html>'
  await withFetch(async()=>new Response(html,{status:200,headers:{'content-type':'text/html'}}),async()=>{
    const r=JSON.parse(await tool.web_fetch.execute({url:'https://93.184.216.34/slim'},context()))
    assert.match(r.content,/UNIQUE BODY TEXT/)
    assert.ok(!r.content.includes('SCRIPT_NOISE'))
    assert.ok(!r.content.includes('NOSCRIPT_NOISE'))
    assert.ok(!r.content.includes('TEMPLATE_NOISE'))
    assert.ok(!r.content.includes('HTML_COMMENT'))
    assert.ok(!r.content.includes('xxxx'))
  })
})

test('抓取正文抽取默认关闭，开启后剔除导航、侧栏与页脚', async () => {
  const page='<html><body><nav class="navbar"><a href="/">NAV_LINK_TEXT</a></nav><div class="sidebar">'+'SIDEBAR_TEXT '.repeat(30)+'</div><article><h1>Title</h1><p>'+'MAIN_CONTENT_SENTENCE '.repeat(30)+'</p></article><footer>FOOTER_TEXT</footer></body></html>'
  const plain=await FreeSearchPlugin({},{enabled:['npm'],mode:'npm',extraTools:true})
  await withFetch(async()=>new Response(page,{status:200,headers:{'content-type':'text/html'}}),async()=>{
    const r=JSON.parse(await plain.tool.web_fetch.execute({url:'https://93.184.216.34/plain'},context()))
    assert.match(r.content,/NAV_LINK_TEXT/)
    assert.match(r.content,/MAIN_CONTENT_SENTENCE/)
  })
  const extracted=await FreeSearchPlugin({},{enabled:['npm'],mode:'npm',extraTools:true,extract:'simple'})
  await withFetch(async()=>new Response(page,{status:200,headers:{'content-type':'text/html'}}),async()=>{
    const r=JSON.parse(await extracted.tool.web_fetch.execute({url:'https://93.184.216.34/extract'},context()))
    assert.match(r.content,/MAIN_CONTENT_SENTENCE/)
    assert.ok(!r.content.includes('NAV_LINK_TEXT'))
    assert.ok(!r.content.includes('SIDEBAR_TEXT'))
    assert.ok(!r.content.includes('FOOTER_TEXT'))
  })
})

test('代码块里的内联标注标签保留标识符，正文内的悬浮按钮仍然整块删除', async () => {
  const page='<html><body><div class="toolbar"><button>TOOLBAR_BUTTON</button></div><article><p>'+'ARTICLE_TEXT '.repeat(40)+'</p><pre><code>const <span> {</span><button class="twoslash-hover">createServer</button><span> }</span> = require(&#x27;node:http&#x27;)<span>;</span></code></pre></article></body></html>'
  const hooks=await FreeSearchPlugin({},{enabled:['npm'],mode:'npm',extraTools:true,extract:'simple'})
  await withFetch(async()=>new Response(page,{status:200,headers:{'content-type':'text/html'}}),async()=>{
    const r=JSON.parse(await hooks.tool.web_fetch.execute({url:'https://93.184.216.34/code'},context()))
    assert.match(r.content,/createServer/)
    assert.match(r.content,/ARTICLE_TEXT/)
    assert.ok(!r.content.includes('TOOLBAR_BUTTON'))
  })
})

test('正文抽取失败时回退原始内容，短页面不受影响', async () => {
  const short='<html><body><nav>SHORT_NAV</nav><p>tiny page</p></body></html>'
  const plugin=await FreeSearchPlugin({},{enabled:['npm'],mode:'npm',extraTools:true,extract:'simple'})
  await withFetch(async()=>new Response(short,{status:200,headers:{'content-type':'text/html'}}),async()=>{
    const r=JSON.parse(await plugin.tool.web_fetch.execute({url:'https://93.184.216.34/tiny'},context()))
    assert.match(r.content,/SHORT_NAV/)
    assert.match(r.content,/tiny page/)
  })
})

test('Perplexity 只在官方域名发送归因头，自定义网关不带插件名', async () => {
  const official=await FreeSearchPlugin({},{enabled:[]})
  let officialHeaders=null
  await withFetch(async(_url,init)=>{officialHeaders=init.headers;return json({citations:['https://example.com/pplx'],choices:[{message:{content:'pplx answer'}}]})},async()=>{
    const pages=await official.search.perplexity.execute({query:'perplexity attribution',count:1,key:'stored-key'},context())
    assert.match(pages[0].url,/example\.com\/pplx/)
  })
  assert.equal(officialHeaders['x-pplx-integration'],'novadesk-free-search')
  const custom=await FreeSearchPlugin({},{enabled:[],perplexityBaseUrl:'http://127.0.0.1:8787/v1'})
  let customHeaders=null
  await withFetch(async(_url,init)=>{customHeaders=init.headers;return json({citations:['https://example.com/gateway'],choices:[{message:{content:'gateway answer'}}]})},async()=>{
    await custom.search.perplexity.execute({query:'perplexity attribution custom',count:1,key:'stored-key'},context())
  })
  assert.equal(customHeaders['x-pplx-integration'],undefined)
  assert.ok(customHeaders.authorization,'custom gateway still authenticated')
})

test('缓存开关关闭后同一查询仍会重新请求来源', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['npm'],mode:'npm',cache:false,extraTools:true})
  let calls=0
  await withFetch(async()=>{calls++;return json(npmData)},async()=>{
    await tool.web_search.execute({query:'cache disabled setting'},context())
    await tool.web_search.execute({query:'cache disabled setting'},context())
    assert.equal(calls,2)
  })
})

test('回退类别被排除时停止换引擎并保留原错误', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['bing','npm'],mode:'bing',fallback:['npm'],fallbackOn:['quota','auth','bot-wall'],extraTools:true})
  let calls=0
  await withFetch(async url=>{calls++;return String(url).includes('bing.com')?new Response('temporary failure',{status:503}):json(npmData)},async()=>{
    await assert.rejects(tool.web_search.execute({query:'fallback class setting'},context()),/Search stopped after bing failed \[transient\]: HTTP 503/)
    assert.equal(calls,2)
  })
})

test('Multi 并发上限限制同时启动的来源数量', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['npm','github','pypi'],mode:'multi',enPool:['npm','github','pypi'],multiMaxEngines:1,multiMinSources:1,extraTools:true})
  let calls=0
  await withFetch(async url=>{
    calls++
    if(String(url).includes('npmjs.org'))return json(npmData)
    if(String(url).includes('github.com'))return json({items:[{html_url:'https://github.com/example/limited',full_name:'example/limited',description:'repo'}]})
    return json({info:{name:'pypi-item',version:'1.0',summary:'package',package_url:'https://pypi.org/project/pypi-item/'}})
  },async()=>{
    const r=JSON.parse(await tool.multi_search.execute({query:'multi limit setting'},context()))
    assert.equal(calls,1)
    assert.deepEqual(r.engines,['npm'])
  })
})

test('搜索强度 deep 在 Auto 下启用多引擎，未配置并发上限时默认 6 个来源', async () => {
  const engines=['wikipedia','github','hackernews','npm','pypi','hex','openlibrary']
  const {tool}=await FreeSearchPlugin({}, {enabled:engines,mode:'auto',enPool:engines,searchProfile:'deep',multiMinSources:1,extraTools:true})
  let calls=0
  await withFetch(async url=>{
    calls++
    const host=new URL(String(url)).hostname
    if(host.endsWith('wikipedia.org'))return json({query:{pages:{1:{title:'Wiki result',extract:'wiki snippet'}}}})
    if(host==='api.github.com')return json({items:[{html_url:'https://example.com/github',full_name:'example/github',description:'repo'}]})
    if(host==='hn.algolia.com')return json({hits:[{url:'https://example.com/hn',title:'HN result',points:1,num_comments:0}]})
    if(host==='registry.npmjs.org')return json(npmData)
    if(host==='pypi.org')return json({info:{name:'pypi-item',version:'1.0',summary:'package',package_url:'https://example.com/pypi'}})
    if(host==='hex.pm')return json([{name:'hexpkg',latest_stable_version:'1.0.0',downloads:{all:10},meta:{description:'hex package'}}])
    if(host==='openlibrary.org')return json({docs:[{key:'OL123W',title:'Book result',edition_count:1}]})
    throw Error(`unexpected request: ${url}`)
  },async()=>{
    const r=JSON.parse(await tool.web_search.execute({query:'profile deep default ceiling'},context()))
    assert.equal(r.mode,'multi')
    assert.equal(r.engines.length,6)
    assert.equal(calls,6)
  })
})

test('搜索强度 fast 覆盖 Multi，点名引擎与显式 multi_search 不受档位影响', async () => {
  const fast=await FreeSearchPlugin({}, {enabled:['npm','github'],mode:'multi',enPool:['npm','github'],searchProfile:'fast',extraTools:true})
  let fastCalls=0
  await withFetch(async()=>{fastCalls++;return json(npmData)},async()=>{
    const r=JSON.parse(await fast.tool.web_search.execute({query:'profile fast override'},context()))
    assert.equal(r.mode,'single')
    assert.equal(r.engine,'npm')
    assert.equal(fastCalls,1)
  })

  const explicit=await FreeSearchPlugin({}, {enabled:['npm','github'],mode:'auto',searchProfile:'deep',extraTools:true})
  let explicitCalls=0
  await withFetch(async()=>{explicitCalls++;return json(npmData)},async()=>{
    const r=JSON.parse(await explicit.tool.web_search.execute({query:'profile explicit engine',engine:'npm'},context()))
    assert.equal(r.mode,'single')
    assert.equal(r.engine,'npm')
    assert.equal(explicitCalls,1)
  })

  let multiCalls=0
  await withFetch(async url=>{
    multiCalls++
    return String(url).includes('npmjs.org')
      ? json({objects:[{package:{name:'react',version:'1',links:{npm:'https://www.npmjs.com/package/react'}}}]})
      : json({items:[{html_url:'https://github.com/example/explicit',full_name:'example/explicit',description:'repo'}]})
  },async()=>{
    const r=JSON.parse(await fast.tool.multi_search.execute({query:'profile explicit multi'},context()))
    assert.equal(r.mode,'multi')
    assert.equal(multiCalls,2)
  })
})

test('搜索强度设置默认 off，并参与设置页保存快照', () => {
  const html=readFileSync(new URL('./page/index.html',import.meta.url),'utf8')
  const js=readFileSync(new URL('./page/app.js',import.meta.url),'utf8')
  assert.match(html,/id="searchProfile"/)
  assert.match(html,/value="deep"/)
  assert.match(js,/searchProfile:'off'/)
  assert.match(js,/searchProfile: \$\('searchProfile'\)\.value/)
  assert.match(js,/'mode','searchProfile','safeSearch'/)
})

test('Multi 目标成功源数不足时用池外来源补跑，并限制合并结果数', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['npm','github'],mode:'multi',enPool:['npm'],multiMaxEngines:1,multiMinSources:2,multiMaxResults:1,extraTools:true})
  await withFetch(async url=>String(url).includes('npmjs.org')
    ? json({objects:[{package:{name:'react',version:'1',links:{npm:'https://www.npmjs.com/package/react'}}}]})
    : json({items:[{html_url:'https://github.com/example/topup',full_name:'example/topup',description:'repo'}]}),async()=>{
      const r=JSON.parse(await tool.multi_search.execute({query:'multi topup setting'},context()))
      assert.deepEqual(r.engines.sort(),['github','npm'])
      assert.equal(r.results.length,1)
    })
})

test('Bing 市场设置写入 mkt 与 Accept-Language', async () => {
  const {tool}=await FreeSearchPlugin({}, {enabled:['bing'],mode:'bing',bingMarket:'en-US',extraTools:true})
  let requested='',language=''
  await withFetch(async (url,init)=>{requested=String(url);language=init.headers['Accept-Language'];return new Response('<li class="b_algo"><h2><a href="https://example.com/market">Market result</a></h2><p>snippet</p></li>')},async()=>{
    const r=JSON.parse(await tool.web_search.execute({query:'market setting'},context()))
    assert.equal(new URL(requested).searchParams.get('mkt'),'en-US')
    assert.equal(language,'en-US')
    assert.equal(r.results[0].url,'https://example.com/market')
  })
})

test('智谱搜索档位与搜狗数量档写入请求体', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],zhipuSearchEngine:'search_pro_sogou'})
  let body
  await withFetch(async (_url,init)=>{body=JSON.parse(init.body);return json({search_result:[{link:'https://example.com/zhipu-mode',title:'Zhipu mode',content:'snippet'}]})},async()=>{
    const pages=await hooks.search.zhipu.execute({query:'zhipu engine setting',count:6,key:'stored-key'},context())
    assert.equal(body.search_engine,'search_pro_sogou')
    assert.equal(body.count,10)
    assert.equal(pages[0].url,'https://example.com/zhipu-mode')
  })
})

test('秘塔搜索范围映射到对应结果数组', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],metasoScope:'scholar'})
  let body
  await withFetch(async (_url,init)=>{body=JSON.parse(init.body);return json({scholars:[{link:'https://example.com/metaso-scholar',title:'Scholar',snippet:'paper'}]})},async()=>{
    const pages=await hooks.search.metaso.execute({query:'metaso scope setting',count:1,key:'stored-key'},context())
    assert.equal(body.scope,'scholar')
    assert.equal(pages[0].url,'https://example.com/metaso-scholar')
  })
})

test('腾讯元宝模式与限定站点写入请求体', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],yuanbaoMode:1,yuanbaoSite:'qq.com'})
  let body
  await withFetch(async (_url,init)=>{body=JSON.parse(init.body);return json({Response:{Pages:[JSON.stringify({url:'https://example.com/yuanbao-mode',title:'Yuanbao mode',passage:'snippet'})]}})},async()=>{
    const pages=await hooks.search.yuanbao.execute({query:'yuanbao setting',count:1,key:'stored-key'},context())
    assert.equal(body.Mode,1)
    assert.equal(body.Site,'qq.com')
    assert.equal(pages[0].url,'https://example.com/yuanbao-mode')
  })
})

test('DeepSeek 搜索端点规范化、摘要上限与总预算生效', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],deepseekSnippetMax:4,deepseekSnippetBudget:8})
  let requested=''
  await withFetch(async (url)=>{requested=String(url);return json({results:[
    {url:'https://example.com/ds-a',title:'A',snippet:'abcdefghij'},
    {url:'https://example.com/ds-b',title:'B',snippet:'klmnopqrst'},
  ]})},async()=>{
    const pages=await hooks.search['deepseek-tools'].execute({query:'deepseek endpoint setting',count:2,key:'stored-key',url:'https://gateway.example.com/v1'},context())
    assert.equal(requested,'https://gateway.example.com/v1/tools/search')
    assert.deepEqual(pages.map(x=>x.text),['abcd','klmn'])
  })
  await withFetch(async()=>{throw Error('network must not be called')},async()=>{
    await assert.rejects(hooks.search['deepseek-tools'].execute({query:'deepseek bad endpoint',count:1,key:'stored-key',url:'ftp://gateway.example.com'},context()),/http\(s\)/)
    await assert.rejects(hooks.search['deepseek-tools'].execute({query:'deepseek bad credentials',count:1,key:'stored-key',url:'https://user:pw@gateway.example.com'},context()),/credential-free/)
  })
})

test('扩展工具可单独关闭，未勾选的工具不会注册', async () => {
  const {tool}=await FreeSearchPlugin({}, {extraTools:true,disabledTools:['weather','video_search','unknown-tool']})
  assert.equal(tool.weather,undefined)
  assert.equal(tool.video_search,undefined)
  assert.ok(tool.web_search)
  assert.equal(Object.keys(tool).length,11)
})

test('Crossref 对完整 DOI 做精确查询，并拒绝返回其他作品', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:['crossref']})
  let requested=''
  await withFetch(async url=>{requested=String(url);return json({message:{DOI:'10.1000/xyz',title:['Exact DOI work'],issued:{'date-parts':[[2024]]}}})},async()=>{
    const pages=await hooks.search.crossref.execute({query:'https://doi.org/10.1000/XYZ',count:1,key:''},context())
    assert.equal(requested,'https://api.crossref.org/works/10.1000%2Fxyz')
    assert.equal(pages[0].title,'Exact DOI work')
    assert.equal(pages[0].age,'2024-01-01')
  })
  await withFetch(async()=>json({message:{DOI:'10.1000/other',title:['Wrong work']}}),async()=>{
    await assert.rejects(hooks.search.crossref.execute({query:'10.1000/xyz',count:1,key:''},context()),/different work than requested/)
  })
})

test('arXiv 对完整标识符使用 id_list，并校验返回论文', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:['arxiv']})
  const atom = id => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/${id}</id><title>Exact arXiv paper</title><summary>abstract</summary><published>2024-01-02T00:00:00Z</published></entry></feed>`
  let requested=''
  await withFetch(async url=>{requested=String(url);return new Response(atom('2401.12345v2'),{status:200,headers:{'content-type':'application/atom+xml'}})},async()=>{
    const pages=await hooks.search.arxiv.execute({query:'arXiv:2401.12345v2',count:1,key:''},context())
    assert.match(requested,/id_list=2401\.12345v2/)
    assert.equal(pages[0].title,'Exact arXiv paper')
  })
  await withFetch(async()=>new Response(atom('2401.99999'),{status:200,headers:{'content-type':'application/atom+xml'}}),async()=>{
    await assert.rejects(hooks.search.arxiv.execute({query:'2401.12345',count:1,key:''},context()),/instead of 2401\.12345/)
  })
  await withFetch(async()=>new Response('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>',{status:200,headers:{'content-type':'application/atom+xml'}}),async()=>{
    await assert.rejects(hooks.search.arxiv.execute({query:'2401.12345',count:1,key:''},context()),/No results/)
  })
})

test('Crossref/arXiv 返回学术元数据（作者、期刊、DOI、引用数、开放获取链接）', async () => {
  const crossref=await FreeSearchPlugin({}, {enabled:['crossref','arxiv'],extraTools:true})
  await withFetch(async()=>json({message:{items:[{
    DOI:'10.1000/abc',
    title:['Scholar work'],
    URL:'https://doi.org/10.1000/abc',
    author:[{given:'Ada',family:'Lovelace'},{given:'Alan',family:'Turing'}],
    'container-title':['Journal of Tests'],
    'is-referenced-by-count':42,
    issued:{'date-parts':[[2024]]},
    link:[{URL:'https://example.com/paper.pdf','content-type':'application/pdf'}],
    abstract:'<jats:p>An abstract.</jats:p>',
  }]}}),async()=>{
    const pages=await crossref.search.crossref.execute({query:'scholar work',count:1,key:''},context())
    assert.equal(pages[0].text,'An abstract. [Ada Lovelace, Alan Turing · Journal of Tests · cited 42 · doi:10.1000/abc · OA: https://example.com/paper.pdf]')
  })
  await withFetch(async()=>json({message:{items:[{
    DOI:'10.1000/abc', title:['Scholar work'], URL:'https://doi.org/10.1000/abc',
    author:[{given:'Ada',family:'Lovelace'}], 'container-title':['Journal of Tests'],
    'is-referenced-by-count':7, issued:{'date-parts':[[2024]]},
  }]}}),async()=>{
    const r=JSON.parse(await crossref.tool.domain_search.execute({query:'scholar structured',source:'crossref'},context()))
    const hit=r.results[0]
    assert.deepEqual(hit.authors,['Ada Lovelace'])
    assert.equal(hit.venue,'Journal of Tests')
    assert.equal(hit.doi,'10.1000/abc')
    assert.equal(hit.citations,7)
  })
  const atom='<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2401.12345</id><title>Paper</title><summary>abs</summary><published>2024-01-02T00:00:00Z</published><author><name>Ada Lovelace</name></author><author><name>Alan Turing</name></author><arxiv:doi>10.1000/xyz</arxiv:doi><link title="pdf" href="https://arxiv.org/pdf/2401.12345"/></entry></feed>'
  await withFetch(async()=>new Response(atom,{status:200,headers:{'content-type':'application/atom+xml'}}),async()=>{
    const r=JSON.parse(await crossref.tool.domain_search.execute({query:'2401.12345',source:'arxiv'},context()))
    const hit=r.results[0]
    assert.deepEqual(hit.authors,['Ada Lovelace','Alan Turing'])
    assert.equal(hit.doi,'10.1000/xyz')
    assert.equal(hit.oaUrl,'https://arxiv.org/pdf/2401.12345')
  })
})

test('学术来源注册为独立搜索 API，默认不进入网页聚合池', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  const ids=['openalex','s2','pubmed','europepmc','dblp','zenodo','doaj','chinaxiv','openaire','scholar']
  for(const id of ids){
    assert.equal(hooks.search[id].keyOptional,true,id)
    assert.match(hooks.search[id].name,/Free Search$/,id)
  }
  assert.equal(Object.keys(hooks.search).length,52)
})

test('OpenAlex 与 Semantic Scholar 离线结果带 DOI、作者、引用与 OA 链接', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  const openalex={results:[{id:'https://openalex.org/W1',doi:'https://doi.org/10.1001/openalex',display_name:'OpenAlex paper',publication_year:2024,cited_by_count:12,authorships:[{author:{display_name:'Ada Lovelace'}}],primary_location:{source:{display_name:'Journal of Tests'}},best_oa_location:{pdf_url:'https://example.com/openalex.pdf'},abstract_inverted_index:{Hello:[0],world:[1]}}]}
  const s2={data:[{paperId:'abc',title:'S2 paper',year:2023,abstract:'abstract',citationCount:5,authors:[{name:'Grace Hopper'}],venue:'Conf',externalIds:{DOI:'10.1002/s2'},openAccessPdf:{url:'https://example.com/s2.pdf'},url:'https://example.com/s2'}]}
  await withFetch(async url=>{
    if(String(url).includes('api.openalex.org'))return json(openalex)
    if(String(url).includes('api.semanticscholar.org'))return json(s2)
    throw Error(`unexpected ${url}`)
  },async()=>{
    const a=await hooks.search.openalex.execute({query:'openalex fixture',count:1,key:''},context())
    assert.equal(a[0].title,'OpenAlex paper')
    assert.match(a[0].text,/doi:10\.1001\/openalex/)
    assert.match(a[0].text,/Ada Lovelace/)
    assert.match(a[0].text,/OA: https:\/\/example\.com\/openalex\.pdf/)
    const b=await hooks.search.s2.execute({query:'s2 fixture',count:1,key:''},context())
    assert.equal(b[0].title,'S2 paper')
    assert.match(b[0].text,/doi:10\.1002\/s2/)
    assert.match(b[0].text,/cited 5/)
  })
})

test('PubMed、Europe PMC、dblp、Zenodo、DOAJ、ChinaXiv 与 OpenAIRE 可解析', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  const responses={
    'esearch.fcgi':{esearchresult:{idlist:['123']}},
    'esummary.fcgi':{result:{'123':{title:'PubMed paper',source:'J',pubdate:'2022',authors:[{name:'C'}],articleids:[{idtype:'doi',value:'10.1003/pubmed'},{idtype:'pmc',value:'PMC1'}],fulljournalname:'Journal'}}},
    'europepmc':{resultList:{result:[{source:'MED',id:'1',doi:'10.1004/epmc',title:'Europe PMC paper',abstractText:'abstract',firstPublicationDate:'2021-01-01',authorString:'D, E',journalTitle:'J',citedByCount:3,isOpenAccess:'Y',pmcid:'PMC2'}]}},
    'dblp.org':{result:{hits:{hit:[{info:{title:'DBLP paper',venue:'ICSE',year:'2020',doi:'10.1005/dblp',authors:{author:[{text:'F'}]}}}]}}},
    'zenodo.org':{hits:{hits:[{id:1,metadata:{title:'Zenodo paper',publication_date:'2019-01-01',creators:[{name:'G'}],doi:'10.1006/zenodo'},files:[{key:'paper.pdf',links:{self:'https://example.com/zenodo.pdf'}}]}]}},
    'doaj.org':{results:[{bibjson:{title:'DOAJ paper',year:'2018',link:[{url:'https://example.com/doaj'}],identifier:[{type:'doi',id:'10.1007/doaj'}],author:[{name:'H'}],journal:{title:'J'}}}]},
    'chinarxiv.org':{data:[{title:'ChinaXiv paper',abstract:'abstract',date:'2017-01-01',authors:['I'],_links:{self:'/abs/1',pdf:'/pdf/1'}}]},
    'api.openaire.eu':{response:{results:{result:[{metadata:{'oaf:entity':{'oaf:result':{title:{$:'OpenAIRE paper'},description:{$:'abstract'},dateofacceptance:{$:'2016-01-01'},creator:[{$:'J'}],children:{instance:[{url:[{$:'https://example.com/openaire'}],alternateidentifier:[{'@classid':'doi','$':'10.1008/openaire'}]}]},measure:[{'@id':'citationCount','@score':'2'}]}}}}]}}},
  }
  await withFetch(async url=>{
    const target=String(url)
    for(const [key,value] of Object.entries(responses))if(target.includes(key))return json(value)
    throw Error(`unexpected ${target}`)
  },async()=>{
    const cases=[['pubmed','PubMed paper','10.1003/pubmed'],['europepmc','Europe PMC paper','10.1004/epmc'],['dblp','DBLP paper','10.1005/dblp'],['zenodo','Zenodo paper','10.1006/zenodo'],['doaj','DOAJ paper','10.1007/doaj'],['chinaxiv','ChinaXiv paper',''],['openaire','OpenAIRE paper','10.1008/openaire']]
    for(const [id,title,doi] of cases){
      const pages=await hooks.search[id].execute({query:'scholar fixture',count:1,key:''},context())
      assert.equal(pages[0].title,title,id)
      if(doi)assert.match(pages[0].text,new RegExp(`doi:${doi.replace('.','\\.')}`),id)
    }
  })
})

test('scholar 聚合核心来源并按 DOI 去重', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[]})
  const atom='<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2401.12345</id><title>arXiv paper</title><summary>abstract</summary><published>2024-01-02T00:00:00Z</published><author><name>Ada</name></author></entry></feed>'
  await withFetch(async url=>{
    const target=String(url)
    if(target.includes('api.openalex.org'))return json({results:[{id:'https://openalex.org/W1',doi:'https://doi.org/10.1009/merge',display_name:'Merged paper',publication_year:2020,cited_by_count:4,authorships:[{author:{display_name:'Ada'}}]}]})
    if(target.includes('api.crossref.org'))return json({message:{items:[{DOI:'10.1009/merge',title:['Merged paper'],issued:{'date-parts':[[2020]]},author:[{given:'Ada'}],'container-title':['J'],'is-referenced-by-count':4}]}})
    if(target.includes('export.arxiv.org'))return new Response(atom,{status:200,headers:{'content-type':'application/atom+xml'}})
    if(target.includes('api.semanticscholar.org'))return json({data:[]})
    throw Error(`unexpected ${target}`)
  },async()=>{
    const rows=await hooks.search.scholar.execute({query:'machine learning',count:3,key:''},context())
    assert.equal(rows[0].title,'Merged paper')
    assert.match(rows[0].text,/doi:10\.1009\/merge/)
    assert.ok(rows.some(row=>row.title==='arXiv paper'))
  })
})

test('scholar_fulltext 解析 DOI 的 OA HTML 全文', async () => {
  const {tool}=await FreeSearchPlugin({}, {extraTools:true})
  const body=`<html><body><article><p>${'Unique open access full text phrase. '.repeat(10)}</p></article></body></html>`
  await withFetch(async (url,init)=>{
    const target=String(url)
    if(target.includes('api.openalex.org/works/'))return json({display_name:'Fulltext Paper',best_oa_location:{landing_page_url:'https://example.com/article'},primary_location:{}})
    if(target.includes('europepmc'))return json({resultList:{result:[]}})
    if(target==='https://example.com/article')return new Response(body,{status:200,headers:{'content-type':'text/html; charset=utf-8'}})
    throw Error(`unexpected ${target}`)
  },async()=>{
    const r=JSON.parse(await tool.scholar_fulltext.execute({doi:'10.1000/full',maxChars:2000},context()))
    assert.equal(r.kind,'html')
    assert.equal(r.doi,'10.1000/full')
    assert.match(r.text,/Unique open access full text phrase/)
    assert.equal(r.truncated,false)
  })
})

test('scholar_citations 返回参考文献与被引论文', async () => {
  const {tool}=await FreeSearchPlugin({}, {extraTools:true})
  await withFetch(async url=>{
    const target=String(url)
    if(target.includes('api.openalex.org/works/https://doi.org/'))return json({id:'https://openalex.org/W1',doi:'https://doi.org/10.1000/cite',display_name:'Cited paper',publication_year:2020,cited_by_count:10,referenced_works:['https://openalex.org/W2'],authorships:[]})
    if(target.includes('filter=openalex_id:'))return json({results:[{id:'https://openalex.org/W2',doi:'https://doi.org/10.1000/ref',display_name:'Reference',publication_year:2019,cited_by_count:3,authorships:[]}]})
    if(target.includes('filter=cites:'))return json({results:[{id:'https://openalex.org/W3',doi:'https://doi.org/10.1000/cited',display_name:'Citing paper',publication_year:2021,cited_by_count:1,authorships:[]}]})
    throw Error(`unexpected ${target}`)
  },async()=>{
    const r=JSON.parse(await tool.scholar_citations.execute({doi:'10.1000/cite'},context()))
    assert.equal(r.paper.doi,'10.1000/cite')
    assert.equal(r.references[0].doi,'10.1000/ref')
    assert.equal(r.citations[0].doi,'10.1000/cited')
    assert.equal(r.source,'openalex')
  })
})

test('scholar 工具缺少 DOI、URL 或检索词时快速失败且不联网', async () => {
  const {tool}=await FreeSearchPlugin({}, {extraTools:true})
  await withFetch(async()=>{throw Error('network must not be called')},async()=>{
    await assert.rejects(tool.scholar_fulltext.execute({},context()),/one of doi, url or query/i)
    await assert.rejects(tool.scholar_citations.execute({},context()),/one of doi or query/i)
  })
})

test('Perplexity 兼容端点、模型、联网参数与引用解析', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:[],perplexityBaseUrl:'https://gateway.example.com/v1',perplexityModel:'search-preview'})
  let requested='', body, authorization=''
  await withFetch(async (url,init)=>{
    requested=String(url);body=JSON.parse(init.body);authorization=init.headers.authorization
    return json({choices:[{message:{content:'Answer with [Source](https://example.com/a).'}}],search_results:[{url:'https://example.com/a',title:'Source A',snippet:'citation snippet'}]})
  },async()=>{
    const pages=await hooks.search.perplexity.execute({query:'perplexity endpoint fixture',count:2,key:'perplexity-key'},context())
    assert.equal(requested,'https://gateway.example.com/v1/chat/completions')
    assert.equal(authorization,'Bearer perplexity-key')
    assert.equal(body.model,'search-preview')
    assert.deepEqual(body.web_search_options,{search_context_size:'medium'})
    assert.equal(pages[0].url,'https://example.com/a')
    assert.equal(pages[0].title,'Source A')
  })
  await withFetch(async()=>{throw Error('network must not be called')},async()=>{
    await assert.rejects(FreeSearchPlugin({}, {enabled:[],perplexityBaseUrl:'https://user:pw@gateway.example.com'}).then(h=>h.search.perplexity.execute({query:'bad configured endpoint',count:1,key:'k'},context())),/credential-free/)
  })
  await withFetch(async()=>json({choices:[]}),async()=>{
    await assert.rejects(hooks.search.perplexity.execute({query:'bad response',count:1,key:'k'},context()),/invalid response/)
  })
  assert.equal(hooks.search.perplexity.needURL, undefined)
})

test('域名黑名单会去掉尾部 DNS 点后匹配', async () => {
  const hooks=await FreeSearchPlugin({}, {enabled:['crossref'],blockedDomains:['example.com']})
  await withFetch(async()=>json({message:{items:[{URL:'https://example.com./blocked',title:['Blocked dot']}]}}),async()=>{
    await assert.rejects(hooks.search.crossref.execute({query:'blocked trailing dot',count:1,key:''},context()),/No results/)
  })
})

test('扩展工具启用时只补回本插件缺失的 NovaDesk MCP 记录', () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-mcp-'))
  try {
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port'],other:'kept'}))
    const added=ensurePluginMcp({configDir:dir})
    assert.equal(added.status,'added')
    const library=JSON.parse(readFileSync(join(dir,'library.json'),'utf8'))
    assert.equal(library.other,'kept')
    assert.deepEqual(library.pluginsOffered,['novadesk-free-search-port'])
    assert.equal(library.mcp.length,1)
    assert.equal(library.mcp[0].name,'novadesk-free-search-port')
    assert.equal(library.mcp[0].url,'http://127.0.0.1:3425/mcp/novadesk/tools/novadesk-free-search-port')
    assert.equal(library.mcp[0].plugin,'novadesk-free-search-port')
    assert.deepEqual(library.pluginsOffered,['novadesk-free-search-port'])
    assert.equal(ensurePluginMcp({configDir:dir}).status,'present')

    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:4999'}))
    const moved=ensurePluginMcp({configDir:dir})
    assert.equal(moved.status,'updated')
    assert.equal(moved.url,'http://127.0.0.1:4999/mcp/novadesk/tools/novadesk-free-search-port')
    assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp[0].url,moved.url)
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))

    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port']}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[{name:'novadesk-free-search-port',transport:'http',url:'https://user.example/mcp'}]}))
    assert.equal(ensurePluginMcp({configDir:dir}).status,'user-server')
    writeFileSync(join(dir,'library.json'),'{broken')
    assert.equal(ensurePluginMcp({configDir:dir}).status,'library-invalid')
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('关闭或卸载插件时只清除本插件标记的 MCP 记录', () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-mcp-clean-'))
  try {
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port'],other:'kept'}))
    assert.equal(ensurePluginMcp({configDir:dir}).status,'added')
    let library=JSON.parse(readFileSync(join(dir,'library.json'),'utf8'))
    library.mcp.push(
      {name:'novadesk-image',transport:'stdio'},
      {name:'novadesk-free-search-port',transport:'http',url:'https://user.example/mcp'},
      {name:'other-plugin',transport:'http',plugin:'other-plugin'},
    )
    writeFileSync(join(dir,'library.json'),JSON.stringify(library))

    const removed=removePluginMcp({configDir:dir})
    assert.equal(removed.status,'removed')
    assert.deepEqual(removed.names,['novadesk-free-search-port'])
    library=JSON.parse(readFileSync(join(dir,'library.json'),'utf8'))
    assert.equal(library.other,'kept')
    assert.deepEqual(library.pluginsOffered,[])
    assert.deepEqual(library.mcp.map(x=>x.name).sort(),['novadesk-free-search-port','novadesk-image','other-plugin'])
    assert.equal(library.mcp.find(x=>x.name==='novadesk-free-search-port').plugin,undefined)
    assert.equal(library.mcp.find(x=>x.name==='other-plugin').plugin,'other-plugin')
    assert.equal(removePluginMcp({configDir:dir}).status,'absent')
    assert.equal(removePluginMcp({configDir:dir}).status,'absent')

    writeFileSync(join(dir,'library.json'),JSON.stringify({other:'kept'}))
    assert.equal(removePluginMcp({configDir:dir}).status,'absent')
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:'bad'}))
    assert.equal(removePluginMcp({configDir:dir}).status,'mcp-invalid')
    writeFileSync(join(dir,'library.json'),'{broken')
    assert.equal(removePluginMcp({configDir:dir}).status,'library-invalid')
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('插件仍启用或状态无法读取时保留 MCP，关闭后才清理', () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-mcp-state-'))
  try {
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search'}]}))
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search',off:true}]}))
    assert.equal(pluginStillEnabled({configDir:dir}),false)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'@guotree/novadesk-websearch@latest'},{spec:'https://github.com/stanlylove/novadesk-free-search',off:true}]}))
    assert.equal(pluginStillEnabled({configDir:dir}),false)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify([{spec:'https://github.com/stanlylove/novadesk-free-search'}]))
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),'{broken')
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({other:'kept'}))
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/not-novadesk-free-search'}]}))
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search.git',off:false}]}))
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search',off:true},{spec:'https://github.com/stanlylove/novadesk-free-search',off:false}]}))
    assert.equal(pluginStillEnabled({configDir:dir}),true)
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[]}))
    assert.equal(pluginStillEnabled({configDir:dir}),false)
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('扩展工具关闭时加载插件会清掉上次留下的本插件 MCP', async () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-mcp-off-'))
  const keys=['NOVADESK_CONFIG_DIR','NODE_TEST_CONTEXT']
  const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]))
  try {
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port']}))
    assert.equal(ensurePluginMcp({configDir:dir}).status,'added')
    const hooks=await FreeSearchPlugin({}, {extraTools:false})
    assert.equal(hooks.tool,undefined)
    assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,1)

    delete process.env.NODE_TEST_CONTEXT
    process.env.NOVADESK_CONFIG_DIR=dir
    const live=await FreeSearchPlugin({}, {extraTools:false})
    assert.equal(live.tool,undefined)
    assert.deepEqual(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp,[])

    assert.equal(ensurePluginMcp({configDir:dir}).status,'added')
    const again=await FreeSearchPlugin({}, {extraTools:true})
    assert.ok(again.tool.web_search)
    assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,1)
  } finally {
    for(const k of keys) if(saved[k]===undefined) delete process.env[k]; else process.env[k]=saved[k]
    rmSync(dir,{recursive:true,force:true})
  }
})

test('宿主重启时旧进程退出不会删掉新进程补回的 MCP 记录', () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-host-race-'))
  const script=join(dir,'host.mjs')
  try {
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port']}))
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search'}]}))
    writeFileSync(script,`
import { FreeSearchPlugin } from ${JSON.stringify(new URL('./index.mjs',import.meta.url).href)}
const mode=process.argv[2]
await FreeSearchPlugin({}, { extraTools: true })
if(mode==='hold') setTimeout(()=>{}, 5000)
`)
    const run=(mode)=>spawnSync(process.execPath,[script,mode],{env:{...process.env,NOVADESK_CONFIG_DIR:dir,NODE_TEST_CONTEXT:''},encoding:'utf8',timeout:20000})
    assert.equal(run('first').status,0)
    const first=JSON.parse(readFileSync(join(dir,'novadesk-free-search.host.json'),'utf8'))
    assert.ok(first.token)
    assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,1)

    assert.equal(run('second').status,0)
    const second=JSON.parse(readFileSync(join(dir,'novadesk-free-search.host.json'),'utf8'))
    assert.notEqual(second.token,first.token)
    writeFileSync(join(dir,'novadesk-free-search.host.json'),JSON.stringify(second))
    assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,1)

    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search',off:true}]}))
    assert.equal(run('third').status,0)
    assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,0)
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('加载后宿主整份写回 Library 时，后续校验会补回记录', async () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-host-rewrite-'))
  const script=join(dir,'host.mjs')
  try {
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port']}))
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search'}]}))
    writeFileSync(script,`
import { FreeSearchPlugin } from ${JSON.stringify(new URL('./index.mjs',import.meta.url).href)}
await FreeSearchPlugin({}, { extraTools: true })
setTimeout(() => {}, 2500)
`)
    const host=spawn(process.execPath,[script],{env:{...process.env,NOVADESK_CONFIG_DIR:dir,NODE_TEST_CONTEXT:''},stdio:'ignore'})
    try {
      await new Promise(r=>setTimeout(r,400))
      // NovaDesk saves the copy it read at start, after the plugin loaded.
      writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port']}))
      await new Promise(r=>setTimeout(r,2200))
      const library=JSON.parse(readFileSync(join(dir,'library.json'),'utf8'))
      assert.equal(library.mcp.filter(x=>x.plugin==='novadesk-free-search-port').length,1)
    } finally {
      host.kill()
      await new Promise(resolve=>host.once('exit',resolve))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('旧宿主延迟退出时不会删掉新宿主补回的记录', async () => {
  const dir=mkdtempSync(join(tmpdir(),'novadesk-free-search-host-late-'))
  const script=join(dir,'host.mjs')
  try {
    writeFileSync(join(dir,'gateway.json'),JSON.stringify({addr:'127.0.0.1:3425'}))
    writeFileSync(join(dir,'library.json'),JSON.stringify({mcp:[],pluginsOffered:['novadesk-free-search-port']}))
    writeFileSync(join(dir,'plugins.json'),JSON.stringify({plugins:[{spec:'https://github.com/stanlylove/novadesk-free-search'}]}))
    writeFileSync(script,`
import { FreeSearchPlugin } from ${JSON.stringify(new URL('./index.mjs',import.meta.url).href)}
await FreeSearchPlugin({}, { extraTools: true })
if(process.argv[2]==='hold') setTimeout(()=>{}, 20000)
`)
    const env={...process.env,NOVADESK_CONFIG_DIR:dir,NODE_TEST_CONTEXT:''}
    const oldHost=spawn(process.execPath,[script,'hold'],{env,stdio:'ignore'})
    try {
      const tokenFile=join(dir,'novadesk-free-search.host.json')
      const deadline=Date.now()+8000
      while(!existsSync(tokenFile) && Date.now()<deadline) await new Promise(r=>setTimeout(r,50))
      assert.ok(existsSync(tokenFile),'the old host never loaded')
      const oldToken=JSON.parse(readFileSync(tokenFile,'utf8')).token

      const fresh=spawnSync(process.execPath,[script,'once'],{env,encoding:'utf8',timeout:20000})
      assert.equal(fresh.status,0,fresh.stderr)
      const newToken=JSON.parse(readFileSync(tokenFile,'utf8')).token
      assert.notEqual(newToken,oldToken)
      assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,1)

      oldHost.kill('SIGTERM')
      await new Promise(resolve=>oldHost.once('exit',resolve))
      assert.equal(JSON.parse(readFileSync(join(dir,'library.json'),'utf8')).mcp.length,1)
    } finally {
      if(oldHost.exitCode===null && oldHost.signalCode===null) oldHost.kill()
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})
