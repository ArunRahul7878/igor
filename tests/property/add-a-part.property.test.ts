/**
 * Spec add-a-part, task 2.3. Property AP7: the hook matches only card files.
 * The matcher is read from the real hook file. The oracle is plain string code.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams } from "./helpers/fc-config";

const ROOT = path.resolve(__dirname, "../..");
const hookFile = JSON.parse(readFileSync(path.join(ROOT, ".kiro/hooks/validate-part-card-on-save.json"), "utf8")) as {
  hooks: { matcher: string }[];
};
const matcher = new RegExp(hookFile.hooks[0].matcher);

const hasSeparator = (s: string): boolean => s.includes("/") || s.includes("\\");

/** Plain-code rule: directory is data/parts (either separator), name has no separator, name ends in .json. */
function oracle(prefixSegments: string[], seps: string[], sep: string, name: string): boolean {
  const dirOk = prefixSegments.length === 2 && prefixSegments[0] === "data" && prefixSegments[1] === "parts";
  void seps;
  void sep;
  return dirOk && !hasSeparator(name) && name.endsWith(".json") && name.length > ".json".length;
}

const segment = fc.constantFrom("data", "parts", "sub", "src", "plans", "Data", "parts2");
const separator = fc.constantFrom("/", "\\");
const stem = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
const suffix = fc.constantFrom(".json", ".md", ".jsonl", ".json.bak", ".JSON", "");
// A name may also hold a separator, which makes it a nested path.
const name = fc
  .tuple(fc.option(fc.tuple(stem, separator), { nil: undefined }), stem, suffix)
  .map(([nested, s, suf]) => (nested ? `${nested[0]}${nested[1]}${s}${suf}` : `${s}${suf}`));

describe("AP7: the hook matches only card files", () => {
  it("accepts a path exactly when the directory is data/parts and the name is a .json file with no separator", () => {
    const biasedSegments: fc.Arbitrary<string[]> = fc.oneof(
      fc.constant<string[]>(["data", "parts"]),
      fc.array<string>(segment, { minLength: 1, maxLength: 3 }),
    );
    fc.assert(
      fc.property(
        biasedSegments,
        fc.array(separator, { minLength: 3, maxLength: 3 }),
        separator,
        name,
        (segments, seps, sep, fileName) => {
          const dir = segments.map((s, i) => (i === 0 ? s : seps[i - 1] + s)).join("");
          const full = `${dir}${sep}${fileName}`;
          expect(matcher.test(full), full).toBe(oracle(segments, seps, sep, fileName));
        },
      ),
      fcParams() as fc.Parameters<[string[], string[], string, string]>,
    );
  });

  it("accepts a plain card path with either separator", () => {
    expect(matcher.test("data/parts/led-5mm.json")).toBe(true);
    expect(matcher.test("data\\parts\\led-5mm.json")).toBe(true);
  });
});
