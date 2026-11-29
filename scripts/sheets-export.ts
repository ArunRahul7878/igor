/**
 * Exports every printable wiring sheet page for all example plans plus the reference plan
 * to standalone A4 landscape SVG files under `docs/briefs/sheets/shots/<id>-<n>.svg`.
 *
 * Usage: npx tsx scripts/sheets-export.ts
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { EXAMPLES } from "../app/check/examples";
import { context } from "../app/check/library";
import type { IGORPlan } from "../src/parts";
import { sheetPageSvgElements } from "../src/render/sheets/svg-page";
import { variantQuestions, withVariant } from "../src/render/variant-choice";
import { checkPlan } from "../src/rules";
import { layoutSheet } from "../src/sheets/layout";
import { sheetPack } from "../src/sheets/model";

const ROOT = resolve(__dirname, "..");
const SHOTS_DIR = resolve(ROOT, "docs/briefs/sheets/shots");
const REF_PATH = resolve(ROOT, "docs/briefs/sheets/reference/mpu-oled-led.igor.json");

function confirmFirstVariants(raw: IGORPlan): IGORPlan {
  let plan = raw;
  const questions = variantQuestions(plan, checkPlan(plan, context), context.library);
  for (const q of questions) {
    if (q.choices[0] !== undefined) {
      plan = withVariant(plan, q.ref, q.choices[0].id);
    }
  }
  return plan;
}

export function exportAllSheets(): { id: string; pages: number; wires: number }[] {
  mkdirSync(SHOTS_DIR, { recursive: true });
  for (const name of readdirSync(SHOTS_DIR)) {
    if (name.endsWith(".svg")) rmSync(resolve(SHOTS_DIR, name));
  }

  const refPlan = JSON.parse(readFileSync(REF_PATH, "utf8")) as IGORPlan;
  const targets: { id: string; plan: IGORPlan }[] = [
    ...EXAMPLES.map((ex) => ({ id: ex.id, plan: confirmFirstVariants(ex.plan as IGORPlan) })),
    { id: "ref", plan: refPlan },
  ];

  const summary: { id: string; pages: number; wires: number }[] = [];

  for (const { id, plan } of targets) {
    const res = sheetPack(id, plan, context);
    if (!res.ok) {
      throw new Error(`sheetPack failed for ${id}: ${res.code} — ${res.message}`);
    }
    const layout = layoutSheet(res.pack);
    const elements = sheetPageSvgElements(res.pack, layout);

    elements.forEach((el, idx) => {
      const markup = renderToStaticMarkup(el);
      const outPath = resolve(SHOTS_DIR, `${id}-${idx + 1}.svg`);
      writeFileSync(outPath, `<?xml version="1.0" encoding="UTF-8"?>\n${markup}\n`, "utf8");
    });

    summary.push({ id, pages: elements.length, wires: res.pack.wires.length });
  }

  return summary;
}

if (require.main === module) {
  const rows = exportAllSheets();
  let total = 0;
  for (const r of rows) {
    total += r.pages;
    console.log(`${r.id.padEnd(24)} ${String(r.pages).padStart(2)} pages  (${String(r.wires).padStart(2)} wires)`);
  }
  console.log(`\nWrote ${total} standalone SVGs to docs/briefs/sheets/shots/`);
}
