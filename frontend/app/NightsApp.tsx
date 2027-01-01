"use client";

import {useEffect,useRef,useState,useCallback} from "react";
import {ArrowLeft,ArrowRight,ArrowUpRight,Check,ChevronDown,Clapperboard,Film,Headphones,Home as HomeIcon,Library,Link2,LoaderCircle,LogOut,Orbit,Plus,Search,Settings2,Sparkles,Upload,Users,X,HardDrive,FileVideo,Clock,Play,Info,CalendarClock,Cloud,Trash2,Copy,Pencil} from "lucide-react";
import type {Session} from "@supabase/supabase-js";
import {supabase,api,uploadWithProgress,UploadHttpError} from "../lib/api";
import {Movie,Room,RoomMode,RoomSummary,User,RecentMovie,ScheduledShow,formatTime} from "../lib/types";
import {normalizeRoomCode,formatRoomCode,roomPath,codeFromRoomInput} from "../lib/rooms";
import WatchRoom from "../components/WatchRoom";
import UploadProgress,{type UploadStatus,type StorageProgress} from "../components/UploadProgress";

type Tab="home"|"theater"|"lounge"|"collection";
type Modal="auth"|"join"|"create"|"upload"|"profile"|"details"|"edit"|null;
type Probe={source_kind:string;mime_type:string;file_size:number};
const localDate=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
const fileSize=(n:number)=>n>=1024**3?(n/1024**3).toFixed(2)+" GB":(n/1024**2).toFixed(1)+" MB";

function Brand({onClick}:{onClick:()=>void}){
 return <button className="brand" onClick={onClick} aria-label="Nyxerus Nights home"><span className="brand-icon"><Orbit size={29}/></span><span>nyxerus<span className="brand-nights"> nights</span></span></button>;
}

