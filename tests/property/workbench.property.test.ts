/**
 * Workbench properties (brief workbench), over every example build the planner guides.
 *
 * W1 any order: placing every planned item where the plan puts it, in any order,
 *    ends complete, with the as-built netlist equal to the planner's replay.
 * W2 same strip: any item moved to another hole of the same strip (a part: its
 *    whole footprint, every leg in its own strip) is still complete.
 * W3 wrong hole: any single item moved so the netlist changes is never complete,
 *    the reaction is not "ok", and the reaction names nets the as-built circuit
 *    really joins (or, when nothing new is joined, nets it really cuts apart).
 * W4 power: whenever the planner's Damaging_Fault test finds harm in the as-built
 *    bench, power is refused; with no harm it is refused exactly when the bench is not the planned one.
 * W5 never fine: any single placement that changes the nets is never "safe to power",
 *    whatever the lab can or cannot read (the planner's replay is the exact source for structure).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { damage, holeId, allHoles, netMembers, replayGuide } from "../../src/planner";
import {
  benchSpec,
  emptyState,
  footprintAt,
  groupName,
  isComplete,
  isWirePlaced,
  meteredOf,
  netDiff,
  netlistOf,
  placementProblem,
  plannedAll,
  powerBlock,
  powerCheck,
  reactionOf,
  reduce,
  stripHoles,
  verdictOf,
} from "../../src/render/workbench";
import type { BenchSpec, BenchState, Placed } from "../../src/render/workbench";
import { exampleRigs } from "../helpers/lab-rig";
import { fcParams } from "./helpers/fc-config";
import { realContext } from "./helpers/example-plans";

const context = realContext();
const SPECS: BenchSpec[] = exampleRigs().map((r) => {
  const s = benchSpec(r.stem, r.plan, r.ctx.guide, context);
  if (!s.ok) throw new Error(`${r.stem}: ${s.reason}`);
  return s.spec;
});
const HOLES: string[][] = SPECS.map((s) => allHoles(s.grid).map(holeId));

const stateOf = (placed: Record<string, Placed>): BenchState => ({ ...emptyState(), placed });

/** `id` moved: a wire end to `hole`, or a part's footprint anchored at `hole`; null when it cannot go there. */
function moved(spec: BenchSpec, id: string, hole: string, end: 0 | 1): Placed | null {
  const item = spec.items.find((i) => i.id === id);
  if (item === undefined) return null;
  const all = plannedAll(spec);
  let at: Placed;
  if (item.kind === "wire") {
    const w = all[id];
    if (!isWirePlaced(w)) return null;
    at = end === 0 ? { from: hole, to: w.to } : { from: w.from, to: hole };
  } else {
    const fp = footprintAt(spec, item, hole);
    if (!fp.ok) return null;
    at = { legs: fp.legs };
  }
  return placementProblem(spec, stateOf(all), id, at) === null ? at : null;
}

const pickSpec = fc.integer({ min: 0, max: SPECS.length - 1 });

