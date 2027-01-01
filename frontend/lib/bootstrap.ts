import {apiBase,ApiHttpError} from "./api";
import type {Movie,User,RoomSummary,RecentMovie,ScheduledShow} from "./types";

export type StartupPhase="backend"|"account"|"dashboard"|"room";
export type BootstrapData={user:User;rooms:RoomSummary[];history:RecentMovie[];schedules:ScheduledShow[];movies:Movie[];storage:{movie_count:number;total_bytes:number}|null};
export const STARTUP_TIMEOUT_MS=90_000;
export type StartupRetry={attempt:number;reason:string};

function retryReason(error:unknown,timedOut:boolean){
 if(timedOut)return "The server has not replied yet.";
 if(error instanceof ApiHttpError)return "The backend returned HTTP "+error.status+".";
 if(error instanceof TypeError)return "The browser could not reach the API (network or CORS).";
 return "The connection was interrupted.";
}

// Render can take longer than an ordinary HTTP request during cold start.
// Keep one request open long enough to wake it; use one bounded deadline for
// the entire startup, not a fresh two-minute timer for every phase.
export async function retryRead<T>(read:(signal:AbortSignal)=>Promise<T>,signal:AbortSignal,onRetry:(info:StartupRetry)=>void,deadline=Date.now()+STARTUP_TIMEOUT_MS):Promise<T>{
 let attempt=0,lastReason="The backend has not replied.";
 while(!signal.aborted&&Date.now()<deadline){
  const request=new AbortController();
  const cancel=()=>request.abort();
  signal.addEventListener("abort",cancel,{once:true});
  if(signal.aborted)cancel();
  const timer=setTimeout(cancel,Math.min(55_000,Math.max(1,deadline-Date.now())));
  try{return await read(request.signal)}
  catch(e){
   if(signal.aborted)throw e;
   const transient=request.signal.aborted||e instanceof TypeError||e instanceof ApiHttpError&&([408,429].includes(e.status)||e.status>=500);
   if(!transient)throw e;
   lastReason=retryReason(e,request.signal.aborted);
  }finally{clearTimeout(timer);signal.removeEventListener("abort",cancel);request.abort()}
  const delay=Math.min(5000,1000*2**attempt++);
  if(Date.now()+delay>=deadline)break;
  onRetry({attempt,reason:lastReason});
  await new Promise<void>((resolve,reject)=>{
   const abort=()=>{clearTimeout(wait);reject(new DOMException("Aborted","AbortError"))};
   const wait=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve()},delay);
   signal.addEventListener("abort",abort,{once:true});
   if(signal.aborted)abort();
  });
 }
 if(signal.aborted)throw new DOMException("Aborted","AbortError");
 throw new Error(lastReason+" Startup timed out. Check the backend or retry the connection.");
}

export async function backendReady(signal:AbortSignal){
 const result=await fetch(apiBase+"/health/ready",{signal,cache:"no-store"});
 if(!result.ok)throw new ApiHttpError("Backend or database is not ready ("+result.status+").",result.status);
 const data=await result.json().catch(()=>null);
 if(data?.database!=="ready")throw new ApiHttpError("Waiting for the backend database.",503);
}
