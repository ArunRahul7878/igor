import { describe, expect, it } from "vitest";
import { circuitAt, flatSteps, judgeFault, notAlive, readAllGates, readGate, runOf, simulateRun, simulateSelfTest } from "../../src/lab";
import { rigNamed } from "../helpers/lab-rig";

// Spec virtual-lab task 7.2 (model half of L4), Requirement 9.2 in order, for the two judge builds.
// **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 18.1, 18.2**
/**
 * The walk in the model, no UI: (1) `judgeFault` returns a fault; (2) a gate reads
 * outside its expectation on the faulted circuit; (3) the suspect is in that gate's
 * `fault_signature`; (4) after the fix no gate reads wrong; (5) self-tests; (6) the run;
 * (7) "alive" is false at every point before the fix.
 *
 * What stops step 4 and 6 from reaching a plain "alive" is pinned below, gate by gate:
 * the lab cannot decide these gates on the CORRECT build (it reads `unknown`, which never
 * passes), for want of facts the cards and the board profile do not carry. When those facts
 * are added, these lists shrink to empty and `alive` becomes true; the test then needs
 * the last lines changed, and nothing else.
 */

const BLOCKED_BLINK = ["polarity:LED1"];
const BLOCKED_PLANT = [
  "board-short:3V3",
  "card:BZ1:not-shorted-module",
  "imported-supply-ground:BZ1.VCC",
  "rail-none:BZ1.VCC:5V",
  "sig-none:BZ1.IO:D25:3V3",
  "sig-none:BZ1.IO:D25:5V",
  "supply-ground:BZ1.VCC",
  "board-short:3V3@S1",
  "polarity:LED1",
  "board-short:3V3@S2",
  "board-short:3V3@S3",
  "imported-supply-ground:U1.VCC",
  "rail-none:U1.VCC:5V",
  "supply-ground:U1.VCC",
  "board-short:3V3@S4",
  "sig-none:U1.AOUT:D34:3V3",
  "sig-none:U1.AOUT:D34:5V",
  "board-short:3V3@S4a",
];

for (const [stem, blocked] of [
  ["blink-button", BLOCKED_BLINK],
  ["plant-alarm", BLOCKED_PLANT],
] as const) {
  describe(`L4 (model): judge path of ${stem}`, () => {
    const { ctx } = rigNamed(stem);

    it("walks the path of requirement 9.2 in order", () => {
      // 1. The judge fault comes from the planner's list and the lab's own reading.
      const j = judgeFault(ctx);
      expect(j.ok).toBe(true);
      if (!j.ok) return;
      const fault = j.fault.fault;
      const gate = ctx.guide.gates.find((g) => g.id === j.gateId)!;

      // 2. On the faulted circuit that gate reads outside its expectation (decided, not unknown).
      const bad = readGate(ctx, gate, fault);
      expect(bad.pass).toBe(false);
      expect(bad.reading?.kind).not.toBe("unknown");
      expect(bad.simulated).toBe(true);

      // 3. The suspect is in that gate's fault_signature.
      const entry = gate.fault_signature.find((e) => e.id === fault.id);
      expect(entry?.suspect).toEqual(fault.suspect);

      // 7. Never alive with the fault in.
      expect(notAlive(ctx, fault)).not.toBeNull();
      expect(simulateRun(ctx, new Set(), fault).alive).toBe(false);

      // 4. After the fix (the fault removed) no gate reads wrong; the gates the lab cannot decide are exactly the pinned ones.
      const fixed = readAllGates(ctx, null);
      expect(fixed.filter((g) => g.pass === false && g.reading?.kind !== "unknown")).toEqual([]);
      expect(fixed.filter((g) => g.pass === false).map((g) => g.gateId)).toEqual(blocked);
      expect(readGate(ctx, gate, null).pass).toBe(true);

      // 5. Self-tests of the parts that have one: every one passes on the finished circuit.
      const built = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, flatSteps(ctx.guide).length - 1, null, { powered: true });
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      for (const p of ctx.plan.parts) {
        const t = simulateSelfTest(ctx, p.ref, built.circuit);
        expect(t.ok === false, `${p.ref}`).toBe(false);
      }

      // 6. The run: "alive" waits only for the pinned gates. With them blocked it is false, and says which gate is first.
      const why = notAlive(ctx, null);
      if (blocked.length === 0) expect(why).toBeNull();
      else expect(why).toContain(`Check ${blocked[0]} did not pass`);
      expect(simulateRun(ctx, new Set()).alive).toBe(blocked.length === 0);
    });

    it("the finished build behaves as the plan says (solved powered, simulated)", () => {
      const released = runOf(ctx, new Set(), null);
      expect(released.solved).toBe(true);
      expect(released.simulated).toBe(true);
      if (stem === "blink-button") {
        const held = runOf(ctx, new Set(["SW1"]), null);
        expect(released.leds.get("LED1")?.lit).toBe(false);
        expect(held.leds.get("LED1")?.lit).toBe(true);
      }
    });
  });
}

// The same walk with the opt-in assumed-healthy basis: what it moves, and what still blocks "alive".
for (const [stem, blocked, assumedIds] of [
  ["blink-button", BLOCKED_BLINK, []],
  ["plant-alarm", BLOCKED_PLANT.filter((id) => id !== "card:BZ1:not-shorted-module"), ["card:BZ1:not-shorted-module"]],
] as const) {
  describe(`L4 (model, assume healthy): judge path of ${stem}`, () => {
    const base = rigNamed(stem).ctx;
    const ctx = { ...base, assume: "healthy" as const };

    it("finds the judge fault, reads it outside the gate's expectation, and is never alive with it in", () => {
      const j = judgeFault(ctx);
      expect(j.ok).toBe(true);
      if (!j.ok) return;
      const gate = ctx.guide.gates.find((g) => g.id === j.gateId)!;
      const bad = readGate(ctx, gate, j.fault.fault);
      expect(bad.pass).toBe(false);
      expect(bad.reading?.kind).not.toBe("unknown");
      expect(simulateRun(ctx, new Set(), j.fault.fault).alive).toBe(false);
    });

    it("after the fix only the gates with no stated healthy reading still block, and every assumed reading is flagged", () => {
      const fixed = readAllGates(ctx, null);
      expect(fixed.filter((g) => g.pass === false && g.reading?.kind !== "unknown")).toEqual([]);
      expect(fixed.filter((g) => g.pass === false).map((g) => g.gateId)).toEqual(blocked);
      const flagged = fixed.filter((g) => g.basis === "assumed-healthy");
      expect(flagged.map((g) => g.gateId)).toEqual(assumedIds);
      for (const g of flagged) {
        expect(g.pass).toBe(true);
        expect(g.missing).toMatch(/\S/);
        expect(g.assumed.length).toBeGreaterThan(0);
      }
      // Never alive while a gate is blocked; and said so, naming the first.
      expect(simulateRun(ctx, new Set()).alive).toBe(blocked.length === 0);
      if (blocked.length > 0) expect(notAlive(ctx, null)).toContain(`Check ${blocked[0]} did not pass`);
    });
  });
}
