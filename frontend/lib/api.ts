import {createClient} from "@supabase/supabase-js";
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabase=url&&key?createClient(url,key):null;
export const apiBase=(process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000").replace(/\/$/,"");
export class ApiHttpError extends Error {
 constructor(message:string,public status:number){super(message);this.name="ApiHttpError"}
}
export async function api<T>(path:string, token:string, options:RequestInit={}):Promise<T>{
 const headers=new Headers(options.headers);
 headers.set("Authorization","Bearer "+token);
 if(options.body&&!(options.body instanceof FormData)) headers.set("Content-Type","application/json");
 const response=await fetch(apiBase+path,{...options,headers});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new ApiHttpError(typeof data?.detail==="string"?data.detail:"Request failed ("+response.status+")",response.status);}
 return response.json();
}
export function socketUrl(code:string){return apiBase.replace(/^http/,"ws")+"/ws/rooms/"+encodeURIComponent(code);}

// Unlike fetch(), XMLHttpRequest reports the actual request-body transfer.
export class UploadHttpError extends Error {
 constructor(message:string,public status:number,public hasDetail:boolean){super(message);this.name="UploadHttpError"}
}
export function uploadWithProgress<T>(path:string,token:string,data:FormData,onProgress:(loaded:number,total:number|null)=>void,onSent:()=>void):Promise<T>{
 return new Promise((resolve,reject)=>{
  const request=new XMLHttpRequest();
  request.upload.addEventListener("progress",event=>onProgress(event.loaded,event.lengthComputable&&event.total>0?event.total:null));
  request.upload.addEventListener("load",onSent);
  request.addEventListener("load",()=>{
   let body:any;
   try{body=JSON.parse(request.responseText)}catch{body=null}
   if(request.status>=200&&request.status<300&&body!==null)resolve(body as T);
   else reject(new UploadHttpError(typeof body?.detail==="string"?body.detail:"Upload failed ("+request.status+")",request.status,typeof body?.detail==="string"));
  });
  request.addEventListener("error",()=>reject(new Error("Upload connection interrupted before the server confirmed the result.")));
  request.addEventListener("abort",()=>reject(new Error("Upload interrupted.")));
  request.addEventListener("timeout",()=>reject(new Error("Upload timed out.")));
  request.open("POST",apiBase+path);
  request.setRequestHeader("Authorization","Bearer "+token);
  request.send(data);
 });
}
