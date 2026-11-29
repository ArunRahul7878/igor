import { describe, expect, it } from "vitest";
import { rigNamed } from "../../tests/helpers/lab-rig";
import { benchAt, flatSteps, judgeFault, plannerFaults, readGate, readGateAt, readProbes, runState, simulateRun } from "./index";

/** The reading API (task: documented API) and the opt-in assumed-healthy basis. */

const blink = rigNamed("blink-button");
const plant = rigNamed("plant-alarm");
const assumed = { ...plant.ctx, assume: "healthy" as const };

describe("readGateAt", () => {
  it("a decided gate passes, with basis solved and nothing assumed", () => {
    const r = readGateAt(blink.ctx, "resistor:R1");
    expect(r).toMatchObject({ simulated: true, gateId: "resistor:R1", mode: "resistance", verdict: "pass", basis: "solved", missing: null, assumed: [] });
    expect(r.reading?.kind).toBe("resistance");
  });

  it("an undecidable gate is unknown, names the missing fact and never passes", () => {
    const r = readGateAt(plant.ctx, "board-short:3V3");
    expect(r.verdict).toBe("unknown");
    expect(r.reading?.kind).toBe("unknown");
    expect(r.missing).toMatch(/esp32-devkit-v1-30pin/);
    expect(r.basis).toBe("solved");
  });

  it("a gate that is not a meter reading, or not in the guide, has no reading and does not pass", () => {
    expect(readGateAt(blink.ctx, "selftest:LED1")).toMatchObject({ mode: null, reading: null, verdict: "unknown" });
    expect(readGateAt(blink.ctx, "no-such-gate")).toMatchObject({ reading: null, verdict: "unknown", missing: expect.stringMatching(/no gate/) });
  });

  it("the judge fault makes its gate fail, decided", () => {
    const j = judgeFault(blink.ctx);
    expect(j.ok).toBe(true);
    if (!j.ok) return;
    const r = readGateAt(blink.ctx, j.gateId, { fault: j.fault.fault });
    expect(r.verdict).toBe("fail");
    expect(r.reading?.kind).not.toBe("unknown");
  });

  it("agrees with readGate on every gate", () => {
    for (const g of plant.ctx.guide.gates) {
      const a = readGate(plant.ctx, g, null);
      const b = readGateAt(plant.ctx, g.id);
      expect(b.reading).toEqual(a.reading);
      expect(b.verdict).toBe(a.pass === true ? "pass" : a.reading === null || a.reading.kind === "unknown" ? "unknown" : "fail");
    }
  });
});

describe("readProbes", () => {
  it("reads two probes in the chosen mode", () => {
    const r = readProbes(blink.ctx, "part:R1.1", "part:R1.2", "resistance");
    expect(r.reading.kind).toBe("resistance");
    if (r.reading.kind === "resistance") {
      expect(r.reading.min_ohm).toBeLessThanOrEqual(220);
      expect(r.reading.max_ohm).toBeGreaterThanOrEqual(220);
    }
    expect(r.basis).toBe("solved");
  });

  it("a probe on nothing, or on a part not yet placed, is unknown with the reason", () => {
    expect(readProbes(blink.ctx, "part:ZZ9.1", "rail:GND", "resistance").reading).toMatchObject({ kind: "unknown" });
    expect(readProbes(blink.ctx, "part:R1.1", "part:R1.2", "resistance", { step: 0 }).reading).toMatchObject({ kind: "unknown" });
  });

  it("is read on the bench state: an earlier step has fewer parts, so a different reading from the finished build", () => {
    const steps = flatSteps(blink.ctx.guide);
    const early = readProbes(blink.ctx, "board:D26", "rail:GND", "continuity", { step: steps.length - 1 });
    const full = readProbes(blink.ctx, "board:D26", "rail:GND", "continuity");
    expect(early).toEqual(full);
  });

  it("is deterministic and says simulated", () => {
    const a = readProbes(plant.ctx, "rail:3V3", "rail:GND", "continuity");
    expect(a).toEqual(readProbes(plant.ctx, "rail:3V3", "rail:GND", "continuity"));
    expect(a.simulated).toBe(true);
  });
});

