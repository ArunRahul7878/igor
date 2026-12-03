/** Part cards in plan links (Claude agent, 4 December 2026, outside any Kiro spec): the codec. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  canStreamInflate,
  decodePartsLink,
  encodePartsLink,
  MAX_LINK_CARDS,
  PARTS_JSON_LIMIT,
  splitPlanLinkHash,
  streamInflateRaw,
} from "./parts-link";
import { encodePlanLink, toBase64url } from "./plan-link";
import type { IGORPlan } from "../parts";

const ROOT = resolve(__dirname, "..", "..");
const tcrt = JSON.parse(readFileSync(resolve(ROOT, "data/parts/tcrt5000-line-sensor.json"), "utf8")) as object;
const plan = JSON.parse(readFileSync(resolve(ROOT, "data/plans/examples/tilt-light.igor.json"), "utf8")) as IGORPlan;
const deflate = (b: Uint8Array) => deflateRawSync(b, { level: 9 });

describe("parts link codec", () => {
  it("keeps a TCRT5000 link under 8,000 characters by compressing (it is about 18,000 without)", async () => {
    const p = encodePlanLink(plan);
    const c = encodePartsLink([tcrt], deflate);
    expect(p.ok && c.ok).toBe(true);
    if (!p.ok || !c.ok) return;
    const raw = toBase64url(new TextEncoder().encode(JSON.stringify([tcrt])));
    const link = `https://igor-arun-rahuls-projects.vercel.app/check#plan=${p.text}&parts=${c.text}`;
    expect(raw.length).toBeGreaterThan(16_000);
    expect(link.length).toBeLessThan(8_000);
    expect(await decodePartsLink(c.text, streamInflateRaw)).toEqual({ ok: true, cards: [tcrt] });
  });

  it("splits a plan link hash; a hash without &parts= gives exactly the old plan text", () => {
    expect(splitPlanLinkHash("#plan=abc")).toEqual({ plan: "abc", parts: null });
    expect(splitPlanLinkHash("#plan=abc&parts=xyz")).toEqual({ plan: "abc", parts: "xyz" });
    expect(splitPlanLinkHash("#plan=")).toEqual({ plan: "", parts: null });
    expect(splitPlanLinkHash("#other=1")).toBeNull();
    expect(splitPlanLinkHash("")).toBeNull();
  });

  it("refuses an empty list, too many cards, non-objects, a deflate bomb and junk, and never rejects", async () => {
    expect(encodePartsLink([], deflate).ok).toBe(false);
    expect(encodePartsLink(Array.from({ length: MAX_LINK_CARDS + 1 }, () => ({})), deflate).ok).toBe(false);
    expect(encodePartsLink([{}], () => { throw new Error("x"); }).ok).toBe(false);
    const enc = (v: unknown) => toBase64url(deflateRawSync(Buffer.from(JSON.stringify(v))));
    for (const text of [
      enc([]),
      enc([1, 2]),
      enc({ id: "x" }),
      enc(Array.from({ length: MAX_LINK_CARDS + 1 }, () => ({}))),
      toBase64url(deflateRawSync(Buffer.alloc(PARTS_JSON_LIMIT + 10, 32))),
      "!!",
      "A",
      "",
      undefined,
    ]) {
      const r = await decodePartsLink(text, streamInflateRaw);
      expect(r.ok, String(text).slice(0, 20)).toBe(false);
    }
    expect(await decodePartsLink("AAAA", async () => { throw new Error("x"); })).toMatchObject({ ok: false });
  });

  it("finds DecompressionStream in Node", () => {
    expect(canStreamInflate()).toBe(true);
  });
});
