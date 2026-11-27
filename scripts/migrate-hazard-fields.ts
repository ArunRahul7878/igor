/**
 * One-off migration (spec parts-and-schemas, task 1.3).
 * Sets off_at_power_up: true on load parts whose drive is module-has-driver or needs-driver.
 * Leaves hazard absent and trust unchanged. Writes canonical JSON.
 *
 * Run: npx tsx scripts/migrate-hazard-fields.ts
 *
 * The local ordering helper below is replaced by serializeDocument in task 3.2.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface Schema {
  $ref?: string;
  oneOf?: Schema[];
  anyOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema & { const?: unknown }>;
  additionalProperties?: Schema | boolean;
  const?: unknown;
}

const root = process.cwd();
const schemaDir = join(root, "data", "schemas");
const partsDir = join(root, "data", "parts");

const schemaCache = new Map<string, Schema>();
function loadSchema(file: string): Schema {
  let s = schemaCache.get(file);
  if (!s) {
    s = JSON.parse(readFileSync(join(schemaDir, file), "utf8")) as Schema;
    schemaCache.set(file, s);
  }
  return s;
}

interface Ctx {
  file: string;
  schema: Schema;
}

function resolveRef(ref: string, ctx: Ctx): { node: Schema; ctx: Ctx } {
  const [filePart, pointer] = ref.split("#");
  const file = filePart || ctx.file;
  const schema = loadSchema(file);
  let node: unknown = schema;
  for (const seg of pointer.split("/").filter(Boolean)) node = (node as Record<string, unknown>)[seg];
  return { node: node as Schema, ctx: { file, schema } };
}

/** Returns object-schema candidates (with their context) for a schema node and a data value. */
function objectBranches(node: Schema, ctx: Ctx, data: { [k: string]: Json }): Array<{ node: Schema; ctx: Ctx }> {
  if (node.$ref) {
    const r = resolveRef(node.$ref, ctx);
    return objectBranches(r.node, r.ctx, data);
  }
  if (node.oneOf || node.anyOf) {
    const all = (node.oneOf ?? node.anyOf) as Schema[];
    const branches = all.flatMap((b) => objectBranches(b, ctx, data));
    const matching = branches.filter((b) => {
      const c = b.node.properties?.type?.const;
      return c === undefined || c === data.type;
    });
    return matching.length > 0 ? matching : branches;
  }
  if (node.properties) return [{ node, ctx }];
  return [];
}

function arrayItemSchema(node: Schema, ctx: Ctx): { node: Schema; ctx: Ctx } | null {
  if (node.$ref) {
    const r = resolveRef(node.$ref, ctx);
    return arrayItemSchema(r.node, r.ctx);
  }
  if (node.items) return { node: node.items, ctx };
  const alts = (node.oneOf ?? node.anyOf) as Schema[] | undefined;
  if (alts) {
    for (const a of alts) {
      const r = arrayItemSchema(a, ctx);
      if (r) return r;
    }
  }
  return null;
}

function order(value: Json, node: Schema | null, ctx: Ctx): Json {
  if (Array.isArray(value)) {
    const item = node ? arrayItemSchema(node, ctx) : null;
    return value.map((v) => order(v, item?.node ?? null, item?.ctx ?? ctx));
  }
  if (value !== null && typeof value === "object") {
    const branches = node ? objectBranches(node, ctx, value) : [];
    const known: string[] = [];
    for (const b of branches) {
      for (const k of Object.keys(b.node.properties ?? {})) if (!known.includes(k)) known.push(k);
    }
    const keys = Object.keys(value);
    const rest = keys.filter((k) => !known.includes(k)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const out: { [k: string]: Json } = {};
    for (const k of [...known.filter((k) => keys.includes(k)), ...rest]) {
      let childNode: Schema | null = null;
      let childCtx = ctx;
      for (const b of branches) {
        const p = b.node.properties?.[k];
        if (p) {
          childNode = p;
          childCtx = b.ctx;
          break;
        }
      }
      if (!childNode) {
        // free-form object: use additionalProperties schema if it is an object schema
        const ap = branches.find((b) => typeof b.node.additionalProperties === "object");
        if (ap && typeof ap.node.additionalProperties === "object") {
          childNode = ap.node.additionalProperties;
          childCtx = ap.ctx;
        }
      }
      out[k] = order(value[k], childNode, childCtx);
    }
    return out;
  }
  return value;
}

function canonical(doc: Json): string {
  const file = "part-card.schema.json";
  const schema = loadSchema(file);
  return JSON.stringify(order(doc, schema, { file, schema }), null, 2) + "\n";
}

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

  const after = canonical(card);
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
