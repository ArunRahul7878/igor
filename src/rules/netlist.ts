/**
 * Netlist (Requirement 3): union-find over the resolved connections.
 * Passives never merge nets; only a connection joins two nodes.
 * Net names depend only on members. Maps are turned into sorted arrays at the
 * result boundary, so results are plain JSON and independent of input order.
 */
import { defaultSeverity } from "./problems";
import type { ProblemCode } from "./problems";
import type { NodeKey, ResolvedPlan } from "./resolve";
import type { Rule } from "./runner";
import type { Net, NetClass, Netlist, Problem } from "./types";

export const NETLIST_RULE_ID = "netlist";

/** Code-unit comparison: the same order on every machine. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

class UnionFind {
  private readonly parent = new Map<string, string>();

  add(key: string): void {
    if (!this.parent.has(key)) this.parent.set(key, key);
  }

  find(key: string): string {
    let root = key;
    for (;;) {
      const up = this.parent.get(root);
      if (up === undefined || up === root) break;
      root = up;
    }
    // Path compression.
    let node = key;
    while (node !== root) {
      const up = this.parent.get(node) ?? root;
      this.parent.set(node, root);
      node = up;
    }
    return root;
  }

  union(a: string, b: string): void {
    this.add(a);
    this.add(b);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }

  keys(): string[] {
    return [...this.parent.keys()];
  }
}

const RAIL_PREFIX = "rail:";

function railsOf(members: readonly string[]): string[] {
  return members
    .filter((m) => m.startsWith(RAIL_PREFIX))
    .map((m) => m.slice(RAIL_PREFIX.length));
}

function classify(members: readonly string[]): NetClass {
  const rails = railsOf(members);
  if (rails.includes("GND")) return "ground";
  if (rails.includes("3V3")) return "supply-3v3";
  if (rails.includes("5V")) return "supply-5v";
  return "signal";
}

function nameOf(klass: NetClass, members: readonly string[]): string {
  switch (klass) {
    case "ground":
      return "GND";
    case "supply-3v3":
      return "3V3";
    case "supply-5v":
      return "5V";
    case "signal":
      return members[0];
  }
}

/** Builds the netlist of a resolved plan. Unresolved connection ends are skipped. */
export function buildNetlist(resolved: ResolvedPlan): Netlist {
  const uf = new UnionFind();

  // Every pin of every part is a node, so unconnected pins are their own net.
  for (const part of resolved.parts) {
    for (const pin of part.pins) uf.add(`part:${part.ref}.${pin.id}`);
  }
  for (const c of resolved.connections) {
    if (c.from !== null) uf.add(c.from.key);
    if (c.to !== null) uf.add(c.to.key);
    if (c.from !== null && c.to !== null) uf.union(c.from.key, c.to.key);
  }

  const groups = new Map<string, NodeKey[]>();
  for (const key of uf.keys()) {
    const root = uf.find(key);
    const list = groups.get(root);
    if (list === undefined) groups.set(root, [key]);
    else list.push(key);
  }

  const nets: Net[] = [];
  for (const list of groups.values()) {
    const members = [...list].sort(compareText);
    const klass = classify(members);
    nets.push({ name: nameOf(klass, members), klass, members });
  }
  nets.sort((a, b) => compareText(a.members[0], b.members[0]));
  return { nets };
}

/** Lookup from node key to the net that holds it. Not part of the JSON result. */
export function netOf(netlist: Netlist): ReadonlyMap<NodeKey, Net> {
  const map = new Map<NodeKey, Net>();
  for (const net of netlist.nets) {
    for (const member of net.members) map.set(member, net);
  }
  return map;
}

function problem(
  code: ProblemCode,
  parts: {
    refs?: string[];
    endpoints?: string[];
    message: string;
    reason: string;
  },
): Problem {
  return {
    code,
    severity: defaultSeverity(code),
    refs: [...(parts.refs ?? [])].sort(),
    endpoints: [...(parts.endpoints ?? [])].sort(),
    message: parts.message,
    reason: parts.reason,
    rule: NETLIST_RULE_ID,
    fix: null,
  };
}

/** Problems found in the netlist alone: supply shorts and bypassed passives. */
export function netlistProblems(
  resolved: ResolvedPlan,
  netlist: Netlist,
): Problem[] {
  const problems: Problem[] = [];
  const lookup = netOf(netlist);

  for (const net of netlist.nets) {
    const rails = railsOf(net.members);
    if (rails.length < 2) continue;
    problems.push(
      problem("SUPPLY_SHORT", {
        endpoints: net.members
          .filter((m) => m.startsWith(RAIL_PREFIX))
          .map((m) => {
            const label = resolved.board.power.rails.find(
              (r) => r.provides === m.slice(RAIL_PREFIX.length),
            )?.pin;
            return `board.${label ?? m.slice(RAIL_PREFIX.length)}`;
          }),
        message: `These wires join ${rails.join(" and ")} together, which is a short circuit and can destroy the board. Remove the wire that joins them.`,
        reason: `One net holds the rails ${rails.join(", ")}.`,
      }),
    );
  }

  for (const part of resolved.parts) {
    if (part.card === null) continue;
    if (part.card.interface.type !== "passive" || part.pins.length !== 2) {
      continue;
    }
    const a = lookup.get(`part:${part.ref}.${part.pins[0].id}`);
    const b = lookup.get(`part:${part.ref}.${part.pins[1].id}`);
    if (a === undefined || b === undefined || a !== b) continue;
    problems.push(
      problem("PART_BYPASSED", {
        refs: [part.ref],
        endpoints: part.pins.map((p) => `${part.ref}.${p.id}`),
        message: `Both ends of ${part.ref} go to the same place, so ${part.ref} does nothing. Move one end to where it should go.`,
        reason: `Both pins of ${part.ref} are in net ${a.name}.`,
      }),
    );
  }
  return problems;
}

/** The registered rule: reports what the netlist shows. */
export const netlistRule: Rule = {
  id: NETLIST_RULE_ID,
  run(model) {
    const resolved = model.resolution?.resolved ?? null;
    if (resolved === null || model.netlist === null) return {};
    return { problems: netlistProblems(resolved, model.netlist) };
  },
};