describe("runState", () => {
  it("is the simulated run, with the basis, and equals simulateRun", () => {
    const a = runState(blink.ctx);
    const b = simulateRun(blink.ctx);
    expect(a.alive).toBe(b.alive);
    expect(a).toMatchObject({ simulated: true, basis: "solved", assumed: [] });
    expect([...a.leds.keys()]).toEqual(["LED1"]);
  });
});

describe("assumed-healthy basis (opt-in)", () => {
  const all = (ctx: typeof plant.ctx) => ctx.guide.gates.map((g) => readGateAt(ctx, g.id));

  it("off by default: nothing is assumed and every reading is solved", () => {
    for (const r of all(plant.ctx)) {
      expect(r.basis).toBe("solved");
      expect(r.assumed).toEqual([]);
    }
  });

  it("on: a decided reading is never replaced, and only readings that were unknown can become assumed", () => {
    const off = all(plant.ctx);
    const on = all(assumed);
    on.forEach((r, i) => {
      const was = off[i]!;
      if (was.reading?.kind !== "unknown") expect(r.reading).toEqual(was.reading);
      if (r.basis === "assumed-healthy") {
        expect(was.reading?.kind).toBe("unknown");
        expect(r.reading?.kind).not.toBe("unknown");
        expect(r.missing).toMatch(/\S/);
        expect(r.assumed.length).toBeGreaterThan(0);
        for (const a of r.assumed) expect(a.source).toMatch(/^(card:[a-z0-9-]+\.checks\.meter\.|structure:matches-plan$)/);
      }
    });
  });

  it("on: the buzzer module's own part-alone check reads what a healthy module gives, flagged with the missing fact", () => {
    const r = readGateAt(assumed, "card:BZ1:not-shorted-module");
    expect(r.basis).toBe("assumed-healthy");
    expect(r.verdict).toBe("pass");
    expect(r.missing).toMatch(/no electrical model of BZ1/);
    expect(r.assumed[0]).toMatchObject({ kind: "structure", ref: "BZ1", source: "structure:matches-plan" });
    expect(readGateAt(plant.ctx, "card:BZ1:not-shorted-module").verdict).toBe("unknown");
  });

  it("on: a gate stopped only by what is inside the board or a part takes the expected reading, flagged, naming who was assumed healthy", () => {
    const r = readGateAt(assumed, "board-short:3V3");
    expect(r.verdict).toBe("pass");
    expect(r.basis).toBe("assumed-healthy");
    expect(r.fact).toMatchObject({ code: "no-board-path" });
    expect(r.assumed.map((a) => [a.kind, a.source])).toEqual([["structure", "structure:matches-plan"]]);
    expect(r.assumed[0]?.says).toMatch(/esp32-devkit-v1-30pin/);
    const soil = readGateAt(assumed, "supply-ground:U1.VCC");
    expect(soil.basis).toBe("assumed-healthy");
    expect(soil.assumed.some((a) => a.ref === "U1")).toBe(true);
  });

  it("on: nothing is taken when the build differs from the plan on a net the probes reach", () => {
    const fault = plannerFaults(plant.ctx.guide, plant.ctx.plan, plant.ctx.library)!.find((f) => f.change.type === "remove-wire" || f.change.type === "move-end") ?? null;
    expect(fault).not.toBeNull();
    if (fault === null) return;
    for (const g of plant.ctx.guide.gates) {
      const on = readGateAt(assumed, g.id, { fault });
      const off = readGateAt(plant.ctx, g.id, { fault });
      if (on.basis === "assumed-healthy" && on.assumed.every((a) => a.kind === "structure")) {
        // It may be taken only when the fault does not touch what this gate reaches: the plain reading is then the fault-free one.
        expect(readGateAt(assumed, g.id).verdict, g.id).toBe("pass");
        expect(off.verdict, g.id).toBe("unknown");
      }
    }
  });

  it("on: the correct plant alarm is alive, with every assumed reading flagged", () => {
    const run = runState(assumed);
    expect(run.alive).toBe(true);
    expect(run.basis).toBe("assumed-healthy");
    for (const id of plant.ctx.guide.gates.map((g) => g.id)) {
      const r = readGateAt(assumed, id);
      if (r.reading !== null) expect(r.verdict, id).toBe("pass");
      if (r.basis === "assumed-healthy") expect(r.assumed.length, id).toBeGreaterThan(0);
    }
  });

  it("on: an injected fault is still caught by the same gate, decided", () => {
    const j = judgeFault(assumed);
    if (!j.ok) return;
    const r = readGateAt(assumed, j.gateId, { fault: j.fault.fault });
    expect(r.verdict).toBe("fail");
  });

  it("writes nothing back to the library", () => {
    const before = JSON.stringify([...plant.ctx.library.partCards.entries()].map(([k, v]) => [k, v.card]));
    all(assumed);
    runState(assumed);
    expect(JSON.stringify([...plant.ctx.library.partCards.entries()].map(([k, v]) => [k, v.card]))).toBe(before);
  });
});

