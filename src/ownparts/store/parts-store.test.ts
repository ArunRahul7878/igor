import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator } from "../../parts";
import type { IGORPartCard, SchemaSources } from "../../parts";
import type { PartSketch } from "../index";
import { mapSketchToCard } from "../sketch/card-mapper";
import {
  loadMyParts,
  MAX_OWN_PARTS,
  MY_PARTS_KEY,
  removeOwnCard,
  saveOwnCard,
} from "./parts-store";

const ROOT = resolve(__dirname, "..", "..", "..");
const SCHEMA_DIR = join(ROOT, "data", "schemas");
const FC51_PATH = join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json");

function loadValidator() {
  const get = (name: string): object =>
    JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8")) as object;
  const schemas: SchemaSources = {
    common: get("common"),
    partCard: get("part-card"),
    boardProfile: get("board-profile"),
    recipe: get("recipe"),
    igorPlan: get("igor-plan"),
    buildGuide: get("build-guide"),
    partSketch: get("part-sketch"),
  };
  return createSchemaValidator(schemas);
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

const fc51Sketch = JSON.parse(readFileSync(FC51_PATH, "utf8")) as PartSketch;
const makeCard = (name: string): IGORPartCard =>
  mapSketchToCard({ sketch: { ...fc51Sketch, name }, draftedOn: "2026-11-30" });

describe("Parts_Store", () => {
  const validator = loadValidator();

  it("saves a card, replaces in place on duplicate id, and removes by id", () => {
    const store = makeMemoryStorage();
    const first = makeCard("IR obstacle sensor");
    expect(saveOwnCard(first, validator, store)).toEqual({ ok: true });
    expect(loadMyParts(validator, store).cards).toEqual([first]);

    // Saving the same sketch/id twice keeps 1 card, not 2.
    const updated: IGORPartCard = { ...first, notes: ["Updated note."] };
    expect(saveOwnCard(updated, validator, store)).toEqual({ ok: true });
    expect(loadMyParts(validator, store).cards).toEqual([updated]);
    expect(loadMyParts(validator, store).cards).toHaveLength(1);

    removeOwnCard(first.id, validator, store);
    expect(loadMyParts(validator, store).cards).toEqual([]);
  });

  it("refuses a 21st distinct card with a plain sentence and keeps the 20 existing cards", () => {
    const store = makeMemoryStorage();
    for (let i = 1; i <= MAX_OWN_PARTS; i++) {
      expect(saveOwnCard(makeCard(`Sensor ${i}`), validator, store)).toEqual({ ok: true });
    }
    const res21 = saveOwnCard(makeCard("Sensor 21"), validator, store);
    expect(res21.ok).toBe(false);
    if (!res21.ok) {
      expect(res21.note).toMatch(/20/);
      expect(res21.note).toMatch(/remove/i);
    }
    expect(loadMyParts(validator, store).cards).toHaveLength(MAX_OWN_PARTS);
  });

  it("leaves unreadable JSON untouched in storage on load, save, and remove", () => {
    const store = makeMemoryStorage();
    const corrupt = "{corrupt-json";
    store.setItem(MY_PARTS_KEY, corrupt);

    const loaded = loadMyParts(validator, store);
    expect(loaded).toEqual({
      cards: [],
      skipped: 0,
      note: "IGOR could not read your saved parts.",
    });
    expect(store.getItem(MY_PARTS_KEY)).toBe(corrupt);

    const saved = saveOwnCard(makeCard("IR obstacle sensor"), validator, store);
    expect(saved.ok).toBe(false);
    expect(store.getItem(MY_PARTS_KEY)).toBe(corrupt);

    removeOwnCard("ir-obstacle-sensor", validator, store);
    expect(store.getItem(MY_PARTS_KEY)).toBe(corrupt);
  });

  it("skips bad and verified entries stored directly in storage", () => {
    const store = makeMemoryStorage();
    const good = makeCard("IR obstacle sensor");
    const verified: IGORPartCard = {
      ...makeCard("Forged sensor"),
      trust: {
        ...good.trust,
        level: "verified",
        verified: true,
        verified_by: "Someone",
        verified_on: "2026-11-30",
        hand_checks: good.trust.hand_checks.map((c) => ({ ...c, done: true, result: "ok" })),
      },
    };
    store.setItem(MY_PARTS_KEY, JSON.stringify([good, verified]));

    const loaded = loadMyParts(validator, store);
    expect(loaded.cards).toEqual([good]);
    expect(loaded.skipped).toBe(1);
    expect(loaded.note).toBe("IGOR could not read 1 saved part.");
  });

  it("returns the session-only sentence when storage.setItem throws", () => {
    const throwingStore: Storage = {
      ...makeMemoryStorage(),
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    const res = saveOwnCard(makeCard("IR obstacle sensor"), validator, throwingStore);
    expect(res).toEqual({
      ok: false,
      note: "IGOR could not save this. It will be gone when you close this page.",
    });
  });
});
