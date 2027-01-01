"use client";

import {useEffect,useRef,useState,useCallback} from "react";
import {ArrowRight,Check,Clapperboard,Film,Headphones,Library,Link2,LoaderCircle,LogOut,Plus,Search,Settings2,Upload,Users,X,HardDrive,FileVideo,Clock,Play,Info,CalendarClock,Cloud,Trash2,Copy,Pencil,BadgeCheck,ShieldCheck,MessageCircle,Zap,RefreshCw} from "lucide-react";
import type {Session} from "@supabase/supabase-js";
import {supabase,api,uploadWithProgress,UploadHttpError,ApiHttpError} from "../lib/api";
import {backendReady,retryRead,STARTUP_TIMEOUT_MS,type StartupPhase,type BootstrapData,type StartupRetry} from "../lib/bootstrap";
import {Movie,Room,RoomMode,RoomSummary,User,RecentMovie,ScheduledShow,formatTime} from "../lib/types";
import {normalizeRoomCode,formatRoomCode,roomPath,codeFromRoomInput} from "../lib/rooms";
import WatchRoom from "../components/WatchRoom";
import UploadProgress,{type UploadStatus,type StorageProgress} from "../components/UploadProgress";

type Modal="auth"|"join"|"create"|"upload"|"profile"|"details"|"edit"|null;
type StartupState={key:string;status:"loading"|"ready"|"error";phase:StartupPhase;retrying:boolean;message?:string;startedAt:number;retry?:StartupRetry;combined?:boolean};
const STARTUP_STAGES: {id:StartupPhase;label:string}[]=[{id:"backend",label:"Connecting to the backend"},{id:"account",label:"Verifying your account & permissions"},{id:"dashboard",label:"Loading rooms and movie library"},{id:"room",label:"Restoring your room"}];

function StartupScreen({phase,retrying,error,signedIn,onRetry,onSignOut,startedAt,retry,combined}:{phase:StartupPhase;retrying:boolean;error?:string;signedIn:boolean;onRetry:()=>void;onSignOut:()=>void;startedAt?:number;retry?:StartupRetry;combined?:boolean}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{if(error)return;setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[startedAt,error]);
 const elapsed=startedAt?Math.max(0,Math.floor((now-startedAt)/1000)):0;
 const stages=combined&&signedIn?[{id:"backend" as const,label:"Connecting & loading your dashboard"},...(phase==="room"?[{id:"room" as const,label:"Restoring your room"}]:[])]:STARTUP_STAGES.slice(0,signedIn?(phase==="room"?4:3):1);
 const index=stages.findIndex(s=>s.id===phase);
 return <main className="startup-screen"><section className="startup-card" aria-busy={!error}>
  <span className="brand-icon"><Clapperboard size={26}/></span>
  <h1>{error?"Couldn't open Nyxerus Nights":"Opening Nyxerus Nights"}</h1>
  <p className="startup-description">{error?"Your dashboard stays hidden until the server can confirm your access.":retrying?"The server is taking longer than expected. Retrying automatically…":signedIn?"Getting your account, permissions and library ready.":"Connecting to the server…"}</p>
  <div className="startup-stages">{stages.map((step,i)=><div key={step.id} className={"startup-step "+(i<index?"complete":i===index?"current":"")}><span>{i<index?<Check size={17}/>:i===index&&!error?<LoaderCircle className="spin" size={17}/>:<span className="startup-point"/>}</span>{step.label}</div>)}</div>
  {retrying&&retry&&<p className="startup-retry" role="status">{retry.reason} Retrying · attempt {retry.attempt+1}</p>}
  {error?<><p className="startup-error" role="alert">{error}</p><div className="startup-actions"><button className="button primary" onClick={onRetry}><RefreshCw size={16}/> Retry connection</button>{signedIn&&<button className="button subtle" onClick={onSignOut}><LogOut size={16}/> Sign out</button>}</div></>:<><div className="startup-footer"><span role="status">{elapsed>=15?"Render may be waking from sleep.":"Waiting for the server."}</span><span className="startup-elapsed">{Math.floor(elapsed/60)}:{String(elapsed%60).padStart(2,"0")} elapsed</span></div>{signedIn&&elapsed>=8&&<button className="button text-button" onClick={onSignOut}><LogOut size={15}/> Sign out</button>}</>}
 </section></main>;
}

type Probe={source_kind:string;mime_type:string;file_size:number};
const localDate=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
const fileSize=(n:number)=>n>=1024**3?(n/1024**3).toFixed(2)+" GB":(n/1024**2).toFixed(1)+" MB";

function Brand({onClick}:{onClick:()=>void}){
 return <button className="brand" onClick={onClick} aria-label="Nyxerus Nights home"><span className="brand-icon"><Clapperboard size={21}/></span><span>Nyxerus <span className="brand-nights">Nights</span></span></button>;
}

function posterStyle(title:string):React.CSSProperties{
 const hue=Array.from(title).reduce((n,ch)=>(n*31+ch.charCodeAt(0))%360,0);
 return {background:`linear-gradient(145deg,hsl(${hue} 26% 28%),hsl(${(hue+35)%360} 26% 11%) 65%,#0d0d0f)`};
}
function MoviePoster({movie}:{movie:Pick<Movie,"title"|"poster_url"|"resolution">&Partial<Pick<Movie,"genre"|"year">>}){
 return <>{movie.poster_url?<img src={movie.poster_url} alt=""/>:null}<span className="poster-shade"/><span className="poster-quality">{movie.resolution}</span><span className="poster-text"><small>{[movie.genre,movie.year].filter(Boolean).join(" · ")||"Movie"}</small><strong>{movie.title}</strong></span><span className="poster-action"><Info size={16}/> Details</span></>;
}

