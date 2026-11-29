import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { buildLink, sameCircuit } from "./build-link";
import { BLINK_BUTTON_GUIDE } from "./fixtures/blink-button-guide";
import { planVerdict } from "./plan-verdict";
import { starterCards } from "./starter-cards";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

describe("buildLink", () => {
  it("sends the fixed Blink + button plan to the guided build", () => {
    const v = planVerdict(EXAMPLES.find((e) => e.id === "blink-button")!.plan as IGORPlan, context);
    expect(sameCircuit(v.plan, BLINK_BUTTON_GUIDE.plan)).toBe(true);
    expect(buildLink(v.plan)).toEqual({ ready: true, href: "/build/preview", guideId: BLINK_BUTTON_GUIDE.id, handOver: false });
  });

  it("has no guided build yet for any other example", () => {
    for (const ex of EXAMPLES.filter((e) => e.id !== "blink-button")) {
      expect(buildLink(planVerdict(ex.plan as IGORPlan, context).plan).ready, ex.id).toBe(false);
    }
  });

  it("starts working for every plan once a guideFor is given (the planner seam)", () => {
    const any = (p: IGORPlan) => ({ ...BLINK_BUTTON_GUIDE, id: `planned-${p.title}`, plan: p, provenance: "planner" as const });
    const plant = EXAMPLES.find((e) => e.id === "plant-alarm")!.plan as IGORPlan;
    const link = buildLink(plant, any);
    expect(link.ready).toBe(true);
    if (link.ready) expect(link.handOver).toBe(true);
    expect(buildLink(plant, () => { throw new Error("boom"); }).ready).toBe(false);
  });

  it("starter cards: Blink + button is guided and first, the rest check only", () => {
    const cards = starterCards(EXAMPLES, context);
    expect(cards).toHaveLength(EXAMPLES.length);
    expect(cards[0].id).toBe("blink-button");
    expect(cards[0].status).toBe("guided");
    expect(cards.slice(1).every((c) => c.status === "check-only")).toBe(true);
    expect(cards.every((c) => c.glyphs.length > 0)).toBe(true);
  });
});
