import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Suspense } from "react";
import { connection } from "next/server";
import { isAiEnabled } from "../src/ai";
import DemoPanel, { WarmHomePanel } from "./start/demo-panel";
import HomePageClient from "./start/home-page-client";
import { LoopPanelFallback } from "./start/loop-panel";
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
    "IGOR checks AI-written ESP32 wiring plans against real part data, then draws printable wiring sheets and guides the build before power.",
};

const prompt = loadIgorPrompt();

async function HomeContent() {
  await connection();
  return (
    <HomePageClient
      prompt={prompt}
      aiEnabled={isAiEnabled(process.env)}
      demoPanel={
        // The panel has its own boundary, with a placeholder of the same height: the box never waits for it.
        <Suspense fallback={<LoopPanelFallback />}>
          <DemoPanel />
        </Suspense>
      }
    />
  );
}

export default function Home() {
  return (
    <div
      className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`}
      style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}
    >
      <Suspense fallback={<main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pt-3 pb-6 lg:max-w-6xl lg:px-8 lg:pt-8" />}>
        <HomeContent />
      </Suspense>
      {/* Draws nothing: makes the build check the panel's example, so no visit waits for it. */}
      <WarmHomePanel />
    </div>
  );
}