export default function NightsApp({incomingCode=""}:{incomingCode?:string}){
 const [session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[user,setUser]=useState<User|null>(null);
 const [startup,setStartup]=useState<StartupState|null>(null),[startupRetry,setStartupRetry]=useState(0),[authError,setAuthError]=useState("");
 const [rooms,setRooms]=useState<RoomSummary[]>([]),[movies,setMovies]=useState<Movie[]>([]),[recent,setRecent]=useState<RecentMovie[]>([]),[room,setRoom]=useState<Room|null>(null);
 const [modal,setModal]=useState<Modal>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [signup,setSignup]=useState(false),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[username,setUsername]=useState("");
 const [joinCode,setJoinCode]=useState(normalizeRoomCode(incomingCode)||"");
 const [mode,setMode]=useState<RoomMode>("theater"),[roomName,setRoomName]=useState(""),[selected,setSelected]=useState<Movie|null>(null),[query,setQuery]=useState("");
 const [storage,setStorage]=useState<{movie_count:number;total_bytes:number}|null>(null),[uploadFile,setUploadFile]=useState<File|null>(null),[dragging,setDragging]=useState(false);
 const [schedule,setSchedule]=useState(false),[showTime,setShowTime]=useState(""),[shows,setShows]=useState<ScheduledShow[]>([]),[copiedShow,setCopiedShow]=useState("");
 const [uploadMode,setUploadMode]=useState<"file"|"external">("external"),[externalUrl,setExternalUrl]=useState(""),[externalProbe,setExternalProbe]=useState<Probe|null>(null),[externalMinutes,setExternalMinutes]=useState("");
 const [uploadStatus,setUploadStatus]=useState<UploadStatus|null>(null),[uploading,setUploading]=useState(false);
 const uploadActive=useRef(false),pendingJoin=useRef(!!incomingCode),requestedRoom=useRef(normalizeRoomCode(incomingCode));
 const admin=!!session&&user?.id===session.user.id&&user.admin;
 const token=session?.access_token;
 const signedIn=!!session;
 const sessionKey=session?session.user.id+":"+session.user.email+":"+(session.user.email_confirmed_at||"unconfirmed"):"guest";
 const tokenRef=useRef(token);tokenRef.current=token;
 const startupReady=startup?.key===sessionKey&&startup.status==="ready";

 useEffect(()=>{
  if(!supabase){setAuthError("Sign-in service needs configuration.");setLoading(false);return;}
  const client=supabase;
  let active=true,eventSeen=false;
  const {data}=client.auth.onAuthStateChange((_,s)=>{if(active){eventSeen=true;setSession(s);setLoading(false);setAuthError("")}});
  client.auth.getSession().then(({data,error})=>{if(active&&!eventSeen){setSession(data.session);setAuthError(error?.message||"");setLoading(false)}}).catch(()=>{if(active&&!eventSeen){setAuthError("Could not restore your sign-in session.");setLoading(false)}});
  return()=>{active=false;data.subscription.unsubscribe()};
 },[]);
 useEffect(()=>{
  // Support the new /room/CODE route and old ?room=CODE links. Neither is
  // an authentication credential separate from the code.
  const url=new URL(location.href);
  const raw=incomingCode||url.searchParams.get("room")||"";
  if(raw){
   const code=normalizeRoomCode(raw);
   if(code){requestedRoom.current=code;setJoinCode(code);pendingJoin.current=true;history.replaceState(null,"",roomPath(code)+url.hash)}
   else{setError("Invalid room link. Ask your host for a new code.");history.replaceState(null,"", "/"+url.hash)}
  }
 },[incomingCode]);
 useEffect(()=>{
  if(!loading&&!signedIn&&requestedRoom.current){pendingJoin.current=true;setModal("auth")}
 },[loading,signedIn]);
 useEffect(()=>{
  if(loading||authError)return;
  const controller=new AbortController(),signal=controller.signal;
  let phase:StartupPhase="backend",combined=sessionKey!=="guest";
  const startedAt=Date.now(),deadline=startedAt+STARTUP_TIMEOUT_MS;
  const update=(status:StartupState["status"],retrying=false,message?:string,retry?:StartupRetry)=>{if(!signal.aborted)setStartup({key:sessionKey,status,phase,retrying,message,startedAt,retry,combined})};
  const step=(next:StartupPhase)=>{phase=next;update("loading")};
  const read=<T,>(fn:(signal:AbortSignal)=>Promise<T>)=>retryRead(fn,signal,info=>update("loading",true,undefined,info),deadline);
  const get=<T,>(path:string,requestSignal:AbortSignal)=>api<T>(path,tokenRef.current||"",{signal:requestSignal,cache:"no-store"});
  // Each account is loaded independently. Do not render a partial dashboard or
  // reuse another account's permissions while its own role is being checked.
  update("loading");
  setUser(null);setMovies([]);setRooms([]);setRecent([]);setShows([]);setStorage(null);setSelected(null);setRoom(null);
  async function load(){
   if(sessionKey==="guest"){await read(backendReady);if(!signal.aborted)update("ready");return}
   // A successful authenticated bootstrap proves that the backend, auth provider
   // and database are ready. Skip the redundant health probe and repeated
   // Supabase user lookups for the individual dashboard endpoints.
   let snapshot:BootstrapData;
   try{snapshot=await read(s=>get<BootstrapData>("/api/bootstrap",s))}
   catch(e){
    if(signal.aborted)return;
    if(!(e instanceof ApiHttpError)||e.status!==404)throw e;
    // Frontend and backend deploy independently; keep old Render builds usable.
    combined=false;step("account");
    const identity=await read(s=>get<User>("/api/auth/me",s));
    if(signal.aborted)return;
    if(identity.id!==session?.user.id||typeof identity.admin!=="boolean")throw new Error("The server could not confirm your account. Sign in again.");
    snapshot={user:identity,rooms:[],history:[],schedules:[],movies:[],storage:null};
    if(identity.email_verified!==false){
     step("dashboard");
     const [rooms,history,schedules,movies,storage]=await read(s=>Promise.all([
      get<RoomSummary[]>("/api/rooms",s),get<RecentMovie[]>("/api/history",s),get<ScheduledShow[]>("/api/schedules",s),
      get<Movie[]>(identity.admin?"/api/movies":"/api/catalog",s),
      identity.admin?get<{movie_count:number;total_bytes:number}>("/api/admin/storage",s):Promise.resolve(null)
     ]));
     snapshot={user:identity,rooms,history,schedules,movies,storage};
    }
   }
   if(signal.aborted)return;
   const {user:u,rooms:r,history:h,schedules:sh,movies:m,storage:space}=snapshot;
   if(!u||u.id!==session?.user.id||typeof u.admin!=="boolean")throw new Error("The server could not confirm your account. Sign in again.");
   if(u.email_verified===false){
    setUser(u);setUsername(u.username);setModal(null);update("ready");return;
   }
   if(![r,h,sh,m].every(Array.isArray)||u.admin&&!space)throw new Error("The backend returned incomplete dashboard data. Retry the connection.");
   let saved:{code:string;userId:string}|null=null;
   try{saved=JSON.parse(sessionStorage.getItem("nyxerus-active-room")||"null")}catch{}
   const requested=requestedRoom.current;
   const restore=!!saved&&saved.userId===u.id&&typeof saved.code==="string"&&(!requested||saved.code===requested);
   let restored:Room|null=null;
   if(restore){
    step("room");
    try{restored=await read(s=>get<Room>("/api/rooms/"+encodeURIComponent(saved!.code),s))}
    catch(e){
     if(signal.aborted)return;
     if(!(e instanceof ApiHttpError)||![403,404].includes(e.status))throw e;
     try{sessionStorage.removeItem("nyxerus-active-room")}catch{}
     if(!requested)history.replaceState(null,"","/");
     setNotice("Your previous room is no longer available.");
    }
   }
   if(signal.aborted)return;
   setUser(u);setUsername(u.username);setRooms(r);setRecent(h);setShows(sh);setMovies(m);setStorage(space);
   if(restored){
    setRoom(restored);setModal(null);pendingJoin.current=false;requestedRoom.current=null;setJoinCode("");history.replaceState(null,"",roomPath(restored.code));
   }else if(pendingJoin.current||requested){
    pendingJoin.current=false;if(requested)setJoinCode(requested);setModal("join");
   }
   update("ready");
  }
  void load().catch(e=>{if(!signal.aborted)update("error",false,e instanceof ApiHttpError&&e.status===401?"Your sign-in session expired. Sign out and sign in again.":e instanceof Error?e.message:"Could not connect to the backend.")});
  return()=>controller.abort();
 },[loading,authError,sessionKey,startupRetry]);
 useEffect(()=>{
  if(!uploading)return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=""};
  window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);
 },[uploading]);
 const refreshHistory=useCallback(async()=>{if(token)try{setRecent(await api<RecentMovie[]>("/api/history",token))}catch{}},[token]);
 const refreshRooms=useCallback(async()=>{if(token)try{const [r,scheduled]=await Promise.all([api<RoomSummary[]>("/api/rooms",token),api<ScheduledShow[]>("/api/schedules",token)]);setRooms(r);setShows(scheduled)}catch(e){setError(e instanceof Error?e.message:"Couldn't refresh rooms")}},[token]);
 useEffect(()=>{if(!token||room||!startupReady)return;const timer=setInterval(refreshRooms,15000);return()=>clearInterval(timer)},[token,room,refreshRooms,startupReady]);
 useEffect(()=>{if(modal==="upload"&&uploadStatus?.error&&!uploading)document.querySelector(".upload-progress")?.scrollIntoView({block:"nearest"})},[modal,uploadStatus?.error,uploading]);
 useEffect(()=>{if(!modal)return;const listener=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!uploadActive.current&&!busy)setModal(null)};window.addEventListener("keydown",listener);return()=>window.removeEventListener("keydown",listener)},[modal,busy]);

 function show(next:Modal){if(uploadActive.current)return;setError("");setNotice("");setModal(next)}
 function close(){if(!uploadActive.current&&!busy){setModal(null);setError("");setNotice("")}}
 async function action(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError("");setNotice("");try{await fn()}catch(e){setError(e instanceof Error?e.message:"Something went wrong")}finally{setBusy(false)}}
 async function auth(e:React.FormEvent){
  e.preventDefault();await action(async()=>{
   if(!supabase)throw Error("Sign-in service is not configured.");
   const code=codeFromRoomInput(joinCode,location.origin);
   const res=signup?await supabase.auth.signUp({email,password,...(code?{options:{emailRedirectTo:location.origin+roomPath(code)}}:{})}):await supabase.auth.signInWithPassword({email,password});
   if(res.error)throw res.error;
   if(signup&&!res.data.session)setNotice("Check your email to confirm your account.");
   else{setModal(pendingJoin.current||joinCode?"join":null);pendingJoin.current=false;setPassword("")}
  })
 }
 function enter(r:Room){
  setRoom(r);setModal(null);setJoinCode("");pendingJoin.current=false;requestedRoom.current=null;history.replaceState(null,"",roomPath(r.code));
  if(session?.user.id)try{sessionStorage.setItem("nyxerus-active-room",JSON.stringify({code:r.code,userId:session.user.id}))}catch{}
 }
 async function join(e:React.FormEvent){
  e.preventDefault();if(!token)return;
  await action(async()=>{
   const code=codeFromRoomInput(joinCode,location.origin);
   if(!code)throw Error("Enter the 12-character room code or a Nyxerus Nights room link.");
   enter(await api<Room>("/api/rooms/"+encodeURIComponent(code)+"/join",token,{method:"POST"}));
  })
 }
 function openJoin(){if(!signedIn)pendingJoin.current=true;show(signedIn?"join":"auth")}
 function openDetails(movie:Movie){if(signedIn){setSelected(movie);show("details")}}
 function openCreate(nextMode:RoomMode="theater",movie:Movie|null=null){
  if(!admin)return;setMode(nextMode);setSelected(movie);setRoomName("");setSchedule(false);show("create")
 }
 function openSchedule(movie:Movie|null=null){if(!admin)return;setMode("theater");setSelected(movie);setRoomName("");setSchedule(true);setShowTime(localDate(new Date(Date.now()+3600000)));show("create")}
 async function copyScheduled(code:string){if(!token)return;await action(async()=>{const link=await api<{url:string}>("/api/rooms/"+code+"/share",token,{method:"POST"});try{await navigator.clipboard.writeText(link.url);setCopiedShow(code);setTimeout(()=>setCopiedShow(""),1800)}catch{window.prompt("Copy room link",link.url)}})}
 async function cancelShow(code:string){if(!token||!confirm("Close this scheduled movie night?"))return;await action(async()=>{await api("/api/rooms/"+code+"/close",token,{method:"POST"});await refreshRooms()})}
 async function create(e:React.FormEvent){
  e.preventDefault();if(!token||!admin||mode==="theater"&&!selected)return;
  await action(async()=>enter(await api<Room>("/api/rooms",token,{method:"POST",body:JSON.stringify({movie_id:mode==="theater"?selected!.id:null,name:roomName,scheduled_at:schedule?new Date(showTime).toISOString():null})})))
 }
 async function rejoin(r:Pick<RoomSummary,"code">){if(token)await action(async()=>enter(await api<Room>("/api/rooms/"+r.code,token)))}
 function openUpload(){if(!admin)return;setUploadFile(null);setUploadStatus(null);setUploadMode("external");setExternalUrl("");setExternalProbe(null);setExternalMinutes("");show("upload")}
 function chooseFile(file?:File){if(!file)return;setUploadFile(file);setUploadStatus(null);setError("")}
 async function checkExternal(){if(!token||!externalUrl.trim())return;await action(async()=>{setExternalProbe(await api<Probe>("/api/movies/external/probe",token,{method:"POST",body:JSON.stringify({url:externalUrl})}));setNotice("Link verified: the source supports byte-range streaming.")})}
 function metadataFields(data:FormData){return {title:String(data.get("title")||""),description:String(data.get("description")||""),genre:String(data.get("genre")||"")||null,year:data.get("year")?Number(data.get("year")):null,rating:String(data.get("rating")||"")||null}}
 async function editMovie(e:React.FormEvent<HTMLFormElement>){e.preventDefault();if(!token||!selected)return;const fields=metadataFields(new FormData(e.currentTarget));await action(async()=>{const movie=await api<Movie>("/api/movies/"+selected.id,token,{method:"PATCH",body:JSON.stringify(fields)});setMovies(old=>old.map(m=>m.id===movie.id?movie:m));setSelected(movie);setModal("details")})}
 async function deleteMovie(movie:Movie){if(!token||!confirm("Delete "+movie.title+" from the collection?"))return;await action(async()=>{const result=await api<{warning?:string}>("/api/movies/"+movie.id,token,{method:"DELETE"});setMovies(old=>old.filter(m=>m.id!==movie.id));setModal(null);setSelected(null);if(result.warning)setNotice(result.warning);api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token).then(setStorage).catch(()=>{})})}
 async function upload(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(!token||!admin||uploadActive.current)return;
  if(uploadMode==="external"){
   const data=new FormData(e.currentTarget),fields=metadataFields(data);
   if(!externalProbe){setError("Check the external link first.");return}
   await action(async()=>{const movie=await api<Movie>("/api/movies/external",token,{method:"POST",body:JSON.stringify({...fields,url:externalUrl,duration:Number(externalMinutes)*60,rights_confirmed:data.get("rights_confirmed")==="true"})});setMovies(old=>[movie,...old]);setModal(null);setNotice("Video added from external storage.");api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token).then(setStorage).catch(()=>{})});return
  }
  if(!uploadFile){setError("Choose a video file first.");return}
  if(!/\.(mp4|webm|mkv|mov|avi)$/i.test(uploadFile.name)){setError("Choose an MP4, WebM, MKV, MOV or AVI file.");return}
  const data=new FormData(e.currentTarget),uploadId=crypto.randomUUID();data.set("file",uploadFile);data.set("upload_id",uploadId);data.set("background","true");if(!data.get("year"))data.delete("year");
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,stopped=false,sent=false,polling=false;
  let latest:StorageProgress|null=null,lastSeen=0;
  uploadActive.current=true;setUploading(true);setBusy(true);setError("");setNotice("");
  setUploadStatus({transfer:{loaded:0,total:null},sent:false,storage:null,error:null,complete:false});
  async function poll(){
   if(stopped)return;
   const requestController=new AbortController();
   const cancel=()=>requestController.abort();controller.signal.addEventListener("abort",cancel,{once:true});
   const timeout=setTimeout(cancel,10000);
   try{
    const progress=await api<StorageProgress>("/api/movies/uploads/"+uploadId,token!,{signal:requestController.signal,cache:"no-store"});
    if(!stopped){latest=progress;lastSeen=Date.now();setUploadStatus(old=>old?{...old,storage:progress,reconnecting:false}:old)}
   }catch{}finally{clearTimeout(timeout);controller.signal.removeEventListener("abort",cancel)}
   if(!stopped)timer=setTimeout(poll,1000);
  }
  function beginPolling(){if(!polling){polling=true;void poll()}}
  async function waitForResult():Promise<Movie>{
   const started=Date.now();
   for(;;){
    const progress=latest as StorageProgress|null;
    if(progress?.stage==="complete"){
     if(progress.movie)return progress.movie;
     throw Error("The server reports that the upload completed. Refresh your collection before uploading again.");
    }
    if(progress?.stage==="failed")throw Error(progress.error||"The server could not finish the upload. Check the Render logs.");
    // Status may initially be absent while an interrupted request is being staged.
    // Do not re-upload automatically: a file could still be saving in R2.
    if(Date.now()-(lastSeen||started)>90000)throw Error("The server could not confirm the upload. Check your collection and Render logs before retrying.");
    await new Promise(resolve=>setTimeout(resolve,500));
   }
  }
  try{
   let movie:Movie;
   let receipt:Movie|{accepted:true;upload_id:string}|null=null;
   try{
    receipt=await uploadWithProgress<Movie|{accepted:true;upload_id:string}>("/api/movies/upload",token,data,
     (loaded,total)=>setUploadStatus(old=>old?{...old,transfer:{loaded,total}}:old),
     ()=>{sent=true;setUploadStatus(old=>old?{...old,sent:true}:old);beginPolling()});
   }catch(e){
    // If the response was interrupted after sending, the upload may still succeed.
    // A known server rejection should be displayed immediately, not treated as a disconnect.
    const recover=sent&&(!(e instanceof UploadHttpError)||(!e.hasDetail&&[0,502,503,504].includes(e.status)));
    if(!recover)throw e;
    setUploadStatus(old=>old?{...old,reconnecting:true}:old);beginPolling();
   }
   if(!receipt||("accepted" in receipt&&receipt.accepted)){sent=true;beginPolling();movie=await waitForResult()}
   else movie=receipt as Movie;
   setUploadStatus(old=>old?{...old,sent:true,complete:true,reconnecting:false}:old);setMovies(old=>[movie,...old.filter(m=>m.id!==movie.id)]);
   api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token).then(setStorage).catch(()=>{});
  }catch(e){setUploadStatus(old=>old?{...old,reconnecting:false,error:e instanceof Error?e.message:"Upload failed. Try again."}:old)}
  finally{stopped=true;controller.abort();clearTimeout(timer);uploadActive.current=false;setUploading(false);setBusy(false)}
 }
 async function signOut(){
  if(uploadActive.current)return;
  try{
   const result=await supabase?.auth.signOut({scope:"local"});
   if(result?.error)throw result.error;
   try{sessionStorage.removeItem("nyxerus-active-room")}catch{}
   setModal(null);setRoom(null);setUser(null);setSession(null);requestedRoom.current=null;pendingJoin.current=false;setJoinCode("");history.replaceState(null,"","/");
  }catch(e){const message=e instanceof Error?e.message:"Could not sign out. Try again.";if(!startupReady)setStartup(previous=>previous?{...previous,status:"error",message}:previous);else setNotice(message)}
 }
 const exit=useCallback((reason?:string)=>{setRoom(null);requestedRoom.current=null;pendingJoin.current=false;history.replaceState(null,"","/");try{sessionStorage.removeItem("nyxerus-active-room")}catch{}if(reason)setError(reason);void refreshRooms();void refreshHistory()},[refreshRooms,refreshHistory]);

 if(loading)return <div className="loading-screen" role="status"><Clapperboard size={36}/><span>Opening Nyxerus Nights…</span></div>;
 if(authError||!startupReady||signedIn&&!user){
  const current=startup?.key===sessionKey?startup:null;
  return <StartupScreen phase={current?.phase||"backend"} retrying={!!current?.retrying} retry={current?.retry} startedAt={current?.startedAt} combined={current?.combined??signedIn} error={authError||(current?.status==="error"?current.message:undefined)} signedIn={signedIn} onRetry={()=>{if(authError){location.reload();return}setStartup(null);setStartupRetry(v=>v+1)}} onSignOut={()=>void signOut()}/>;
 }
 if(room&&token&&user&&user.id===session?.user.id)return <WatchRoom initial={room} token={token} user={user} movies={admin?movies:[]} onExit={exit}/>;
 const visibleShows=shows.filter(s=>s.status==="scheduled"||s.status==="live");
 const filteredMovies=movies.filter(m=>(m.title+" "+m.description+" "+(m.genre||"")+" "+(m.year||"")+" "+m.resolution+" "+m.video_codec).toLowerCase().includes(query.toLowerCase()));
 const startAuth=(register=false)=>{setSignup(register);show("auth")};
 function inlineJoin(e:React.FormEvent){
  e.preventDefault();
  if(signedIn){void join(e);return}
  const code=codeFromRoomInput(joinCode,location.origin);
  if(!code){setError("Enter the 12-character room code or a Nyxerus Nights room link.");return}
  requestedRoom.current=code;pendingJoin.current=true;setJoinCode(code);history.replaceState(null,"",roomPath(code));startAuth();
 }
 async function copyShowCode(code:string){
  try{await navigator.clipboard.writeText(code);setNotice("Room code copied.")}catch{window.prompt("Copy room code",code)}
 }
 const joinForm=(landing=false)=><form className={"inline-join "+(landing?"landing-join":"")} onSubmit={inlineJoin}><input aria-label="Enter room code" placeholder="Enter room code or link" value={joinCode} onChange={e=>setJoinCode(e.target.value)} required autoComplete="off" spellCheck={false} maxLength={500}/><button className="button subtle" disabled={busy||user?.email_verified===false}><ArrowRight size={16}/> Join{!landing?" room":""}</button></form>;
 return <div className="app-shell">
  <header className="app-header"><div className="cinema-container header-inner">
   <Brand onClick={()=>{setError("");window.scrollTo({top:0,behavior:"smooth"})}}/>
   {!signedIn&&<nav className="main-nav" aria-label="Main navigation"><a href="#library">Library</a><a href="#how">How it works</a><a href="#features">Features</a></nav>}
   <div className="header-actions">{signedIn?<><div className="header-profile"><span className="avatar">{(user?.username||session?.user.email||"?").charAt(0).toUpperCase()}</span><span className="profile-name">{user?.username||"Profile"}</span></div><button className="icon-btn settings-btn" aria-label="Profile settings" title="Profile settings" onClick={()=>{setUsername(user?.username||"");show("profile")}}><Settings2 size={19}/></button><button className="button subtle" onClick={signOut}><LogOut size={16}/> Sign out</button></>:<><button className="button text-button" onClick={()=>startAuth()}>Sign in</button><button className="button primary" onClick={()=>startAuth(true)}>Get started</button></>}</div>
  </div></header>
  {error&&!modal&&<div role="alert" className="toast error">{error}<button className="icon-btn" onClick={()=>setError("")} aria-label="Dismiss error"><X size={17}/></button></div>}
  {notice&&!modal&&<div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setNotice("")}><X size={17}/></button></div>}
  {!supabase&&<div role="alert" className="toast error">Sign-in service needs configuration.</div>}
  {!signedIn?<main>
   <section className="landing-hero"><div className="cinema-container landing-content">
    <span className="hero-badge"><Zap size={14}/> Host-led playback · Room chat · Code entry</span>
    <h1>Watch the same film.<br/>Together. <em>In sync.</em></h1>
    <p>Bring your people together in private watch rooms. The host controls playback, everyone watches in sync, and the conversation never has to stop.</p>
    <div className="hero-actions"><button className="button primary" onClick={()=>startAuth()}><Play size={19}/> Open dashboard</button>{joinForm(true)}</div>
    <div className="landing-library-preview"><Film size={29}/><div><strong>Your next movie night starts here.</strong><small>Sign in to browse the private movie library.</small></div><button className="button subtle" onClick={()=>startAuth()}>Browse library <ArrowRight size={16}/></button></div>
   </div></section>
   <section className="landing-section alternate" id="features"><div className="cinema-container">
    <h2>A shared room, not a screen-share</h2><p className="section-intro">Everyone loads the configured video source while the room keeps playback synchronized.</p>
    <div className="feature-grid">{[{icon:Play,title:"Synchronized playback",desc:"Play, pause and seek together, controlled by the host."},{icon:Film,title:"Original quality",desc:"Watch from the source file, with video format and quality details."},{icon:MessageCircle,title:"Room chat",desc:"Chat and send reactions without leaving the movie."},{icon:Link2,title:"Join by code",desc:"Enter a room code or open the link shared by your host."},{icon:CalendarClock,title:"Scheduled shows",desc:"Plan the next movie night and join its lobby before it starts."},{icon:Headphones,title:"Voice & lounge rooms",desc:"Talk with the room, even when there's no film playing."}].map(({icon:Icon,title,desc})=><article className="feature-card" key={title}><Icon size={23}/><h3>{title}</h3><p>{desc}</p></article>)}</div>
   </div></section>
   <section className="landing-section" id="how"><div className="cinema-container"><h2>How Nyxerus works</h2><div className="steps-grid">{[{icon:Film,title:"Pick a film",desc:"The admin adds authorized media to the library."},{icon:Plus,title:"Create a room",desc:"The admin opens a watch room or schedules a show."},{icon:Users,title:"Join with a code",desc:"Friends sign in and enter the shared code or link."},{icon:Play,title:"Watch together",desc:"The host starts playback and the room stays in sync."}].map(({icon:Icon,title,desc})=><article className="step-card" key={title}><Icon size={22}/><h3>{title}</h3><p>{desc}</p></article>)}</div><div className="movie-night-cta"><Clapperboard size={30}/><h3>Start a shared movie night</h3><p>Rooms are created by the admin. Friends join with the room code or link.</p><button className="button primary" onClick={()=>startAuth()}>Open dashboard <ArrowRight size={16}/></button></div></div></section>
   <section className="landing-section alternate" id="library"><div className="cinema-container"><div className="section-title"><div><h2>In the library now</h2><p className="section-intro">Your private movie collection is available after sign-in.</p></div><button className="button subtle" onClick={()=>startAuth()}>Sign in <ArrowRight size={16}/></button></div><div className="empty-state"><Film size={32}/><p>Sign in to explore the library.</p></div></div></section>
  </main>:<main className="cinema-container dashboard">
   <div className="dashboard-welcome"><div><h1>Welcome back{user?.username?", "+user.username.split(" ")[0]:""}</h1><p>Pick a movie, join a room, or plan your next movie night.</p></div>{joinForm()}</div>
   <div className={"admin-banner "+(admin?"is-admin":"")}><div className="banner-message">{admin?<BadgeCheck size={23}/>:<ShieldCheck size={23}/>}<div><strong>{admin?"Administrator":user?.email_verified===false?"Verify your email":"Room member"}</strong><small>{admin?"You can upload movies, schedule shows and create rooms.":user?.email_verified===false?"Confirm your email through Supabase and sign in again to unlock room access.":"Join a room with a code or link from the admin."}</small></div></div>{admin&&<div className="banner-actions"><button className="button subtle" onClick={()=>openSchedule()}><CalendarClock size={17}/> Schedule show</button><button className="button primary" onClick={openUpload}><Upload size={17}/> Upload movie</button></div>}</div>
   {(visibleShows.length>0||shows.some(sh=>sh.status==="done"||sh.status==="cancelled"))&&<section className="dashboard-section"><div className="section-title"><h2 className="section-kicker"><CalendarClock size={17}/> Scheduled shows</h2></div>
    {visibleShows.length?<div className="schedule-list">{visibleShows.map(sh=><article className="schedule-card" key={sh.code||sh.title+sh.scheduled_at}><span className="schedule-icon"><CalendarClock size={22}/></span><div className="schedule-info"><strong>{sh.title}</strong><small>{sh.scheduled_at?new Date(sh.scheduled_at).toLocaleString([],{dateStyle:"medium",timeStyle:"short"}):"Live now"} <span className={"show-badge "+(sh.status==="live"?"is-live":"")}>{sh.status==="live"?"Live":"Upcoming"}</span></small>{sh.host&&sh.code&&<small className="card-room-code">Code: {formatRoomCode(sh.code)}</small>}</div><div className="schedule-actions">{sh.host&&sh.code&&<><button className="button subtle" onClick={()=>copyShowCode(sh.code!)}><Copy size={14}/> Copy code</button><button className="button subtle" onClick={()=>copyScheduled(sh.code!)}><Link2 size={14}/> {copiedShow===sh.code?"Copied":"Copy link"}</button></>}{sh.code&&<button className="button primary" onClick={()=>rejoin({code:sh.code!})}><Play size={14}/> {sh.status==="live"?"Join live":"Open lobby"}</button>}{sh.host&&sh.code&&sh.status==="scheduled"&&<button className="button text-button" onClick={()=>cancelShow(sh.code!)}>Cancel</button>}</div></article>)}</div>:<p className="section-empty">No shows scheduled yet.</p>}
    {shows.some(sh=>sh.status==="done"||sh.status==="cancelled")&&<details className="past-shows"><summary>Past shows</summary>{shows.filter(sh=>sh.status==="done"||sh.status==="cancelled").slice(0,8).map((sh,i)=><div key={i}><strong>{sh.title}</strong><small>{sh.scheduled_at?new Date(sh.scheduled_at).toLocaleString():""} · {sh.status==="done"?"Finished":"Cancelled"}</small></div>)}</details>}</section>}
   <section className="dashboard-section"><div className="section-title"><h2 className="section-kicker"><Clock size={17}/> Recently watched</h2></div>{recent.length?<div className="recent-row">{recent.map(item=><article className="recent-card" key={item.movie.id}><button className="movie-poster" style={posterStyle(item.movie.title)} onClick={()=>{const m=movies.find(m=>m.id===item.movie.id);if(item.room_code)void rejoin({code:item.room_code});else if(m)openDetails(m)}} disabled={!item.room_code&&!movies.some(m=>m.id===item.movie.id)} aria-label={"Open "+item.movie.title}><MoviePoster movie={item.movie}/></button><strong>{item.movie.title}</strong><small>{item.movie.resolution} · {formatTime(item.movie.duration)}</small>{item.room_code&&<button className="button subtle" disabled={busy} onClick={()=>rejoin({code:item.room_code!})}>Rejoin room <ArrowRight size={13}/></button>}</article>)}</div>:<p className="section-empty">Nothing yet. Movies you watch will appear here.</p>}</section>
   <section className="dashboard-section"><div className="section-title"><h2 className="section-kicker"><Users size={17}/> Your rooms</h2><div className="section-actions">{admin&&<button className="button subtle" onClick={()=>openCreate("lounge")}><Plus size={15}/> Create room</button>}<button className="button text-button" onClick={refreshRooms}><RefreshCw size={15}/> Refresh</button></div></div>
    {rooms.length?<div className="room-list">{rooms.map(r=><button key={r.code} className="room-list-item" disabled={busy} onClick={()=>rejoin(r)}><span className="room-list-icon">{r.mode==="lounge"?<Headphones size={19}/>:<Film size={19}/>}</span><span className="room-list-description"><strong>{r.title}</strong><small>{r.movie_title||"Voice & text chat"} · {r.host?"Host":"Member"}</small>{r.host&&<small className="card-room-code">{formatRoomCode(r.code)}</small>}</span><span className="room-list-status">{r.scheduled_at&&!r.started_at?"Scheduled":r.online_count>0?r.online_count+" online":"Open"}</span><ArrowRight size={17}/></button>)}</div>:<p className="section-empty">{admin?"No rooms yet. Create a room or choose a movie below.":"Rooms you join will appear here."}</p>}</section>
   <section className="dashboard-section library-section" id="library"><div className="section-title"><div><h2 className="library-heading"><Film size={23}/> Movie library <small>({movies.length} {movies.length===1?"film":"films"})</small></h2>{storage&&<p className="storage-label"><HardDrive size={14}/> {fileSize(storage.total_bytes)} stored</p>}</div><div className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search movies…" aria-label="Search movies"/></div></div>
    {filteredMovies.length?<div className="movie-grid">{filteredMovies.map(m=><article className="movie-card" key={m.id}><button className="movie-poster" style={posterStyle(m.title)} onClick={()=>openDetails(m)} aria-label={"Movie details for "+m.title}><MoviePoster movie={m}/></button><h3 title={m.title}>{m.title}</h3><small>{m.year?m.year+" · ":""}{formatTime(m.duration)} · {m.resolution}</small><small>{fileSize(m.file_size)} · {m.video_codec} / {m.audio_codec}</small>{admin?<><button className="button primary movie-start" onClick={()=>openCreate("theater",m)}><Play size={14}/> Watch together</button><div className="movie-card-actions"><button className="button text-button" title="Schedule show" aria-label={"Schedule "+m.title} onClick={()=>openSchedule(m)}><CalendarClock size={16}/><span>Schedule</span></button><button className="icon-btn" title="Edit movie" aria-label={"Edit "+m.title} onClick={()=>{setSelected(m);show("edit")}}><Pencil size={15}/></button><button className="icon-btn delete-action" title="Delete movie" aria-label={"Delete "+m.title} onClick={()=>deleteMovie(m)}><Trash2 size={15}/></button></div></>:<button className="button subtle movie-start" onClick={openJoin}><Link2 size={14}/> Join room</button>}</article>)}</div>:<div className="empty-state"><Film size={38}/><h3>{movies.length?"No matching movies":"No movies yet"}</h3><p>{movies.length?"Try a different search.":admin?"Your library is empty. Upload your first movie.":"The admin hasn’t added any movies yet."}</p>{!movies.length&&admin&&<button className="button primary" onClick={openUpload}><Upload size={17}/> Upload your first movie</button>}</div>}
   </section>
  </main>}
  <footer className="app-footer"><div className="cinema-container footer-inner"><Brand onClick={()=>window.scrollTo({top:0,behavior:"smooth"})}/><small>Nyxerus Nights · Original quality, together.</small></div></footer>

  {modal&&<div className="overlay" onClick={close}><section className={"modal "+(modal==="upload"?"upload-modal":"")} role="dialog" aria-modal="true" aria-label={modal==="auth"?"Account":modal==="join"?"Join room":modal==="create"?(schedule?"Schedule movie night":"Start room"):modal==="edit"?"Edit movie":modal==="upload"?"Add a movie":modal==="details"?"Movie details":"Profile settings"} onClick={e=>e.stopPropagation()}>
    <button className="modal-close icon-btn" disabled={busy||uploading} onClick={close} aria-label="Close dialog"><X size={20}/></button>
    {modal==="auth"&&<><span className="modal-icon"><Clapperboard size={25}/></span><h2>{signup?"Create an account":"Welcome back"}</h2><p>{signup?"Create your account to join private rooms.":requestedRoom.current?"Sign in to continue to the shared room.":"Sign in to join your people."}</p><form onSubmit={auth}><label>Email<input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required type="password" autoComplete={signup?"new-password":"current-password"} minLength={6} value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="button primary" disabled={busy}>{busy?<LoaderCircle className="spin" size={18}/>:null}{signup?"Create account":"Sign in"} <ArrowRight size={17}/></button></form><button className="button text-button" onClick={()=>{setSignup(!signup);setError("");setNotice("")}}>{signup?"Already have an account? Sign in":"New here? Create an account"}</button></>}
    {modal==="join"&&<><span className="modal-icon"><Link2 size={25}/></span><h2>Join room</h2><p>Enter the room code or link from your host.</p><form onSubmit={join}><label>Room code<input className="room-code-input" required value={joinCode} onChange={e=>setJoinCode(e.target.value)} placeholder="ABCD-EF12-3456 or room link" maxLength={500} autoComplete="off" autoCapitalize="characters" spellCheck={false}/></label><button className="button primary" disabled={busy}>Enter room <ArrowRight size={17}/></button></form></>}
    {modal==="create"&&admin&&<><span className="modal-icon"><Plus size={25}/></span><h2>{schedule?"Schedule movie night":"Start room"}</h2><p>{schedule?"Create your room now. Playback starts at the selected time.":"Choose how you’re spending tonight."}</p><form onSubmit={create}>{!schedule&&<div className="mode-picker"><button type="button" className={mode==="theater"?"mode-option selected":"mode-option"} onClick={()=>setMode("theater")}><Film size={23}/><strong>Theater</strong><small>Watch together</small></button><button type="button" className={mode==="lounge"?"mode-option selected":"mode-option"} onClick={()=>setMode("lounge")}><Headphones size={23}/><strong>Lounge</strong><small>Just chat</small></button></div>}<label>Room name<input value={roomName} maxLength={80} onChange={e=>setRoomName(e.target.value)} placeholder={mode==="theater"?"Movie night":"After hours"}/></label>{mode==="theater"&&<label>Movie<select required value={selected?.id||""} onChange={e=>setSelected(movies.find(m=>m.id===e.target.value)||null)}><option value="">Choose from the collection</option>{movies.map(m=><option value={m.id} key={m.id}>{m.title}</option>)}</select></label>}{mode==="theater"&&!movies.length&&<button className="button subtle" type="button" onClick={openUpload}><Upload size={17}/> Add a movie first</button>}{schedule&&<label>Start date and time (your local time)<input required type="datetime-local" min={localDate(new Date(Date.now()+60000))} max={localDate(new Date(Date.now()+30*86400000))} value={showTime} onChange={e=>setShowTime(e.target.value)}/></label>}<button className="button primary" disabled={busy||mode==="theater"&&!selected}>{schedule?"Schedule & open room":"Start room"} <ArrowRight size={17}/></button></form></>}
    {modal==="details"&&signedIn&&selected&&<><div className="details-poster" style={posterStyle(selected.title)}><MoviePoster movie={selected}/></div><h2>{selected.title}</h2>{selected.description&&<p>{selected.description}</p>}<div className="movie-detail-grid">{[["Duration",formatTime(selected.duration)],["Resolution",selected.resolution],["File size",fileSize(selected.file_size)],["Video codec",selected.video_codec],["Audio codec",selected.audio_codec],["Bitrate",selected.bitrate>=1e6?(selected.bitrate/1e6).toFixed(1)+" Mbps":Math.round(selected.bitrate/1000)+" Kbps"],["Format",selected.mime_type],...(admin?[["Source",selected.source_kind==="private"||!selected.source_kind?"Private storage":selected.source_kind]]:[]),["Genre",selected.genre||"Not specified"],["Year",selected.year?String(selected.year):"Not specified"],["Rating",selected.rating||"Not specified"]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>{admin?<><button className="button primary" onClick={()=>openCreate("theater",selected)}><Play size={18}/> Start theater room</button><button className="button subtle" onClick={()=>openSchedule(selected)}><CalendarClock size={18}/> Schedule movie night</button><div className="section-actions"><button className="button subtle" onClick={()=>show("edit")}><Pencil size={16}/> Edit details</button><button className="button danger" onClick={()=>deleteMovie(selected)}><Trash2 size={16}/> Delete</button></div></>:<button className="button primary" onClick={openJoin}><Link2 size={18}/> Join a room</button>}</>}
    {modal==="edit"&&admin&&selected&&<><span className="modal-icon"><Pencil size={24}/></span><h2>Edit movie details</h2><form onSubmit={editMovie}><MovieFields movie={selected}/><button className="button primary" disabled={busy}>Save details</button></form></>}
    {modal==="profile"&&signedIn&&<><span className="avatar large">{(user?.username||"?").charAt(0).toUpperCase()}</span><h2>Profile settings</h2><form onSubmit={e=>{e.preventDefault();void action(async()=>{setUser(await api<User>("/api/auth/profile",token!,{method:"PATCH",body:JSON.stringify({username})}));setModal(null)})}}><label>Display name<input required maxLength={80} value={username} onChange={e=>setUsername(e.target.value)}/></label><label>Email<input readOnly value={user?.email||""}/></label><button className="button primary" disabled={busy}>Save profile <Check size={17}/></button></form></>}
    {modal==="upload"&&admin&&<><span className="modal-icon"><Upload size={25}/></span><h2>Add a movie</h2><p>Add authorized media to your private collection.</p><form onSubmit={upload}>
     {!uploadStatus?.complete&&<fieldset disabled={uploading||busy} className={"upload-fields "+(uploading?"upload-fields-collapsed":"")}><div className="source-picker"><button type="button" className={uploadMode==="external"?"selected":""} onClick={()=>{setUploadMode("external");setUploadStatus(null);setError("")}}><Cloud size={17}/> Drive / Dropbox / Nextcloud</button><button type="button" className={uploadMode==="file"?"selected":""} onClick={()=>{setUploadMode("file");setUploadStatus(null);setError("")}}><Upload size={17}/> Upload file here</button></div><MovieFields/>{uploadMode==="file"?<label className={"drop-zone "+(dragging?"dragging":"")} onDragOver={e=>{e.preventDefault();if(!uploading)setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);if(!uploading)chooseFile(e.dataTransfer.files[0])}}><input type="file" accept=".mp4,.webm,.mkv,.mov,.avi" onChange={e=>chooseFile(e.target.files?.[0])}/>{uploadFile?<><FileVideo size={27}/><strong>{uploadFile.name}</strong><small>{fileSize(uploadFile.size)} · Click to replace</small></>:<><Upload size={27}/><strong>Drop your movie here</strong><small>or click to choose · MP4, WebM, MKV, MOV, AVI</small></>}</label>:<><div className="external-link-field"><label htmlFor="external-video-url">Authorized video share link</label><div className="external-link-row"><input id="external-video-url" required type="url" value={externalUrl} onChange={e=>{setExternalUrl(e.target.value);setExternalProbe(null);setNotice("")}} placeholder="https://…"/><button type="button" className="button subtle" disabled={busy||!externalUrl.trim()} onClick={checkExternal}><Link2 size={15}/> Check link</button></div></div><small>Drive, Dropbox, approved Nextcloud and direct HTTPS video links. The file stays at its original source; seekable access is required.</small>{externalProbe&&<p className="verified-link"><Check size={16}/> {externalProbe.source_kind} · {externalProbe.mime_type} · {fileSize(externalProbe.file_size)}</p>}<label>Actual movie duration (minutes)<input required type="number" min=".01" max="1439.9" step=".01" value={externalMinutes} onChange={e=>setExternalMinutes(e.target.value)}/></label><small>Enter the actual duration from your media file so room synchronization and schedules are accurate.</small></>}<label className="check"><input type="checkbox" name="rights_confirmed" value="true" required/> I have permission to share this media.</label></fieldset>}
     {uploading&&uploadFile&&<div className="upload-current"><FileVideo size={25}/><div><strong>{uploadFile.name}</strong><small>{fileSize(uploadFile.size)}</small></div></div>}
     {uploadStatus&&<UploadProgress status={uploadStatus}/>}
     {!uploadStatus?.complete&&<button className="button primary" disabled={uploading||busy||uploadMode==="external"&&!externalProbe}>{uploading?"Uploading…":uploadStatus?.error?"Retry upload":uploadMode==="external"?"Add from link":"Add movie"}</button>}
     <button type="button" className="button subtle" disabled={uploading} onClick={close}>{uploadStatus?.complete?"Done":"Cancel"}</button>
    </form></>}
    {error&&<p className="inline-error" role="alert">{error}</p>}{notice&&<p className="inline-notice" role="status">{notice}</p>}
   </section></div>}
 </div>
}

function MovieFields({movie}:{movie?:Movie}){return <><label>Movie title<input name="title" required maxLength={200} defaultValue={movie?.title||""}/></label><label>Description<textarea name="description" maxLength={2000} rows={2} defaultValue={movie?.description||""}/></label><div className="metadata-fields"><label>Genre<input name="genre" maxLength={80} defaultValue={movie?.genre||""}/></label><label>Release year<input name="year" type="number" min="1888" max="2100" defaultValue={movie?.year||""}/></label><label>Rating<input name="rating" maxLength={30} placeholder="Optional" defaultValue={movie?.rating||""}/></label></div></>;}
