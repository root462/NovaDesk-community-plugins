// Vendored Acorn 8.15.0 (MIT) also works in NovaDesk's offline Bun host.
// Parse local sources as data. Never import or execute a candidate module.
import { parse } from './vendor/acorn/acorn.mjs'

function requireMatch(ok, part) {
  if (!ok) throw Error('无法唯一确认 Kettu 的'+part+'，停止适配。')
}
function one(values, part) {
  requireMatch(values.length===1,part)
  return values[0]
}
export function syntax(text, module=false) {
  return parse(text,{ecmaVersion:'latest',sourceType:module?'module':'script'})
}
function find(root,type,test=()=>true) {
  const hits=[]
  function visit(n) {
    if (!n?.type) return
    if (n.type===type && test(n)) hits.push(n)
    for (const k in n) {
      const child=n[k]
      if (Array.isArray(child)) child.forEach(visit)
      else if (child?.type) visit(child)
    }
  }
  visit(root)
  return hits
}
const id=n=>n?.type==='Identifier' && /^[A-Za-z_$][\w$]*$/.test(n.name) ? n.name : null
const key=n=>!n.computed && (id(n.key) || n.key?.value)
const Member=(n,k)=>n?.type==='MemberExpression' && !n.computed && id(n.property)===k
const method=(n,k)=>Member(n?.callee,k) && n.callee.object.type==='ThisExpression'
const prop=(n,k)=>n?.properties?.find(p=>key(p)===k)?.value
const fields=(n,...keys)=>keys.every(k=>prop(n,k))
const literal=n=>n?.type==='TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : n?.value
const declarations=body=>body.filter(s=>s.type==='VariableDeclaration').flatMap(s=>s.declarations)
const call=(n,k)=>n?.type==='CallExpression' && literal(n.arguments[0])===k && id(n.callee)
const statements=n=>n?.type==='ExpressionStatement' ? n.expression : null

function mainIPC(text) {
  const root=syntax(text)
  const statement=one(find(root,'ExpressionStatement',s=>call(s.expression,'settings:get')),'主进程设置接口')
  const {callee,arguments:args}=statement.expression
  requireMatch(args.length===3 && args[1].value===0 && args[2].type==='ArrowFunctionExpression' &&
    args[2].params.length===0 && Member(args[2].body.callee,'get') &&
    find(root,'CallExpression',n=>call(n,'settings:update')===id(callee) && n.arguments[1]?.value===1).length===1,'主进程调用约定')
  return {at:statement.end,handle:id(callee)}
}
function preloadIPC(text) {
  const {body}=syntax(text)
  const expose=one(body.filter(s=>{
    const n=statements(s)
    return Member(n?.callee,'exposeInMainWorld') && Member(n.callee.object,'contextBridge') &&
      literal(n.arguments[0])==='kettu' && n.arguments.length===2
  }),'预加载接口')
  const api=id(expose.expression.arguments[1])
  const value=one(declarations(body).filter(n=>api && id(n.id)===api && n.init?.type==='ObjectExpression'),'预加载对象').init
  const settings=prop(value,'settings')
  const getter=prop(settings,'get')?.body
  const invoke=call(getter,'settings:get')
  requireMatch(invoke && getter.arguments.length===1 && call(prop(settings,'update')?.body,'settings:update')===invoke &&
    call(prop(prop(value,'devices'),'restart')?.body,'device-host:restart')===invoke,'预加载调用约定')
  return {at:expose.start,api,invoke}
}

function usagePanel(text) {
  const {body}=syntax(text,true)
  const matches=[]
  for(const fn of body.filter(n=>n.type==='FunctionDeclaration')) {
    const list=fn.body.body
    for (const stmt of list.filter(s=>s.type==='VariableDeclaration')) {
      const [decl,following]=stmt.declarations
      if (decl.id.type!=='ObjectPattern'||!fields(decl.id,'cards','unreported','limitsOff')) continue
      const cards=id(prop(decl.id,'cards')), result=decl.init
      const factory=id(result?.callee), args=result?.arguments?.map(id)
      requireMatch(cards && factory && args?.length===5 && args.every(Boolean) &&
        new Set(args).size===5 && !fn.async && !fn.generator,'用量参数')
      const [hosts,,,,now]=args
      const locals=declarations(list)
      for(const name of [hosts,now]) requireMatch(locals.some(d=>id(d.id)===name &&
        d.init?.type==='CallExpression' && !d.init.arguments.length && d.end<stmt.start),'主机与时间')
      const hooks=new Map()
      for(const c of find(fn,'CallExpression')) {
        const callee=c.callee.type==='SequenceExpression'?c.callee.expressions.at(-1):c.callee
        const name=id(callee.object)
        if(name && callee.type==='MemberExpression') {
          if(!hooks.has(name)) hooks.set(name,new Set())
          hooks.get(name).add(id(callee.property))
        }
      }
      const [react]=one([...hooks].filter(([,keys])=>['useRef','useEffect','useState'].every(k=>keys.has(k))),'React Hooks')
      requireMatch(find(fn,'CallExpression',c=>Member(c.callee,'map') && id(c.callee.object)===cards && c.start>decl.end).length &&
        find(fn,'BinaryExpression',n=>n.operator==='<=' && Member(n.left,'resetsAt') && id(n.right)===now).length &&
        find(fn,'MemberExpression',n=>Member(n,'length') && id(n.object)===hosts).length &&
        text.slice(fn.start,fn.end).includes('plan-limits-title'),'额度卡片列表')
      const dependency=one(body.filter(n=>n.type==='ImportDeclaration' &&
        n.specifiers.some(s=>id(s.local)===factory)),'额度组件依赖')
      const ref=dependency.source.value
      requireMatch(/^\.\/[\w.-]+\.js$/.test(ref),'额度组件路径')
      const exported=id(dependency.specifiers.find(s=>id(s.local)===factory).imported)
      requireMatch(exported,'额度导入名称')
      // Insert at the declaration boundary before any timeline/visibility computation.
      const push=cards+'.push(...useNovaDeskQuotas('+[react,hosts,now,'novadeskNativeRings',cards].join(',')+'));'
      let edit
      if(following) {
        const sep=text.slice(decl.end,following.start)
        requireMatch(/^\s*,\s*$/.test(sep),'额度声明边界')
        edit=[decl.end,following.start,';'+push+stmt.kind+' ']
      } else edit=[stmt.end,stmt.end,';'+push]
      matches.push({ref,exported,edit})
    }
  }
  return one(matches,'用量组件')
}

