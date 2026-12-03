/**
 * The sheets provider for `get_sheets` (spec mcp-sheets). It runs the same pipeline as
 * app/sheets/sheets-page.tsx (default versions, then IGOR's fixes, then the sheet pack) and
 * copies the result field for field into the types src/connect knows. No layout, rule or
 * sketch code lives here. This is the only file that lets the MCP server reach src/sheets.
 */
import { deflateRawSync } from "node:zlib";
import type { IGORPartCard, IGORPlan, Library } from "../../../src/parts";
import type { RuleContext } from "../../../src/rules";
import { encodePlanLink } from "../../../src/connect/plan-link";
import { encodePartsLink, FULL_LINK_LIMIT, PARTS_PARAM } from "../../../src/connect/parts-link";
import type { SheetsOutcome, SheetsProvider, SheetsUrlView } from "../../../src/connect/sheets-provider";
import { isExampleCircuit } from "../../../src/render/build-link";
import { checkPicture } from "../../../src/render/check-picture";
import { planVerdict } from "../../../src/render/plan-verdict";
import { sheetStripLine } from "../../../src/render/sheet-strip";
import { resolveDefaultVariants } from "../../../src/render/variant-choice";
import { sheetPack } from "../../../src/sheets/model";
import { EXAMPLES } from "../../check/examples";
import publishedPartIds from "../../../data/published-parts.json";

/** Ids of the cards the public site's library holds (data/published-parts.json, written by `npm run publish:parts`). */
const PUBLISHED = new Set<string>(publishedPartIds as string[]);

/** Requirement 17.4: said only when a local link is returned. */
const LOCAL_NOTE =
  "A part that exists only in this folder's library opens on a site started from this folder (npm run dev), not on the public site, until its card is merged.";

/** Said instead of LOCAL_NOTE when the public link carries cards: the public link opens too, after one click on the site. */
function carriedNote(ids: readonly string[]): string {
  return `The public link carries the card for ${ids.join(", ")}, which the public site does not have yet. The site asks once before it uses the card, and then treats it as the person's own part, not hand-checked, so its sheets can differ from local_url, which opens on a site started from this folder (npm run dev).`;
}

/**
 * The cards a link for `plan` carries: those the plan uses that are in this server's library but not in the
 * published list, in plan order. On the hosted route this is normally empty.
 */
function unpublishedCards(plan: IGORPlan, library: Library): IGORPartCard[] {
  const out: IGORPartCard[] = [];
  for (const part of plan.parts) {
    if (PUBLISHED.has(part.part) || out.some((c) => c.id === part.part)) continue;
    const card = library.partCards.get(part.part)?.card;
    if (card !== undefined) out.push(card);
  }
  return out;
}

export interface SheetsAdapterOptions {
  /** The origin links are built against, without a trailing slash. */
  siteBase: string;
  /** Set on stdio only: the same path on this origin is returned as `local_url`. */
  localSiteBase?: string;
}

function sheetsUrlFor(
  plan: IGORPlan,
  source: { exampleId: string } | undefined,
  options: SheetsAdapterOptions,
  library: Library,
): SheetsUrlView {
  const path = (() => {
    if (source !== undefined) return { ok: true as const, text: `/sheets/${source.exampleId}` };
    const link = encodePlanLink(plan);
    return link.ok ? { ok: true as const, text: `/check#plan=${link.text}` } : link;
  })();
  if (!path.ok) return { url: null, reason: path.reason };
  let text = path.text;
  let carried: string[] = [];
  let partsNote: string | undefined;
  const cards = source === undefined ? unpublishedCards(plan, library) : [];
  if (cards.length > 0) {
    // The cap is on the path and hash, so the same plan gets the same link path on every transport.
    const parts = encodePartsLink(cards, (bytes) => deflateRawSync(bytes, { level: 9 }));
    const withParts = parts.ok ? `${text}${PARTS_PARAM}${parts.text}` : null;
    if (withParts !== null && withParts.length <= FULL_LINK_LIMIT) {
      text = withParts;
      carried = cards.map((c) => c.id);
    } else {
      partsNote = `The link does not carry the card for ${cards.map((c) => c.id).join(", ")}. ${parts.ok ? "It would make the link too long." : parts.reason} The public site will ask for that part to be added by hand.`;
    }
  }
  const view: SheetsUrlView = { url: `${options.siteBase}${text}`, carried_parts: carried };
  if (partsNote !== undefined) view.parts_note = partsNote;
  if (options.localSiteBase !== undefined) {
    view.local_url = `${options.localSiteBase}${text}`;
    view.local_note = carried.length > 0 ? carriedNote(carried) : LOCAL_NOTE;
  }
  return view;
}

