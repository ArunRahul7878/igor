/**
 * "Ready to power?" on every example build the planner guides (brief workbench, director's
 * basis decision): the planned build passes with every reading labelled by its basis; a
 * wrong reading on the as-built bench always blocks power, even when it is harmless.
 */
import { describe, expect, it } from "vitest";
import { benchSpec, connectionLines, meterRead, meterText, reactionOf, emptyState, isWirePlaced, occupant, plannedAll, powerCheck, runBench, stripHoles } from "../../src/render/workbench";
import type { BenchState, Placed } from "../../src/render/workbench";
import { exampleRigs } from "../helpers/lab-rig";
import { realContext } from "../property/helpers/example-plans";

const context = realContext();
const specs = exampleRigs().map((r) => {
  const s = benchSpec(r.stem, r.plan, r.ctx.guide, context);
  if (!s.ok) throw new Error(s.reason);
  return s.spec;
});
const stateOf = (placed: Record<string, Placed>): BenchState => ({ ...emptyState(), placed });

describe("Workbench: ready to power", () => {
  it.each(specs.map((s) => [s.id, s] as const))("%s: the planned build may be powered and every reading says where it comes from", (_id, spec) => {
    const pc = powerCheck(spec, stateOf(plannedAll(spec)));
    expect(pc.canPower).toBe(true);
    expect(pc.rows.some((r) => r.pass === false)).toBe(false);
    for (const r of pc.rows) {
      expect(["solved", "assumed-healthy", "unknown"]).toContain(r.basis);
      if (r.basis === "solved") expect(r.missing).toBe("");
      else expect(r.missing).not.toBe("");
      if (r.basis === "unknown") expect(r.pass).toBeNull();
    }
  });

  it.each(specs.map((s) => [s.id, s] as const))("%s: a wire end on an empty strip is blocked and the wire is named, whatever the lab can read", (_id, spec) => {
    const all = plannedAll(spec);
    const moves = spec.items.flatMap((w) => {
      if (w.kind !== "wire") return [];
      const at = all[w.id];
      if (!isWirePlaced(at)) return [];
      const empty = ["A.c40", "A.h40", "B.c40", "B.h40"].find((h) => stripHoles(spec, h).every((x) => occupant(spec, all, x) === null));
      return empty === undefined ? [] : [{ id: w.id, placed: { ...all, [w.id]: { from: at.from, to: empty } } }];
    });
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      const pc = powerCheck(spec, stateOf(m.placed));
      expect(pc.canPower, m.id).toBe(false);
      expect(pc.summary).toMatch(/^Not yet/);
      expect(pc.summary).not.toMatch(/Safe to power/);
      expect(pc.wrong.some((w) => w.id === m.id), `${m.id} is named`).toBe(true);
    }
  });

  it.each(specs.map((s) => [s.id, s] as const))("%s: a part moved one column over, onto a different strip, is blocked", (_id, spec) => {
    const all = plannedAll(spec);
    let tried = 0;
    for (const item of spec.items) {
      if (item.kind !== "part") continue;
      const at = all[item.id];
      if (isWirePlaced(at)) continue;
      const leg = at.legs[0];
      const m = /^([AB])\.([a-j])(\d+)$/.exec(leg.hole);
      if (m === null) continue;
      const moved = `${m[1]}.${m[2]}${Number(m[3]) + 1}`;
      if (stripHoles(spec, moved).every((h) => h !== leg.hole) === false) continue;
      if (occupant(spec, all, moved) !== null) continue;
      const placed = { ...all, [item.id]: { legs: at.legs.map((l, i) => (i === 0 ? { pin: l.pin, hole: moved } : l)) } };
      const pc = powerCheck(spec, stateOf(placed));
      if (pc.wrong.length === 0 && pc.canPower) continue; // the move happened to keep the plan's join
      tried++;
      expect(pc.canPower, item.id).toBe(false);
    }
    if (spec.id === "blink-button" || spec.id === "plant-alarm") expect(tried).toBeGreaterThan(0);
  });

  it.each(specs.map((s) => [s.id, s] as const))("%s: a wire end in another hole of its own strip is fine", (_id, spec) => {
    const all = plannedAll(spec);
    const w = spec.items.find((i) => i.kind === "wire" && !/[LR][+-]/.test(i.from) && !/[LR][+-]/.test(i.to) && stripHoles(spec, i.from).some((h) => h !== i.from && occupant(spec, all, h) === null));
    if (w === undefined || w.kind !== "wire") return;
    const free = stripHoles(spec, w.from).find((h) => h !== w.from && occupant(spec, all, h) === null) as string;
    const pc = powerCheck(spec, stateOf({ ...all, [w.id]: { from: free, to: w.to } }));
    expect(pc.wrong).toEqual([]);
    expect(pc.canPower).toBe(true);
    expect(pc.summary).toMatch(/^Built as planned\./);
  });
});

