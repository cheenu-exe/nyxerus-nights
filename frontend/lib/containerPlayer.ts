/** In-browser lossless container demuxing. WebCodecs, not server transcoding. */
import type {WebDemuxer} from "web-demuxer";

export type ContainerPlayer={
 position():number; seek(t:number):void; setPlaying(p:boolean):void; setVolume(v:number):void;
 destroy():void; enableAudio():Promise<void>; readonly ready:boolean;readonly audioAvailable:boolean;
};
type Options={duration:number;onReady:()=>void;onBuffering:()=>void;onError:(message:string)=>void;onNotice:(message:string)=>void;signal:AbortSignal};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));

export async function attachContainerPlayer(canvas:HTMLCanvasElement,url:string,opts:Options):Promise<ContainerPlayer>{
 const {WebDemuxer}=await import("web-demuxer");
 const mk=()=>new WebDemuxer({wasmFilePath:location.origin+"/wasm/web-demuxer.wasm",rangeRequestSize:1024*1024});
 const video=mk();let audio:WebDemuxer|null=null;
 let audioContext:AudioContext|null=null,gain:GainNode|null=null;
 const sources=new Set<AudioBufferSourceNode>();let volume=1;
 let stopped=false,playing=false,ready=false,gen=0,pos=0,anchor=performance.now(),raf=0;
 let vreader:ReadableStreamDefaultReader<EncodedVideoChunk>|null=null,areader:ReadableStreamDefaultReader<EncodedAudioChunk>|null=null;
 let vd:VideoDecoder|null=null,ad:any=null;
 const frames:VideoFrame[]=[];
 let restartChain=Promise.resolve();
 const context=canvas.getContext("2d");
 const position=()=>Math.min(opts.duration,Math.max(0,pos+(playing?(performance.now()-anchor)/1000:0)));
 function clearAudio(){for(const src of sources){try{src.stop()}catch{}src.disconnect()}sources.clear()}
 function resetAnchor(t:number){pos=t;anchor=performance.now()}
 function dispose(){
  if(stopped)return;stopped=true;gen++;cancelAnimationFrame(raf);clearAudio();
  for(const f of frames.splice(0))f.close();
  try{void vreader?.cancel().catch(()=>{})}catch{}try{void areader?.cancel().catch(()=>{})}catch{}
  try{vd?.close()}catch{}try{ad?.close()}catch{}
  video.destroy();audio?.destroy();void audioContext?.close().catch(()=>{});
 }
 opts.signal.addEventListener("abort",dispose,{once:true});
 if(opts.signal.aborted){dispose();throw Error("Playback cancelled")}
 try{
  if(!context||typeof VideoDecoder==="undefined")throw Error("This browser cannot decode MKV/AVI. Use a compatible browser or an MP4/H.264 file.");
  await video.load(url);
  const config=await video.getDecoderConfig("video");
  if(!config||!(await VideoDecoder.isConfigSupported(config)).supported)throw Error("This movie's video codec is unsupported on this device. Try MP4/H.264.");
  const info=await video.getMediaInfo();const vs=info.streams?.find(s=>s.codec_type_string==="video");
  canvas.width=vs?.width||config.codedWidth||1280;canvas.height=vs?.height||config.codedHeight||720;
  let audioConfig:any=null;
  const hasAudio=info.streams?.some(s=>s.codec_type_string==="audio");
  const ADC=(globalThis as any).AudioDecoder;
  if(hasAudio){
   try{
    audio=mk();await audio.load(url);audioConfig=await audio.getDecoderConfig("audio");
    if(!ADC||!audioConfig||!(await ADC.isConfigSupported(audioConfig)).supported)throw Error("unsupported");
    audioContext=new AudioContext();gain=audioContext.createGain();gain.gain.value=volume;gain.connect(audioContext.destination);
   }catch{audio?.destroy();audio=null;audioConfig=null;opts.onNotice("This device cannot decode the movie's audio track. Video may play without sound.")}
  }
  if(stopped)throw Error("Playback cancelled");
  let lastFrame=-1;
  function draw(){
   if(stopped)return;
   const now=position();let next:VideoFrame|undefined;
   while(frames.length&&frames[0].timestamp/1e6<=now+.045){next?.close();next=frames.shift()}
   // The first key frame is a real decoded frame, not a synthetic readiness timer.
   if(!next&&!ready&&frames.length)next=frames.shift();
   if(next){context!.drawImage(next,0,0,canvas.width,canvas.height);lastFrame=next.timestamp/1e6;next.close();if(!ready){ready=true;opts.onReady()}}
   if(playing&&now-lastFrame>1.5&&ready&&now<opts.duration-.25){ready=false;opts.onBuffering()}
   raf=requestAnimationFrame(draw);
  }
  raf=requestAnimationFrame(draw);
  const fail=(e:unknown)=>{if(!stopped){opts.onError(e instanceof Error?e.message:"The container player could not decode this video.");dispose()}};
  function restart(t:number){
   const run=++gen;resetAnchor(t);ready=false;opts.onBuffering();clearAudio();lastFrame=t;
   for(const f of frames.splice(0))f.close();
   // Cancel both demux readers before reusing the WASM workers.
   const v=vreader,a=areader;vreader=null;areader=null;
   try{vd?.close()}catch{}try{ad?.close()}catch{}vd=null;ad=null;
   restartChain=restartChain.catch(()=>{}).then(async()=>{
    await Promise.allSettled([v?.cancel(),a?.cancel()]);
    if(stopped||run!==gen)return;
    const decoder=new VideoDecoder({output:f=>{
     if(stopped||run!==gen){f.close();return}
     if(f.timestamp/1e6<t-.15){f.close();return}
     frames.push(f);frames.sort((x,y)=>x.timestamp-y.timestamp);
     while(frames.length>90)frames.pop()!.close();
    },error:fail});vd=decoder;decoder.configure(config);
    if(audio&&audioConfig&&audioContext&&gain){
     const ac=audioContext,g=gain;
     ad=new ADC({output:(frame:any)=>{
      try{
       if(stopped||run!==gen||!playing||ac.state!=="running")return;
       const offset=frame.timestamp/1e6-position();
       if(offset<-.12||offset>2)return;
       const buf=ac.createBuffer(frame.numberOfChannels,frame.numberOfFrames,frame.sampleRate);
       for(let c=0;c<frame.numberOfChannels;c++){const samples=new Float32Array(frame.numberOfFrames);frame.copyTo(samples,{planeIndex:c,format:"f32-planar"});buf.copyToChannel(samples,c)}
       const src=ac.createBufferSource();src.buffer=buf;src.connect(g);sources.add(src);src.onended=()=>{sources.delete(src);src.disconnect()};
       src.start(ac.currentTime+Math.max(0,offset));
      }catch{}finally{frame.close()}
     },error:()=>opts.onNotice("The movie audio decoder failed on this device.")});ad.configure(audioConfig);
    }
    const vr=video.read("video",Math.max(0,t),undefined).getReader();vreader=vr;
    void (async()=>{try{
     while(!stopped&&run===gen){const item=await vr.read();if(item.done)break;const chunk=item.value;
      // Wait on the SAME packet rather than consuming and silently dropping it.
      while(!stopped&&run===gen&&(chunk.timestamp/1e6>position()+2||decoder.decodeQueueSize>20||frames.length>=80||(!playing&&ready)))await sleep(25);
      if(stopped||run!==gen)break;decoder.decode(chunk);
     }
     if(!stopped&&run===gen&&decoder.state==="configured")await decoder.flush();
    }catch(e){if(run===gen&&!stopped)fail(e)}finally{try{vr.releaseLock()}catch{}}})();
    if(audio&&ad){const decoder=ad;const ar=audio.read("audio",Math.max(0,t),undefined).getReader();areader=ar;
     void (async()=>{try{
      while(!stopped&&run===gen){const item=await ar.read();if(item.done)break;const chunk=item.value;
       while(!stopped&&run===gen&&(!playing||chunk.timestamp/1e6>position()+.35||decoder.decodeQueueSize>12))await sleep(25);
       if(stopped||run!==gen)break;if(chunk.timestamp/1e6>=position()-.2)decoder.decode(chunk);
      }
     }catch{if(!stopped&&run===gen)opts.onNotice("Audio playback could not be continued.")}finally{try{ar.releaseLock()}catch{}}})();
    }
   }).catch(fail)
  }
  restart(0);
  return {
   position,seek(t){if(!stopped)restart(Math.min(opts.duration,Math.max(0,t)))},
   setPlaying(p){if(stopped||p===playing)return;const t=position();playing=p;resetAnchor(t);if(p){void audioContext?.resume().catch(()=>{})}else{clearAudio()}},
   setVolume(v){volume=v;if(gain)gain.gain.value=v},
   enableAudio:async()=>{if(audioContext){await audioContext.resume();if(playing)restart(position())}},
   get ready(){return ready},get audioAvailable(){return !!audioContext},destroy:dispose
  };
 }catch(e){dispose();throw e}
}
