"use client";
/**
 * Part_Block (spec own-parts, Requirement 6 & 7.5):
 * Labelled visual block of an Own_Card showing its name, body colour, pin
 * labels in exact printed order, and the Not_Checked_Note. No <img>, no file
 * input; every card string renders strictly as text.
 */
import type { IGORPartCard } from "../../src/parts";
import { bodyColourOfCard } from "../../src/ownparts";

export const NOT_CHECKED_NOTE = "your part, not hand-checked";

export interface PartBlockProps {
  card: IGORPartCard;
  /** Optional explicit colour override (e.g. hex directly from sketch). */
  bodyColour?: string;
}

export function PartBlock({ card, bodyColour }: PartBlockProps) {
  const colour = bodyColour ?? bodyColourOfCard(card);

  return (
    <div
      className="rounded-xl border border-[#3a443f] bg-[#151a18] p-3 text-[#ebe7db]"
      data-testid={`part-block-${card.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            aria-hidden="true"
            className="inline-block h-4 w-4 shrink-0 rounded-sm border border-white/25"
            style={{ backgroundColor: colour }}
            data-testid="part-body-colour"
          />
          <span className="truncate text-[17px] font-bold text-[#ebe7db]">
            {card.identity.name}
          </span>
        </div>
        <span className="rounded-full border border-[#f2b33d]/60 bg-[#2b2412] px-2.5 py-0.5 text-xs font-semibold text-[#f6d48a]">
          {NOT_CHECKED_NOTE}
        </span>
      </div>

      <div
        className="mt-3 rounded-lg border border-white/20 px-3 py-3 text-white shadow-inner"
        style={{ backgroundColor: colour }}
      >
        <p className="text-xs font-medium text-white/80">
          Pins in printed order
        </p>
        <ol
          className="mt-2 flex flex-wrap gap-2"
          aria-label={`Pins of ${card.identity.name} in printed order`}
        >
          {card.pins.map((pin, idx) => (
            <li
              key={`${pin.id}-${idx}`}
              className="flex flex-col items-center rounded border border-white/30 bg-[#0b0d0e]/85 px-2.5 py-1.5"
            >
              <span className="font-mono text-[13px] font-bold text-[#f6d48a]">
                {pin.label}
              </span>
              <span className="mt-0.5 text-[11px] text-[#a9b1aa]">
                {idx + 1}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
