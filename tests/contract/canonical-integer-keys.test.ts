/**
 * Regression: property "Canonical_Serializer canonical form / part cards" failed
 * when generated keys were integer-like ("5" next to "3a-a"). The oracle
 * JSON.stringify(JSON.parse(text)) moves integer-like keys to the front, while
 * the serializer correctly orders unlisted keys by code point.
 */
import { describe, expect, it } from "vitest";

import { serializeDocument } from "../../src/parts/canonical/serialize";
import { parseOrdered, rootKeys, writeOrdered } from "../property/helpers/ordered-json";

describe("canonical form with integer-like keys", () => {
  const doc = { x_5: 1, "5": "five", "3a-a": "mixed", "10": "ten", id: "led-5mm" };

  it("orders unlisted keys by code point, not numerically", () => {
    const result = serializeDocument(doc, "part-card");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ordered = parseOrdered(result.text);
    expect(rootKeys(ordered)).toEqual(["id", "10", "3a-a", "5", "x_5"]);
    expect(result.text).toBe(writeOrdered(ordered) + "\n");
  });

  it("shows why JSON.parse cannot be the oracle for key order", () => {
    const result = serializeDocument(doc, "part-card");
    if (!result.ok) throw new Error("serialize failed");
    expect(Object.keys(JSON.parse(result.text) as object).slice(0, 3)).toEqual(["5", "10", "id"]);
  });

  it("keeps the order inside nested objects", () => {
    const nested = { id: "n", x_map: { b: 1, "7": 2, "20": 3, "2a": 4 } };
    const result = serializeDocument(nested, "recipe");
    if (!result.ok) throw new Error("serialize failed");
    expect(result.text.indexOf('"20"')).toBeLessThan(result.text.indexOf('"2a"'));
    expect(result.text.indexOf('"2a"')).toBeLessThan(result.text.indexOf('"7"'));
    expect(result.text.indexOf('"7"')).toBeLessThan(result.text.indexOf('"b"'));
  });
});
