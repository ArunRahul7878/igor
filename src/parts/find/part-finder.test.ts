/**
 * Spec parts-and-schemas, task 6.1: part finder examples.
 * Requirements: 5.1-5.9.
 */
import { describe, expect, it } from "vitest";
import hx711 from "../../../data/parts/hx711.json";
import led from "../../../data/parts/led-5mm.json";
import type { IGORPartCard } from "../generated/part-card";
import type { Library } from "../load/library";
import { findById, findByText } from "./part-finder";

function lib(cards: IGORPartCard[]): Library {
  return {
    partCards: new Map(cards.map((card) => [card.id, { fileName: `${card.id}.json`, card }])),
    boardProfiles: new Map(),
    recipes: new Map(),
    duplicates: [],
  };
}

const hx = hx711 as unknown as IGORPartCard;
const ld = led as unknown as IGORPartCard;
// Same alias and marking text as hx711, to force a multi-match.
const twin: IGORPartCard = {
  ...hx,
  id: "a-twin",
  identity: { ...hx.identity, name: "Twin", aliases: ["HX711"], markings: [] },
};
const library = lib([ld, hx, twin]);

describe("findById", () => {
  it("returns the card for an exact id, or null", () => {
    expect(findById(library, "hx711")?.card.id).toBe("hx711");
    expect(findById(library, "nope")).toBeNull();
  });
});

describe("findByText", () => {
  it("matches case-insensitively with whitespace collapsed, ordered by id", () => {
    const r = findByText(library, "  hx711 ");
    expect(r.map((m) => m.card.id)).toEqual(["a-twin", "hx711"]);
  });

  it("picks the highest-priority reason", () => {
    const r = findByText(library, "HX711");
    expect(r.find((m) => m.card.id === "hx711")?.reason).toBe("id");
    expect(r.find((m) => m.card.id === "a-twin")?.reason).toBe("alias");
  });

  it("matches names and markings", () => {
    expect(findByText(library, "hx711   LOAD-cell amplifier module")[0]?.reason).toBe("name");
    expect(findByText(library, "gnd  dt sck vcc")[0]?.reason).toBe("marking");
  });

  it("returns [] for empty, whitespace and unknown queries", () => {
    expect(findByText(library, "")).toEqual([]);
    expect(findByText(library, " \t\n ")).toEqual([]);
    expect(findByText(library, "zzz")).toEqual([]);
  });
});
