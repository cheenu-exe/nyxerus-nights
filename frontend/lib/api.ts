import {createClient} from "@supabase/supabase-js";
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabase=url&&key?createClient(url,key):null;
export const apiBase=(process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000").replace(/\/$/,"");
export async function api<T>(path:string, token:string, options:RequestInit={}):Promise<T>{
 const headers=new Headers(options.headers);
 headers.set("Authorization","Bearer "+token);
 if(options.body&&!(options.body instanceof FormData)) headers.set("Content-Type","application/json");
 const response=await fetch(apiBase+path,{...options,headers});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(typeof data.detail==="string"?data.detail:"Request failed ("+response.status+")");}
 return response.json();
}
export function socketUrl(code:string){return apiBase.replace(/^http/,"ws")+"/ws/rooms/"+encodeURIComponent(code);}
