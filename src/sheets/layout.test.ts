import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";
import type { IGORPlan } from "../parts";
import { checkPlan } from "../rules";
import { variantQuestions, withVariant } from "../render/variant-choice";
import { sheetPack } from "./model";
import type { SheetEndpoint, SheetPack } from "./model";
import {
  BADGE_RADIUS,
  SHEET_HEIGHT,
  SHEET_WIDTH,
  distPointToPath,
  layoutSheet,
  segmentCrossesBox,
  segmentsShareSegment,
} from "./layout";
import type { Point, SheetLayout } from "./layout";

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

/** Verifies all four hard layout rules from docs/briefs/sheets/BRIEF.md. */
function assertHardRules(pack: SheetPack, layout: SheetLayout, label: string): void {
  expect(layout.width, `${label}: width`).toBe(SHEET_WIDTH);
  expect(layout.height, `${label}: height`).toBe(SHEET_HEIGHT);
  expect(layout.wires.length, `${label}: wire count`).toBe(pack.wires.length);

  // Every wire has an orthogonal path of at least 2 points.
  for (const w of layout.wires) {
    expect(w.path.length, `${label}: wire ${w.number} path points`).toBeGreaterThanOrEqual(2);
    for (let i = 0; i + 1 < w.path.length; i++) {
      const a = w.path[i];
      const b = w.path[i + 1];
      const ortho = Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01;
      expect(ortho, `${label}: wire ${w.number} segment ${i} not orthogonal`).toBe(true);
    }
  }

  // Hard rule 1: no two wires share a segment.
  for (let i = 0; i < layout.wires.length; i++) {
    for (let j = i + 1; j < layout.wires.length; j++) {
      const wa = layout.wires[i];
      const wb = layout.wires[j];
      for (let sa = 0; sa + 1 < wa.path.length; sa++) {
        for (let sb = 0; sb + 1 < wb.path.length; sb++) {
          expect(
            segmentsShareSegment(wa.path[sa], wa.path[sa + 1], wb.path[sb], wb.path[sb + 1]),
            `${label}: wire ${wa.number} seg ${sa} shares segment with wire ${wb.number} seg ${sb}`,
          ).toBe(false);
        }
      }
    }
  }

  // Hard rule 2: no wire passes through a part, the board, or a column it does not end on.
  for (let wi = 0; wi < layout.wires.length; wi++) {
    const lw = layout.wires[wi];
    const mw = pack.wires[wi];
    const endCols = new Set<string>();
    if (mw.fromEnd.kind === "column") endCols.add(mw.fromEnd.columnId);
    if (mw.toEnd.kind === "column") endCols.add(mw.toEnd.columnId);

    const obstacles: { name: string; box: { x: number; y: number; w: number; h: number } }[] = [
      ...layout.modules.map((m) => ({ name: `module ${m.ref}`, box: m.box })),
      ...layout.symbols.map((s) => ({ name: `symbol ${s.ref}`, box: s.bodyBox })),
      { name: "board", box: layout.board.box },
      { name: "USB", box: layout.board.usbBox },
      ...layout.columns.filter((c) => !endCols.has(c.id)).map((c) => ({ name: `column ${c.id}`, box: c.box })),
    ];

    for (let s = 0; s + 1 < lw.path.length; s++) {
      for (const obs of obstacles) {
        expect(
          segmentCrossesBox(lw.path[s], lw.path[s + 1], obs.box),
          `${label}: wire ${lw.number} seg ${s} crosses ${obs.name}`,
        ).toBe(false);
      }
    }
  }

  // Hard rule 3: both ends land exactly on their pad or hole (and column holes are distinct).
  const usedColHoles = new Set<string>();
  const assertEndpointMatches = (pt: Point, end: SheetEndpoint, wireNum: number, which: string) => {
    switch (end.kind) {
      case "board": {
        const bp = layout.board.pins.find((p) => p.side === end.side && p.label === end.label);
        expect(bp, `${label}: wire ${wireNum} ${which} board pin missing`).toBeDefined();
        expect(Math.hypot(pt.x - bp!.x, pt.y - bp!.y), `${label}: wire ${wireNum} ${which} board pad`).toBeLessThan(0.05);
        break;
      }
      case "part": {
        const mod = layout.modules.find((m) => m.ref === end.ref);
        const sym = layout.symbols.find((s) => s.ref === end.ref);
        const pin =
          mod?.pins.find((p) => p.id === end.pinId) ??
          sym?.pins.find((p) => p.id === end.pinId);
        expect(pin, `${label}: wire ${wireNum} ${which} part pin ${end.ref}.${end.pinId} missing`).toBeDefined();
        expect(Math.hypot(pt.x - pin!.x, pt.y - pin!.y), `${label}: wire ${wireNum} ${which} part pad`).toBeLessThan(0.05);
        break;
      }
      case "column": {
        const col = layout.columns.find((c) => c.id === end.columnId);
        expect(col, `${label}: wire ${wireNum} ${which} column ${end.columnId} missing`).toBeDefined();
        expect(col!.box.h, `${label}: column ${col!.id} is vertical`).toBeGreaterThan(col!.box.w);
        expect(col!.holeYs).toHaveLength(5);
        for (let hi = 0; hi + 1 < col!.holeYs.length; hi++) {
          expect(col!.holeYs[hi + 1], `${label}: column ${col!.id} holes a..e top to bottom`).toBeGreaterThan(
            col!.holeYs[hi],
          );
        }
        const hIdx = col!.holeYs.findIndex((hy) => Math.abs(col!.xCenter - pt.x) < 0.05 && Math.abs(hy - pt.y) < 0.05);
        expect(hIdx, `${label}: wire ${wireNum} ${which} not on a hole of ${end.columnId}`).toBeGreaterThanOrEqual(0);
        if (end.role === "board") {
          expect(hIdx, `${label}: wire ${wireNum} board wire not in middle hole`).toBe(2);
        }
        // Wire must enter the vertical column hole horizontally from the left or the right.
        const lw = layout.wires.find((w) => w.number === wireNum)!;
        const adj = which === "from" ? lw.path[1] : lw.path[lw.path.length - 2];
        expect(
          Math.abs(adj.y - pt.y),
          `${label}: wire ${wireNum} enters vertical column ${col!.id} horizontally`,
        ).toBeLessThan(0.05);
        expect(
          Math.abs(adj.x - pt.x),
          `${label}: wire ${wireNum} approaches vertical column ${col!.id} from left or right`,
        ).toBeGreaterThanOrEqual(col!.box.w / 2);
        const holeKey = `${col!.id}:${hIdx}`;
        expect(usedColHoles.has(holeKey), `${label}: column hole ${holeKey} used twice`).toBe(false);
        usedColHoles.add(holeKey);
        break;
      }
      case "rail": {
        let found = false;
        for (const strip of layout.railStrips) {
          const rail = strip.rails.find((r) => r.id === end.railId);
          if (rail === undefined) continue;
          const onLine = Math.abs(pt.y - rail.y) < 0.05;
          const onHole = strip.holeXs.some((hx) => Math.abs(hx - pt.x) < 0.05);
          if (onLine && onHole) found = true;
        }
        expect(found, `${label}: wire ${wireNum} ${which} not on a hole of rail ${end.railId}`).toBe(true);
        break;
      }
    }
  };

  for (let wi = 0; wi < layout.wires.length; wi++) {
    const lw = layout.wires[wi];
    const mw = pack.wires[wi];
    assertEndpointMatches(lw.path[0], mw.fromEnd, lw.number, "from");
    assertEndpointMatches(lw.path[lw.path.length - 1], mw.toEnd, lw.number, "to");
  }

  // Hard rule 4: each wire has a badge ON that wire and NEVER on another wire (or overlapping another badge).
  for (let i = 0; i < layout.wires.length; i++) {
    const w = layout.wires[i];
    expect(w.badge.x, `${label}: badge ${w.number} x in sheet`).toBeGreaterThan(10);
    expect(w.badge.x, `${label}: badge ${w.number} x in sheet`).toBeLessThan(SHEET_WIDTH - 10);
    expect(w.badge.y, `${label}: badge ${w.number} y in drawing`).toBeGreaterThan(78);
    expect(w.badge.y, `${label}: badge ${w.number} y in drawing`).toBeLessThan(600);

    expect(
      distPointToPath(w.badge, w.path),
      `${label}: badge ${w.number} does not sit on its own wire`,
    ).toBeLessThan(0.15);

    for (let j = 0; j < layout.wires.length; j++) {
      if (i === j) continue;
      const other = layout.wires[j];
      expect(
        distPointToPath(w.badge, other.path),
        `${label}: badge ${w.number} touches wire ${other.number}`,
      ).toBeGreaterThanOrEqual(BADGE_RADIUS);
      if (j > i) {
        expect(
          Math.hypot(w.badge.x - other.badge.x, w.badge.y - other.badge.y),
          `${label}: badge ${w.number} overlaps badge ${other.number}`,
        ).toBeGreaterThanOrEqual(BADGE_RADIUS * 1.9);
      }
    }
  }
}

