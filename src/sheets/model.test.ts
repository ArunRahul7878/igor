import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";
import type { IGORPlan } from "../parts";
import { buildNetlist, checkPlan, netOf, resolvePlan } from "../rules";
import { planVerdict } from "../render/plan-verdict";
import { plannedBuild } from "../render/planner-guide";
import { variantQuestions, withVariant } from "../render/variant-choice";
import { roundHumanNumbers, sheetPack } from "./model";
import type { SheetEndpoint, SheetPack } from "./model";

const REF_PLAN = JSON.parse(
  readFileSync(resolve(__dirname, "../../docs/briefs/sheets/reference/mpu-oled-led.igor.json"), "utf8"),
) as IGORPlan;

const LOAD_AI = "Load your program: give the plan text on the last page to your coding AI.";
const LOAD_SKETCH =
  "Load your program: press Download the sketch on IGOR's sheets page and upload it with Arduino IDE. Or give the plan text on the last page to your coding AI.";
const WAY = "press Put it on my board on IGOR's sheets page (a computer with Chrome or Edge)";
const LOAD_BOARD = `Load your program: ${WAY}. Or give the plan text on the last page to your coding AI.`;
const LOAD_BOARD_SKETCH = `Load your program: ${WAY}. Or press Download the sketch on IGOR's sheets page and upload it with Arduino IDE. Or give the plan text on the last page to your coding AI.`;
const ALL_LOADS = [LOAD_AI, LOAD_SKETCH, LOAD_BOARD, LOAD_BOARD_SKETCH];
/** The one "Load your program" line a sheet carries: the three ways in, in order, for each that exists. */
const loadLineOf = (pack: { sketch: { ok: boolean }; canPutOnBoard: boolean }): string =>
  pack.canPutOnBoard ? (pack.sketch.ok ? LOAD_BOARD_SKETCH : LOAD_BOARD) : pack.sketch.ok ? LOAD_SKETCH : LOAD_AI;

function confirmFirstVariants(raw: IGORPlan): IGORPlan {
  let p = raw;
  const qs = variantQuestions(p, checkPlan(p, context), context.library);
  for (const q of qs) {
    if (q.choices[0] !== undefined) p = withVariant(p, q.ref, q.choices[0].id);
  }
  return p;
}

/** Canonical electrical node id for a sheet endpoint (merges internal board GND pins, rail strips, and column strips). */
function endpointKey(end: SheetEndpoint): string {
  switch (end.kind) {
    case "board":
      return end.label === "GND" ? "board:GND" : `board:${end.label}`;
    case "part":
      return `part:${end.ref}.${end.pinId}`;
    case "rail":
      return `rail:${end.railId}`;
    case "column":
      return `col:${end.columnId}`;
  }
}

/** Canonical electrical node id for a plan connection endpoint string ("board.D26", "U1.VCC", ...). */
function planEndpointKey(ep: string): string {
  if (ep.startsWith("board.")) return `board:${ep.slice(6)}`;
  return `part:${ep}`;
}

/** Connected components induced by the sheet's wires, rails, columns and shared board GND. */
function buildWireGraph(pack: SheetPack): (a: string, b: string) => boolean {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let cur = x;
    while (parent.has(cur) && parent.get(cur) !== cur) cur = parent.get(cur) as string;
    return cur;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const w of pack.wires) {
    union(endpointKey(w.fromEnd), endpointKey(w.toEnd));
  }
  return (a, b) => find(a) === find(b);
}

/** The ninth example file. It is not on /check, so it is read from disk. */
const SERVO_POT_VIN = JSON.parse(
  readFileSync(resolve(__dirname, "../../data/plans/examples/servo-pot-vin.igor.json"), "utf8"),
) as IGORPlan;

const ALL_CASES: { id: string; plan: IGORPlan }[] = [
  ...EXAMPLES.map((e) => ({ id: e.id, plan: confirmFirstVariants(e.plan as IGORPlan) })),
  { id: "servo-pot-vin", plan: SERVO_POT_VIN },
  { id: "ref-mpu-oled-led", plan: REF_PLAN },
];

