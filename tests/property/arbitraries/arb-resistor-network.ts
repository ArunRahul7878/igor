/**
 * Random resistor networks with at least one ideal voltage source, for P7
 * (spec 5, virtual-lab, task 3.3). Node `n0` is the reference.
 *
 * `arbResistorNetwork()` draws ordinary networks (they may still contain a
 * source loop or an island by chance); `arbSingularNetwork()` builds one that is
 * singular on purpose (a source shorted by a wire, two parallel sources of
 * different voltage, a loop of sources), labelled with how it was made.
 */
import fc from "fast-check";

export interface NetResistor {
  a: string;
  b: string;
  ohms: number;
}
export interface NetSource {
  plus: string;
  minus: string;
  v: number;
}
export interface NetWire {
  a: string;
  b: string;
}

export interface ResistorNetwork {
  nodes: string[];
  reference: string;
  resistors: NetResistor[];
  sources: NetSource[];
  wires: NetWire[];
  /** How a deliberately singular network was made, or null. */
  singular: null | "shorted-source" | "parallel-sources" | "source-loop";
}

const node = (i: number) => `n${i}`;

/** Resistances from 1 ohm to 1 megohm, spread over the decades. */
const arbOhms = fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 100, max: 999 })).map(([e, m]) => (m / 100) * 10 ** e);
/** Source voltages from -12 V to 12 V in millivolt steps. */
const arbVolts = fc.integer({ min: -12000, max: 12000 }).map((mv) => mv / 1000);

function arbPair(n: number): fc.Arbitrary<[number, number]> {
  return fc.tuple(fc.integer({ min: 0, max: n - 1 }), fc.integer({ min: 0, max: n - 1 })).filter(([a, b]) => a !== b);
}

export function arbResistorNetwork(): fc.Arbitrary<ResistorNetwork> {
  return fc.integer({ min: 2, max: 9 }).chain((n) =>
    fc
      .record({
        // A spanning chain of resistors makes most draws connected; extra resistors add parallel paths.
        chain: fc.array(arbOhms, { minLength: n - 1, maxLength: n - 1 }),
        dropChain: fc.array(fc.boolean(), { minLength: n - 1, maxLength: n - 1 }),
        extra: fc.array(fc.tuple(arbPair(n), arbOhms), { maxLength: 2 * n }),
        sources: fc.array(fc.tuple(arbPair(n), arbVolts), { minLength: 1, maxLength: 3 }),
        wires: fc.array(arbPair(n), { maxLength: 2 }),
      })
      .map(({ chain, dropChain, extra, sources, wires }) => {
        const resistors: NetResistor[] = [];
        chain.forEach((ohms, i) => {
          // Rarely leave a chain link out, so islands and floating nodes appear too.
          if (!dropChain[i] || i % 3 !== 0) resistors.push({ a: node(i), b: node(i + 1), ohms });
        });
        for (const [[a, b], ohms] of extra) resistors.push({ a: node(a), b: node(b), ohms });
        return {
          nodes: Array.from({ length: n }, (_, i) => node(i)),
          reference: node(0),
          resistors,
          sources: sources.map(([[p, m], v]) => ({ plus: node(p), minus: node(m), v })),
          wires: wires.map(([a, b]) => ({ a: node(a), b: node(b) })),
          singular: null,
        };
      }),
  );
}

export function arbSingularNetwork(): fc.Arbitrary<ResistorNetwork> {
  return fc
    .tuple(arbResistorNetwork(), fc.constantFrom("shorted-source", "parallel-sources", "source-loop") as fc.Arbitrary<"shorted-source" | "parallel-sources" | "source-loop">, arbVolts, arbVolts, arbVolts)
    .map(([net, how, v1, v2, v3]) => {
      // Built in the reference's component: n0 to n1 is always joined by a source here.
      const sources = [...net.sources];
      const wires = [...net.wires];
      if (how === "shorted-source") {
        sources.push({ plus: "n0", minus: "n1", v: v1 === 0 ? 1 : v1 });
        wires.push({ a: "n0", b: "n1" });
      } else if (how === "parallel-sources") {
        sources.push({ plus: "n1", minus: "n0", v: v1 }, { plus: "n1", minus: "n0", v: v2 });
      } else {
        const third = net.nodes.length > 2 ? "n2" : "n1";
        sources.push({ plus: "n1", minus: "n0", v: v1 }, { plus: third, minus: "n1", v: v2 }, { plus: "n0", minus: third, v: v3 });
      }
      return { ...net, sources, wires, singular: how };
    });
}
