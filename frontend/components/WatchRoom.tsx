"use client";

import {useEffect,useRef,useState,useCallback} from "react";
import {Users,MessageCircle,Mic,MicOff,Headphones,Play,Pause,Maximize,Volume2,VolumeX,Settings2,Send,Wifi,Copy,Link2,Check,PanelRightClose,PanelRightOpen,X,LoaderCircle,LogOut,CalendarClock,Clapperboard,Crown} from "lucide-react";
import {api,socketUrl,apiBase} from "../lib/api";
import {Room,User,Movie,Playback,Message,RoomShare,formatTime} from "../lib/types";
import {attachContainerPlayer,type ContainerPlayer} from "../lib/containerPlayer";
import {formatRoomCode} from "../lib/rooms";

type Signal={description?:RTCSessionDescriptionInit;candidate?:RTCIceCandidateInit;ready?:boolean;leave?:boolean};
type Reaction={id:number;emoji:string;username:string};
const EMOJIS=["❤️","😂","🔥","👏","😮","✨"];

export default function WatchRoom({initial,token,user,movies,onExit}:{initial:Room;token:string;user:User;movies:Movie[];onExit:(reason?:string)=>void}){
 const [room,setRoom]=useState(initial),[state,setState]=useState(initial.state),[status,setStatus]=useState("Connecting");
 const [source,setSource]=useState<{id:string;url:string}|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[time,setTime]=useState(0),[seek,setSeek]=useState<number|null>(null);
 const [chat,setChat]=useState(""),[volume,setVolume]=useState(1),[voice,setVoice]=useState(false),[muted,setMuted]=useState(false),[voiceBusy,setVoiceBusy]=useState(false),[speaking,setSpeaking]=useState<Set<string>>(new Set());
 const [sideOpen,setSideOpen]=useState(true),[settingsOpen,setSettingsOpen]=useState(false);
 const [modeMovie,setModeMovie]=useState(initial.movie?.id||""),[codeCopied,setCodeCopied]=useState(false),[reconnectKey,setReconnectKey]=useState(0),[leaving,setLeaving]=useState(false);
 const [reactions,setReactions]=useState<Reaction[]>([]),[playbackBlocked,setPlaybackBlocked]=useState(false);
 const [shareOpen,setShareOpen]=useState(false),[share,setShare]=useState<RoomShare|null>(null),[shareError,setShareError]=useState(""),[shareLoading,setShareLoading]=useState(false),[linkCopied,setLinkCopied]=useState(false),[shareRetry,setShareRetry]=useState(0);
 const [containerReady,setContainerReady]=useState(false),[audioAvailable,setAudioAvailable]=useState(false),[countdown,setCountdown]=useState(0);
 const canvas=useRef<HTMLCanvasElement>(null),containerRef=useRef<ContainerPlayer|null>(null);
 const [driftMs,setDriftMs]=useState<number|null>(null),[rttMs,setRttMs]=useState<number|null>(null);
 const shareField=useRef<HTMLInputElement>(null),shareCodeField=useRef<HTMLInputElement>(null);
 const video=useRef<HTMLVideoElement>(null),stage=useRef<HTMLDivElement>(null),socket=useRef<WebSocket|null>(null),current=useRef<Playback|null>(initial.state),clock=useRef(0),roomRef=useRef(initial);
 const stream=useRef<MediaStream|null>(null),peers=useRef(new Map<string,RTCPeerConnection>()),audio=useRef(new Map<string,HTMLAudioElement>()),pending=useRef(new Map<string,RTCIceCandidateInit[]>());
 const audioContext=useRef<AudioContext|null>(null),analysers=useRef(new Map<string,{source:MediaStreamAudioSourceNode;analyser:AnalyserNode;samples:Uint8Array<ArrayBuffer>}>());
 const voiceEpoch=useRef(0),makingOffers=useRef(new Set<string>()),connectedRef=useRef(false),codeField=useRef<HTMLInputElement>(null);
 const manualExit=useRef(false),pings=useRef(new Map<string,number>()),messageEnd=useRef<HTMLDivElement>(null),exitRef=useRef(onExit),reactionId=useRef(0);
 const iceConfig=useRef<RTCIceServer[]>([{urls:"stun:stun.l.google.com:19302"}]);
 const host=user.admin&&room.host_id===user.id,movie=room.movie,movieId=movie?.id||"",connected=status==="Connected";
 const advanced=movie?.mime_type==="video/x-matroska"||movie?.mime_type==="video/x-msvideo";
 const waitingShow=!!room.scheduled_at&&!room.started_at,finishedShow=!!room.completed_at,canControl=host&&connected&&!waitingShow&&!finishedShow;
 const online=room.participants.filter(p=>p.online),bufferingCount=online.filter(p=>p.buffering).length;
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
 function clearPeer(id:string){makingOffers.current.delete(id);peers.current.get(id)?.close();peers.current.delete(id);audio.current.get(id)?.remove();audio.current.delete(id);pending.current.delete(id);removeAnalyser(id)}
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
   if(data.ready){if(user.id<id&&pc.signalingState==="stable"&&!pc.localDescription&&!makingOffers.current.has(id)){makingOffers.current.add(id);try{const offer=await pc.createOffer();await pc.setLocalDescription(offer);emit({type:"SIGNAL",to:id,data:{description:pc.localDescription}})}finally{makingOffers.current.delete(id)}}else if(user.id>id&&!pc.localDescription)emit({type:"SIGNAL",to:id,data:{ready:true}})}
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
   setVoice(true);setNotice("");emit({type:"VOICE",enabled:true});for(const p of roomRef.current.participants.filter(p=>p.online&&p.voice&&p.id!==user.id))emit({type:"SIGNAL",to:p.id,data:{ready:true}})
  }catch{if(attempt===voiceEpoch.current){stopVoice();setError("Microphone unavailable or permission denied.")}}finally{setVoiceBusy(false)}
 }
 useEffect(()=>{if(!voice)return;const interval=setInterval(()=>{
  const active=new Set<string>();
  for(const [id,node] of analysers.current){node.analyser.getByteTimeDomainData(node.samples);let energy=0;for(const sample of node.samples)energy+=((sample-128)/128)**2;if(Math.sqrt(energy/node.samples.length)>.025)active.add(id)}
  setSpeaking(active)
 },180);return()=>clearInterval(interval)},[voice]);

 useEffect(()=>{
  let stopped=false,attempt=0,timer:ReturnType<typeof setTimeout>|undefined,ping:ReturnType<typeof setInterval>|undefined,handshake:ReturnType<typeof setTimeout>|undefined;
  manualExit.current=false;connectedRef.current=false;
  function connect(){
   if(stopped)return;setStatus(attempt?"Reconnecting":"Connecting");const ws=new WebSocket(socketUrl(initial.code));socket.current=ws;
   let roomReady=false,serverError="";
   // Avoid getting stuck indefinitely on a failed handshake.
   handshake=setTimeout(()=>{if(!roomReady&&ws.readyState!==WebSocket.CLOSED){setError("The room connection is taking longer than expected. Retrying…");ws.close()}},15000);
   ws.onopen=()=>{if(stopped)return;ws.send(JSON.stringify({token}));setStatus("Authenticating")};
   ws.onmessage=e=>{
    if(stopped||socket.current!==ws)return;
    let data:any;try{data=JSON.parse(e.data)}catch{return}
    if(data.type==="ROOM"){
     const first=!roomReady;roomReady=true;clearTimeout(handshake);attempt=0;connectedRef.current=true;setStatus("Connected");
     if(first)setError("");
     const next:Room=data.room;const changed=next.movie?.id!==roomRef.current.movie?.id;
     roomRef.current=next;setRoom(next);sync(next.state,changed);
     if(changed){setTime(0);setDriftMs(null);setSeek(null);setSource(null);setModeMovie(next.movie?.id||"");setPlaybackBlocked(false);setError("")}
     if(stream.current){
      if(!next.participants.find(p=>p.id===user.id)?.voice)emit({type:"VOICE",enabled:true});
      for(const p of next.participants.filter(p=>p.online&&p.voice&&p.id!==user.id&&!peers.current.has(p.id)))emit({type:"SIGNAL",to:p.id,data:{ready:true}})
     }
     for(const id of peers.current.keys())if(!next.participants.some(p=>p.id===id&&p.online&&p.voice))clearPeer(id)
    }else if(data.type==="SYNC")sync(data.state);
    else if(data.type==="PONG"){const sent=pings.current.get(data.nonce);if(sent!==undefined){const received=Date.now()/1000;clock.current=data.timestamp-(sent+received)/2;setRttMs(Math.max(0,Math.round((received-sent)*1000)));pings.current.delete(data.nonce)}sync(data.state)}
    else if(data.type==="CHAT"){const m:Message=data.message;setRoom(r=>({...r,messages:r.messages.some(item=>item.id===m.id)?r.messages:[...r.messages,m].slice(-100)}))}
    else if(data.type==="REACTION"){const id=++reactionId.current;setReactions(r=>[...r.slice(-4),{id,emoji:data.emoji,username:data.username}]);setTimeout(()=>setReactions(r=>r.filter(item=>item.id!==id)),2800)}
    else if(data.type==="SIGNAL")void handleSignal(data.from,data.data);
    else if(data.type==="ERROR"){serverError=data.message;setError(data.message)}
    else if(data.type==="CLOSED"||data.type==="REMOVED"){manualExit.current=true;connectedRef.current=false;stopVoice();exitRef.current(data.type==="REMOVED"?"The host removed you from this room.":undefined)}
   };
   ping=setInterval(()=>{if(!roomReady||ws.readyState!==WebSocket.OPEN)return;const nonce=String(Date.now());pings.current.set(nonce,Date.now()/1000);if(pings.current.size>6)pings.current.delete(pings.current.keys().next().value!);emit({type:"PING",nonce,position:video.current?.currentTime})},2500);
   ws.onclose=e=>{
    clearTimeout(handshake);clearInterval(ping);pings.current.clear();if(stopped||socket.current!==ws||manualExit.current)return;
    connectedRef.current=false;setDriftMs(null);setRttMs(null);stopVoice();
    if(e.code===1008){setStatus("Access denied");setError(serverError||"Room expired or access was removed. Verify the code with your host.");setSource(null);return}
    if(e.code===4001){setStatus("Another tab connected");setError("This room is open in another tab. Close the other tab or reconnect here.");setSource(null);return}
    setStatus("Reconnecting");if(attempt>=2)setError("Unable to maintain a room connection. Check the backend service and frontend origin configuration.");timer=setTimeout(connect,Math.min(15000,500*2**attempt++))
   };
   ws.onerror=()=>{if(!stopped)setStatus("Connection interrupted")}
  }
  connect();return()=>{stopped=true;connectedRef.current=false;clearTimeout(timer);clearTimeout(handshake);clearInterval(ping);const ws=socket.current;socket.current=null;ws?.close();stopVoice()};
 },[initial.code,token,emit,sync,reconnectKey]);

 const refresh=useCallback(async(signal?:AbortSignal)=>{
  if(!movieId)return 0;
  const data=await api<{url:string;expires_in:number}>("/api/media/"+movieId+"/authorize",token,{method:"POST",body:JSON.stringify({room_code:initial.code}),signal});
  if(!signal?.aborted&&roomRef.current.movie?.id===movieId){setSource({id:movieId,url:data.url.startsWith("/")?apiBase+data.url:data.url});setError("")}
  return data.expires_in
 },[token,initial.code,movieId]);
 useEffect(()=>{if(!movieId||!connected)return;let timer:ReturnType<typeof setTimeout>;const controller=new AbortController();
  async function load(){try{const expiry=await refresh(controller.signal);if(!controller.signal.aborted)timer=setTimeout(load,Math.max(60,expiry-60)*1000)}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Media unavailable")}}
  void load();return()=>{controller.abort();clearTimeout(timer)}
 },[movieId,refresh,connected]);
 useEffect(()=>{
  if(!advanced||!source||source.id!==movieId||!canvas.current||!movie)return;
  const controller=new AbortController();setContainerReady(false);setAudioAvailable(false);emit({type:"BUFFERING"});
  attachContainerPlayer(canvas.current,source.url,{duration:movie.duration,signal:controller.signal,onReady:()=>{if(!controller.signal.aborted){setContainerReady(true);emit({type:"READY"})}},onBuffering:()=>{if(!controller.signal.aborted){setContainerReady(false);emit({type:"BUFFERING"})}},onError:msg=>{if(!controller.signal.aborted){setError(msg);setContainerReady(false)}},onNotice:msg=>{if(!controller.signal.aborted)setNotice(msg)}})
   .then(player=>{if(controller.signal.aborted)player.destroy();else{containerRef.current=player;player.setVolume(volume);setAudioAvailable(player.audioAvailable)}})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Unable to start container playback")});
  return()=>{controller.abort();containerRef.current?.destroy();containerRef.current=null;setContainerReady(false)};
 },[advanced,source,movieId,emit]);
 useEffect(()=>{if(!room.scheduled_at||room.started_at)return;const update=()=>setCountdown(Math.max(0,Math.ceil(new Date(room.scheduled_at!).getTime()/1000-Date.now()/1000-clock.current)));update();const id=setInterval(update,1000);return()=>clearInterval(id)},[room.scheduled_at,room.started_at]);
 useEffect(()=>{
  const id=setInterval(()=>{const el=video.current,s=current.current,m=roomRef.current.movie,player=containerRef.current;
   if(!s||!m)return;
   if(player){
    if(!connectedRef.current){player.setPlaying(false);return}
    const shared=Math.min(m.duration,Math.max(0,s.position+(s.status==="playing"?Math.max(0,Date.now()/1000+clock.current-s.timestamp)*s.rate:0)));
    if(player.ready){const diff=shared-player.position();setDriftMs(Math.round(diff*1000));if(Math.abs(diff)>.9||s.status==="paused"&&Math.abs(diff)>.1)player.seek(shared)}
    player.setPlaying(s.status==="playing"&&Date.now()/1000+clock.current>=s.timestamp);
    setTime(player.position());if(s.status==="playing"&&player.position()>=m.duration&&roomRef.current.host_id===user.id&&user.admin)emit({type:"ENDED",revision:s.revision});return
   }
   if(!el||el.readyState<2)return;
   if(!connectedRef.current){if(!el.paused)el.pause();return}
   const expected=Math.min(el.duration||m.duration,Math.max(0,s.position+(s.status==="playing"?Math.max(0,Date.now()/1000+clock.current-s.timestamp)*s.rate:0)));
   const diff=expected-el.currentTime;setDriftMs(Math.round(diff*1000));
   if(Math.abs(diff)>.9||s.status==="paused"&&Math.abs(diff)>.1){el.currentTime=expected;el.playbackRate=1}
   else el.playbackRate=s.status==="playing"?Math.max(.95,Math.min(1.05,1+diff*.15)):1;
   if(s.status==="playing"&&el.paused&&Date.now()/1000+clock.current>=s.timestamp)el.play().then(()=>setPlaybackBlocked(false)).catch(()=>setPlaybackBlocked(true));
   else if(s.status==="paused"&&!el.paused)el.pause();
   setTime(el.currentTime)
  },250);return()=>clearInterval(id)
 },[]);
 useEffect(()=>{if(sideOpen&&messageEnd.current?.parentElement){const el=messageEnd.current.parentElement;el.scrollTop=el.scrollHeight}},[room.messages.length,sideOpen]);
 useEffect(()=>{if(video.current)video.current.volume=volume;containerRef.current?.setVolume(volume)},[volume,movieId,source]);
 function command(type:string,position?:number){if(canControl&&current.current)emit({type,position,revision:current.current.revision})}
 async function leave(closeScheduled=false){
  if(leaving)return;
  if(host&&room.scheduled_at&&!closeScheduled){
   if(!window.confirm("Leave this scheduled room running? You can rejoin using its code."))return;
   emit({type:"LEAVE"});
  }else if(host){
   if(!window.confirm("Close this room for everyone?"))return;
   setLeaving(true);
   try{await api("/api/rooms/"+room.code+"/close",token,{method:"POST"})}
   catch(e){setError(e instanceof Error?e.message:"Could not close the room. Try again.");setLeaving(false);return}
  }else emit({type:"LEAVE"});
  if(!manualExit.current){manualExit.current=true;stopVoice();exitRef.current()}
 }
 useEffect(()=>{
  if(!shareOpen||!host)return;
  const controller=new AbortController();setShare(null);setShareError("");setShareLoading(true);setLinkCopied(false);
  api<RoomShare>("/api/rooms/"+room.code+"/share",token,{method:"POST",signal:controller.signal})
   .then(result=>{if(!controller.signal.aborted)setShare(result)})
   .catch(e=>{if(!controller.signal.aborted)setShareError(e instanceof Error?e.message:"Could not generate the room link.")})
   .finally(()=>{if(!controller.signal.aborted)setShareLoading(false)});
  return()=>controller.abort();
 },[shareOpen,host,room.code,token,shareRetry]);
 async function copyRoomCode(){
  try{await navigator.clipboard.writeText(room.code);setCodeCopied(true);setTimeout(()=>setCodeCopied(false),2000)}
  catch{const field=shareOpen?shareCodeField.current:codeField.current;field?.focus();field?.select();if(shareOpen)setShareError("Select and copy the room code manually.");else setNotice("Select and copy the room code.")}
 }
 async function copyInviteLink(){
  if(!share)return;
  try{await navigator.clipboard.writeText(share.url);setLinkCopied(true);setTimeout(()=>setLinkCopied(false),2000)}
  catch{shareField.current?.focus();shareField.current?.select();setShareError("Select and copy the link manually.")}
 }
 async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else await stage.current?.requestFullscreen()}catch{setNotice("Fullscreen isn't available on this device.")}}

 return <div className="watch-shell">
  <header className="watch-header"><div className="cinema-container watch-header-inner"><div className="room-header-title"><span className="brand-icon"><Clapperboard size={20}/></span><div><strong>{room.name||movie?.title||"Lounge"}</strong><small>{movie?"Theater":"Lounge"} · {online.length} online</small></div>{host&&<span className="host-badge"><Crown size={13}/> Host</span>}</div>
   {host&&<div className="room-code-bar"><div className="room-code-details"><span>Room code</span><input aria-label="Host room code" ref={codeField} readOnly value={formatRoomCode(room.code)} onFocus={e=>e.currentTarget.select()}/></div><button className="icon-btn" aria-label={codeCopied?"Code copied":"Copy code"} title="Copy room code" onClick={copyRoomCode}>{codeCopied?<Check size={16}/>:<Copy size={16}/>}</button></div>}
   <div className="room-header-actions"><span className={"connection "+(connected?"connected":"")}><span className="connection-dot"/>{status}</span>{host&&<button className="button subtle" onClick={()=>setShareOpen(true)}><Link2 size={16}/> Invite link</button>}{host&&<button className="icon-btn" aria-label="Room settings" onClick={()=>{setModeMovie(movieId);setSettingsOpen(true)}}><Settings2 size={20}/></button>}<button className="icon-btn sidebar-toggle" aria-label={sideOpen?"Hide room sidebar":"Show room sidebar"} onClick={()=>setSideOpen(v=>!v)}>{sideOpen?<PanelRightClose size={20}/>:<PanelRightOpen size={20}/>}</button><button className="button subtle" title="Leave room" aria-label="Leave room" disabled={leaving} onClick={()=>leave()}><LogOut size={16}/> Leave</button></div>
  </div></header>
  {(status==="Access denied"||status==="Another tab connected")&&<div className="room-reconnect"><button className="button subtle" onClick={()=>{setError("");setReconnectKey(v=>v+1)}}>Reconnect</button>{status==="Access denied"&&<button className="button text-button" onClick={()=>{manualExit.current=true;exitRef.current()}}>Back to rooms</button>}</div>}
  {error&&<div role="alert" className="toast error">{error}{movie&&connected&&<button className="button text-button" onClick={()=>refresh().catch(e=>setError(e.message))}>Retry media</button>}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setError("")}><X size={18}/></button></div>}
  {notice&&<div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setNotice("")}><X size={17}/></button></div>}
  <main className={"watch-layout "+(!sideOpen?"side-hidden":"")}>
   <section className="theater">
    {movie?<><div className={"video-stage "+(state?.status==="playing"?"playing":"")} ref={stage}>
      {advanced?<canvas className="container-canvas" ref={canvas} aria-label="Movie canvas"/>:<video ref={video} src={source?.id===movie.id?source.url:undefined} playsInline preload="metadata" onWaiting={()=>emit({type:"BUFFERING"})} onCanPlay={()=>emit({type:"READY"})} onEnded={()=>command("ENDED")} onError={()=>setError("Browser could not play this file. Check its codec or connection.")}/>}
      {!waitingShow&&(source?.id!==movie.id||advanced&&!containerReady)&&<div className="video-empty"><LoaderCircle className="spin" size={34}/><p>Getting the movie ready…</p></div>}
      {waitingShow&&<div className="scheduled-overlay"><CalendarClock size={28}/><strong>Movie night starts in {formatTime(countdown)}</strong><small>{new Date(room.scheduled_at!).toLocaleString()}</small>{(source?.id!==movie.id||advanced&&!containerReady)&&<small>Preparing media…</small>}</div>}
      {advanced&&audioAvailable&&<button className="container-audio button subtle" onClick={()=>containerRef.current?.enableAudio().catch(()=>setError("Audio is blocked by the browser."))}><Volume2 size={15}/> Enable audio</button>}
      {playbackBlocked&&state?.status==="playing"&&<div className="video-empty"><button className="button primary" onClick={()=>video.current?.play().then(()=>setPlaybackBlocked(false)).catch(()=>setError("Playback unavailable"))}><Play size={20}/> Enable playback</button></div>}
      {state?.status!=="playing"&&canControl&&source?.id===movie.id&&(!advanced||containerReady)&&<button className="center-play" aria-label="Start playback" onClick={()=>command("PLAY")}><Play size={34} fill="currentColor"/></button>}
      <div className="video-controls"><input className="timeline" style={{"--range-progress":Math.max(0,Math.min(100,(seek??time)/(movie.duration||1)*100))+"%"} as React.CSSProperties} aria-label="Playback timeline" type="range" min={0} max={movie.duration} step={.1} value={seek??time} disabled={!canControl} onChange={e=>setSeek(Number(e.target.value))} onPointerUp={e=>{command("SEEK",Number(e.currentTarget.value));setSeek(null)}} onKeyUp={e=>{command("SEEK",Number(e.currentTarget.value));setSeek(null)}} onBlur={()=>setSeek(null)}/>
       <div className="control-row"><button className="icon-btn" disabled={!canControl} aria-label={state?.status==="playing"?"Pause":"Play"} onClick={()=>command(state?.status==="playing"?"PAUSE":"PLAY")}>{state?.status==="playing"?<Pause size={23}/>:<Play size={23}/>}</button><span className="video-time">{formatTime(time)} / {formatTime(movie.duration)}</span><span className="control-spacer"/><button className="icon-btn" aria-label={volume===0?"Unmute movie":"Mute movie"} onClick={()=>setVolume(v=>v===0?1:0)}>{volume===0?<VolumeX size={20}/>:<Volume2 size={20}/>}</button><input className="volume-slider" style={{"--range-progress":volume*100+"%"} as React.CSSProperties} aria-label="Movie volume" type="range" min={0} max={1} step={.01} value={volume} onChange={e=>setVolume(Number(e.target.value))}/><button className="icon-btn" aria-label="Fullscreen" onClick={fullscreen}><Maximize size={19}/></button></div>
      </div>
      <div className="reaction-floats" aria-live="polite">{reactions.map(r=><span key={r.id}>{r.emoji}<small>{r.username}</small></span>)}</div>
     </div><div className="movie-info"><div><h1>{movie.title}</h1><small>{room.name&&room.name!==movie.title?room.name+" · ":""}{movie.resolution} · {formatTime(movie.duration)} · {movie.video_codec} / {movie.audio_codec} · {host?"You're the host":"Host controls playback"}</small></div><div className="playback-statuses"><span className={"mode-tag playback-pill "+(state?.status==="playing"?"is-playing":"")}><span className="connection-dot"/>{waitingShow?"Scheduled":finishedShow?"Finished":state?.status==="playing"?"Playing":"Paused"}</span>{advanced&&<span className="mode-tag">MKV / AVI player</span>}{bufferingCount>0&&<span className="mode-tag"><LoaderCircle size={14} className="spin"/> {bufferingCount} buffering</span>}<span className="mode-tag sync-pill" title={driftMs===null?"Waiting for video data":"Measured local playhead drift from the shared timeline"}>{connected&&driftMs!==null?<><Wifi size={14}/> {Math.abs(driftMs)<1000?"Synced":"Resyncing"} · {Math.abs(driftMs)} ms</>:<><Wifi size={14}/> {connected?"Loading media":"Offline"}</>}</span>{rttMs!==null&&<span className="mode-tag latency-pill" title="Round-trip delay to the room server">{rttMs} ms RTT</span>}</div></div></>:
     <div className="lounge-stage"><div className="lounge-content"><span className="modal-icon"><Headphones size={30}/></span><h1>{room.name||"Lounge"}</h1><p>No movie needed. Just good company.</p><div className="lounge-avatars">{online.map(p=><span key={p.id} className={"lounge-person "+(speaking.has(p.id)?"speaking":"")}><span className="avatar large">{p.username[0]?.toUpperCase()}</span><small>{p.username}</small></span>)}</div><button className="button primary" disabled={!connected||voiceBusy} onClick={enableVoice}>{voice?<MicOff size={19}/>:<Headphones size={19}/>} {voice?"Leave voice":"Join voice"}</button></div><div className="reaction-floats" aria-live="polite">{reactions.map(r=><span key={r.id}>{r.emoji}<small>{r.username}</small></span>)}</div></div>}
    <div className="room-toolbar"><div className="toolbar-group">
     <button className={"button "+(voice?"voice-active":"subtle")} disabled={!connected||voiceBusy} onClick={enableVoice}>{voice?<Headphones size={19}/>:<MicOff size={19}/>} {voice?"Leave voice":"Join voice"}</button>
     {voice&&<button className={"icon-btn "+(muted?"muted-mic":"")} aria-label={muted?"Unmute microphone":"Mute microphone"} onClick={()=>{stream.current?.getAudioTracks().forEach(t=>t.enabled=muted);setMuted(!muted)}}>{muted?<MicOff size={21}/>:<Mic size={21}/>}</button>}
     <span className="toolbar-separator"/><div className="emoji-row" aria-label="Reactions">{EMOJIS.map(emoji=><button key={emoji} className="emoji-button" aria-label={"React "+emoji} disabled={!connected} onClick={()=>emit({type:"REACTION",emoji})}>{emoji}</button>)}</div>
    </div><button className="button subtle" onClick={()=>{setSideOpen(true);requestAnimationFrame(()=>document.getElementById("room-participants")?.scrollIntoView({block:"nearest",behavior:"smooth"}))}}><Users size={18}/> <span>{online.length}</span></button></div>
   </section>
   {sideOpen&&<aside className="room-side"><section className="side-panel participants-panel" id="room-participants"><div className="side-panel-heading"><h2><Users size={17}/> In this room</h2><span className="participant-count">{online.length} online</span></div>
    <div className="crew-list">{room.participants.map(p=><div className="crew-person" key={p.id}><span className={"avatar "+(speaking.has(p.id)?"speaking":"")}>{p.username[0]?.toUpperCase()}<span className={"presence-dot "+(p.online?"online":"")}/></span><div><strong>{p.id===user.id?"You":p.username}{p.id===room.host_id&&<Crown size={13} className="crown-icon"/>}</strong><small>{p.id===room.host_id?"Host · ":""}{p.buffering?"Buffering":p.voice?"In voice":p.online?"Online":"Offline"}</small></div>{p.voice&&<Mic size={16} className="voice-icon"/>}{host&&p.id!==user.id&&<button className="button text-button" onClick={()=>{if(window.confirm("Remove "+p.username+" from this room?"))emit({type:"REMOVE",user_id:p.id})}}>Remove</button>}</div>)}</div>
   </section><section className="side-panel chat-panel"><div className="side-panel-heading"><h2><MessageCircle size={17}/> Chat</h2></div>
    <div className="messages">{room.messages.length?room.messages.map(m=>m.kind==="system"?<div key={m.id} className="system-message"><span>{m.text}</span></div>:<div key={m.id} className={"chat-message "+(m.user_id===user.id?"own":"")}><span className="avatar chat-avatar">{m.username[0]?.toUpperCase()}</span><div><div className="message-meta"><strong>{m.user_id===user.id?"You":m.username}</strong><small>{new Date(m.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</small></div><p>{m.text}</p></div></div>):<div className="chat-empty"><MessageCircle size={28}/><p>Say hello to the room.</p></div>}<div ref={messageEnd}/></div><form className="send" onSubmit={e=>{e.preventDefault();if(chat.trim()&&connected){emit({type:"CHAT",text:chat});setChat("")}}}><input aria-label="Message" placeholder="Say something…" maxLength={1500} value={chat} onChange={e=>setChat(e.target.value)}/><button className="button primary" aria-label="Send message" disabled={!connected||!chat.trim()}><Send size={18}/></button></form>
   </section></aside>}
  </main>
  {host&&shareOpen&&<div className="overlay" onClick={()=>setShareOpen(false)}><section className="modal share-modal" role="dialog" aria-modal="true" aria-label="Share room" onClick={e=>e.stopPropagation()}><button className="modal-close icon-btn" aria-label="Close share dialog" onClick={()=>setShareOpen(false)}><X size={19}/></button><span className="modal-icon"><Link2 size={25}/></span><h2>Share room</h2><p>Share this room code or link. Friends still need a verified account to join.</p><div className="share-code-panel"><span>Room code</span><input aria-label="Share room code" readOnly value={formatRoomCode(room.code)} onFocus={e=>e.currentTarget.select()} ref={shareCodeField}/><button className="button subtle" onClick={copyRoomCode}>{codeCopied?<Check size={16}/>:<Copy size={16}/>} {codeCopied?"Copied!":"Copy code"}</button></div>{shareLoading?<div className="share-loading"><LoaderCircle size={19} className="spin"/> Creating your room link…</div>:share?<><label>Invite link<input ref={shareField} readOnly value={share.url} onFocus={e=>e.currentTarget.select()}/></label><button className="button primary" onClick={copyInviteLink}>{linkCopied?<Check size={18}/>:<Copy size={18}/>} {linkCopied?"Link copied":"Copy invite link"}</button></>:<button className="button subtle" onClick={()=>setShareRetry(n=>n+1)}>Retry link generation</button>}{shareError&&<p className="inline-error" role="alert">{shareError}</p>}<small>Anyone with the code and a verified account can join while this room is open. Share it privately.</small></section></div>}
  {host&&settingsOpen&&<div className="overlay" onClick={()=>setSettingsOpen(false)}><section className="modal" role="dialog" aria-modal="true" aria-label="Room settings" onClick={e=>e.stopPropagation()}><button className="modal-close icon-btn" aria-label="Close" onClick={()=>setSettingsOpen(false)}><X size={19}/></button><span className="modal-icon"><Settings2 size={24}/></span><h2>Room settings</h2>{!room.scheduled_at&&<form onSubmit={e=>{e.preventDefault();emit({type:"SET_MOVIE",movie_id:modeMovie||null});setSettingsOpen(false)}}><label>Room mode<select value={modeMovie} onChange={e=>setModeMovie(e.target.value)}><option value="">Lounge — no movie</option>{movies.map(m=><option value={m.id} key={m.id}>Theater — {m.title}</option>)}</select></label><button className="button primary" disabled={!connected||modeMovie===movieId}>Switch mode</button></form>}{movie&&<label className="check"><input type="checkbox" checked={room.group_wait} onChange={e=>emit({type:"GROUP_WAIT",enabled:e.target.checked})}/> Wait for buffering viewers</label>}<button className="button danger" disabled={leaving} onClick={()=>leave(true)}><LogOut size={17}/> Close room</button></section></div>}
 </div>
}
