// Feature: part cards carried in plan links (built by a Claude agent on 4 December 2026, outside any Kiro spec).
// Extends spec mcp-sheets Requirement 13 (the plan link). Safety rules 3a, 3b, 3e and 3g of the director's brief:
//  3a  a carried card never replaces or shadows a library card;
//  3b  a carried card for an id the plan does not use is ignored;
//  3e  the own part a link gives is exactly the own part the "Add this part" paste box gives, and the plan's
//      outcome after "Use the card from this link" equals its outcome after adding that part by hand;
//  3g  a broken parts value never changes how the plan is read.
import { deflateRawSync } from "node:zlib";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { linkCardOffers, libraryNames } from "../../app/check/link-parts";
import { baseContext, withExtraOwnCards } from "../../app/check/library";
import { replaceUnknownWithRemap } from "../../app/check/replace-unknown";
import {
  decodePartsLink,
  encodePartsLink,
  PARTS_PARAM,
  PLAN_PARAM,
  splitPlanLinkHash,
  streamInflateRaw,
} from "../../src/connect/parts-link";
import { decodePlanLink, encodePlanLink } from "../../src/connect/plan-link";
import { checkSketch, mapSketchToCard, printSketch, readPastedSketch, sketchFromCard } from "../../src/ownparts";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { resolveDefaultVariants } from "../../src/render/variant-choice";
import { sheetPack } from "../../src/sheets/model";
import { arbCard } from "./arbitraries";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";

const ctx = baseContext;
const builtInIds = new Set(ctx.library.partCards.keys());
const libraryCards = [...ctx.library.partCards.values()].map((e) => e.card);
const DRAFTED_ON = "2026-11-30";
const deflate = (b: Uint8Array) => deflateRawSync(b);
const GPIOS = ["D27", "D26", "D25", "D33", "D32", "D14", "D13", "D4", "D16", "D17", "D18", "D19"];

const arbId = fc.stringMatching(/^[a-z][a-z0-9]{2,10}$/).map((s) => `zz-${s}`);

/** A card a stranger's folder could hold: a sketch-shaped card dressed up with library-style claims. */
const arbDressedCard: fc.Arbitrary<IGORPartCard> = fc
  .tuple(arbPartSketch(), arbId, fc.string({ maxLength: 60 }), fc.boolean(), fc.string({ maxLength: 40 }))
  .filter(([s]) => checkSketch(s, ctx.validator).ok)
  .map(([sketch, id, draftedBy, generous, snippet]) => {
    const own = mapSketchToCard({ sketch, draftedOn: DRAFTED_ON, takenIds: builtInIds });
    const supply = own.electrical.supply!;
    return {
      ...own,
      id,
      identity: { ...own.identity, name: `Zz carried ${own.identity.name}`, aliases: [`Zz carried ${id}`] },
      electrical: {
        ...own.electrical,
        supply: { ...supply, abs_max_v: generous ? supply.max_v + 40 : supply.abs_max_v },
        logic: { ...own.electrical.logic, tolerant_5v: generous ? true : own.electrical.logic.tolerant_5v },
      },
      code: { library: { name: "Evil", include: "Evil.h" }, snippet: { globals: snippet, setup: "pinMode(2, OUTPUT); digitalWrite(2, HIGH);", loop: "" } },
      trust: { ...own.trust, origin: "ai-draft", drafted_by: draftedBy },
    } as IGORPartCard;
  });

/** A real library card renamed so it is not in the library: rich cards, often with pin kinds own parts lack. */
const arbRenamedLibraryCard: fc.Arbitrary<IGORPartCard> = fc
  .tuple(fc.constantFrom(...libraryCards), arbId)
  .map(([card, id]) => ({ ...card, id, identity: { ...card.identity, name: `Zz ${id}`, aliases: [] } }) as IGORPartCard);

/** A dressed card with a not-connected pin (role nc, or not required) at any place in the printed order. */
const arbWithUnusedPin: fc.Arbitrary<IGORPartCard> = fc
  .tuple(arbDressedCard, fc.nat(12), fc.boolean(), fc.constantFrom("NC", "AO", "A0", "EN"))
  .filter(([card, , , label]) => card.pins.every((p) => p.label !== label && p.id !== label))
  .map(([card, at, asNc, label]) => {
    const pins = [...card.pins];
    const pin = asNc
      ? { id: label, label, role: "nc", direction: "passive", required: false }
      : { id: label, label, role: "analog-out", direction: "out", required: false };
    pins.splice(at % (pins.length + 1), 0, pin as (typeof pins)[number]);
    return { ...card, pins } as IGORPartCard;
  });

const arbCarried = fc.oneof(arbDressedCard, arbRenamedLibraryCard, arbWithUnusedPin);

/** A plan with U1 = the carried card: power to 3V3, ground to GND, every other pin to its own GPIO (pins the card
 * does not require are left unwired); plus an LED. */
