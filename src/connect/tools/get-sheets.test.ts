/** Spec mcp-sheets, task 3.2: the get_sheets handler. */
import { describe, expect, it } from "vitest";
import { library, makeCtx, profile, libraryWithHazard, examplePlan } from "../../../tests/helpers/connect-fixtures";
import type { ConnectContext } from "../envelope";
import type { SheetsProvider } from "../sheets-provider";
import { unverifiedForPlan } from "../unverified";
import { encodePlanLink, LINK_LIMIT } from "../plan-link";
import { getSheets } from "./get-sheets";

const run = (input: unknown, ctx: ConnectContext, lib = library) => getSheets(input, lib, profile, ctx);
const stub = (sheetsFor: SheetsProvider["sheetsFor"]): SheetsProvider => ({
  sheetsFor,
  exampleIds: () => ["night-light"],
  examplePlan: (id) => (id === "night-light" ? examplePlan("night-light") : null),
  withSiteBase: () => stub(sheetsFor),
});

describe("get_sheets", () => {
  it("returns a schema error for both, neither or a bad plan", async () => {
    const ctx = await makeCtx();
    for (const input of [{}, { plan: examplePlan("night-light"), example_id: "night-light" }, { plan: { nope: 1 } }, null]) {
      expect(run(input, ctx).result).toMatchObject({ kind: "schema_error" });
    }
  });

  it("names every example id for an unknown id", async () => {
    const ctx = await makeCtx();
    const r = run({ example_id: "nope" }, ctx).result as { kind: string; reason: string };
    expect(r.kind).toBe("error");
    for (const id of ctx.sheets!.exampleIds()) expect(r.reason).toContain(id);
  });

  it("says so when the server has no sheets provider", async () => {
    const ctx = await makeCtx();
    delete ctx.sheets;
    expect(run({ example_id: "night-light" }, ctx).result).toMatchObject({ kind: "error", reason: expect.stringContaining("not available") });
  });

  it("refuses a plan that uses a mains part, with no sheets", async () => {
    const ctx = await makeCtx();
    const hazard = libraryWithHazard("led-5mm", "mains");
    const r = run({ example_id: "night-light" }, ctx, hazard).result as Record<string, unknown>;
    expect(r.kind).toBe("refusal");
    for (const k of ["wires", "steps", "sketch", "sheets"]) expect(r).not.toHaveProperty(k);
  });

  type Ok = { kind: string; wires: unknown[]; steps: unknown[]; ai_text: string; sheets: Record<string, unknown>; sketch: { ok: boolean } };

  it("gives the sheets of an example; its id and its plan differ only in the link", async () => {
    const ctx = await makeCtx();
    const byId = run({ example_id: "night-light" }, ctx);
    const byPlan = run({ plan: examplePlan("night-light") }, ctx);
    const a = byId.result as Ok;
    const b = byPlan.result as Ok;
    expect(a.kind).toBe("ok");
    expect(a.wires.length).toBeGreaterThan(0);
    expect(a.steps.length).toBeGreaterThan(0);
    expect(a.ai_text.length).toBeGreaterThan(0);
    expect({ ...byId, result: { ...a, sheets: null } }).toEqual({ ...byPlan, result: { ...b, sheets: null } });
    expect(a.sheets).toEqual({ url: "https://igor.test/sheets/night-light", carried_parts: [] });
    expect((b.sheets.url as string).startsWith("https://igor.test/check#plan=")).toBe(true);
  });

  it("adds local_url and local_note only when the provider has a localSiteBase", async () => {
    const hosted = (run({ plan: examplePlan("night-light") }, await makeCtx()).result as Ok).sheets;
    expect(hosted).not.toHaveProperty("local_url");
    expect(hosted).not.toHaveProperty("local_note");
    const ctx = await makeCtx(library, { siteBase: "https://igor.test", localSiteBase: "http://localhost:3000" });
    const local = (run({ plan: examplePlan("night-light") }, ctx).result as Ok).sheets;
    expect(String(local.local_url).startsWith("http://localhost:3000/check#plan=")).toBe(true);
    expect(typeof local.local_note).toBe("string");
    const byId = (run({ example_id: "night-light" }, ctx).result as Ok).sheets;
    expect(byId.local_url).toBe("http://localhost:3000/sheets/night-light");
  });

  it("gives url null with the codec reason, and full sheets, for a plan too big for a link", async () => {
    const plan = { ...examplePlan("night-light"), notes: ["x".repeat(LINK_LIMIT)] };
    const r = run({ plan }, await makeCtx()).result as Ok;
    expect(r.kind).toBe("ok");
    const expected = encodePlanLink(plan);
    expect(expected.ok).toBe(false);
    expect(r.sheets).toEqual({ url: null, reason: expected.ok ? "" : expected.reason });
    expect(r.steps.length).toBeGreaterThan(0);
    expect(r.wires.length).toBeGreaterThan(0);
    expect(r.sketch).toBeDefined();
  });

  it("asks the provider for an example link only for an example_id input", async () => {
    const seen: unknown[] = [];
    const ctx = { ...(await makeCtx()), sheets: stub((_p, source) => { seen.push(source); return { kind: "blocked", problems: [] }; }) };
    run({ example_id: "night-light" }, ctx);
    run({ plan: examplePlan("night-light") }, ctx);
    expect(seen).toEqual([{ exampleId: "night-light" }, undefined]);
  });

  it("lists the plan's unverified parts", async () => {
    const ctx = await makeCtx();
    const plan = examplePlan("night-light");
    expect(run({ plan }, ctx).unverified).toEqual(unverifiedForPlan(library, plan));
    expect(run({ plan }, ctx).unverified.length).toBeGreaterThan(0);
  });

  it("passes a blocked outcome through with buildable false and no sheets", async () => {
    const ctx = { ...(await makeCtx()), sheets: stub(() => ({ kind: "blocked", problems: [] })) };
    const r = run({ example_id: "night-light" }, ctx).result as Record<string, unknown>;
    expect(r).toEqual({ kind: "blocked", buildable: false, problems: [] });
  });

  it("returns the pack's message when the sheets fail for another reason", async () => {
    const ctx = { ...(await makeCtx()), sheets: stub(() => ({ kind: "error", message: "too many parts on one pin" })) };
    expect(run({ example_id: "night-light" }, ctx).result).toEqual({ kind: "error", reason: "too many parts on one pin" });
  });

  it("does not throw when the provider throws", async () => {
    const ctx = { ...(await makeCtx()), sheets: stub(() => { throw new Error("boom"); }) };
    expect(run({ example_id: "night-light" }, ctx).result).toMatchObject({ kind: "error" });
  });
});