describe("sheetPack model", () => {
  for (const { id, plan } of ALL_CASES) {
    describe(id, () => {
      it("builds a complete pack carrying every plan connection without shorts", () => {
        const res = sheetPack(id, plan, context);
        expect(res.ok, res.ok ? "" : res.message).toBe(true);
        if (!res.ok) return;
        const { pack } = res;

        const sameComponent = buildWireGraph(pack);
        for (const conn of pack.plan.connections) {
          expect(
            sameComponent(planEndpointKey(conn.from), planEndpointKey(conn.to)),
            `connection ${conn.from} -> ${conn.to} not carried by wires`,
          ).toBe(true);
        }

        // Verify no accidental short between distinct electrical nets.
        const resolved = resolvePlan(pack.plan, context.library).resolved;
        expect(resolved).not.toBeNull();
        const netlist = buildNetlist(resolved!);
        const nodeKeyForNetMember = (m: string): string => {
          if (m.startsWith("part:")) return m;
          if (m.startsWith("board:")) return m;
          if (m === "rail:3V3") return "board:3V3";
          if (m === "rail:5V") return "board:VIN";
          if (m === "rail:GND") return "board:GND";
          return m;
        };
        const activeNets = netlist.nets.filter((n) => n.members.length >= 2);
        for (let i = 0; i < activeNets.length; i++) {
          for (let j = i + 1; j < activeNets.length; j++) {
            const a = nodeKeyForNetMember(activeNets[i].members[0]);
            const b = nodeKeyForNetMember(activeNets[j].members[0]);
            expect(
              sameComponent(a, b),
              `distinct nets ${activeNets[i].name} and ${activeNets[j].name} shorted`,
            ).toBe(false);
          }
        }
      });

      it("numbers wires 1..N without gaps in build order with exact jumper types", () => {
        const res = sheetPack(id, plan, context);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const { pack } = res;

        expect(pack.wires.length).toBeGreaterThan(0);
        pack.wires.forEach((w, idx) => {
          expect(w.number).toBe(idx + 1);
          expect(w.step).toBeGreaterThanOrEqual(1);
          expect(w.step).toBeLessThanOrEqual(pack.steps.length);
          if (idx > 0) expect(w.step).toBeGreaterThanOrEqual(pack.wires[idx - 1].step);
          // The type used to be "F–M when an end is a breadboard hole, F–F otherwise", whatever was on the
          // part's end. It now follows the connector on each end (audit W2); the ends this test can judge
          // without a part card are the board's header pins (F) and breadboard holes (M).
          const kinds = [w.fromEnd.kind, w.toEnd.kind];
          const holes = kinds.filter((k) => k === "rail" || k === "column").length;
          const boardPins = kinds.filter((k) => k === "board").length;
          if (holes === 1 && boardPins === 1) expect(w.jumper).toBe("F–M");
          if (holes === 1) expect(["F–M", "M–M", "solder"]).toContain(w.jumper);
          if (boardPins === 1 && holes === 0) expect(["F–F", "F–M", "solder"]).toContain(w.jumper);
        });
        const counts = pack.jumperCounts;
        expect(counts.fm + counts.ff + (counts.mm ?? 0) + (counts.solder ?? 0)).toBe(pack.wires.length);
      });

      it("includes every required unpowered check of each step in that step", () => {
        const res = sheetPack(id, plan, context);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const { pack } = res;

        for (const step of pack.steps) {
          expect(step.before[0]).toBe("USB unplugged while you move wires.");
          // One check per bullet. The old four-bullet cap packed up to four checks into one bullet (audit U13).
          for (const line of step.before) {
            expect((line.match(/Beep:|Silent:/g) ?? []).length, `${id} step ${step.number}: "${line}"`).toBeLessThanOrEqual(1);
          }
          // One instruction per line: the old four-line cap forced two instructions into one bullet.
          expect(step.works.length).toBeGreaterThanOrEqual(2);
          expect(step.works.length).toBeLessThanOrEqual(8);
        }

        const fixed = planVerdict(plan, context).plan;
        const built = plannedBuild(id, fixed, context);
        if (built.ok) {
          const pg = built.build.planner;
          const gateById = new Map(pg.gates.map((g) => [g.id, g] as const));
          const moduleStages = pg.stages.filter((s) => s.kind === "module");
          expect(pack.steps.length).toBe(moduleStages.length);

          moduleStages.forEach((stage, idx) => {
            const sheetStep = pack.steps[idx];
            const carriedIds = new Set(sheetStep.beforeChecks.flatMap((c) => c.gateIds));
            const family = [stage, ...pg.stages.filter((s) => s.parent === stage.id)];
            for (const s of family) {
              for (const st of s.steps) {
                if (st.kind !== "gate") continue;
                const g = gateById.get(st.gate_id);
                if (g !== undefined && g.phase === "unpowered" && g.required !== false) {
                  expect(
                    carriedIds.has(g.id),
                    `step ${sheetStep.number} (${sheetStep.title}) missing required unpowered gate ${g.id}`,
                  ).toBe(true);
                }
              }
            }
          });

          // Every required unpowered gate from S0 (power stage) appears in some step.
          const s0 = pg.stages.find((s) => s.kind === "power");
          if (s0 !== undefined) {
            const allCarried = new Set(pack.steps.flatMap((s) => s.beforeChecks.flatMap((c) => c.gateIds)));
            for (const st of s0.steps) {
              if (st.kind !== "gate") continue;
              const g = gateById.get(st.gate_id);
              if (g !== undefined && g.phase === "unpowered" && g.required !== false) {
                expect(allCarried.has(g.id), `power stage required unpowered gate ${g.id} missing`).toBe(true);
              }
            }
          }
        }
      });

      it("produces concise plain-word copy and a coding-AI block that loses no behaviour line", () => {
        const res = sheetPack(id, plan, context);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const { pack } = res;

        // The block used to be cut at 11 lines, and the behaviour rules were its last lines (audit E3).
        // It is now as long as the plan needs; what is pinned is that nothing of the behaviour is lost.
        const aiLines = pack.aiText.split("\n");
        expect(aiLines.length).toBeGreaterThanOrEqual(2);
        const beh = pack.plan.behavior;
        if (beh !== undefined) {
          expect(pack.aiText, "summary").toContain(`Behaviour: ${beh.summary.trim()}`);
          if (beh.sample_ms !== undefined) expect(pack.aiText).toContain(`sample every ${beh.sample_ms} ms`);
          const ruleLines = aiLines.filter((l) => / when /.test(l) && l.startsWith("  "));
          expect(ruleLines.length, "one line per rule").toBe(beh.rules?.length ?? 0);
          (beh.rules ?? []).forEach((rule, i) => {
            const line = ruleLines[i];
            for (const cmd of [...rule.then, ...(rule.otherwise ?? [])]) {
              expect(line, `rule ${i + 1} command`).toContain(`${cmd.target} ${cmd.action}`);
              for (const value of Object.values((cmd.params ?? {}) as Record<string, unknown>)) {
                if (value !== 0) expect(line, `rule ${i + 1} parameter ${String(value)}`).toContain(String(value));
              }
            }
            const firstReading = JSON.stringify(rule.when).match(/"reading":"([^"]+)"/)?.[1];
            if (firstReading !== undefined) expect(line, `rule ${i + 1} condition`).toContain(firstReading);
          });
          for (const d of beh.display ?? []) {
            expect(aiLines.some((l) => l.startsWith(`  ${d.target} lines: `)), `display ${d.target}`).toBe(true);
          }
        }

        const allText = [
          pack.verdictLine,
          ...pack.rules,
          ...pack.neverRules,
          ...pack.steps.flatMap((s) => [s.title, s.subLine, ...s.before, ...s.works]),
        ].join("\n");
        expect(allText).not.toMatch(/cannot simulate/i);
      });
    });
  }

  it("never asks for a self-test: CHECK IT WORKS says what the hardware shows, then what the loaded program does", () => {
    for (const { id, plan } of ALL_CASES) {
      const res = sheetPack(id, plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      const { pack } = res;
      const printed = [
        pack.verdictLine,
        ...pack.notes,
        ...pack.partsNeeded,
        ...pack.rules,
        ...pack.neverRules,
        ...pack.steps.flatMap((s) => [s.title, s.subLine, ...s.before, ...s.works]),
        ...pack.loadSketch,
        pack.aiText,
      ].join("\n");
      expect(printed, `${id} mentions a self-test`).not.toMatch(/self[- ]test/i);
      expect(printed, `${id} points to Connect a board`).not.toMatch(/connect a board/i);

      const summarySentences = (pack.plan.behavior?.summary ?? "")
        .split(/(?<=[.!?])\s+/)
        .map((x) => x.trim())
        .filter((x) => x !== "");
      pack.steps.forEach((step, idx) => {
        const last = idx === pack.steps.length - 1;
        expect(step.works[0], `${id} step ${step.number}`).toBe(
          "Plug in USB. The board's power light stays on and nothing gets warm.",
        );
        // With a sketch to download the line names the download first; without one it is the coding AI only.
        const loadAt = step.works.indexOf(loadLineOf(pack));
        for (const other of ALL_LOADS.filter((l) => l !== loadLineOf(pack))) expect(step.works, `${id} step ${step.number}`).not.toContain(other);
        if (last) {
          expect(loadAt, `${id} last step tells the person to load a program`).toBeGreaterThan(0);
        } else {
          expect(loadAt, `${id} step ${step.number} needs no program`).toBe(-1);
          expect(step.works[step.works.length - 1]).toBe("Unplug USB before the next step.");
        }
        // The plan's behaviour is never printed as a bare instruction to the person (audit U5).
        for (const line of step.works) {
          expect(summarySentences, `${id} step ${step.number}: "${line}"`).not.toContain(line);
        }
      });
    }

    const blink = sheetPack("blink-button", ALL_CASES.find((c) => c.id === "blink-button")!.plan, context);
    expect(blink.ok).toBe(true);
    if (!blink.ok) return;
    const lastWorks = blink.pack.steps[blink.pack.steps.length - 1].works;
    expect(lastWorks).toContain("LED on when the button is held down. Otherwise LED off.");
    // A hint written for breadboard rows or for another part version is not printed (audit U6).
    expect(lastWorks.join(" ")).not.toMatch(/quarter turn|GND row|share a row|transistor/i);
    expect(lastWorks[lastWorks.length - 1]).toMatch(/^Reads pressed all the time = both wires are on the same pair of legs/);
  });

  /** Two 3.3 V parts, two 5 V parts and a capacitor across the 5 V supply: both + rails on one sheet. */
  const BOTH_RAILS_PLAN: IGORPlan = {
    igor_plan: "1.0",
    title: "Both rails",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "DS1", part: "ssd1306-oled-i2c", variant: "vcc-gnd-scl-sda", name: "OLED" },
      { ref: "U1", part: "mpu6050-gy521", name: "IMU" },
      { ref: "U2", part: "hc-sr04", variant: "hc-sr04-5v", name: "Sonar" },
      { ref: "R1", part: "resistor", value: "2.2k" },
      { ref: "R2", part: "resistor", value: "3.3k" },
      { ref: "C1", part: "capacitor-electrolytic", variant: "470uf-25v", value: "470uF" },
    ],
    connections: [
      { from: "DS1.VCC", to: "board.3V3" },
      { from: "DS1.GND", to: "board.GND" },
      { from: "DS1.SCL", to: "board.D22" },
      { from: "DS1.SDA", to: "board.D21" },
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.SCL", to: "board.D22" },
      { from: "U1.SDA", to: "board.D21" },
      { from: "U2.VCC", to: "board.VIN" },
      { from: "U2.GND", to: "board.GND" },
      { from: "board.D18", to: "U2.Trig" },
      { from: "U2.Echo", to: "R1.1" },
      { from: "R1.2", to: "board.D19" },
      { from: "R1.2", to: "R2.1" },
      { from: "R2.2", to: "board.GND" },
      { from: "C1.+", to: "board.VIN" },
      { from: "C1.-", to: "board.GND" },
    ],
    behavior: { summary: "Dual rail demo.", sample_ms: 200 },
  };

  it("prints a supply short check last before every power-up, and every Beep and Silent line agrees with the netlist", () => {
    const SUPPLY = /^Silent: (\+ rail(?: \((?:3\.3|5) V\))?|board 3V3|board VIN) ↔ (− rail|board GND)\./;
    for (const { id, plan } of [...ALL_CASES, { id: "both-rails", plan: BOTH_RAILS_PLAN }]) {
      const res = sheetPack(id, plan, context);
      expect(res.ok, res.ok ? id : `${id}: ${res.message}`).toBe(true);
      if (!res.ok) continue;
      const { pack } = res;
      const resolved = resolvePlan(pack.plan, context.library).resolved!;
      const byNode = netOf(buildNetlist(resolved));
      const netName = (node: string): string | null =>
        node.startsWith("rail:") ? node.slice(5) : (byNode.get(node)?.name ?? null);

      for (const step of pack.steps) {
        // Every step ends with plugging in USB, so every step ends its checks with the supply short check.
        const lastLine = step.before[step.before.length - 1];
        expect(lastLine, `${id} step ${step.number} last line`).toMatch(SUPPLY);
        expect(step.works[0]).toMatch(/^Plug in USB\./);

        for (const check of step.beforeChecks) {
          const isMeterLine = /^(Beep|Silent):/.test(check.text);
          expect(check.probe !== undefined, `${id} step ${step.number}: "${check.text}" has its two places`).toBe(isMeterLine);
          if (check.probe === undefined) continue;
          expect(check.text.startsWith(check.probe.expect === "beep" ? "Beep:" : "Silent:")).toBe(true);
          const a = netName(check.probe.a);
          const b = netName(check.probe.b);
          expect(a, `${id}: ${check.probe.a}`).not.toBeNull();
          expect(b, `${id}: ${check.probe.b}`).not.toBeNull();
          if (check.probe.expect === "beep") {
            expect(a, `${id} step ${step.number}: "${check.text}" must be one wire`).toBe(b);
          } else {
            expect(a, `${id} step ${step.number}: "${check.text}" must be two separate wires`).not.toBe(b);
          }
        }
      }
    }
  });

  it("names the supply check after the places of the build and warns about a capacitor across it", () => {
    const linesOf = (id: string, plan: IGORPlan): string[][] => {
      const res = sheetPack(id, plan, context);
      expect(res.ok, id).toBe(true);
      return res.ok ? res.pack.steps.map((s) => s.before) : [];
    };
    const example = (id: string): IGORPlan => ALL_CASES.find((c) => c.id === id)!.plan;

    // 3.3 V rail from the first step on: every step repeats the check (audit W5).
    for (const before of linesOf("plant-alarm", example("plant-alarm"))) {
      expect(before[before.length - 1]).toBe("Silent: + rail ↔ − rail.");
    }
    // No + rail at all: the board pin is named, and the odd "D26 is not on 3V3" filler is gone.
    const blink = linesOf("blink-button", example("blink-button"));
    expect(blink[0][blink[0].length - 1]).toBe("Silent: board 3V3 ↔ − rail.");
    expect(blink.flat().join(" ")).not.toContain("board D26 ↔ board 3V3");
    // VIN goes on in step 2 with a single wire, so there is no 5 V rail to name.
    const sonar = linesOf("ultrasonic-distance", example("ultrasonic-distance"));
    expect(sonar[1][sonar[1].length - 1]).toBe("Silent: board VIN ↔ − rail.");
    // A 470 µF capacitor sits across the 5 V rail: many meters beep for a moment while it charges (audit U12).
    const servo = linesOf("servo-pot", example("servo-pot"));
    expect(servo[0][servo[0].length - 1]).toBe(
      "Silent: + rail ↔ − rail. A short beep that stops is only the capacitor filling.",
    );
    // Both + rails: a feeder wire in the wrong strip puts 5 V on the 3.3 V parts (audit E1).
    const both = linesOf("both-rails", BOTH_RAILS_PLAN);
    for (const before of both) {
      expect(before).toContain("Silent: + rail (3.3 V) ↔ + rail (5 V).");
      expect(before).toContain("Silent: + rail (3.3 V) ↔ − rail.");
    }
  });

  it("proves the divider that keeps 5 V off the board pin before power (audit W4)", () => {
    for (const id of ["ultrasonic-distance", "ultrasonic-no-divider"]) {
      const res = sheetPack(id, ALL_CASES.find((c) => c.id === id)!.plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      const before = res.pack.steps[1].before;
      // Without these two, every check passes with the ground leg missing or with Echo also on D19.
      expect(before, id).toContain("Beep: 3.3 kΩ other leg ↔ board GND.");
      expect(before, id).toContain("Silent: HC-SR04 Echo ↔ board D19. (The 2.2 kΩ resistor sits between them.)");
      // Swapped resistors leave the build safe but dead, so the sheet says which is which.
      expect(before, id).toContain("2.2 kΩ is red-red-red-gold, 3.3 kΩ is orange-orange-red-gold. Not sure? Measure them.");
      expect(before.indexOf("Beep: 3.3 kΩ other leg ↔ board GND.")).toBeLessThan(before.length - 1);
    }
    // A plan with no divider prints none of this.
    const blink = sheetPack("blink-button", ALL_CASES.find((c) => c.id === "blink-button")!.plan, context);
    expect(blink.ok).toBe(true);
    if (blink.ok) expect(blink.pack.steps.flatMap((s) => s.before).join(" ")).not.toMatch(/sits between them|Measure them/);
  });

  it("checks the capacitor's polarity before power and treats a backwards capacitor as a hazard (audit W3)", () => {
    for (const id of ["servo-pot", "servo-pot-vin"]) {
      const res = sheetPack(id, ALL_CASES.find((c) => c.id === id)!.plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      const step = res.pack.steps[0];
      expect(step.before, id).toContain(
        "470 µF capacitor: the leg beside the stripe is −. Stripe leg to GND, the other leg to the + rail. Backwards it can overheat and burst.",
      );
      expect(step.works, id).toContain("Capacitor warm or bulging = it is backwards: unplug at once.");
      expect(step.works, id).toContain("Board restarts when the servo moves = capacitor missing or USB port weak.");
      const all = [...step.before, ...step.works].join(" ");
      // A backwards capacitor is not listed as a cause of resets to find after power.
      expect(all, id).not.toMatch(/missing or the wrong way round/);
      // IGOR's diode-test check does not show a capacitor's polarity, so it is not printed.
      expect(all, id).not.toMatch(/diode|a reading that conducts/i);
      expect(step.before.join(" "), id).not.toMatch(/Beep: [^.]*(long leg|stripe)[^.]*↔[^.]*(long leg|stripe)/);
    }
  });

  it("gives each wire the jumper that fits the connector on both of its ends (audit W2)", () => {
    const packOf = (id: string): SheetPack => {
      const res = sheetPack(id, ALL_CASES.find((c) => c.id === id)!.plan, context);
      if (!res.ok) throw new Error(`${id}: ${res.message}`);
      return res.pack;
    };
    const jumperOf = (pack: SheetPack, n: number): string => pack.wires[n - 1].jumper;

    // The SG90 lead ends in a 3-way socket: a pin end goes into it. Legs take a socket end.
    for (const id of ["servo-pot", "servo-pot-vin"]) {
      const servo = packOf(id);
      expect(servo.wires.map((w) => `${w.from} → ${w.to}`).slice(2, 7), id).toEqual([
        "Board D18 → servo orange",
        "Board D34 → knob wiper",
        "Board 3V3 → knob term 3",
        "servo brown → − rail",
        "servo red → + rail",
      ]);
      expect(servo.wires.map((w) => w.jumper), id).toEqual([
        "F–M", "F–M", "F–M", "F–F", "F–F", "M–M", "M–M", "F–M", "F–M", "F–F",
      ]);
      expect(servo.partsNeeded, id).toContain("Jumpers: 5 F–M, 3 F–F, 2 M–M");
      expect(servo.jumperCounts, id).toEqual({ fm: 5, ff: 3, mm: 2 });
      expect(servo.steps[0].subLine, id).toContain("Push the F ends firmly onto the bare legs and keep the legs apart.");
    }

    // A load cell has thin bare wires: no jumper fits them.
    const scale = packOf("loadcell-scale");
    for (const n of [11, 12, 13, 14]) {
      expect(scale.wires[n - 1].to).toMatch(/^load cell /);
      expect(jumperOf(scale, n)).toBe("solder");
    }
    expect(scale.wires.slice(0, 10).map((w) => w.jumper)).toEqual([
      "F–M", "F–M", "F–F", "F–F", "F–M", "F–M", "F–F", "F–F", "F–M", "F–M",
    ]);
    expect(scale.partsNeeded).toContain("Jumpers: 6 F–M, 4 F–F");
    expect(scale.partsNeeded).toContain("4 wires to solder or screw (no jumper)");
    expect(scale.jumperCounts).toEqual({ fm: 6, ff: 4, solder: 4 });
    expect(scale.steps[1].subLine).toContain("The load cell wires: solder or screw them on. No jumper fits.");

    // The soil sensor comes with a lead whose ends are sockets, or bare ends that need pins.
    const plant = packOf("plant-alarm");
    expect(plant.wires[10].to).toBe("soil sensor AOUT");
    expect(jumperOf(plant, 11)).toBe("F–M");
    expect(jumperOf(plant, 12)).toBe("M–M");
    expect(jumperOf(plant, 13)).toBe("M–M");
    // The 3-pin buzzer module has header pins although the bare buzzer on the same card has legs.
    expect(plant.wires.slice(0, 10).map((w) => w.jumper)).toEqual([
      "F–M", "F–M", "F–F", "F–M", "F–M", "F–F", "F–F", "F–M", "F–F", "F–M",
    ]);
    expect(plant.partsNeeded).toContain("Jumpers: 7 F–M, 4 F–F, 2 M–M");
    expect(plant.steps[3].subLine).toContain("If the soil sensor lead has bare ends, fit pins first.");
    expect(plant.steps[0].subLine).not.toContain("bare legs");
    expect(plant.steps[1].subLine).toContain("Push the F ends firmly onto the bare legs and keep the legs apart.");
  });

  it("says in the verdict line what IGOR changed, so added parts and wires are no surprise (audit U14)", () => {
    const verdictOf = (id: string): string => {
      const res = sheetPack(id, ALL_CASES.find((c) => c.id === id)!.plan, context);
      expect(res.ok, id).toBe(true);
      return res.ok ? res.pack.verdictLine : "";
    };
    expect(verdictOf("blink-button")).toBe(
      "IGOR found 1 mistake that could damage your board or stop it working, and fixed it: Add a 220 Ω resistor in series with the LED.",
    );
    expect(verdictOf("dual-mpu6050")).toContain("fixed it: Connect Sensor B pin AD0 to 3V3 so Sensor B answers at 0x69.");
    expect(verdictOf("ultrasonic-no-divider")).toContain("fixed it: Add a 2.2 kΩ and 3.3 kΩ divider between the HC-SR04 Echo and D19.");
    // Two changes: the knob moved off 5 V and a capacitor added.
    expect(verdictOf("servo-pot-vin")).toBe(
      "IGOR fixed 1 mistake: Wire the high end of the knob to 3V3. Add a 470 µF capacitor across the servo's supply and ground, stripe side to ground.",
    );
    // "Nothing dangerous", and still a part the person's AI never mentioned.
    expect(verdictOf("servo-pot")).toBe(
      "IGOR found nothing dangerous · IGOR's change: Add a 470 µF capacitor across the servo's supply and ground, stripe side to ground.",
    );
    expect(verdictOf("weather-station")).toBe("IGOR found nothing dangerous · every part runs on 3.3 V");
    // The line under the title is one printed line: it is never long enough to be cut.
    for (const { id, plan } of ALL_CASES) {
      const res = sheetPack(id, plan, context);
      if (res.ok) expect(res.pack.verdictLine.length, id).toBeLessThanOrEqual(175);
    }
  });

  it("names what is really in the build: one rail, parts without labels, a button's legs (audit C1, C3, U7, U8)", () => {
    const packOf = (id: string): SheetPack => {
      const res = sheetPack(id, ALL_CASES.find((c) => c.id === id)!.plan, context);
      if (!res.ok) throw new Error(`${id}: ${res.message}`);
      return res.pack;
    };
    // A build with a − rail only is not told about a + rail.
    const blink = packOf("blink-button");
    expect(blink.rails.map((r) => r.polarity)).toEqual(["−"]);
    expect(blink.neverRules.join(" ")).not.toContain("+ rail");
    expect(blink.neverRules).toContain("Never let a power wire touch GND: check with the meter before every power-up.");
    expect(blink.steps[0].subLine).toMatch(/^Sets up the − rail and connects LED \+ resistor\./);
    expect(packOf("plant-alarm").neverRules).toContain(
      "The + rail and the − rail must never touch: check with the meter before every power-up.",
    );
    // The button: which legs, open when released, closed when pressed.
    expect(blink.steps[1].before.slice(1, 4)).toEqual([
      "Button: put its two wires on legs diagonally opposite each other.",
      "Silent: button one side ↔ button other side.",
      "Hold the button down: the same two legs beep.",
    ]);
    // The page says where the board and the parts go.
    expect(blink.rules).toContain("The board and the parts sit on the table, not in the breadboard. Only wire ends go into it.");
    expect(blink.rules).toContain("Use one end of the breadboard only: its long strips are often split in the middle.");

    // "LED + LED resistor" was the planner's title; the part before is not repeated.
    expect(packOf("ultrasonic-distance").steps[0].title).toBe("LED + resistor");
    // A name the plan gave takes no article.
    expect(packOf("dual-mpu6050").rules).toContain("XDA, XCL, AD0 and INT on Sensor A stay empty.");

    // Every part of a step gets its own line; the cap of one label line per step dropped the others.
    const servoBefore = packOf("servo-pot").steps[0].before;
    expect(servoBefore).toContain("Servo lead: brown = GND, red = 5 V, orange = signal.");
    expect(servoBefore).toContain("Knob: the middle leg is the wiper.");
    expect(servoBefore.join(" ")).not.toContain("Read the labels on your servo");
    const scaleBefore = packOf("loadcell-scale").steps[1].before;
    expect(scaleBefore).toContain("Read the labels on your HX711: GND DT SCK VCC E+ E- A- A+ B- B+.");
    expect(scaleBefore).toContain(
      "Load cell: wire colours can differ. Meter on Ω: red to black 900 to 1200 Ω, green to white 900 to 1200 Ω.",
    );
  });

  it("tells the coding AI the active level of the chosen part version and what each reading means", () => {
    const plant = sheetPack("plant-alarm", ALL_CASES.find((c) => c.id === "plant-alarm")!.plan, context);
    expect(plant.ok).toBe(true);
    if (!plant.ok) return;
    const ai = plant.pack.aiText;
    // The plan uses the 3-pin low-level-trigger module: its card version overrides the base card's "high".
    const buzzerLine = ai.split("\n").find((l) => l.startsWith("BZ1 "));
    expect(buzzerLine).toBeDefined();
    expect(buzzerLine).toContain("low-level trigger");
    expect(buzzerLine).toContain("I/O=GPIO25");
    expect(buzzerLine).toContain("active LOW: write LOW to beep, HIGH for silent; write HIGH first in setup()");
    // Command parameters are kept (audit U11).
    expect(ai).toContain("BZ1 beep (200 ms on, 1800 ms off, repeat until told off) when U1.moisture_mv > 2000 for 10s");
    expect(ai).toContain("BZ1 mute for 600 s when SW1.pressed = 1.");
    // The example reads the sensor's voltage, which needs no calibration, so the reading line says which way it moves.
    expect(ai).toContain("U1.moisture_mv (mV): Raw output voltage. Higher is drier.");
    expect(ai).not.toContain("two-point calibration");

    const scale = sheetPack("loadcell-scale", ALL_CASES.find((c) => c.id === "loadcell-scale")!.plan, context);
    expect(scale.ok).toBe(true);
    if (!scale.ok) return;
    expect(scale.pack.aiText).toContain("Tare with no load before use.");
    expect(scale.pack.aiText).toContain("U1.weight_g (g): Weight after tare and scale calibration.");
  });

  it("checks the wire that sets an I2C address and says where each sensor then answers (audit U10)", () => {
    const res = sheetPack("dual-mpu6050", ALL_CASES.find((c) => c.id === "dual-mpu6050")!.plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const step2 = res.pack.steps[1];
    expect(step2.before.join(" ")).toContain("Beep: Sensor B AD0 ↔ board 3V3.");
    expect(step2.works).toContain("Your program finds Sensor A at address 0x68 and Sensor B at 0x69.");
    expect(res.pack.aiText).toContain("U2 Sensor B  addr 0x69 (AD0=3V3)");
  });

  it("never drops a behaviour rule from the coding-AI text, however long the plan is", () => {
    const base = ALL_CASES.find((c) => c.id === "plant-alarm")!.plan;
    const rules = Array.from({ length: 8 }, (_, i) => ({
      when: { reading: "U1.moisture_pct", op: "lt" as const, value: 10 + i, for_ms: 1000 * (i + 1) },
      then: [
        { target: "LED1", action: "blink", params: { on_ms: 100 + i, off_ms: 900 + i, count: 0 } },
        { target: "BZ1", action: "beep", params: { on_ms: 200 + i, off_ms: 1800 + i, count: 3 } },
        { target: "LED1", action: "blink", params: { on_ms: 300 + i, off_ms: 700 + i, count: 5 } },
      ],
      otherwise: [
        { target: "LED1", action: "off" },
        { target: "BZ1", action: "mute", params: { for_s: 60 + i } },
        { target: "LED1", action: "blink", params: { on_ms: 400 + i, off_ms: 600 + i, count: 2 } },
      ],
    }));
    const longPlan = { ...base, behavior: { ...base.behavior!, rules } } as unknown as IGORPlan;
    const res = sheetPack("plant-alarm-long", longPlan, context);
    expect(res.ok, res.ok ? "" : res.message).toBe(true);
    if (!res.ok) return;
    const lines = res.pack.aiText.split("\n");
    const ruleLines = lines.filter((l) => l.startsWith("  ") && / when /.test(l));
    expect(ruleLines).toHaveLength(8);
    rules.forEach((rule, i) => {
      expect(ruleLines[i]).toContain(`U1.moisture_pct < ${10 + i} for ${i + 1}s`);
      expect(ruleLines[i]).toContain(`LED1 blink (${100 + i} ms on, ${900 + i} ms off, repeat until told off)`);
      expect(ruleLines[i]).toContain(`BZ1 beep (${200 + i} ms on, ${1800 + i} ms off, 3 times)`);
      expect(ruleLines[i]).toContain(`BZ1 mute for ${60 + i} s`);
    });
    // The room came from the part descriptions, not from the behaviour.
    expect(res.pack.aiText).toContain("LED1 red LED, active high on GPIO26 through 220R");
    expect(res.pack.aiText).not.toContain("(anode +");
    expect(res.pack.aiText).toContain("active LOW: write LOW to beep");
    expect(lines[lines.length - 1].startsWith("  ")).toBe(true);
  });

  it("matches the reference plan structure (16 wires, 13 F–M, 3 F–F, 3 steps, 2 columns, 2 rails)", () => {
    const res = sheetPack("ref-mpu-oled-led", REF_PLAN, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const { pack } = res;

    expect(pack.wires).toHaveLength(16);
    expect(pack.jumperCounts).toEqual({ fm: 13, ff: 3 });
    expect(pack.steps.map((s) => s.title)).toEqual(["OLED", "LED + resistor", "MPU-6050"]);
    expect(pack.rails.map((r) => r.net)).toEqual(["3V3", "GND"]);
    expect(pack.columns.map((c) => c.label)).toEqual(["column 10 (SCL)", "column 12 (SDA)"]);

    // Step 1: 4 board feeders + 4 OLED wires
    expect(pack.wires.filter((w) => w.step === 1).map((w) => w.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // Step 2: 3 direct F–F wires (D26 -> R1 -> LED -> Board GND by VIN)
    const step2 = pack.wires.filter((w) => w.step === 2);
    expect(step2.map((w) => w.number)).toEqual([9, 10, 11]);
    expect(step2.every((w) => w.jumper === "F–F")).toBe(true);
    // Step 3: 5 MPU-6050 wires (VCC, GND, SCL, SDA, AD0)
    expect(pack.wires.filter((w) => w.step === 3).map((w) => w.number)).toEqual([12, 13, 14, 15, 16]);

    expect(pack.aiText).toContain("GPIO21");
    expect(pack.aiText).toContain("GPIO22");
    expect(pack.aiText).toContain("GPIO26");
    expect(pack.aiText).toContain("0x68");
    expect(pack.aiText).toContain("XDA XCL INT");
  });

  it("stops with a plain sentence when more than four parts share one signal net", () => {
    const widePlan: IGORPlan = {
      igor_plan: "1.0",
      title: "Five I2C displays",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        { ref: "U1", part: "mpu6050-gy521", name: "Sensor 1" },
        { ref: "U2", part: "bme280", variant: "gy-6pin-3v3", name: "Sensor 2" },
        { ref: "DS1", part: "ssd1306-oled-i2c", variant: "vcc-gnd-scl-sda", name: "Display" },
        { ref: "U3", part: "mpu6050-gy521", name: "Sensor 3" },
        { ref: "R1", part: "resistor", value: "4.7k" },
      ],
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SCL", to: "board.D22" },
        { from: "U1.SDA", to: "board.D21" },
        { from: "U2.VCC", to: "board.3V3" },
        { from: "U2.GND", to: "board.GND" },
        { from: "U2.SCL", to: "board.D22" },
        { from: "U2.SDA", to: "board.D21" },
        { from: "DS1.VCC", to: "board.3V3" },
        { from: "DS1.GND", to: "board.GND" },
        { from: "DS1.SCL", to: "board.D22" },
        { from: "DS1.SDA", to: "board.D21" },
        { from: "U3.VCC", to: "board.3V3" },
        { from: "U3.GND", to: "board.GND" },
        { from: "U3.AD0", to: "board.3V3" },
        { from: "U3.SCL", to: "board.D22" },
        { from: "U3.SDA", to: "board.D21" },
        { from: "R1.1", to: "board.D21" },
        { from: "R1.2", to: "board.3V3" },
      ],
      behavior: { summary: "Poll sensors.", sample_ms: 500 },
    };
    const res = sheetPack("wide-net", widePlan, context);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("NET_TOO_WIDE");
      expect(res.message).toMatch(/five-hole breadboard column/i);
    }
  });

  it("creates two labelled rail pairs when a plan needs both 3V3 and VIN rails", () => {
    const dualRailPlan: IGORPlan = {
      igor_plan: "1.0",
      title: "Dual rail test",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        { ref: "DS1", part: "ssd1306-oled-i2c", variant: "vcc-gnd-scl-sda", name: "OLED" },
        { ref: "U1", part: "mpu6050-gy521", name: "IMU" },
        { ref: "U2", part: "hc-sr04", variant: "hc-sr04-5v", name: "Sonar" },
        { ref: "R1", part: "resistor", value: "2.2k" },
        { ref: "R2", part: "resistor", value: "3.3k" },
        { ref: "C1", part: "capacitor-electrolytic", variant: "470uf-25v", value: "470uF" },
      ],
      connections: [
        { from: "DS1.VCC", to: "board.3V3" },
        { from: "DS1.GND", to: "board.GND" },
        { from: "DS1.SCL", to: "board.D22" },
        { from: "DS1.SDA", to: "board.D21" },
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SCL", to: "board.D22" },
        { from: "U1.SDA", to: "board.D21" },
        { from: "U2.VCC", to: "board.VIN" },
        { from: "U2.GND", to: "board.GND" },
        { from: "board.D18", to: "U2.Trig" },
        { from: "U2.Echo", to: "R1.1" },
        { from: "R1.2", to: "board.D19" },
        { from: "R1.2", to: "R2.1" },
        { from: "R2.2", to: "board.GND" },
        { from: "C1.+", to: "board.VIN" },
        { from: "C1.-", to: "board.GND" },
      ],
      behavior: { summary: "Dual rail demo.", sample_ms: 200 },
    };
    const res = sheetPack("dual-rail", dualRailPlan, context);
    expect(res.ok, res.ok ? "" : res.message).toBe(true);
    if (!res.ok) return;
    expect(res.pack.rails.map((r) => [r.net, r.pairIndex, r.label])).toEqual([
      ["3V3", 0, "+ rail · 3.3 V"],
      ["GND", 0, "− rail · GND"],
      ["5V", 1, "+ rail · 5 V (VIN)"],
    ]);
  });

  it("refuses to build sheets when a variant question is still unanswered", () => {
    const rawWeather = EXAMPLES.find((e) => e.id === "weather-station")!.plan as IGORPlan;
    const res = sheetPack("weather-station", rawWeather, context);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("OPEN_BLOCKERS");
  });

  it("rounds numbers in notes and boxes to two significant figures while keeping whole numbers whole", () => {
    expect(roundHumanNumbers("LED draws 0.17316 mA from D26.")).toBe("LED draws 0.17 mA from D26.");
    expect(roundHumanNumbers("Voltage is 3.304 V and current is 12.67 mA.")).toBe(
      "Voltage is 3.3 V and current is 13 mA.",
    );
    expect(roundHumanNumbers("Keep 220 Ω, 470 µF, 5 V, 30 pin, and soil v1.2 intact.")).toBe(
      "Keep 220 Ω, 470 µF, 5 V, 30 pin, and soil v1.2 intact.",
    );
    expect(roundHumanNumbers("123.456 mA and 100.00 mA")).toBe("123 mA and 100 mA");
    expect(roundHumanNumbers("0.004567 A")).toBe("0.0046 A");

    for (const entry of ALL_CASES) {
      const res = sheetPack(entry.id, entry.plan, context);
      expect(res.ok, entry.id).toBe(true);
      if (!res.ok) continue;
      const texts = [
        res.pack.verdictLine,
        ...res.pack.notes,
        ...res.pack.rules,
        ...res.pack.neverRules,
        ...res.pack.steps.flatMap((s) => [s.subLine, ...s.before, ...s.works]),
      ];
      for (const t of texts) {
        expect(t, `${entry.id}: unrounded decimal in "${t}"`).not.toMatch(/\b\d+\.\d{3,}\b/);
      }
    }
  });

  it("builds PARTS NEEDED with board, quantities + values/variants, breadboard, and exact jumper counts", () => {
    const refRes = sheetPack("ref-mpu-oled-led", REF_PLAN, context);
    expect(refRes.ok).toBe(true);
    if (!refRes.ok) return;
    expect(refRes.pack.partsNeeded).toContain("1 × ESP32 DevKit V1");
    expect(refRes.pack.partsNeeded).toContain("1 × resistor 220 Ω");
    expect(refRes.pack.partsNeeded).toContain("1 × LED green 5 mm");
    expect(refRes.pack.partsNeeded).toContain("1 × breadboard");
    expect(refRes.pack.partsNeeded).toContain("Jumpers: 13 F–M, 3 F–F");

    const dualPlan = ALL_CASES.find((p) => p.id === "dual-mpu6050")!.plan;
    const dualRes = sheetPack("dual-mpu6050", dualPlan, context);
    expect(dualRes.ok).toBe(true);
    if (dualRes.ok) {
      expect(dualRes.pack.partsNeeded).toContain("2 × MPU-6050 (GY-521)");
    }

    for (const entry of ALL_CASES) {
      const res = sheetPack(entry.id, entry.plan, context);
      expect(res.ok, entry.id).toBe(true);
      if (!res.ok) continue;
      const { pack } = res;
      const fm = pack.wires.filter((w) => w.jumper === "F–M").length;
      const ff = pack.wires.filter((w) => w.jumper === "F–F").length;
      const mm = pack.wires.filter((w) => w.jumper === "M–M").length;
      const expectedBits: string[] = [];
      if (fm > 0) expectedBits.push(`${fm} F–M`);
      if (ff > 0) expectedBits.push(`${ff} F–F`);
      if (mm > 0) expectedBits.push(`${mm} M–M`);
      expect(pack.partsNeeded[0], `${entry.id} board`).toMatch(/^1 × ESP32/);
      expect(pack.partsNeeded, `${entry.id} jumpers`).toContain(`Jumpers: ${expectedBits.join(", ")}`);
    }
  });

  it("points to the sketch download only when IGOR can write the sketch, and then prints how to load it", () => {
    const withSketch: string[] = [];
    for (const { id, plan } of ALL_CASES) {
      const res = sheetPack(id, plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      const { pack } = res;
      const lastWorks = pack.steps[pack.steps.length - 1].works;
      if (pack.sketch.ok) {
        withSketch.push(id);
        expect(lastWorks, id).toContain(loadLineOf(pack));
        expect(lastWorks, id).not.toContain(LOAD_AI);
        expect(pack.sketch.fileName, id).toMatch(/^[a-z0-9][a-z0-9-]*\.ino$/);
        expect(pack.sketch.text, id).not.toContain("igor_pins.h");
        // The box on the last page: at most five short lines, the board to choose, and the honest last line.
        expect(pack.loadSketch.length, id).toBeGreaterThan(0);
        expect(pack.loadSketch.length, id).toBeLessThanOrEqual(6);
        expect(pack.loadSketch[1], id).toBe('In Boards Manager install "esp32 by Espressif Systems".');
        expect(pack.loadSketch[2], id).toBe('Choose the board "DOIT ESP32 DEVKIT V1" and the port.');
        expect(pack.loadSketch[3], id).toBe('Open the .ino file and press Upload. If it says "Connecting...", hold the BOOT button.');
        expect(pack.loadSketch[4], id).toBe("If Serial Monitor stays blank after upload, press the EN button on the board once.");
        expect(pack.loadSketch[5], id).toMatch(/^IGOR has not compiled this sketch\./);
        expect(pack.loadSketch[5], id).toMatch(/If Arduino IDE shows an error, give the error and the plan text to your coding AI\.$/);
        // A sketch that waits for the person's own measurements says so on paper too.
        expect(pack.loadSketch[5].includes("search it for NAN"), id).toBe(pack.sketch.needsNumbers);
      } else {
        expect(lastWorks, id).toContain(loadLineOf(pack));
        expect(lastWorks, id).not.toContain(LOAD_SKETCH);
        expect(lastWorks, id).not.toContain(LOAD_BOARD_SKETCH);
        expect(pack.loadSketch, id).toEqual([]);
        expect(pack.sketch.reason, id).not.toMatch(/[.!?]$/);
      }
      for (const step of pack.steps.slice(0, -1)) {
        expect(step.works.join(" "), `${id} step ${step.number}`).not.toMatch(/Download the sketch/);
      }
    }
    expect(withSketch).toEqual(expect.arrayContaining(["blink-button", "motion-alarm", "night-light", "plant-alarm", "water-level-alarm"]));
    expect(withSketch).not.toContain("weather-station");
    expect(withSketch).not.toContain("ultrasonic-distance");

    // A card whose `code` is null: no sketch, a plain reason, and today's line on the sheet.
    const cards = new Map(context.library.partCards);
    const entry = cards.get("push-button")!;
    cards.set("push-button", { ...entry, card: { ...structuredClone(entry.card), code: null } as typeof entry.card });
    const noCode = { ...context, library: { ...context.library, partCards: cards } };
    const blink = ALL_CASES.find((c) => c.id === "blink-button")!.plan;
    const res = sheetPack("blink-button", blink, noCode);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pack.sketch).toEqual({ ok: false, code: "SKETCH_NO_CODE", reason: expect.stringMatching(/^IGOR has no Arduino code for the push button/i) });
    expect(res.pack.canPutOnBoard).toBe(true);
    expect(res.pack.steps[res.pack.steps.length - 1].works).toContain(LOAD_BOARD);
    expect(res.pack.steps.flatMap((s) => s.works).join(" ")).not.toMatch(/Download the sketch/);
    expect(res.pack.loadSketch).toEqual([]);
  });

  it("includes polarity, I2C addresses, GPIO map, never-use pins, and behaviour in the coding-AI text", () => {
    const refRes = sheetPack("ref-mpu-oled-led", REF_PLAN, context);
    expect(refRes.ok).toBe(true);
    if (!refRes.ok) return;
    const ai = refRes.pack.aiText;
    expect(ai).toContain("ESP32 DevKit V1");
    expect(ai).toContain("GPIO21");
    expect(ai).toContain("GPIO22");
    expect(ai).toContain("GPIO26");
    expect(ai).toContain("anode +");
    expect(ai).toContain("0x68");
    expect(ai).toContain("Never use:");
    expect(ai).toContain("EN TX0 RX0");
    expect(ai).toContain("VIN");
    expect(ai).toContain("Behaviour:");

    const servoPlan = ALL_CASES.find((p) => p.id === "servo-pot")!.plan;
    const servoRes = sheetPack("servo-pot", servoPlan, context);
    expect(servoRes.ok).toBe(true);
    if (servoRes.ok) {
      expect(servoRes.pack.aiText).toContain("polarised");
      expect(servoRes.pack.aiText).toContain("Never use:");
    }
  });
});

