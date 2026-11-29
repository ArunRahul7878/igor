/**
 * Address clash on parts whose card names an address select pin (address_pin):
 * the fix is a wire, and the address follows the wire.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { acceptFixes, checkPlan } from "./index";

const real = loadRealLibrary();
const ctx = { library: real.library, validator: real.validator };

function plan(parts: unknown[], connections: Array<[string, string]>): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: "esp32-devkit-v1-30pin",
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
  } as unknown as IGORPlan;
}
const bus = (r: string): Array<[string, string]> => [
  [`${r}.VCC`, "board.3V3"], [`${r}.GND`, "board.GND"], [`${r}.SDA`, "board.D21"], [`${r}.SCL`, "board.D22"],
];
const clash = (p: IGORPlan) => checkPlan(p, ctx).problems.find((x) => x.code === "I2C_ADDRESS_CLASH");

describe("address select pin", () => {
  const two = (extra: Array<[string, string]> = [], part = "mpu6050-gy521") =>
    plan([{ ref: "U1", part }, { ref: "U2", part }], [...bus("U1"), ...bus("U2"), ...extra]);

  it("two GY-521 with AD0 open: fix is a wire from U2.AD0 to 3V3, no set-param", () => {
    const c = clash(two());
    expect(c?.severity).toBe("blocker");
    expect(c?.fix?.ops).toEqual([{ op: "add-connection", from: "U2.AD0", to: "board.3V3" }]);
    expect(c?.message).toContain("U2.AD0 to 3V3");
  });
  it("the address follows the wire: AD0 of U2 on 3V3 gives no clash", () => {
    expect(clash(two([["U2.AD0", "board.3V3"]]))).toBeUndefined();
  });
  it("AD0 of U1 on GND and U2 on 3V3 is fine; both on 3V3 clashes with no fix (pin already wired)", () => {
    expect(clash(two([["U1.AD0", "board.GND"], ["U2.AD0", "board.3V3"]]))).toBeUndefined();
    const c = clash(two([["U1.AD0", "board.3V3"], ["U2.AD0", "board.3V3"]]));
    expect(c?.severity).toBe("blocker");
    expect(c?.fix).toBeNull();
  });
  it("accepting the fixes removes the clash", () => {
    const out = acceptFixes(two(), ctx);
    expect(JSON.stringify(out.plan)).toContain("U2.AD0");
    expect(clash(out.plan)).toBeUndefined();
  });
  it("two BME280 use SDO the same way", () => {
    const p = plan([{ ref: "U1", part: "bme280", variant: "gy-6pin-3v3" }, { ref: "U2", part: "bme280", variant: "gy-6pin-3v3" }], [...bus("U1"), ...bus("U2")]);
    expect(clash(p)?.fix?.ops).toEqual([{ op: "add-connection", from: "U2.SDO", to: "board.3V3" }]);
  });
});
