import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { CloudflareWorkersAIPlugin } from '../runtime/vendor/plugins/cloudflare-workers-ai/index.mjs';

const provider = 'cloudflare-workers-ai';
const accountId = 'a'.repeat(32);
const inputs = { accountId, token: 'synthetic-token', workersPlan: 'free' };
const api = 'https://api.cloudflare.com/client/v4';
const accountURL = api + '/accounts/' + accountId;
const baseURL = accountURL + '/ai/v1';
const chatURL = baseURL + '/chat/completions';
const text = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const vision = '@cf/meta/llama-4-scout-17b-16e-instruct';
const paid = '@cf/moonshotai/kimi-k2.6';
const models = [text, vision, paid].map(name => ({name}));
const messages = [{role:'user', content:'synthetic'}];
const call = (model, extra) => ({method:'POST',body:JSON.stringify({model,messages,...extra})});

async function fixture() {
  const state = {
    account: { id: accountId }, models, calls: [],
    rows: [{sum:{totalNeurons:20.25}}, {sum:{totalNeurons:0.5}}],
    reply: () => Response.json({choices:[{message:{content:'ok'}}]}),
  };
  const hooks = await CloudflareWorkersAIPlugin({}, {
    baseTemplate:'https://example.invalid/override', apiKey:'wrong', accountId:'b'.repeat(32),
    fetchImpl: async (url, init) => {
      state.calls.push({url,init});
      if (url === accountURL) return Response.json({success:true,result:state.account}, {status:state.status ?? 200});
      if (url === accountURL + '/ai/models/search?per_page=100') return Response.json({success:true,result:state.models});
      if (url === api + '/graphql') return Response.json({
        errors:state.errors, data:{viewer:{accounts:state.accounts ?? [{aiInferenceAdaptiveGroups:state.rows}]}},
      });
      if (url === chatURL) return state.reply();
      throw new Error('Unexpected network access');
    },
  });
  const authorize = (changes = {}) => hooks.auth.methods[0].authorize({...inputs, ...changes});
  const login = async changes => {
    const signed = await authorize(changes);
    expect(signed.type).toBe('success');
    const auth = {...signed, type:'api'};
    const get = async () => auth;
    return {
      auth, usage: () => hooks.auth.usage(get), loader: () => hooks.auth.loader(get),
      models: () => hooks.provider.models({models:{[paid]:{}}}, {auth}),
    };
  };
  return {state,hooks,login,authorize};
}

test('Cloudflare verifies the account, AI catalog and UTC analytics before saving any API grant', async () => {
  const {state,hooks,authorize,login} = await fixture();
  const config = {};
  await hooks.config(config);
  expect(config.provider[provider].models).toEqual({});
  expect((await authorize({accountId:''})).type).toBe('failed');
  expect((await authorize({token:''})).type).toBe('failed');
  expect(state.calls).toHaveLength(0);
  state.status = 403;
  expect((await authorize()).type).toBe('failed');
  state.status = 200;
  state.account = {id:'b'.repeat(32)};
  expect((await authorize()).type).toBe('failed');
  state.account = {id:accountId};
  state.models = [{name:paid}];
  expect((await authorize()).type).toBe('failed');
  state.models = [{name:text}];
  state.errors = [{message:inputs.token}];
  const failure = await authorize();
  expect(failure.type).toBe('failed');
  expect(failure.error).not.toContain(inputs.token);
  state.errors = null;
  const grant = await login({accountId:accountId.toUpperCase()});
  expect(grant.auth.metadata).toMatchObject({accountId, workersPlan:'free'});
  expect(JSON.stringify(grant.auth.metadata)).not.toContain(inputs.token);
  expect(Object.keys(await grant.models())).toEqual([text]);
  expect(hooks.auth.same(grant.auth,{...grant.auth,key:'rotated'})).toBe(true);
  expect(hooks.auth.same(grant.auth,{...grant.auth,metadata:{accountId:'b'.repeat(32)}})).toBe(false);
  const loader = await grant.loader();
  await expect(loader.fetch(chatURL,call(vision))).rejects.toThrow();
  for (const {url,init} of state.calls) {
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + inputs.token);
    if (url === api + '/graphql') expect(init.body).toContain(accountId);
  }
});

