/** Spec mcp-sheets, task 2.3: the sheets provider against the real library. */
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../check/examples";
import { context } from "../../check/library";
import type { IGORPlan } from "../../../src/parts";
import { pagePipeline } from "../../../tests/property/helpers/sheets-oracle";
import { decodePlanLink, encodePlanLink, LINK_LIMIT } from "../../../src/connect/plan-link";
import { buildSheetsProvider } from "./sheets-adapter";

const SITE = "https://igor.test";
const provider = buildSheetsProvider(context, { siteBase: SITE });
const planOf = (id: string): IGORPlan => provider.examplePlan(id) as IGORPlan;

describe("sheets adapter", () => {
  it("lists the example ids and plans of the check page", () => {
    expect(provider.exampleIds()).toEqual(EXAMPLES.map((e) => e.id));
    expect(provider.examplePlan("night-light")).not.toBeNull();
    expect(provider.examplePlan("no-such-example")).toBeNull();
  });

  it("gives an example plan its sheets URL and copies the pack field for field", () => {
    const out = provider.sheetsFor(planOf("night-light"), { exampleId: "night-light" });
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    const { pack, verdict } = pagePipeline(planOf("night-light"));
    expect(pack).not.toBeNull();
    expect(out.sheets).toEqual({ url: `${SITE}/sheets/night-light`, carried_parts: [] });
    expect(out.verdictHeadline).toBe(verdict.headline);
    expect(out.aiText).toBe(pack!.aiText);
    expect(out.steps.map((s) => [s.number, s.title, s.before, s.works])).toEqual(pack!.steps.map((s) => [s.number, s.title, s.before, s.works]));
    expect(out.wires.map((w) => [w.number, w.step, w.from, w.to, w.colour, w.jumper, w.net])).toEqual(
      pack!.wires.map((w) => [w.number, w.step, w.from, w.to, w.colour, w.jumper, w.net]),
    );
  });

  it("gives a plan input a /check#plan= link that decodes to the checked plan, even for a plan equal to an example", () => {
    const custom = JSON.parse(JSON.stringify(planOf("night-light")).replaceAll("R1", "R9")) as IGORPlan;
    for (const plan of [custom, planOf("night-light")]) {
      const out = provider.sheetsFor(plan);
      expect(out.kind).toBe("ok");
      if (out.kind !== "ok") return;
      const url = (out.sheets as { url: string }).url;
      expect(url.startsWith(`${SITE}/check#plan=`)).toBe(true);
      const decoded = decodePlanLink(url.slice(`${SITE}/check#plan=`.length));
      expect(decoded.ok).toBe(true);
      expect(decoded.ok && (decoded.plan as IGORPlan).connections.length).toBeGreaterThan(0);
    }
  });

  it("adds local_url and local_note only when localSiteBase is set", () => {
    const hosted = provider.sheetsFor(planOf("night-light"));
    const local = buildSheetsProvider(context, { siteBase: SITE, localSiteBase: "http://localhost:3000" });
    const withLocal = local.sheetsFor(planOf("night-light"));
    const byId = local.sheetsFor(planOf("night-light"), { exampleId: "night-light" });
    if (hosted.kind !== "ok" || withLocal.kind !== "ok" || byId.kind !== "ok") throw new Error("expected ok");
    expect(hosted.sheets).not.toHaveProperty("local_url");
    expect(hosted.sheets).not.toHaveProperty("local_note");
    const w = withLocal.sheets as { url: string; local_url: string; local_note: string };
    expect(w.local_url).toBe(w.url.replace(SITE, "http://localhost:3000"));
    expect(w.local_note.length).toBeGreaterThan(0);
    expect(byId.sheets).toMatchObject({ url: `${SITE}/sheets/night-light`, local_url: "http://localhost:3000/sheets/night-light" });
    // withSiteBase on the hosted provider changes the origin only.
    const rebound = provider.withSiteBase("https://other.test").sheetsFor(planOf("night-light"), { exampleId: "night-light" });
    expect(rebound.kind === "ok" && rebound.sheets).toEqual({ url: "https://other.test/sheets/night-light", carried_parts: [] });
  });

  it("gives an oversize plan url null with the codec reason and still returns steps, wires and sketch", () => {
    const big = { ...planOf("night-light"), notes: ["x".repeat(LINK_LIMIT)] } as IGORPlan;
    const out = provider.sheetsFor(big);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    const expected = encodePlanLink(big);
    expect(expected.ok).toBe(false);
    expect(out.sheets).toEqual({ url: null, reason: expected.ok ? "" : expected.reason });
    expect(out.steps.length).toBeGreaterThan(0);
    expect(out.wires.length).toBeGreaterThan(0);
    expect(out.sketch).toBeDefined();
    expect(out.aiText.length).toBeGreaterThan(0);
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