const ALL_CASES: { id: string; plan: IGORPlan }[] = [
  ...EXAMPLES.map((e) => ({ id: e.id, plan: confirmFirstVariants(e.plan as IGORPlan) })),
  { id: "ref-mpu-oled-led", plan: REF_PLAN },
];

describe("sheet layout hard rules", () => {
  for (const { id, plan } of ALL_CASES) {
    it(`${id}: satisfies all four hard layout rules`, () => {
      const res = sheetPack(id, plan, context);
      expect(res.ok, res.ok ? "" : res.message).toBe(true);
      if (!res.ok) return;
      const layout = layoutSheet(res.pack);
      assertHardRules(res.pack, layout, id);
    });
  }

  it("weather-station with VCC-first OLED variant also satisfies all hard rules", () => {
    const ws = EXAMPLES.find((e) => e.id === "weather-station")!.plan as IGORPlan;
    const alt = withVariant(ws, "DS1", "vcc-gnd-scl-sda");
    const res = sheetPack("weather-station-vcc", alt, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    assertHardRules(res.pack, layoutSheet(res.pack), "weather-station-vcc");
  });

  it("dual-rail plan (both 3V3 and VIN rails) satisfies all hard rules", () => {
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
    const layout = layoutSheet(res.pack);
    expect(layout.railStrips).toHaveLength(2);
    assertHardRules(res.pack, layout, "dual-rail");
  });

  it("places bottom-row-signal parts below the board with pins facing up so wires stop looping round ESP32", () => {
    const plantPlan = EXAMPLES.find((e) => e.id === "plant-alarm")!.plan as IGORPlan;
    const plantRes = sheetPack("plant-alarm", plantPlan, context);
    expect(plantRes.ok).toBe(true);
    if (!plantRes.ok) return;
    const plantLayout = layoutSheet(plantRes.pack);
    const boardBot = plantLayout.board.box.y + plantLayout.board.box.h;

    expect(plantLayout.modules.length).toBeGreaterThanOrEqual(2);
    for (const mod of plantLayout.modules) {
      expect(mod.pinSide, `plant-alarm ${mod.ref} pinSide`).toBe("top");
      expect(mod.box.y, `plant-alarm ${mod.ref} below board`).toBeGreaterThan(boardBot);
    }
    // Buzzer I/O (D25) and Soil AOUT (D34) signal wires stay entirely below the board (never loop above ESP32).
    const sigWires = plantLayout.wires.filter((w) => w.net !== "3V3" && w.net !== "GND");
    expect(sigWires.length).toBeGreaterThanOrEqual(2);
    for (const w of sigWires) {
      const minY = Math.min(...w.path.map((p) => p.y));
      expect(minY, `plant-alarm wire ${w.number} stays below board`).toBeGreaterThanOrEqual(boardBot - 1);
    }

    // Servo-pot: knob (D34, bottom row) goes below the board; servo (D18, top row) stays above.
    const servoPlan = EXAMPLES.find((e) => e.id === "servo-pot")!.plan as IGORPlan;
    const servoRes = sheetPack("servo-pot", servoPlan, context);
    expect(servoRes.ok).toBe(true);
    if (servoRes.ok) {
      const servoLayout = layoutSheet(servoRes.pack);
      const pot = servoLayout.modules.find((m) => m.name.toLowerCase().includes("pot") || m.ref === "RV1");
      const servo = servoLayout.modules.find((m) => m.name.toLowerCase().includes("servo") || m.ref === "M1");
      expect(pot?.pinSide).toBe("top");
      expect(pot!.box.y).toBeGreaterThan(servoLayout.board.box.y + servoLayout.board.box.h);
      expect(servo?.pinSide).toBe("bottom");
      expect(servo!.box.y + servo!.box.h).toBeLessThan(servoLayout.board.box.y);
    }

    // Reference plan preserves top-module layout matching reference/page1.png.
    const refRes = sheetPack("ref-mpu-oled-led", REF_PLAN, context);
    expect(refRes.ok).toBe(true);
    if (refRes.ok) {
      const refLayout = layoutSheet(refRes.pack);
      for (const mod of refLayout.modules) {
        expect(mod.pinSide).toBe("bottom");
        expect(mod.box.y + mod.box.h).toBeLessThan(refLayout.board.box.y);
      }
      expect(refLayout.railStrips[0].box.y + refLayout.railStrips[0].box.h).toBeLessThan(refLayout.board.box.y);
    }
  });

  it("ultrasonic-distance keeps top-connected divider resistors and LED above the board with no full-width double loops", () => {
    const plan = EXAMPLES.find((e) => e.id === "ultrasonic-distance")!.plan as IGORPlan;
    const res = sheetPack("ultrasonic-distance", plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const layout = layoutSheet(res.pack);
    const boardTop = layout.board.box.y;
    const boardW = layout.board.box.w;

    // Every part and symbol on ultrasonic-distance connects to top-row pins / HC-SR04 / GND rail,
    // so all of them sit above the board (none loop around from below).
    expect(layout.symbols.length).toBeGreaterThanOrEqual(4);
    for (const sym of layout.symbols) {
      expect(sym.placement, `ultrasonic-distance ${sym.ref} placement`).toBe("top");
      expect(sym.box.y + sym.box.h, `ultrasonic-distance ${sym.ref} above board`).toBeLessThan(boardTop);
    }

    // No wire runs the full width of the board twice (total horizontal span <= 1.25 * board width),
    // and only the single VIN -> HC-SR04 Vcc wire touches below the board top.
    let belowBoardWires = 0;
    for (const w of layout.wires) {
      let horizDist = 0;
      for (let i = 0; i + 1 < w.path.length; i++) {
        horizDist += Math.abs(w.path[i + 1].x - w.path[i].x);
      }
      expect(
        horizDist,
        `ultrasonic-distance wire ${w.number} (${w.net}) horizontal run too long (${horizDist}px)`,
      ).toBeLessThan(boardW * 1.25);
      if (w.path.some((p) => p.y > boardTop + 1)) belowBoardWires++;
    }
    expect(belowBoardWires).toBe(1);
  });

  it("fast-check property: randomized combinations of parts and safe board pins satisfy all four hard rules", () => {
    const SAFE_DIGITAL = ["D23", "D19", "D18", "D4", "D13", "D27", "D26", "D25", "D32", "D33", "TX2", "RX2"];
    const SAFE_ANALOG = ["D34", "D35", "VP", "VN"];

    const arbConfig = fc.record({
      hasOled: fc.boolean(),
      oledVariant: fc.constantFrom("vcc-gnd-scl-sda", "gnd-vcc-scl-sda"),
      hasMpu: fc.boolean(),
      hasBme: fc.boolean(),
      hasLed: fc.boolean(),
      hasButton: fc.boolean(),
      hasBuzzer: fc.boolean(),
      hasSoil: fc.boolean(),
      pinPerm: fc.shuffledSubarray(SAFE_DIGITAL, { minLength: 4, maxLength: 4 }),
      analogPin: fc.constantFrom(...SAFE_ANALOG),
    }).filter((c) => c.hasOled || c.hasMpu || c.hasBme || c.hasLed || c.hasButton || c.hasBuzzer || c.hasSoil);

    fc.assert(
      fc.property(arbConfig, (cfg) => {
        const parts: IGORPlan["parts"][number][] = [];
        const connections: IGORPlan["connections"][number][] = [];
        let pinCursor = 0;
        const nextPin = () => cfg.pinPerm[pinCursor++];

        if (cfg.hasOled) {
          parts.push({ ref: "DS1", part: "ssd1306-oled-i2c", variant: cfg.oledVariant, name: "OLED" });
          connections.push(
            { from: "DS1.VCC", to: "board.3V3" },
            { from: "DS1.GND", to: "board.GND" },
            { from: "DS1.SCL", to: "board.D22" },
            { from: "DS1.SDA", to: "board.D21" },
          );
        }
        if (cfg.hasMpu) {
          parts.push({ ref: "U1", part: "mpu6050-gy521", name: "IMU" });
          connections.push(
            { from: "U1.VCC", to: "board.3V3" },
            { from: "U1.GND", to: "board.GND" },
            { from: "U1.SCL", to: "board.D22" },
            { from: "U1.SDA", to: "board.D21" },
            { from: "U1.AD0", to: "board.GND" },
          );
        }
        if (cfg.hasBme) {
          parts.push({ ref: "U2", part: "bme280", variant: "gy-6pin-3v3", name: "Weather" });
          connections.push(
            { from: "U2.VCC", to: "board.3V3" },
            { from: "U2.GND", to: "board.GND" },
            { from: "U2.SCL", to: "board.D22" },
            { from: "U2.SDA", to: "board.D21" },
          );
        }
        if (cfg.hasLed) {
          const p = nextPin();
          parts.push({ ref: "LED1", part: "led-5mm", variant: "red", name: "LED" });
          parts.push({ ref: "R1", part: "resistor", value: "220R" });
          connections.push(
            { from: `board.${p}`, to: "R1.1" },
            { from: "R1.2", to: "LED1.A" },
            { from: "LED1.K", to: "board.GND" },
          );
        }
        if (cfg.hasButton) {
          const p = nextPin();
          parts.push({ ref: "SW1", part: "push-button", variant: "four-leg", name: "Button" });
          connections.push(
            { from: "SW1.A", to: `board.${p}` },
            { from: "SW1.B", to: "board.GND" },
          );
        }
        if (cfg.hasBuzzer) {
          const p = nextPin();
          parts.push({ ref: "BZ1", part: "active-buzzer", variant: "module-low-trigger", name: "Buzzer" });
          connections.push(
            { from: "BZ1.VCC", to: "board.3V3" },
            { from: "BZ1.GND", to: "board.GND" },
            { from: `board.${p}`, to: "BZ1.IO" },
          );
        }
        if (cfg.hasSoil) {
          parts.push({ ref: "U3", part: "soil-moisture-capacitive", variant: "v1-2", name: "Soil" });
          connections.push(
            { from: "U3.VCC", to: "board.3V3" },
            { from: "U3.GND", to: "board.GND" },
            { from: "U3.AOUT", to: `board.${cfg.analogPin}` },
          );
        }

        const plan: IGORPlan = {
          igor_plan: "1.0",
          title: "Generated circuit",
          board: "esp32-devkit-v1-30pin",
          power: { source: "usb" },
          wifi: false,
          parts: parts as IGORPlan["parts"],
          connections: connections as IGORPlan["connections"],
          behavior: { summary: "Generated build.", sample_ms: 200 },
        };

        const res = sheetPack("gen", plan, context);
        if (!res.ok) return;
        const layout = layoutSheet(res.pack);
        assertHardRules(res.pack, layout, "generated");
      }),
      { numRuns: 35, seed: 20261130 },
    );
  });
});
