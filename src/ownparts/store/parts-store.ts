/**
 * Parts_Store (spec own-parts, Requirement 7).
 * Thin browser-storage wrapper over Parts_Store_Codec. Every `localStorage`
 * call is wrapped in try/catch; no network calls, no in-memory singleton.
 */
import { validateDocument } from "../../parts";
import type { IGORPartCard, SchemaValidator } from "../../parts";
import { decodeMyParts, encodeMyParts } from "./parts-store-codec";
import type { MyPartsReadResult } from "./parts-store-codec";

export const MY_PARTS_KEY = "igor.my-parts.v1";
export const MAX_OWN_PARTS = 20;

export type SaveResult = { ok: true } | { ok: false; note: string };

const NOTE_SESSION_ONLY =
  "IGOR could not save this. It will be gone when you close this page.";
const NOTE_CAP_REACHED =
  "IGOR keeps at most 20 saved parts. Remove one on the My parts page first.";
const NOTE_KEEP_UNREADABLE =
  "IGOR could not read your saved parts, so nothing was overwritten.";
const NOTE_NOT_IMPORTED =
  "IGOR could not save this part because it is not a valid imported card.";

function resolveStorage(override?: Storage): { store: Storage | null; failed: boolean } {
  if (override !== undefined) return { store: override, failed: false };
  if (typeof window === "undefined") return { store: null, failed: false };
  try {
    const ls = window.localStorage;
    return { store: ls ?? null, failed: ls === undefined || ls === null };
  } catch {
    return { store: null, failed: true };
  }
}

function isValidJsonText(raw: string): boolean {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

function isValidOwnCard(card: IGORPartCard, validator: SchemaValidator): boolean {
  try {
    const res = validateDocument(validator, "part-card", `${card.id}.json`, card);
    return res.issues.length === 0 && card.trust.level === "imported" && card.trust.verified === false;
  } catch {
    return false;
  }
}

/**
 * Loads My_Parts from storage. Never deletes or overwrites unreadable stored
 * text, and never throws when storage is unavailable.
 */
export function loadMyParts(validator: SchemaValidator, storage?: Storage): MyPartsReadResult {
  const { store, failed } = resolveStorage(storage);
  if (store === null) {
    return { cards: [], skipped: 0, note: failed ? NOTE_SESSION_ONLY : null };
  }
  let raw: string | null;
  try {
    raw = store.getItem(MY_PARTS_KEY);
  } catch {
    return { cards: [], skipped: 0, note: NOTE_SESSION_ONLY };
  }
  if (raw === null) {
    return { cards: [], skipped: 0, note: null };
  }
  return decodeMyParts(raw, validator);
}

/**
 * Saves an Own_Card into My_Parts. Replaces an existing entry with the same id
 * in place, refuses a 21st distinct card, never overwrites unreadable JSON,
 * and returns a session-only note if storage throws.
 */
export function saveOwnCard(
  card: IGORPartCard,
  validator: SchemaValidator,
  storage?: Storage,
): SaveResult {
  if (!isValidOwnCard(card, validator)) {
    return { ok: false, note: NOTE_NOT_IMPORTED };
  }
  const { store } = resolveStorage(storage);
  if (store === null) {
    return { ok: false, note: NOTE_SESSION_ONLY };
  }

  let raw: string | null;
  try {
    raw = store.getItem(MY_PARTS_KEY);
  } catch {
    return { ok: false, note: NOTE_SESSION_ONLY };
  }

  let current: IGORPartCard[] = [];
  if (raw !== null) {
    if (!isValidJsonText(raw)) {
      return { ok: false, note: NOTE_KEEP_UNREADABLE };
    }
    current = decodeMyParts(raw, validator).cards;
  }

  const existingIndex = current.findIndex((c) => c.id === card.id);
  let next: IGORPartCard[];
  if (existingIndex !== -1) {
    next = current.map((c, idx) => (idx === existingIndex ? card : c));
  } else {
    if (current.length >= MAX_OWN_PARTS) {
      return { ok: false, note: NOTE_CAP_REACHED };
    }
    next = [...current, card];
  }

  try {
    store.setItem(MY_PARTS_KEY, encodeMyParts(next));
  } catch {
    return { ok: false, note: NOTE_SESSION_ONLY };
  }

  return { ok: true };
}

/**
 * Removes an Own_Card by id from My_Parts. Leaves unreadable JSON untouched
 * and never throws.
 */
export function removeOwnCard(id: string, validator: SchemaValidator, storage?: Storage): void {
  const { store } = resolveStorage(storage);
  if (store === null) return;
  let raw: string | null;
  try {
    raw = store.getItem(MY_PARTS_KEY);
  } catch {
    return;
  }
  if (raw === null || !isValidJsonText(raw)) return;
  const current = decodeMyParts(raw, validator).cards;
  const next = current.filter((c) => c.id !== id);
  try {
    store.setItem(MY_PARTS_KEY, encodeMyParts(next));
  } catch {
    // Storage write failed; keep silent and do not throw.
  }
}
