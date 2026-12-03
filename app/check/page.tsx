import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Suspense } from "react";
import { connection } from "next/server";
import { isAiEnabled } from "../../src/ai";
import CheckPageClient from "./check-page-client";
import { loadIgorPrompt } from "../start/prompt-source";

const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "Paste an AI plan | IGOR",
  description: "Paste what an AI chat wrote for your ESP32 project. IGOR checks the wiring, fixes what it can and shows the fixed build.",
};

// Read once at build time, when this page is prerendered.
const prompt = loadIgorPrompt();

async function CheckFlow() {
  await connection();
  return <CheckPageClient prompt={prompt} aiEnabled={isAiEnabled(process.env)} />;
}

export default function CheckPage() {
  return (
    <div className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`} style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}>
      <Suspense fallback={<main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8 lg:max-w-5xl lg:px-8 lg:pt-6" />}>
        <CheckFlow />
      </Suspense>
    </div>
  );
}