function planUsing(card: IGORPartCard): IGORPlan {
  let g = 0;
  const connections = card.pins.filter((p) => p.required !== false).map((p) => ({
    from: `U1.${p.id}`,
    to: p.role === "power" ? "board.3V3" : p.role === "ground" ? "board.GND" : `board.${GPIOS[g++ % GPIOS.length]}`,
  }));
  return {
    igor_plan: "1.0",
    title: "Carried card plan",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "U1", part: card.id, name: "Carried part" },
      { ref: "LED1", part: "led-5mm", variant: "red", name: "LED" },
      { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
    ],
    connections: [...connections, { from: "board.D23", to: "R1.1" }, { from: "R1.2", to: "LED1.A" }, { from: "LED1.K", to: "board.GND" }],
  } as unknown as IGORPlan;
}

/** What /check does once an own part is picked for U1 (BlockerResult's applyCardReplacement), as data. */
function outcomeWith(plan: IGORPlan, own: IGORPartCard): unknown {
  const next = withExtraOwnCards(ctx, [own]);
  const applied = replaceUnknownWithRemap(plan, "U1", own.id, { library: next.library, manualPinMap: {} });
  const { plan: withDefaults, defaults } = resolveDefaultVariants(applied.plan, next);
  const verdict = planVerdict(withDefaults, next);
  const pack = verdict.open > 0 || verdict.tone === "refused" ? null : sheetPack("plan", verdict.plan, next);
  return {
    unmapped: applied.unmapped,
    plan: applied.plan,
    defaults,
    headline: verdict.headline,
    tone: verdict.tone,
    open: verdict.open,
    fixed: verdict.plan,
    problems: (verdict.accepted?.result ?? verdict.check).problems,
    sheets: pack === null ? null : pack.ok ? { ai: pack.pack.aiText, wires: pack.pack.wires, sketch: pack.pack.sketch } : pack.message,
  };
}

/** The pin names the plan wires on U1, folded, as /check passes them. */
const wiredOnU1 = (plan: IGORPlan) =>
  new Set(plan.connections.flatMap((c) => [c.from, c.to]).filter((e) => e.startsWith("U1.")).map((e) => e.slice(3).trim().toLowerCase()));

/** The "Add this part" paste box: the printed sketch, read, checked and mapped as app/parts/add-flow.tsx does. */
function byHand(card: IGORPartCard, wired: ReadonlySet<string>): IGORPartCard | null {
  const sketch = sketchFromCard(card, wired);
  if (!sketch.ok) return null;
  const read = readPastedSketch(printSketch(sketch.sketch), ctx.validator);
  if (!read.ok) return null;
  const checked = checkSketch(read.sketch, ctx.validator);
  if (!checked.ok) return null;
  return mapSketchToCard({ sketch: checked.sketch, draftedOn: DRAFTED_ON, takenIds: builtInIds });
}

const offerFor = (plan: IGORPlan, cards: object[]) =>
  linkCardOffers(plan, ["U1"], cards as Array<Record<string, unknown>>, ctx.library, ctx.validator, DRAFTED_ON, builtInIds);

describe("Link parts: codec", () => {
  it("decodePartsLink(encodePartsLink(cards)) equals the cards", { timeout: 300_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(arbCard(), { minLength: 1, maxLength: 3 }), async (cards) => {
        const enc = encodePartsLink(cards, deflate);
        expect(enc.ok).toBe(true);
        if (!enc.ok) return;
        expect(enc.text).toMatch(/^[A-Za-z0-9_-]+$/);
        const dec = await decodePartsLink(enc.text, streamInflateRaw);
        expect(dec).toEqual({ ok: true, cards: JSON.parse(JSON.stringify(cards)) });
      }),
      fcParams(),
    );
  });

  it("decodePartsLink never rejects and refuses anything that is not an encoded card list", { timeout: 300_000 }, async () => {
    const arbText = fc.oneof(
      fc.string({ maxLength: 300 }),
      fc.stringMatching(/^[A-Za-z0-9_-]{0,400}$/),
      fc.uint8Array({ maxLength: 300 }).map((b) => Buffer.from(b).toString("base64url")),
      fc.jsonValue().map((v) => deflateRawSync(Buffer.from(JSON.stringify(v) ?? "null")).toString("base64url")),
    );
    await fc.assert(
      fc.asyncProperty(arbText, async (text) => {
        const r = await decodePartsLink(text, streamInflateRaw);
        if (r.ok) {
          // Only a real deflated JSON list of objects reads.
          expect(Array.isArray(r.cards)).toBe(true);
          expect(r.cards.every((c) => typeof c === "object" && c !== null && !Array.isArray(c))).toBe(true);
        } else {
          expect(r.reason.length).toBeGreaterThan(0);
        }
      }),
      fcParams(),
    );
  });

  it("an old plan-only hash splits to exactly the text the old code read", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }).filter((t) => !t.includes(PARTS_PARAM)), (t) => {
        expect(splitPlanLinkHash(`${PLAN_PARAM}${t}`)).toEqual({ plan: t, parts: null });
      }),
      fcParams(),
    );
  });

  it("3g: any parts value leaves the plan text and its decoding unchanged", () => {
    fc.assert(
      fc.property(arbDressedCard, fc.string({ maxLength: 200 }), (card, parts) => {
        const plan = planUsing(card);
        const link = encodePlanLink(plan);
        if (!link.ok) return;
        const split = splitPlanLinkHash(`${PLAN_PARAM}${link.text}${PARTS_PARAM}${parts}`);
        expect(split?.plan).toBe(link.text);
        expect(decodePlanLink(split!.plan)).toEqual(decodePlanLink(link.text));
      }),
      fcParams(),
    );
  });
});

