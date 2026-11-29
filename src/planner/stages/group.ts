/**
 * Modules and their order (spec planner, Requirement 6.2, 6.3). Pure.
 *
 * A Module is one non-passive part (card `interface.type` other than `passive`)
 * with the passive parts that belong to it. Passives that share a signal net
 * form one cluster (a divider is one cluster). A cluster joins the lowest-ref
 * non-passive it shares a signal net with; when it shares none (a bulk
 * capacitor across VIN and GND, a pot between 3V3, GND and a board pin), its
 * pins connect only to rails and board pins, so it qualifies for every Module it
 * shares a rail with and joins the lowest-ref one (Glossary: "a passive that
 * touches several Modules joins the Module with the lowest part ref"). A cluster
 * that shares no net with any non-passive is a Module of its own, led by its
 * lowest ref.
 *
 * Order (6.3): a Module holding a host (`hosts` of its card) comes before the
 * Module of the part it hosts; otherwise by lead ref in code-unit order. Inside
 * a Module: the lead first, then the others by ref, hosts before their guests.
 * The host relation is re-derived from public plan data exactly as the rules'
 * gate generator derives it (`findHosts` in src/rules/gates/generate.ts).
 */
import { buildNetlist, netOf } from "../../rules";
import type { ResolvedPart, ResolvedPlan } from "../../rules";
import { compareText } from "../types";
import type { Module } from "../types";

export type { Module } from "../types";

function isPassive(part: ResolvedPart): boolean {
  return part.card !== null && part.card.interface.type === "passive";
}

/** Small union-find over part refs (not the rules' one, which unions netlist nodes). */
class RefSets {
  private readonly parent = new Map<string, string>();
  find(x: string): string {
    let r = x;
    while (this.parent.has(r) && this.parent.get(r) !== r) r = this.parent.get(r) as string;
    return r;
  }
  join(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    // The smaller ref becomes the root, so the result does not depend on input order.
    if (compareText(ra, rb) < 0) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

/** guest ref -> host ref: a passive wired straight to a pin its host's card `hosts` lists (lowest host ref wins). */
export function hostsOf(resolved: ResolvedPlan): Map<string, string> {
  const hostOf = new Map<string, string>();
  const byRef = new Map(resolved.parts.map((p) => [p.ref, p] as const));
  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    for (const [a, b] of [
      [c.from, c.to],
      [c.to, c.from],
    ] as const) {
      if (a.kind !== "part" || b.kind !== "part" || a.ref === undefined || b.ref === undefined || a.ref === b.ref) continue;
      const host = byRef.get(a.ref);
      const guest = byRef.get(b.ref);
      if (host?.card == null || guest?.card == null || a.pinId === undefined) continue;
      const kind = guest.card.interface.type === "passive" ? guest.card.interface.passive_kind : null;
      if (kind === null) continue;
      const pinId = a.pinId;
      const hosts = (host.card.hosts ?? []).some((h) => h.passive_kind === kind && Object.values(h.pin_map).includes(pinId));
      const known = hostOf.get(guest.ref);
      if (hosts && (known === undefined || compareText(host.ref, known) < 0)) hostOf.set(guest.ref, host.ref);
    }
  }
  return hostOf;
}

/** Requirement 6.2, 6.3: the Modules of a plan, in Stage order. */
export function groupModules(resolved: ResolvedPlan): Module[] {
  const lookup = netOf(buildNetlist(resolved));
  const parts = [...resolved.parts].sort((a, b) => compareText(a.ref, b.ref));
  const passive = new Set(parts.filter(isPassive).map((p) => p.ref));

  // Refs on each net, split by signal and rail nets.
  const signalRefs = new Map<string, Set<string>>();
  const railRefs = new Map<string, Set<string>>();
  for (const part of parts) {
    for (const pin of part.pins) {
      const net = lookup.get(`part:${part.ref}.${pin.id}`);
      if (net === undefined) continue;
      const into = net.klass === "signal" ? signalRefs : railRefs;
      const set = into.get(net.name) ?? new Set<string>();
      set.add(part.ref);
      into.set(net.name, set);
    }
  }

  // Passive clusters: passives sharing a signal net.
  const clusters = new RefSets();
  for (const refs of signalRefs.values()) {
    const ps = [...refs].filter((r) => passive.has(r)).sort(compareText);
    for (const r of ps.slice(1)) clusters.join(ps[0], r);
  }
  const touching = (refs: ReadonlySet<string>, nets: ReadonlyMap<string, Set<string>>): string[] => {
    const out = new Set<string>();
    for (const members of nets.values()) {
      if (![...members].some((r) => refs.has(r))) continue;
      for (const r of members) if (!passive.has(r)) out.add(r);
    }
    return [...out].sort(compareText);
  };

  const members = new Map<string, string[]>(); // lead -> refs
  for (const p of parts) if (!passive.has(p.ref)) members.set(p.ref, [p.ref]);
  const byCluster = new Map<string, string[]>();
  for (const r of [...passive].sort(compareText)) {
    const root = clusters.find(r);
    byCluster.set(root, [...(byCluster.get(root) ?? []), r]);
  }
  for (const [root, refs] of [...byCluster.entries()].sort((a, b) => compareText(a[0], b[0]))) {
    const set = new Set(refs);
    const lead = touching(set, signalRefs)[0] ?? touching(set, railRefs)[0] ?? root;
    members.set(lead, [...(members.get(lead) ?? []), ...refs]);
  }

  const hostOf = hostsOf(resolved);
  const modules: Module[] = [...members.entries()].map(([leadRef, refs]) => ({ leadRef, refs: orderInside(leadRef, refs, hostOf) }));
  return orderModules(modules, hostOf);
}

/** Lead first, then by ref, with every host before its guests. */
function orderInside(lead: string, refs: readonly string[], hostOf: ReadonlyMap<string, string>): string[] {
  const rest = [...new Set(refs)].filter((r) => r !== lead).sort(compareText);
  const out = [lead];
  const pending = [...rest];
  while (pending.length > 0) {
    const i = pending.findIndex((r) => {
      const host = hostOf.get(r);
      return host === undefined || !pending.includes(host);
    });
    // A host cycle cannot come from card data (only passives are hosted); fall back to ref order.
    const [next] = pending.splice(i < 0 ? 0 : i, 1);
    out.push(next);
  }
  return out;
}

/** Topological order by host -> guest Module, ties by lead ref. */
function orderModules(modules: readonly Module[], hostOf: ReadonlyMap<string, string>): Module[] {
  const moduleOf = new Map<string, string>();
  for (const m of modules) for (const r of m.refs) moduleOf.set(r, m.leadRef);
  const before = new Map<string, Set<string>>(); // lead -> leads that must come first
  for (const [guest, host] of hostOf) {
    const g = moduleOf.get(guest);
    const h = moduleOf.get(host);
    if (g === undefined || h === undefined || g === h) continue;
    before.set(g, new Set([...(before.get(g) ?? []), h]));
  }
  const pending = [...modules].sort((a, b) => compareText(a.leadRef, b.leadRef));
  const out: Module[] = [];
  const done = new Set<string>();
  while (pending.length > 0) {
    let i = pending.findIndex((m) => [...(before.get(m.leadRef) ?? [])].every((h) => done.has(h)));
    if (i < 0) i = 0;
    const [next] = pending.splice(i, 1);
    out.push(next);
    done.add(next.leadRef);
  }
  return out;
}
