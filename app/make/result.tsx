"use client";
/** Move 3: "IGOR plans it." The finished board first, one line about what IGOR added, details behind a fold. */
import Link from "next/link";
import { useState } from "react";
import type { MadeView } from "./plan-view";
import BoardPicture from "./board-picture";
import type { IGORBoardProfile, Library } from "../../src/parts";

const primary = "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
const secondary = "flex min-h-12 w-full items-center justify-center rounded-lg border border-[#3a443f] px-5 text-base font-semibold text-[#ebe7db]";

export const BUILD_HREF = "/build/plan";
export const BENCH_HREF = "/bench/plan";

export function Result({ view, library, profile, onCopy, copied }: { view: MadeView; library: Library; profile: IGORBoardProfile; onCopy: () => void; copied: boolean }) {
  const [open, setOpen] = useState(false);
  if (view.kind === "empty") {
    return <p className="text-[16px] leading-snug text-[#9ba39c]">Add a part and IGOR draws your board here.</p>;
  }
  if (view.kind === "stuck") {
    return (
      <div className="grid gap-3" role="status">
        <div className="rounded-xl border-2 border-[#e5604d] bg-[#2a1714] p-3.5">
          <p className="text-[17px] leading-snug font-semibold text-[#ffd9d2]" data-testid="stuck-why">{view.why}</p>
          <p className="mt-2 text-[15px] leading-snug text-[#e9bfb7]">{view.change}</p>
        </div>
        <CopyButton onCopy={onCopy} copied={copied} disabled />
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <BoardPicture guide={view.build.guide} profile={profile} library={library} title="Your board, wired" />
      <p className="text-[17px] leading-snug font-semibold text-[#f6d48a]" data-testid="fix-line">{view.line}</p>
      {view.notes.map((n) => (
        <p key={n} className="rounded-lg border border-[#5a4a1c] bg-[#221f14] p-2.5 text-[15px] leading-snug text-[#f6d48a]">{n}</p>
      ))}
      <Link href={BUILD_HREF} className={primary}>Build it step by step</Link>
      <Link href={BENCH_HREF} className={secondary}>Open the workbench</Link>
      <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} className="rounded-lg border border-[#2a322e] bg-[#1b211e] px-3 py-2">
        <summary className="min-h-10 cursor-pointer text-[15px] font-semibold text-[#c9c5b9]">Show details</summary>
        <div className="grid gap-2 pb-2 text-[14px] leading-snug text-[#c9c5b9]">
          <p className="font-semibold text-[#ebe7db]">The parts</p>
          <ul className="list-disc pl-5">
            {view.made.plan.parts.map((p) => (
              <li key={p.ref}>{p.name ?? p.ref}{p.value === undefined ? "" : `, ${p.value}`}</li>
            ))}
          </ul>
          {view.details.length > 0 && (
            <>
              <p className="font-semibold text-[#ebe7db]">What IGOR changed</p>
              <ul className="list-disc pl-5">
                {view.details.map((d) => <li key={d}>{d}</li>)}
              </ul>
            </>
          )}
          <p className="font-semibold text-[#ebe7db]">The wires</p>
          <ul className="list-disc pl-5">
            {view.made.plan.connections.map((c) => <li key={`${c.from}>${c.to}`}>{c.from} to {c.to}</li>)}
          </ul>
        </div>
      </details>
      <CopyButton onCopy={onCopy} copied={copied} />
    </div>
  );
}

function CopyButton({ onCopy, copied, disabled }: { onCopy: () => void; copied: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onCopy} disabled={disabled} className="min-h-11 self-start rounded-lg border border-[#3a443f] px-4 text-[15px] font-semibold text-[#c9c5b9] disabled:opacity-40">
      {copied ? "Copied" : "Copy as IGOR Plan"}
    </button>
  );
}
