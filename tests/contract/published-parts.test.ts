/**
 * data/published-parts.json, the list of part ids the public library holds (built by a Claude agent on
 * 4 December 2026, outside any Kiro spec). `get_sheets` carries in its link every card a plan uses that is not
 * on this list, so the list must never name a card that does not exist. It may lag behind data/parts: a card
 * that is not listed yet is carried, and the site ignores a carried card it already has.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MANIFEST_PATH, manifestText, partIdsIn } from "../../scripts/publish-parts";

const ROOT = resolve(__dirname, "..", "..");
const text = readFileSync(join(ROOT, MANIFEST_PATH), "utf8");
const ids = JSON.parse(text) as unknown;

describe("data/published-parts.json", () => {
  it("is a sorted list of unique ids in the publish:parts format", () => {
    expect(Array.isArray(ids)).toBe(true);
    const list = ids as string[];
    expect(list.every((id) => typeof id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(id))).toBe(true);
    expect(new Set(list).size).toBe(list.length);
    expect(text).toBe(manifestText(list));
  });

  it("names only cards that exist in data/parts", () => {
    for (const id of ids as string[]) expect(existsSync(join(ROOT, "data", "parts", `${id}.json`)), id).toBe(true);
    const onDisk = new Set(partIdsIn(ROOT));
    for (const id of ids as string[]) expect(onDisk.has(id), id).toBe(true);
  });

  it("is written by publish:parts only, never by check:part-card or generate:library", () => {
    for (const script of ["scripts/check-part-card.ts", "scripts/gen-library-index.ts"]) {
      expect(readFileSync(join(ROOT, script), "utf8"), script).not.toContain("published-parts");
    }
  });
});
