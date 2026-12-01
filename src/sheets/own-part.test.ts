/**
 * Sheets wording and rendering tests for Own_Cards (spec own-parts, Task 8.1,
 * Requirement 11.1–11.6).
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import type { PartSketch } from "../ownparts";
import { mapSketchToCard, mergeLibrary } from "../ownparts";
import { sheetPageSvgElements } from "../render/sheets/svg-page";
import { layoutSheet } from "./layout";
import { sheetPack } from "./model";

const ROOT = resolve(__dirname, "..", "..");
const fc51Sketch = JSON.parse(
  readFileSync(join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"), "utf8"),
) as PartSketch;

describe("sheets for an Own_Card (Requirement 11)", () => {
  const { library: baseLibrary, validator } = loadRealLibrary();
  const fc51Card = mapSketchToCard({
    sketch: fc51Sketch,
    draftedOn: "2026-11-30",
    takenIds: new Set(baseLibrary.partCards.keys()),
  });
  const mergedLibrary = mergeLibrary(baseLibrary, [fc51Card], validator);
  const context = { library: mergedLibrary, validator };

  const fc51Plan: IGORPlan = {
    igor_plan: "1.0",
    title: "LED that lights when an IR sensor is blocked",
    description: "An LED lights when the FC-51 IR obstacle sensor detects an object.",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "U1", part: fc51Card.id, name: "IR obstacle sensor" },
      { ref: "LED1", part: "led-5mm", variant: "red", name: "Status LED" },
      { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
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

  it("draws the Own_Card module block with pins in printed order and carries sketch hex body colour (11.1)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const sensor = res.pack.parts.find((p) => p.ref === "U1");
    expect(sensor).toBeDefined();
    expect(sensor?.kind).toBe("module");
    expect(sensor?.pins.map((p) => p.label)).toEqual(["VCC", "GND", "OUT"]);
    expect(sensor?.bodyColor).toBe("#1f4fa3");

    // Also verify a distinct custom hex colour from a sketch carries through via card notes.
    const greenCard = mapSketchToCard({
      sketch: { ...fc51Sketch, name: "Green IR sensor", body_colour: "#1b6b3a" },
      draftedOn: "2026-11-30",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const greenCtx = { library: mergeLibrary(baseLibrary, [greenCard], validator), validator };
    const greenPlan: IGORPlan = {
      ...fc51Plan,
      parts: [
        { ref: "U1", part: greenCard.id, name: "Green IR sensor" },
        fc51Plan.parts[1],
        fc51Plan.parts[2],
      ],
    };
    const greenRes = sheetPack("green-test", greenPlan, greenCtx);
    expect(greenRes.ok).toBe(true);
    if (!greenRes.ok) return;
    expect(greenRes.pack.parts.find((p) => p.ref === "U1")?.bodyColor).toBe("#1b6b3a");
  });

  it("shows the Not_Checked_Note 'your part, not hand-checked' on every sheet page that shows the part (11.2)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const layout = layoutSheet(res.pack);
    const pages = sheetPageSvgElements(res.pack, layout);
    const svgStrings = pages.map((el) => renderToStaticMarkup(el));

    // Every page whose diagram renders module U1 must carry "your part, not hand-checked".
    const pagesShowingU1 = svgStrings.filter((svg) => svg.includes('data-module="U1"'));
    expect(pagesShowingU1.length).toBeGreaterThanOrEqual(2); // Page 1 overview + U1 step page
    for (const svg of pagesShowingU1) {
      expect(svg).toContain("your part, not hand-checked");
    }
  });

  it("states in CHECK IT WORKS that IGOR's board cannot test this part by itself, points to coding-AI text, and claims no self-test pass (11.3, 11.6)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const u1Step = res.pack.steps.find((s) => s.partRefs.includes("U1"));
    expect(u1Step).toBeDefined();
    const worksText = u1Step!.works.join(" ");
    expect(worksText).toMatch(/cannot test this part by itself/i);
    expect(worksText).toMatch(/coding AI/i);
    expect(worksText).not.toMatch(/run the self-test|passes the self-test/i);
  });

  it("names the Own_Card in the coding-AI text as the person's own with pin labels, not hand-checked, and no firmware self-test (11.4)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const ai = res.pack.aiText;
    expect(ai).toMatch(/your own part/i);
    expect(ai).toContain("VCC");
    expect(ai).toContain("GND");
    expect(ai).toContain("OUT");
    expect(ai).toMatch(/not hand-checked/i);
    expect(ai).toMatch(/no firmware self-test/i);
    expect(ai.split("\n").length).toBeLessThanOrEqual(12);
  });

  it("tells the coding AI the output level of an own digital part when the sketch gives it, and says so when it does not", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // The FC-51 sketch says OUT idles high, so the card's active level is low.
    expect(res.pack.aiText).toContain("OUT=GPIO27, OUT is LOW when active (idle HIGH)");
    expect(res.pack.aiText).toContain("U1 note from its part sketch: OUT goes low when something is in front of the sensor.");

    // The same part with no idle level in its sketch: the card then says "high" by default, which is not a known fact.
    const unknownCard = mapSketchToCard({
      sketch: {
        ...fc51Sketch,
        name: "Mystery sensor",
        pins: fc51Sketch.pins.map((p) => ({ label: p.label, role: p.role })),
        notes: [],
      } as unknown as PartSketch,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const unknownCtx = { library: mergeLibrary(baseLibrary, [unknownCard], validator), validator };
    const unknownPlan: IGORPlan = {
      ...fc51Plan,
      parts: [{ ref: "U1", part: unknownCard.id, name: "Mystery sensor" }, fc51Plan.parts[1], fc51Plan.parts[2]],
    };
    const unknownRes = sheetPack("mystery-test", unknownPlan, unknownCtx);
    expect(unknownRes.ok, unknownRes.ok ? "" : unknownRes.message).toBe(true);
    if (!unknownRes.ok) return;
    expect(unknownRes.pack.aiText).toContain("active level not known: test it");
    expect(unknownRes.pack.aiText).not.toMatch(/LOW when active|HIGH when active \(idle/);
  });

  it("keeps the labels-confirm line in BEFORE YOU POWER for the Own_Card (11.5)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const u1Step = res.pack.steps.find((s) => s.partRefs.includes("U1"));
    expect(u1Step).toBeDefined();
    expect(u1Step!.before.some((line) => /Read the labels on your .*VCC GND OUT/i.test(line))).toBe(true);
  });
});
