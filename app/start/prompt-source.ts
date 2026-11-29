/**
 * Reads the IGOR prompt from docs/igor-prompt.md on the server while the home
 * page is prerendered at build time. The doc stays the single source; the
 * `{{IGOR_URL}}` placeholder is filled in the browser with the site origin.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promptFromDoc } from "../../src/render/igor-prompt";

export function loadIgorPrompt(): string | null {
  try {
    return promptFromDoc(readFileSync(join(process.cwd(), "docs", "igor-prompt.md"), "utf8"));
  } catch {
    return null;
  }
}
