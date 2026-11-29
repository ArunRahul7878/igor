// Feature: connect, Property 4: No trust is gained in transit (C3)
// **Validates: Requirements 2.6, 2.7, 2.8, 2.9, 7.3, 7.4, 7.6**
//
// The oracle is a separate walk over the output JSON, not the handler's helper. A reference
// library has some cards verified in memory (`asVerifiedInMemory`); a verified value in a result
// is allowed only for a card that is verified there or in the call's own input.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyFixesTool } from "../../src/connect/tools/apply-fixes";
import { checkPlanTool } from "../../src/connect/tools/check-plan";
import { findPartTool } from "../../src/connect/tools/find-part";
import { getBoardTool } from "../../src/connect/tools/get-board";
import { getPartTool } from "../../src/connect/tools/get-part";
import { pinSyncCheck } from "../../src/connect/tools/pin-sync-check";
import { validatePartCardTool } from "../../src/connect/tools/validate-part-card";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { defaultProfile, examplePlan, examplePlanNames, library as realLibrary } from "../helpers/connect-fixtures";
import { arbCard, arbPlan } from "./arbitraries";
import { asVerifiedInMemory } from "./arbitraries/trust";
import { fcParams } from "./helpers/fc-config";

const ctx = { igorVersion: "t", dataHash: "0".repeat(64) };
const board = defaultProfile();
const cards = [...realLibrary.partCards.values()].map((e) => e.card);

function withVerified(ids: ReadonlySet<string>): Library {
  const map = new Map(realLibrary.partCards);
  for (const id of ids) {
    const e = map.get(id);
    if (e !== undefined) map.set(id, { ...e, card: { ...e.card, trust: asVerifiedInMemory(e.card.trust) } });
  }
  return { ...realLibrary, partCards: map };
}

/** Every `verified: true` and every `trust.level === "verified"`, with the id of the nearest enclosing object that has one. */
function verifiedValues(node: unknown, id: string | null = null, out: Array<{ id: string | null; what: string }> = []): typeof out {
  if (Array.isArray(node)) node.forEach((n) => verifiedValues(n, id, out));
  else if (typeof node === "object" && node !== null) {
    const o = node as Record<string, unknown>;
    const here = typeof o.id === "string" ? o.id : id;
    if (o.verified === true) out.push({ id: here, what: "verified: true" });
    if (o.level === "verified") out.push({ id: here, what: "level verified" });
    for (const v of Object.values(o)) verifiedValues(v, here, out);
  }
  return out;
}

const verifiedIds = (lib: Library): Set<string> =>
  new Set([...lib.partCards].filter(([, e]) => e.card.trust.verified).map(([id]) => id));

function assertNoTrustGained(output: unknown, lib: Library, input: unknown): void {
  const allowed = new Set([...verifiedIds(lib), ...verifiedValues(input).map((v) => v.id ?? "")]);
  for (const v of verifiedValues(output)) expect(allowed.has(v.id ?? ""), `${v.what} for ${v.id}`).toBe(true);
}

function assertListed(output: { unverified: Array<{ id?: string; ref?: string }> }, lib: Library, ids: string[], plan?: IGORPlan): void {
  const listed = new Set(output.unverified.map((u) => u.id));
  for (const id of ids) {
    const e = lib.partCards.get(id);
    if (e !== undefined && !e.card.trust.verified) expect(listed.has(id), `card ${id} listed`).toBe(true);
  }
  if (plan !== undefined) {
    const refs = new Set(output.unverified.map((u) => u.ref));
    for (const p of plan.parts) {
      const e = lib.partCards.get(p.part);
      if (e !== undefined && !e.card.trust.verified) expect(refs.has(p.ref), `ref ${p.ref} listed`).toBe(true);
    }
  }
}

const arbVerifiedSet = fc.subarray(cards.map((c) => c.id));
const arbPlanAny = fc.oneof(fc.constantFrom(...examplePlanNames()).map((n) => examplePlan(n)), arbPlan({ cards, boards: [board] }));
const params = { ...fcParams(), numRuns: Math.max(100, fcParams().numRuns ?? 100) };

describe("Property 4: no trust gained (C3)", () => {
  it("lookup tools return only the verified values the library already has, and list every unverified card", () => {
    fc.assert(
      fc.property(arbVerifiedSet, fc.constantFrom(...cards.map((c) => c.id)), (ids, id) => {
        const lib = withVerified(new Set(ids));
        const input = { id };
        const out = getPartTool(input, lib, ctx);
        assertNoTrustGained(out, lib, input);
        assertListed(out, lib, [id]);
        const found = findPartTool({ query: id }, lib, ctx);
        assertNoTrustGained(found, lib, { query: id });
        assertListed(found, lib, [id]);
        assertNoTrustGained(getBoardTool({}, lib, board, ctx), lib, {});
      }),
      params,
    );
  });

  it("plan tools list every unverified plan part and add no verified value", () => {
    fc.assert(
      fc.property(arbVerifiedSet, arbPlanAny, (ids, plan) => {
        const lib = withVerified(new Set(ids));
        for (const out of [checkPlanTool({ plan }, lib, board, ctx), applyFixesTool({ plan }, lib, board, ctx), pinSyncCheck({ plan, source: "int x = 1;" }, lib, board, ctx)]) {
          if ((out.result as { kind?: string }).kind === "schema_error") continue;
          assertNoTrustGained(out, lib, { plan });
          const revised = (out.result as { plan?: IGORPlan }).plan ?? plan;
          assertListed(out, lib, [], revised);
        }
      }),
      params,
    );
  });

  it("a draft card, even one that claims to be verified, is never trusted and is always listed", () => {
    fc.assert(
      fc.property(arbCard(), fc.boolean(), (card: IGORPartCard, claim) => {
        const draft = claim ? { ...card, trust: asVerifiedInMemory(card.trust) } : card;
        const out = validatePartCardTool({ card: draft }, realLibrary, board, ctx);
        const text = JSON.stringify(out);
        expect(text).not.toMatch(/"verified":\s*true/);
        expect(text).not.toContain('"level":"verified"');
        expect("card" in (out.result as object)).toBe(false);
        expect(out.unverified.map((u) => u.id)).toContain(draft.id);
        if (claim) {
          const r = out.result as { passed: boolean; schema_issues: Array<{ code: string }> };
          expect(r.passed).toBe(false);
          expect(r.schema_issues.some((i) => i.code === "DRAFT_CLAIMS_VERIFIED")).toBe(true);
        }
      }),
      params,
    );
  });
});
