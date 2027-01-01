import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./globals.css";
import type { Metadata } from "next";
export const metadata: Metadata={title:"Nyxerus Nights",referrer:"no-referrer",description:"Private watch rooms for synchronized movie nights, voice and chat."};
export default function RootLayout({children}:{children:React.ReactNode}){
return <html lang="en"><body>{children}</body></html>;
}