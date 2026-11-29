import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EXAMPLES } from "../../check/examples";
import BuildPage from "../build-page";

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

/** One page per example plan, and `/build/plan` for a plan pasted on the home page. */
export function generateStaticParams(): { id: string }[] {
  return [...EXAMPLES.map((e) => ({ id: e.id })), { id: "plan" }];
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const ex = EXAMPLES.find((e) => e.id === id);
  return {
    title: `${ex?.title ?? "Your plan"}: guided build | IGOR`,
    description: "One wire at a time, with a meter check before power.",
  };
}

export default async function BuildRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id !== "plan" && !EXAMPLES.some((e) => e.id === id)) notFound();
  return (
    <div className={`${plexSans.variable} ${plexMono.variable} flex flex-1 flex-col`} style={{ fontFamily: "var(--font-plex-sans), system-ui, sans-serif" }}>
      <Suspense fallback={<p className="p-6 text-lg text-[#9ba39c]">Laying out the bench…</p>}>
        <BuildPage id={id} />
      </Suspense>
    </div>
  );
}