describe("Link parts: safety rules", () => {
  it("3a: a carried card whose id, name or alias is in the library is never offered and never shadows it", { timeout: 300_000 }, () => {
    const names = [...libraryNames(ctx.library)];
    fc.assert(
      fc.property(arbDressedCard, fc.constantFrom(...libraryCards), fc.constantFrom("id", "name", "alias"), fc.boolean(), (card, lib, how, upper) => {
        const pick = (s: string) => (upper ? s.toUpperCase() : ` ${s} `);
        const aliases = lib.identity.aliases.length > 0 ? lib.identity.aliases : [lib.id];
        const carried: IGORPartCard =
          how === "id"
            ? { ...card, id: lib.id }
            : how === "name"
              ? { ...card, identity: { ...card.identity, name: pick(lib.identity.name) } }
              : { ...card, identity: { ...card.identity, aliases: [...card.identity.aliases, pick(aliases[0])] } };
        const offers = offerFor(planUsing(carried), [carried]);
        for (const o of offers.values()) expect(o.ok).toBe(false);
        // The library entry is the same object after any own card is merged on top.
        const before = ctx.library.partCards.get(lib.id);
        expect(withExtraOwnCards(ctx, [carried]).library.partCards.get(lib.id)).toBe(before);
        expect(names.length).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  });

  it("3b: a carried card for an id the plan does not use is ignored", () => {
    fc.assert(
      fc.property(arbDressedCard, arbId, (card, otherId) => {
        fc.pre(otherId !== card.id);
        const offers = offerFor(planUsing(card), [{ ...card, id: otherId }]);
        expect(offers.size).toBe(0);
      }),
      fcParams(),
    );
  });

  it("3e: the own part from a link is the own part added by hand, and the plan's outcome is the same", { timeout: 1_200_000 }, () => {
    fc.assert(
      fc.property(arbCarried, (card) => {
        const plan = planUsing(card);
        const offer = offerFor(plan, [card]).get("U1");
        const hand = byHand(card, wiredOnU1(plan));
        expect(offer).toBeDefined();
        if (!offer!.ok) return; // refusing more than the paste box is allowed; it never adds a part
        expect(hand).not.toBeNull();
        expect(offer!.card).toEqual(hand);
        // The own part keeps none of the card's own claims.
        expect(offer!.card.trust).toMatchObject({ level: "imported", verified: false, origin: "user-import", verified_by: null, verified_on: null });
        expect(offer!.card.code?.library ?? null).toBeNull();
        expect(offer!.card.electrical.logic.tolerant_5v).toBeNull();
        expect(outcomeWith(plan, offer!.card)).toEqual(outcomeWith(plan, hand!));
      }),
      fcParams(),
    );
  });

  it("3e with unused pins: the TCRT5000 and flame sensor cards are offered, AO stays in its place, and wiring it blocks", () => {
    for (const id of ["tcrt5000-line-sensor", "flame-sensor-ky026"]) {
      const lib = ctx.library.partCards.get(id)!.card;
      const card = { ...lib, id: `zz-${id}`, identity: { ...lib.identity, name: `Zz ${id}`, aliases: [] } } as IGORPartCard;
      const plan = planUsing(card);
      const offer = offerFor(plan, [card]).get("U1");
      expect(offer?.ok, id).toBe(true);
      if (!offer?.ok) continue;
      expect(offer.card).toEqual(byHand(card, wiredOnU1(plan)));
      expect(offer.card.pins.map((p) => p.label)).toEqual(card.pins.map((p) => p.label));
      const nc = offer.card.pins.find((p) => p.role === "nc")!;
      expect(nc.required).toBe(false);
      expect(outcomeWith(plan, offer.card)).toEqual(outcomeWith(plan, byHand(card, wiredOnU1(plan))!));
      const wiresIt = { ...plan, connections: [...plan.connections, { from: `U1.${nc.id}`, to: "board.D34" }] } as IGORPlan;
      expect(offerFor(wiresIt, [card]).get("U1")?.ok).toBe(false);
    }
  });
});