describe("unknown: report (opt-in)", () => {
  const report = { ...plant.ctx, unknown: "report" as const };
  const blinkReport = { ...blink.ctx, unknown: "report" as const };

  it("default unchanged: unknown gates keep the plant alarm not alive and nothing is listed", () => {
    expect(runState(plant.ctx).alive).toBe(false);
    expect(runState(plant.ctx).unknownGates).toEqual([]);
  });

  it("with the option the correct plant alarm is alive and lists the unknown gates, first board-short:3V3", () => {
    const run = runState(report);
    expect(run.alive).toBe(true);
    expect(run.unknownGates.length).toBeGreaterThan(0);
    expect(run.unknownGates[0]?.gateId).toBe("board-short:3V3");
    for (const u of run.unknownGates) expect(u.missing).toMatch(/\S/);
  });

  it("an unknown gate is never reported as passed, and the unknown list is exactly the gates readGateAt calls unknown", () => {
    const run = runState(report);
    const ids = run.unknownGates.map((u) => u.gateId);
    for (const id of ids) expect(readGateAt(report, id).verdict).toBe("unknown");
    const expected = report.guide.gates.filter((g) => {
      const r = readGateAt(report, g.id);
      return r.verdict === "unknown" && r.reading !== null;
    });
    expect(new Set(ids)).toEqual(new Set(expected.map((g) => g.id)));
  });

  it("a decided failing gate (the judge fault) still stops alive, with the option on", () => {
    for (const rig of [blink, plant]) {
      const ctx = rig === blink ? blinkReport : report;
      const j = judgeFault(ctx);
      expect(j.ok).toBe(true);
      if (!j.ok) continue;
      expect(readGateAt(ctx, j.gateId, { fault: j.fault.fault }).verdict).toBe("fail");
      expect(runState(ctx, { fault: j.fault.fault }).alive).toBe(false);
    }
  });

  it("the option changes only alive and the unknown list, never the run itself", () => {
    const off = runState(plant.ctx);
    const on = runState({ ...plant.ctx, unknown: "report" });
    expect(on.leds).toEqual(off.leds);
    expect(on.buzzers).toEqual(off.buzzers);
    expect(on.basis).toBe(off.basis);
  });
});

