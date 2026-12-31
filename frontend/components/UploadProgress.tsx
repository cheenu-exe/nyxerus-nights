"use client";

import {CheckCircle2,LoaderCircle} from "lucide-react";
import type {Movie} from "../lib/types";

export type Transfer={loaded:number;total:number|null};
export type StorageProgress={stage:"checking"|"saving"|"finalizing"|"complete"|"failed";loaded:number;total:number;error?:string;movie?:Movie};
export type UploadStatus={transfer:Transfer;sent:boolean;storage:StorageProgress|null;error:string|null;complete:boolean;reconnecting?:boolean};

function size(bytes:number){
 if(bytes>=1024**3)return (bytes/1024**3).toFixed(2)+" GB";
 if(bytes>=1024**2)return (bytes/1024**2).toFixed(1)+" MB";
 return (bytes/1024).toFixed(1)+" KB";
}
function percentage(t:Transfer){return t.total&&t.total>0?Math.min(100,Math.max(0,Math.floor(t.loaded/t.total*100))):null}
function Meter({label,transfer,done=false,detail}:{label:string;transfer:Transfer;done?:boolean;detail?:string}){
 const percent=done?100:percentage(transfer);
 return <div className="upload-stage">
   <div className="upload-stage-head"><strong>{label}</strong><span className="upload-percent">{percent===null?"…":percent+"%"} {done&&<CheckCircle2 size={15}/>}</span></div>
   <progress aria-label={label} max={100} value={percent??undefined}/>
   <small>{detail||(transfer.total?size(Math.min(transfer.loaded,transfer.total))+" / "+size(transfer.total):size(transfer.loaded)+" transferred")}</small>
 </div>;
}
export default function UploadProgress({status}:{status:UploadStatus}){
 const storage=status.storage;
 const saving=storage?.stage==="saving";
 const saved=storage?.stage==="finalizing"||storage?.stage==="complete"||status.complete;
 return <section className={"upload-progress"+(status.error?" upload-progress-error":"")} aria-label="Movie upload progress">
  <Meter label="1. Sending to server" transfer={status.transfer} done={status.sent||status.complete}/>
  <div className="upload-stage-divider"/>
  {saving||saved?<Meter label="2. Saving to private storage" transfer={{loaded:saved?(storage?.total||status.transfer.total||0):(storage?.loaded||0),total:storage?.total||status.transfer.total}} done={saved} detail={saved?(status.complete?"File safely stored.":"File stored. Finalizing movie details…"):undefined}/>:<div className="upload-stage">
    <div className="upload-stage-head"><strong>2. Saving to private storage</strong>{status.sent&&!status.error&&<LoaderCircle className="upload-spinner" size={17}/>}</div>
    <small>{status.error?"Upload did not finish":status.reconnecting?"Checking whether the server received the file…":status.sent?"Checking the video and preparing storage…":"Waiting for the file to arrive"}</small>
  </div>}
  <div role="status" aria-live="polite" className="upload-status-text">{status.error?<span className="upload-failed">{status.error}</span>:status.complete?<span className="upload-success">Upload complete — movie is ready.</span>:status.reconnecting?"Connection lost. Checking the upload status automatically…":status.sent?(saved?"Finalizing movie details. Please keep this window open.":"Keep this window open while the movie is processed and saved."):"Keep this window open during the upload."}</div>
 </section>;
}
