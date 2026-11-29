import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { comparePinSync, diffPinEcho } from "../../src/bridge/pin-sync";
import type { PinEcho } from "../../src/bridge/protocol";
import { runConfigFor } from "../../src/bridge/run-config";
import { sketchFor } from "../../src/bridge/sketch";
import { readPinConstants } from "../../src/connect";
import type { IGORPlan } from "../../src/parts";
import { planBuild } from "../../src/planner";
import type { BuildGuide } from "../../src/planner";
import { buildableExamples, buildablePlan, library, profile, ruleContext } from "../helpers/bridge-guides";
import { connectedRig } from "../helpers/bridge-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 1: P14 three pin maps agree (firmware half)
// **Validates: Requirements 6.2, 6.5, 6.9, 13.2, 13.6, 14.5, 18.1, 18.2, 18.3, 18.4, 18.5, 18.7, 18.8**
// Oracle: an independent walk of the guide's placements[].holes[].net, written here and
// sharing no code with pinMapOf, runConfigFor or sketchFor: from each part pin's net, across
// two-pin passive placements, to a "board:<label>" net, then the label to a GPIO through the
// profile. The sketch side is read back by readPinConstants (src/connect), not by the
// generator. `bridge-pin-sync.property.test.ts` stays as it is.

interface Case { name: string; plan: IGORPlan; guide: BuildGuide }

function oracle(plan: IGORPlan, guide: BuildGuide): { ref: string; pin: string; gpio: number; label: string }[] {
  const passive = (ref: string | null) => {
    const part = plan.parts.find((p) => p.ref === ref);
    const card = part === undefined ? undefined : library.partCards.get(part.part)?.card;
    return card !== undefined && card.interface.type === "passive" && card.pins.length === 2;
  };
  const passives = guide.placements.filter((p) => passive(p.ref));
  const toBoard = (net: string, seen: Set<string>): string[] => {
    if (net.startsWith("board:")) return [net.slice(6)];
    if (!net.startsWith("part:")) return []; // GND, 3V3, 5V: a rail, not a pin
    const out: string[] = [];
    for (const p of passives) {
      const nets = [...new Set(p.holes.map((h) => h.net).filter((n): n is string => n !== null))];
      if (nets.length !== 2 || !nets.includes(net) || seen.has(p.ref!)) continue;
      const other = nets.find((n) => n !== net)!;
      out.push(...toBoard(other, new Set([...seen, p.ref!])));
    }
    return out;
  };
  const out: { ref: string; pin: string; gpio: number; label: string }[] = [];
  for (const part of plan.parts) {
    const pl = guide.placements.find((p) => p.ref === part.ref);
    if (pl === undefined || passive(part.ref)) continue;
    const seenPins = new Set<string>();
    for (const h of pl.holes) {
      if (seenPins.has(h.pin_id) || h.net === null) continue;
      seenPins.add(h.pin_id);
      const labels = [...new Set(toBoard(h.net, new Set()))];
      if (labels.length !== 1) continue;
      const gpio = profile.pins.find((p) => p.label === labels[0])?.gpio;
      if (gpio === null || gpio === undefined) continue;
      out.push({ ref: part.ref, pin: h.pin_id, gpio, label: labels[0]! });
    }
  }
  return out;
}

const key = (e: { ref: string; pin: string }) => `${e.ref}.${e.pin}`;
const cases: Case[] = [];

beforeAll(() => {
  for (const ex of buildableExamples()) cases.push(ex);
  // Generated plans: Blink + button moved to other general-purpose pins, re-planned.
  const base = buildablePlan("blink-button");
  const pairs: [string, string][] = [["D25", "D33"], ["D32", "D14"], ["D23", "D19"], ["D18", "D4"], ["D13", "D27"], ["D22", "D21"]];
  for (const [led, sw] of pairs) {
    const plan = structuredClone(base);
    plan.connections = plan.connections.map((c) => ({ ...c, from: c.from.replace("board.D26", `board.${led}`).replace("board.D27", `board.${sw}`), to: c.to.replace("board.D26", `board.${led}`).replace("board.D27", `board.${sw}`) })) as IGORPlan["connections"];
    const r = planBuild(plan, ruleContext);
    if (r.ok) cases.push({ name: `blink-button@${led}/${sw}`, plan, guide: r.guide });
  }
}, 60000);

describe("P14: three pin maps agree", () => {
  it("SimFirmware's pins_echo, the parsed sketch constants and the oracle agree entry by entry; one changed pin is exactly one difference", { timeout: 60000 }, async () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
    const arb = fc.record({ c: fc.integer({ min: 0, max: cases.length - 1 }), mutate: fc.nat(), delta: fc.integer({ min: 1, max: 20 }) });
    await fc.assert(
      fc.asyncProperty(arb, async ({ c, mutate, delta }) => {
        const { plan, guide } = cases[c]!;
        const truth = oracle(plan, guide);
        const run = runConfigFor(plan, guide, library, profile);
        expect(runConfigFor(structuredClone(plan), structuredClone(guide), library, profile)).toEqual(run);
        if (run.ok) {
          const { api } = await connectedRig({ world: {} });
          const set = await api.config_set({ config: run.config as never, autostart: false });
          expect(set.ok).toBe(true);
          if (!set.ok) return;
          const echo = set.res.pins_echo;
          expect(comparePinSync(run.expected, echo, set.res.plan_hash)).toEqual([]);
          // Each echoed pin is on the GPIO the oracle gives for that part.
          for (const e of echo) expect(truth.some((t) => t.ref === e.ref && t.gpio === e.gpio), `${e.ref} ${e.role}`).toBe(true);
          // Change one pin in the echo: exactly that difference.
          const i = mutate % echo.length;
          const bent: PinEcho[] = echo.map((e, k) => (k === i ? { ...e, gpio: (e.gpio + delta) % 40 === e.gpio ? e.gpio + 1 : (e.gpio + delta) % 40 } : e));
          const d = diffPinEcho(run.expected.pins, bent);
          expect(d).toEqual([{ kind: "wrong_gpio", ref: echo[i]!.ref, role: echo[i]!.role, expected: echo[i]!.gpio, actual: bent[i]!.gpio }]);
          expect(comparePinSync(run.expected, bent, set.res.plan_hash).length).toBeGreaterThan(0);
        }
        const sketch = sketchFor(plan, guide, library, profile);
        expect(sketchFor(structuredClone(plan), structuredClone(guide), library, profile)).toEqual(sketch);
        if (sketch.ok) {
          const parsed = readPinConstants(sketch.files["igor_pins.h"]);
          expect(parsed.ok).toBe(true);
          if (!parsed.ok) return;
          expect([...parsed.pins].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...truth].sort((a, b) => key(a).localeCompare(key(b))));
          // Change one #define: exactly that entry differs.
          const lines = sketch.files["igor_pins.h"].split("\n");
          const defs = lines.map((l, k) => [l, k] as const).filter(([l]) => l.startsWith("#define PIN_"));
          const [line, at] = defs[mutate % defs.length]!;
          const gpio = Number(/ (\d+)\s/.exec(line)![1]);
          const moved = gpio + delta;
          lines[at] = line.replace(` ${gpio} `, ` ${moved} `);
          const again = readPinConstants(lines.join("\n"));
          expect(again.ok).toBe(true);
          if (!again.ok) return;
          const changed = again.pins.filter((p, k) => p.gpio !== parsed.pins[k]!.gpio);
          expect(changed).toEqual([{ ...parsed.pins[mutate % defs.length]!, gpio: moved }]);
        }
      }),
      fcParams(),
    );
  });
});
