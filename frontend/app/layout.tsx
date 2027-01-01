import "@fontsource/outfit/400.css";
import "@fontsource/outfit/500.css";
import "@fontsource/outfit/600.css";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "./globals.css";
import type { Metadata } from "next";
export const metadata: Metadata={title:"Nyxerus Nights",referrer:"no-referrer",description:"Different worlds. Same vibe. Private rooms for movie nights and conversation."};
export default function RootLayout({children}:{children:React.ReactNode}){
return <html lang="en"><body>{children}</body></html>;
}