describe("the last step names the ways to load a program, and the LED and sketch lines (spec firmware-and-bridge task 9.5)", () => {
  const find = (id: string): IGORPlan => ALL_CASES.find((c) => c.id === id)!.plan;
  const waterLed = JSON.parse(readFileSync(resolve(__dirname, "../../tests/fixtures/water-level-led.igor.json"), "utf8")) as IGORPlan;

  it("Put it on my board comes first, then the sketch download, then the coding AI, and the owner's two plans have it", () => {
    for (const [id, plan] of [["blink-button", find("blink-button")], ["water-level-led", confirmFirstVariants(waterLed)]] as const) {
      const res = sheetPack(id, plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      expect(res.pack.canPutOnBoard, id).toBe(true);
      const line = res.pack.steps[res.pack.steps.length - 1].works.find((l) => l.startsWith("Load your program"))!;
      const at = (s: string): number => line.indexOf(s);
      expect(at("Put it on my board"), id).toBeGreaterThan(0);
      if (res.pack.sketch.ok) expect(at("Put it on my board") < at("Download the sketch") && at("Download the sketch") < at("coding AI"), id).toBe(true);
      else expect(at("Put it on my board") < at("coding AI"), id).toBe(true);
      expect(line, id).not.toMatch(/self[- ]test/i);
    }
  });

  it("a blue or white LED gets the dim line where its resistor is listed; a red one does not", () => {
    const base = find("blink-button");
    const blue = { ...base, parts: base.parts.map((p) => (p.part === "led-5mm" ? { ...p, variant: "blue-white" } : p)) } as IGORPlan;
    const text = (plan: IGORPlan): string => {
      const res = sheetPack("blink-button", plan, context);
      expect(res.ok).toBe(true);
      return res.ok ? res.pack.steps.flatMap((s) => s.before).join("\n") : "";
    };
    const DIM = "A blue or white LED may be dim with this resistor. For blue or white only, 47 to 100 Ω is fine on a 3.3 V pin. Keep this value for red, yellow and green.";
    expect(text(blue)).toContain(DIM);
    expect(text(base)).not.toContain(DIM);
  });
});