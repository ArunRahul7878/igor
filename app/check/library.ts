/**
 * The part library and schema validator for the browser, built from the JSON in
 * data/ at build time through static imports, layered with the person's saved
 * My_Parts from localStorage via `useLibraryContext()`. No file access at runtime.
 */
import * as React from "react";
import { createSchemaValidator, loadLibrary } from "../../src/parts";
import type { IGORPartCard, SchemaSources } from "../../src/parts";
import { loadMyParts, mergeLibrary, MY_PARTS_KEY } from "../../src/ownparts";
import type { RuleContext } from "../../src/rules";

import { BOARDS_DOCS, PARTS_DOCS, RECIPES_DOCS, SCHEMAS_DOCS } from "../../src/render/generated/library-data";

const schemaFile = (fileName: string): object => {
  const found = SCHEMAS_DOCS.find((d) => d.fileName === fileName);
  if (found === undefined) throw new Error(`Missing schema file data/schemas/${fileName}`);
  return found.json as object;
};

const schemas: SchemaSources = {
  common: schemaFile("common.schema.json"),
  partCard: schemaFile("part-card.schema.json"),
  boardProfile: schemaFile("board-profile.schema.json"),
  recipe: schemaFile("recipe.schema.json"),
  igorPlan: schemaFile("igor-plan.schema.json"),
  buildGuide: schemaFile("build-guide.schema.json"),
  partSketch: schemaFile("part-sketch.schema.json"),
};

const loaded = loadLibrary({
  schemas,
  boardProfiles: [...BOARDS_DOCS],
  partCards: [...PARTS_DOCS],
  recipes: [...RECIPES_DOCS],
});

/** Static built-in library and validator (used by server routes, scripts, and as the merge base). */
export const baseContext: RuleContext = {
  library: loaded.library,
  validator: createSchemaValidator(schemas),
};

/** Backwards-compatible alias of `baseContext` for server routes, scripts, and existing tests. */
export const context: RuleContext = baseContext;

/** Window event dispatched whenever My_Parts changes in this browser. */
export const MY_PARTS_CHANGED_EVENT = "my-parts-changed";

let storeRevision = 0;

/** Notifies mounted pages that My_Parts changed so `useLibraryContext()` re-merges. */
export function notifyMyPartsChanged(): void {
  storeRevision += 1;
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(MY_PARTS_CHANGED_EVENT));
  } catch {
    // Ignore environments without Event constructor support.
  }
}

function readRawMyParts(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(MY_PARTS_KEY) ?? "";
  } catch {
    return "";
  }
}

function subscribeMyParts(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onChanged = () => {
    storeRevision += 1;
    onStoreChange();
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === MY_PARTS_KEY) {
      storeRevision += 1;
      onStoreChange();
    }
  };
  window.addEventListener(MY_PARTS_CHANGED_EVENT, onChanged);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(MY_PARTS_CHANGED_EVENT, onChanged);
    window.removeEventListener("storage", onStorage);
  };
}

function getClientSnapshot(): string {
  return `${storeRevision}:${readRawMyParts()}`;
}

function getServerSnapshot(): string {
  return "0:";
}

/**
 * Pure non-hook helper to layer optional extra (e.g. session-only) Own_Cards
 * onto a base RuleContext.
 */
export function withExtraOwnCards(
  ctx: RuleContext,
  extraCards: readonly IGORPartCard[],
): RuleContext {
  if (extraCards.length === 0) return ctx;
  return {
    library: mergeLibrary(ctx.library, extraCards, ctx.validator),
    validator: ctx.validator,
  };
}

/**
 * Client hook returning a RuleContext whose Library merges built-in cards with
 * the person's saved My_Parts from `localStorage`. Re-merges whenever
 * `my-parts-changed` fires.
 */
export function useLibraryContext(): RuleContext {
  const snapshot = React.useSyncExternalStore(
    subscribeMyParts,
    getClientSnapshot,
    getServerSnapshot,
  );

  return React.useMemo(() => {
    if (snapshot === "0:") return baseContext;
    const { cards } = loadMyParts(baseContext.validator);
    if (cards.length === 0) return baseContext;
    return {
      library: mergeLibrary(baseContext.library, cards, baseContext.validator),
      validator: baseContext.validator,
    };
  }, [snapshot]);
}
