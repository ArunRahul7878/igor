import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan, Pin } from "../../src/parts";
import { validateDocument } from "../../src/parts";
import { draftPlan, removePart } from "../../src/compose";
import type { Choices } from "../../src/compose";
import { acceptFixes, buildNetlist, resolvePlan } from "../../src/rules";
import { arbChoiceSeed, choicesFrom } from "./arbitraries/compose";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: compose, draftPlan: schema-valid, deterministic, legal pins, removal.
const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };

/** Card pin roles the board has to drive (or that sit on a bus the board masters). */
const DRIVEN = new Set<Pin["role"]>(["digital-in", "pwm-in", "clock-in", "i2c-sda", "i2c-scl", "uart-rx", "onewire"]);

function illegalOutputs(plan: IGORPlan): string[] {
  const resolved = resolvePlan(plan, real.library).resolved;
  if (resolved === null) return ["unresolved"];
  const bad: string[] = [];
  for (const c of plan.connections) {
    const [a, b] = c.from.startsWith("board.") ? [c.from, c.to] : [c.to, c.from];
    if (!a.startsWith("board.") || b.startsWith("board.")) continue;
    const label = a.slice(6);
    const bp = board.pins.find((p) => p.label === label);
    if (bp === undefined) {
      bad.push(`${a} is not a board pin`);
      continue;
    }
    if (bp.class === "never") bad.push(`${a} is a forbidden pin`);
    const [ref, pinId] = b.split(".");
    const part = resolved.parts.find((p) => p.ref === ref);
    const pin = part?.pins.find((p) => p.id === pinId);
    if (pin === undefined || part?.card == null) continue;
    const iface = part.card.interface as { type: string };
    const driven = DRIVEN.has(pin.role) || (pin.role === "anode" && iface.type === "load");
    if (driven && bp.input_only === true) bad.push(`${a} is input-only but ${b} needs it to output`);
  }
  return bad;
}

const noBridge = (c: { pins: Pin[] }): boolean => c.pins.some((p) => p.role.startsWith("bridge"));

describe("compose: draftPlan", () => {
  it("always validates against the plan schema", () => {
    let drafted = 0;
    let withRules = 0;
    let withSignals = 0;
    fc.assert(
      fc.property(arbChoiceSeed(6), (seed) => {
        const choices = choicesFrom(seed, real.library);
        const { plan, unwired } = draftPlan(choices, real.library, board);
        if (plan === null) {
          // Nothing could be wired: there is no plan to validate, and the reason is given.
          expect(unwired.length).toBeGreaterThan(0);
          return;
        }
        const { issues } = validateDocument(real.validator, "igor-plan", "plan", plan);
        expect(issues).toEqual([]);
        drafted++;
        if ((plan.behavior?.rules?.length ?? 0) > 0 || (plan.behavior?.display?.length ?? 0) > 0) withRules++;
        if (plan.connections.some((c) => c.from.startsWith("board.D") || c.to.startsWith("board.D"))) withSignals++;
      }),
      fcParams(),
    );
    // The generator must reach real drafts, with behaviour and with signal wires.
    expect(drafted).toBeGreaterThan(200);
    expect(withRules).toBeGreaterThan(20);
    expect(withSignals).toBeGreaterThan(100);
  }, 60000);

  it("never wires a forbidden or input-only pin as an output, in the draft or after the fixes", () => {
    fc.assert(
      fc.property(arbChoiceSeed(4), (seed) => {
        const choices = choicesFrom(seed, real.library);
        const { plan } = draftPlan(choices, real.library, board);
        if (plan !== null) expect(illegalOutputs(plan)).toEqual([]);
      }),
      fcParams(),
    );
  }, 60000);

  it("the fixes keep every wire legal, and the draft is the same every time", () => {
    fc.assert(
      fc.property(arbChoiceSeed(3), (seed) => {
        const choices = choicesFrom(seed, real.library);
        const a = draftPlan(choices, real.library, board);
        const b = draftPlan(JSON.parse(JSON.stringify(choices)) as Choices, real.library, board);
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
        if (a.plan === null) return;
        const accepted = acceptFixes(a.plan, context);
        expect(illegalOutputs(accepted.plan)).toEqual([]);
        // Blockers that remain are the ones a fresh check of the returned plan finds.
        expect(accepted.result.buildable).toBe(accepted.result.problems.every((p) => p.severity !== "blocker"));
      }),
      fcParams(),
    );
  }, 60000);

  it("removing a part removes exactly its connections and rules", () => {
    fc.assert(
      fc.property(arbChoiceSeed(5, 2), fc.nat(10), (seed, which) => {
        const choices = choicesFrom(seed, real.library, (c) => noBridge(c));
        if (choices.parts.length < 2) return;
        const target = choices.parts[which % choices.parts.length].ref;
        const full = draftPlan(choices, real.library, board);
        const reduced = draftPlan(removePart(choices, target), real.library, board);
        if (full.plan === null || reduced.plan === null || full.unwired.length > 0 || reduced.unwired.length > 0) return;
        const mentions = (text: string): boolean => text.split(".")[0] === target;
        const ownConnections = full.plan.connections.filter((c) => mentions(c.from) || mentions(c.to));
        expect(reduced.plan.connections.length).toBe(full.plan.connections.length - ownConnections.length);
        expect(reduced.plan.connections.some((c) => mentions(c.from) || mentions(c.to))).toBe(false);
        expect(reduced.plan.parts.map((p) => p.ref)).toEqual(full.plan.parts.map((p) => p.ref).filter((r) => r !== target));
        // Rules that never named the part are untouched; no rule or display names it afterwards.
        const text = JSON.stringify(reduced.plan.behavior ?? {});
        expect(text.includes(`"${target}.`) || text.includes(`"target":"${target}"`)).toBe(false);
        const keep = (rules: NonNullable<IGORPlan["behavior"]>["rules"]) =>
          (rules ?? []).filter((r) => !JSON.stringify(r).includes(`"${target}`) && !JSON.stringify(r).includes(`${target}.`));
        expect(JSON.stringify(reduced.plan.behavior?.rules ?? [])).toBe(JSON.stringify(keep(full.plan.behavior?.rules)));
      }),
      fcParams(),
    );
  }, 60000);

  it("netlists of drafts always resolve", () => {
    fc.assert(
      fc.property(arbChoiceSeed(4), (seed) => {
        const { plan } = draftPlan(choicesFrom(seed, real.library), real.library, board);
        if (plan === null) return;
        const resolved = resolvePlan(plan, real.library).resolved;
        expect(resolved).not.toBeNull();
        if (resolved !== null) expect(buildNetlist(resolved).nets.length).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  }, 60000);
});