describe("Workbench: plant alarm on the lab's reading API", () => {
  const spec = specs.find((s) => s.id === "plant-alarm")!;

  it("built correctly it may be powered and the lab's run comes alive; the undecidable checks are listed, never passed", () => {
    const placed = plannedAll(spec);
    const pc = powerCheck(spec, stateOf(placed));
    expect(pc.canPower).toBe(true);
    // The build is the planned build on every net each check reaches, so what is inside the board and the parts is taken as
    // healthy (each such check says so): nothing is left undecided.
    expect(pc.cannotSimulate).toEqual([]);
    expect(pc.passing.every((r) => r.basis === "solved" || r.basis === "assumed-healthy")).toBe(true);
    expect(pc.passing.some((r) => r.basis === "assumed-healthy")).toBe(true);
    const run = runBench(spec, placed, new Set());
    expect(run.alive).toBe(true);
    expect(run.unknownGates).toEqual([]);
  });

  it("built with a GND wire moved onto the + rail it refuses and says the rails would be shorted", () => {
    const plant = specs.find((x) => x.id === "plant-alarm")!;
    const all = plannedAll(plant);
    const wire = plant.items.find((i) => i.kind === "wire" && i.net === "GND" && isWirePlaced(all[i.id]) && /^A\.L-/.test((all[i.id] as { to: string }).to));
    if (wire === undefined) throw new Error("no GND wire to a - rail");
    const at = all[wire.id] as { from: string; to: string };
    const pc = powerCheck(plant, stateOf({ ...all, [wire.id]: { from: at.from, to: at.to.replace("L-", "L+") } }));
    expect(pc.canPower).toBe(false);
    expect(pc.summary).toMatch(/^Not yet/);
    expect(pc.damage).not.toBeNull();
  });
});

