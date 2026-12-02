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

/**
 * Spec add-a-part, task 4.5: the two new cards and the tilt-light plan.
 * Requirements: 4.1 to 4.9.
 */
import { readdirSync } from "node:fs";
import { createSchemaValidator, validateDocument } from "../../src/parts";
import { FIRMWARE_COMMANDS } from "../../src/parts/integrity/firmware-commands";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (p: string): any => JSON.parse(read(p));
const schemaFile = (n: string): object => json(`data/schemas/${n}.schema.json`);
const validator = createSchemaValidator({
  common: schemaFile("common"),
  partCard: schemaFile("part-card"),
  boardProfile: schemaFile("board-profile"),
  recipe: schemaFile("recipe"),
  igorPlan: schemaFile("igor-plan"),
  buildGuide: schemaFile("build-guide"),
  partSketch: schemaFile("part-sketch"),
});

const NEW_CARDS = ["tilt-switch-sw520d", "flame-sensor-ky026"];

describe.each(NEW_CARDS)("new card %s", (id) => {
  const file = `data/parts/${id}.json`;
  const card = json(file);

  it("validates against the part card schema", () => {
    expect(validateDocument(validator, "part-card", `${id}.json`, card).issues).toEqual([]);
  });

  it("is imported and not verified", () => {
    expect(card.id).toBe(id);
    expect(card.trust.verified).toBe(false);
    expect(card.trust.verified_by).toBeNull();
    expect(card.trust.level).toBe("imported");
  });

  it("cites at least one datasheet or vendor page", () => {
    const kinds = (card.trust.sources as { kind: string }[]).map((s) => s.kind);
    expect(kinds.some((k) => k === "datasheet" || k === "vendor-page")).toBe(true);
  });

  it("has every hand check open with no result", () => {
    expect(card.trust.hand_checks.length).toBeGreaterThan(0);
    for (const h of card.trust.hand_checks) {
      expect(h.done, h.id).toBe(false);
      expect(h.result, h.id).toBeNull();
    }
  });

  it("self-tests with wait_edge, which the firmware lists", () => {
    expect(card.checks.self_test.command).toBe("wait_edge");
    expect(FIRMWARE_COMMANDS).toContain("wait_edge");
  });

  it("gives every pin a label", () => {
    for (const p of card.pins) expect(p.label.trim().length, p.id).toBeGreaterThan(0);
  });
});

describe("tilt-light example plan", () => {
  const plan = json("data/plans/examples/tilt-light.igor.json");

  it("validates against the plan schema", () => {
    expect(validateDocument(validator, "igor-plan", "tilt-light.igor.json", plan).issues).toEqual([]);
  });

  it("uses only parts in the library", () => {
    const ids = new Set(
      readdirSync(resolve(ROOT, "data/parts"))
        .filter((n) => n.endsWith(".json"))
        .map((n) => n.replace(/\.json$/, "")),
    );
    for (const p of plan.parts as { part: string }[]) expect(ids.has(p.part), p.part).toBe(true);
  });
});
