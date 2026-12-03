/**
 * `npm run publish:parts` (built by a Claude agent on 4 December 2026, outside any Kiro spec). Writes
 * data/published-parts.json: the sorted ids of the part cards in data/parts. The file says which cards the public
 * site's library holds, so `get_sheets` carries in its link only the cards the site does not have.
 *
 * A maintainer runs this once a card is merged for the public site. Nothing else writes the file:
 * `npm run check:part-card` and `npm run generate:library` leave it alone, so a card added in a folder and not
 * published is carried in the link. A forgotten run only means a link carries a card the site already has,
 * which the site ignores.
 */
import { readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const MANIFEST_PATH = "data/published-parts.json";

/** The ids of the cards in `<root>/data/parts`, sorted. */
export function partIdsIn(root: string): string[] {
  return readdirSync(join(root, "data", "parts"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
}

/** The exact text of data/published-parts.json for `ids`. */
export function manifestText(ids: readonly string[]): string {
  return `${JSON.stringify([...ids].sort(), null, 2)}\n`;
}

if (process.argv[1] !== undefined && /publish-parts\.[cm]?[tj]s$/.test(process.argv[1])) {
  const root = resolve(__dirname, "..");
  const ids = partIdsIn(root);
  writeFileSync(join(root, MANIFEST_PATH), manifestText(ids));
  process.stdout.write(`Wrote ${MANIFEST_PATH} with ${ids.length} part ids.\n`);
}
