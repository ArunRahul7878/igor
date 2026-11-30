import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import MyPartsClient from "./my-parts-client";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-sans",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "My parts | IGOR",
  description: "Parts you added from your own photos, stored in this browser only.",
};

export default function MyPartsPage() {
  return (
    <div
      className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`}
      style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}
    >
      <MyPartsClient />
    </div>
  );
}
