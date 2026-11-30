// Feature: own-parts, Property 8: An Own_Card never has fewer gates than the same card verified
// **Validates: Requirements 10.5**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch, mapSketchToCard, mergeLibrary } from "../../src/ownparts";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { planBuild } from "../../src/planner";
import { acceptFixes, checkPlan } from "../../src/rules";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

/**
 * Reuses the P12 gate-monotonicity oracle from
 * `tests/property/p12-gate-count-monotonic.property.test.ts` with Own_Cards
 * produced by `mapSketchToCard` as the input population.
 */
const real = loadRealLibrary();
const baseIds = new Set(real.library.partCards.keys());

function withVerifiedCard(base: Library, ownCard: IGORPartCard): Library {
  const verifiedCopy = structuredClone(ownCard);
  verifiedCopy.trust = {
    ...verifiedCopy.trust,
    level: "verified",
    verified: true,
    verified_by: "In-memory test oracle",
    verified_on: "2026-11-30",
    hand_checks: verifiedCopy.trust.hand_checks.map((h) => ({
      ...h,
      done: true,
      result: "ok",
    })),
  };
  const partCards = new Map(base.partCards);
  partCards.set(verifiedCopy.id, { fileName: `${verifiedCopy.id}.json`, card: verifiedCopy });
  return { ...base, partCards };
}

function buildPlanForOwnCard(card: IGORPartCard): IGORPlan {
  const powerPin = card.pins.find((p) => p.role === "power")!;
  const groundPin = card.pins.find((p) => p.role === "ground")!;
  const supply = card.electrical.supply;
  const rail = supply !== null && supply.min_v <= 3.3 && supply.max_v >= 3.3 ? "3V3" : "VIN";

  const connections: IGORPlan["connections"] = [
    { from: `U1.${powerPin.id}`, to: `board.${rail}` },
    { from: `U1.${groundPin.id}`, to: "board.GND" },
  ];

  const sda = card.pins.find((p) => p.role === "i2c-sda");
  const scl = card.pins.find((p) => p.role === "i2c-scl");
  if (sda !== undefined && scl !== undefined) {
    connections.push({ from: `U1.${sda.id}`, to: "board.D21" });
    connections.push({ from: `U1.${scl.id}`, to: "board.D22" });
  } else {
    const dig = card.pins.find((p) => p.role === "digital-out" || p.role === "digital-in");
    const ana = card.pins.find((p) => p.role === "analog-out");
    if (dig !== undefined) {
      connections.push({ from: `U1.${dig.id}`, to: "board.D27" });
    } else if (ana !== undefined) {
      connections.push({ from: `U1.${ana.id}`, to: "board.D34" });
    }
  }

  return {
    igor_plan: "1.0",
    title: `Own part ${card.id}`,
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [{ ref: "U1", part: card.id }],
    connections,
  };
}

function buildablePlanFor(plan: IGORPlan, library: Library): IGORPlan | null {
  const context = { library, validator: real.validator };
  if (checkPlan(plan, context).buildable) return plan;
  const accepted = acceptFixes(plan, context);
  return accepted.result.buildable ? accepted.plan : null;
}

function guideGateIds(plan: IGORPlan, library: Library): Set<string> | null {
  const context = { library, validator: real.validator };
  const built = planBuild(plan, context);
  return built.ok ? new Set(built.guide.gates.map((g) => g.id)) : null;
}

describe("Property 8 (O8): An Own_Card never has fewer gates than the same card verified", () => {
  it(
    "holds for checkPlan and planBuild across generated Own_Cards (P12 oracle)",
    { timeout: 60000 },
    () => {
      let comparedGuides = 0;
      fc.assert(
        fc.property(arbPartSketch(), (sketch) => {
          // Ensure the part runs cleanly on 3.3 V or 5 V USB rails so plans build.
          const boundedSketch = {
            ...sketch,
            supply: { min_v: 3.0, max_v: Math.max(3.6, Math.min(12, sketch.supply?.max_v ?? 5)) },
            current_ma: sketch.current_ma === null ? 20 : Math.min(sketch.current_ma, 100),
          };
          const checked = checkSketch(boundedSketch, real.validator);
          if (!checked.ok) return;

          const ownCard = mapSketchToCard({
            sketch: checked.sketch,
            draftedOn: "2026-11-30",
            takenIds: baseIds,
          });
          const rawPlan = buildPlanForOwnCard(ownCard);

          const ownLib = mergeLibrary(real.library, [ownCard], real.validator);
          const verifiedLib = withVerifiedCard(real.library, ownCard);

          // Compare on the exact same plan (verified-buildable plan P).
          const samePlan = buildablePlanFor(rawPlan, verifiedLib);
          if (samePlan === null) return;

          // Rule-level gate monotonicity on the exact same plan.
          const ownCheckGates = new Set(
            checkPlan(samePlan, { library: ownLib, validator: real.validator }).gates.map((g) => g.id),
          );
          const verifiedCheckGates = new Set(
            checkPlan(samePlan, { library: verifiedLib, validator: real.validator }).gates.map((g) => g.id),
          );
          expect(ownCheckGates.size).toBeGreaterThanOrEqual(verifiedCheckGates.size);
          expect([...verifiedCheckGates].filter((id) => !ownCheckGates.has(id))).toEqual([]);

          // Planner-level gate monotonicity (P12 oracle) on the same plan
          // (allowing extra fixes if the imported card is stricter than verified).
          const verifiedGuideGates = guideGateIds(samePlan, verifiedLib);
          if (verifiedGuideGates === null) return;
          const ownPlan = buildablePlanFor(samePlan, ownLib);
          if (ownPlan === null) return;
          const ownGuideGates = guideGateIds(ownPlan, ownLib);
          if (ownGuideGates === null) return;
          comparedGuides += 1;
          expect(ownGuideGates.size).toBeGreaterThanOrEqual(verifiedGuideGates.size);
          expect([...verifiedGuideGates].filter((id) => !ownGuideGates.has(id))).toEqual([]);
        }),
        fcParams(),
      );
      expect(comparedGuides).toBeGreaterThan(0);
    },
  );
});
