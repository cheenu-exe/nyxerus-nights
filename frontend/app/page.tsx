"use client";
import {useEffect,useRef,useState} from "react";
import {Clapperboard,ArrowRight,LogOut,Plus,Link2,Search,Upload,Film,Users,Play,Orbit,ArrowUpRight,Library,Settings2} from "lucide-react";
import type {Session} from "@supabase/supabase-js";
import {supabase,api,uploadWithProgress} from "../lib/api";
import {Movie,Room,User,formatTime} from "../lib/types";
import WatchRoom from "../components/WatchRoom";
import UploadProgress,{type UploadStatus,type StorageProgress} from "../components/UploadProgress";

export default function Home(){
const [session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[user,setUser]=useState<User|null>(null),[movies,setMovies]=useState<Movie[]>([]),[room,setRoom]=useState<Room|null>(null);
const [recent,setRecent]=useState<{code:string;title:string;host:boolean;created_at:string}[]>([]),[profileOpen,setProfileOpen]=useState(false),[username,setUsername]=useState(""),[storage,setStorage]=useState<{movie_count:number;total_bytes:number}|null>(null);
const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[signup,setSignup]=useState(false),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[code,setCode]=useState(""),[roomPassword,setRoomPassword]=useState(""),[selected,setSelected]=useState<Movie|null>(null),[query,setQuery]=useState(""),[uploadOpen,setUploadOpen]=useState(false),[authOpen,setAuthOpen]=useState(false),[inviteToken,setInviteToken]=useState("");
useEffect(()=>{if(!supabase){setLoading(false);return;}const client=supabase;client.auth.getSession().then(({data})=>{setSession(data.session);setLoading(false)});const {data}=client.auth.onAuthStateChange((_,s)=>setSession(s));return()=>data.subscription.unsubscribe()},[]);
useEffect(()=>{const params=new URLSearchParams(location.search);setCode(params.get("room")||"");setInviteToken(params.get("invite")||"")},[]);
const [uploadStatus,setUploadStatus]=useState<UploadStatus|null>(null),[uploading,setUploading]=useState(false);
const uploadActive=useRef(false);
useEffect(()=>{if(!uploading)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn)},[uploading]);
const admin=!!session&&user?.id===session.user.id&&user.admin;
useEffect(()=>{let active=true;if(!session){setUser(null);setMovies([]);setRoom(null);setRecent([]);setStorage(null);setSelected(null);setUploadOpen(false);return;}
const token=session.access_token;
async function load(){const u=await api<User>("/api/auth/me",token);if(!active)return;setUser(u);setUsername(u.username);
if(!u.admin){setMovies([]);setStorage(null);setSelected(null);setUploadOpen(false);}
const r=await api<{code:string;title:string;host:boolean;created_at:string}[]>("/api/rooms",token);if(active)setRecent(r);
if(u.admin){const [m,space]=await Promise.all([api<Movie[]>("/api/movies",token),api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token)]);if(active){setMovies(m);setStorage(space)}}}
load().catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[session]);
async function action(fn:()=>Promise<void>){setBusy(true);setError("");setNotice("");try{await fn()}catch(e){setError(e instanceof Error?e.message:"Something went wrong")}finally{setBusy(false)}}
async function auth(e:React.FormEvent){e.preventDefault();await action(async()=>{if(!supabase)throw Error("Supabase environment variables are missing");const res=signup?await supabase.auth.signUp({email,password}):await supabase.auth.signInWithPassword({email,password});if(res.error)throw res.error;if(signup&&!res.data.session)setNotice("Check your email to confirm your account.");})}
async function join(e:React.FormEvent){e.preventDefault();if(!session)return;await action(async()=>{let roomCode=code.trim(),invitation=inviteToken;
if(roomCode.startsWith("https://")||roomCode.startsWith("http://")){const link=new URL(roomCode);if(link.origin!==location.origin)throw Error("Use a Nyxerus Nights invitation link.");roomCode=link.searchParams.get("room")||"";invitation=link.searchParams.get("invite")||"";}
if(!roomCode)throw Error("Enter an invitation link or room code.");
const r=await api<Room>("/api/rooms/"+encodeURIComponent(roomCode.toUpperCase())+"/join",session.access_token,{method:"POST",body:JSON.stringify({password:roomPassword,invite_token:invitation})});setInviteToken("");setRoom(r);history.replaceState(null,"","?room="+r.code)})}
async function create(){if(!session||!selected||!admin)return;await action(async()=>{const r=await api<Room>("/api/rooms",session.access_token,{method:"POST",body:JSON.stringify({movie_id:selected.id,password:roomPassword})});setRoom(r);history.replaceState(null,"","?room="+r.code)})}
function openUpload(){setUploadStatus(null);setUploadOpen(true)}
function closeUpload(){if(!uploadActive.current){setUploadOpen(false);setUploadStatus(null)}}
async function upload(e:React.FormEvent<HTMLFormElement>){
 e.preventDefault();
 if(!session||!admin||uploadActive.current)return;
 const form=new FormData(e.currentTarget);
 const uploadId=crypto.randomUUID();
 form.set("upload_id",uploadId);
 const token=session.access_token;
 const controller=new AbortController();
 let timer:ReturnType<typeof setTimeout>|undefined,stopped=false;
 uploadActive.current=true;setUploading(true);setBusy(true);setError("");setNotice("");
 setUploadStatus({transfer:{loaded:0,total:null},sent:false,storage:null,error:null,complete:false});
 async function poll(){
  if(stopped)return;
  try{const progress=await api<StorageProgress>("/api/movies/uploads/"+uploadId,token,{signal:controller.signal,cache:"no-store"});
   if(!stopped)setUploadStatus(previous=>previous?{...previous,storage:progress}:previous);
  }catch{/* The server may still be receiving the request; keep waiting for actual status. */}
  if(!stopped)timer=setTimeout(poll,1000);
 }
 try{
  const movie=await uploadWithProgress<Movie>("/api/movies/upload",token,form,
   (loaded,total)=>setUploadStatus(previous=>previous?{...previous,transfer:{loaded,total}}:previous),
   ()=>{setUploadStatus(previous=>previous?{...previous,sent:true}:previous);void poll()});
  setUploadStatus(previous=>previous?{...previous,sent:true,complete:true}:previous);
  setMovies(previous=>[movie,...previous.filter(m=>m.id!==movie.id)]);
  setNotice("Movie added to the private library.");
  api<{movie_count:number;total_bytes:number}>("/api/admin/storage",token).then(setStorage).catch(()=>{});
 }catch(e){setUploadStatus(previous=>previous?{...previous,error:e instanceof Error?e.message:"Upload failed. Please try again."}:previous)}
 finally{stopped=true;controller.abort();clearTimeout(timer);uploadActive.current=false;setUploading(false);setBusy(false)}
}
function exit(){setRoom(null);history.replaceState(null,"","/");if(session)api<{code:string;title:string;host:boolean;created_at:string}[]>("/api/rooms",session.access_token).then(setRecent).catch(()=>{})}
if(loading)return <main className="center">Opening Nyxerus Nights…</main>;
if(room&&session&&user&&user.id===session.user.id)return <WatchRoom initial={room} token={session.access_token} user={user} onExit={exit}/>;
return <div className="shell">
<header><a className="brand" href="/"><Orbit size={30}/><span>NYXERUS<small>NIGHTS</small></span></a><nav>{session?<><button className="ghost" onClick={()=>setProfileOpen(true)}><Settings2 size={16}/>{user?.username}{admin?" · Admin":""}</button><button className="ghost" onClick={()=>supabase?.auth.signOut()}><LogOut size={17}/> Sign out</button></>:<button className="ghost" onClick={()=>setAuthOpen(true)}>Sign in <ArrowUpRight size={15}/></button>}</nav></header>
{error&&<div role="alert" className="alert">{error}</div>}{notice&&<div role="status" className="notice">{notice}</div>}
{!supabase&&<div className="alert">Service configuration required. Add the Supabase public environment variables.</div>}
{!session?<main className="landing"><div className="orb"/><div className="hero"><div className="eyebrow"><Orbit size={14}/> THE PRIVATE CINEMA</div><h1>Different worlds.<br/><em>One night.</em></h1><p>Watch your favorite authorized films together, in sync. Original media, private rooms, and uninterrupted conversation.</p><div className="actions"><button className="primary" onClick={()=>setAuthOpen(true)}>Enter cinema <ArrowRight size={18}/></button><a className="ghost" href="#experience">Explore experience</a></div></div><section id="experience" className="feature-grid"><article><Clapperboard/><h3>Original quality</h3><p>Direct playback from private media storage. No screen-sharing compression.</p></article><article><Users/><h3>One room</h3><p>Host-controlled playback, voice and text chat.</p></article><article><Play/><h3>In sync</h3><p>Server-authoritative timing, even when someone joins late.</p></article></section></main>:<main className="dashboard"><div className="dashboard-hero"><div><span className="eyebrow">PRIVATE CINEMA</span><h1>Welcome, {user?.username||"viewer"}.</h1><p>{admin?"Manage your private library and host watch rooms.":"Join a room with an invitation from the administrator."}</p></div><Orbit size={94}/></div><div className="split"><section className="panel"><h2><Link2 size={21}/> Join a room</h2><form onSubmit={join}><label>Invitation link or room code<input required value={code} onChange={e=>{setCode(e.target.value);setInviteToken("")}} placeholder="Paste your invitation link"/></label><label>Password (if set)<input type="password" value={roomPassword} onChange={e=>setRoomPassword(e.target.value)} placeholder="Optional"/></label><button className="primary" disabled={busy}>Join room <ArrowRight size={16}/></button></form></section>{admin&&<section className="panel"><h2><Film size={20}/> Create a room</h2><p>{selected?"Selected: "+selected.title:"Select a movie from the library first."}</p><label>Room password<input type="password" value={roomPassword} onChange={e=>setRoomPassword(e.target.value)} placeholder="Optional"/></label><button className="primary" disabled={!selected||busy} onClick={create}><Plus size={18}/> Create room</button></section>}</div><section className="library">{recent.length>0&&<div className="panel" style={{marginBottom:24}}><h2><Users size={20}/> Your active rooms</h2><div className="recent-grid">{recent.map(r=><button key={r.code} className="ghost" onClick={()=>action(async()=>{if(!session)return;const next=await api<Room>("/api/rooms/"+r.code,session.access_token);setRoom(next);history.replaceState(null,"","?room="+next.code)})}><Film size={16}/>{r.title} · {r.host&&admin?"Host":"Viewer"} <ArrowRight size={14}/></button>)}</div></div>}{admin&&<><div className="section-heading"><h2><Library size={23}/> Movie library</h2>{user?.admin&&<button className="ghost" onClick={openUpload}><Upload size={16}/> Upload movie</button>}</div>{storage&&user?.admin&&<p className="muted" style={{marginTop:12}}>{storage.movie_count} movies · {(storage.total_bytes/1024**3).toFixed(2)} GB stored</p>}<div className="search"><Search size={18}/><input aria-label="Search movies" placeholder="Search library" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="movie-grid">{movies.filter(m=>m.title.toLowerCase().includes(query.toLowerCase())).map(m=><button key={m.id} className={"movie "+(selected?.id===m.id?"selected":"")} onClick={()=>setSelected(m)}><div className="poster">{m.poster_url?<img src={m.poster_url} alt=""/>:<Film size={48}/>}<span className="film-label">{m.resolution}</span></div><strong>{m.title}</strong><small>{formatTime(m.duration)} · {m.video_codec.toUpperCase()} · {(m.file_size/1024**3).toFixed(2)} GB</small><small>{m.audio_codec} · {m.mime_type}</small></button>)}</div>{movies.length===0&&<div className="empty"><Film size={35}/><h3>No movies yet</h3><p>Upload a film you are authorized to share.</p></div>}</>}</section></main>}
{authOpen&&!session&&<div className="overlay" onClick={()=>setAuthOpen(false)}><section className="modal" onClick={e=>e.stopPropagation()}><h2>{signup?"Create your account":"Sign in to the cinema"}</h2><form onSubmit={auth}><label>Email<input required type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required type="password" minLength={6} value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy} className="primary">{signup?"Sign up":"Sign in"}</button>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</form><button className="ghost" onClick={()=>setSignup(!signup)}>{signup?"Already registered? Sign in":"Create an account"}</button><button className="ghost" onClick={()=>setAuthOpen(false)}>Close</button></section></div>}
{profileOpen&&session&&<div className="overlay" onClick={()=>setProfileOpen(false)}><section className="modal" onClick={e=>e.stopPropagation()}><h2>Profile settings</h2><form onSubmit={e=>{e.preventDefault();void action(async()=>{setUser(await api<User>("/api/auth/profile",session.access_token,{method:"PATCH",body:JSON.stringify({username})}));setProfileOpen(false)})}}><label>Display name<input value={username} required maxLength={80} onChange={e=>setUsername(e.target.value)}/></label><label>Email<input readOnly value={user?.email||""}/></label><button className="primary" disabled={busy}>Save profile</button></form><button className="ghost" onClick={()=>setProfileOpen(false)}>Cancel</button></section></div>}{uploadOpen&&admin&&<div className="overlay" onClick={closeUpload}><section className="modal" role="dialog" aria-modal="true" aria-label="Upload original media" onClick={e=>e.stopPropagation()}><h2>Upload original media</h2><form onSubmit={upload}>
{!uploadStatus?.complete&&<fieldset disabled={uploading} className="upload-fields"><label>Title<input name="title" required maxLength={200}/></label><label>Description<textarea name="description" maxLength={2000}/></label><label>Video file<input name="file" type="file" required accept=".mp4,.webm,.mkv,.mov"/></label><label className="check"><input type="checkbox" name="rights_confirmed" value="true" required/> I have permission to share this media with viewers.</label></fieldset>}
{uploadStatus&&<UploadProgress status={uploadStatus}/>}
{!uploadStatus?.complete&&<button className="primary" disabled={busy||uploading}>{uploading?"Uploading…":uploadStatus?.error?"Retry upload":"Upload"}</button>}
<button type="button" className="ghost" disabled={uploading} onClick={closeUpload}>{uploadStatus?.complete?"Done":"Cancel"}</button></form></section></div>}
<footer>NYXERUS NIGHTS <span>Private rooms • Original media</span></footer>
</div>}