describe("Workbench: only a real harm is called a harm", () => {
  const spec = specs.find((x) => x.id === "blink-button")!;
  const all = plannedAll(spec);
  const part = (ref: string) => {
    const i = spec.items.find((x) => x.kind === "part" && x.ref === ref);
    if (i === undefined || i.kind !== "part") throw new Error("no " + ref);
    return i;
  };
  const NO_HARM = /harm|left out|nothing limits|wrong way round|damage/i;
  const check = (id: string, at: Placed, consequence: string) => {
    const r = reactionOf(spec, id, at);
    expect(r.tone).toBe("harmless");
    expect(r.damage).toBeNull();
    expect(r.consequence).toBe(`Harmless. ${consequence}`);
    const pc = powerCheck(spec, stateOf({ ...all, [id]: at }));
    expect(pc.canPower).toBe(false);
    expect(pc.damage).toBeNull();
    expect(pc.summary).not.toMatch(NO_HARM);
  };

  it("an LED one hole over (its long leg in the GND strip) is an open circuit: will not work, harms nothing", () => {
    const led = part("LED1");
    check(led.id, { legs: [{ pin: led.legs[0].pin, hole: led.legs[1].hole }, { pin: led.legs[1].pin, hole: led.legs[1].hole.replace(/(\d+)$/, (n) => String(Number(n) + 1)) }] }, "The LED would not light.");
  });

  it("a resistor one hole over (touching neither strip) is an open circuit: will not work, harms nothing", () => {
    const r = part("R1");
    check(r.id, { legs: [{ pin: r.legs[0].pin, hole: r.legs[0].hole.replace(/(\d+)$/, (n) => String(Number(n) + 1)) }, { pin: r.legs[1].pin, hole: r.legs[1].hole }] }, "The LED would not light.");
  });

  it("an LED turned round does not conduct: will not work, harms nothing at 3.3 V through a resistor", () => {
    const led = part("LED1");
    check(led.id, { legs: [{ pin: led.legs[0].pin, hole: led.legs[1].hole }, { pin: led.legs[1].pin, hole: led.legs[0].hole }] }, "The LED would not light.");
  });

  it("a GND wire onto the 3V3 strip is a harm: it shorts the supply", () => {
    const plant = specs.find((x) => x.id === "plant-alarm")!;
    const pall = plannedAll(plant);
    const wire = plant.items.find((i) => i.kind === "wire" && i.net === "GND" && isWirePlaced(pall[i.id]) && /^A\.L-/.test((pall[i.id] as { to: string }).to));
    if (wire === undefined) throw new Error("no GND wire");
    const at = pall[wire.id] as { from: string; to: string };
    const r = reactionOf(plant, wire.id, { from: at.from, to: at.to.replace("L-", "L+") });
    expect(r.tone).toBe("damaging");
    expect(r.consequence).toMatch(/it shorts the 3V3 supply straight to GND\. Move it/);
  });

  it("the resistor bypassed so the LED has no limit in its loop is a harm", () => {
    const wire = spec.items.find((i) => i.kind === "wire" && i.id === "wire:W04");
    const led = part("LED1");
    if (wire === undefined || wire.kind !== "wire") throw new Error("no W04");
    const at = all[wire.id] as { from: string; to: string };
    const r = reactionOf(spec, wire.id, { from: at.from, to: led.legs[0].hole });
    expect(r.tone).toBe("damaging");
    expect(r.consequence).toMatch(/the LED would sit straight between .* with no resistor in the loop\. Move it/);
  });
});

describe("Workbench: the meter shows what a meter shows", () => {
  it("beep mode across a 220 ohm resistor shows the resistance and no beep, not OL", () => {
    const spec = specs.find((x) => x.id === "blink-button")!;
    const r = spec.items.find((i) => i.kind === "part" && i.ref === "R1");
    if (r === undefined || r.kind !== "part") throw new Error("no R1");
    const reading = meterRead(spec, plannedAll(spec), r.legs[0].hole, r.legs[1].hole, "continuity");
    expect(meterText(reading)).toBe("220 Ω, no beep");
  });
});

describe("Workbench: what connects to what, in words, with no hole names", () => {
  it("says every part pin and wire join from the plan", () => {
    for (const spec of specs) {
      for (const item of spec.items) {
        const lines = connectionLines(spec, item.id);
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) expect(l.replace(/the board's \S+ pin/gi, "")).not.toMatch(/\b[a-j]\d{1,2}\b|\bhole\b|column \d/i);
      }
    }
  });
});

describe("Workbench: real parts says what a part in backwards really does", () => {
  it("an LED in backwards will not work and is not harmed; the rules' blanket line is never shown", () => {
    const spec = specs.find((x) => x.id === "blink-button")!;
    const pc = powerCheck(spec, { ...emptyState(), mode: "real", placed: plannedAll(spec) });
    const row = pc.rows.find((r) => r.gateId === "polarity:LED1");
    expect(row?.why).toMatch(/will not work; it is not harmed/);
    for (const r of pc.rows) expect(r.why).not.toMatch(/A part in backwards can be damaged/);
  });
});
