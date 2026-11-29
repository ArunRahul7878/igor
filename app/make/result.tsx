"use client";
/**
 * The end of the one screen: what IGOR adds, in plain words, and the one button. The sentence for
 * anything the rules refuse sits on the part that causes it (see `YourParts`); here is only the short pointer.
 */
import Link from "next/link";
import type { MadeView } from "./plan-view";

export const BUILD_HREF = "/build/plan";
export const BENCH_HREF = "/bench/plan";
export const SHEETS_HREF = "/sheets/plan";

const primary = "flex min-h-14 w-full items-center justify-center rounded-xl bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
const secondary = "flex min-h-11 w-full items-center justify-center rounded-xl border border-[#3a443f] px-4 text-[15px] font-semibold text-[#ebe7db] hover:border-[#555e66]";
const off = "flex min-h-14 w-full items-center justify-center rounded-xl border-2 border-[#3a443f] px-5 text-lg font-bold text-[#7d867f]";

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "IGOR adds" and the list of parts the rules put in, each one a short line. */
export function Adds({ view }: { view: MadeView }) {
  if (view.kind !== "ready") return null;
  const { made } = view;
  return (
    <section aria-label="What IGOR adds" className="rounded-xl border border-[#2a322e] bg-[#161b19] p-3">
      {made.added.length === 0 ? (
        <p className="text-[16px] leading-snug text-[#c9c5b9]" data-testid="fix-line">IGOR adds nothing: this is safe as it is.</p>
      ) : (
        <>
          <p className="text-[15px] font-bold text-[#f2b33d]" data-testid="fix-line">IGOR adds:</p>
          <ul className="mt-1 grid gap-0.5 text-[16px] leading-snug text-[#ebe7db]">
            {made.added.map((a) => (
              <li key={a.ref}>{cap(a.text)}{a.fromStock ? ", from your drawer" : ""}</li>
            ))}
          </ul>
        </>
      )}
      {view.notes.map((n) => (
        <p key={n} className="mt-2 rounded-lg border border-[#5a4a1c] bg-[#221f14] p-2 text-[14px] leading-snug text-[#f6d48a]">{n}</p>
      ))}
    </section>
  );
}

export function BuildBar({ view, empty, hint, onCopy, copied }: { view: MadeView; empty: boolean; hint: string; onCopy: () => void; copied: boolean }) {
  const ready = view.kind === "ready";
  return (
    <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[#2a322e] bg-[#0f1311]/95 px-4 pt-2 pb-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:px-0">
      <div className="mx-auto grid max-w-6xl gap-1.5">
        {ready ? (
          <>
            <Link href={SHEETS_HREF} className={primary}>Get the wiring sheets</Link>
            <Link href={BENCH_HREF} className={secondary}>Build it on screen</Link>
          </>
        ) : (
          <span role="link" aria-disabled="true" className={off}>Get the wiring sheets</span>
        )}
        <p className="text-center text-[13px] text-[#9ba39c]">
          {empty ? "Add a part to start." : ready ? (
            <>
              Printable wiring sheets. <Link href={BUILD_HREF} className="underline underline-offset-2">Step pages instead</Link>
              {" · "}
              <button type="button" onClick={onCopy} className="underline underline-offset-2">{copied ? "Copied" : "Copy plan"}</button>
            </>
          ) : hint}
        </p>
      </div>
    </div>
  );
}
