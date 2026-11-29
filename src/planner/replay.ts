/**
 * Replay (spec planner, task 6.3; Requirements 13.1, 13.2). Pure.
 *
 * Rebuilds the netlist a guide implies from its placements and wires alone, on
 * empty breadboards, in step order: the board placement (place-board step),
 * each part's placement (place-part), each wire (place-wire). Every hole joins
 * its strip; a wire joins its two strips; legs of one pin are one piece of
 * metal; header pins whose label provides one rail (the two GND pins) are one
 * node. This is its own union-find over strips, mirroring but not calling
 * src/rules' netlist code, because here the nodes are holes, not plan endpoints.
 *
 * Nets are the groups that hold two or more distinct node keys, and every part
 * pin (a part pin on nothing else is a net of its own, as in the rule check's
 * netlist), in the rules' key form (`board:<label>`, `rail:<provides>`, `part:<ref>.<pin>`).
 */
import type { Hole, IGORBuildGuide, Library } from "../parts";
import type { Netlist } from "../rules";
import { compareText } from "./types";

class Strips {
  private parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let r = x;
    while (this.parent.get(r) !== r) r = this.parent.get(r) as string;
    return r;
  }
  join(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

function strip(h: Hole): string {
  return "rail" in h ? `${h.breadboard}|rail|${h.rail}` : `${h.breadboard}|${h.column}|${h.half}`;
}

export function replayGuide(guide: IGORBuildGuide, library: Library): Netlist {
  const board = library.boardProfiles.get(guide.board)?.board;
  const provides = new Map<string, string>((board?.power.rails ?? []).map((r) => [r.pin, r.provides]));
  const uf = new Strips();
  const nodes = new Set<string>();
  const place = (ref: string | null) => {
    const p = guide.placements.find((x) => x.ref === ref);
    if (p === undefined) return;
    for (const h of p.holes) {
      let node: string;
      if (ref === null) {
        const label = h.pin_id.slice(h.pin_id.indexOf(".") + 1);
        const rail = provides.get(label);
        node = rail === undefined ? `board:${label}` : `rail:${rail}`;
      } else node = `part:${ref}.${h.pin_id}`;
      nodes.add(node);
      uf.join(`n:${node}`, `s:${strip(h.hole)}`);
    }
  };
  let boardPlaced = false;
  for (const stage of guide.stages) {
    for (const step of stage.steps) {
      if (step.kind === "place-board") {
        place(null);
        boardPlaced = true;
      } else if (step.kind === "place-part") place(step.ref);
      else if (step.kind === "place-wire") {
        const w = guide.wires.find((x) => x.id === step.wire_id);
        if (w !== undefined) uf.join(`s:${strip(w.from)}`, `s:${strip(w.to)}`);
      }
    }
  }
  if (!boardPlaced) place(null);
  const groups = new Map<string, string[]>();
  for (const n of nodes) {
    const r = uf.find(`n:${n}`);
    groups.set(r, [...(groups.get(r) ?? []), n]);
  }
  const nets = [...groups.values()]
    .map((m) => [...new Set(m)].sort(compareText))
    .filter((m) => m.length >= 2 || m.some((k) => k.startsWith("part:")))
    .sort((a, b) => compareText(a[0], b[0]))
    .map((members) => ({ name: members[0], klass: "signal" as const, members }));
  return { nets };
}

/** Nets as sorted member lists, for comparing two netlists by membership only. */
export function netMembers(netlist: Netlist): string[] {
  return netlist.nets.map((n) => [...n.members].sort(compareText).join(" ")).sort(compareText);
}
