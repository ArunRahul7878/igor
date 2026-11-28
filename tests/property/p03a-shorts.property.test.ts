import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan, Pin } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 7: P3a, supplies and outputs never short
/**
 * **Validates: Requirements 6.1, 7.7**
 *
 * For any valid plan and any injected single fault that joins two supply rails, joins a
 * rail to ground, or ties two push-pull outputs into one net, `checkPlan` returns at least
 * one blocker (fails closed).
 *
 * Oracle: a depth-first walk over the faulted plan's connection graph, written in this
 * file. It reads rails, ground pins and output types straight from the board profile and
 * the cards. It never calls the netlist or the rules. Before the code under test is asked,
 * the oracle must itself find the injected short in the faulted plan.
 */

const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };

type Connection = IGORPlan["connections"][number];

const railPinOf = (provides: string): string => {
  const rail = board.power.rails.find((candidate) => candidate.provides === provides);
  if (rail === undefined) throw new Error(`board has no ${provides} rail`);
  return rail.pin;
};
const PIN_3V3 = railPinOf("3V3");
const PIN_5V = railPinOf("5V");
const PIN_GND = railPinOf("GND");
const groundHeaders = board.pins.filter((pin) => pin.kind === "ground").map((pin) => pin.label);

function nodeOf(endpoint: string): string {
  const dot = endpoint.indexOf(".");
  const owner = endpoint.slice(0, dot);
  const name = endpoint.slice(dot + 1);
  if (owner !== "board") return endpoint;
  const pin = board.pins.find((candidate) => candidate.label.toLowerCase() === name.toLowerCase());
  if (pin === undefined) throw new Error(`no board pin ${name}`);
  const rail = board.power.rails.find((candidate) => candidate.pin.toLowerCase() === pin.label.toLowerCase());
  if (rail !== undefined) return `RAIL ${rail.provides}`;
  if (pin.kind === "ground") return "RAIL GND";
  return `BOARD ${pin.label}`;
}

function cardPins(plan: IGORPlan, ref: string): { card: (typeof real.cards)[number] | undefined; pins: readonly Pin[] } {
  const part = plan.parts.find((candidate) => candidate.ref === ref);
  const card = part === undefined ? undefined : real.library.partCards.get(part.part)?.card;
  if (card === undefined) return { card: undefined, pins: [] as readonly Pin[] };
  const variant = card.variants?.find((candidate) => candidate.id === part?.variant);
  return { card, pins: variant?.pins ?? card.pins };
}

function partPinNodes(plan: IGORPlan): string[] {
  return plan.parts.flatMap((part) => cardPins(plan, part.ref).pins.map((pin) => `${part.ref}.${pin.id}`));
}

/** Part pins that drive their net with a push-pull output. */
function pushPullOutputs(plan: IGORPlan): string[] {
  const outputs: string[] = [];
  for (const part of plan.parts) {
    const { card, pins } = cardPins(plan, part.ref);
    if (card === undefined) continue;
    const iface = card.interface;
    if ((iface.type !== "digital" && iface.type !== "pulse") || iface.output_type !== "push-pull") continue;
    for (const pin of pins) {
      if (pin.role === "digital-out" || pin.role === "pulse-out") outputs.push(`${part.ref}.${pin.id}`);
    }
  }
  return outputs;
}

/** Depth-first walk. Returns the list of connected components, each a list of nodes. */
function components(plan: IGORPlan): string[][] {
  const adjacent = new Map<string, string[]>();
  const touch = (node: string): string[] => {
    let list = adjacent.get(node);
    if (list === undefined) {
      list = [];
      adjacent.set(node, list);
    }
    return list;
  };
  for (const node of partPinNodes(plan)) touch(node);
  for (const connection of plan.connections) {
    const a = nodeOf(connection.from);
    const b = nodeOf(connection.to);
    touch(a).push(b);
    touch(b).push(a);
  }
  const seen = new Set<string>();
  const result: string[][] = [];
  for (const start of adjacent.keys()) {
    if (seen.has(start)) continue;
    const group: string[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const here = stack.pop() as string;
      group.push(here);
      for (const there of adjacent.get(here) ?? []) {
        if (seen.has(there)) continue;
        seen.add(there);
        stack.push(there);
      }
    }
    result.push(group);
  }
  return result;
}

