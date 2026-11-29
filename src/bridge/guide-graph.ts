/**
 * The electrical connectivity of a build guide, read from its placements and
 * wires with the planner's breadboard model (`stripOf`): holes in one strip are
 * one node, a wire joins two strips, the holes of one part pin are one node. Two
 * terminal passives (resistors, capacitors) are edges between nodes, so a walk
 * can pass through a series resistor or a divider. Also the same walk over the
 * plan's own connections, to know which part pins the plan puts on a GPIO.
 *
 * Pure. Names no part id: a passive is any card whose `interface.type` is
 * `passive` with exactly two pins.
 */
import type { BoardPin, IGORBoardProfile, IGORPartCard, IGORPlan, Library, Pin } from "../parts";
import { stripOf } from "../planner";
import type { BuildGuide } from "../planner";
import { resolvePlan } from "../rules";
import type { ResolvedPart } from "../rules";

class UnionFind {
  private readonly parent = new Map<string, string>();
  find(k: string): string {
    if (!this.parent.has(k)) {
      this.parent.set(k, k);
      return k;
    }
    let root = k;
    while (this.parent.get(root) !== root) root = this.parent.get(root) as string;
    let cur = k;
    while (cur !== root) {
      const next = this.parent.get(cur) as string;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

/** A board header pin in a node. */
export interface HeaderHit {
  header: string;
  label: string;
  gpio: number | null;
  pin: BoardPin;
}

export function isTwoTerminalPassive(card: IGORPartCard | null, pins: readonly Pin[]): boolean {
  return card !== null && card.interface.type === "passive" && pins.length === 2;
}

export function isResistor(card: IGORPartCard | null): boolean {
  return card !== null && card.interface.type === "passive" && (card.interface as { passive_kind?: string }).passive_kind === "resistor";
}

function isSupply(pin: BoardPin): boolean {
  return pin.gpio === null;
}

export function isSupply3v3(pin: BoardPin): boolean {
  return pin.roles.includes("supply-3v3");
}

/** Connectivity of nodes with header pins and passive edges, shared by the guide and plan walks. */
export class NodeGraph {
  private readonly uf = new UnionFind();
  private readonly headerKeys: { key: string; hit: HeaderHit }[] = [];
  private readonly passiveEdges: { a: string; b: string; ref: string; resistor: boolean }[] = [];
  private readonly pinKeys = new Map<string, string>();

  join(a: string, b: string): void {
    this.uf.union(a, b);
  }
  addPin(ref: string, pinId: string, key: string): void {
    const k = `pin:${ref}.${pinId}`;
    this.pinKeys.set(`${ref}.${pinId}`, k);
    this.uf.union(k, key);
  }
  addHeader(key: string, hit: HeaderHit): void {
    this.headerKeys.push({ key, hit });
    this.uf.find(key);
  }
  addPassive(ref: string, a: string, b: string, resistor: boolean): void {
    this.passiveEdges.push({ a, b, ref, resistor });
  }

  nodeOfPin(ref: string, pinId: string): string | null {
    const k = this.pinKeys.get(`${ref}.${pinId}`);
    return k === undefined ? null : this.uf.find(k);
  }

  headersOf(node: string): HeaderHit[] {
    return this.headerKeys.filter((h) => this.uf.find(h.key) === node).map((h) => h.hit);
  }

  private edgesFrom(node: string): { to: string; ref: string; resistor: boolean }[] {
    const out: { to: string; ref: string; resistor: boolean }[] = [];
    for (const e of this.passiveEdges) {
      const a = this.uf.find(e.a);
      const b = this.uf.find(e.b);
      if (a === node && b !== node) out.push({ to: b, ref: e.ref, resistor: e.resistor });
      else if (b === node && a !== node) out.push({ to: a, ref: e.ref, resistor: e.resistor });
    }
    return out;
  }

  /**
   * The board GPIO header pins a node reaches: the node's own GPIO headers, or
   * else those found by passing through passives. The walk stops at a node that
   * holds a GPIO header and at a node that holds a supply or control header, so it
   * never crosses a rail (two pull-ups on one rail do not join SDA to SCL).
   */
  gpiosReached(start: string): HeaderHit[] {
    const seen = new Set<string>([start]);
    const queue = [start];
    const found: HeaderHit[] = [];
    while (queue.length > 0) {
      const n = queue.shift()!;
      const hits = this.headersOf(n);
      const gpios = hits.filter((h) => h.gpio !== null);
      if (gpios.length > 0) {
        for (const g of gpios) if (!found.some((f) => f.gpio === g.gpio)) found.push(g);
        continue;
      }
      if (hits.some((h) => isSupply(h.pin))) continue;
      for (const e of this.edgesFrom(n)) {
        if (seen.has(e.to)) continue;
        seen.add(e.to);
        queue.push(e.to);
      }
    }
    return found;
  }

  /** True when a resistor joins this node straight to a 3V3 supply node (an external pull-up). */
  hasPullUpTo3v3(node: string): boolean {
    return this.edgesFrom(node).some((e) => e.resistor && this.headersOf(e.to).some((h) => isSupply3v3(h.pin)));
  }
}

function boardPinByHeader(profile: IGORBoardProfile, header: string, label: string): BoardPin | undefined {
  return profile.pins.find((p) => p.header === header && p.label === label);
}

/** Resolved parts of the plan by ref (variant pins, card), or null when the board is unknown. */
export function resolvedParts(plan: IGORPlan, library: Library): Map<string, ResolvedPart> | null {
  const r = resolvePlan(plan, library);
  if (r.resolved === null) return null;
  return new Map(r.resolved.parts.map((p) => [p.ref, p]));
}

/** The guide's connectivity: strips, wires, part pins, header pins, passives. */
export function guideGraph(guide: BuildGuide, parts: ReadonlyMap<string, ResolvedPart>, profile: IGORBoardProfile): NodeGraph {
  const g = new NodeGraph();
  for (const pl of guide.placements) {
    for (const h of pl.holes) {
      const strip = `strip:${stripOf(h.hole)}`;
      if (pl.kind === "board" || pl.ref === null) {
        const dot = h.pin_id.indexOf(".");
        const header = dot < 0 ? "" : h.pin_id.slice(0, dot);
        const label = dot < 0 ? h.pin_id : h.pin_id.slice(dot + 1);
        const pin = boardPinByHeader(profile, header, label);
        if (pin !== undefined) g.addHeader(strip, { header, label, gpio: pin.gpio, pin });
        else g.join(`hole:${h.pin_id}`, strip);
      } else {
        g.addPin(pl.ref, h.pin_id, strip);
      }
    }
  }
  for (const w of guide.wires) g.join(`strip:${stripOf(w.from)}`, `strip:${stripOf(w.to)}`);
  for (const p of parts.values()) {
    if (!isTwoTerminalPassive(p.card, p.pins)) continue;
    const [a, b] = p.pins;
    g.addPassive(p.ref, `pin:${p.ref}.${a!.id}`, `pin:${p.ref}.${b!.id}`, isResistor(p.card));
  }
  return g;
}

/** The plan's own connectivity (its `connections`), for which pins the plan puts on a GPIO. */
export function planGraph(plan: IGORPlan, library: Library, profile: IGORBoardProfile): NodeGraph | null {
  const r = resolvePlan(plan, library);
  if (r.resolved === null) return null;
  const g = new NodeGraph();
  const boardKey = (label: string) => `board:${label}`;
  const seenLabels = new Set<string>();
  const addBoard = (label: string) => {
    if (seenLabels.has(label)) return;
    seenLabels.add(label);
    const pin = profile.pins.find((p) => p.label === label);
    if (pin !== undefined) g.addHeader(boardKey(label), { header: pin.header, label, gpio: pin.gpio, pin });
  };
  for (const c of r.resolved.connections) {
    const keys: string[] = [];
    for (const e of [c.from, c.to]) {
      if (e === null) continue;
      if (e.kind === "part" && e.ref !== undefined && e.pinId !== undefined) {
        g.addPin(e.ref, e.pinId, `ep:${e.ref}.${e.pinId}`);
        keys.push(`ep:${e.ref}.${e.pinId}`);
      } else if (e.label !== undefined) {
        addBoard(e.label);
        keys.push(boardKey(e.label));
      }
    }
    if (keys.length === 2) g.join(keys[0]!, keys[1]!);
  }
  for (const p of r.resolved.parts) {
    if (!isTwoTerminalPassive(p.card, p.pins)) continue;
    const [a, b] = p.pins;
    g.addPassive(p.ref, `pin:${p.ref}.${a!.id}`, `pin:${p.ref}.${b!.id}`, isResistor(p.card));
  }
  return g;
}
