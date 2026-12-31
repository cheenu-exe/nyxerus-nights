import "./globals.css";
import type { Metadata } from "next";
export const metadata: Metadata={title:"Nyxerus Nights",description:"Different worlds. One night."};
export default function RootLayout({children}:{children:React.ReactNode}){
return <html lang="en"><body>{children}</body></html>;
}