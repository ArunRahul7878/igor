import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { findById, findByText } from "../../parts";
import type { IGORPartCard } from "../../parts";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { PartSketch } from "../index";
import { mapSketchToCard } from "../sketch/card-mapper";
import { mergeLibrary } from "./merge";

const ROOT = resolve(__dirname, "..", "..", "..");
const FC51_PATH = join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json");
const fc51Sketch = JSON.parse(readFileSync(FC51_PATH, "utf8")) as PartSketch;

describe("mergeLibrary", () => {
  const { library: base, validator } = loadRealLibrary();
  const fc51Card = mapSketchToCard({
    sketch: fc51Sketch,
    draftedOn: "2026-11-30",
    takenIds: new Set(base.partCards.keys()),
  });

  it("lets built-in ids win over a same-id Own_Card", () => {
    const builtInId = [...base.partCards.keys()][0];
    const builtInEntry = base.partCards.get(builtInId)!;
    const collidingOwnCard: IGORPartCard = { ...fc51Card, id: builtInId };

    const merged = mergeLibrary(base, [collidingOwnCard], validator);
    expect(merged.partCards.get(builtInId)?.card).toBe(builtInEntry.card);
    expect(merged.partCards.size).toBe(base.partCards.size);
  });

  it("returns equal cards and reuses boardProfiles, recipes and duplicates by reference when ownCards is empty", () => {
    const merged = mergeLibrary(base, [], validator);
    expect([...merged.partCards.entries()]).toEqual([...base.partCards.entries()]);
    expect(merged.boardProfiles).toBe(base.boardProfiles);
    expect(merged.recipes).toBe(base.recipes);
    expect(merged.duplicates).toBe(base.duplicates);
  });

  it("leaves the base Library and its inner maps completely untouched", () => {
    const frozenBase = Object.freeze({
      partCards: base.partCards,
      boardProfiles: base.boardProfiles,
      recipes: base.recipes,
      duplicates: Object.freeze([...base.duplicates]),
    });
    const baseSizeBefore = base.partCards.size;

    const merged = mergeLibrary(frozenBase, [fc51Card], validator);
    expect(base.partCards.size).toBe(baseSizeBefore);
    expect(base.partCards.has(fc51Card.id)).toBe(false);
    expect(merged.partCards.has(fc51Card.id)).toBe(true);
    expect(merged.partCards.size).toBe(baseSizeBefore + 1);
  });

  it("drops Own_Cards that fail the part-card schema or are not imported", () => {
    const invalidCard = { ...fc51Card, id: "bad-card", pins: [] } as unknown as IGORPartCard;
    const verifiedCard: IGORPartCard = {
      ...fc51Card,
      id: "forged-verified",
      trust: {
        ...fc51Card.trust,
        level: "verified",
        verified: true,
        verified_by: "Someone",
        verified_on: "2026-11-30",
        hand_checks: fc51Card.trust.hand_checks.map((c) => ({ ...c, done: true, result: "ok" })),
      },
    };
    const merged = mergeLibrary(base, [invalidCard, verifiedCard, fc51Card]);
    expect(merged.partCards.has("bad-card")).toBe(false);
    expect(merged.partCards.has("forged-verified")).toBe(false);
    expect(merged.partCards.has(fc51Card.id)).toBe(true);
  });

  it("makes Own_Cards findable by id, name, and alias via findById and findByText", () => {
    const merged = mergeLibrary(base, [fc51Card]);

    const byId = findById(merged, fc51Card.id);
    expect(byId?.card).toEqual(fc51Card);
    expect(byId?.reason).toBe("id");

    const byName = findByText(merged, "IR obstacle sensor");
    expect(byName.some((m) => m.card.id === fc51Card.id && m.reason === "name")).toBe(true);

    const byAlias = findByText(merged, "FC-51");
    expect(byAlias.some((m) => m.card.id === fc51Card.id && m.reason === "alias")).toBe(true);
  });
});
