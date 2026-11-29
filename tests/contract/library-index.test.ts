/**
 * The browser-side library (app/check/library.ts) is built from a generated
 * module. These tests fail when that module is stale, and when any example plan
 * uses a part the browser-side library does not know.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildLibraryIndex, OUTPUT_PATH } from "../../scripts/gen-library-index";
import { context } from "../../app/check/library";
import { EXAMPLES } from "../../app/check/examples";
import { checkPlan } from "../../src/rules";

const ROOT = resolve(__dirname, "..", "..");
const PLANS = join(ROOT, "data", "plans", "examples");

describe("generated library index", () => {
  it("matches the files on disk (run `npm run generate:library` if this fails)", () => {
    const onDisk = readFileSync(join(ROOT, OUTPUT_PATH), "utf8");
    expect(onDisk).toBe(buildLibraryIndex(ROOT));
  });

  it("gives the browser library every part card in data/parts", () => {
    const files = readdirSync(join(ROOT, "data", "parts")).filter((f) => f.endsWith(".json"));
    expect(context.library.partCards.size).toBe(files.length);
  });
});

describe("example plans through the browser-side library", () => {
  const files = readdirSync(PLANS).filter((f) => f.endsWith(".igor.json")).sort();

  it.each(files)("%s names only parts the library knows", (file) => {
    const plan = JSON.parse(readFileSync(join(PLANS, file), "utf8")) as { parts: { ref: string; part: string }[] };
    const unknown = plan.parts.filter((p) => p.part !== "unknown" && !context.library.partCards.has(p.part));
    expect(unknown).toEqual([]);
    const result = checkPlan(plan, context);
    const text = JSON.stringify(result.problems ?? []);
    expect(text).not.toMatch(/not in the library|unknown part|PART_NOT_FOUND/i);
  });

  it("every plan on the starter list is a file in data/plans/examples", () => {
    for (const e of EXAMPLES) {
      expect(files).toContain(`${e.id}.igor.json`);
    }
  });
});