interface ShortReport {
  railRail: boolean;
  railGround: boolean;
  outputsTied: boolean;
}

function findShorts(plan: IGORPlan): ShortReport {
  const outputs = new Set(pushPullOutputs(plan));
  const report: ShortReport = { railRail: false, railGround: false, outputsTied: false };
  for (const group of components(plan)) {
    const rails = new Set(group.filter((node) => node.startsWith("RAIL ")));
    const supplies = [...rails].filter((rail) => rail !== "RAIL GND");
    if (supplies.length > 1) report.railRail = true;
    if (supplies.length > 0 && rails.has("RAIL GND")) report.railGround = true;
    if (group.filter((node) => outputs.has(node)).length > 1) report.outputsTied = true;
  }
  return report;
}

function withWire(plan: IGORPlan, from: string, to: string): IGORPlan {
  const draft = structuredClone(plan);
  draft.connections = [...draft.connections, { from, to }] as IGORPlan["connections"];
  return draft;
}

/** Copy of a push-pull output part on a fresh ref, with its own free GPIO pins. */
function withClonedOutputPart(plan: IGORPlan, pick: number): { plan: IGORPlan; a: string; b: string } | undefined {
  const outputs = pushPullOutputs(plan);
  if (outputs.length === 0) return undefined;
  const source = outputs[pick % outputs.length];
  const sourceRef = source.slice(0, source.indexOf("."));
  const sourcePin = source.slice(source.indexOf(".") + 1);
  const sourcePart = plan.parts.find((part) => part.ref === sourceRef);
  if (sourcePart === undefined) return undefined;

  const usedBoard = new Set(
    plan.connections.flatMap((c) => [c.from, c.to]).filter((e) => e.startsWith("board.")).map((e) => e.slice(6).toLowerCase()),
  );
  const free = board.planner.assignment_order.filter((label) => !usedBoard.has(label.toLowerCase()));
  const cloneRef = `U${plan.parts.length + 20}`;
  const draft = structuredClone(plan);
  draft.parts = [...draft.parts, { ...structuredClone(sourcePart), ref: cloneRef }] as IGORPlan["parts"];
  const added: Connection[] = [];
  for (const connection of plan.connections) {
    const involved = connection.from.startsWith(`${sourceRef}.`) || connection.to.startsWith(`${sourceRef}.`);
    if (!involved) continue;
    const copy = { from: connection.from, to: connection.to };
    for (const side of ["from", "to"] as const) {
      if (copy[side].startsWith(`${sourceRef}.`)) copy[side] = `${cloneRef}.${copy[side].slice(sourceRef.length + 1)}`;
    }
    for (const side of ["from", "to"] as const) {
      const node = copy[side].startsWith("board.") ? nodeOf(copy[side]) : "";
      if (node.startsWith("BOARD ")) {
        const label = free.shift();
        if (label === undefined) return undefined;
        copy[side] = `board.${label}`;
      }
    }
    added.push(copy);
  }
  draft.connections = [...draft.connections, ...added] as IGORPlan["connections"];
  return { plan: draft, a: source, b: `${cloneRef}.${sourcePin}` };
}

type ShortKind = "rail-rail" | "rail-ground" | "through-parts" | "outputs-tied";

interface Injected {
  kind: ShortKind;
  plan: IGORPlan;
}

