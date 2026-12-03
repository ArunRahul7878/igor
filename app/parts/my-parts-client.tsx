"use client";
/**
 * My_Parts_Page client view (/parts, spec own-parts Requirement 1.5, 7.4–7.8).
 * Lists saved Own_Cards with their Part_Block, Not_Checked_Note and Remove
 * button, shows any decode or session-only storage note, and hosts AddPartFlow
 * standalone without an Unknown_Entry.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import type { IGORPartCard } from "../../src/parts";
import { loadMyParts, removeOwnCard } from "../../src/ownparts";
import {
  baseContext,
  MY_PARTS_CHANGED_EVENT,
  notifyMyPartsChanged,
} from "../check/library";
import { AddPartFlow } from "./add-flow";
import { PartBlock } from "./part-block";

export default function MyPartsClient({ aiEnabled = false }: { aiEnabled?: boolean }) {
  const [storedCards, setStoredCards] = useState<IGORPartCard[]>([]);
  const [decodeNote, setDecodeNote] = useState<string | null>(null);
  const [sessionCards, setSessionCards] = useState<IGORPartCard[]>([]);
  const [sessionNote, setSessionNote] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const res = loadMyParts(baseContext.validator);
      setStoredCards(res.cards);
      setDecodeNote(res.note);
    };
    sync();
    window.addEventListener(MY_PARTS_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(MY_PARTS_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const visibleCards: IGORPartCard[] = (() => {
    const byId = new Map<string, IGORPartCard>();
    for (const c of storedCards) byId.set(c.id, c);
    for (const c of sessionCards) byId.set(c.id, c);
    return [...byId.values()];
  })();

  const handleRemove = (id: string) => {
    removeOwnCard(id, baseContext.validator);
    setSessionCards((prev) => prev.filter((c) => c.id !== id));
    notifyMyPartsChanged();
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pt-4 pb-12 sm:px-6">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <Link href="/" className="text-2xl font-bold tracking-tight text-[#ebe7db]">
            IGOR
          </Link>
          <span className="text-sm text-[#9ba39c]">My parts</span>
        </div>
        <nav className="flex items-center gap-4 text-[15px] text-[#9ba39c]">
          <Link href="/check" className="underline underline-offset-4 hover:text-[#ebe7db]">
            Check a plan
          </Link>
          <Link href="/make" className="underline underline-offset-4 hover:text-[#ebe7db]">
            Start from parts
          </Link>
        </nav>
      </header>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#ebe7db] sm:text-3xl">
          My parts
        </h1>
        <p className="mt-1 text-[15px] leading-snug text-[#a9b1aa]">
          Parts you added from your own photos. They stay in this browser only.
        </p>
      </div>

      {decodeNote !== null && (
        <p
          role="status"
          className="rounded-lg border border-[#f2b33d] bg-[#221f14] p-3 text-[14px] leading-snug text-[#f6d48a]"
          data-testid="decode-note"
        >
          {decodeNote}
        </p>
      )}

      {sessionNote !== null && (
        <p
          role="alert"
          className="rounded-lg border border-[#f2b33d] bg-[#221f14] p-3 text-[14px] leading-snug text-[#f6d48a]"
          data-testid="session-note"
        >
          {sessionNote}
        </p>
      )}

      <section aria-label="Saved parts" className="space-y-3">
        {visibleCards.length === 0 ? (
          <p className="rounded-xl border border-[#2a322e] bg-[#151a18] p-4 text-[15px] text-[#a9b1aa]">
            You have not saved any parts yet. Use the steps below to add one from your photos.
          </p>
        ) : (
          <ul className="space-y-3">
            {visibleCards.map((card) => (
              <li key={card.id} className="space-y-2">
                <PartBlock card={card} />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleRemove(card.id)}
                    aria-label={`Remove ${card.identity.name}`}
                    className="min-h-10 rounded-lg border border-[#5c302b] bg-[#231412] px-3.5 text-sm font-semibold text-[#ffd9d2] hover:border-[#e5604d]"
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AddPartFlow
        aiEnabled={aiEnabled}
        showExample
        onSaved={(card, storageNote) => {
          if (storageNote !== null) {
            setSessionNote(storageNote);
            setSessionCards((prev) => {
              const filtered = prev.filter((c) => c.id !== card.id);
              return [...filtered, card];
            });
          } else {
            setSessionNote(null);
          }
        }}
      />
    </main>
  );
}
