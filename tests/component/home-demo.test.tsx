// @vitest-environment jsdom
/**
 * The home page's one-click proof ("See IGOR fix an AI's wiring mistake") and the words in its
 * "what IGOR does" panel: both rest on the real check of one example plan, so these tests run
 * the real rules on it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EXAMPLES } from "../../app/check/examples";
import { baseContext } from "../../app/check/library";
import SheetsPage from "../../app/sheets/sheets-page";
import { DEMO_EXAMPLE_ID, DEMO_SHEETS_HREF } from "../../app/start/demo-example";
import { buildHomeDemo } from "../../app/start/home-demo";
import type { IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { checkPicture } from "../../src/render/check-picture";
import { planVerdict } from "../../src/render/plan-verdict";
import { sheetStripLine } from "../../src/render/sheet-strip";
import { sheetPack } from "../../src/sheets/model";

const example = EXAMPLES.find((e) => e.id === DEMO_EXAMPLE_ID);
const raw = example?.plan as IGORPlan;

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("the example behind See IGOR fix an AI's wiring mistake", () => {
  it("exists, and is the plan where a 5 V sensor's Echo pin goes straight to a 3.3 V board pin", () => {
    expect(DEMO_EXAMPLE_ID).toBe("ultrasonic-no-divider");
    expect(DEMO_SHEETS_HREF).toBe("/sheets/ultrasonic-no-divider");
    expect(example).toBeDefined();
    expect(raw.parts.find((p) => p.ref === "U1")).toMatchObject({ part: "hc-sr04", variant: "hc-sr04-5v" });
    expect(raw.connections).toContainEqual({ from: "U1.Echo", to: "board.D19" });
  });

  it("the real checker's verdict is fixed: one blocker, 5 V on a 3.3 V pin, fixed with a two-resistor divider", () => {
    const verdict = planVerdict(raw, baseContext);
    expect(verdict.tone).toBe("fixed");
    expect(verdict.fixed).toBe(1);
    expect(verdict.open).toBe(0);

    const blockers = verdict.check.problems.filter((p) => p.severity === "blocker");
    expect(blockers.map((p) => p.code)).toEqual(["LEVEL_5V_ON_3V3"]);
    expect(blockers[0].endpoints).toEqual(["U1.Echo", "board.D19"]);
    expect(blockers[0].fix?.summary).toBe("Add a 2k2 and 3k3 divider between U1 Echo and D19.");

    // The fixed plan has the two resistors and no blocker left.
    const added = verdict.plan.parts.filter((p) => !raw.parts.some((o) => o.ref === p.ref));
    expect(added.map((p) => [p.part, p.value])).toEqual([
      ["resistor", "2k2"],
      ["resistor", "3k3"],
    ]);
    expect((verdict.accepted?.result.problems ?? []).filter((p) => p.severity === "blocker")).toEqual([]);

    const picture = checkPicture(raw, verdict, baseContext);
    expect(picture.headline).toBe("The AI's plan had a mistake: a 5 V signal goes to a 3.3 V pin. IGOR fixed it.");
    expect(sheetStripLine(verdict, picture)).toMatch(/^IGOR checked this plan · fixed 1 thing: added 2 resistors/);
  });

  it("/sheets/ultrasonic-no-divider shows the strip saying what IGOR fixed", () => {
    render(<SheetsPage id={DEMO_EXAMPLE_ID} />);
    expect(screen.getByTestId("sheet-strip-summary").textContent).toMatch(
      /^IGOR checked this plan · fixed 1 thing: added 2 resistors/,
    );
  });

  it("the strip still says what IGOR fixed when the same example was opened before (fixed plan handed over)", () => {
    // Running the example through /check leaves its fixed plan in sessionStorage.
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(planVerdict(raw, baseContext).plan));
    render(<SheetsPage id={DEMO_EXAMPLE_ID} />);
    expect(screen.getByTestId("sheet-strip-summary").textContent).toMatch(
      /^IGOR checked this plan · fixed 1 thing: added 2 resistors/,
    );
    expect(screen.getByTestId("sheet-strip-summary").textContent).not.toMatch(/safe as written/);
  });

  it("an example page keeps a part version the person chose earlier", () => {
    // The weather station leaves the display's pin order open; IGOR offers a default for it.
    const ws = EXAMPLES.find((e) => e.id === "weather-station")?.plan as IGORPlan;
    expect(ws.parts.find((p) => p.ref === "DS1")?.variant).toBeUndefined();
    const first = render(<SheetsPage id="weather-station" />);
    expect(screen.getByTestId("default-variant-DS1")).toBeTruthy();
    first.unmount();

    // A handed plan in which the person chose the other version: that choice is in force, so no default is offered.
    const fixed = planVerdict(ws, baseContext).plan;
    const handed = { ...fixed, parts: fixed.parts.map((p) => (p.ref === "DS1" ? { ...p, variant: "vcc-gnd-scl-sda" } : p)) };
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(handed));
    render(<SheetsPage id="weather-station" />);
    expect(screen.queryByTestId("default-variant-DS1")).toBeNull();
    expect(document.querySelector('[data-sheet="overview"]')).toBeTruthy();
  });
});

describe("the words in the home panel come from the checker, not from prose", () => {
  const built = buildHomeDemo(baseContext);

  it("builds for the example", () => {
    expect(built).not.toBeNull();
    expect(built?.demo.exampleId).toBe(DEMO_EXAMPLE_ID);
    expect(built?.demo.sheetsHref).toBe(DEMO_SHEETS_HREF);
  });

  it("the mistake is the plan's own wire and the rule's own name; the fix is the fix's own sentence", () => {
    const verdict = planVerdict(raw, baseContext);
    const picture = checkPicture(raw, verdict, baseContext);
    expect(built?.demo.mistake.wire).toBe("U1.Echo → board.D19");
    expect(built?.demo.mistake.title).toBe("A 5 V signal goes to a 3.3 V pin");
    expect(built?.demo.fix.what).toBe(picture.marks[0].what);
    expect(built?.demo.fix.chip).toBe("Added: 2 resistors");
    expect(picture.headline).toContain(built?.demo.mistake.title.slice(2) ?? "?");
  });

  it("the plan text lines are lines of the example's own plan text for a coding AI", () => {
    const packed = sheetPack(DEMO_EXAMPLE_ID, planVerdict(raw, baseContext).plan, baseContext);
    if (!packed.ok) throw new Error(packed.message);
    const all = packed.pack.aiText.split("\n");
    const lines = built?.demo.planText ?? [];
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) expect(all).toContain(line);
    // One of them is the sensor line, which carries the fix.
    expect(lines.some((l) => /divider/.test(l))).toBe(true);
  });

  it("the sheet shown is the step that wires in what IGOR added", () => {
    expect(built?.demo.sheet).toEqual({ page: 3, pages: 4, stepTitle: "HC-SR04 + level divider" });
  });

  it("gives no panel for an example IGOR does not fix (no made-up story)", () => {
    expect(buildHomeDemo(baseContext, "plant-alarm")).toBeNull();
    expect(buildHomeDemo(baseContext, "no-such-example")).toBeNull();
  });
});
