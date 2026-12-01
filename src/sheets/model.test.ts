import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";
import type { IGORPlan } from "../parts";
import { buildNetlist, checkPlan, resolvePlan } from "../rules";
import { planVerdict } from "../render/plan-verdict";
import { plannedBuild } from "../render/planner-guide";
import { variantQuestions, withVariant } from "../render/variant-choice";
import { roundHumanNumbers, sheetPack } from "./model";
import type { SheetEndpoint, SheetPack } from "./model";

const REF_PLAN = JSON.parse(
  readFileSync(resolve(__dirname, "../../docs/briefs/sheets/reference/mpu-oled-led.igor.json"), "utf8"),
) as IGORPlan;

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

const ALL_CASES: { id: string; plan: IGORPlan }[] = [
  ...EXAMPLES.map((e) => ({ id: e.id, plan: confirmFirstVariants(e.plan as IGORPlan) })),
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
          const touchesBreadboard =
            w.fromEnd.kind === "rail" ||
            w.fromEnd.kind === "column" ||
            w.toEnd.kind === "rail" ||
            w.toEnd.kind === "column";
          expect(w.jumper).toBe(touchesBreadboard ? "F–M" : "F–F");
        });
        expect(pack.jumperCounts.fm + pack.jumperCounts.ff).toBe(pack.wires.length);
      });

      it("includes every required unpowered check of each step in that step", () => {
        const res = sheetPack(id, plan, context);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const { pack } = res;

        for (const step of pack.steps) {
          expect(step.before[0]).toBe("USB unplugged while you move wires.");
          expect(step.before.length).toBeLessThanOrEqual(4);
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

      it("produces concise plain-word copy and a coding-AI block under 12 lines", () => {
        const res = sheetPack(id, plan, context);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const { pack } = res;

        const aiLines = pack.aiText.split("\n");
        expect(aiLines.length).toBeGreaterThanOrEqual(2);
        expect(aiLines.length).toBeLessThan(12);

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
        const loadAt = step.works.indexOf("Load your program: give the plan text on the last page to your coding AI.");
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
