/**
 * The build step by step (spec planner, Glossary: As_Built_Circuit). Pure.
 *
 * A moment of the build is a stage and a count `k`: `k = -1` is before the
 * stage's parts go in (where its part-alone gates are read), `k = 0` is after
 * its parts and before its first wire, `k = n` after its n-th wire. Gates do not
 * change the circuit, so these moments are all a gate can be read at.
 */
import type { Placement, Wire } from "../../parts";
import { buildOf, circuitOf, metered } from "./as-built";
import type { Build, Elements, MeteredCircuit } from "./as-built";
import type { StageDraft } from "../stages/steps";

export interface Moment {
  stage: number;
  k: number;
}

export class Timeline {
  private readonly cache = new Map<string, MeteredCircuit>();
  private readonly builds = new Map<string, Build>();

  constructor(
    readonly stages: readonly StageDraft[],
    readonly placements: readonly Placement[],
    readonly wires: readonly Wire[],
    readonly headers: Build["headers"],
    readonly elements: Elements,
  ) {}

  indexOf(stageId: string): number {
    const i = this.stages.findIndex((s) => s.id === stageId);
    if (i < 0) throw new Error(`no stage ${stageId}`);
    return i;
  }

  /** Last moment of a stage's wiring: every wire of the stage placed. */
  end(stage: number): Moment {
    return { stage, k: this.stages[stage].wires.length };
  }

  /** Parts and wires placed at a moment. */
  placedAt(m: Moment): { refs: string[]; wires: string[] } {
    const refs: string[] = [];
    const wires: string[] = [];
    for (let i = 0; i < m.stage; i++) {
      refs.push(...this.stages[i].refs);
      wires.push(...this.stages[i].wires);
    }
    const here = this.stages[m.stage];
    if (m.k >= 0) refs.push(...here.refs);
    if (m.k > 0) wires.push(...here.wires.slice(0, m.k));
    return { refs, wires };
  }

  build(m: Moment): Build {
    const key = `${m.stage}:${m.k}`;
    const known = this.builds.get(key);
    if (known !== undefined) return known;
    const { refs, wires } = this.placedAt(m);
    const b = buildOf(this.headers, this.placements, this.wires, refs, wires);
    this.builds.set(key, b);
    return b;
  }

  /** The metered circuit at a moment, with any held joins. Cached when nothing is held. */
  at(m: Moment, held: readonly [string, string][] = []): MeteredCircuit {
    if (held.length > 0) return metered(circuitOf(this.build(m), this.elements, held));
    const key = `${m.stage}:${m.k}`;
    const known = this.cache.get(key);
    if (known !== undefined) return known;
    const c = metered(circuitOf(this.build(m), this.elements));
    this.cache.set(key, c);
    return c;
  }

  /** True when moment `a` is not after moment `b`. */
  static notAfter(a: Moment, b: Moment): boolean {
    return a.stage < b.stage || (a.stage === b.stage && a.k <= b.k);
  }
}
