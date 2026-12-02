/** Spec mcp-sheets, task 2.3: the sheets provider against the real library. */
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../check/examples";
import { context } from "../../check/library";
import type { IGORPlan } from "../../../src/parts";
import { pagePipeline } from "../../../tests/property/helpers/sheets-oracle";
import { buildSheetsProvider } from "./sheets-adapter";

const provider = buildSheetsProvider(context);
const planOf = (id: string): IGORPlan => provider.examplePlan(id) as IGORPlan;

describe("sheets adapter", () => {
  it("lists the example ids and plans of the check page", () => {
    expect(provider.exampleIds()).toEqual(EXAMPLES.map((e) => e.id));
    expect(provider.examplePlan("night-light")).not.toBeNull();
    expect(provider.examplePlan("no-such-example")).toBeNull();
  });

  it("gives an example plan its sheets URL and copies the pack field for field", () => {
    const out = provider.sheetsFor(planOf("night-light"));
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    const { pack, verdict } = pagePipeline(planOf("night-light"));
    expect(pack).not.toBeNull();
    expect(out.sheets).toEqual({ url: "/sheets/night-light" });
    expect(out.verdictHeadline).toBe(verdict.headline);
    expect(out.aiText).toBe(pack!.aiText);
    expect(out.steps.map((s) => [s.number, s.title, s.before, s.works])).toEqual(pack!.steps.map((s) => [s.number, s.title, s.before, s.works]));
    expect(out.wires.map((w) => [w.number, w.step, w.from, w.to, w.colour, w.jumper, w.net])).toEqual(
      pack!.wires.map((w) => [w.number, w.step, w.from, w.to, w.colour, w.jumper, w.net]),
    );
  });

  it("gives a plan that is not an example no URL and says why", () => {
    const plan = JSON.parse(JSON.stringify(planOf("night-light")).replaceAll("R1", "R9")) as IGORPlan;
    const out = provider.sheetsFor(plan);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.sheets.url).toBeNull();
    expect("reason" in out.sheets && out.sheets.reason).toMatch(/Get the wiring sheets/);
  });

  it("copies the sketch of a plan that has one, and the reason for a plan that has none", () => {
    for (const id of provider.exampleIds()) {
      const out = provider.sheetsFor(planOf(id));
      if (out.kind !== "ok") continue;
      const { pack } = pagePipeline(planOf(id));
      if (pack!.sketch.ok) {
        expect(out.sketch).toEqual({ ok: true, fileName: pack!.sketch.fileName, text: pack!.sketch.text, needsNumbers: pack!.sketch.needsNumbers });
      } else {
        expect(out.sketch).toEqual({ ok: false, reason: pack!.sketch.reason });
      }
    }
    const kinds = provider.exampleIds().map((id) => {
      const o = provider.sheetsFor(planOf(id));
      return o.kind === "ok" ? o.sketch.ok : null;
    });
    expect(kinds).toContain(true);
    expect(kinds).toContain(false);
  });

  it("reports why a version was chosen", () => {
    let sawReason = false;
    for (const id of provider.exampleIds()) {
      const out = provider.sheetsFor(planOf(id));
      if (out.kind !== "ok") continue;
      for (const v of out.partVersions) {
        sawReason = true;
        expect(v.reason.length).toBeGreaterThan(0);
      }
    }
    expect(sawReason).toBe(true);
  });
});