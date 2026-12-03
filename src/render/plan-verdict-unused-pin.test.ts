/** A wire to an own part's not-connected pin is a blocker (part cards in links, 4 December 2026). */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { baseContext, withExtraOwnCards } from "../../app/check/library";
import { ownCardFromLinkedCard } from "../ownparts";
import type { IGORPlan } from "../parts";
import { planVerdict } from "./plan-verdict";

const ROOT = resolve(__dirname, "..", "..");
const tcrt = JSON.parse(readFileSync(resolve(ROOT, "data/parts/tcrt5000-line-sensor.json"), "utf8")) as Record<string, unknown>;
const made = ownCardFromLinkedCard({ ...tcrt, id: "zz-line", identity: { ...(tcrt.identity as object), name: "Zz line sensor", aliases: [] } }, {
  validator: baseContext.validator, draftedOn: "2026-12-04", takenIds: new Set(baseContext.library.partCards.keys()),
});
if (!made.ok) throw new Error(made.reason);
const own = made.card;
const ctx = withExtraOwnCards(baseContext, [own]);

function plan(extra: Array<{ from: string; to: string }>, part = own.id): IGORPlan {
  return {
    igor_plan: "1.0", title: "Line light", board: "esp32-devkit-v1-30pin", power: { source: "usb" }, wifi: false,
    parts: [{ ref: "U1", part, name: "Line sensor" }, { ref: "LED1", part: "led-5mm", variant: "red", name: "LED" }, { ref: "R1", part: "resistor", value: "220R", name: "R" }],
    connections: [{ from: "U1.VCC", to: "board.3V3" }, { from: "U1.GND", to: "board.GND" }, { from: "U1.DO", to: "board.D27" }, ...extra,
      { from: "board.D26", to: "R1.1" }, { from: "R1.2", to: "LED1.A" }, { from: "LED1.K", to: "board.GND" }],
  } as unknown as IGORPlan;
}

describe("planVerdict: an own part's unused pin", () => {
  it("leaves a plan that does not wire it as it was", () => {
    expect(planVerdict(plan([]), ctx).open).toBe(0);
  });

  it("blocks a plan that wires it, like a wire to a pin the part does not have", () => {
    for (const to of ["board.D34", "board.3V3", "board.GND"]) {
      const v = planVerdict(plan([{ from: "U1.AO", to }]), ctx);
      expect(v.tone).toBe("decide");
      expect(v.open).toBeGreaterThan(0);
      const p = (v.accepted?.result ?? v.check).problems.find((x) => x.rule === "own-part-unused-pin");
      expect(p).toMatchObject({ code: "ENDPOINT_UNKNOWN", severity: "blocker", endpoints: ["U1.AO"] });
    }
  });

  it("does not change a built-in card's nc pin", () => {
    const a = planVerdict(plan([{ from: "U1.AO", to: "board.GND" }], "tcrt5000-line-sensor"), baseContext);
    expect((a.accepted?.result ?? a.check).problems.some((x) => x.rule === "own-part-unused-pin")).toBe(false);
  });
});
