import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Suspense } from "react";
import PreviewClient from "./preview-client";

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
  title: "Guided build preview | IGOR",
  description: "One wire at a time, with a meter check before power: Blink + button on an ESP32 DevKit.",
};

export default function BuildPreviewPage() {
  return (
    <div className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`} style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}>
      <Suspense fallback={<p className="p-6 text-lg text-[#9ba39c]">Laying out the bench…</p>}>
        <PreviewClient />
      </Suspense>
    </div>
  );
}
