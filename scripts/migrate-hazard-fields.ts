/**
 * One-off migration (spec parts-and-schemas, task 1.3).
 * Sets off_at_power_up: true on load parts whose drive is module-has-driver or needs-driver.
 * Leaves hazard absent and trust unchanged. Writes canonical JSON via serializeDocument.
 *
 * Run: npx tsx scripts/migrate-hazard-fields.ts
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serializeDocument } from "../src/parts/canonical/serialize";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const partsDir = join(process.cwd(), "data", "parts");

let changed = 0;
let flagged = 0;
for (const name of readdirSync(partsDir).filter((f) => f.endsWith(".json")).sort()) {
  const path = join(partsDir, name);
  const before = readFileSync(path, "utf8");
  const card = JSON.parse(before) as { [k: string]: Json };
  const trustBefore = JSON.stringify(card.trust);

  const iface = card.interface;
  const ifaceObj = iface !== null && typeof iface === "object" && !Array.isArray(iface) ? iface : null;
  if (
    ifaceObj?.type === "load" &&
    (ifaceObj.drive === "module-has-driver" || ifaceObj.drive === "needs-driver")
  ) {
    card.off_at_power_up = true;
    flagged++;
  }

  const result = serializeDocument(card, "part-card");
  if (!result.ok) throw new Error(`${name}: cannot serialize at ${result.path}: ${result.reason}`);
  const after = result.text;
  if (JSON.stringify((JSON.parse(after) as { trust?: Json }).trust) !== trustBefore) {
    throw new Error(`${name}: trust changed during migration`);
  }
  if (after !== before) {
    writeFileSync(path, after, "utf8");
    changed++;
    console.log(`updated ${name}`);
  }
}
console.log(`done: ${changed} file(s) written, ${flagged} flagged off_at_power_up`);
