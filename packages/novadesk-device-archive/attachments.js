import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

export async function collect(row, messages, ui) {
  if(row.kind !== 'reply' || !Array.isArray(row.payload?.output)) return
  const output=row.payload.output
  const finals=output.filter(m=>m.role==='assistant' && m.phase==='final_answer')
  const images=output.filter(m=>m.type==='image_generation_call' && m.status==='completed' && typeof m.result==='string')
  for(const item of [...finals,...(!finals.length?images:[])]){
    let message=item.id && messages.find(m=>m.id===item.id)
    if(!message && finals.length===1) message=messages.find(m=>m.role==='assistant')
    const parts=Array.isArray(item.content)?item.content:[]
    const files=parts.filter(p=>['output_image','output_file'].includes(p?.type)).map(p=>({data:p.b64_json||p.file_data||p.image_url?.url||p.image_url,name:p.filename}))
    if(finals.length===1 || !finals.length) for(const image of (finals.length?images:[item])) files.push({data:image.result})
    for(const file of files){
      if(typeof file.data!=='string') continue
      const encoded=file.data.replace(/^data:[\w.+/-]+;base64,/i,'')
      if(!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))continue
      const bytes=Buffer.from(encoded,'base64')
      const ext=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':
        bytes.subarray(0,3).toString('hex')==='ffd8ff'?'jpg':
        bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'?'webp':'bin'
      const hash=createHash('sha256').update(bytes).digest('hex')
      const path='media/'+hash+'.'+ext
      await mkdir(join(ui,'media'),{recursive:true,mode:0o700})
      try{await writeFile(join(ui,path),bytes,{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e}
      if(!message){
        message={role:'assistant',confirmed:true,text:'',id:item.id||hash}
        messages.push(message)
      }
      message.attachments??=[]
      if(!message.attachments.some(a=>a.path===path)) message.attachments.push({path,image:ext!=='bin',name:String(file.name||('生成结果.'+ext)).split(/[\\/]/).pop()})
    }
  }
}

function inlineMarkdown(text,escape){
  const tokens=/\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s()<>]+)\)/g
  let html='', start=0
  for(const match of text.matchAll(tokens)){
    html+=escape(text.slice(start,match.index))
    html+=match[1] ? '<strong>'+escape(match[1])+'</strong>' :
      '<a href="'+escape(match[3])+'" target="_blank" rel="noopener noreferrer">'+escape(match[2])+'</a>'
    start=match.index+match[0].length
  }
  return html+escape(text.slice(start))
}

export function answerHtml(message,escape){
  const refs=[]
  const body=message.text.replace(/:codex-file-citation\{[^}\n]*?path="([^"\n]+)"[^}\n]*\}|!?\[[^\]\n]*\]\((<?(?:sandbox:)?\/[^)\n]+>?)\)/g,(_,citation,markdown)=>{
    const path=(citation||markdown).replace(/^<|>$/g,'')
    if(!refs.includes(path))refs.push(path)
    return path.split('/').pop()
  })
  return inlineMarkdown(body,escape)+refs.map(path=>'<aside class="asset"><b>客户端文件路径</b><code>'+escape(path)+'</code></aside>').join('')+(message.attachments||[]).map(a=>'<aside class="asset">'+(a.image?'<img loading="lazy" alt="'+escape(a.name)+'" src="'+escape(a.path)+'">':'')+'<a download="'+escape(a.name)+'" href="'+escape(a.path)+'">'+escape(a.name)+'</a></aside>').join('')
}
