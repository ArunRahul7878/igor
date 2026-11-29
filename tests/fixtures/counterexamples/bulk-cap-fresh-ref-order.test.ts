/**
 * Counterexample from tests/property/rules-order-independence.property.test.ts (Property 2).
 *
 * Seed 975757180, path "188:3:3:3:..." (shrunk 43 times). Two SG90 servos U1 and U2 on VIN, no
 * capacitor. `BULK_CAP_MISSING` offers a new capacitor with the next free ref. The loads rule
 * walked the parts in plan order, so listing U2 before U1 swapped the offered refs (U1 got C2
 * and U2 got C1). Fixed in `rules/loads.ts` by walking the parts sorted by ref.
 * Surfaced when the capacitor-electrolytic card was added, since a fix needs a capacitor card.
 */
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { checkPlan } from "../../../src/rules";
import { loadRealLibrary } from "../../property/helpers/real-library";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

const parts = [
  { ref: "U1", part: "sg90", variant: "standard-180", name: "Servo one" },
  { ref: "U2", part: "sg90", variant: "standard-180", name: "Servo two" },
];
const connections = [
  { from: "U1.VCC", to: "board.VIN" },
  { from: "U1.GND", to: "board.GND" },
  { from: "U1.SIG", to: "board.D18" },
  { from: "U2.VCC", to: "board.VIN" },
  { from: "U2.GND", to: "board.GND" },
  { from: "U2.SIG", to: "board.D19" },
];
const make = (order: typeof parts): IGORPlan =>
  ({
    igor_plan: "1.0",
    title: "Two servos",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    source: { kind: "human" },
    parts: order,
    connections,
  }) as unknown as IGORPlan;

function capRefs(plan: IGORPlan): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of checkPlan(plan, context).problems) {
    if (p.code !== "BULK_CAP_MISSING") continue;
    const add = p.fix?.ops.find((o) => o.op === "add-part");
    if (add?.op === "add-part") out[p.refs[0]] = add.part.ref;
  }
  return out;
}

describe("bulk-capacitor fix refs do not depend on part order", () => {
  it("U1 gets C1 and U2 gets C2 in either order", () => {
    expect(capRefs(make(parts))).toEqual({ U1: "C1", U2: "C2" });
    expect(capRefs(make([parts[1], parts[0]]))).toEqual({ U1: "C1", U2: "C2" });
  });
});