test('unknown Workers plan is read-only without confirmation and a Paid plan cannot be overridden', async () => {
  const {state,authorize,login} = await fixture();
  const unknown = await login({workersPlan:'unknown'});
  expect((await unknown.usage()).plan).not.toContain('Free');
  expect(await unknown.models()).toEqual({});
  const denied = await unknown.loader();
  await expect(denied.fetch(chatURL,call(text))).rejects.toThrow();
  const grant = await login();
  expect((await grant.usage()).plan).toContain('用户确认');
  const loader = await grant.loader();
  state.account.plan = {name:'Workers Paid'};
  expect((await authorize()).type).toBe('failed');
  await expect(loader.fetch(chatURL,call(text))).rejects.toThrow();
  expect(state.calls.some(c => c.url === chatURL)).toBe(false);
  state.account.plan = 'Workers Free';
  const verified = await login({workersPlan:'unknown'});
  expect((await verified.usage()).plan).toBe('Workers Free');
  expect(Object.keys(await verified.models()).sort()).toEqual([text,vision].sort());
  delete state.account.plan;
  await expect((await verified.loader()).fetch(chatURL,call(text))).rejects.toThrow();
});

test('an empty aggregate is zero, missing, partial and invalid analytics refuse inference, and the daily cap is hard', async () => {
  const {state,login} = await fixture();
  const grant = await login();
  const loader = await grant.loader();
  const usage = await grant.usage();
  const tomorrow = new Date((Math.floor(Date.now()/86400000) + 1) * 86400000).toISOString();
  expect(usage.windows[0]).toMatchObject({
    amount:20.75, limit:10000, used:0.2075, balance:9979.25, unit:'neurons',
    resetsAt:tomorrow, runsOutAt:tomorrow, runsOut:9979.25, span:86400, walletScope:'account',
  });
  expect(usage.creditBatches).toEqual([expect.objectContaining({issued:10000, remaining:9979.25, at:tomorrow, unit:'neurons'})]);
  state.rows = [];
  expect((await grant.usage()).windows[0]).toMatchObject({amount:0, balance:10000, used:0});
  for (const rows of [null, [{}], ...[null, false, '0', -1].map(totalNeurons => [{sum:{totalNeurons}}])]) {
    state.rows = rows;
    expect((await grant.usage()).error).toBeTruthy();
    await expect(loader.fetch(chatURL,call(text))).rejects.toThrow();
  }
  state.accounts = [];
  await expect(loader.fetch(chatURL,call(text))).rejects.toThrow();
  state.accounts = [{accountTag:'b'.repeat(32),aiInferenceAdaptiveGroups:[]}];
  await expect(loader.fetch(chatURL,call(text))).rejects.toThrow();
  state.accounts = undefined;
  state.rows = [{sum:{totalNeurons:10000}}];
  expect((await grant.usage()).windows[0]).toMatchObject({amount:10000,balance:0,used:100});
  const exhausted = await loader.fetch(chatURL,call(text));
  expect(exhausted.status).toBe(429);
  expect(Number(exhausted.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(state.calls.some(c => c.url === chatURL)).toBe(false);
});

test('Cloudflare accepts only exact official chat POSTs, account, model and ordinary chat arguments', async () => {
  const {state,login} = await fixture();
  const grant = await login();
  const loader = await grant.loader();
  expect(loader.baseURL).toBe(baseURL);
  state.calls.length = 0;
  for (const url of [
    chatURL.replace('https:', 'http:'), chatURL.replace(accountId,'b'.repeat(32)),
    chatURL + '?gateway=other', chatURL + '#other', baseURL + '/embeddings', 'https://elsewhere.invalid/chat/completions',
  ]) await expect(loader.fetch(url,call(text))).rejects.toThrow();
  for (const init of [
    {method:'GET'}, {method:'POST', body:'bad'}, call(paid), call(undefined), call([text]),
    ...['models','gateway','provider','route','fallback','lora','requests','extra_body'].map(k => call(text,{[k]:paid})),
  ]) await expect(loader.fetch(chatURL,init)).rejects.toThrow();
  expect(state.calls).toHaveLength(0);
  const picture = [{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}]}];
  await expect(loader.fetch(chatURL,call(text,{messages:picture}))).rejects.toThrow();
  const abort = new AbortController();
  abort.abort();
  await expect(loader.fetch(chatURL,{...call(text),signal:abort.signal})).rejects.toThrow();
  expect(state.calls).toHaveLength(0);
  const init = call(vision,{messages:picture,stream:true,max_tokens:32});
  init.headers = {'cf-aig-authorization':'bad','cf-aig-metadata':'bad','Authorization':'bad','Content-Type':'text/plain'};
  await loader.fetch(new Request(chatURL,init));
  const sent = state.calls.at(-1);
  expect(sent.url).toBe(chatURL);
  expect(Object.fromEntries(new Headers(sent.init.headers))).toEqual({
    authorization:'Bearer synthetic-token','content-type':'application/json',
  });
  expect(sent.init.redirect).toBe('error');
  expect(JSON.parse(sent.init.body)).toEqual(JSON.parse(init.body));
});

