/**
 * Writes the base Part_Prompt (with no plan context) into `docs/part-prompt.md`
 * from `src/ownparts/prompt/part-prompt.ts` (spec own-parts, Requirement 2.10).
 * Run `npm run generate:part-prompt` after prompt edits. A test fails when the
 * committed file differs byte for byte.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildPartPrompt } from "../src/ownparts/prompt/part-prompt";

const DOC = resolve(__dirname, "..", "docs", "part-prompt.md");

function main(): void {
  const after = buildPartPrompt();
  const before = existsSync(DOC) ? readFileSync(DOC, "utf8") : null;
  if (after === before) {
    console.log("docs/part-prompt.md is up to date");
  } else {
    writeFileSync(DOC, after, "utf8");
    console.log("wrote docs/part-prompt.md");
  }
}

if (process.argv[1] !== undefined && /gen-part-prompt\.[cm]?[tj]s$/.test(process.argv[1])) {
  main();
}
