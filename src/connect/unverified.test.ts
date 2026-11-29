/** Task 1.2: unverified entries (Requirements 2.4, 2.5, 2.6). */
import { describe, expect, it } from "vitest";
import { examplePlan, library } from "../../tests/helpers/connect-fixtures";
import type { IGORPartCard, Library } from "../parts";
import { deepEqualJson, isVerifiedCard, unverifiedForCards, unverifiedForInput, unverifiedForPlan } from "./unverified";

function anyCard(): IGORPartCard {
  return [...library.partCards.values()][0].card;
}

function withVerified(card: IGORPartCard): Library {
  const verified = {
    ...card,
    trust: { ...card.trust, level: "verified", verified: true, verified_by: "Test", verified_on: "2026-01-01" },
  } as IGORPartCard;
  return { ...library, partCards: new Map(library.partCards).set(card.id, { fileName: `${card.id}.json`, card: verified }) };
}

describe("unverified helpers", () => {
  it("lists unverified library cards by id and skips unknown ids", () => {
    const id = anyCard().id;
    const got = unverifiedForCards(library, [id, id, "no-such-card"]);
    expect(got).toHaveLength(isVerifiedCard(anyCard()) ? 0 : 1);
    if (got.length === 1) expect(got[0].id).toBe(id);
  });

  it("lists plan refs whose card is unverified", () => {
    const plan = examplePlan("plant-alarm");
    const got = unverifiedForPlan(library, plan);
    for (const e of got) expect(plan.parts.map((p) => p.ref)).toContain(e.ref);
    expect(got.length).toBeGreaterThan(0);
  });

  it("lists a draft input, and a card with no id", () => {
    expect(unverifiedForInput(library, { id: "draft-1" })).toEqual([
      { id: "draft-1", fact: expect.stringContaining("draft") },
    ]);
    expect(unverifiedForInput(library, 42)).toHaveLength(1);
  });

  it("lists an input that equals the library card when that card is not verified", () => {
    expect(unverifiedForInput(library, anyCard())).toHaveLength(isVerifiedCard(anyCard()) ? 0 : 1);
  });

  it("does not list an input deep-equal to a verified library card, and lists it once changed", () => {
    const card = anyCard();
    const lib = withVerified(card);
    const stored = lib.partCards.get(card.id)!.card;
    expect(unverifiedForInput(lib, JSON.parse(JSON.stringify(stored)))).toEqual([]);
    expect(unverifiedForInput(lib, { ...stored, notes: ["edited"] })).toHaveLength(1);
  });

  it("deepEqualJson ignores key order but not array order", () => {
    expect(deepEqualJson({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(deepEqualJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(deepEqualJson(null, {})).toBe(false);
  });
});
