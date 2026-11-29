/** Task 1.2: envelope shape and the library hash (Requirements 2.1, 2.2, 2.3). */
import { describe, expect, it } from "vitest";
import { library, makeCtx } from "../../tests/helpers/connect-fixtures";
import { dataHash, envelope } from "./envelope";
import type { Library } from "../parts";

describe("envelope", () => {
  it("has exactly the four keys, in order", async () => {
    const ctx = await makeCtx();
    const e = envelope(ctx, [], { x: 1 });
    expect(Object.keys(e)).toEqual(["igor_version", "data_hash", "unverified", "result"]);
    expect(e.igor_version).toBe(ctx.igorVersion);
    expect(e.data_hash).toBe(ctx.dataHash);
  });

  it("sorts unverified entries by id then ref", async () => {
    const ctx = await makeCtx();
    const e = envelope(ctx, [{ id: "b", fact: "x" }, { ref: "U1", fact: "y" }, { id: "a", fact: "z" }], null);
    expect(e.unverified.map((u) => u.id ?? u.ref)).toEqual(["U1", "a", "b"]);
  });
});

describe("dataHash", () => {
  it("is a SHA-256 hex digest and is stable", async () => {
    const a = await dataHash(library);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await dataHash(library)).toBe(a);
  });

  it("changes when one field of one card changes", async () => {
    const [id, entry] = [...library.partCards.entries()][0];
    const changed: Library = {
      ...library,
      partCards: new Map(library.partCards).set(id, {
        ...entry,
        card: { ...entry.card, notes: [...(entry.card.notes ?? []), "changed"] },
      }),
    };
    expect(await dataHash(changed)).not.toBe(await dataHash(library));
  });

  it("does not depend on field order inside a document", async () => {
    const [id, entry] = [...library.partCards.entries()][0];
    const reordered = Object.fromEntries(Object.entries(entry.card).reverse()) as typeof entry.card;
    const other: Library = { ...library, partCards: new Map(library.partCards).set(id, { ...entry, card: reordered }) };
    expect(await dataHash(other)).toBe(await dataHash(library));
  });

  it("does not depend on map insertion order", async () => {
    const reversed: Library = { ...library, partCards: new Map([...library.partCards.entries()].reverse()) };
    expect(await dataHash(reversed)).toBe(await dataHash(library));
  });
});
