/**
 * FC-51 worked example, end to end (spec own-parts, Task 9.1,
 * Requirements 13.1–13.4, 11.7).
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { replaceUnknownEntry } from "../../app/check/replace-unknown";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { validateDocument } from "../parts";
import { checkPlan } from "../rules";
import { layoutSheet } from "../sheets/layout";
import { sheetPack } from "../sheets/model";
import type { PartSketch } from "./index";
import { checkSketch, mapSketchToCard, mergeLibrary, readPastedSketch } from "./index";

const ROOT = resolve(__dirname, "..", "..");
const PLAN_FIXTURE = join(ROOT, "tests", "fixtures", "own-parts", "ir-led.plan.json");
const SKETCH_FIXTURE = join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json");

describe("FC-51 worked example: photo sketch to wiring sheets (Task 9.1)", () => {
  const { library: baseLibrary, validator } = loadRealLibrary();
  const planWithUnknown = JSON.parse(readFileSync(PLAN_FIXTURE, "utf8")) as IGORPlan;
  const fc51Raw = readFileSync(SKETCH_FIXTURE, "utf8");

  it("plan fixture validates against the plan schema and starts with PART_NEEDS_IDENTIFY", () => {
    const schemaRes = validateDocument(validator, "igor-plan", PLAN_FIXTURE, planWithUnknown);
    expect(schemaRes.issues).toEqual([]);

    const before = checkPlan(planWithUnknown, { library: baseLibrary, validator });
    expect(before.buildable).toBe(false);
    expect(
      before.problems.some(
        (p) => p.code === "PART_NEEDS_IDENTIFY" && p.severity === "blocker" && p.refs.includes("U1"),
      ),
    ).toBe(true);
  });

  it("checks cleanly after FC-51 is mapped, merged and substituted, and produces sheets with sensor, LED and resistor", () => {
    const parsed = readPastedSketch(fc51Raw, validator);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const checked = checkSketch(parsed.sketch, validator);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;

    const fc51Card = mapSketchToCard({
      sketch: checked.sketch as PartSketch,
      draftedOn: "2026-11-30",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const mergedLibrary = mergeLibrary(baseLibrary, [fc51Card], validator);
    const mergedContext = { library: mergedLibrary, validator };
    const replacedPlan = replaceUnknownEntry(planWithUnknown, "U1", fc51Card.id);

    const after = checkPlan(replacedPlan, mergedContext);
    expect(after.buildable).toBe(true);
    expect(after.problems.filter((p) => p.severity === "blocker")).toHaveLength(0);

    const sheets = sheetPack("fc51-worked-example", replacedPlan, mergedContext);
    expect(sheets.ok).toBe(true);
    if (!sheets.ok) return;

    const refs = sheets.pack.parts.map((p) => p.ref);
    expect(refs).toContain("U1");
    expect(refs).toContain("LED1");
    expect(refs).toContain("R1");

    const sensor = sheets.pack.parts.find((p) => p.ref === "U1");
    expect(sensor?.kind).toBe("module");
    expect(sensor?.pins.map((p) => p.label)).toEqual(["VCC", "GND", "OUT"]);

    const layout = layoutSheet(sheets.pack);
    expect(layout.modules.some((m) => m.ref === "U1")).toBe(true);
    expect(layout.symbols.some((s) => s.ref === "LED1")).toBe(true);
    expect(layout.symbols.some((s) => s.ref === "R1")).toBe(true);
  });
});
