import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { checkPicture } from "./check-picture";
import { readableValue } from "./fix-words";
import { planVerdict } from "./plan-verdict";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const sayOf = (id: string) => {
  const plan = EXAMPLES.find((e) => e.id === id)!.plan as IGORPlan;
  return checkPicture(plan, planVerdict(plan, context), context).marks.map((m) => m.what);
};

describe("readableValue", () => {
  it("writes values the way a kit bag does", () => {
    expect(readableValue("2k2")).toBe("2.2 kΩ");
    expect(readableValue("3k3")).toBe("3.3 kΩ");
    expect(readableValue("220R")).toBe("220 Ω");
    expect(readableValue("470uF")).toBe("470 µF");
    expect(readableValue("4k7")).toBe("4.7 kΩ");
    expect(readableValue("not a value")).toBe("not a value");
  });
});

describe("fixes said as done", () => {
  it("a divider: parts, values, and where, in the past tense", () => {
    expect(sayOf("ultrasonic-no-divider")).toEqual(["IGOR added two resistors (2.2 kΩ and 3.3 kΩ) between the HC-SR04's Echo pin and the D19 pin."]);
  });
  it("a series resistor", () => {
    expect(sayOf("blink-button")[0]).toMatch(/^IGOR added a resistor \(220 Ω\) between the D26 pin and the LED's long leg \(\+\)\.$/);
  });
  it("a connection only names the part and the pin", () => {
    expect(sayOf("dual-mpu6050")[0]).toMatch(/^IGOR connected the .*'s AD0 pin to the 3V3 pin\.$/);
  });
  it("no sentence reads as an instruction or leaks a ref's dotted pin", () => {
    for (const ex of EXAMPLES) {
      for (const what of sayOf(ex.id)) {
        expect(what).toMatch(/^IGOR (added|connected|moved|removed|changed|set)/);
        expect(what).not.toMatch(/\b[A-Z]{1,3}\d\.\w/);
      }
    }
  });
});

import { doneSentence } from "./fix-words";
import type { Fix } from "../rules";

describe("fixes the examples do not build", () => {
  const plan = EXAMPLES.find((e) => e.id === "servo-pot")!.plan as IGORPlan;
  const words = { part: (r: string) => `the ${r}` };
  it("a capacitor across a supply, and pull-ups", () => {
    const cap: Fix = { id: "x", summary: "", ops: [
      { op: "add-part", part: { ref: "C9", part: "capacitor-electrolytic", variant: "470uf-25v", value: "470uF" } as never },
      { op: "add-connection", from: "C9.+", to: "M1.VCC" }, { op: "add-connection", from: "C9.-", to: "M1.GND" } ] };
    expect(doneSentence(cap, plan, { ...plan, parts: [...plan.parts, { ref: "C9", part: "capacitor-electrolytic", value: "470uF" } as never] }, real.library, words))
      .toMatch(/^IGOR added a .* \(470 µF\), connected to the M1's .* and the M1's .*\.$/);
    const set: Fix = { id: "y", summary: "", ops: [{ op: "set-value", ref: "R1", value: "1k" }, { op: "move-end", connection: 0, end: "to", to: "board.D4" }] };
    expect(doneSentence(set, plan, plan, real.library, words)).toMatch(/^IGOR moved the wire from .* to the D4 pin, and changed the R1 to 1 kΩ\.$/);
  });
});
