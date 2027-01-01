"use client";

import {useEffect,useRef,useState,useCallback} from "react";
import {ArrowLeft,ArrowRight,ArrowUpRight,Check,ChevronDown,Clapperboard,Film,Headphones,Home as HomeIcon,Library,Link2,LoaderCircle,LogOut,Orbit,Plus,Search,Settings2,Sparkles,Upload,Users,X,HardDrive,FileVideo,Clock,Play,Info} from "lucide-react";
import type {Session} from "@supabase/supabase-js";
import {supabase,api,uploadWithProgress,UploadHttpError} from "../lib/api";
import {Movie,Room,RoomMode,RoomSummary,User,RecentMovie,formatTime} from "../lib/types";
import {normalizeRoomCode,formatRoomCode,roomPath,codeFromRoomInput} from "../lib/rooms";
import WatchRoom from "../components/WatchRoom";
import UploadProgress,{type UploadStatus,type StorageProgress} from "../components/UploadProgress";

type Tab="home"|"theater"|"lounge"|"collection";
type Modal="auth"|"join"|"create"|"upload"|"profile"|"details"|null;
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
  if(!token){restoredUser.current=null;setUser(null);setMovies([]);setRoom(null);setRooms([]);setRecent([]);setStorage(null);setSelected(null);setTab("home");return;}
  async function load(){
   const u=await api<User>("/api/auth/me",token!);if(!active)return;
   setUser(u);setUsername(u.username);
   const r=await api<RoomSummary[]>("/api/rooms",token!);if(active)setRooms(r);
   api<RecentMovie[]>("/api/history",token!).then(items=>{if(active)setRecent(items)}).catch(()=>{});
   if(u.admin){const [m,space]=await Promise.all([api<Movie[]>("/api/movies",token!),api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token!)]);if(active){setMovies(m);setStorage(space)}}
   else if(active){setMovies([]);setStorage(null);setSelected(null);setTab(t=>t==="collection"?"home":t)}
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
 const refreshRooms=useCallback(async()=>{if(token)try{setRooms(await api<RoomSummary[]>("/api/rooms",token))}catch(e){setError(e instanceof Error?e.message:"Couldn't refresh rooms")}},[token]);
 useEffect(()=>{if(!token||room)return;const timer=setInterval(refreshRooms,15000);return()=>clearInterval(timer)},[token,room,refreshRooms]);
 useEffect(()=>{if(!modal)return;const listener=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!uploadActive.current&&!busy)setModal(null)};window.addEventListener("keydown",listener);return()=>window.removeEventListener("keydown",listener)},[modal,busy]);

 function show(next:Modal){if(uploadActive.current)return;setError("");setNotice("");setModal(next);setMenuOpen(false)}
 function close(){if(!uploadActive.current&&!busy){setModal(null);setError("");setNotice("")}}
 function navigate(next:Tab){if(next==="collection"&&!admin)return;setTab(next);setMenuOpen(false);setError("")}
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
 function openDetails(movie:Movie){if(admin){setSelected(movie);show("details")}}
 function openCreate(nextMode:RoomMode="theater",movie:Movie|null=null){
  if(!admin)return;setMode(nextMode);setSelected(movie);setRoomName("");show("create")
 }
 async function create(e:React.FormEvent){
  e.preventDefault();if(!token||!admin||mode==="theater"&&!selected)return;
  await action(async()=>enter(await api<Room>("/api/rooms",token,{method:"POST",body:JSON.stringify({movie_id:mode==="theater"?selected!.id:null,name:roomName})})))
 }
 async function rejoin(r:Pick<RoomSummary,"code">){if(token)await action(async()=>enter(await api<Room>("/api/rooms/"+r.code,token)))}
 function openUpload(){if(!admin)return;setUploadFile(null);setUploadStatus(null);show("upload")}
 function chooseFile(file?:File){if(!file)return;setUploadFile(file);setUploadStatus(null);setError("")}
 async function upload(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(!token||!admin||uploadActive.current)return;
  if(!uploadFile){setError("Choose a video file first.");return}
  if(!/\.(mp4|webm|mkv|mov)$/i.test(uploadFile.name)){setError("Choose an MP4, WebM, MKV or MOV file.");return}
  const data=new FormData(e.currentTarget),uploadId=crypto.randomUUID();data.set("file",uploadFile);data.set("upload_id",uploadId);data.set("background","true");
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
 const filteredRooms=rooms.filter(r=>tab==="home"||tab===r.mode);
 const navItems=[{id:"home" as const,name:"Home",icon:HomeIcon},{id:"theater" as const,name:"Theater",icon:Film},{id:"lounge" as const,name:"Lounge",icon:Headphones}];
 return <div className="app-shell">
  <header className="app-header">
   <Brand onClick={()=>navigate("home")}/>
   {signedIn&&<nav className="main-nav" aria-label="Main navigation">{navItems.map(({id,name,icon:Icon})=><button key={id} className={tab===id?"nav-link active":"nav-link"} onClick={()=>navigate(id)}><Icon size={18}/><span>{name}</span></button>)}</nav>}
   <div className="header-actions">{signedIn?<><button className="button subtle header-join" onClick={openJoin}><Link2 size={16}/> Join room</button>
    <div className="profile-wrap"><button className="profile-trigger" aria-label="Account menu" aria-expanded={menuOpen} onClick={()=>setMenuOpen(v=>!v)}><span className="avatar">{(user?.username||session?.user.email||"?").charAt(0).toUpperCase()}</span><span className="profile-name">{user?.username||"Profile"}</span><ChevronDown size={14}/></button>
    {menuOpen&&<div className="profile-menu"><div className="menu-account"><strong>{user?.username||"Your account"}</strong><small>{admin?"Room host & admin":"Member"}</small></div>{admin&&<><button onClick={()=>navigate("collection")}><Library size={17}/> The collection</button><button onClick={openUpload}><Upload size={17}/> Add a movie</button></>}<button onClick={()=>{setUsername(user?.username||"");show("profile")}}><Settings2 size={17}/> Profile settings</button><button onClick={signOut}><LogOut size={17}/> Sign out</button></div>}
    </div></>:<button className="button subtle" onClick={()=>show("auth")}>Sign in <ArrowUpRight size={16}/></button>}</div>
  </header>
  {error&&!modal&&<div role="alert" className="toast error">{error}<button className="icon-btn" onClick={()=>setError("")} aria-label="Dismiss error"><X size={17}/></button></div>}
  {!supabase&&<div role="alert" className="toast error">Sign-in service needs configuration.</div>}
  {!signedIn?<main className="landing-main">
    <section className="landing-hero cosmic-scene"><div className="hero-content"><div className="tiny-label"><Sparkles size={16}/> YOUR PRIVATE CINEMA</div><h1>Different worlds.<br/><em>Same vibe.</em></h1><p>Movie nights, long conversations, and rooms for your people. Wherever everyone is.</p><div className="hero-actions"><button className="button primary" onClick={openJoin}>Enter the room <ArrowRight size={18}/></button><button className="button glass" onClick={()=>{setSignup(true);show("auth")}}>Create account</button></div></div><div className="scene-caption"><span className="glow-dot"/> Private rooms · Code or link</div></section>
    <div className="landing-bottom"><div><Film size={23}/><strong>Watch together</strong><small>One movie, synchronized playback.</small></div><div><Headphones size={23}/><strong>Stay in the room</strong><small>Talk and chat, even without a movie.</small></div><div><Users size={23}/><strong>Your people only</strong><small>Use a code or link from your host.</small></div></div>
  </main>:<main className="social-main">
   {tab==="collection"&&admin?<section className="collection">
    <div className="section-title"><div><button className="back-link" onClick={()=>navigate("home")}><ArrowLeft size={16}/> Home</button><h1>The collection</h1><p>Your private movies, ready for the next room.</p></div><button className="button primary" onClick={openUpload}><Plus size={19}/> Add a movie</button></div>
    {storage&&<div className="storage-summary"><HardDrive size={20}/><span><strong>{storage.movie_count}</strong> movies</span><span className="storage-divider"/><span><strong>{fileSize(storage.total_bytes)}</strong> stored</span></div>}
    <div className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a movie" aria-label="Search movies"/></div>
    <div className="movie-grid">{movies.filter(m=>(m.title+" "+m.description+" "+m.resolution+" "+m.video_codec).toLowerCase().includes(query.toLowerCase())).map(m=><article className="movie-card" key={m.id}>
     <button className="movie-poster" onClick={()=>openDetails(m)} aria-label={"Movie details for "+m.title}>{m.poster_url?<img src={m.poster_url} alt=""/>:<><Film size={40}/><span className="poster-glow"/></>}<span className="poster-quality">{m.resolution}</span><span className="poster-action"><Info size={17}/> Details</span></button><h3>{m.title}</h3><small>{formatTime(m.duration)} · {fileSize(m.file_size)}</small><button className="button subtle movie-start" onClick={()=>openCreate("theater",m)}><Play size={14}/> Start room</button>
    </article>)}</div>
    {!movies.length&&<div className="empty-state"><Film size={35}/><h3>Nothing on the shelf yet</h3><button className="button primary" onClick={openUpload}><Upload size={17}/> Add your first movie</button></div>}
    {!!movies.length&&!movies.some(m=>(m.title+" "+m.description+" "+m.resolution+" "+m.video_codec).toLowerCase().includes(query.toLowerCase()))&&<p className="empty-state">No movies match your search.</p>}
   </section>:<>
    <section className={"home-hero cosmic-scene "+(tab!=="home"?"compact-hero":"")}>
     <div className="hero-content"><div className="tiny-label"><Sparkles size={15}/> MIDNIGHT LOUNGE</div>
      <h1>{tab==="home"?<>What's the plan<br/><em>tonight?</em></>:tab==="theater"?<>Movie <em>night.</em></>:<>Stay a little <em>longer.</em></>}</h1>
      <p>{tab==="home"? "Good movies. Good company. Your corner of the universe.":tab==="theater"?"Pick up where your movie night left off.":"No movie needed. Just a room for your people."}</p>
      <div className="hero-actions"><button className="button primary" onClick={openJoin}><Link2 size={18}/> Join room</button>{admin&&<button className="button glass" onClick={()=>openCreate(tab==="lounge"?"lounge":"theater")}><Plus size={18}/> Start room</button>}</div>
     </div><div className="scene-caption"><span className="glow-dot"/> Your private space</div>
    </section>
    <section className="rooms-section"><div className="section-title"><div><h2>{tab==="home"?"Your rooms":tab==="theater"?"Theater rooms":"Lounge rooms"}</h2><span className="muted">Pick up where you left off.</span></div><button className="button text-button" onClick={refreshRooms}>Refresh <ArrowRight size={15}/></button></div>
     {filteredRooms.length?<div className="room-grid">{filteredRooms.map(r=><button key={r.code} className="room-card" onClick={()=>rejoin(r)} disabled={busy}>
      <div className={"room-cover "+r.mode}>{r.poster_url&&r.mode==="theater"?<img src={r.poster_url} alt=""/>:null}<div className="room-cover-shade"/><span className="room-mode">{r.mode==="lounge"?<Headphones size={15}/>:<Film size={15}/>} {r.mode==="lounge"?"Lounge":"Theater"}</span><span className={"room-online "+(r.online_count>0?"live":"")}><span/>{r.online_count>0?r.online_count+" online":"Open"}</span></div>
      <div className="room-card-body"><div><strong>{r.title}</strong><small>{r.movie_title||"Voice & text chat"} · {r.host?"Host":"Member"}</small>{r.host&&<span className="card-room-code">Code: {formatRoomCode(r.code)}</span>}</div><ArrowRight size={20}/></div>
     </button>)}</div>:<div className="empty-state"><span className="empty-icon">{tab==="theater"?<Film size={29}/>:tab==="lounge"?<Headphones size={29}/>:<Orbit size={31}/>}</span><h3>No rooms yet</h3><p>{admin?"Start a room and share its link or code.":"Rooms you join will appear here."}</p><button className="button subtle" onClick={admin?()=>openCreate(tab==="lounge"?"lounge":"theater"):openJoin}>{admin?<Plus size={16}/>:<Link2 size={16}/>} {admin?"Start room":"Join room"}</button></div>}
    </section>
    {tab!=="lounge"&&recent.length>0&&<section className="recent-section"><div className="section-title"><div><h2>Recently opened</h2><span className="muted">Your recent theater activity.</span></div><Clock size={18}/></div><div className="recent-row">
     {recent.map(item=><article className="recent-card" key={item.movie.id}><span className="recent-poster">{item.movie.poster_url?<img src={item.movie.poster_url} alt=""/>:<Film size={24}/>}</span><div><strong>{item.movie.title}</strong><small>{item.movie.resolution} · {formatTime(item.movie.duration)}</small>{item.room_code?<button className="button text-button" disabled={busy} onClick={()=>rejoin({code:item.room_code!})}>Rejoin room <ArrowRight size={13}/></button>:admin&&movies.some(m=>m.id===item.movie.id)?<button className="button text-button" onClick={()=>openDetails(movies.find(m=>m.id===item.movie.id)!)}>Movie details <ArrowRight size={13}/></button>:<small>Previous theater</small>}</div></article>)}
    </div></section>}
    {admin&&<div className="admin-shortcut"><div><Library size={22}/><span><strong>The collection</strong><small>{movies.length} movies · Manage private media</small></span></div><button className="button subtle" onClick={()=>navigate("collection")}>Open collection <ArrowRight size={16}/></button></div>}
   </>}
  </main>}
  <footer className="app-footer"><span>nyxerus nights</span><small>Different worlds. Same vibe.</small></footer>

  {modal&&<div className="overlay" onClick={close}><section className={"modal "+(modal==="upload"?"upload-modal":"")} role="dialog" aria-modal="true" aria-label={modal==="auth"?"Account":modal==="join"?"Join room":modal==="create"?"Start room":modal==="upload"?"Add a movie":modal==="details"?"Movie details":"Profile settings"} onClick={e=>e.stopPropagation()}>
    <button className="modal-close icon-btn" disabled={busy||uploading} onClick={close} aria-label="Close dialog"><X size={20}/></button>
    {modal==="auth"&&<><span className="modal-icon"><Orbit size={25}/></span><h2>{signup?"Make yourself at home.":"Welcome back."}</h2><p>{signup?"Create your account to join private rooms.":requestedRoom.current?"Sign in to continue to the shared room.":"Sign in to join your people."}</p><form onSubmit={auth}><label>Email<input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required type="password" autoComplete={signup?"new-password":"current-password"} minLength={6} value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="button primary" disabled={busy}>{busy?<LoaderCircle className="spin" size={18}/>:null}{signup?"Create account":"Sign in"} <ArrowRight size={17}/></button></form><button className="button text-button" onClick={()=>{setSignup(!signup);setError("");setNotice("")}}>{signup?"Already have an account? Sign in":"New here? Create an account"}</button></>}
    {modal==="join"&&<><span className="modal-icon"><Link2 size={25}/></span><h2>Join room</h2><p>Enter the room code or link from your host.</p><form onSubmit={join}><label>Room code<input className="room-code-input" required value={joinCode} onChange={e=>setJoinCode(e.target.value)} placeholder="ABCD-EF12-3456 or room link" maxLength={500} autoComplete="off" autoCapitalize="characters" spellCheck={false}/></label><button className="button primary" disabled={busy}>Enter room <ArrowRight size={17}/></button></form></>}
    {modal==="create"&&admin&&<><span className="modal-icon"><Plus size={25}/></span><h2>Start room</h2><p>Choose how you're spending tonight.</p><form onSubmit={create}><div className="mode-picker"><button type="button" className={mode==="theater"?"mode-option selected":"mode-option"} onClick={()=>setMode("theater")}><Film size={23}/><strong>Theater</strong><small>Watch together</small></button><button type="button" className={mode==="lounge"?"mode-option selected":"mode-option"} onClick={()=>setMode("lounge")}><Headphones size={23}/><strong>Lounge</strong><small>Just chat</small></button></div><label>Room name<input value={roomName} maxLength={80} onChange={e=>setRoomName(e.target.value)} placeholder={mode==="theater"?"Movie night":"After hours"}/></label>{mode==="theater"&&<label>Movie<select required value={selected?.id||""} onChange={e=>setSelected(movies.find(m=>m.id===e.target.value)||null)}><option value="">Choose from the collection</option>{movies.map(m=><option value={m.id} key={m.id}>{m.title}</option>)}</select></label>}{mode==="theater"&&!movies.length&&<button className="button subtle" type="button" onClick={openUpload}><Upload size={17}/> Add a movie first</button>}<button className="button primary" disabled={busy||mode==="theater"&&!selected}>Start room <ArrowRight size={17}/></button></form></>}
    {modal==="details"&&admin&&selected&&<><span className="modal-icon"><Film size={25}/></span><h2>{selected.title}</h2>{selected.description&&<p>{selected.description}</p>}<div className="movie-detail-grid">{[["Duration",formatTime(selected.duration)],["Resolution",selected.resolution],["File size",fileSize(selected.file_size)],["Video codec",selected.video_codec],["Audio codec",selected.audio_codec],["Bitrate",selected.bitrate>=1e6?(selected.bitrate/1e6).toFixed(1)+" Mbps":Math.round(selected.bitrate/1000)+" Kbps"],["Format",selected.mime_type]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div><button className="button primary" onClick={()=>openCreate("theater",selected)}><Play size={18}/> Start theater room</button></>}
    {modal==="profile"&&signedIn&&<><span className="avatar large">{(user?.username||"?").charAt(0).toUpperCase()}</span><h2>Profile settings</h2><form onSubmit={e=>{e.preventDefault();void action(async()=>{setUser(await api<User>("/api/auth/profile",token!,{method:"PATCH",body:JSON.stringify({username})}));setModal(null)})}}><label>Display name<input required maxLength={80} value={username} onChange={e=>setUsername(e.target.value)}/></label><label>Email<input readOnly value={user?.email||""}/></label><button className="button primary" disabled={busy}>Save profile <Check size={17}/></button></form></>}
    {modal==="upload"&&admin&&<><span className="modal-icon"><Upload size={25}/></span><h2>Add a movie</h2><p>Add authorized media to your private collection.</p><form onSubmit={upload}>
     {!uploadStatus?.complete&&<fieldset disabled={uploading} className="upload-fields"><label>Movie title<input name="title" required maxLength={200}/></label><label>Description<textarea name="description" maxLength={2000} rows={2}/></label><label className={"drop-zone "+(dragging?"dragging":"")} onDragOver={e=>{e.preventDefault();if(!uploading)setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);if(!uploading)chooseFile(e.dataTransfer.files[0])}}><input type="file" accept=".mp4,.webm,.mkv,.mov" onChange={e=>chooseFile(e.target.files?.[0])}/>{uploadFile?<><FileVideo size={27}/><strong>{uploadFile.name}</strong><small>{fileSize(uploadFile.size)} · Click to replace</small></>:<><Upload size={27}/><strong>Drop your movie here</strong><small>or click to choose · MP4, WebM, MKV, MOV</small></>}</label><label className="check"><input type="checkbox" name="rights_confirmed" value="true" required/> I have permission to share this media.</label></fieldset>}
     {uploadStatus&&<UploadProgress status={uploadStatus}/>}
     {!uploadStatus?.complete&&<button className="button primary" disabled={uploading||busy}>{uploading?"Uploading…":uploadStatus?.error?"Retry upload":"Add movie"}</button>}
     <button type="button" className="button subtle" disabled={uploading} onClick={close}>{uploadStatus?.complete?"Done":"Cancel"}</button>
    </form></>}
    {error&&<p className="inline-error" role="alert">{error}</p>}{notice&&<p className="inline-notice" role="status">{notice}</p>}
   </section></div>}
 </div>
}
