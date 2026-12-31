export type Movie={id:string;title:string;description:string;poster_url:string|null;file_size:number;duration:number;resolution:string;video_codec:string;audio_codec:string;bitrate:number;mime_type:string;sha256:string};
export type User={id:string;username:string;email:string;admin:boolean};
export type Playback={position:number;status:"playing"|"paused";rate:number;revision:number;timestamp:number};
export type Participant={id:string;username:string;online:boolean;buffering:boolean};
export type Message={id:string;user_id:string;username:string;text:string;created_at:string};
export type Room={code:string;host_id:string;movie:Movie;group_wait:boolean;state:Playback;participants:Participant[];messages:Message[]};
export function formatTime(value:number){const seconds=Math.max(0,Math.floor(value||0));return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(x=>String(x).padStart(2,"0")).join(":");}
