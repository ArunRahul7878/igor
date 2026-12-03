import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Suspense } from "react";
import { connection } from "next/server";
import { isAiEnabled } from "../../src/ai";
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

async function MyPartsContent() {
  await connection();
  return <MyPartsClient aiEnabled={isAiEnabled(process.env)} />;
}

export default function MyPartsPage() {
  return (
    <div
      className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`}
      style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}
    >
      <Suspense fallback={<main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pt-4 pb-12 sm:px-6" />}>
        <MyPartsContent />
      </Suspense>
    </div>
  );
}