type FixedExamples = Array<{ id: string; raw: IGORPlan; fixed: IGORPlan }>;

export function buildSheetsProvider(context: RuleContext, options: SheetsAdapterOptions): SheetsProvider {
  // The examples after IGOR's own fixes, made once and shared by every rebuilt provider. `exampleIdOf` does the
  // same match but re-checks all twelve examples on every call.
  const shared: { fixedExamples: FixedExamples | null } = { fixedExamples: null };
  return makeProvider(context, options, shared);
}

function makeProvider(
  context: RuleContext,
  options: SheetsAdapterOptions,
  shared: { fixedExamples: FixedExamples | null },
): SheetsProvider {
  const exampleIdFor = (plan: IGORPlan): string | null => {
    shared.fixedExamples ??= EXAMPLES.map((e) => ({ id: e.id, raw: e.plan as IGORPlan, fixed: planVerdict(e.plan as IGORPlan, context).plan }));
    return shared.fixedExamples.find((e) => isExampleCircuit(plan, e.fixed) || isExampleCircuit(plan, e.raw))?.id ?? null;
  };
  return {
    withSiteBase: (siteBase) => makeProvider(context, { ...options, siteBase }, shared),
    exampleIds: () => EXAMPLES.map((e) => e.id),
    examplePlan: (id) => (EXAMPLES.find((e) => e.id === id)?.plan as IGORPlan | undefined) ?? null,
    sheetsFor(plan: IGORPlan, source?: { exampleId: string }): SheetsOutcome {
      try {
        const resolved = resolveDefaultVariants(plan, context);
        const verdict = planVerdict(resolved.plan, context);
        if (verdict.tone === "refused") return { kind: "error", message: verdict.headline };
        const id = exampleIdFor(verdict.plan) ?? "plan";
        const made = sheetPack(id, verdict.plan, context);
        if (!made.ok) {
          const blockers = (verdict.accepted?.result ?? verdict.check).problems.filter((p) => p.severity === "blocker");
          return blockers.length > 0 ? { kind: "blocked", problems: blockers } : { kind: "error", message: made.message };
        }
        const { pack } = made;
        const picture = checkPicture(resolved.plan, verdict, context);
        const autoPicked = resolved.defaults.filter((d) => d.autoPicked !== undefined).length;
        return {
          kind: "ok",
          verdictHeadline: verdict.headline,
          stripLine: sheetStripLine(verdict, picture, 0, autoPicked),
          fixes: picture.marks.map((m) => ({ chip: m.chip, what: m.what, why: m.why })),
          partVersions: resolved.defaults.map((d) => ({
            ref: d.ref,
            partLabel: d.partLabel,
            variantId: d.variantId,
            variantName: d.variantName,
            reason: d.autoPicked?.reason ?? `the plan did not say which version, so IGOR used ${d.variantName}`,
          })),
          steps: pack.steps.map((s) => ({ number: s.number, title: s.title, before: [...s.before], works: [...s.works] })),
          wires: pack.wires.map((w) => ({
            number: w.number,
            step: w.step,
            from: w.from,
            to: w.to,
            colour: w.colour,
            jumper: w.jumper,
            net: w.net,
          })),
          aiText: pack.aiText,
          sketch: pack.sketch.ok
            ? { ok: true, fileName: pack.sketch.fileName, text: pack.sketch.text, needsNumbers: pack.sketch.needsNumbers }
            : { ok: false, reason: pack.sketch.reason },
          sheets: sheetsUrlFor(verdict.plan, source, options, context.library),
        };
      } catch {
        return { kind: "error", message: "IGOR could not make the wiring sheets for this plan." };
      }
    },
  };
}