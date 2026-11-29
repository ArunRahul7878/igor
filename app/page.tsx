import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import HomeClient from "./start/home-client";
import { loadIgorPrompt } from "./start/prompt-source";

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
  title: "IGOR: check AI wiring before it damages your board",
  description:
    "IGOR checks AI-written ESP32 wiring plans against real part data, then guides the build one wire at a time with a meter check before power.",
};

// Read once at build time, when this page is prerendered.
const prompt = loadIgorPrompt();

export default function Home() {
  return (
    <div
      className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`}
      style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}
    >
      <HomeClient prompt={prompt} />
    </div>
  );
}
