"use client";
/** Move 1: "What do you have?" A shelf of part tiles drawn from the cards, and "which one looks like yours?" as a picture choice. */
import Link from "next/link";
import { useState } from "react";
import { partNames, valueWords } from "../../src/compose";
import type { Choices, StockChoice } from "../../src/compose";
import type { IGORPartCard, Library } from "../../src/parts";
import PartPicture from "./part-picture";
import { isHelper, lastOf, shelfCards, spareCards, toggleStock } from "./state";
import type { Offer } from "./verdict";

const shortName = (c: IGORPartCard): string => c.identity.short_name ?? c.identity.name;

const TAGS: Record<Exclude<Offer["status"], "ok">, string> = {
  measure: "not ready: needs measuring",
  alone: "works with another part",
  "needs-ai": "needs a plan from your AI",
  refused: "can't add: tap to see why",
};

export function Shelf({ library, board, choices, offers, onAdd, onRemoveOne }: { library: Library; board: string; choices: Choices; offers: Map<string, Offer>; onAdd: (part: string) => void; onRemoveOne: (ref: string) => void }) {
  const cards = shelfCards(library);
  const ownCards = cards.filter((c) => c.trust.origin === "user-import");
  const builtInCards = cards.filter((c) => c.trust.origin !== "user-import");

  const renderTile = (card: IGORPartCard) => {
    const count = choices.parts.filter((p) => p.part === card.id).length;
    const last = lastOf(choices, card.id);
    const offer = offers.get(card.id);
    const blocked = offer !== undefined && offer.status !== "ok";
    return (
      <li key={card.id} className="relative">
        <button
          type="button"
          onClick={() => onAdd(card.id)}
          aria-label={count === 0 ? `Add ${shortName(card)}` : `Add another ${shortName(card)}`}
          aria-disabled={blocked || undefined}
          className={`flex min-h-[7.5rem] w-full flex-col items-stretch gap-0.5 rounded-xl border-2 p-1.5 text-left transition-colors ${count > 0 ? "border-[#f2b33d] bg-[#221f14]" : "border-[#2a322e] bg-[#1b211e]"} ${blocked ? "opacity-60" : ""}`}
        >
          <PartPicture library={library} board={board} part={card.id} variant={card.variants?.find((v) => v.default === true)?.id ?? card.variants?.[0]?.id} label={`${shortName(card)}, drawn from its card`} />
          <span className="px-0.5 text-[14px] leading-tight font-semibold text-[#ebe7db]">{shortName(card)}</span>
          {blocked && (
            <span
              className={`px-0.5 text-[12px] leading-tight ${offer.status === "needs-ai" ? "text-[#c9c5b9]" : "text-[#f0a090]"}`}
              data-testid={`tag-${card.id}`}
            >
              {TAGS[offer.status as Exclude<Offer["status"], "ok">]}
            </span>
          )}
        </button>
        {count > 0 && last !== undefined && (
          <div className="absolute top-1 right-1 flex items-center gap-0.5">
            <span className="rounded-full bg-[#f2b33d] px-2 py-0.5 text-[13px] font-bold text-[#1a1405]" aria-label={`${String(count)} added`}>x{count}</span>
            <button type="button" onClick={() => onRemoveOne(last.ref)} aria-label={`Take away one ${shortName(card)}`} className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0b0d0e]/85 text-lg font-bold text-[#ebe7db]">
              −
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div data-testid="shelf-own-parts">
        <h2 className="text-sm font-bold tracking-wide text-[#f2b33d] uppercase">Your parts</h2>
        <ul className="mt-2 grid grid-cols-3 gap-2 lg:grid-cols-4" aria-label="Your saved parts">
          {ownCards.map(renderTile)}
          <li>
            <Link
              href="/parts"
              className="flex min-h-[7.5rem] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[#4a554f] bg-[#151a18] p-2 text-center text-[14px] font-semibold text-[#f2b33d] transition-colors hover:border-[#f2b33d] hover:bg-[#1f2421]"
            >
              <span className="text-2xl leading-none" aria-hidden="true">+</span>
              <span>Add a part</span>
            </Link>
          </li>
        </ul>
      </div>

      <div data-testid="shelf-builtin-parts">
        <h2 className="text-sm font-bold tracking-wide text-[#9ba39c] uppercase">IGOR&apos;s parts</h2>
        <ul className="mt-2 grid grid-cols-3 gap-2 lg:grid-cols-4" aria-label="IGOR's parts">
          {builtInCards.map(renderTile)}
        </ul>
      </div>
    </div>
  );
}

/** "Which one looks like yours?" as short choices: the version's name, the card's words for telling them apart, and why one cannot be used. */
export function VariantChoice({ library, choices, partRef, offers, onPick }: { library: Library; choices: Choices; partRef: string; offers: Map<string, { ok: true } | { ok: false; why: string }>; onPick: (variant: string) => void }) {
  const part = choices.parts.find((p) => p.ref === partRef);
  const card = part === undefined ? undefined : library.partCards.get(part.part)?.card;
  if (part === undefined || card === undefined) return null;
  const names = partNames(choices.parts, library);
  const name = names.get(part.ref) ?? shortName(card);
  return (
    <fieldset className="mt-2 rounded-lg border border-[#3a443f] bg-[#151a18] p-2">
      <legend className="px-1.5 text-[15px] font-semibold text-[#f2b33d]">Which {name} looks like yours?</legend>
      <div className="grid gap-1.5">
        {(card.variants ?? []).map((v) => {
          const picked = part.variant === v.id;
          const offer = offers.get(v.id);
          const no = offer !== undefined && !offer.ok;
          return (
            <label key={v.id} className={`block rounded-lg border-2 px-2.5 py-1.5 ${no ? "opacity-60" : "cursor-pointer"} ${picked ? "border-[#f2b33d] bg-[#221f14]" : "border-[#2a322e] bg-[#1b211e]"}`}>
              <input type="radio" name={`variant-${part.ref}`} value={v.id} checked={picked} disabled={no} onChange={() => onPick(v.id)} className="sr-only" />
              <span className="block text-[15px] font-semibold text-[#ebe7db]">{v.name}</span>
              <span className="block text-[13px] leading-snug text-[#c9c5b9]">{v.how_to_tell}</span>
              {no && <span className="mt-0.5 block text-[13px] leading-snug text-[#f0a090]">Cannot use this one: {offer.why}</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Your parts: one row each, with the version you said and a way to change it. The part the rules refuse says why on its own row. */
export function YourParts({ library, choices, openRef, versions, culprit, why, onOpen, onPick, onRemove }: { library: Library; choices: Choices; openRef: string | null; versions: Map<string, { ok: true } | { ok: false; why: string }>; culprit: string | null; why: string | null; onOpen: (ref: string | null) => void; onPick: (ref: string, variant: string) => void; onRemove: (ref: string) => void }) {
  const names = partNames(choices.parts, library);
  if (choices.parts.length === 0) return null;
  return (
    <ul className="grid gap-1.5" aria-label="Your parts">
      {choices.parts.map((p) => {
        const card = library.partCards.get(p.part)?.card;
        if (card === undefined) return null;
        const list = card.variants ?? [];
        const chosen = list.find((v) => v.id === p.variant);
        const ask = list.length > 1 && openRef === p.ref;
        const bad = culprit === p.ref && why !== null;
        return (
          <li key={p.ref} className={`rounded-lg border p-2 ${bad ? "border-[#e5604d] bg-[#2a1714]" : "border-[#2a322e] bg-[#1b211e]"}`}>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-[16px] leading-tight font-semibold text-[#ebe7db]">
                {names.get(p.ref)}
                {chosen !== undefined && list.length > 1 && <span className="ml-1.5 text-[14px] font-normal text-[#9ba39c]">{chosen.name}</span>}
              </span>
              {list.length > 1 && (
                <button type="button" aria-expanded={ask} onClick={() => onOpen(ask ? null : p.ref)} className="min-h-10 rounded-md border border-[#3a443f] px-3 text-[14px] font-semibold text-[#c9c5b9]">
                  {ask ? "Done" : "Which one?"}
                </button>
              )}
              <button type="button" onClick={() => onRemove(p.ref)} aria-label={`Remove ${names.get(p.ref) ?? p.ref}`} className="flex h-10 w-10 items-center justify-center rounded-md border border-[#3a443f] text-lg text-[#c9c5b9]">
                ×
              </button>
            </div>
            {bad && <p className="mt-1 text-[15px] leading-snug text-[#ffd9d2]" data-testid="stuck-why">{why}</p>}
            {ask && <VariantChoice library={library} choices={choices} partRef={p.ref} offers={versions} onPick={(v) => onPick(p.ref, v)} />}
          </li>
        );
      })}
    </ul>
  );
}

const PRESET_OHMS = ["100R", "220R", "330R", "470R", "1k", "2k2", "4k7", "10k"];

/** Spare parts: "I only have a 330 Ω resistor". IGOR tries them in place of the parts it would add. */
export function Spares({ library, choices, onChange }: { library: Library; choices: Choices; onChange: (c: Choices) => void }) {
  const [other, setOther] = useState("");
  const resistor = spareCards(library).find((c) => (c.interface as { passive_kind?: string }).passive_kind === "resistor");
  const capacitor = spareCards(library).find((c) => (c.interface as { passive_kind?: string }).passive_kind === "capacitor");
  const has = (s: StockChoice): boolean => choices.stock.some((x) => x.part === s.part && x.variant === s.variant && x.value === s.value);
  const extra = choices.stock.filter((s) => s.part === resistor?.id && s.value !== undefined && !PRESET_OHMS.includes(s.value)).map((s) => s.value as string);
  const chip = (on: boolean) => `min-h-11 rounded-full border-2 px-3.5 text-[15px] font-semibold ${on ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]" : "border-[#3a443f] text-[#c9c5b9]"}`;
  return (
    <div className="grid gap-3">
      {resistor !== undefined && (
        <div>
          <p className="text-[15px] font-semibold text-[#ebe7db]">Resistors you have</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {[...PRESET_OHMS, ...extra].map((v) => {
              const s: StockChoice = { part: resistor.id, value: v };
              return (
                <button key={v} type="button" aria-pressed={has(s)} onClick={() => onChange(toggleStock(choices, s))} className={chip(has(s))}>
                  {valueWords(v)}
                </button>
              );
            })}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const text = other.trim();
              if (valueWords(text) === text) return;
              if (!has({ part: resistor.id, value: text })) onChange(toggleStock(choices, { part: resistor.id, value: text }));
              setOther("");
            }}
          >
            <label htmlFor="other-ohms" className="sr-only">Another resistor value</label>
            <input id="other-ohms" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Another value, such as 680R" className="min-h-11 min-w-0 flex-1 rounded-md border border-[#2a3033] bg-[#0b0d0e] px-3 text-[15px] text-[#ebe7db]" />
            <button type="submit" className="min-h-11 rounded-md border border-[#3a443f] px-3 text-[15px] font-semibold text-[#c9c5b9]">Add</button>
          </form>
        </div>
      )}
      {capacitor !== undefined && (capacitor.variants ?? []).length > 0 && (
        <div>
          <p className="text-[15px] font-semibold text-[#ebe7db]">Capacitors you have</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {(capacitor.variants ?? []).map((v) => {
              const s: StockChoice = { part: capacitor.id, variant: v.id };
              return (
                <button key={v.id} type="button" aria-pressed={has(s)} onClick={() => onChange(toggleStock(choices, s))} className={chip(has(s))}>
                  {v.name.replace(/ \(.*\)$/, "")}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <p className="text-[14px] text-[#9ba39c]">IGOR uses yours where the rules allow it, and says so where they do not.</p>
    </div>
  );
}

export { isHelper };
