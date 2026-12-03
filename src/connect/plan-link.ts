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
  const text = Buffer.from(json, "utf8").toString("base64url");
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
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return { ok: false, reason: NOT_VALID };
  let json: string;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(text, "base64url"));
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
