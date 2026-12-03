/** Spec mcp-sheets, task 3.2: the get_sheets handler. */
import { describe, expect, it } from "vitest";
import { library, makeCtx, profile, libraryWithHazard, examplePlan } from "../../../tests/helpers/connect-fixtures";
import type { ConnectContext } from "../envelope";
import type { SheetsProvider } from "../sheets-provider";
import { unverifiedForPlan } from "../unverified";
import { getSheets } from "./get-sheets";

const run = (input: unknown, ctx: ConnectContext, lib = library) => getSheets(input, lib, profile, ctx);
const stub = (sheetsFor: SheetsProvider["sheetsFor"]): SheetsProvider => ({
  sheetsFor,
  exampleIds: () => ["night-light"],
  examplePlan: (id) => (id === "night-light" ? examplePlan("night-light") : null),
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

  it("gives the sheets of an example, the same for its id and for its plan", async () => {
    const ctx = await makeCtx();
    const byId = run({ example_id: "night-light" }, ctx);
    const byPlan = run({ plan: examplePlan("night-light") }, ctx);
    expect(byId).toEqual(byPlan);
    const r = byId.result as { kind: string; wires: unknown[]; steps: unknown[]; ai_text: string; sheets: unknown; sketch: { ok: boolean } };
    expect(r.kind).toBe("ok");
    expect(r.wires.length).toBeGreaterThan(0);
    expect(r.steps.length).toBeGreaterThan(0);
    expect(r.ai_text.length).toBeGreaterThan(0);
    expect(r.sheets).toEqual({ url: "/sheets/night-light" });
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