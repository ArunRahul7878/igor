/**
 * Plan link codec (spec mcp-sheets, Requirement 13). Pure: no I/O, no clock, no randomness.
 * Link_Text is base64url (RFC 4648 section 5, no padding) of the UTF-8 bytes of the plan JSON.
 */
import type { IGORPlan } from "../parts";

/** Longest Link_Text, in characters, that the codec will produce or read. */
export const LINK_LIMIT = 16_000;

export type EncodeLinkResult = { ok: true; text: string } | { ok: false; reason: string };

export type DecodeLinkResult = { ok: true; plan: unknown } | { ok: false; reason: string };

const NOT_VALID = "That link's plan text is not valid.";

/**
 * Base64url without padding, by hand, so the same code runs in Node and in the browser. Node's
 * `Buffer` cannot be used: the /check page decodes links in the browser, where Next.js supplies the
 * `buffer` polyfill, and that polyfill has no "base64url" encoding (it throws "Unknown encoding").
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const VALUE: Record<string, number> = Object.fromEntries([...ALPHABET].map((c, i) => [c, i]));

export function toBase64url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2;
    for (let k = 0; k < chars; k++) out += ALPHABET[(n >> (18 - 6 * k)) & 63];
  }
  return out;
}

/** Bytes of base64url text already checked against the alphabet, with length % 4 not 1. Extra low bits are dropped, as Node does. */
export function fromBase64url(text: string): Uint8Array {
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const group = text.slice(i, i + 4);
    let n = 0;
    for (let k = 0; k < 4; k++) n = (n << 6) | (k < group.length ? VALUE[group[k]] : 0);
    const bytes = group.length - 1;
    for (let k = 0; k < bytes; k++) out[o++] = (n >> (16 - 8 * k)) & 255;
  }
  return out.subarray(0, o);
}
/** True when `text` is base64url without padding that `fromBase64url` can read. */
export function isBase64urlText(text: string): boolean {
  return /^[A-Za-z0-9_-]*$/.test(text) && text.length % 4 !== 1;
}

const NOT_A_PLAN = "That link does not decode to a plan.";

/** Base64url of the UTF-8 bytes of `JSON.stringify(plan)`. Never throws. */
export function encodePlanLink(plan: IGORPlan): EncodeLinkResult {
  let json: string | undefined;
  try {
    json = JSON.stringify(plan);
  } catch {
    return { ok: false, reason: "This plan could not be turned into text for a link." };
  }
  if (typeof json !== "string") {
    return { ok: false, reason: "This plan could not be turned into text for a link." };
  }
  const text = toBase64url(new TextEncoder().encode(json));
  if (text.length > LINK_LIMIT) {
    return { ok: false, reason: "This plan is too large to fit in a link. Paste it on /check instead." };
  }
  return { ok: true, text };
}

/**
 * The inverse of `encodePlanLink`. Returns the decoded JSON object as `unknown`; it does not
 * check the plan schema. Never throws.
 */
export function decodePlanLink(text: string): DecodeLinkResult {
  if (typeof text !== "string") return { ok: false, reason: NOT_VALID };
  if (text.length > LINK_LIMIT) return { ok: false, reason: "That link is too long for IGOR to read." };
  if (!isBase64urlText(text)) return { ok: false, reason: NOT_VALID };
  let json: string;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(fromBase64url(text));
  } catch {
    return { ok: false, reason: "That link's plan text is not valid UTF-8." };
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, reason: NOT_A_PLAN };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, reason: NOT_A_PLAN };
  }
  return { ok: true, plan: value };
}
