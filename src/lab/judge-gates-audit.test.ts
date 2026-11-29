import { describe, expect, it } from "vitest";
import { rigNamed } from "../../tests/helpers/lab-rig";
import { readAllGates, readGate } from "./index";
import type { GateRead, LabContext } from "./index";

// Spec virtual-lab task 4.2: which gates of the two judge builds cannot be decided,
// and which missing fact blocks each. The board profile carries a drafted
// `power.internal_paths` (director decision, kiro-log task group 2); with it `null`
// every gate that reaches a board pin reads unknown, and that is asserted here too.

const touchesBoardPin = (ctx: LabContext, gateId: string): boolean => {
  const g = ctx.guide.gates.find((x) => x.id === gateId)!;
  return [g.red_node, g.black_node].some((n) => n !== null && (n.startsWith("board:") || n.startsWith("rail:")));
};

const unpoweredMeter = (ctx: LabContext, reads: GateRead[]) =>
  reads.filter((r) => r.mode !== null && ctx.guide.gates.find((g) => g.id === r.gateId)!.phase === "unpowered");

describe("judge builds: gates that touch a board pin (task 4.2)", () => {
  for (const stem of ["blink-button", "plant-alarm"]) {
    it(`${stem}: with internal_paths null every unpowered gate that touches a board pin reads unknown`, () => {
      const { ctx } = rigNamed(stem);
      const nulled: LabContext = { ...ctx, profile: { ...ctx.profile, power: { ...ctx.profile.power, internal_paths: null } } };
      const touching = unpoweredMeter(ctx, readAllGates(ctx, null)).filter((r) => touchesBoardPin(ctx, r.gateId));
      expect(touching.length).toBeGreaterThan(0);
      for (const r of touching) {
        const again = readGate(nulled, ctx.guide.gates.find((g) => g.id === r.gateId)!, null);
        expect(again.reading?.kind, `${stem}: ${r.gateId}`).toBe("unknown");
        expect(again.pass).toBe(false);
      }
    });
  }

  it("blink-button: with the drafted board facts only the LED polarity gate cannot be decided, for want of the ESP32's protection diodes and regulator path", () => {
    const { ctx } = rigNamed("blink-button");
    const blocked = unpoweredMeter(ctx, readAllGates(ctx, null)).filter((r) => r.pass === false);
    expect(blocked.map((r) => r.gateId)).toEqual(["polarity:LED1"]);
    expect(blocked[0].reading?.kind).toBe("unknown");
    // The probes sit on the LED, but the LED's anode reaches D26 through R1 and D26 has protection
    // diodes to the rails that a diode-mode meter would drive: power.internal_paths.gpio_protection
    // (and regulator_path) are null in the profile.
    expect(blocked[0].note).toContain("esp32-devkit-v1-30pin");
  });

  it("plant-alarm: the gates the lab cannot decide on the correct build, and why (pinned)", () => {
    const { ctx } = rigNamed("plant-alarm");
    const blocked = readAllGates(ctx, null).filter((r) => r.pass === false);
    const byWhy = (re: RegExp) => blocked.filter((r) => re.test(r.note)).map((r) => r.gateId);
    // 1. The board: 3V3 to GND (before any module is on the board) needs regulator_path (power.internal_paths).
    expect(byWhy(/esp32-devkit-v1-30pin/)).toEqual(["board-short:3V3"]);
    // 2. The planner's part-alone gate for BZ1 probes POS and NEG, pins the plan's variant (module-low-trigger) does not have.
    expect(byWhy(/not a pin of that part/)).toEqual(["card:BZ1:not-shorted"]);
    // 3. Parts with no lab model: the buzzer module and the soil sensor have no internal-path facts on their cards.
    const noModel = byWhy(/no electrical model of/);
    expect(noModel.length).toBeGreaterThan(10);
    expect(new Set(blocked.map((r) => r.gateId)).size).toBe(blocked.length);
    expect(blocked.length).toBe(18);
  });
});
