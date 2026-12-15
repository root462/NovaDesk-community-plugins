import assert from 'node:assert/strict'
import {test} from 'node:test'
import {clientEvent,messages,transcript} from '../chat.js'
test('replayed history, attachment envelope and untyped approval reply',()=>{
  const q='更新表格', a='已更新', follow='再核实'
  const u={role:'user',content:'# Files mentioned by the user:\n附件\n## My request:\n'+q}
  const f={role:'assistant',phase:'final_answer',content:a}
  const rows=[['request',{input:[u]}],['reply',{output:[f]}],['request',{input:[u,f,{role:'user',content:follow}]}],['reply',{choices:[{message:{content:'{"outcome":"allow"}'}}]}],['request',{input:[u,f,{role:'user',content:follow},{role:'user',content:'unknown process text'}]}]].map(([kind,payload])=>({messages:messages({kind,payload})}))
  assert.deepEqual(transcript(rows).map(m=>m.text),[q,a])
  const events=[['UserMessage',q],['AgentMessage','checking','commentary'],['AgentMessage',a,'final_answer'],['UserMessage',follow],['UserMessage',follow]].map(([type,text,phase],id)=>clientEvent({type:'event_msg',payload:{thread_id:'s',type:'item_completed',item:{id:String(id),type,phase,content:[{type:'text',text}]}}},'s')).filter(Boolean)
  assert.deepEqual(transcript(rows,events).map(m=>m.text),[q,a,follow,follow])
})

test('approval worker final answers are excluded in replies, replay and client events',()=>{
  const verdict='{ "outcome": "allow" }'
  const item={type:'message',role:'assistant',phase:'final_answer',content:verdict}
  assert.deepEqual(messages({kind:'reply',payload:{output:[item]}}),[])
  assert.deepEqual(messages({kind:'request',payload:{input:[item,item]}}),[])
  assert.equal(clientEvent({type:'event_msg',payload:{type:'item_completed',thread_id:'s',item:{type:'AgentMessage',id:'1',phase:'final_answer',content:verdict}}},'s'),undefined)
  assert.equal(messages({kind:'reply',payload:{output:[{...item,content:'例如 '+verdict}]}}).length,1)
})

test('timestamps prefer client event time and retain first archive observation across replays',()=>{
  const text='回答', msg={role:'assistant',text,confirmed:true}
  const first='2026-12-07T01:02:03.000Z', later='2026-12-07T01:08:00.000Z'
  const rows=[first,later].map(time=>({time,messages:[msg]}))
  assert.equal(transcript(rows)[0].time,first)
  const event=clientEvent({type:'event_msg',timestamp:later,payload:{type:'item_completed',thread_id:'s',completed_at_ms:Date.parse(first)-500,item:{id:'1',type:'AgentMessage',phase:'final_answer',content:text}}},'s')
  assert.equal(transcript(rows,[event])[0].time,'2026-12-07T01:02:02.500Z')
  assert.equal(transcript(rows,[event])[0].source,'client')
})

test('ordinary remote questions survive replay and partial native logs',()=>{
  const q=text=>({role:'user',content:text})
  const a=text=>({role:'assistant',phase:'final_answer',content:text})
  const request=(items,title)=>({messages:messages({kind:'request',title,payload:{input:items}})})
  const first=q('有仓库吗'),next=q('哪一年启用'),answer=a('有仓库。')
  const rows=[request([first],first.content),request([first,answer,next],next.content),request([first,answer,next],next.content)]
  const expected=[first.content,answer.content,next.content]
  assert.deepEqual(transcript(rows).map(m=>m.text),expected)
  assert.deepEqual(transcript(rows,[{role:'assistant',text:answer.content,id:'a'}]).map(m=>m.text),expected)
  const internal='The following is the Codex agent history whose request action you are assessing.'
  assert.deepEqual(transcript([request([q(internal)],internal)]),[])
})

test('client image wrappers do not leak temporary paths into user bubbles or session titles',()=>{
  const raw='给我效果图\n<image name=[Image #1] path="/var/folders/example/codex-clipboard-id.png">\n</image>'
  const row={kind:'request',title:raw.slice(0,100),payload:{input:[{role:'user',content:raw}]}}
  assert.equal(messages(row)[0].text,'给我效果图')
  assert.equal(messages(row)[0].confirmed,true)
})

test('terminal responses across API formats, with intermediate tool calls excluded',()=>{
  for(const payload of [
    {choices:[{finish_reason:'stop',message:{role:'assistant',content:'完成'}}]},
    {type:'message',role:'assistant',stop_reason:'end_turn',content:[{type:'text',text:'完成'}]},
    {candidates:[{finishReason:'STOP',content:{role:'model',parts:[{thought:true,text:'思考'},{text:'完成'}]}}]},
    {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'完成'}]}]}
  ])assert.deepEqual(messages({kind:'reply',payload}).map(m=>m.text),['完成'])
  assert.deepEqual(messages({kind:'reply',payload:{choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:'先查一下'}}]}}),[])
})
test('recover counterpart from matching native turn only',()=>{
  const native=[{role:'user',text:'调整宽度',turn:'t'},{role:'assistant',text:'已调整',turn:'t'},{role:'user',text:'其他轮',turn:'u'}]
  assert.deepEqual(transcript([{messages:[{...native[0],confirmed:true}]}],native).map(m=>m.text),['调整宽度','已调整'])
})
test('history with alternating user and unphased assistant messages',()=>{
  const input=[{role:'user',content:'左右滑动'},{role:'assistant',content:'已调整'},{role:'user',content:'标题宽度改成 155'}]
  const row={kind:'request',title:input[2].content,payload:{input}}
  assert.deepEqual(messages(row).filter(m=>m.confirmed).map(m=>m.text),['左右滑动','已调整','标题宽度改成 155'])
})
