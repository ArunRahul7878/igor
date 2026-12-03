import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodePlanLink, LINK_LIMIT } from "../../src/connect/plan-link";
import { decodePartsLink, PARTS_TEXT_LIMIT, streamInflateRaw } from "../../src/connect/parts-link";
import { fcParams } from "./helpers/fc-config";

// Feature: mcp-sheets, Property L3: Invalid link text never throws
// **Validates: Requirements 13.4, 14.5, 22.4**

const params = fcParams();

function expectRefused(text: string): void {
  let result: ReturnType<typeof decodePlanLink> | undefined;
  expect(() => {
    result = decodePlanLink(text);
  }).not.toThrow();
  if (result === undefined || result.ok) {
    throw new Error(`expected refusal of ${JSON.stringify(text.slice(0, 80))}, got ${JSON.stringify(result)?.slice(0, 80)}`);
  }
  expect(typeof result.reason).toBe("string");
  expect(result.reason.length).toBeGreaterThan(0);
}

const toLink = (bytes: Uint8Array | string): string => Buffer.from(bytes as Uint8Array).toString("base64url");
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

// Independent check: any character outside the base64url alphabet makes the text invalid.
const hasForeignChar = (s: string): boolean => [...s].some((c) => !"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".includes(c));

const alphabet = fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".split(""));

const nonAlphabetStrings = fc
  .oneof(fc.string({ maxLength: 200 }), fc.string({ unit: "binary", maxLength: 200 }), fc.string({ unit: "grapheme", maxLength: 100 }))
  .filter(hasForeignChar);

const foreignInsideAlphabet = fc
  .tuple(fc.array(alphabet, { maxLength: 40 }), fc.constantFrom("+", "/", "=", " ", "\n", ".", "é", "\u0000"), fc.array(alphabet, { maxLength: 40 }))
  .map(([a, c, b]) => a.join("") + c + b.join(""));

// 0xFF never appears in valid UTF-8, so the text can not decode.
const invalidUtf8 = fc.uint8Array({ maxLength: 100 }).map((b) => toLink(Uint8Array.from([0xff, ...b])));

// Valid UTF-8 whose first character can not start a JSON value.
const notJson = fc
  .tuple(fc.constantFrom("}", "]", "x", "<", "'", ",", ":", "{a", "[1,", "\"abc", "tru", "nul"), fc.string({ maxLength: 50 }))
  .map(([head, tail]) => toLink(utf8(head + tail)))
  .filter((t) => {
    try {
      JSON.parse(Buffer.from(t, "base64url").toString("utf8"));
      return false;
    } catch {
      return true;
    }
  });

const arrayOrPrimitive = fc
  .oneof(
    fc.array(fc.jsonValue(), { maxLength: 8 }),
    fc.string({ maxLength: 50 }),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.integer(),
    fc.boolean(),
    fc.constant(null),
  )
  .map((v) => toLink(utf8(JSON.stringify(v))));

const overLimitPlain = fc.integer({ min: LINK_LIMIT + 1, max: LINK_LIMIT + 3000 }).chain((n) => fc.constantFrom("A", "-", "_", "z").map((c) => c.repeat(n)));

// Valid JSON object, but its text is longer than the limit.
const overLimitObject = fc.integer({ min: LINK_LIMIT, max: LINK_LIMIT + 2000 }).map((n) => toLink(utf8(JSON.stringify({ pad: "x".repeat(n) }))));

describe("Property L3: Invalid link text never throws", () => {
  it("rejects arbitrary strings with characters outside base64url", () => {
    fc.assert(fc.property(fc.oneof(nonAlphabetStrings, foreignInsideAlphabet), expectRefused), params);
  });

  it("rejects base64url text of non-JSON bytes", () => {
    fc.assert(fc.property(fc.oneof(invalidUtf8, notJson), expectRefused), params);
  });

  it("rejects base64url text of JSON arrays and primitives", () => {
    fc.assert(fc.property(arrayOrPrimitive, expectRefused), params);
  });

  it("rejects text over the limit", () => {
    fc.assert(fc.property(fc.oneof(overLimitPlain, overLimitObject), (t) => {
      expect(t.length).toBeGreaterThan(LINK_LIMIT);
      expectRefused(t);
    }), params);
  });

  // Link parts (Claude agent, 4 December 2026, outside any Kiro spec): the parts value never rejects either.
  it("decodePartsLink refuses every invalid text above without rejecting, and text over its limit", { timeout: 300_000 }, async () => {
    const overParts = fc.integer({ min: PARTS_TEXT_LIMIT + 1, max: PARTS_TEXT_LIMIT + 2000 }).map((n) => "A".repeat(n));
    await fc.assert(
      fc.asyncProperty(fc.oneof(nonAlphabetStrings, foreignInsideAlphabet, invalidUtf8, notJson, arrayOrPrimitive, overParts), async (t) => {
        const r = await decodePartsLink(t, streamInflateRaw);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
      }),
      params,
    );
  });
});
