export type Movie={id:string;title:string;description:string;poster_url:string|null;file_size:number;duration:number;resolution:string;video_codec:string;audio_codec:string;bitrate:number;mime_type:string;sha256:string};
export type User={id:string;username:string;email:string;admin:boolean};
export type Playback={position:number;status:"playing"|"paused";rate:number;revision:number;timestamp:number};
export type Participant={id:string;username:string;online:boolean;buffering:boolean;voice?:boolean};
export type Message={id:string;user_id:string;username:string;text:string;created_at:string};
export type RoomMode="theater"|"lounge";
export type Room={code:string;host_id:string;name:string;mode:RoomMode;movie:Movie|null;group_wait:boolean;state:Playback|null;participants:Participant[];messages:Message[]};
export type RoomSummary={code:string;title:string;mode:RoomMode;movie_title:string|null;poster_url:string|null;online_count:number;host:boolean;created_at:string};
export function formatTime(value:number){const seconds=Math.max(0,Math.floor(value||0));return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(x=>String(x).padStart(2,"0")).join(":");}
