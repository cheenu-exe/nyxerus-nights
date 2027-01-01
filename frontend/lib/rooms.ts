// Room links are simply an alternate representation of an existing room code.
export function normalizeRoomCode(value:string):string|null{
 const code=value.replace(/[\s-]/g,"").toUpperCase();
 return /^[0-9A-F]{12}$/.test(code)?code:null;
}
export function formatRoomCode(code:string){return code.match(/.{1,4}/g)?.join("-")||code}
export function roomPath(code:string){return "/room/"+encodeURIComponent(code)}
export function codeFromRoomInput(input:string,origin:string):string|null{
 const value=input.trim(),plain=normalizeRoomCode(value);
 if(plain)return plain;
 try{
  const url=new URL(value,origin);
  if(url.origin!==origin||url.username||url.password||!["http:","https:"].includes(url.protocol))return null;
  const match=url.pathname.match(/^\/room\/([^/]+)\/?$/i);
  return normalizeRoomCode(match?decodeURIComponent(match[1]):url.pathname==="/"?url.searchParams.get("room")||"":"");
 }catch{return null}
}
