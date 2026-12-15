// All reads and writes share one revision queue, including initialization.
(() => {
  function create({api,onStatus=()=>{}}){
    let revision=null,initialError=null;
    let tail=api('draft').then(value=>{revision=value.revision??null;initialError=null;}).catch(error=>{initialError=error;onStatus('error',error);});
    const queue=work=>{tail=tail.catch(()=>{}).then(work);return tail;};
    const write=async value=>{
      if(initialError){
        try{
          const current=await api('draft');
          revision=current.revision??null;
          initialError=null;
        }catch(error){
          initialError=error;
          onStatus('error',error);
          throw error;
        }
      }
      onStatus('saving');
      let saved;
      for(let attempt=0;;attempt++) {
        try {saved=await api('draft',{...value,revision});break;}
        catch(error){if(error.code!=='DRAFT_BUSY'&&error.errorCode!=='DRAFT_BUSY'||attempt>=3)throw error;await new Promise(r=>setTimeout(r,100*(attempt+1)));}
      }
      if(saved.conflict){
        const message='草稿已由其他页面修改，请恢复最新草稿或重新读取后编辑。';
        throw globalThis.DucoroI18n?.error?globalThis.DucoroI18n.error(message):Error('Draft changed in another page; restore or reload before editing.');
      }
      revision=saved.revision??null;onStatus('saved');return saved;
    };
    return {
      write(value){return queue(()=>write(value));},
      read(){return queue(async()=>{const saved=await api('draft');revision=saved.revision??null;initialError=null;return saved;});},
      clear(){return queue(()=>write({clear:true}));},
    };
  }
  globalThis.DucoroDrafts={create};
})();
