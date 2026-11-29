/**
 * Rewrites the prompt block of docs/igor-prompt.md from the generator in
 * src/connect (spec connect, Requirement 14.7). Run `npm run generate:prompt`
 * after data/ changes. A test fails when the committed file is stale.
 * Build tooling only: reads and writes a file; the generator itself is pure.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { igorPrompt } from "../src/connect/igor-prompt";
import { context } from "../app/check/library";

const DOC = resolve(__dirname, "..", "docs", "igor-prompt.md");
const BLOCK = /(`{3,})text[^\n]*\n[\s\S]*?\n\1(?=\s|$)/;

/** The doc text with the prompt block replaced by `prompt`. */
export function replacePromptBlock(doc: string, prompt: string): string {
  const m = BLOCK.exec(doc.slice(doc.indexOf("## The prompt")));
  if (m === null) throw new Error("docs/igor-prompt.md has no text block after '## The prompt'");
  const start = doc.indexOf("## The prompt") + m.index;
  const fence = m[1];
  return doc.slice(0, start) + `${fence}text\n${prompt}\n${fence}` + doc.slice(start + m[0].length);
}

function main(): void {
  const board = context.library.boardProfiles.get("esp32-devkit-v1-30pin")?.board;
  if (board === undefined) throw new Error("default board profile missing");
  const before = readFileSync(DOC, "utf8");
  const after = replacePromptBlock(before, igorPrompt(context.library, board));
  if (after === before) console.log("docs/igor-prompt.md is up to date");
  else {
    writeFileSync(DOC, after, "utf8");
    console.log("wrote docs/igor-prompt.md");
  }
}

if (process.argv[1] !== undefined && /gen-igor-prompt\.[cm]?[tj]s$/.test(process.argv[1])) main();
