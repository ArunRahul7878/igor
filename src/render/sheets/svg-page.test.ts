import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../../app/check/examples";
import { context } from "../../../app/check/library";
import type { IGORPlan } from "../../parts";
import { checkPlan } from "../../rules";
import { layoutSheet } from "../../sheets/layout";
import { sheetPack } from "../../sheets/model";
import { variantQuestions, withVariant } from "../variant-choice";
import { estimateMonoWidth, sheetPageSvgElements } from "./svg-page";

const REF_PLAN = JSON.parse(
  readFileSync(resolve(__dirname, "../../../docs/briefs/sheets/reference/mpu-oled-led.igor.json"), "utf8"),
) as IGORPlan;

function confirmFirstVariants(raw: IGORPlan): IGORPlan {
  let plan = raw;
  for (const q of variantQuestions(plan, checkPlan(plan, context), context.library)) {
    if (q.choices[0] !== undefined) plan = withVariant(plan, q.ref, q.choices[0].id);
  }
  return plan;
}

describe("standalone SVG sheet export", () => {
  it("exports 5 A4 landscape SVGs for the reference MPU-6050 plan matching reference/sample_layout.py", () => {
    const res = sheetPack("ref", REF_PLAN, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const layout = layoutSheet(res.pack);
    const svgs = sheetPageSvgElements(res.pack, layout).map((el) => renderToStaticMarkup(el));

    expect(svgs).toHaveLength(5);
    for (let i = 0; i < svgs.length; i++) {
      expect(svgs[i]).toContain('viewBox="0 0 1123 794"');
      expect(svgs[i]).toContain(`page ${i + 1}/5`);
      expect(svgs[i]).not.toContain("…");
    }
    expect(svgs[0]).toContain("column 10 · SCL");
    expect(svgs[0]).toContain("column 12 · SDA");
    expect(svgs[0]).toContain("holes a to e are joined");
    expect(svgs[0]).not.toContain("rows a to e, all joined");
    expect(svgs[0]).toContain("VIN (5 V): nothing here");
    expect(svgs[0]).toContain("PARTS NEEDED");
    expect(svgs[0]).toContain("1 × ESP32 DevKit V1");
    expect(svgs[0]).toContain("1 × resistor 220 Ω");
    expect(svgs[0]).toContain("1 × LED green 5 mm");
    expect(svgs[0]).toContain("1 × breadboard");
    expect(svgs[0]).toContain("Jumpers: 13 F–M, 3 F–F");
    expect(svgs[0]).toContain("resistor to LED");
    expect(svgs[4]).toContain("The same 16 wires as the drawings, in build order.");
    expect(svgs[4]).toMatch(/FOR YOUR CODING AI · THE SAME PLAN IN \d+ LINES/);
    expect(svgs[4]).toContain("Never use:");
  });

  it("exports every example plan cleanly with labeled rails/columns, non-overlapping module pins, and no jargon", () => {
    for (const ex of EXAMPLES) {
      const plan = confirmFirstVariants(ex.plan as IGORPlan);
      const res = sheetPack(ex.id, plan, context);
      expect(res.ok, `${ex.id}`).toBe(true);
      if (!res.ok) continue;
      const layout = layoutSheet(res.pack);

      for (const strip of layout.railStrips) {
        for (const rail of strip.rails) {
          expect(rail.label.trim().length, `${ex.id} rail ${rail.id}`).toBeGreaterThan(0);
        }
      }
      for (const col of layout.columns) {
        expect(col.displayTitle.trim().length, `${ex.id} col ${col.id}`).toBeGreaterThan(0);
      }
      for (const mod of layout.modules) {
        const fs = mod.pins.length > 8 ? 6.6 : 7.2;
        for (let i = 0; i + 1 < mod.pins.length; i++) {
          const a = mod.pins[i];
          const b = mod.pins[i + 1];
          const gap = b.x - estimateMonoWidth(b.label, fs) / 2 - (a.x + estimateMonoWidth(a.label, fs) / 2);
          expect(gap, `${ex.id} ${mod.ref} pins ${a.label}/${b.label}`).toBeGreaterThan(0);
        }
      }

      const svgs = sheetPageSvgElements(res.pack, layout).map((el) => renderToStaticMarkup(el));
      expect(svgs.length, `${ex.id} pages`).toBeGreaterThanOrEqual(3);
      for (const svg of svgs) {
        const textOnly = svg.replace(/<[^>]+>/g, " ");
        expect(textOnly, `${ex.id} jargon`).not.toMatch(/\b(fault|net|gate)s?\b/i);
        expect(textOnly, `${ex.id} cannot simulate`).not.toMatch(/cannot simulate/i);
        expect(textOnly, `${ex.id} ellipsis truncation`).not.toContain("…");
      }
    }
  });
});
