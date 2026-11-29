/** Task 4.2: validate_part_card (Requirements 7.1 to 7.8). */
import { describe, expect, it } from "vitest";
import type { Library } from "../../parts";
import { findById } from "../../parts";
import { library, makeCtx, profile } from "../../../tests/helpers/connect-fixtures";
import { DRAFT_CLAIMS_VERIFIED, validatePartCardTool } from "./validate-part-card";
import type { ValidateCardOutput } from "./validate-part-card";

const real = () => JSON.parse(JSON.stringify(findById(library, "led-5mm")!.card)) as Record<string, unknown>;
const run = async (input: unknown, lib: Library = library) => validatePartCardTool(input, lib, profile, await makeCtx());

function keysNamedVerifiedTrue(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => keysNamedVerifiedTrue(n, found));
  else if (typeof node === "object" && node !== null) {
    for (const [k, v] of Object.entries(node)) {
      if (k === "verified" && v === true) found.push(k);
      keysNamedVerifiedTrue(v, found);
    }
  }
  return found;
}

describe("validate_part_card", () => {
  it("passes a valid draft, returns no card, and lists the draft as unverified", async () => {
    const r = await run({ card: real() });
    const res = r.result as ValidateCardOutput;
    expect(res.schema_issues).toEqual([]);
    expect(res.passed).toBe(res.integrity_issues.every((i) => i.severity !== "error"));
    expect("card" in res).toBe(false);
    expect(r.unverified).toEqual([{ id: "led-5mm", fact: expect.stringContaining("draft") }]);
  });

  it("reports schema issues with path, code and message for an invalid draft", async () => {
    const c = real();
    delete c.pins;
    const res = (await run({ card: c })).result as ValidateCardOutput;
    expect(res.passed).toBe(false);
    expect(res.schema_issues.length).toBeGreaterThan(0);
    for (const i of res.schema_issues) expect(Object.keys(i).sort()).toEqual(["code", "message", "path"]);
  });

  it("reports integrity issues, for example a card id that does not match the file name", async () => {
    const c = real();
    c.id = "led-5mm";
    const res = (await run({ card: c })).result as ValidateCardOutput;
    expect(res.integrity_issues.every((i) => i.severity === "error" || i.severity === "warning")).toBe(true);
  });

  it("flags a draft that claims to be verified and never repeats the flag as true", async () => {
    const c = real();
    c.trust = { ...(c.trust as object), level: "verified", verified: true, verified_by: "Me", verified_on: "2026-01-01" };
    const r = await run({ card: c });
    const res = r.result as ValidateCardOutput;
    expect(res.passed).toBe(false);
    expect(res.schema_issues.some((i) => i.code === DRAFT_CLAIMS_VERIFIED)).toBe(true);
    expect(keysNamedVerifiedTrue(r)).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/"verified":\s*true/);
  });

  it("does not change the library or store the draft", async () => {
    const before = JSON.stringify([[...library.partCards], [...library.boardProfiles]]);
    const c = real();
    c.id = "brand-new-draft";
    await run({ card: c });
    expect(JSON.stringify([[...library.partCards], [...library.boardProfiles]])).toBe(before);
    expect(library.partCards.has("brand-new-draft")).toBe(false);
  });

  it("aborts with an error result and no validation fields when the library changes during the call", async () => {
    class Shifty extends Map<string, never> {
      calls = 0;
      [Symbol.iterator](): MapIterator<[string, never]> {
        this.calls += 1;
        const it = super[Symbol.iterator]();
        if (this.calls === 3) this.set("sneaky", {} as never);
        return it;
      }
    }
    const lib = { ...library, partCards: new Shifty([...library.partCards] as never) } as unknown as Library;
    const res = (await run({ card: real() }, lib)).result as unknown as Record<string, unknown>;
    expect(res.kind).toBe("error");
    for (const k of ["passed", "schema_issues", "integrity_issues"]) expect(k in res).toBe(false);
  });

  it("returns a schema error for input with no card and an issue list for non-object cards", async () => {
    expect((await run({})).result).toMatchObject({ kind: "schema_error" });
    for (const c of [null, 5, "x", [], { id: 1 }]) {
      const res = (await run({ card: c })).result as ValidateCardOutput;
      expect(res.passed).toBe(false);
      expect(res.schema_issues.length).toBeGreaterThan(0);
    }
  });
});