function ringFunction(text,exported) {
  const {body}=syntax(text,true)
  const spec=one(body.filter(n=>n.type==='ExportNamedDeclaration'&&!n.source)
    .flatMap(n=>n.specifiers).filter(s=>id(s.exported)===exported),'卡片函数导出')
  const functions=body.filter(n=>n.type==='FunctionDeclaration')
  const make=one(functions.filter(f=>id(f.id)===id(spec.local) && f.params.length===5),'卡片生成函数')
  const now=id(make.params[4])
  requireMatch(now && find(make,'ReturnStatement',n=>fields(n.argument,'cards','unreported','limitsOff')).length===1 &&
    find(make,'ForOfStatement',n=>id(n.right)===id(make.params[0]) &&
      fields(n.left.declarations?.[0]?.id,'hostId','agents')).length,'原生卡片结构')
  const calls=find(make,'CallExpression',n=>n.arguments.length===2 && id(n.arguments[1])===now)
  const rings=one(functions.filter(f=>f.params.length===2 && calls.some(c=>id(c.callee)===id(f.id)) &&
    find(f,'ObjectExpression',n=>fields(n,'limit','percent','level','reached')).length===1 &&
    ['usedPercent','resetsAt'].every(k=>find(f,'MemberExpression',n=>Member(n,k)).length)),'额度圆环函数')
  return id(rings.id)
}

function deviceSession(text) {
  const {body}=syntax(text)
  const candidates=[]
  for(const stmt of body) {
    const cls=stmt.type==='ClassDeclaration'?stmt:stmt.declarations?.[0]?.init
    if(!['ClassExpression','ClassDeclaration'].includes(cls?.type)) continue
    const methods=cls.body.body.filter(n=>n.type==='MethodDefinition'&&!n.static)
    if(!['start','end','fromHost','toDevice','welcome'].every(k=>methods.some(n=>key(n)===k))) continue
    const block=k=>one(methods.filter(n=>key(n)===k),'设备会话方法').value.body.body
    const start=block('start')
    const welcome=one(start.filter(s=>method(statements(s),'welcome') && s.expression.arguments[1]?.value===null),'设备连接')
    const listener=one(start.filter(s=>Member(statements(s)?.callee,'onMessage')),'设备消息').expression.arguments[0]
    const data=id(listener?.params?.[0])
    requireMatch(data && listener.body.type==='BlockStatement','设备消息参数')
    const forward=one(listener.body.body.filter((s,i,list)=>i && method(statements(s),'toDevice') &&
      method(statements(list[i-1]),'fromHost') && [s,list[i-1]].every(item=>
        item.expression.arguments.length===1 && id(item.expression.arguments[0])===data)),'设备消息转发')
    const close=one(block('end').filter(s=>{
      const assign=statements(s)
      return assign?.type==='AssignmentExpression' && Member(assign.left,'state') &&
        assign.left.object.type==='ThisExpression' && literal(assign.right)==='closed'
    }),'设备断开')
    requireMatch(['device','state','pendingRequests'].every(k=>cls.body.body.some(x=>key(x)===k)) &&
      find(cls,'CallExpression',n=>Member(n.callee,'set') && Member(n.callee.object,'pendingRequests') &&
        prop(n.arguments[1],'method')).length,'设备请求映射')
    const arg=forward.expression.arguments[0]
    candidates.push({at:stmt.start,edits:[
      [welcome.start,welcome.start,'this.novadeskFeed = androidQuotaFeed(this);\n\t\t'],
      [arg.start,arg.end,'this.novadeskFeed?.project('+data+') ?? '+data],
      [close.start,close.start,'this.novadeskFeed?.stop();\n\t\t'],
    ]})
  }
  return one(candidates,'设备会话')
}

export function discover(modules,main) {
  const candidates=(prefix,terms,part)=>one([...modules.keys()].filter(path=>
    path.startsWith(prefix) && terms.every(word=>modules.get(path).includes(word))),part)
  const preload=candidates('out/preload/',['exposeInMainWorld','settings:get','device-host:restart'],'预加载模块')
  const remote=candidates('out/main/',['pendingRequests','fromHost','toDevice','clearStaleFocusedSessions'],'设备模块')
  const usage=candidates('out/renderer/',['plan-limits-title','unreported','limitsOff'],'用量页')
  const panel=usagePanel(modules.get(usage))
  const plans=usage.slice(0,usage.lastIndexOf('/')+1)+panel.ref.slice(2)
  const paths={main,preload,remote,usage,plans}
  requireMatch(new Set(Object.values(paths)).size===5 && Object.values(paths).every(p=>modules.has(p)),'模块关系')
  const session=deviceSession(modules.get(remote))
  return {paths,panel,session,rings:ringFunction(modules.get(plans),panel.exported),
    main:mainIPC(modules.get(main)),preload:preloadIPC(modules.get(preload))}
}