describe("Workbench properties", () => {
  it("W1: every planned item placed in any order ends complete with the planned netlist", () => {
    fc.assert(
      fc.property(
        pickSpec.chain((k) => fc.tuple(fc.constant(k), fc.shuffledSubarray(SPECS[k].items.map((i) => i.id), { minLength: SPECS[k].items.length, maxLength: SPECS[k].items.length }))),
        ([k, order]) => {
          const spec = SPECS[k];
          const all = plannedAll(spec);
          let st = emptyState();
          for (const id of order) st = reduce(spec, st, { type: "place", id, at: all[id] });
          expect(Object.keys(st.placed).length).toBe(spec.items.length);
          expect(isComplete(spec, st)).toBe(true);
          expect(netMembers(netlistOf(spec, st.placed))).toEqual(netMembers(replayGuide(spec.guide, spec.library)));
        },
      ),
      fcParams(),
    );
  });

  it("W2: an item moved to another hole of the same strip is still complete", () => {
    fc.assert(
      fc.property(pickSpec, fc.nat(), fc.nat(), fc.constantFrom<0 | 1>(0, 1), (k, which, pick, end) => {
        const spec = SPECS[k];
        const item = spec.items[which % spec.items.length];
        const all = plannedAll(spec);
        const home = item.kind === "wire" ? (end === 0 ? item.from : item.to) : item.legs[0].hole;
        const candidates = stripHoles(spec, home)
          .filter((h) => h !== home)
          .map((h) => moved(spec, item.id, h, end))
          .filter((at): at is Placed => at !== null)
          .filter((at) => {
            // A part counts only when every leg stays in its own planned strip.
            if (isWirePlaced(at) || item.kind !== "part") return true;
            return at.legs.every((l, i) => stripHoles(spec, l.hole).includes(item.legs[i].hole));
          });
        fc.pre(candidates.length > 0);
        const at = candidates[pick % candidates.length];
        const st = stateOf({ ...all, [item.id]: at });
        expect(isComplete(spec, st)).toBe(true);
        expect(verdictOf(spec, item.id, at)).not.toBe("wrong");
        expect(reactionOf(spec, item.id, at).tone).toBe("ok");
      }),
      fcParams(),
    );
  });

  it("W3: a single item moved so the netlist changes is never complete, and the reaction names what it really joins", () => {
    fc.assert(
      fc.property(pickSpec, fc.nat(), fc.nat(), fc.constantFrom<0 | 1>(0, 1), (k, which, holeIndex, end) => {
        const spec = SPECS[k];
        const item = spec.items[which % spec.items.length];
        const all = plannedAll(spec);
        const at = moved(spec, item.id, HOLES[k][holeIndex % HOLES[k].length], end);
        fc.pre(at !== null);
        const ctx = { ...all, [item.id]: at as Placed };
        const planned = replayGuide(spec.guide, spec.library);
        const actual = netlistOf(spec, ctx);
        fc.pre(JSON.stringify(netMembers(actual)) !== JSON.stringify(netMembers(planned)));
        expect(isComplete(spec, stateOf(ctx))).toBe(false);
        const r = reactionOf(spec, item.id, at as Placed);
        expect(r.tone).not.toBe("ok");
        const { joined, split } = netDiff(planned, actual);
        if (joined.length > 0) {
          // Every key the reaction says is joined sits in one actual net with a key of another planned net.
          const netOf = (n: typeof actual, key: string) => n.nets.findIndex((x) => x.members.includes(key));
          for (const key of r.joined.flat()) {
            const mates = actual.nets[netOf(actual, key)].members;
            expect(mates.some((m) => netOf(planned, m) !== netOf(planned, key))).toBe(true);
          }
          const prefer = item.kind === "part" ? item.ref : null;
          expect(joined[0].some((g) => r.sentence.includes(groupName(spec, g, prefer)))).toBe(true);
        } else {
          expect(split.length).toBeGreaterThan(0);
          expect(r.sentence).toMatch(/cut off/);
        }
      }),
      fcParams(),
    );
  });

  it("W4: power is refused whenever the planner marks the as-built bench damaging", () => {
    fc.assert(
      fc.property(pickSpec, fc.array(fc.tuple(fc.nat(), fc.nat(), fc.constantFrom<0 | 1>(0, 1)), { minLength: 1, maxLength: 2 }), (k, moves) => {
        const spec = SPECS[k];
        let placed: Record<string, Placed> = plannedAll(spec);
        for (const [which, holeIndex, end] of moves) {
          const item = spec.items[which % spec.items.length];
          const at = moved(spec, item.id, HOLES[k][holeIndex % HOLES[k].length], end);
          if (at !== null && placementProblem(spec, stateOf(placed), item.id, at) === null) placed = { ...placed, [item.id]: at };
        }
        const harm = damage(meteredOf(spec, plannedAll(spec)), meteredOf(spec, placed), { resolved: spec.resolved, elements: spec.elements });
        const block = powerBlock(spec, stateOf(placed));
        if (harm !== null) expect(block).not.toBeNull();
        else expect(block === null).toBe(isComplete(spec, stateOf(placed)));
      }),
      fcParams(),
    );
  });

  it("W5: a single placement that changes the nets is never safe to power", () => {
    fc.assert(
      fc.property(pickSpec, fc.nat(), fc.nat(), fc.constantFrom<0 | 1>(0, 1), (k, which, holeIndex, end) => {
        const spec = SPECS[k];
        const item = spec.items[which % spec.items.length];
        const at = moved(spec, item.id, HOLES[k][holeIndex % HOLES[k].length], end);
        fc.pre(at !== null);
        const placed = { ...plannedAll(spec), [item.id]: at as Placed };
        fc.pre(!isComplete(spec, stateOf(placed)));
        expect(powerBlock(spec, stateOf(placed))).not.toBeNull();
        // The whole sheet reads every gate through the lab (slow), so one run in ten also checks it end to end.
        if (holeIndex % 10 === 0) {
          const pc = powerCheck(spec, stateOf(placed));
          expect(pc.canPower).toBe(false);
          expect(pc.summary).toMatch(/^Not yet/);
        }
      }),
      fcParams(),
    );
  });
});
