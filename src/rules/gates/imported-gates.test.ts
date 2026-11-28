/**
 * Requirement 15.1 and 15.3 to 15.8: gates for cards nobody has held yet.
 * The HC-SR04 card (imported in data/) is cloned in memory with a different trust
 * level. Nothing in data/ is edited and `trust.verified` is never set.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORPlan, Library } from "../../parts";
import { checkPlan } from "../index";
import type { GateRequirement } from "../types";

const real = loadRealLibrary();

function gatesFor(level: "imported" | "community-tested" | "verified"): GateRequirement[] {
  const base = real.cards.find((c) => c.id === "hc-sr04");
  if (base === undefined) throw new Error("no hc-sr04");
  const card = structuredClone(base);
  card.trust.level = level;
  const partCards = new Map(real.library.partCards);
  partCards.set(card.id, { fileName: "hc-sr04.json", card });
  const library: Library = { ...real.library, partCards };
  const plan = {
    igor_plan: "1.0",
    title: "t",
    board: "esp32-devkit-v1-30pin",
    parts: [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
    connections: [
      { from: "U1.VCC", to: "board.VIN" },
      { from: "U1.GND", to: "board.GND" },
      { from: "board.D18", to: "U1.Trig" },
      { from: "U1.Echo", to: "board.D19" },
    ],
  } as unknown as IGORPlan;
  return checkPlan(plan, { library, validator: real.validator }).gates;
}

const ids = (g: GateRequirement[]): string[] => g.map((x) => x.id);

describe("imported-card gates (Requirement 15)", () => {
  const verified = gatesFor("verified");
  const imported = gatesFor("imported");
  const community = gatesFor("community-tested");

  it("15.1 imported has every gate of verified, and more", () => {
    for (const id of ids(verified)) expect(ids(imported)).toContain(id);
    expect(imported.length).toBeGreaterThan(verified.length);
  });

  it("15.3 imported and community-tested get the label gate, verified does not", () => {
    expect(ids(verified)).not.toContain("label-confirm:U1");
    expect(ids(imported)).toContain("label-confirm:U1");
    expect(ids(community)).toContain("label-confirm:U1");
    expect(imported.find((g) => g.id === "label-confirm:U1")?.phase).toBe("part-alone");
  });

  it("15.8 community-tested gets the label gate only", () => {
    const extra = ids(community).filter((id) => !ids(verified).includes(id));
    expect(extra).toEqual(["label-confirm:U1"]);
  });

  it("15.4 imported adds a part-alone supply-to-ground gate", () => {
    const gate = imported.find((g) => g.id.startsWith("imported-supply-ground:U1."));
    expect(gate?.phase).toBe("part-alone");
    expect(gate?.check.expect).toEqual({ state: "no-continuity" });
  });

  it("15.5 imported adds a powered output gate, at most the 3V3 maximum, before the signal wire", () => {
    const gate = imported.find((g) => g.id.startsWith("imported-out-v:U1.Echo"));
    expect(gate?.phase).toBe("powered");
    expect(gate?.check.expect).toEqual({ min: 0, max: 3.4, unit: "V" });
    expect(gate?.check.protects_against).toBeUndefined();
    expect(gate?.order_before).toBe("sig-cont:U1.Echo:D19");
    expect(ids(imported)).toContain(gate?.order_before);
  });

  it("15.6 every gate requires a recorded reading", () => {
    expect(imported.every((g) => g.requires_reading)).toBe(true);
  });
});