test('a 3036 upstream refusal lasts until UTC midnight even with lagging analytics, other 429s are transient', async () => {
  const {state,login} = await fixture();
  const grant = await login();
  const loader = await grant.loader();
  state.reply = () => Response.json({errors:[{code:1001}]},{status:429,headers:{'retry-after':'2'}});
  expect((await loader.fetch(chatURL,call(text))).headers.get('retry-after')).toBe('2');
  state.reply = () => Response.json({errors:[{code:3036}]},{status:429});
  const spent = await loader.fetch(chatURL,call(text));
  expect(Number(spent.headers.get('retry-after'))).toBeGreaterThan(0);
  expect((await loader.fetch(chatURL,call(text))).status).toBe(429);
  expect(state.calls.filter(c => c.url === chatURL)).toHaveLength(2);
  expect((await grant.usage()).windows[0]).toMatchObject({amount:null,balance:0,used:100});
});

// Drive the same package directory and plugin-auth owner used by LoongPass.
// The host's fetch is replaced before it loads, with no network fallback.
async function nativeHost(directory, run) {
  const entry = join(directory,'entry.mjs');
  await writeFile(entry, `
    globalThis.fetch = async (url, init = {}) => {
      const account = ${JSON.stringify(accountURL)};
      const headers = new Headers(init.headers);
      if (headers.get('authorization') !== 'Bearer synthetic-token') throw Error('Wrong API key');
      if (url === account) return Response.json({success:true, result:{id:${JSON.stringify(accountId)}}});
      if (url === account + '/ai/models/search?per_page=100') {
        return Response.json({success:true, result:${JSON.stringify(models)}});
      }
      if (url === ${JSON.stringify(api + '/graphql')}) {
        return Response.json({data:{viewer:{accounts:[{aiInferenceAdaptiveGroups:[]}]}}});
      }
      if (url !== account + '/ai/v1/chat/completions') throw Error('Network forbidden');
      const sent = JSON.parse(init.body);
      return Response.json({model:sent.model, content:sent.messages[0].content});
    };
    await import(${JSON.stringify(new URL('../runtime/vendor/novadesk/host.js',import.meta.url).href)});
  `);
  const child = spawn(process.execPath,[entry],{
    cwd:directory, env:{HOME:directory,USERPROFILE:directory}, stdio:['pipe','pipe','inherit'],
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const lines = createInterface({input:child.stdout});
  const replies = lines[Symbol.asyncIterator]();
  let next = 0;
  const rpc = async (method,params = {}) => {
    const id = ++next;
    child.stdin.write(JSON.stringify({id,method,params}) + '\n');
    const chunks = [];
    for (;;) {
      const {value,done} = await replies.next();
      if (done) throw Error('Early host exit');
      const msg = JSON.parse(value);
      if (msg.id !== id) continue;
      if (msg.error) throw Error(msg.error.message);
      if (msg.event === 'head') expect(msg.status).toBe(200);
      if (msg.event === 'chunk') chunks.push(Buffer.from(msg.data,'base64'));
      if ('result' in msg) return method === 'fetch' ? JSON.parse(Buffer.concat(chunks).toString()) : msg.result;
    }
  };
  try {
    const init = await rpc('init',{
      directory,authPath:join(directory,'plugin-auth.json'),
      plugins:[{spec:'fixture-workers',target:resolve('runtime/vendor/plugins/cloudflare-workers-ai')}],
    });
    expect(init.plugins[0].error).toBeUndefined();
    return await run(rpc);
  } finally {
    child.stdin.end();
    const kill = setTimeout(() => child.kill(),1500);
    await exited;
    clearTimeout(kill);
    lines.close();
  }
}

test('native NovaDesk host signs in, restores one scoped grant, and passes text and image chat through its loader', async () => {
  const directory = await mkdtemp(join(tmpdir(),'loongpass-workers-'));
  try {
    const account = await nativeHost(directory, async rpc => {
      const prompt = await rpc('prompt',{provider,method:0,inputs:{token:inputs.token,accountId}});
      expect(prompt.prompt).toMatchObject({type:'select',key:'workersPlan'});
      expect(prompt.prompt.options.map(o => o.value)).toEqual(['unknown','free']);
      const answer = await rpc('apiKey',{provider,method:0,inputs,accountId:'api:synthetic',account:'new'});
      expect(answer.ok).toBe(true);
      const again = await rpc('apiKey',{provider,method:0,inputs,accountId:'api:another',account:'new'});
      expect(again.account).toBe(answer.account);
      return answer.account;
    });
    await nativeHost(directory, async rpc => {
      const saved = await rpc('authSnapshot');
      expect(Object.keys(saved)).toEqual([account]);
      expect(saved[account]).toMatchObject({
        type:'api', key:inputs.token, accountId:'api:synthetic', metadata:{accountId,workersPlan:'free'},
      });
      expect(saved[account].metadata.token).toBeUndefined();
      const [row] = await rpc('providers',{account});
      expect(row.methods[0]).toMatchObject({type:'api',keyAsked:true});
      expect(row.models).toHaveLength(2);
      const npm = '@ai-sdk/openai-compatible';
      for (const [model,image,context] of [[text,false,24000],[vision,true,131000]]) {
        expect(row.models.find(m => m.id === model)).toMatchObject({
          apiId:model,url:baseURL,npm,image,imageSaid:true,context,
        });
      }
      expect(await rpc('load',{provider,account})).toMatchObject({baseURL,fetch:true});
      const quota = await rpc('usage',{provider,account});
      expect(quota.windows[0]).toMatchObject({unit:'neurons',amount:0,balance:10000,aside:false});
      const picture = [{type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}];
      for (const [model,content] of [[text,'synthetic'],[vision,picture]]) {
        const body = Buffer.from(call(model,{messages:[{role:'user',content}]}).body).toString('base64');
        expect(await rpc('fetch',{provider,account,npm,model,url:chatURL,method:'POST',body})).toEqual({model,content});
      }
    });
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});

test('Workers AI numeric text deltas stay strings across byte boundaries without buffering the whole response', async () => {
  const {state,login} = await fixture();
  const loader = await (await login()).loader();
  const event = (content) => 'data: ' + JSON.stringify({choices:[{delta:{content}}],usage:{total_tokens:12}}) + '\r\n\r\n';
  const first = event('答案') + event(39);
  const last = event(null) + event(false) + 'data: [DONE]';
  let source;
  state.reply = () => new Response(new ReadableStream({start(c) {source=c;}}),
    {headers:{'Content-Type':'text/event-stream; charset=utf-8','Content-Length':'1'}});
  const resp = await loader.fetch(chatURL,call(vision,{stream:true}));
  expect(resp.headers.has('content-length')).toBe(false);
  const reader = resp.body.getReader();
  const bytes = Buffer.from(first);
  source.enqueue(bytes.subarray(0,bytes.indexOf('答')+1));
  source.enqueue(bytes.subarray(bytes.indexOf('答')+1));
  expect(Buffer.from((await reader.read()).value).toString()).toBe(event('答案') + event('39'));
  source.enqueue(Buffer.from(last));
  source.close();
  let tail = '';
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    tail += Buffer.from(value).toString();
  }
  expect(tail).toBe(event(null) + event('false') + 'data: [DONE]');
});

test('text-only Workers AI accepts text parts and assistant tool calls with no message body', async () => {
  const {state,login} = await fixture();
  const loader = await (await login()).loader();
  const tool_calls=[{id:'t1',type:'function',function:{name:'lookup',arguments:'{}'}}];
  const result={role:'tool',tool_call_id:'t1',content:'42'};
  const data = [
    {role:'user',content:[{type:'text',text:'What '},{type:'text',text:'is it?'}]},
    {role:'assistant',content:null,tool_calls},result,
  ];
  await loader.fetch(chatURL,call(text,{messages:data}));
  expect(JSON.parse(state.calls.at(-1).init.body).messages).toEqual([
    {role:'user',content:'What is it?'},{role:'assistant',content:'',tool_calls},result,
  ]);
});
