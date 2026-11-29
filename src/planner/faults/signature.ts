/**
 * Fault signatures (spec planner, Requirement 10.4-10.7). Pure.
 *
 * A gate's signature is every fault of its stage or an earlier stage that is
 * already built at the moment the gate is read, and for which the naive meter,
 * reading the gate's probe holes on the faulted build, gives a decided reading
 * outside the gate's interval (`readingDisjoint`, the test of the rules'
 * `gateClaims`). Ordered by the fixed rank of the fault kind, then by fault id
 * (10.5). Self-test, label-confirm, bound and rail-voltage gates, and part-alone
 * gates (read on the part alone, before any wire can be wrong), get none (10.7).
 */
import type { FaultEntry, GuideGate } from "../../parts";
import { readingDisjoint, readingMatches } from "../../rules";
import type { Reading } from "../../rules";
import { circuitOf, metered } from "../gates/as-built";
import type { MeteredCircuit } from "../gates/as-built";
import { circuitAtRead } from "../gates/place";
import type { GateRead } from "../gates/place";
import { isMeterKind, readAt } from "../gates/reading";
import type { Moment } from "../gates/timeline";
import { Timeline } from "../gates/timeline";
import { compareText } from "../types";
import { faultSentence } from "../words";
import type { FaultWordsContext } from "../words";
import { FAULT_RANK, applyFault } from "./enumerate";
import type { Fault } from "./enumerate";

/** Faulted circuits, built once per moment and fault and shared by every gate read there. */
export class FaultBench {
  private readonly cache = new Map<string, MeteredCircuit>();
  constructor(readonly timeline: Timeline) {}

  /** True when the fault's wire or part is in at this moment. */
  applies(fault: Fault, m: Moment): boolean {
    const s = this.timeline.indexOf(fault.stage);
    if (s < m.stage) return true;
    if (s > m.stage || m.k < 0) return false;
    const placed = this.timeline.stages[s].wires.slice(0, m.k);
    return fault.needs.every((w) => placed.includes(w));
  }

  faulted(fault: Fault, m: Moment, held: readonly [string, string][] = []): MeteredCircuit {
    const make = () => metered(circuitOf(applyFault(this.timeline.build(m), fault.change), this.timeline.elements, held));
    if (held.length > 0) return make();
    const key = `${m.stage}:${m.k}|${fault.id}`;
    const known = this.cache.get(key);
    if (known !== undefined) return known;
    const c = make();
    this.cache.set(key, c);
    return c;
  }
}

/** Gates that get a signature: meter kinds read on the build (not part-alone). */
export function signs(read: GateRead): boolean {
  return isMeterKind(read.gate.kind) && read.gate.expect !== null && read.alone === null && read.moment.k >= 0;
}

/** The faulted reading when `read` catches `fault`, else null. */
export function catches(read: GateRead, fault: Fault, bench: FaultBench): Reading | null {
  const expect = read.gate.expect;
  if (!signs(read) || expect === null || !bench.applies(fault, read.moment)) return null;
  const r = readAt(read.mode, read.points, bench.faulted(fault, read.moment, read.held));
  return readingDisjoint(r, expect) ? r : null;
}

/** Requirement 10.4-10.7: every read with its gate's `fault_signature` filled in. */
export function buildSignatures(
  reads: readonly GateRead[],
  faultsByStage: ReadonlyMap<string, readonly Fault[]>,
  bench: FaultBench,
  words: FaultWordsContext,
): GateRead[] {
  const all = [...faultsByStage.values()].flat();
  return reads.map((read) => {
    if (!signs(read)) return { ...read, gate: { ...read.gate, fault_signature: [] } };
    const expect = read.gate.expect;
    const normal = readAt(read.mode, read.points, circuitAtRead(read, bench.timeline));
    if (expect === null || !readingMatches(normal, expect)) {
      throw new Error(`gate ${read.gate.id} does not read inside its interval where it is placed`);
    }
    return { ...read, gate: { ...read.gate, fault_signature: signatureOf(read, all, bench, words) } };
  });
}

export function signatureOf(read: GateRead, faults: readonly Fault[], bench: FaultBench, words: FaultWordsContext): FaultEntry[] {
  const hits: { fault: Fault; reading: Reading }[] = [];
  for (const f of faults) {
    const r = catches(read, f, bench);
    if (r !== null) hits.push({ fault: f, reading: r });
  }
  hits.sort((x, y) => FAULT_RANK[x.fault.klass] - FAULT_RANK[y.fault.klass] || compareText(x.fault.id, y.fault.id));
  return hits.map(({ fault, reading }) => entryOf(fault, reading, words));
}

export function entryOf(fault: Fault, reading: Reading, words: FaultWordsContext): FaultEntry {
  const { sentence, fix } = faultSentence(fault, words);
  const entry: FaultEntry = {
    rank: FAULT_RANK[fault.klass],
    id: fault.id,
    sentence,
    fix,
    kind: fault.klass,
    suspect: fault.suspect,
    should_be: fault.should_be,
    moved_to: fault.moved_to,
  };
  const shown = shownReading(reading);
  if (shown !== null) entry.faulted_reading = shown;
  return entry;
}

/**
 * The faulted reading in the schema's shape. An open resistance (no path, so
 * infinite ohms) is `{ kind: "open" }`: the meter shows OL. A range with only an
 * infinite upper end is left out, JSON has no infinity.
 */
function shownReading(r: Reading): FaultEntry["faulted_reading"] | null {
  switch (r.kind) {
    case "continuity":
      return { kind: "continuity", value: r.value };
    case "diode":
      return { kind: "diode", conducts: r.conducts };
    case "resistance":
      if (r.min === Infinity) return { kind: "open" };
      return Number.isFinite(r.min) && Number.isFinite(r.max) ? { kind: "resistance", min: r.min, max: r.max } : null;
    default:
      return null;
  }
}

/** Gates whose signature holds the fault. */
export function gatesCatching(gates: readonly GuideGate[], faultId: string): GuideGate[] {
  return gates.filter((g) => g.fault_signature.some((e) => e.id === faultId));
}
