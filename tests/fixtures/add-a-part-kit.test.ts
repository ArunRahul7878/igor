/**
 * Spec add-a-part, task 1.2: the steering guide `.kiro/steering/add-a-part.md`
 * is checked against the repository it describes.
 * Requirements: 1.1, 1.2, 1.7, 1.8, 1.10.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

const guide = read(".kiro/steering/add-a-part.md");
const cardSchema = JSON.parse(read("data/schemas/part-card.schema.json"));
const commonSchema = JSON.parse(read("data/schemas/common.schema.json"));
const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };

/** Every key that appears under a `properties` object, at any depth. */
function propertyNames(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    for (const n of node) propertyNames(n, out);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "properties" && v && typeof v === "object") {
        for (const name of Object.keys(v as object)) out.add(name);
      }
      propertyNames(v, out);
    }
  }
  return out;
}

const backticked = [...guide.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);

describe("add-a-part steering guide", () => {
  it("has manual inclusion front matter", () => {
    expect(guide.replace(/\r\n/g, "\n")).toMatch(/^---\ninclusion: manual\n---\n/);
  });

  it("is under 150 lines", () => {
    const lines = guide.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
    expect(lines).toBeLessThan(150);
  });

  it("names every runtime.driver value in the schema", () => {
    const drivers: string[] = cardSchema.properties.runtime.properties.driver.enum;
    expect(drivers.length).toBeGreaterThan(0);
    for (const d of drivers) expect(guide, `driver ${d}`).toContain(`\`${d}\``);
  });

  it("names only npm scripts that exist", () => {
    const named = [...guide.matchAll(/npm run ([A-Za-z0-9:_-]+)/g)].map((m) => m[1]);
    expect(named).toContain("check:sketches");
    for (const s of named) expect(pkg.scripts, `npm run ${s}`).toHaveProperty(s);
  });

  it("names only files and folders that exist", () => {
    const paths = backticked.filter((t) => t.includes("/") && !/[\s<>*]/.test(t));
    expect(paths).toContain("data/parts/sw-420-vibration.json");
    expect(paths).toContain("data/parts/hc-sr501.json");
    for (const p of paths) {
      expect(existsSync(resolve(ROOT, p.replace(/\/$/, ""))), p).toBe(true);
    }
  });

  it("names only schema properties that exist", () => {
    const known = new Set([...propertyNames(cardSchema), ...propertyNames(commonSchema)]);
    // Backticked identifiers with an underscore are field names; dotted ones are paths of fields.
    const fields = backticked.filter((t) => /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(t) && /[_.]/.test(t));
    expect(fields.length).toBeGreaterThan(10);
    for (const f of fields) {
      for (const part of f.split(".")) expect(known.has(part), `${f} -> ${part}`).toBe(true);
    }
  });
});
