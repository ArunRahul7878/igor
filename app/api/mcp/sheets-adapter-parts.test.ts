/**
 * get_sheets links that carry part cards (built by a Claude agent on 4 December 2026, outside any Kiro spec).
 * The scratch card is in this server's library but not in data/published-parts.json, as on a stranger's laptop.
 */
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { context } from "../../check/library";
import { decodePartsLink, FULL_LINK_LIMIT, splitPlanLinkHash } from "../../../src/connect/parts-link";
import { decodePlanLink, encodePlanLink } from "../../../src/connect/plan-link";
import type { IGORPartCard, IGORPlan } from "../../../src/parts";
import { contextWith, KNOCK_PLAN, SCRATCH_CARD } from "../../../tests/helpers/link-parts-fixtures";
import published from "../../../data/published-parts.json";
import { buildSheetsProvider } from "./sheets-adapter";

const SITE = "https://igor.test";
const LOCAL = "http://localhost:3000";
const nodeInflate = async (b: Uint8Array, max: number) => {
  const out = inflateRawSync(b, { maxOutputLength: max });
  return new Uint8Array(out);
};
type Url = { url: string; carried_parts: string[]; parts_note?: string; local_url?: string; local_note?: string };

function sheetsOf(cards: IGORPartCard[], plan: IGORPlan, local = false): Url {
  const p = buildSheetsProvider(contextWith(cards), { siteBase: SITE, ...(local ? { localSiteBase: LOCAL } : {}) });
  const out = p.sheetsFor(plan);
  if (out.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(out).slice(0, 300)}`);
  return out.sheets as Url;
}

describe("sheets adapter: links that carry part cards", () => {
  it("the scratch card is not published, and the TCRT5000 card is", () => {
    expect(published).not.toContain(SCRATCH_CARD.id);
    expect(published).toContain("tcrt5000-line-sensor");
  });

  it("carries an unpublished card the plan uses; the plan text is exactly the plan-only link's", async () => {
    const s = sheetsOf([SCRATCH_CARD], KNOCK_PLAN);
    expect(s.carried_parts).toEqual([SCRATCH_CARD.id]);
    expect(s).not.toHaveProperty("parts_note");
    const split = splitPlanLinkHash(s.url.slice(`${SITE}/check`.length));
    expect(split).not.toBeNull();
    const plan = decodePlanLink(split!.plan);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const again = encodePlanLink(plan.plan as IGORPlan);
    expect(again.ok && again.text).toBe(split!.plan);
    const parts = await decodePartsLink(split!.parts, nodeInflate);
    expect(parts).toEqual({ ok: true, cards: [JSON.parse(JSON.stringify(SCRATCH_CARD))] });
    expect(s.url.length - SITE.length).toBeLessThanOrEqual(FULL_LINK_LIMIT);
  });

  it("carries nothing when every card is published, and the link is the plain plan link byte for byte", () => {
    const night = buildSheetsProvider(context, { siteBase: SITE }).examplePlan("night-light") as IGORPlan;
    const s = sheetsOf([SCRATCH_CARD], night);
    expect(s.carried_parts).toEqual([]);
    expect(s.url).not.toContain("&");
    const plan = decodePlanLink(s.url.slice(`${SITE}/check#plan=`.length));
    const again = plan.ok ? encodePlanLink(plan.plan as IGORPlan) : null;
    expect(again?.ok && `${SITE}/check#plan=${again.text}`).toBe(s.url);
  });

  it("falls back to the plan-only link with a plain reason when the cards would pass the cap", () => {
    // Text that deflate cannot shrink: a pseudo-random walk over letters.
    let x = 12345;
    const noise = Array.from({ length: 100_000 }, () => {
      x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
      return String.fromCharCode(97 + ((x >>> 16) % 26));
    }).join("");
    const big = { ...SCRATCH_CARD, notes: [noise] } as IGORPartCard;
    const s = sheetsOf([big], KNOCK_PLAN);
    expect(s.carried_parts).toEqual([]);
    expect(s.url).not.toContain("&parts=");
    expect(s.parts_note).toContain(SCRATCH_CARD.id);
    expect(s.parts_note).toMatch(/too (long|large)/);
  });

  it("stdio: local_url has the same path, and local_note says the public link carries the card", () => {
    const s = sheetsOf([SCRATCH_CARD], KNOCK_PLAN, true);
    expect(s.local_url).toBe(s.url.replace(SITE, LOCAL));
    expect(s.local_note).toContain(`carries the card for ${SCRATCH_CARD.id}`);
    expect(s.local_note).toContain("own part, not hand-checked");
    const plain = sheetsOf([SCRATCH_CARD], buildSheetsProvider(context, { siteBase: SITE }).examplePlan("night-light") as IGORPlan, true);
    expect(plain.local_note).toContain("until its card is merged");
  });
});
