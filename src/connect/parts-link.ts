/**
 * Part cards in a plan link (built by a Claude agent on 4 December 2026, outside any Kiro spec; it extends the
 * plan link of spec mcp-sheets, Requirement 13). A link may carry the cards of parts the public library does not
 * have yet:
 *
 *   /check#plan=<Link_Text>&parts=<Parts_Text>
 *
 * Parts_Text is base64url (RFC 4648 section 5, no padding) of the deflate-raw bytes of the UTF-8 JSON array of
 * cards. A link without `&parts=` is exactly today's plan link. Compression is handed in, so this file has no
 * import outside src/connect and runs in Node and in the browser: Node's zlib on the server, DecompressionStream in
 * the browser (`streamInflateRaw`). It never throws and the decoder never rejects.
 *
 * Decoding only reads the cards. What the site may do with a card it read is decided elsewhere (app/check), where a
 * carried card can only become the person's own part, after one click, through the own-parts path.
 */
import { fromBase64url, isBase64urlText, toBase64url } from "./plan-link";
import type { EncodeLinkResult } from "./plan-link";

export const PLAN_PARAM = "#plan=";
export const PARTS_PARAM = "&parts=";
/** Longest path and hash (everything after the site origin) of a link that carries cards. */
export const FULL_LINK_LIMIT = 60_000;
/** Longest Parts_Text the decoder reads. */
export const PARTS_TEXT_LIMIT = FULL_LINK_LIMIT;
/** Most bytes the decoder inflates, so a small link cannot unpack into a huge one. */
export const PARTS_JSON_LIMIT = 512 * 1024;
/** Most cards one link may carry. */
export const MAX_LINK_CARDS = 8;

/** Compresses bytes with raw deflate (RFC 1951, no header). */
export type DeflateRaw = (bytes: Uint8Array) => Uint8Array;
/** Inflates raw deflate bytes; resolves to null for bytes that are not raw deflate or that inflate past `maxBytes`. */
export type InflateRaw = (bytes: Uint8Array, maxBytes: number) => Promise<Uint8Array | null>;

export type DecodePartsResult = { ok: true; cards: Array<Record<string, unknown>> } | { ok: false; reason: string };

const NOT_READ = "The part data in this link could not be read.";

/** The two texts of a plan link's hash, or null for a hash that is not a plan link. A hash without `&parts=` gives the same plan text as before. */
export function splitPlanLinkHash(hash: string): { plan: string; parts: string | null } | null {
  if (typeof hash !== "string" || !hash.startsWith(PLAN_PARAM)) return null;
  const rest = hash.slice(PLAN_PARAM.length);
  const at = rest.indexOf(PARTS_PARAM);
  if (at === -1) return { plan: rest, parts: null };
  return { plan: rest.slice(0, at), parts: rest.slice(at + PARTS_PARAM.length) };
}

/** Parts_Text for `cards`. Never throws. */
export function encodePartsLink(cards: readonly object[], deflateRaw: DeflateRaw): EncodeLinkResult {
  if (!Array.isArray(cards) || cards.length === 0) return { ok: false, reason: "There are no part cards to put in the link." };
  if (cards.length > MAX_LINK_CARDS) {
    return { ok: false, reason: `The link can carry at most ${MAX_LINK_CARDS} part cards.` };
  }
  let text: string;
  try {
    const json = JSON.stringify(cards);
    if (typeof json !== "string") return { ok: false, reason: "The part cards could not be turned into text for a link." };
    const bytes = new TextEncoder().encode(json);
    if (bytes.length > PARTS_JSON_LIMIT) return { ok: false, reason: "The part cards are too large to fit in a link." };
    text = toBase64url(deflateRaw(bytes));
  } catch {
    return { ok: false, reason: "The part cards could not be turned into text for a link." };
  }
  if (text.length > PARTS_TEXT_LIMIT) return { ok: false, reason: "The part cards are too large to fit in a link." };
  return { ok: true, text };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The inverse of `encodePartsLink`. Returns the cards as plain objects; it does not check them. Never rejects. */
export async function decodePartsLink(text: unknown, inflateRaw: InflateRaw): Promise<DecodePartsResult> {
  try {
    if (typeof text !== "string" || text.length === 0) return { ok: false, reason: NOT_READ };
    if (text.length > PARTS_TEXT_LIMIT) return { ok: false, reason: "The part data in this link is too long for IGOR to read." };
    if (!isBase64urlText(text)) return { ok: false, reason: NOT_READ };
    const inflated = await inflateRaw(fromBase64url(text), PARTS_JSON_LIMIT);
    if (inflated === null || inflated.length > PARTS_JSON_LIMIT) return { ok: false, reason: NOT_READ };
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(inflated));
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LINK_CARDS || !value.every(isPlainObject)) {
      return { ok: false, reason: NOT_READ };
    }
    return { ok: true, cards: value };
  } catch {
    return { ok: false, reason: NOT_READ };
  }
}

/** True where `DecompressionStream` with raw deflate is available (current browsers and Node 18 and later). */
export function canStreamInflate(): boolean {
  try {
    if (typeof DecompressionStream !== "function") return false;
    new DecompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

/** `InflateRaw` with `DecompressionStream`. Stops reading as soon as the output passes `maxBytes`. Never rejects. */
export const streamInflateRaw: InflateRaw = async (bytes, maxBytes) => {
  try {
    const stream = new DecompressionStream("deflate-raw");
    const writer = stream.writable.getWriter();
    writer.write(new Uint8Array(bytes)).catch(() => undefined);
    writer.close().catch(() => undefined);
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return out;
  } catch {
    return null;
  }
};
