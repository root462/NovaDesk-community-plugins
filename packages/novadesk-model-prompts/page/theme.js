// Small theme-only implementation of NovaDesk's documented page bridge protocol.
// Prompt content never goes through the bridge or the parent window.
(() => {
  let finish,fail;
  const ready=new Promise((resolve,reject)=>{finish=resolve;fail=reject;});
  function paint(theme){
    const root=document.documentElement;root.dataset.theme=theme.dark?'dark':'light';root.style.colorScheme=theme.dark?'dark':'light';root.lang=theme.lang||'zh-CN';
    root.toggleAttribute('data-novadesk-wall',!!theme.wall);
    for(const [key,value]of Object.entries(theme.tokens||{}))root.style.setProperty('--novadesk-'+key,value);
  }
  addEventListener('message',event=>{
    if(event.source!==parent||event.data?.novadesk!==1)return;
    const message=event.data;
    if(message.event==='theme'){paint(message.data);return;}
    if(message.event==='visibility'){window.novadesk.visible=!!message.data?.visible;return;}
    if(message.id!==1)return;
    if(message.error)fail(new Error(message.error));else{window.novadesk.visible=message.result.visible!==false;paint(message.result);finish(message.result);}
  });
  window.novadesk={ready,visible:true};
  parent.postMessage({novadesk:1,id:1,method:'hello'},'*');
})();
