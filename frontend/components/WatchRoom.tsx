"use client";

import {useEffect,useRef,useState,useCallback} from "react";
import {Orbit,ArrowLeft,Users,MessageCircle,Mic,MicOff,Headphones,Play,Pause,Maximize,Volume2,VolumeX,Settings2,Send,Wifi,Film,Copy,Link2,PanelRightClose,PanelRightOpen,ChevronDown,X,Sparkles,LoaderCircle,LogOut} from "lucide-react";
import {api,socketUrl} from "../lib/api";
import {Room,User,Movie,Playback,Message,formatTime} from "../lib/types";

type Signal={description?:RTCSessionDescriptionInit;candidate?:RTCIceCandidateInit;ready?:boolean;leave?:boolean};
type Reaction={id:number;emoji:string;username:string};
const EMOJIS=["❤️","😂","🔥","👏","😮","✨"];

export default function WatchRoom({initial,token,user,movies,onExit}:{initial:Room;token:string;user:User;movies:Movie[];onExit:()=>void}){
 const [room,setRoom]=useState(initial),[state,setState]=useState(initial.state),[status,setStatus]=useState("Connecting");
 const [source,setSource]=useState<{id:string;url:string}|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[time,setTime]=useState(0),[seek,setSeek]=useState<number|null>(null);
 const [chat,setChat]=useState(""),[volume,setVolume]=useState(1),[voice,setVoice]=useState(false),[muted,setMuted]=useState(false),[voiceBusy,setVoiceBusy]=useState(false),[speaking,setSpeaking]=useState<Set<string>>(new Set());
 const [sideOpen,setSideOpen]=useState(true),[sideTab,setSideTab]=useState<"chat"|"crew">("chat"),[settingsOpen,setSettingsOpen]=useState(false),[inviteOpen,setInviteOpen]=useState(false);
 const [inviteEmail,setInviteEmail]=useState(""),[inviteLink,setInviteLink]=useState(""),[inviting,setInviting]=useState(false),[modeMovie,setModeMovie]=useState(initial.movie?.id||"");
 const [reactions,setReactions]=useState<Reaction[]>([]),[playbackBlocked,setPlaybackBlocked]=useState(false);
 const video=useRef<HTMLVideoElement>(null),stage=useRef<HTMLDivElement>(null),socket=useRef<WebSocket|null>(null),current=useRef<Playback|null>(initial.state),clock=useRef(0),roomRef=useRef(initial);
 const stream=useRef<MediaStream|null>(null),peers=useRef(new Map<string,RTCPeerConnection>()),audio=useRef(new Map<string,HTMLAudioElement>()),pending=useRef(new Map<string,RTCIceCandidateInit[]>());
 const audioContext=useRef<AudioContext|null>(null),analysers=useRef(new Map<string,{source:MediaStreamAudioSourceNode;analyser:AnalyserNode;samples:Uint8Array<ArrayBuffer>}>());
 const voiceEpoch=useRef(0);
 const manualExit=useRef(false),pings=useRef(new Map<string,number>()),messageEnd=useRef<HTMLDivElement>(null),exitRef=useRef(onExit),reactionId=useRef(0);
 const iceConfig=useRef<RTCIceServer[]>([{urls:"stun:stun.l.google.com:19302"}]);
 const host=user.admin&&room.host_id===user.id,movie=room.movie,movieId=movie?.id||"",connected=status==="Connected";
 const online=room.participants.filter(p=>p.online);
 useEffect(()=>{exitRef.current=onExit},[onExit]);
 const emit=useCallback((event:object)=>{if(socket.current?.readyState===WebSocket.OPEN)socket.current.send(JSON.stringify(event))},[]);
 const sync=useCallback((next:Playback|null,reset=false)=>{
  if(!next){current.current=null;setState(null);return}
  if(!reset&&current.current&&next.revision<current.current.revision)return;
  current.current=next;setState(next)
 },[]);

 function removeAnalyser(id:string){const node=analysers.current.get(id);if(node){node.source.disconnect();node.analyser.disconnect();analysers.current.delete(id)}}
 function analyse(id:string,media:MediaStream){
  const ctx=audioContext.current;if(!ctx)return;removeAnalyser(id);
  try{const source=ctx.createMediaStreamSource(media),analyser=ctx.createAnalyser();analyser.fftSize=256;source.connect(analyser);analysers.current.set(id,{source,analyser,samples:new Uint8Array(analyser.fftSize)})}catch{}
 }
 function clearPeer(id:string){peers.current.get(id)?.close();peers.current.delete(id);audio.current.get(id)?.remove();audio.current.delete(id);pending.current.delete(id);removeAnalyser(id)}
 function stopVoice(){voiceEpoch.current++;emit({type:"VOICE",enabled:false});for(const id of [...peers.current.keys()]){emit({type:"SIGNAL",to:id,data:{leave:true}});clearPeer(id)}stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;removeAnalyser(user.id);setVoice(false);setMuted(false);setSpeaking(new Set());if(audioContext.current){void audioContext.current.close().catch(()=>{});audioContext.current=null}}
 function peer(id:string){
  const existing=peers.current.get(id);if(existing)return existing;
  const pc=new RTCPeerConnection({iceServers:iceConfig.current});peers.current.set(id,pc);
  stream.current?.getTracks().forEach(track=>pc.addTrack(track,stream.current!));
  pc.onicecandidate=e=>{if(e.candidate)emit({type:"SIGNAL",to:id,data:{candidate:e.candidate.toJSON()}})};
  pc.ontrack=e=>{let element=audio.current.get(id);if(!element){element=document.createElement("audio");element.autoplay=true;document.body.appendChild(element);audio.current.set(id,element)}const remote=e.streams[0]||new MediaStream([e.track]);element.srcObject=remote;analyse(id,remote);element.play().catch(()=>setNotice("Click Join voice again if audio is blocked."))};
  return pc
 }
 async function handleSignal(id:string,data:Signal){
  if(data.leave){clearPeer(id);return}if(!stream.current)return;
  try{const pc=peer(id);
   if(data.ready){if(user.id<id&&pc.signalingState==="stable"&&!pc.localDescription){const offer=await pc.createOffer();await pc.setLocalDescription(offer);emit({type:"SIGNAL",to:id,data:{description:pc.localDescription}})}else if(user.id>id&&!pc.localDescription)emit({type:"SIGNAL",to:id,data:{ready:true}})}
   if(data.description){await pc.setRemoteDescription(data.description);for(const c of pending.current.get(id)||[])await pc.addIceCandidate(c);pending.current.delete(id);if(data.description.type==="offer"){await pc.setLocalDescription(await pc.createAnswer());emit({type:"SIGNAL",to:id,data:{description:pc.localDescription}})}}
   if(data.candidate){if(pc.remoteDescription)await pc.addIceCandidate(data.candidate);else pending.current.set(id,[...(pending.current.get(id)||[]),data.candidate])}
  }catch{setNotice("A voice peer could not connect. Check your connection.")}
 }
 async function enableVoice(){
  if(stream.current){stopVoice();return}if(voiceBusy)return;const attempt=++voiceEpoch.current;setVoiceBusy(true);
  try{
   if(typeof AudioContext!=="undefined"){audioContext.current=new AudioContext();void audioContext.current.resume().catch(()=>{})}
   const config=await api<{iceServers:RTCIceServer[]}>("/api/rooms/"+initial.code+"/voice-config",token);
   if(attempt!==voiceEpoch.current)return;iceConfig.current=config.iceServers;const captured=await navigator.mediaDevices.getUserMedia({audio:true});if(attempt!==voiceEpoch.current){captured.getTracks().forEach(track=>track.stop());return}stream.current=captured;analyse(user.id,captured);
   setVoice(true);setNotice("");emit({type:"VOICE",enabled:true});for(const p of roomRef.current.participants.filter(p=>p.online&&p.id!==user.id))emit({type:"SIGNAL",to:p.id,data:{ready:true}})
  }catch{if(attempt===voiceEpoch.current){stopVoice();setError("Microphone unavailable or permission denied.")}}finally{setVoiceBusy(false)}
 }
 useEffect(()=>{if(!voice)return;const interval=setInterval(()=>{
  const active=new Set<string>();
  for(const [id,node] of analysers.current){node.analyser.getByteTimeDomainData(node.samples);let energy=0;for(const sample of node.samples)energy+=((sample-128)/128)**2;if(Math.sqrt(energy/node.samples.length)>.025)active.add(id)}
  setSpeaking(active)
 },180);return()=>clearInterval(interval)},[voice]);

 useEffect(()=>{
  let stopped=false,attempt=0,timer:ReturnType<typeof setTimeout>,ping:ReturnType<typeof setInterval>;manualExit.current=false;
  function connect(){
   if(stopped)return;setStatus("Connecting");const ws=new WebSocket(socketUrl(initial.code));socket.current=ws;
   ws.onopen=()=>{ws.send(JSON.stringify({token}));setStatus("Authenticating")};
   ws.onmessage=e=>{
    let data:any;try{data=JSON.parse(e.data)}catch{return}
    if(data.type==="ROOM"){
     attempt=0;setStatus("Connected");const next:Room=data.room;const changed=next.movie?.id!==roomRef.current.movie?.id;
     roomRef.current=next;setRoom(next);sync(next.state,changed);
     if(changed){setTime(0);setSeek(null);setSource(null);setModeMovie(next.movie?.id||"");setPlaybackBlocked(false);setError("")}
     if(stream.current){if(!next.participants.find(p=>p.id===user.id)?.voice)emit({type:"VOICE",enabled:true});for(const p of next.participants.filter(p=>p.online&&p.id!==user.id&&!peers.current.has(p.id)))emit({type:"SIGNAL",to:p.id,data:{ready:true}})}
     for(const id of peers.current.keys())if(!next.participants.some(p=>p.id===id&&p.online))clearPeer(id)
    }else if(data.type==="SYNC")sync(data.state);
    else if(data.type==="PONG"){const sent=pings.current.get(data.nonce);if(sent!==undefined){clock.current=data.timestamp-(sent+Date.now()/1000)/2;pings.current.delete(data.nonce)}sync(data.state)}
    else if(data.type==="CHAT"){const m:Message=data.message;setRoom(r=>({...r,messages:[...r.messages,m].slice(-100)}))}
    else if(data.type==="REACTION"){const id=++reactionId.current;setReactions(r=>[...r.slice(-4),{id,emoji:data.emoji,username:data.username}]);setTimeout(()=>setReactions(r=>r.filter(item=>item.id!==id)),2800)}
    else if(data.type==="SIGNAL")void handleSignal(data.from,data.data);
    else if(data.type==="ERROR")setError(data.message);
    else if(data.type==="CLOSED"){manualExit.current=true;exitRef.current()}
   };
   ping=setInterval(()=>{const nonce=String(Date.now());pings.current.set(nonce,Date.now()/1000);emit({type:"PING",nonce,position:video.current?.currentTime})},2500);
   ws.onclose=e=>{clearInterval(ping);pings.current.clear();if(stopped||manualExit.current)return;if(e.code===1008){setStatus("Access denied");setError("Room session expired or access was removed.");setSource(null);stopVoice();return}setStatus("Reconnecting");timer=setTimeout(connect,Math.min(15000,500*2**attempt++))};ws.onerror=()=>setStatus("Connection interrupted")
  }
  connect();return()=>{stopped=true;clearTimeout(timer);clearInterval(ping);socket.current?.close();stopVoice()};
 },[initial.code,token,emit,sync]);

 const refresh=useCallback(async(signal?:AbortSignal)=>{
  if(!movieId)return 0;
  const data=await api<{url:string;expires_in:number}>("/api/media/"+movieId+"/authorize",token,{method:"POST",body:JSON.stringify({room_code:initial.code}),signal});
  if(!signal?.aborted&&roomRef.current.movie?.id===movieId){setSource({id:movieId,url:data.url});setError("")}
  return data.expires_in
 },[token,initial.code,movieId]);
 useEffect(()=>{if(!movieId)return;let timer:ReturnType<typeof setTimeout>;const controller=new AbortController();
  async function load(){try{const expiry=await refresh(controller.signal);if(!controller.signal.aborted)timer=setTimeout(load,Math.max(60,expiry-60)*1000)}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Media unavailable")}}
  void load();return()=>{controller.abort();clearTimeout(timer)}
 },[movieId,refresh]);
 useEffect(()=>{
  const id=setInterval(()=>{const el=video.current,s=current.current,m=roomRef.current.movie;if(!el||el.readyState<2||!s||!m)return;
   const expected=Math.min(el.duration||m.duration,Math.max(0,s.position+(s.status==="playing"?Math.max(0,Date.now()/1000+clock.current-s.timestamp)*s.rate:0)));
   const diff=expected-el.currentTime;
   if(Math.abs(diff)>.9||s.status==="paused"&&Math.abs(diff)>.1){el.currentTime=expected;el.playbackRate=1}
   else el.playbackRate=s.status==="playing"?Math.max(.95,Math.min(1.05,1+diff*.15)):1;
   if(s.status==="playing"&&el.paused&&Date.now()/1000+clock.current>=s.timestamp)el.play().then(()=>setPlaybackBlocked(false)).catch(()=>setPlaybackBlocked(true));
   else if(s.status==="paused"&&!el.paused)el.pause();
   setTime(el.currentTime)
  },250);return()=>clearInterval(id)
 },[]);
 useEffect(()=>{if(sideOpen&&sideTab==="chat")messageEnd.current?.scrollIntoView({block:"nearest",behavior:"smooth"})},[room.messages.length,sideOpen,sideTab]);
 useEffect(()=>{if(video.current)video.current.volume=volume},[volume,movieId,source]);
 function command(type:string,position?:number){if(host&&connected&&current.current)emit({type,position,revision:current.current.revision})}
 function leave(){if(host&&!window.confirm("Close this room for everyone?"))return;manualExit.current=true;emit({type:"LEAVE"});stopVoice();exitRef.current()}
 function inviteViewer(){setInviteOpen(true);setInviteLink("");setInviteEmail("")}
 async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else await stage.current?.requestFullscreen()}catch{setNotice("Fullscreen isn't available on this device.")}}

 return <div className="watch-shell">
  <header className="watch-header"><div className="room-header-title"><button className="icon-btn" title="Leave room" aria-label="Leave room" onClick={leave}><ArrowLeft size={21}/></button><span className="brand-icon"><Orbit size={24}/></span><div><strong>{room.name||movie?.title||"Lounge"}</strong><small>{movie?"Theater":"Lounge"} · {online.length} online</small></div></div>
   <div className="room-header-actions"><span className={"connection "+(connected?"connected":"")}><span className="connection-dot"/>{status}</span>{host&&<button className="button subtle invite-button" onClick={inviteViewer}><Link2 size={17}/> <span>Invite</span></button>}{host&&<button className="icon-btn" aria-label="Room settings" onClick={()=>setSettingsOpen(true)}><Settings2 size={20}/></button>}<button className="icon-btn" aria-label={sideOpen?"Hide room sidebar":"Show room sidebar"} onClick={()=>setSideOpen(v=>!v)}>{sideOpen?<PanelRightClose size={20}/>:<PanelRightOpen size={20}/>}</button></div>
  </header>
  {error&&<div role="alert" className="toast error">{error}{movie&&<button className="button text-button" onClick={()=>refresh().catch(e=>setError(e.message))}>Retry media</button>}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setError("")}><X size={18}/></button></div>}
  {notice&&<div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setNotice("")}><X size={17}/></button></div>}
  <main className={"watch-layout "+(!sideOpen?"side-hidden":"")}>
   <section className="theater">
    {movie?<><div className={"video-stage "+(state?.status==="playing"?"playing":"")} ref={stage}>
      <video ref={video} src={source?.id===movie.id?source.url:undefined} playsInline preload="metadata" onWaiting={()=>emit({type:"BUFFERING"})} onCanPlay={()=>emit({type:"READY"})} onEnded={()=>command("ENDED")} onError={()=>setError("Browser could not play this file. Check its codec or connection.")}/>
      {source?.id!==movie.id&&<div className="video-empty"><LoaderCircle className="spin" size={34}/><p>Getting the movie ready…</p></div>}
      {playbackBlocked&&state?.status==="playing"&&<div className="video-empty"><button className="button primary" onClick={()=>video.current?.play().then(()=>setPlaybackBlocked(false)).catch(()=>setError("Playback unavailable"))}><Play size={20}/> Enable playback</button></div>}
      <div className="video-controls"><input className="timeline" aria-label="Playback timeline" type="range" min={0} max={movie.duration} step={.1} value={seek??time} disabled={!host||!connected} onChange={e=>setSeek(Number(e.target.value))} onPointerUp={e=>{command("SEEK",Number(e.currentTarget.value));setSeek(null)}} onKeyUp={e=>{command("SEEK",Number(e.currentTarget.value));setSeek(null)}} onBlur={()=>setSeek(null)}/>
       <div className="control-row"><button className="icon-btn" disabled={!host||!connected} aria-label={state?.status==="playing"?"Pause":"Play"} onClick={()=>command(state?.status==="playing"?"PAUSE":"PLAY")}>{state?.status==="playing"?<Pause size={23}/>:<Play size={23}/>}</button><span className="video-time">{formatTime(time)} / {formatTime(movie.duration)}</span><span className="control-spacer"/><button className="icon-btn" aria-label={volume===0?"Unmute movie":"Mute movie"} onClick={()=>setVolume(v=>v===0?1:0)}>{volume===0?<VolumeX size={20}/>:<Volume2 size={20}/>}</button><input className="volume-slider" aria-label="Movie volume" type="range" min={0} max={1} step={.01} value={volume} onChange={e=>setVolume(Number(e.target.value))}/><button className="icon-btn" aria-label="Fullscreen" onClick={fullscreen}><Maximize size={19}/></button></div>
      </div>
      <div className="reaction-floats" aria-live="polite">{reactions.map(r=><span key={r.id}>{r.emoji}<small>{r.username}</small></span>)}</div>
     </div><div className="movie-info"><div><h1>{movie.title}</h1><small>{room.name&&room.name!==movie.title?room.name+" · ":""}{movie.resolution} · {host?"You're the host":"Host controls playback"}</small></div><span className="mode-tag"><Film size={16}/> Theater</span></div></>:
     <div className="lounge-stage cosmic-scene"><div className="lounge-content"><span className="modal-icon"><Headphones size={30}/></span><h1>{room.name||"Lounge"}</h1><p>No movie needed. Just good company.</p><div className="lounge-avatars">{online.map(p=><span key={p.id} className={"lounge-person "+(speaking.has(p.id)?"speaking":"")}><span className="avatar large">{p.username[0]?.toUpperCase()}</span><small>{p.username}</small></span>)}</div><button className="button primary" disabled={!connected||voiceBusy} onClick={enableVoice}>{voice?<MicOff size={19}/>:<Headphones size={19}/>} {voice?"Leave voice":"Join voice"}</button></div><div className="reaction-floats" aria-live="polite">{reactions.map(r=><span key={r.id}>{r.emoji}<small>{r.username}</small></span>)}</div></div>}
    <div className="room-toolbar"><div className="toolbar-group">
     <button className={"button "+(voice?"voice-active":"subtle")} disabled={!connected||voiceBusy} onClick={enableVoice}>{voice?<Headphones size={19}/>:<MicOff size={19}/>} {voice?"Leave voice":"Join voice"}</button>
     {voice&&<button className={"icon-btn "+(muted?"muted-mic":"")} aria-label={muted?"Unmute microphone":"Mute microphone"} onClick={()=>{stream.current?.getAudioTracks().forEach(t=>t.enabled=muted);setMuted(!muted)}}>{muted?<MicOff size={21}/>:<Mic size={21}/>}</button>}
     <span className="toolbar-separator"/><div className="emoji-row" aria-label="Reactions">{EMOJIS.map(emoji=><button key={emoji} className="emoji-button" aria-label={"React "+emoji} disabled={!connected} onClick={()=>emit({type:"REACTION",emoji})}>{emoji}</button>)}</div>
    </div><button className="button subtle" onClick={()=>{setSideOpen(true);setSideTab("crew")}}><Users size={18}/> <span>{online.length}</span></button></div>
   </section>
   {sideOpen&&<aside className="room-side"><div className="side-tabs"><button className={sideTab==="chat"?"active":""} onClick={()=>setSideTab("chat")}><MessageCircle size={18}/> Chat</button><button className={sideTab==="crew"?"active":""} onClick={()=>setSideTab("crew")}><Users size={18}/> The crew <span>{online.length}</span></button></div>
    {sideTab==="chat"?<><div className="messages">{room.messages.length?room.messages.map(m=><div key={m.id} className={"chat-message "+(m.user_id===user.id?"own":"")}><span className="avatar chat-avatar">{m.username[0]?.toUpperCase()}</span><div><div className="message-meta"><strong>{m.user_id===user.id?"You":m.username}</strong><small>{new Date(m.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</small></div><p>{m.text}</p></div></div>):<div className="chat-empty"><MessageCircle size={28}/><p>Say hello to the room.</p></div>}<div ref={messageEnd}/></div><form className="send" onSubmit={e=>{e.preventDefault();if(chat.trim()&&connected){emit({type:"CHAT",text:chat});setChat("")}}}><input aria-label="Message" placeholder="Say something…" maxLength={1500} value={chat} onChange={e=>setChat(e.target.value)}/><button className="button primary" aria-label="Send message" disabled={!connected||!chat.trim()}><Send size={18}/></button></form></>:<div className="crew-list">{room.participants.map(p=><div className="crew-person" key={p.id}><span className={"avatar "+(speaking.has(p.id)?"speaking":"")}>{p.username[0]?.toUpperCase()}<span className={"presence-dot "+(p.online?"online":"")}/></span><div><strong>{p.id===user.id?"You":p.username}</strong><small>{p.id===room.host_id?"Host · ":""}{p.buffering?"Buffering":p.voice?"In voice":p.online?"Online":"Offline"}</small></div>{p.voice&&<Mic size={16} className="voice-icon"/>}{host&&p.id!==user.id&&<button className="button text-button" onClick={()=>{if(window.confirm("Remove "+p.username+" from this room?"))emit({type:"REMOVE",user_id:p.id})}}>Remove</button>}</div>)}{host&&<button className="button subtle full" onClick={inviteViewer}><Link2 size={17}/> Invite a viewer</button>}</div>}
   </aside>}
  </main>
  {host&&inviteOpen&&<div className="overlay" onClick={()=>!inviting&&setInviteOpen(false)}><section className="modal" role="dialog" aria-modal="true" aria-label="Invite a viewer" onClick={e=>e.stopPropagation()}><button className="modal-close icon-btn" aria-label="Close" onClick={()=>setInviteOpen(false)} disabled={inviting}><X size={19}/></button><span className="modal-icon"><Link2 size={24}/></span><h2>Invite to room</h2><p>Only the invited verified email can use the link.</p><form onSubmit={async e=>{e.preventDefault();setInviting(true);setInviteLink("");setError("");try{const result=await api<{url:string}>("/api/rooms/"+initial.code+"/invite",token,{method:"POST",body:JSON.stringify({email:inviteEmail})});setInviteLink(result.url)}catch(e){setError(e instanceof Error?e.message:"Could not create invitation")}finally{setInviting(false)}}}><label>Viewer email<input type="email" required value={inviteEmail} onChange={e=>{setInviteEmail(e.target.value);setInviteLink("")}} placeholder="name@example.com"/></label><button className="button primary" disabled={inviting}>{inviting?"Creating…":"Create invitation"}</button></form>{inviteLink&&<><label>Private invite link<input readOnly value={inviteLink} onFocus={e=>e.target.select()}/></label><button className="button subtle" onClick={async()=>{try{await navigator.clipboard.writeText(inviteLink);setNotice("Invitation copied.");setInviteOpen(false)}catch{setNotice("Select and copy the invitation link.")}}}><Copy size={17}/> Copy link</button></>}{error&&<p className="inline-error">{error}</p>}</section></div>}
  {host&&settingsOpen&&<div className="overlay" onClick={()=>setSettingsOpen(false)}><section className="modal" role="dialog" aria-modal="true" aria-label="Room settings" onClick={e=>e.stopPropagation()}><button className="modal-close icon-btn" aria-label="Close" onClick={()=>setSettingsOpen(false)}><X size={19}/></button><span className="modal-icon"><Settings2 size={24}/></span><h2>Room settings</h2><form onSubmit={e=>{e.preventDefault();emit({type:"SET_MOVIE",movie_id:modeMovie||null});setSettingsOpen(false)}}><label>Room mode<select value={modeMovie} onChange={e=>setModeMovie(e.target.value)}><option value="">Lounge — no movie</option>{movies.map(m=><option value={m.id} key={m.id}>Theater — {m.title}</option>)}</select></label><button className="button primary" disabled={!connected||modeMovie===movieId}>Switch mode</button></form>{movie&&<label className="check"><input type="checkbox" checked={room.group_wait} onChange={e=>emit({type:"GROUP_WAIT",enabled:e.target.checked})}/> Wait for buffering viewers</label>}<button className="button danger" disabled={!connected} onClick={()=>{if(window.confirm("Close this room for everyone?"))emit({type:"CLOSE"})}}><LogOut size={17}/> Close room</button></section></div>}
 </div>
}
