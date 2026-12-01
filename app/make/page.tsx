import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Suspense } from "react";
import { connection } from "next/server";
import { isAiEnabled } from "../../src/ai";
import MakePageClient from "./make-page-client";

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
  title: "Start from the parts you have | IGOR",
  description: "Pick the parts you have, say what they should do, and IGOR writes the wiring plan. No AI chat needed.",
};

async function MakeContent() {
  await connection();
  return <MakePageClient aiEnabled={isAiEnabled(process.env)} />;
}

export default function MakePage() {
  return (
    <div className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`} style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}>
      <Suspense fallback={<main className="mx-auto w-full max-w-3xl px-4 pt-4 pb-12 sm:px-6" />}>
        <MakeContent />
      </Suspense>
    </div>
  );
}
