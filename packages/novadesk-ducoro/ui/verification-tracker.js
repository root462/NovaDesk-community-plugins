// Poll long-running jobs without creating another job or presenting partial rows
// as a completed verification. Resume by reading progress after page reload.
(() => {
  async function track({api,onUpdate,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,start=true,signal,maxRetries=5}) {
    const wait=ms=>{
      if(!signal)return sleep(ms);
      signal.throwIfAborted();
      return new Promise((resolve,reject)=>{
        const onAbort=()=>reject(signal.reason);
        signal.addEventListener('abort',onAbort,{once:true});
        Promise.resolve(sleep(ms)).then(
          value=>{signal.removeEventListener('abort',onAbort);resolve(value);},
          error=>{signal.removeEventListener('abort',onAbort);reject(error);},
        );
      });
    };
    const callApi=(path,body)=>signal?api(path,body,{signal}):body!==undefined?api(path,body):api(path);
    const began=now();
    signal?.throwIfAborted();
    let result=await callApi(start?'verification-start':'verification-progress',start?{}:undefined);
    signal?.throwIfAborted();
    onUpdate({...result,background:result.running && now()-began>=35000});
    if(!result.running)return result;
    for(let failures=0;;){
      await wait(failures>0||now()-began>=35000?5000:500);
      signal?.throwIfAborted();
      try{
        result=await callApi('verification-progress');
        failures=0;
        signal?.throwIfAborted();
        onUpdate({...result,background:result.running && now()-began>=35000});
        if(!result.running)return result;
      }
      catch(error){
        if(signal?.aborted)throw error;
        if((error?.status>=400&&error?.status<500)||++failures>=maxRetries)throw error;
        onUpdate({...result,running:true,background:true,connectionError:error.localizedMessage??error.message});
      }
    }
  }
  globalThis.DucoroVerificationTracker={track};
})();
