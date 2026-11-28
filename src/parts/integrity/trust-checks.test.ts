/**
 * Spec parts-and-schemas, task 5.3: trust checks and reset.
 * Requirements: 10.4, 10.5, 10.6, 10.8, 10.10, 10.11.
 */
import { describe, expect, it } from "vitest";
import ledCard from "../../../data/parts/led-5mm.json";
import type { IGORPartCard } from "../generated/part-card";
import type { Library } from "../load/library";
import { resetToUnverified } from "../trust/reset";
import { TRUST_CHECKS } from "./trust-checks";

const base = ledCard as unknown as IGORPartCard;

function libraryOf(card: IGORPartCard): Library {
  return {
    partCards: new Map([[card.id, { fileName: `${card.id}.json`, card }]]),
    boardProfiles: new Map(),
    recipes: new Map(),
    duplicates: [],
  };
}

function withTrust(trust: Partial<IGORPartCard["trust"]>): IGORPartCard {
  return { ...base, trust: { ...base.trust, ...trust } };
}

function run(name: string, card: IGORPartCard) {
  const check = TRUST_CHECKS.find((c) => c.name === name);
  if (!check) throw new Error(`missing check ${name}`);
  return check.run(libraryOf(card));
}

const hand = (over: object) => ({
  id: "h1",
  what: "w",
  how: "h",
  done: false,
  ...over,
});

describe("trust checks", () => {
  it("exports the three checks", () => {
    expect(TRUST_CHECKS.map((c) => c.name)).toEqual([
      "verified-has-results",
      "verified-has-date",
      "unverified-hand-checks-open",
    ]);
  });

  it("verified-has-results: passes with a result, fails without", () => {
    const ok = withTrust({ verified: true, hand_checks: [hand({ done: true, result: "ok" })] });
    const bad = withTrust({ verified: true, hand_checks: [hand({ done: true, result: " " })] });
    expect(run("verified-has-results", ok)).toEqual([]);
    const issues = run("verified-has-results", bad);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "/trust/hand_checks/0/result", severity: "error" });
  });

  it("verified-has-date: passes with a date, fails with null", () => {
    expect(run("verified-has-date", withTrust({ verified: true, verified_on: "2026-01-01" }))).toEqual([]);
    const issues = run("verified-has-date", withTrust({ verified: true, verified_on: null }));
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toBe("/trust/verified_on");
  });

  it("unverified-hand-checks-open: warns on done check without result", () => {
    const bad = withTrust({ verified: false, hand_checks: [hand({ done: true })] });
    const issues = run("unverified-hand-checks-open", bad);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("warning");
    const ok = withTrust({ verified: false, hand_checks: [hand({ done: true, result: "seen" })] });
    expect(run("unverified-hand-checks-open", ok)).toEqual([]);
  });
});

describe("resetToUnverified", () => {
  it("resets trust, reopens affected checks and does not mutate the input", () => {
    const doc = withTrust({
      level: "verified",
      verified: true,
      verified_by: "ann",
      verified_on: "2026-01-01",
      hand_checks: [
        hand({ id: "a", done: true, result: "x", affects: ["pins"] }),
        hand({ id: "b", done: true, result: "y", affects: ["notes"] }),
      ],
    });
    const before = JSON.stringify(doc);
    const out = resetToUnverified(doc, ["pins"]);
    expect(JSON.stringify(doc)).toBe(before);
    expect(out.trust).toMatchObject({
      level: "imported",
      verified: false,
      verified_by: null,
      verified_on: null,
    });
    expect(out.trust.hand_checks.map((h) => h.done)).toEqual([false, true]);
  });
});
