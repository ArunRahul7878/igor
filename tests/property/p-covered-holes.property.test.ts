import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Hole, IGORPlan, Placement, Wire } from "../../src/parts";
import { buildWires, footprintOf, gridOf, groupModules, placeAll, planBuild, requireFootprint } from "../../src/planner";
import type { Footprint } from "../../src/planner";
import { acceptFixes, checkPlan, resolvePlan } from "../../src/rules";
import type { ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { examplePlan } from "./helpers/example-plans";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner (guide-quality work), covered holes
/**
 * A part's body sits over holes (`covers` on the card's footprint). Nothing
 * else goes in them: no pin of another part or of the board, no wire end, no
 * second body.
 *
 * Oracle: the covered holes are worked out here straight from the card data
 * (the footprint of the part's variant, read with `footprintOf`, and the hole of
 * the anchor pin in the placement), with row letters written out by hand, not
 * with the planner's layout code. The placement's own `covers` must match them.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

/** Rows of a half counted from the centre gap, written out. */
const FROM_GAP = { t: ["e", "d", "c", "b", "a"], b: ["f", "g", "h", "i", "j"] } as const;

function key(h: Hole): string {
  return "rail" in h ? `${h.breadboard}.${h.rail}${h.index}` : `${h.breadboard}.${h.row}${h.column}`;
}

/** Covered hole keys of one placement, from its card. */
function expectedCovers(p: Placement, resolved: ResolvedPlan): string[] {
  if (p.ref === null || p.kind !== "footprint") return [];
  const part = resolved.parts.find((x) => x.ref === p.ref);
  if (part?.card === null || part === undefined) return [];
  const fp: Footprint | null = footprintOf(part.card, part.variantId);
  if (fp === null || fp.covers === undefined) return [];
  const anchor = p.holes.find((h) => h.pin_id === fp.anchor_pin)?.hole;
  if (anchor === undefined || "rail" in anchor) throw new Error(`${p.ref}: anchor pin has no main hole`);
  const other = anchor.half === "t" ? "b" : "t";
  const own = new Set(p.holes.map((h) => key(h.hole)));
  const out = new Set<string>();
  for (const box of fp.covers) {
    for (let c = anchor.column + box.d_column_min; c <= anchor.column + box.d_column_max; c++) {
      for (const row of FROM_GAP[anchor.half].slice(0, box.rows_same)) out.add(`${p.breadboard}.${row}${c}`);
      for (const row of FROM_GAP[other].slice(0, box.rows_other)) out.add(`${p.breadboard}.${row}${c}`);
    }
  }
  return [...out].filter((k) => !own.has(k)).sort();
}

function checkCovered(placements: readonly Placement[], wires: readonly Wire[], resolved: ResolvedPlan, title: string): number {
  const coveredBy = new Map<string, string>();
  for (const p of placements) {
    const want = expectedCovers(p, resolved);
    const got = (p.covers ?? []).map(key).sort();
    expect(got, `${title}: covers of ${p.ref ?? "board"}`).toEqual(want);
    for (const k of want) {
      expect(coveredBy.has(k), `${title}: ${k} is under ${coveredBy.get(k)} and ${p.ref}`).toBe(false);
      coveredBy.set(k, p.ref ?? "board");
    }
  }
  for (const p of placements) {
    for (const h of p.holes) {
      const k = key(h.hole);
      expect(coveredBy.has(k), `${title}: ${p.ref ?? "board"}.${h.pin_id} is in ${k}, under ${coveredBy.get(k)}`).toBe(false);
    }
  }
  for (const w of wires) {
    for (const end of [w.from, w.to]) {
      const k = key(end);
      expect(coveredBy.has(k), `${title}: an end of ${w.id} is in ${k}, under ${coveredBy.get(k)}`).toBe(false);
    }
  }
  return coveredBy.size;
}

function buildable(generated: IGORPlan): IGORPlan | null {
  if (checkPlan(generated, context).buildable) return generated;
  const accepted = acceptFixes(generated, context);
  return accepted.result.buildable ? accepted.plan : null;
}

describe("covered holes: no pin, wire end or second body under a part's body", () => {
  it("the six example builds", () => {
    let covered = 0;
    for (const stem of ["blink-button", "plant-alarm", "dual-mpu6050", "ultrasonic-distance", "ultrasonic-no-divider", "weather-station"]) {
      let plan = structuredClone(examplePlan(stem));
      for (const p of plan.parts) {
        const card = real.library.partCards.get(p.part)?.card;
        if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
      }
      plan = buildable(plan) ?? plan;
      const r = planBuild(plan, context);
      expect(r.ok, `${stem}: ${r.ok ? "" : r.codes.join(", ")}`).toBe(true);
      if (!r.ok) continue;
      const resolved = resolvePlan(plan, real.library).resolved;
      if (resolved === null) throw new Error(stem);
      covered += checkCovered(r.guide.placements, r.guide.wires, resolved, stem);
    }
    // The resistors, buttons and breakouts of these builds do cover holes.
    expect(covered).toBeGreaterThan(0);
  }, 60000);

  it("generated plans, laid out and wired", () => {
    let laidOut = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        const plan = buildable(generated);
        if (plan === null) return;
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const footprints = new Map<string, Footprint | null>();
        for (const p of resolved.parts) {
          const r = requireFootprint(p);
          if ("blocker" in r) return;
          footprints.set(p.ref, r.footprint);
        }
        const grid = gridOf(resolved.board);
        const modules = groupModules(resolved);
        const layout = placeAll(resolved, grid, footprints, modules);
        if ("blocker" in layout) return;
        const wired = buildWires(resolved, layout, grid, modules);
        if ("blocker" in wired) return;
        laidOut++;
        checkCovered(layout.placements, wired.wires, resolved, plan.title);
      }),
      fcParams(),
    );
    expect(laidOut).toBeGreaterThan(0);
  }, 60000);
});