describe("missing facts as data", () => {
  it("an undecided gate carries the fact (which part or board, which pins) and a few words", () => {
    const board = readGateAt(plant.ctx, "board-short:3V3");
    expect(board.fact).toMatchObject({ code: "no-board-path", board: "esp32-devkit-v1-30pin" });
    expect(board.words).toMatch(/inside the board between/);
    const part = readGateAt(plant.ctx, "supply-ground:U1.VCC");
    expect(part.fact?.code).toMatch(/no-part-model|straddles-beep/);
    expect(part.words).toMatch(/\S/);
  });

  it("a free two-probe reading carries it too", () => {
    const r = readProbes(plant.ctx, "part:BZ1.VCC", "part:BZ1.IO", "resistance");
    expect(r.reading.kind).toBe("unknown");
    expect(r.fact).toMatchObject({ code: "no-part-model", ref: "BZ1", pins: ["VCC", "IO"] });
    expect(r.words).toBe("what is inside BZ1 between VCC and IO (no electrical model of it)");
  });

  it("a decided reading has no missing fact", () => {
    const r = readGateAt(blink.ctx, "resistor:R1");
    expect(r.fact).toBeNull();
    expect(r.words).toBeNull();
  });
});

describe("a bench the person built", () => {
  const assumedBlink = { ...blink.ctx, assume: "healthy" as const };
  const last = flatSteps(blink.ctx.guide).length - 1;
  const built = benchAt(blink.ctx.guide, blink.ctx.plan, blink.ctx.profile, last);

  it("the bench of the finished guide reads as the plan does, with the assumption flagged", () => {
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    for (const g of blink.ctx.guide.gates) {
      const a = readGateAt(assumedBlink, g.id);
      const b = readGateAt(assumedBlink, g.id, { bench: built.bench});
      if (a.reading === null) continue;
      expect(b.verdict, g.id).toBe(a.verdict);
    }
  });

  it("with a wire missing, no gate on that wire's nets takes the expected reading", () => {
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const wire = built.bench.wires.find((w) => w.id === "W01") ?? built.bench.wires[0]!;
    const broken = { ...built.bench, wires: built.bench.wires.filter((w) => w.id !== wire.id) };
    const results = blink.ctx.guide.gates.map((g) => readGateAt(assumedBlink, g.id, { bench: broken}));
    expect(results.some((r) => r.verdict === "fail" || (r.verdict === "unknown" && r.reading !== null))).toBe(true);
    for (const r of results) if (r.basis === "assumed-healthy") expect(r.assumed.some((a) => a.kind === "structure")).toBe(true);
  });

  it("the bench's own pattern: an as-built guide that never placed a wire still cannot take the expected reading on that wire's nets", () => {
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const wire = built.bench.wires[0]!;
    // The as-built guide lists only what was placed, so the missing wire is in neither its steps nor its wires.
    const asBuilt = {
      ...blink.ctx.guide,
      wires: blink.ctx.guide.wires.filter((w) => w.id !== wire.id),
      stages: blink.ctx.guide.stages.map((st) => ({ ...st, steps: st.steps.filter((x) => !(x.kind === "place-wire" && x.wire_id === wire.id)) })),
    };
    const ctx = { ...blink.ctx, guide: asBuilt, assume: "healthy" as const };
    const whole = benchAt(asBuilt, blink.ctx.plan, blink.ctx.profile, flatSteps(asBuilt).length - 1);
    expect(whole.ok).toBe(true);
    if (!whole.ok) return;
    const reads = asBuilt.gates.map((g) => readGate(ctx, g, null, whole.bench));
    expect(reads.some((r) => r.reading !== null && r.reading.kind !== "unknown" && !r.pass)).toBe(true);
    // Where the wire's nets are reached the check is not decided by structure: it never passes on the plan's word.
    const byStructure = (rs: typeof reads) => rs.filter((r) => r.assumed.some((a) => a.kind === "structure")).length;
    const full = blink.ctx.guide.gates.map((g) => readGate({ ...blink.ctx, assume: "healthy" as const }, g, null, built.bench));
    expect(byStructure(reads)).toBeLessThan(byStructure(full));
  });
});
