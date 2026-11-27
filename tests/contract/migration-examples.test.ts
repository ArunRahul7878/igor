/**
 * Spec parts-and-schemas, task 1.4: migration example tests.
 * Reads data/parts and data/schemas. Never writes to data/.
 * Requirements: 9.1, 11.6, 11.7, 11.8, 11.10, 11.12.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Card = { [key: string]: Json };

const root = process.cwd();
const partsDir = join(root, "data", "parts");
const schemaDir = join(root, "data", "schemas");

const files = readdirSync(partsDir)
  .filter((f) => f.endsWith(".json"))
  .sort();
const raw = new Map(files.map((f) => [f, readFileSync(join(partsDir, f), "utf8")]));

function shouldBeOffAtPowerUp(card: Card): boolean {
  const i = card.interface;
  if (i === null || typeof i !== "object" || Array.isArray(i)) return false;
  return i.type === "load" && (i.drive === "module-has-driver" || i.drive === "needs-driver");
}

/** In-memory copy of the migration rule: same rule as scripts/migrate-hazard-fields.ts. */
function migrateText(text: string): string {
  const card = JSON.parse(text) as Card;
  if (shouldBeOffAtPowerUp(card)) card.off_at_power_up = true;
  return JSON.stringify(card, null, 2) + "\n";
}

function buildValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const names = ["common", "part-card", "board-profile", "recipe", "igor-plan"];
  const schemas = names.map(
    (n) => JSON.parse(readFileSync(join(schemaDir, `${n}.schema.json`), "utf8")) as { $id: string },
  );
  for (const s of schemas) ajv.addSchema(s);
  const partCard = schemas[1];
  const validate = ajv.getSchema(partCard.$id);
  if (!validate) throw new Error("part-card schema did not compile");
  return validate;
}

describe("data/parts migration (hazard fields)", () => {
  it("has part cards to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  const validate = buildValidator();

  describe.each(files)("%s", (name) => {
    const text = raw.get(name)!;
    const card = JSON.parse(text) as Card;

    it("passes the part card schema", () => {
      const ok = validate(card);
      expect(ok, JSON.stringify(validate.errors)).toBe(true);
    });

    it("has off_at_power_up true iff it is a load with a driver (module-has-driver or needs-driver)", () => {
      if (shouldBeOffAtPowerUp(card)) {
        expect(card.off_at_power_up).toBe(true);
      } else {
        expect("off_at_power_up" in card).toBe(false);
      }
    });

    it("has no hazard field", () => {
      expect("hazard" in card).toBe(false);
    });

    it("leaves trust untouched by the migration", () => {
      const before = JSON.parse(text).trust;
      const after = JSON.parse(migrateText(text)).trust;
      expect(after).toEqual(before);
      expect(JSON.stringify(after)).toBe(JSON.stringify(before));
      const trust = card.trust as { [key: string]: Json };
      expect(trust.verified).not.toBe(true);
      expect("verified_by" in trust && trust.verified_by).toBeFalsy();
    });

    it("is byte-identical when the migration runs twice on an in-memory copy", () => {
      const once = migrateText(text);
      const twice = migrateText(once);
      expect(twice).toBe(once);
      expect(once).toBe(text);
    });
  });
});
