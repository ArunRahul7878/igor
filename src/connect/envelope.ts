/**
 * The result envelope every IGOR tool returns, and the library hash (spec connect,
 * Requirement 2, assumption A1). Pure: no file, clock, randomness or network access.
 */
import { serializeDocument } from "../parts";
import type { Library } from "../parts";
import type { SheetsProvider } from "./sheets-provider";

/** One thing in a result that no person has verified: a plan ref or a card id, and a plain-words fact. */
export interface UnverifiedEntry {
  ref?: string;
  id?: string;
  fact: string;
}

/**
 * What a transport passes to every handler. `dataHash` is computed once by the
 * transport (Web Crypto digest is asynchronous), so handlers stay synchronous.
 */
export interface ConnectContext {
  igorVersion: string;
  dataHash: string;
  /** The wiring-sheet pipeline for get_sheets, supplied by the transport edge (spec mcp-sheets). */
  sheets?: SheetsProvider;
  /**
   * Set only by the stdio transport when a reload of the part library failed (spec mcp-sheets,
   * Requirement 18.4): one plain sentence naming the file. `envelope()` adds it to `unverified`.
   */
  loadNotice?: { file: string; sentence: string };
}

export interface ResultEnvelope<T> {
  igor_version: string;
  data_hash: string;
  unverified: UnverifiedEntry[];
  result: T;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * SHA-256 hex digest of the library (assumption A1). The input is one JSON array
 * with, for each of part cards, board profiles and recipes in that order, the
 * documents sorted by id, each as its canonical `serializeDocument` text. So field
 * order inside a document never changes the hash; any content change does.
 *
 * It is asynchronous because `crypto.subtle.digest` is. Handlers are synchronous,
 * so the transport awaits this once and passes the value in `ConnectContext`.
 */
export async function dataHash(library: Library): Promise<string> {
  const texts: string[] = [];
  const sortedIds = (m: ReadonlyMap<string, unknown>): string[] => [...m.keys()].sort(compareText);
  for (const id of sortedIds(library.partCards)) {
    const r = serializeDocument(library.partCards.get(id)?.card, "part-card");
    texts.push(r.ok ? r.text : `unserialisable:${id}`);
  }
  for (const id of sortedIds(library.boardProfiles)) {
    const r = serializeDocument(library.boardProfiles.get(id)?.board, "board-profile");
    texts.push(r.ok ? r.text : `unserialisable:${id}`);
  }
  for (const id of sortedIds(library.recipes)) {
    const r = serializeDocument(library.recipes.get(id)?.recipe, "recipe");
    texts.push(r.ok ? r.text : `unserialisable:${id}`);
  }
  const bytes = new TextEncoder().encode(JSON.stringify(texts));
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

/** Entries sorted by id, then ref, then fact: a stable order whatever the input order. */
export function sortUnverified(entries: readonly UnverifiedEntry[]): UnverifiedEntry[] {
  return [...entries].sort(
    (a, b) =>
      compareText(a.id ?? "", b.id ?? "") || compareText(a.ref ?? "", b.ref ?? "") || compareText(a.fact, b.fact),
  );
}

/** Builds the envelope with exactly the four keys, in this order. */
export function envelope<T>(
  ctx: ConnectContext,
  unverified: readonly UnverifiedEntry[],
  result: T,
): ResultEnvelope<T> {
  return {
    igor_version: ctx.igorVersion,
    data_hash: ctx.dataHash,
    unverified: sortUnverified(ctx.loadNotice === undefined ? unverified : [...unverified, { id: ctx.loadNotice.file, fact: ctx.loadNotice.sentence }]),
    result,
  };
}
