/**
 * Temporary library folders for the stdio reload tests (spec mcp-sheets, task 10): a root with
 * data/parts and data/plans/examples copied from the real repository, and cards to add to it.
 * Nothing here writes to the real data/ folder.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

/** Every real card: the recipes name real parts, so a smaller set fails the integrity checks. */
export const SEED_CARDS: readonly string[] = readdirSync(path.join(ROOT, "data/parts")).filter((f) => f.endsWith(".json"));

export interface TempLibrary {
  root: string;
  partsDir: string;
  examplesDir: string;
  /** Writes a file under data/parts and moves its modified time forward, so the change is always seen. */
  writePart(fileName: string, text: string): void;
  removePart(fileName: string): void;
  dispose(): void;
}

let bump = 0;

export function tempLibrary(cards: readonly string[] = SEED_CARDS): TempLibrary {
  const root = mkdtempSync(path.join(tmpdir(), "igor-reload-"));
  const partsDir = path.join(root, "data/parts");
  const examplesDir = path.join(root, "data/plans/examples");
  mkdirSync(partsDir, { recursive: true });
  mkdirSync(examplesDir, { recursive: true });
  for (const c of cards) copyFileSync(path.join(ROOT, "data/parts", c), path.join(partsDir, c));
  const tilt = "tilt-light.igor.json";
  if (readdirSync(path.join(ROOT, "data/plans/examples")).includes(tilt)) copyFileSync(path.join(ROOT, "data/plans/examples", tilt), path.join(examplesDir, tilt));
  return {
    root,
    partsDir,
    examplesDir,
    writePart(fileName, text) {
      const p = path.join(partsDir, fileName);
      writeFileSync(p, text, "utf8");
      // Some file systems keep a coarse modified time; a strictly later time makes every write a change.
      bump += 1;
      const t = new Date(Date.now() + bump * 1000);
      utimesSync(p, t, t);
    },
    removePart(fileName) {
      rmSync(path.join(partsDir, fileName), { force: true });
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** A valid new card: the real SW-520D card under a new id, name and aliases, so it clashes with nothing. */
export function newCardText(id: string): string {
  const card = JSON.parse(readFileSync(path.join(ROOT, "data/parts/tilt-switch-sw520d.json"), "utf8")) as {
    id: string;
    identity: { name: string; short_name?: string; aliases: string[]; markings?: unknown[] };
  };
  card.id = id;
  card.identity.name = `Test part ${id}`;
  card.identity.short_name = `test ${id}`;
  card.identity.aliases = [`zz-${id}-alias`];
  card.identity.markings = [];
  return JSON.stringify(card, null, 2);
}

/** A broken card file: not JSON at all. */
export const BROKEN_JSON = '{ "schema_version": "1.0", "id": ';

/** A card that parses but fails the part card schema. */
export function schemaBadCardText(id: string): string {
  return JSON.stringify({ schema_version: "1.0", id, kind: "module" });
}
