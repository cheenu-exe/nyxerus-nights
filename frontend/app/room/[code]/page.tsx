import type {Metadata} from "next";
import NightsApp from "../../NightsApp";

export const metadata:Metadata={
 title:"Join a room | Nyxerus Nights",
 description:"Join your host's private room using its code.",
 robots:{index:false,follow:false},
 referrer:"no-referrer"
};
export default async function RoomLinkPage({params}:{params:Promise<{code:string}>}){
 const {code}=await params;
 return <NightsApp incomingCode={code}/>;
}
