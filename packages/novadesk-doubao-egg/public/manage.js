// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// Account backups and connection profiles. No third-party scripts or network targets.
export function mountManagement({api,act,show,load,getSnapshot,renderAccounts}){
 const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const selected=new Set();let visible=[],importKind='accounts',previewToken='',exportKind='accounts',exportIds,importReading=false;
 const dialog=id=>{if(!$(id).open)$(id).showModal();};
 function download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'})),a=el('a');a.href=url;a.download=name+'-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 function selection(){
  const all=getSnapshot()?.accounts||[];for(const id of selected)if(!all.some(a=>a.id===id))selected.delete(id);
  $('selection-count').textContent=selected.size?'已选择 '+selected.size+' 个账号':'未选择账号';
  for(const id of ['run-batch','export-selected','clear-selection'])$(id).disabled=!selected.size;
  $('select-visible').checked=!!visible.length&&visible.every(a=>selected.has(a.id));$('select-visible').indeterminate=visible.some(a=>selected.has(a.id))&&!$('select-visible').checked;
 }
 function decorateAccount(article,top,a){
  article.classList.toggle('is-selected',selected.has(a.id));const box=el('input');box.type='checkbox';box.checked=selected.has(a.id);box.setAttribute('aria-label','选择 '+a.name);box.className='account-select';
  box.addEventListener('change',()=>{if(box.checked&&selected.size>=20){box.checked=false;show('每次最多选择 20 个账号。',true);return;}box.checked?selected.add(a.id):selected.delete(a.id);article.classList.toggle('is-selected',box.checked);selection();});top.prepend(box);
 }
 function afterAccounts(items){visible=items;selection();}
 $('select-visible').addEventListener('change',()=>{if($('select-visible').checked){for(const a of visible){if(selected.size>=20)break;selected.add(a.id);}}else for(const a of visible)selected.delete(a.id);renderAccounts();});
 $('clear-selection').addEventListener('click',()=>{selected.clear();renderAccounts();});
 $('account-sort').addEventListener('change',renderAccounts);
 function openImport(){importKind='accounts';previewToken='';$('import-file').value='';$('import-file-name').textContent='选择 JSON 文件';$('import-title').textContent='导入账号 JSON';$('import-description').textContent='支持原生版和旧版账号备份。每次最多 20 个，仅接入豆包工作；导入后需逐个核验。';for(const id of ['import-preview','import-error','import-result'])$(id).hidden=true;$('confirm-import').disabled=true;$('import-duplicates').value='skip';dialog('import-dialog');}
 async function readFile(file){if(!file||importReading)return;previewToken='';$('confirm-import').disabled=true;$('import-preview').hidden=true;$('import-result').hidden=true;$('import-error').hidden=true;$('import-file-name').textContent=file.name;if(file.size>512*1024){$('import-file').value='';$('import-error').hidden=false;$('import-error').textContent='JSON 文件请控制在 512 KB 以内。';return;}
  previewToken='';$('confirm-import').disabled=true;$('import-preview').hidden=true;$('import-error').hidden=true;$('import-result').hidden=true;$('import-file-name').textContent=file.name;
  importReading=true;await act($('import-file'),async()=>{let value;try{value=JSON.parse(await file.text());}catch{throw Error('JSON 格式不正确，请检查文件；内容未展示，也未导入。');}
   const data=await api('/api/backup/preview',value);previewToken=data.token;$('import-summary').textContent=data.total+' 个账号'+' · '+data.duplicates+' 个重复';
   $('duplicate-choice').hidden=!data.duplicates;const rows=$('import-rows');rows.replaceChildren();
   for(const item of data.accounts){const row=el('div','preview-row'),info=el('div');info.append(el('strong','',item.name));if(item.baseUrl)info.append(el('small','',item.baseUrl));row.append(info,el('span','badge '+(item.duplicate?'':'yes'),item.duplicate?'已存在':'新增'));rows.append(row);}
   $('import-preview').hidden=false;
  },false,$('import-error'));importReading=false;$('import-file').value='';$('confirm-import').disabled=!previewToken;
 }
 $('import-file').addEventListener('change',()=>{void readFile($('import-file').files?.[0]);});
 const zone=$('import-file').closest('.file-zone');for(const event of ['dragover','dragleave','drop'])zone.addEventListener(event,e=>{e.preventDefault();zone.classList.toggle('drag-over',event==='dragover');if(event==='drop')void readFile(e.dataTransfer?.files?.[0]);});
 $('confirm-import').addEventListener('click',async()=>{if(!previewToken)return;const token=previewToken;previewToken='';$('import-preview').hidden=true;$('import-result').hidden=false;$('import-result').textContent='正在导入，请等待结果…';
  const ok=await act($('confirm-import'),async()=>{const result=await api('/api/backup/import',{token,duplicates:$('import-duplicates').value});
   const text='导入完成：新增 '+result.added+'，更新 '+result.updated+(importKind==='accounts'?'，跳过 '+result.skipped+'，失败 '+result.failed:'')+'。';$('import-result').hidden=false;$('import-result').textContent=text;$('import-preview').hidden=true;await load();return text;
  },false,$('import-error'));if(!ok)$('import-result').hidden=true;$('confirm-import').disabled=true;
 });
 function updateExport(){const hasSecrets=true;$('export-ack-label').hidden=!hasSecrets;$('export-ack').required=hasSecrets;$('export-ack-label').querySelector('strong').textContent='我了解此文件含有账号登录凭据';}
 function openExport(kind,ids){exportKind='accounts';exportIds=ids;$('export-title').textContent='导出账号备份';$('export-description').textContent=(ids?'仅导出所选 '+ids.length+' 个账号。':'导出当前全部豆包工作账号。')+'不包含签到计划和管理员密钥。';$('export-ack').checked=false;$('export-error').hidden=true;updateExport();dialog('export-dialog');}
 $('export-form').addEventListener('submit',event=>{event.preventDefault();$('export-error').hidden=true;void act($('confirm-export'),async()=>{
  const includeKeys=$('export-with-key').checked,confirmSecrets=$('export-ack').checked;if((exportKind==='accounts'||includeKeys)&&!confirmSecrets)throw Error('请先确认文件包含敏感凭据。');
  const payload={ids:exportIds,confirmSecrets};
  const data=await api('/api/backup/export',payload);download(data,'doubao-accounts');$('export-dialog').close();return 'JSON 已下载。文件含凭据，请存放到可信位置。';
 },false,$('export-error'));});
 $('import-accounts').addEventListener('click',()=>openImport('accounts'));$('export-accounts').addEventListener('click',()=>openExport('accounts'));
 $('export-selected').addEventListener('click',()=>openExport('accounts',[...selected]));
 const actionNames={enable:'启用转发',pause:'暂停转发','auto-on':'加入自动签到','auto-off':'移出自动签到'};let batch;
 $('run-batch').addEventListener('click',()=>{batch={ids:[...selected],action:$('batch-action').value};$('batch-description').textContent='对所选 '+batch.ids.length+' 个账号执行「'+actionNames[batch.action]+'」。'+(batch.action==='auto-on'?'每日计划总开关保持原样。':'其他账号保持原样。');$('batch-error').hidden=true;dialog('batch-dialog');});
 $('confirm-batch').addEventListener('click',()=>act($('confirm-batch'),async()=>{const r=await api('/api/accounts/batch',batch);$('batch-dialog').close();await load();return {text:'已完成 '+r.completed+' 个；待核对 '+r.unknown+' 个，未尝试 '+r.notAttempted+' 个。',warn:r.unknown>0||r.notAttempted>0};},false,$('batch-error')));
 return {decorateAccount,afterAccounts};
}
