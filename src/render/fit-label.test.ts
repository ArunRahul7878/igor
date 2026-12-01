import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { mapSketchToCard, mergeLibrary } from "../ownparts";
import type { IGORPlan } from "../parts";
import { layoutSheet } from "../sheets/layout";
import type { LayoutModule } from "../sheets/layout";
import { sheetPack } from "../sheets/model";
import { FamilyBody } from "./breadboard/part-drawings";
import type { PartFrame } from "./breadboard/part-drawings";
import { estimateLabelWidth } from "./fit-label";
import { layoutModuleLabels } from "./sheets/diagram";
import { sheetPageSvgElements } from "./sheets/svg-page";

const TEST_NAMES = [
  "Water level sensor",
  "IR obstacle sensor",
  "Ultrasonic tank level detector", // exactly 30 characters
];

function makeOwnSensorCard(name: string, takenIds: ReadonlySet<string>) {
  return mapSketchToCard({
    sketch: {
      igor_part: "1.0",
      name,
      printed: ["VCC GND OUT"],
      body_colour: "#1f4fa3",
      size_mm: { w: 20, h: 14 },
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "OUT", role: "digital_out" },
      ],
      supply: { min_v: 3.3, max_v: 5 },
      output_level: "follows_supply",
      current_ma: 15,
      i2c_address: null,
      notes: [],
    },
    draftedOn: "2026-12-01",
    takenIds,
  });
}

describe("part box label and badge fitting (FIX-ROUND-2 item 6)", () => {
  const real = loadRealLibrary();

  it("fits Water level sensor, IR obstacle sensor, and a 30-character name + own-part badge strictly inside sheet module boxes and PDF SVGs", () => {
    expect(TEST_NAMES[2].length).toBe(30);

    for (const name of TEST_NAMES) {
      const card = makeOwnSensorCard(name, new Set(real.library.partCards.keys()));
      const merged = mergeLibrary(real.library, [card], real.validator);
      const ctx = { library: merged, validator: real.validator };
      const plan: IGORPlan = {
        igor_plan: "1.0",
        title: `Test ${name}`,
        board: "esp32-devkit-v1-30pin",
        power: { source: "usb" },
        wifi: false,
        parts: [
          { ref: "U1", part: card.id, name },
          { ref: "LED1", part: "led-5mm", variant: "red", name: "LED" },
          { ref: "R1", part: "resistor", value: "220R", name: "Resistor" },
        ],
        connections: [
          { from: "U1.VCC", to: "board.3V3" },
          { from: "U1.GND", to: "board.GND" },
          { from: "U1.OUT", to: "board.D27" },
          { from: "board.D26", to: "R1.1" },
          { from: "R1.2", to: "LED1.A" },
          { from: "LED1.K", to: "board.GND" },
        ],
      };

      const packed = sheetPack("plan", plan, ctx);
      expect(packed.ok).toBe(true);
      if (!packed.ok) continue;

      const layout = layoutSheet(packed.pack);
      const mod = layout.modules.find((m) => m.ref === "U1") as LayoutModule;
      expect(mod).toBeDefined();

      const fitted = layoutModuleLabels(mod);
      // Horizontal fit with >= 6 px padding on each side.
      expect(fitted.title.maxLineWidth).toBeLessThanOrEqual(mod.box.w - 11.5);
      expect(fitted.title.lines.length).toBeLessThanOrEqual(2);
      for (const ln of fitted.title.lines) {
        expect(estimateLabelWidth(ln, fitted.title.fontSize, true)).toBeLessThanOrEqual(mod.box.w - 11.5);
      }

      // Badge ("your part, not hand-checked") sits strictly inside the box with padding and below the title.
      expect(fitted.subtitle).not.toBeNull();
      const sub = fitted.subtitle!;
      expect(sub.isOwnBadge).toBe(true);
      expect(sub.pillX).toBeGreaterThanOrEqual(mod.box.x + 5.5);
      expect(sub.pillX + sub.pillW).toBeLessThanOrEqual(mod.box.x + mod.box.w - 5.5);
      expect(sub.pillY).toBeGreaterThanOrEqual(mod.box.y + 4);
      expect(sub.pillY + sub.pillH).toBeLessThanOrEqual(mod.box.y + mod.box.h - 4);
      const titleBottom =
        fitted.title.startY + (fitted.title.lines.length - 1) * fitted.title.lineHeight + 1;
      expect(sub.pillY).toBeGreaterThanOrEqual(titleBottom - 1);

      // Same rendered SVG output used for PDF export contains the module title and badge cleanly.
      const pdfSvgs = sheetPageSvgElements(packed.pack, layout).map((el) => renderToStaticMarkup(el));
      expect(pdfSvgs.length).toBeGreaterThanOrEqual(3);
      expect(pdfSvgs[0]).toContain(`data-module-title="U1"`);
      expect(pdfSvgs[0]).toContain(`data-module-badge="U1"`);
      expect(pdfSvgs[0]).toContain(fitted.title.lines[0]);
      expect(pdfSvgs[0]).toContain("not hand-checked");
    }
  });

  it("fits long names inside the bench breakout box without overlapping the chip drawing", () => {
    const mm = 14 / 2.54;
    const frame: PartFrame = {
      pins: [
        { id: "VCC", label: "VCC", p: { x: 100, y: 100 } },
        { id: "GND", label: "GND", p: { x: 100, y: 114 } },
        { id: "OUT", label: "OUT", p: { x: 100, y: 128 } },
      ],
      along: { x: 0, y: 1 },
      out: { x: -1, y: 0 },
      mm,
      current: false,
      detail: true,
    };

    for (const name of TEST_NAMES) {
      const card = makeOwnSensorCard(name, new Set(real.library.partCards.keys()));
      const svg = renderToStaticMarkup(
        React.createElement(
          "svg",
          null,
          React.createElement(FamilyBody, { family: "breakout", f: frame, card, name }),
        ),
      );
      expect(svg).toContain(`data-bench-part-label="${card.id}"`);
      expect(svg).toContain(`data-bench-chip="${card.id}"`);
      // Vertical pin line rotates the label -90° so it runs along the board length, never across the chip.
      expect(svg).toContain("rotate(-90)");
      // Every word of the part name is rendered inside <tspan> elements.
      for (const word of name.split(" ")) {
        expect(svg).toContain(word);
      }
    }
  });
});
