import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { behaviourOptions, makePlan, pickOf, undoOf } from "../../src/compose";
import type { Choices, RuleChoice, ShowChoice } from "../../src/compose";
import { planBuild } from "../../src/planner";
import { addBest, hasBehaviour, offerFor, staticOffer, unmeasured } from "../../app/make/verdict";
import { EMPTY } from "../../app/make/state";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: make, "it never offers something that fails later". For any parts the maker lets you add,
// and any behaviour it offers for them, `draftPlan` (through `makePlan`) gives a plan the rules accept
// after their fixes and the planner can set out; whatever the maker does not offer is marked, with a reason.
const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const board = real.boards[0].id;
const cards = [...real.library.partCards.values()].map((e) => e.card).sort((a, b) => (a.id < b.id ? -1 : 1));

const memo = new Map<string, string>();

/** The chain checked on its own, not through the maker's verdict: rules accept, planner sets out. "" means fine. */
function failure(choices: Choices): string {
  // Planning is slow; the numbers in a rule do not change the wiring, so they are not part of the key.
  const key = JSON.stringify({ ...choices, rules: choices.rules.map((r) => ({ ...r, op: "", value: 0 })) });
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  let out = "";
  const made = makePlan(choices, context, board);
  if (made === null) out = "no plan";
  else if (!made.ok) out = `draft: ${made.reason}`;
  else if (made.blockers.length > 0) out = `rules: ${made.blockers[0].message}`;
  else if (made.draft.unwired.some((u) => u.blocking)) out = "an unwired pin";
  else {
    const built = planBuild(made.plan, context);
    if (!built.ok) out = `planner: ${built.codes.join(",")}`;
  }
  memo.set(key, out);
  return out;
}

// Two taps at most, in card order: the sets that interact are pairs, and equal sets share their planning.
const arbTaps = fc.array(fc.nat(60), { minLength: 1, maxLength: 2 }).map((t) => t.map((n) => n % cards.length).sort((a, b) => a - b));

/** Builds a part set the way the page does: one tap per card, keeping only the taps the maker accepts. */
function tapAll(taps: number[]): { choices: Choices; log: string[] } {
  let choices = EMPTY;
  const log: string[] = [];
  for (const t of taps) {
    const card = cards[t % cards.length];
    const fixed = staticOffer(card, real.library);
    if (fixed !== null) {
      // Marked up front, with one sentence, and the tap changes nothing.
      expect(fixed.status).not.toBe("ok");
      if (fixed.status !== "ok") expect(fixed.why.length).toBeGreaterThan(10);
      continue;
    }
    const r = addBest(choices, card, context, board);
    if (r.ok) {
      choices = r.next;
      log.push(card.id);
    } else {
      // Refused, with one sentence; the tile says the same.
      expect(r.why.length).toBeGreaterThan(10);
      const offer = offerFor(card, choices, context, board);
      expect(offer.status).toBe("refused");
    }
  }
  return { choices, log };
}

describe("make: what the maker offers never fails later", () => {
  it("every part it lets you add gives a plan the rules accept and the planner can set out; every other is marked with a reason", () => {
    fc.assert(
      fc.property(arbTaps, (taps) => {
        const { choices } = tapAll(taps);
        for (const p of choices.parts) {
          const card = real.library.partCards.get(p.part)?.card;
          expect(card).toBeDefined();
          if (card === undefined) continue;
          // Offered parts say what they sense or do, and are never ones whose footprint is unmeasured.
          expect(hasBehaviour(card, real.library)).toBe(true);
          expect(unmeasured(card, p.variant)).toBe(false);
        }
        if (choices.parts.length > 0) expect(failure(choices)).toBe("");
      }),
      fcParams(),
    );
  }, 60000);

  it("any rule or display line the maker offers for those parts still gives an accepted, set-out plan", () => {
    const arbRule = fc.record({ reading: fc.nat(30), action: fc.nat(30), op: fc.nat(5), frac: fc.double({ min: 0, max: 1, noNaN: true }), undo: fc.boolean() });
    fc.assert(
      fc.property(arbTaps, fc.array(arbRule, { maxLength: 1 }), fc.boolean(), (taps, seeds, show) => {
        const { choices } = tapAll(taps);
        if (choices.parts.length === 0) return;
        const opts = behaviourOptions(choices.parts, real.library);
        const rules: RuleChoice[] = [];
        seeds.forEach((s, i) => {
          if (opts.readings.length === 0 || opts.actions.length === 0) return;
          const r = opts.readings[s.reading % opts.readings.length];
          const a = opts.actions[s.action % opts.actions.length];
          const lo = r.min ?? 0;
          const hi = r.max ?? 100;
          const undo = s.undo ? undoOf(a, opts.actions) : null;
          rules.push({
            id: `r${String(i + 1)}`,
            ref: r.ref,
            reading: r.reading,
            op: (["lt", "le", "gt", "ge", "eq", "ne"] as const)[s.op % 6],
            value: r.kind === "bool" ? (s.frac < 0.5 ? 0 : 1) : [lo, (lo + hi) / 2, hi][Math.floor(s.frac * 2.999)],
            then: [pickOf(a)],
            ...(undo === null ? {} : { otherwise: [pickOf(undo)] }),
          });
        });
        const shows: ShowChoice[] = [];
        if (show && opts.displays.length > 0 && opts.readings.length > 0) shows.push({ id: "s1", target: opts.displays[0].ref, readings: opts.readings.slice(0, 3).map((r) => ({ ref: r.ref, reading: r.reading })) });
        // The first accepted plan had a starting rule; with the person's own rules in place of it the plan must still pass.
        expect(failure({ ...choices, rules, shows })).toBe("");
      }),
      fcParams(),
    );
  }, 60000);
});
