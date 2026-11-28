import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 3: Netlist equals a naive walk
/**
 * **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
 *
 * Oracle: a depth-first walk over the connection graph, written here. Node names are
 * worked out in the test from the board profile and the cards, not taken from the code
 * under test.
 */

const real = loadRealLibrary();
const board = real.boards[0];
const flash = new Set(board.mcu.flash_gpio);
const boardLabels = board.pins.filter((pin) => pin.gpio === null || !flash.has(pin.gpio)).map((pin) => pin.label);
const context = { library: real.library, validator: real.validator };

/** Graph node for a plan endpoint. Every ground header pin is one node, so is each rail. */
function nodeOf(endpoint: string): string {
  const dot = endpoint.indexOf(".");
  const owner = endpoint.slice(0, dot);
  const name = endpoint.slice(dot + 1);
  if (owner !== "board") return `${owner}.${name}`;
  const pin = board.pins.find((candidate) => candidate.label.toLowerCase() === name.toLowerCase());
  if (pin === undefined) throw new Error(`no board pin ${name}`);
  const rail = board.power.rails.find((candidate) => candidate.pin.toLowerCase() === pin.label.toLowerCase());
  if (rail !== undefined) return `RAIL ${rail.provides}`;
  if (pin.kind === "ground") return "RAIL GND";
  return `BOARD ${pin.label}`;
}

function partPinNodes(plan: IGORPlan): string[] {
  const nodes: string[] = [];
  for (const part of plan.parts) {
    const card = real.library.partCards.get(part.part)?.card;
    if (card === undefined) continue;
    const variant = card.variants?.find((candidate) => candidate.id === part.variant);
    for (const pin of variant?.pins ?? card.pins) nodes.push(`${part.ref}.${pin.id}`);
  }
  return nodes;
}

/** Component label for every node, by depth-first walk. */
function walk(nodes: string[], edges: Array<[string, string]>): Map<string, number> {
  const adjacent = new Map<string, string[]>();
  for (const node of nodes) adjacent.set(node, []);
  for (const [a, b] of edges) {
    adjacent.get(a)?.push(b);
    adjacent.get(b)?.push(a);
  }
  const label = new Map<string, number>();
  let next = 0;
  for (const start of nodes) {
    if (label.has(start)) continue;
    const stack = [start];
    label.set(start, next);
    while (stack.length > 0) {
      const here = stack.pop() as string;
      for (const there of adjacent.get(here) ?? []) {
        if (label.has(there)) continue;
        label.set(there, next);
        stack.push(there);
      }
    }
    next += 1;
  }
  return label;
}

/** A valid plan plus a few random extra wires between its pins and any board pin. */
const arbPlanWithWires = arbRulePlan(real.library, 3).chain((plan) => {
  const pool = [...partPinNodes(plan), ...boardLabels.map((label) => `board.${label}`)];
  return fc
    .array(fc.tuple(fc.nat(pool.length - 1), fc.nat(pool.length - 1)), { maxLength: 4 })
    .map((pairs) => {
      const extra = pairs
        .filter(([a, b]) => pool[a] !== pool[b])
        .map(([a, b]) => ({ from: pool[a], to: pool[b] }));
      return { ...plan, connections: [...plan.connections, ...extra] } as IGORPlan;
    });
});

describe("Property 3: netlist equals a naive walk", () => {
  it("same net exactly when a walk joins them; rails, ground and classes hold", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbPlanWithWires, (plan) => {
        const result = checkPlan(plan, context);
        expect(result.netlist).not.toBeNull();
        const nets = result.netlist?.nets ?? [];

        const edges = plan.connections.map((c): [string, string] => [nodeOf(c.from), nodeOf(c.to)]);
        const nodes = [...new Set([...partPinNodes(plan), ...edges.flat()])];
        const component = walk(nodes, edges);

        // Map each code node to the net that holds it.
        const keyOf = (node: string): string => {
          if (node.startsWith("RAIL ")) return `rail:${node.slice(5)}`;
          if (node.startsWith("BOARD ")) return `board:${node.slice(6)}`;
          return `part:${node}`;
        };
        const netIndex = new Map<string, number>();
        nets.forEach((net, index) => {
          for (const member of net.members) {
            // A node sits in exactly one net.
            expect(netIndex.has(member)).toBe(false);
            netIndex.set(member, index);
          }
        });
        for (const node of nodes) expect(netIndex.has(keyOf(node))).toBe(true);

        // Same net iff same walk component. Covers 3.1, the passive pins of 3.3, and rail separation of 3.2.
        for (let i = 0; i < nodes.length; i += 1) {
          for (let j = i + 1; j < nodes.length; j += 1) {
            const sameNet = netIndex.get(keyOf(nodes[i])) === netIndex.get(keyOf(nodes[j]));
            expect(sameNet).toBe(component.get(nodes[i]) === component.get(nodes[j]));
          }
        }

        // The two pins of a resistor are in one net only when a walk joins them.
        for (const part of plan.parts) {
          const card = real.library.partCards.get(part.part)?.card;
          if (card === undefined || card.interface.type !== "passive") continue;
          const pins = card.pins.map((pin) => `${part.ref}.${pin.id}`);
          if (pins.length !== 2) continue;
          expect(netIndex.get(keyOf(pins[0])) === netIndex.get(keyOf(pins[1]))).toBe(
            component.get(pins[0]) === component.get(pins[1]),
          );
        }

        // Every ground header pin in the plan is the one ground net.
        const groundNodes = nodes.filter((node) => node === "RAIL GND");
        const groundNets = nets.filter((net) => net.members.includes("rail:GND"));
        expect(groundNets.length).toBeLessThanOrEqual(1);
        if (groundNodes.length > 0) expect(groundNets.length).toBe(1);

        // Exactly one class per net, consistent with its rail members.
        for (const net of nets) {
          const rails = net.members.filter((m) => m.startsWith("rail:")).map((m) => m.slice(5));
          const expected = rails.includes("GND")
            ? "ground"
            : rails.includes("3V3")
              ? "supply-3v3"
              : rails.includes("5V")
                ? "supply-5v"
                : "signal";
          expect(net.klass).toBe(expected);
        }
      }),
      fcParams(),
    );
  });
});
