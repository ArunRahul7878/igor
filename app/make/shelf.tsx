"use client";
/** Move 1: "What do you have?" A shelf of part tiles drawn from the cards, and "which one looks like yours?" as a picture choice. */
import { useState } from "react";
import { partNames, valueWords } from "../../src/compose";
import type { Choices, StockChoice } from "../../src/compose";
import type { IGORPartCard, Library } from "../../src/parts";
import PartPicture from "./part-picture";
import { isHelper, lastOf, shelfCards, spareCards, toggleStock } from "./state";

const shortName = (c: IGORPartCard): string => c.identity.short_name ?? c.identity.name;

export function Shelf({ library, board, choices, onAdd, onRemoveOne }: { library: Library; board: string; choices: Choices; onAdd: (part: string) => void; onRemoveOne: (ref: string) => void }) {
  const cards = shelfCards(library);
  return (
    <ul className="grid grid-cols-3 gap-2 lg:grid-cols-4" aria-label="Parts you can add">
      {cards.map((card) => {
        const count = choices.parts.filter((p) => p.part === card.id).length;
        const last = lastOf(choices, card.id);
        return (
          <li key={card.id} className="relative">
            <button
              type="button"
              onClick={() => onAdd(card.id)}
              aria-label={count === 0 ? `Add ${shortName(card)}` : `Add another ${shortName(card)}`}
              className={`flex min-h-[6.5rem] w-full flex-col items-stretch gap-0.5 rounded-xl border-2 p-1 text-left transition-colors ${count > 0 ? "border-[#f2b33d] bg-[#221f14]" : "border-[#2a322e] bg-[#1b211e]"}`}
            >
              <PartPicture library={library} board={board} part={card.id} variant={card.variants?.find((v) => v.default === true)?.id ?? card.variants?.[0]?.id} label={`${shortName(card)}, drawn from its card`} />
              <span className="px-0.5 text-[14px] leading-tight font-semibold text-[#ebe7db]">{shortName(card)}</span>
            </button>
            {count > 0 && last !== undefined && (
              <div className="absolute top-1 right-1 flex items-center gap-0.5">
                <span className="rounded-full bg-[#f2b33d] px-2 py-0.5 text-[13px] font-bold text-[#1a1405]" aria-label={`${String(count)} added`}>×{count}</span>
                <button type="button" onClick={() => onRemoveOne(last.ref)} aria-label={`Take away one ${shortName(card)}`} className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0b0d0e]/85 text-lg font-bold text-[#ebe7db]">
                  −
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "Which one looks like yours?" with each version drawn, and the card's own words for telling them apart. */
export function VariantChoice({ library, board, choices, partRef, onPick }: { library: Library; board: string; choices: Choices; partRef: string; onPick: (variant: string) => void }) {
  const part = choices.parts.find((p) => p.ref === partRef);
  const card = part === undefined ? undefined : library.partCards.get(part.part)?.card;
  if (part === undefined || card === undefined) return null;
  const names = partNames(choices.parts, library);
  const name = names.get(part.ref) ?? shortName(card);
  return (
    <fieldset className="mt-2 rounded-lg border border-[#3a443f] bg-[#151a18] p-2.5">
      <legend className="px-1.5 text-[15px] font-semibold text-[#f2b33d]">Which {name} looks like yours?</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {(card.variants ?? []).map((v) => {
          const picked = part.variant === v.id;
          return (
            <label key={v.id} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border-2 p-2 ${picked ? "border-[#f2b33d] bg-[#221f14]" : "border-[#2a322e] bg-[#1b211e]"}`}>
              <input type="radio" name={`variant-${part.ref}`} value={v.id} checked={picked} onChange={() => onPick(v.id)} className="sr-only" />
              <span className="w-24 shrink-0">
                <PartPicture library={library} board={board} part={card.id} variant={v.id} label={`${v.name}, drawn`} />
              </span>
              <span className="min-w-0 text-[14px] leading-snug text-[#c9c5b9]">
                <span className="block text-[15px] font-semibold text-[#ebe7db]">{v.name}</span>
                {v.how_to_tell}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Your parts: one row each, with the version you said and a way to change it. */
export function YourParts({ library, board, choices, openRef, onOpen, onPick, onRemove }: { library: Library; board: string; choices: Choices; openRef: string | null; onOpen: (ref: string | null) => void; onPick: (ref: string, variant: string) => void; onRemove: (ref: string) => void }) {
  const names = partNames(choices.parts, library);
  if (choices.parts.length === 0) return <p className="text-[15px] text-[#9ba39c]">Tap a part above to add it.</p>;
  return (
    <ul className="grid gap-2" aria-label="Your parts">
      {choices.parts.map((p) => {
        const card = library.partCards.get(p.part)?.card;
        if (card === undefined) return null;
        const versions = card.variants ?? [];
        const chosen = versions.find((v) => v.id === p.variant);
        const ask = versions.length > 1 && (p.variant === undefined || openRef === p.ref);
        return (
          <li key={p.ref} className="rounded-lg border border-[#2a322e] bg-[#1b211e] p-2.5">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold text-[#ebe7db]">{names.get(p.ref)}</span>
                {versions.length > 1 && (
                  <span className="block truncate text-[14px] text-[#9ba39c]">{chosen === undefined ? "Which one is yours?" : chosen.name}</span>
                )}
              </span>
              {versions.length > 1 && !ask && (
                <button type="button" onClick={() => onOpen(p.ref)} className="min-h-10 rounded-md border border-[#3a443f] px-3 text-[14px] font-semibold text-[#c9c5b9]">
                  Change
                </button>
              )}
              <button type="button" onClick={() => onRemove(p.ref)} aria-label={`Remove ${names.get(p.ref) ?? p.ref}`} className="flex h-10 w-10 items-center justify-center rounded-md border border-[#3a443f] text-lg text-[#c9c5b9]">
                ×
              </button>
            </div>
            {ask && (
              <VariantChoice library={library} board={board} choices={choices} partRef={p.ref} onPick={(v) => onPick(p.ref, v)} />
            )}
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