function inject(plan: IGORPlan, kind: ShortKind, pick: number): Injected {
  switch (kind) {
    case "outputs-tied": {
      const cloned = withClonedOutputPart(plan, pick);
      if (cloned !== undefined) return { kind, plan: withWire(cloned.plan, cloned.a, cloned.b) };
      return inject(plan, "rail-ground", pick);
    }
    case "through-parts": {
      // Join two part pins that sit in nets holding different rails.
      const groups = components(plan);
      const railsOf = (group: string[]): Set<string> => new Set(group.filter((node) => node.startsWith("RAIL ")));
      const pins = groups
        .map((group) => ({ rails: railsOf(group), pins: group.filter((node) => !node.startsWith("RAIL ") && !node.startsWith("BOARD ")) }))
        .filter((entry) => entry.rails.size > 0 && entry.pins.length > 0);
      const pairs: Array<[string, string]> = [];
      for (const left of pins) {
        for (const right of pins) {
          if (left === right) continue;
          if (![...left.rails].every((rail) => right.rails.has(rail)) || right.rails.size !== left.rails.size) {
            pairs.push([left.pins[0], right.pins[0]]);
          }
        }
      }
      const pair = pairs[pick % Math.max(pairs.length, 1)];
      if (pair === undefined) return inject(plan, "rail-rail", pick);
      return { kind, plan: withWire(plan, pair[0], pair[1]) };
    }
    case "rail-ground": {
      const rail = pick % 2 === 0 ? PIN_3V3 : PIN_5V;
      const ground = groundHeaders[pick % groundHeaders.length] ?? PIN_GND;
      return { kind, plan: withWire(plan, `board.${rail}`, `board.${ground}`) };
    }
    case "rail-rail":
      return { kind, plan: withWire(plan, `board.${PIN_3V3}`, `board.${PIN_5V}`) };
  }
}

/** Plans that already hold output pins get a clone, so an output tie is always possible. */
const arbInjected: fc.Arbitrary<Injected> = arbRulePlan(real.library).chain((plan) =>
  fc
    .tuple(fc.constantFrom<ShortKind>("rail-rail", "rail-ground", "through-parts", "outputs-tied"), fc.nat(1000))
    .map(([kind, pick]) => inject(plan, kind, pick)),
);

describe("Property 7: P3a, supplies and outputs never short", () => {
  it("any injected short gives at least one blocker", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbInjected, ({ kind, plan }) => {
        // The oracle must see the short before the code under test is asked.
        const shorts = findShorts(plan);
        const oracleSaysShort = shorts.railRail || shorts.railGround || shorts.outputsTied;
        fc.pre(oracleSaysShort);

        const result = checkPlan(plan, context);
        const blockers = result.problems.filter((problem) => problem.severity === "blocker");
        expect(blockers.length, `kind ${kind}: no blocker for a short`).toBeGreaterThan(0);
        expect(result.buildable).toBe(false);

        // The named finding, unless a refusal decided first and returned only refusals.
        const refused = blockers.some((problem) => problem.code.startsWith("REFUSED_"));
        if (!refused) {
          const codes = new Set(blockers.map((problem) => problem.code));
          if (shorts.railRail || shorts.railGround) expect(codes.has("SUPPLY_SHORT")).toBe(true);
          if (shorts.outputsTied) expect(codes.has("OUTPUT_CONFLICT")).toBe(true);
        }
      }),
      fcParams(),
    );
  });

  it("the output-tie fault is reachable (generator sanity)", () => {
    let tied = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), fc.nat(1000), (plan, pick) => {
        if (findShorts(inject(plan, "outputs-tied", pick).plan).outputsTied) tied += 1;
      }),
      { numRuns: 300 },
    );
    expect(tied).toBeGreaterThan(0);
  });

  it("the targeted rail faults always reach the oracle (generator sanity)", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library), fc.constantFrom<ShortKind>("rail-rail", "rail-ground"), (plan, kind) => {
        const shorts = findShorts(inject(plan, kind, 0).plan);
        expect(kind === "rail-rail" ? shorts.railRail : shorts.railGround).toBe(true);
      }),
      { numRuns: 50 },
    );
  });
});
