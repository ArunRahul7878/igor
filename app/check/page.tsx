import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import PasteFlow from "./paste-flow";
import { loadIgorPrompt } from "../start/prompt-source";

const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "Paste an AI plan | IGOR",
  description: "Paste what an AI chat wrote for your ESP32 project. IGOR checks the wiring, fixes what it can and shows the fixed build.",
};

// Read once at build time, when this page is prerendered.
const prompt = loadIgorPrompt();

export default function CheckPage() {
  return (
    <div className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`} style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}>
      <PasteFlow prompt={prompt} />
    </div>
  );
}
