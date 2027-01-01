import {apiBase,ApiHttpError} from "./api";

export type StartupPhase="backend"|"account"|"dashboard"|"room";

// Render may return a temporary proxy error while the service wakes. Only
// retry safe reads, not actions such as creating rooms or uploading media.
export async function retryRead<T>(read:(signal:AbortSignal)=>Promise<T>,signal:AbortSignal,onRetry:()=>void):Promise<T>{
 const deadline=Date.now()+120_000;
 let attempt=0;
 while(!signal.aborted){
  const request=new AbortController();
  const cancel=()=>request.abort();
  signal.addEventListener("abort",cancel,{once:true});
  const timer=setTimeout(cancel,Math.min(25_000,Math.max(1,deadline-Date.now())));
  try{return await read(request.signal)}
  catch(e){
   if(signal.aborted)throw e;
   const transient=request.signal.aborted||e instanceof TypeError||e instanceof ApiHttpError&&([408,429].includes(e.status)||e.status>=500);
   if(!transient)throw e;
   const delay=Math.min(8000,1500*2**attempt++);
   if(Date.now()+delay>=deadline)throw new Error("The server did not become ready in time. Try again.");
   onRetry();
   await new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(wait);reject(new DOMException("Aborted","AbortError"))};
    const wait=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve()},delay);
    signal.addEventListener("abort",abort,{once:true});
    if(signal.aborted)abort();
   });
  }finally{clearTimeout(timer);signal.removeEventListener("abort",cancel);request.abort()}
 }
 throw new DOMException("Aborted","AbortError");
}

export async function backendReady(signal:AbortSignal){
 const result=await fetch(apiBase+"/health/ready",{signal,cache:"no-store"});
 if(!result.ok)throw new ApiHttpError("Backend or database is not ready ("+result.status+").",result.status);
 const data=await result.json().catch(()=>null);
 if(data?.database!=="ready")throw new ApiHttpError("Waiting for the backend database.",503);
}
