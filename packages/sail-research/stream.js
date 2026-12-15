// Sail returns one finished Responses object for background and batch work.
export function replay(pending, controller) {
  const encoder = new TextEncoder()
  let timer, closed = false
  const stream = new ReadableStream({
    async start(out) {
      let sequence = 0
      const write = s => { if (!closed) out.enqueue(encoder.encode(s)) }
      function event(type,data) {
        write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:sequence++,...data})+'\n\n')
      }
      timer = setInterval(()=>write(': waiting\n\n'),10000)
      try {
        const response = await pending
        event('response.created',{response:{...response,status:'in_progress',usage:null,output:[]}})
        for (const [output_index,item] of (response.output || []).entries()) {
          const base = {output_index,item_id:item.id}
          const start = {...item}
          if (item.content) start.content = []
          if (item.summary) start.summary = []
          if (item.arguments !== undefined) start.arguments = ''
          if (item.status) start.status = 'in_progress'
          event('response.output_item.added',{output_index,item:start})
          for (const [content_index,part] of (item.content || []).entries()) {
            const loc = {...base,content_index}
            const field = part.type === 'refusal' ? 'refusal' : 'text'
            event('response.content_part.added',{...loc,part:{...part,[field]:''}})
            if (typeof part[field] === 'string') {
              event('response.'+part.type+'.delta',{...loc,delta:part[field]})
              event('response.'+part.type+'.done',{...loc,[field]:part[field]})
            }
            event('response.content_part.done',{...loc,part})
          }
          for (const [summary_index,part] of (item.summary || []).entries()) {
            const loc = {...base,summary_index}
            event('response.reasoning_summary_part.added',{...loc,part:{...part,text:''}})
            event('response.reasoning_summary_text.delta',{...loc,delta:part.text})
            event('response.reasoning_summary_text.done',{...loc,text:part.text})
            event('response.reasoning_summary_part.done',{...loc,part})
          }
          if (item.type === 'function_call') {
            event('response.function_call_arguments.delta',{...base,delta:item.arguments})
            event('response.function_call_arguments.done',{...base,name:item.name,arguments:item.arguments})
          }
          event('response.output_item.done',{output_index,item})
        }
        event('response.'+response.status,{response})
      } catch (e) {
        event('response.failed',{response:{object:'response',status:'failed',output:[],error:{code:'sail_error',message:e.message}}})
      } finally {
        clearInterval(timer)
        if (!closed) out.close()
      }
    },
    cancel() { closed = true; clearInterval(timer); controller.abort() }
  })
  return new Response(stream,{headers:{'content-type':'text/event-stream','cache-control':'no-cache'}})
}