export default function NightsApp({incomingCode=""}:{incomingCode?:string}){
 const [session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[user,setUser]=useState<User|null>(null);
 const [rooms,setRooms]=useState<RoomSummary[]>([]),[movies,setMovies]=useState<Movie[]>([]),[recent,setRecent]=useState<RecentMovie[]>([]),[room,setRoom]=useState<Room|null>(null),[tab,setTab]=useState<Tab>("home");
 const [modal,setModal]=useState<Modal>(null),[menuOpen,setMenuOpen]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [signup,setSignup]=useState(false),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[username,setUsername]=useState("");
 const [joinCode,setJoinCode]=useState(normalizeRoomCode(incomingCode)||"");
 const [mode,setMode]=useState<RoomMode>("theater"),[roomName,setRoomName]=useState(""),[selected,setSelected]=useState<Movie|null>(null),[query,setQuery]=useState("");
 const [storage,setStorage]=useState<{movie_count:number;total_bytes:number}|null>(null),[uploadFile,setUploadFile]=useState<File|null>(null),[dragging,setDragging]=useState(false);
 const [schedule,setSchedule]=useState(false),[showTime,setShowTime]=useState(""),[shows,setShows]=useState<ScheduledShow[]>([]),[copiedShow,setCopiedShow]=useState("");
 const [uploadMode,setUploadMode]=useState<"file"|"external">("external"),[externalUrl,setExternalUrl]=useState(""),[externalProbe,setExternalProbe]=useState<Probe|null>(null),[externalMinutes,setExternalMinutes]=useState("");
 const [uploadStatus,setUploadStatus]=useState<UploadStatus|null>(null),[uploading,setUploading]=useState(false);
 const uploadActive=useRef(false),pendingJoin=useRef(!!incomingCode),requestedRoom=useRef(normalizeRoomCode(incomingCode)),restoredUser=useRef<string|null>(null);
 const admin=!!session&&user?.id===session.user.id&&user.admin;
 const token=session?.access_token;
 const signedIn=!!session;

 useEffect(()=>{
  if(!supabase){setLoading(false);return;}
  const client=supabase;
  client.auth.getSession().then(({data})=>{setSession(data.session);setLoading(false)});
  const {data}=client.auth.onAuthStateChange((_,s)=>setSession(s));
  return()=>data.subscription.unsubscribe();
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
  let active=true;
  if(!token){restoredUser.current=null;setUser(null);setMovies([]);setRoom(null);setRooms([]);setRecent([]);setShows([]);setStorage(null);setSelected(null);setTab("home");return;}
  async function load(){
   const u=await api<User>("/api/auth/me",token!);if(!active)return;
   setUser(u);setUsername(u.username);
   const r=await api<RoomSummary[]>("/api/rooms",token!);if(active)setRooms(r);
   api<RecentMovie[]>("/api/history",token!).then(items=>{if(active)setRecent(items)}).catch(()=>{});
   api<ScheduledShow[]>("/api/schedules",token!).then(items=>{if(active)setShows(items)}).catch(()=>{});
   if(u.admin){const [m,space]=await Promise.all([api<Movie[]>("/api/movies",token!),api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token!)]);if(active){setMovies(m);setStorage(space)}}
   else if(active){setStorage(null);setSelected(null);api<Movie[]>("/api/catalog",token!).then(items=>{if(active)setMovies(items)}).catch(()=>{if(active)setMovies([])})}
  }
  load().catch(e=>{if(active)setError(e.message)});return()=>{active=false};
 },[token]);
 useEffect(()=>{
  if(!token||!user||user.id!==session?.user.id||restoredUser.current===user.id)return;
  restoredUser.current=user.id;
  let saved: {code:string;userId:string}|null=null;
  try{saved=JSON.parse(sessionStorage.getItem("nyxerus-active-room")||"null")}catch{}
  const requested=requestedRoom.current;
  const restore=!!saved&&saved.userId===user.id&&typeof saved.code==="string"&&(!requested||saved.code===requested);
  if(!restore){
   if(pendingJoin.current||requested){pendingJoin.current=false;if(requested)setJoinCode(requested);setModal("join")}
   return;
  }
  let active=true;
  api<Room>("/api/rooms/"+encodeURIComponent(saved!.code),token).then(r=>{if(active){setRoom(r);setModal(null);pendingJoin.current=false;requestedRoom.current=null;setJoinCode("");history.replaceState(null,"",roomPath(r.code))}}).catch(()=>{
   if(active){try{sessionStorage.removeItem("nyxerus-active-room")}catch{}if(requested){setJoinCode(requested);setModal("join")}else history.replaceState(null,"","/");setError("Your previous room is no longer available.")}
  });
  return()=>{active=false};
 },[token,user?.id,session?.user.id]);
 useEffect(()=>{
  if(!uploading)return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=""};
  window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);
 },[uploading]);
 const refreshHistory=useCallback(async()=>{if(token)try{setRecent(await api<RecentMovie[]>("/api/history",token))}catch{}},[token]);
 const refreshRooms=useCallback(async()=>{if(token)try{const [r,scheduled]=await Promise.all([api<RoomSummary[]>("/api/rooms",token),api<ScheduledShow[]>("/api/schedules",token)]);setRooms(r);setShows(scheduled)}catch(e){setError(e instanceof Error?e.message:"Couldn't refresh rooms")}},[token]);
 useEffect(()=>{if(!token||room)return;const timer=setInterval(refreshRooms,15000);return()=>clearInterval(timer)},[token,room,refreshRooms]);
 useEffect(()=>{if(!modal)return;const listener=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!uploadActive.current&&!busy)setModal(null)};window.addEventListener("keydown",listener);return()=>window.removeEventListener("keydown",listener)},[modal,busy]);

 function show(next:Modal){if(uploadActive.current)return;setError("");setNotice("");setModal(next);setMenuOpen(false)}
 function close(){if(!uploadActive.current&&!busy){setModal(null);setError("");setNotice("")}}
 function navigate(next:Tab){setTab(next);setMenuOpen(false);setError("")}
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
 async function signOut(){if(uploadActive.current)return;try{sessionStorage.removeItem("nyxerus-active-room")}catch{}setMenuOpen(false);setModal(null);setRoom(null);setUser(null);requestedRoom.current=null;pendingJoin.current=false;setJoinCode("");history.replaceState(null,"","/");await supabase?.auth.signOut();setTab("home")}
 const exit=useCallback((reason?:string)=>{setRoom(null);requestedRoom.current=null;pendingJoin.current=false;history.replaceState(null,"","/");try{sessionStorage.removeItem("nyxerus-active-room")}catch{}if(reason)setError(reason);void refreshRooms();void refreshHistory()},[refreshRooms,refreshHistory]);

 if(loading)return <div className="loading-screen"><Orbit size={42}/><span>Opening Nyxerus Nights…</span></div>;
 if(room&&token&&user&&user.id===session?.user.id)return <WatchRoom initial={room} token={token} user={user} movies={admin?movies:[]} onExit={exit}/>;
 const visibleShows=shows.filter(s=>s.status==="scheduled"||s.status==="live");
 const filteredRooms=rooms.filter(r=>tab==="home"||tab===r.mode);
 const navItems=[{id:"home" as const,name:"Home",icon:HomeIcon},{id:"theater" as const,name:"Theater",icon:Film},{id:"lounge" as const,name:"Lounge",icon:Headphones}];
 return <div className="app-shell">
  <header className="app-header">
   <Brand onClick={()=>navigate("home")}/>
   {signedIn&&<nav className="main-nav" aria-label="Main navigation">{navItems.map(({id,name,icon:Icon})=><button key={id} className={tab===id?"nav-link active":"nav-link"} onClick={()=>navigate(id)}><Icon size={18}/><span>{name}</span></button>)}</nav>}
   <div className="header-actions">{signedIn?<><button className="button subtle header-join" onClick={openJoin}><Link2 size={16}/> Join room</button>
    <div className="profile-wrap"><button className="profile-trigger" aria-label="Account menu" aria-expanded={menuOpen} onClick={()=>setMenuOpen(v=>!v)}><span className="avatar">{(user?.username||session?.user.email||"?").charAt(0).toUpperCase()}</span><span className="profile-name">{user?.username||"Profile"}</span><ChevronDown size={14}/></button>
    {menuOpen&&<div className="profile-menu"><div className="menu-account"><strong>{user?.username||"Your account"}</strong><small>{admin?"Room host & admin":"Member"}</small></div><button onClick={()=>navigate("collection")}><Library size={17}/> The collection</button>{admin&&<><button onClick={openUpload}><Upload size={17}/> Add a movie</button><button onClick={()=>openSchedule()}><CalendarClock size={17}/> Schedule movie night</button></>}<button onClick={()=>{setUsername(user?.username||"");show("profile")}}><Settings2 size={17}/> Profile settings</button><button onClick={signOut}><LogOut size={17}/> Sign out</button></div>}
    </div></>:<button className="button subtle" onClick={()=>show("auth")}>Sign in <ArrowUpRight size={16}/></button>}</div>
  </header>
  {error&&!modal&&<div role="alert" className="toast error">{error}<button className="icon-btn" onClick={()=>setError("")} aria-label="Dismiss error"><X size={17}/></button></div>}
  {notice&&!modal&&<div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setNotice("")}><X size={17}/></button></div>}
  {!supabase&&<div role="alert" className="toast error">Sign-in service needs configuration.</div>}
  {!signedIn?<main className="landing-main">
    <section className="landing-hero cosmic-scene"><div className="hero-content"><div className="tiny-label"><Sparkles size={16}/> YOUR PRIVATE CINEMA</div><h1>Different worlds.<br/><em>Same vibe.</em></h1><p>Movie nights, long conversations, and rooms for your people. Wherever everyone is.</p><div className="hero-actions"><button className="button primary" onClick={openJoin}>Enter the room <ArrowRight size={18}/></button><button className="button glass" onClick={()=>{setSignup(true);show("auth")}}>Create account</button></div></div><div className="scene-caption"><span className="glow-dot"/> Private rooms · Code or link</div></section>
    <div className="landing-bottom"><div><Film size={23}/><strong>Watch together</strong><small>One movie, synchronized playback.</small></div><div><Headphones size={23}/><strong>Stay in the room</strong><small>Talk and chat, even without a movie.</small></div><div><Users size={23}/><strong>Your people only</strong><small>Use a code or link from your host.</small></div></div>
  </main>:<main className="social-main">
   {tab==="collection"?<section className="collection">
    <div className="section-title"><div><button className="back-link" onClick={()=>navigate("home")}><ArrowLeft size={16}/> Home</button><h1>The collection</h1><p>{admin?"Your private movies, ready for the next room.":"Browse titles. Join a room from your host to watch."}</p></div>{admin&&<div className="section-actions"><button className="button subtle" onClick={()=>openSchedule()}><CalendarClock size={18}/> Schedule</button><button className="button primary" onClick={openUpload}><Plus size={19}/> Add a movie</button></div>}</div>
    {storage&&<div className="storage-summary"><HardDrive size={20}/><span><strong>{storage.movie_count}</strong> movies</span><span className="storage-divider"/><span><strong>{fileSize(storage.total_bytes)}</strong> stored</span></div>}
    <div className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a movie" aria-label="Search movies"/></div>
    <div className="movie-grid">{movies.filter(m=>(m.title+" "+m.description+" "+(m.genre||"")+" "+(m.year||"")+" "+m.resolution+" "+m.video_codec).toLowerCase().includes(query.toLowerCase())).map(m=><article className="movie-card" key={m.id}>
     <button className="movie-poster" onClick={()=>openDetails(m)} aria-label={"Movie details for "+m.title}>{m.poster_url?<img src={m.poster_url} alt=""/>:<><Film size={40}/><span className="poster-glow"/></>}<span className="poster-quality">{m.resolution}</span><span className="poster-action"><Info size={17}/> Details</span></button><h3>{m.title}</h3><small>{m.year?m.year+" · ":""}{m.genre?m.genre+" · ":""}{formatTime(m.duration)} · {fileSize(m.file_size)}</small>{admin?<><button className="button subtle movie-start" onClick={()=>openCreate("theater",m)}><Play size={14}/> Start room</button><div className="movie-card-actions"><button className="button text-button" onClick={()=>openSchedule(m)}><CalendarClock size={14}/> Schedule</button><button className="button text-button" onClick={()=>{setSelected(m);show("edit")}}><Pencil size={14}/> Edit</button></div></>:<button className="button subtle movie-start" onClick={openJoin}><Link2 size={14}/> Join room</button>}
    </article>)}</div>
    {!movies.length&&<div className="empty-state"><Film size={35}/><h3>Nothing on the shelf yet</h3>{admin?<button className="button primary" onClick={openUpload}><Upload size={17}/> Add your first movie</button>:<p>The host hasn’t added any movies.</p>}</div>}
    {!!movies.length&&!movies.some(m=>(m.title+" "+m.description+" "+(m.genre||"")+" "+(m.year||"")+" "+m.resolution+" "+m.video_codec).toLowerCase().includes(query.toLowerCase()))&&<p className="empty-state">No movies match your search.</p>}
   </section>:<>
    <section className={"home-hero cosmic-scene "+(tab!=="home"?"compact-hero":"")}>
     <div className="hero-content"><div className="tiny-label"><Sparkles size={15}/> MIDNIGHT LOUNGE</div>
      <h1>{tab==="home"?<>What's the plan<br/><em>tonight?</em></>:tab==="theater"?<>Movie <em>night.</em></>:<>Stay a little <em>longer.</em></>}</h1>
      <p>{tab==="home"? "Good movies. Good company. Your corner of the universe.":tab==="theater"?"Pick up where your movie night left off.":"No movie needed. Just a room for your people."}</p>
      <div className="hero-actions"><button className="button primary" onClick={openJoin}><Link2 size={18}/> Join room</button>{admin&&<button className="button glass" onClick={()=>openCreate(tab==="lounge"?"lounge":"theater")}><Plus size={18}/> Start room</button>}{admin&&tab!=="lounge"&&<button className="button glass" onClick={()=>openSchedule()}><CalendarClock size={18}/> Schedule</button>}</div>
     </div><div className="scene-caption"><span className="glow-dot"/> Your private space</div>
    </section>
    {tab!=="lounge"&&(shows.length>0||admin)&&<section className="rooms-section scheduled-section"><div className="section-title"><div><h2>Movie nights</h2><span className="muted">Upcoming and live screenings</span></div>{admin&&<button className="button subtle" onClick={()=>openSchedule()}><CalendarClock size={17}/> Schedule</button>}</div>
    {visibleShows.length?<div className="schedule-list">{visibleShows.map(sh=><article className="schedule-card" key={sh.code}><span className="schedule-icon"><CalendarClock size={23}/></span><div className="schedule-info"><strong>{sh.title}</strong><small>{new Date(sh.scheduled_at!).toLocaleString([],{dateStyle:"medium",timeStyle:"short"})} · {sh.status==="live"?"Live":"Scheduled"}</small>{sh.host&&sh.code&&<small className="card-room-code">Code: {formatRoomCode(sh.code)}</small>}</div><div className="schedule-actions">{sh.code&&<button className="button primary" onClick={()=>rejoin({code:sh.code!})}>Enter room</button>}{sh.host&&sh.code&&<><button className="button subtle" onClick={()=>copyScheduled(sh.code!)}><Copy size={14}/> {copiedShow===sh.code?"Copied":"Copy link"}</button>{sh.status==="scheduled"&&<button className="button text-button" onClick={()=>cancelShow(sh.code!)}>Cancel</button>}</>}</div></article>)}</div>:<p className="muted">No movie nights scheduled.</p>}
    {shows.some(sh=>sh.status==="done"||sh.status==="cancelled")&&<details className="past-shows"><summary>Past movie nights</summary>{shows.filter(sh=>sh.status==="done"||sh.status==="cancelled").slice(0,8).map((sh,i)=><div key={i}><strong>{sh.title}</strong><small>{new Date(sh.scheduled_at!).toLocaleString()} · {sh.status==="done"?"Finished":"Cancelled"}</small></div>)}</details>}</section>}
    <section className="rooms-section"><div className="section-title"><div><h2>{tab==="home"?"Your rooms":tab==="theater"?"Theater rooms":"Lounge rooms"}</h2><span className="muted">Pick up where you left off.</span></div><button className="button text-button" onClick={refreshRooms}>Refresh <ArrowRight size={15}/></button></div>
     {filteredRooms.length?<div className="room-grid">{filteredRooms.map(r=><button key={r.code} className="room-card" onClick={()=>rejoin(r)} disabled={busy}>
      <div className={"room-cover "+r.mode}>{r.poster_url&&r.mode==="theater"?<img src={r.poster_url} alt=""/>:null}<div className="room-cover-shade"/><span className="room-mode">{r.mode==="lounge"?<Headphones size={15}/>:<Film size={15}/>} {r.mode==="lounge"?"Lounge":"Theater"}</span><span className={"room-online "+(r.online_count>0?"live":"")}><span/>{r.scheduled_at&&!r.started_at?"Scheduled":r.online_count>0?r.online_count+" online":"Open"}</span></div>
      <div className="room-card-body"><div><strong>{r.title}</strong><small>{r.movie_title||"Voice & text chat"} · {r.host?"Host":"Member"}</small>{r.host&&<span className="card-room-code">Code: {formatRoomCode(r.code)}</span>}</div><ArrowRight size={20}/></div>
     </button>)}</div>:<div className="empty-state"><span className="empty-icon">{tab==="theater"?<Film size={29}/>:tab==="lounge"?<Headphones size={29}/>:<Orbit size={31}/>}</span><h3>No rooms yet</h3><p>{admin?"Start a room and share its link or code.":"Rooms you join will appear here."}</p><button className="button subtle" onClick={admin?()=>openCreate(tab==="lounge"?"lounge":"theater"):openJoin}>{admin?<Plus size={16}/>:<Link2 size={16}/>} {admin?"Start room":"Join room"}</button></div>}
    </section>
    {tab!=="lounge"&&recent.length>0&&<section className="recent-section"><div className="section-title"><div><h2>Recently opened</h2><span className="muted">Your recent theater activity.</span></div><Clock size={18}/></div><div className="recent-row">
     {recent.map(item=><article className="recent-card" key={item.movie.id}><span className="recent-poster">{item.movie.poster_url?<img src={item.movie.poster_url} alt=""/>:<Film size={24}/>}</span><div><strong>{item.movie.title}</strong><small>{item.movie.resolution} · {formatTime(item.movie.duration)}</small>{item.room_code?<button className="button text-button" disabled={busy} onClick={()=>rejoin({code:item.room_code!})}>Rejoin room <ArrowRight size={13}/></button>:admin&&movies.some(m=>m.id===item.movie.id)?<button className="button text-button" onClick={()=>openDetails(movies.find(m=>m.id===item.movie.id)!)}>Movie details <ArrowRight size={13}/></button>:<small>Previous theater</small>}</div></article>)}
    </div></section>}
    {signedIn&&<div className="admin-shortcut"><div><Library size={22}/><span><strong>The collection</strong><small>{movies.length} movies · {admin?"Manage private media":"Browse titles"}</small></span></div><button className="button subtle" onClick={()=>navigate("collection")}>Open collection <ArrowRight size={16}/></button></div>}
   </>}
  </main>}
  <footer className="app-footer"><span>nyxerus nights</span><small>Different worlds. Same vibe.</small></footer>

  {modal&&<div className="overlay" onClick={close}><section className={"modal "+(modal==="upload"?"upload-modal":"")} role="dialog" aria-modal="true" aria-label={modal==="auth"?"Account":modal==="join"?"Join room":modal==="create"?(schedule?"Schedule movie night":"Start room"):modal==="edit"?"Edit movie":modal==="upload"?"Add a movie":modal==="details"?"Movie details":"Profile settings"} onClick={e=>e.stopPropagation()}>
    <button className="modal-close icon-btn" disabled={busy||uploading} onClick={close} aria-label="Close dialog"><X size={20}/></button>
    {modal==="auth"&&<><span className="modal-icon"><Orbit size={25}/></span><h2>{signup?"Make yourself at home.":"Welcome back."}</h2><p>{signup?"Create your account to join private rooms.":requestedRoom.current?"Sign in to continue to the shared room.":"Sign in to join your people."}</p><form onSubmit={auth}><label>Email<input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required type="password" autoComplete={signup?"new-password":"current-password"} minLength={6} value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="button primary" disabled={busy}>{busy?<LoaderCircle className="spin" size={18}/>:null}{signup?"Create account":"Sign in"} <ArrowRight size={17}/></button></form><button className="button text-button" onClick={()=>{setSignup(!signup);setError("");setNotice("")}}>{signup?"Already have an account? Sign in":"New here? Create an account"}</button></>}
    {modal==="join"&&<><span className="modal-icon"><Link2 size={25}/></span><h2>Join room</h2><p>Enter the room code or link from your host.</p><form onSubmit={join}><label>Room code<input className="room-code-input" required value={joinCode} onChange={e=>setJoinCode(e.target.value)} placeholder="ABCD-EF12-3456 or room link" maxLength={500} autoComplete="off" autoCapitalize="characters" spellCheck={false}/></label><button className="button primary" disabled={busy}>Enter room <ArrowRight size={17}/></button></form></>}
    {modal==="create"&&admin&&<><span className="modal-icon"><Plus size={25}/></span><h2>{schedule?"Schedule movie night":"Start room"}</h2><p>{schedule?"Create your room now. Playback starts at the selected time.":"Choose how you’re spending tonight."}</p><form onSubmit={create}>{!schedule&&<div className="mode-picker"><button type="button" className={mode==="theater"?"mode-option selected":"mode-option"} onClick={()=>setMode("theater")}><Film size={23}/><strong>Theater</strong><small>Watch together</small></button><button type="button" className={mode==="lounge"?"mode-option selected":"mode-option"} onClick={()=>setMode("lounge")}><Headphones size={23}/><strong>Lounge</strong><small>Just chat</small></button></div>}<label>Room name<input value={roomName} maxLength={80} onChange={e=>setRoomName(e.target.value)} placeholder={mode==="theater"?"Movie night":"After hours"}/></label>{mode==="theater"&&<label>Movie<select required value={selected?.id||""} onChange={e=>setSelected(movies.find(m=>m.id===e.target.value)||null)}><option value="">Choose from the collection</option>{movies.map(m=><option value={m.id} key={m.id}>{m.title}</option>)}</select></label>}{mode==="theater"&&!movies.length&&<button className="button subtle" type="button" onClick={openUpload}><Upload size={17}/> Add a movie first</button>}{schedule&&<label>Start date and time (your local time)<input required type="datetime-local" min={localDate(new Date(Date.now()+60000))} max={localDate(new Date(Date.now()+30*86400000))} value={showTime} onChange={e=>setShowTime(e.target.value)}/></label>}<button className="button primary" disabled={busy||mode==="theater"&&!selected}>{schedule?"Schedule & open room":"Start room"} <ArrowRight size={17}/></button></form></>}
    {modal==="details"&&signedIn&&selected&&<><span className="modal-icon"><Film size={25}/></span><h2>{selected.title}</h2>{selected.description&&<p>{selected.description}</p>}<div className="movie-detail-grid">{[["Duration",formatTime(selected.duration)],["Resolution",selected.resolution],["File size",fileSize(selected.file_size)],["Video codec",selected.video_codec],["Audio codec",selected.audio_codec],["Bitrate",selected.bitrate>=1e6?(selected.bitrate/1e6).toFixed(1)+" Mbps":Math.round(selected.bitrate/1000)+" Kbps"],["Format",selected.mime_type],...(admin?[["Source",selected.source_kind==="private"||!selected.source_kind?"Private storage":selected.source_kind]]:[]),["Genre",selected.genre||"Not specified"],["Year",selected.year?String(selected.year):"Not specified"],["Rating",selected.rating||"Not specified"]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>{admin?<><button className="button primary" onClick={()=>openCreate("theater",selected)}><Play size={18}/> Start theater room</button><button className="button subtle" onClick={()=>openSchedule(selected)}><CalendarClock size={18}/> Schedule movie night</button><div className="section-actions"><button className="button subtle" onClick={()=>show("edit")}><Pencil size={16}/> Edit details</button><button className="button danger" onClick={()=>deleteMovie(selected)}><Trash2 size={16}/> Delete</button></div></>:<button className="button primary" onClick={openJoin}><Link2 size={18}/> Join a room</button>}</>}
    {modal==="edit"&&admin&&selected&&<><span className="modal-icon"><Pencil size={24}/></span><h2>Edit movie details</h2><form onSubmit={editMovie}><MovieFields movie={selected}/><button className="button primary" disabled={busy}>Save details</button></form></>}
    {modal==="profile"&&signedIn&&<><span className="avatar large">{(user?.username||"?").charAt(0).toUpperCase()}</span><h2>Profile settings</h2><form onSubmit={e=>{e.preventDefault();void action(async()=>{setUser(await api<User>("/api/auth/profile",token!,{method:"PATCH",body:JSON.stringify({username})}));setModal(null)})}}><label>Display name<input required maxLength={80} value={username} onChange={e=>setUsername(e.target.value)}/></label><label>Email<input readOnly value={user?.email||""}/></label><button className="button primary" disabled={busy}>Save profile <Check size={17}/></button></form></>}
    {modal==="upload"&&admin&&<><span className="modal-icon"><Upload size={25}/></span><h2>Add a movie</h2><p>Add authorized media to your private collection.</p><form onSubmit={upload}>
     {!uploadStatus?.complete&&<fieldset disabled={uploading||busy} className="upload-fields"><div className="source-picker"><button type="button" className={uploadMode==="file"?"selected":""} onClick={()=>{setUploadMode("file");setUploadStatus(null);setError("")}}><Upload size={17}/> Upload file</button><button type="button" className={uploadMode==="external"?"selected":""} onClick={()=>{setUploadMode("external");setUploadStatus(null);setError("")}}><Cloud size={17}/> Storage link</button></div><MovieFields/>{uploadMode==="file"?<label className={"drop-zone "+(dragging?"dragging":"")} onDragOver={e=>{e.preventDefault();if(!uploading)setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);if(!uploading)chooseFile(e.dataTransfer.files[0])}}><input type="file" accept=".mp4,.webm,.mkv,.mov,.avi" onChange={e=>chooseFile(e.target.files?.[0])}/>{uploadFile?<><FileVideo size={27}/><strong>{uploadFile.name}</strong><small>{fileSize(uploadFile.size)} · Click to replace</small></>:<><Upload size={27}/><strong>Drop your movie here</strong><small>or click to choose · MP4, WebM, MKV, MOV, AVI</small></>}</label>:<><label>Authorized video share link<input required type="url" value={externalUrl} onChange={e=>{setExternalUrl(e.target.value);setExternalProbe(null);setNotice("")}} placeholder="https://…"/></label><small>Drive, Dropbox, approved Nextcloud and direct HTTPS video links. The file stays at its original source; seekable access is required.</small><button type="button" className="button subtle" disabled={busy||!externalUrl.trim()} onClick={checkExternal}><Link2 size={17}/> Check link</button>{externalProbe&&<p className="verified-link"><Check size={16}/> {externalProbe.source_kind} · {externalProbe.mime_type} · {fileSize(externalProbe.file_size)}</p>}<label>Actual movie duration (minutes)<input required type="number" min=".01" max="1439.9" step=".01" value={externalMinutes} onChange={e=>setExternalMinutes(e.target.value)}/></label><small>Enter the actual duration from your media file so room synchronization and schedules are accurate.</small></>}<label className="check"><input type="checkbox" name="rights_confirmed" value="true" required/> I have permission to share this media.</label></fieldset>}
     {uploadStatus&&<UploadProgress status={uploadStatus}/>}
     {!uploadStatus?.complete&&<button className="button primary" disabled={uploading||busy||uploadMode==="external"&&!externalProbe}>{uploading?"Uploading…":uploadStatus?.error?"Retry upload":uploadMode==="external"?"Add from link":"Add movie"}</button>}
     <button type="button" className="button subtle" disabled={uploading} onClick={close}>{uploadStatus?.complete?"Done":"Cancel"}</button>
    </form></>}
    {error&&<p className="inline-error" role="alert">{error}</p>}{notice&&<p className="inline-notice" role="status">{notice}</p>}
   </section></div>}
 </div>
}

function MovieFields({movie}:{movie?:Movie}){return <><label>Movie title<input name="title" required maxLength={200} defaultValue={movie?.title||""}/></label><label>Description<textarea name="description" maxLength={2000} rows={2} defaultValue={movie?.description||""}/></label><div className="metadata-fields"><label>Genre<input name="genre" maxLength={80} defaultValue={movie?.genre||""}/></label><label>Release year<input name="year" type="number" min="1888" max="2100" defaultValue={movie?.year||""}/></label><label>Rating<input name="rating" maxLength={30} placeholder="Optional" defaultValue={movie?.rating||""}/></label></div></>;}
