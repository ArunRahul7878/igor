/**
 * The paste result as a picture. Pure.
 *
 * Reads what the rules found (`planVerdict`: the check of the plan as pasted and
 * the plan after IGOR's fixes), replays the fix passes to learn which fix
 * touched which part, and says the result as one headline, the fixed build for
 * the drawing, and one marked item per fix with the rule's own reason.
 *
 * Nothing here knows a plan or a part id: every sentence comes from a finding,
 * a fix summary, the problem text table or the plan's own part names.
 */
import type { IGORPlan, Library } from "../parts";
import { applyFixes, checkPlan, harmRank } from "../rules";
import type { Fix, PatchOp, Problem, RuleContext } from "../rules";
import { resolvePlan } from "../rules";
import { wordsFor } from "../planner";
import type { BuildGuide } from "./guide";
import { doneSentence } from "./fix-words";
import { plannedBuild } from "./planner-guide";
import { problemText } from "./problem-text";
import type { PlanVerdict } from "./plan-verdict";
import { benchSpec } from "./workbench";

/** One thing IGOR added or changed, drawn on the picture and explained in a sentence. */
export interface PictureMark {
  id: string;
  /** `added`: a part IGOR put in. `changed`: wires or values IGOR moved on parts that were already there. */
  kind: "added" | "changed";
  /** The parts to outline on the drawing (the added parts, or the changed ones). */
  refs: string[];
  /** Short name for the tappable chip, for example `Added: 2 resistors`. */
  chip: string;
  /** The rule's fix, in the person's words. */
  what: string;
  /** Why, from the problem text table; null when the table has no entry. */
  why: string | null;
}

export type PictureBuild =
  | { state: "ready"; guide: BuildGuide; plan: IGORPlan }
  /** The bench cannot set this plan out; one sentence says why. */
  | { state: "cannot"; sentence: string }
  /** No build is offered (the plan needs a decision, or it is refused). */
  | { state: "none" };

/** One explanation of something IGOR cannot fix, with the parts it is about. */
export interface OpenItem {
  /** The explanation, said once however many findings share it. */
  text: string;
  /** The parts those findings name, in plan order, as `Name (ref)`. */
  parts: string[];
  /** How many findings share this explanation. */
  count: number;
}

export interface CheckPicture {
  tone: PlanVerdict["tone"];
  /** One headline, plain words. */
  headline: string;
  /** What IGOR cannot fix and why: each different explanation once (at most two). */
  open: string[];
  /** The same explanations as `open`, each with the parts it applies to. */
  openItems: OpenItem[];
  /** Further different explanations not listed. */
  openMore: number;
  marks: PictureMark[];
  build: PictureBuild;
  /** Warnings left in the plan IGOR would build. */
  warnings: number;
  /** Findings still open that the headline must not hide: a part over its supply's budget. Each is one sentence. */
  stillOpen: string[];
  /** Advice-level findings (never called a mistake): one quiet line each, at most two. */
  notes: string[];
}

/** Codes that say a part draws more than its supply gives: a result with one open is never called buildable or safe. */
const BUDGET_CODES = new Set(["RAIL_OVER_BUDGET", "SURGE_ABOVE_BUDGET"]);

/** Worst first by the rules' harm order (`harmRank`), then the order the rules gave. */
function worstFirst<T extends { problem: Problem }>(items: readonly T[]): T[] {
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => harmRank(a.x.problem) - harmRank(b.x.problem) || a.i - b.i)
    .map((y) => y.x);
}

const things = (n: number): string => (n === 1 ? "1 thing" : `${n} things`);

/** Lower-cases the first letter of a title unless it starts with an acronym (IGOR, I2C, USB). */
function lead(text: string): string {
  if (/^[A-Z0-9]{2,}/.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

const stripStop = (s: string): string => s.replace(/[.\s]+$/, "");
/** A title as a closed sentence: a question keeps its question mark. */
const sentence = (s: string): string => (/[?!]\s*$/.test(s) ? s.trim() : `${stripStop(s)}.`);

function titleOf(p: Problem): string {
  return problemText(p.code)?.title ?? "Something in the plan is not right";
}

const refOf = (endpoint: string): string | null => {
  const ref = endpoint.split(".")[0];
  return ref === "" || ref === "board" ? null : ref;
};

/** A part as the plan calls it, with its ref: `Rain sensor (U2)`; the ref alone when the plan gives no name. */
function partLabel(plan: IGORPlan, ref: string): string {
  const name = plan.parts.find((p) => p.ref === ref)?.name;
  return name === undefined || name.trim() === "" || name === ref ? ref : `${name} (${ref})`;
}

/**
 * The explanations of the open blockers, each one once. Several findings with the
 * same explanation (two parts IGOR does not know) become one item that lists
 * the parts, in the order the rules reported them.
 */
function openItemsOf(blockers: readonly Problem[], plan: IGORPlan): OpenItem[] {
  const items: OpenItem[] = [];
  for (const p of blockers) {
    const text = `${sentence(titleOf(p))} ${problemText(p.code)?.why ?? ""}`.trim();
    let item = items.find((i) => i.text === text);
    if (item === undefined) {
      item = { text, parts: [], count: 0 };
      items.push(item);
    }
    item.count += 1;
    for (const ref of p.refs) {
      const label = partLabel(plan, ref);
      if (!item.parts.includes(label)) item.parts.push(label);
    }
  }
  return items;
}

interface Pass {
  before: IGORPlan;
  problem: Problem;
  fix: Fix;
}

/** Replays IGOR's fix passes (the same loop `acceptFixes` runs) so each fix is known with the plan it was computed for. */
function replayFixes(plan: IGORPlan, context: RuleContext): Pass[] {
  const out: Pass[] = [];
  let current = plan;
  for (let i = 0; i < 3; i++) {
    const result = checkPlan(current, context);
    const fixable = result.problems.filter((p) => p.fix !== null);
    if (fixable.length === 0) break;
    const next = applyFixes(current, result);
    if (JSON.stringify(next) === JSON.stringify(current)) break;
    const seen = new Set<string>();
    for (const problem of fixable) {
      const fix = problem.fix as Fix;
      if (seen.has(fix.id)) continue;
      seen.add(fix.id);
      out.push({ before: current, problem, fix });
    }
    current = next;
  }
  return out;
}

/** A part IGOR added is named by its card ("Resistor"), since the plan's own name for it may be a role; others by the plan's name. */
function nameOf(plan: IGORPlan, ref: string, library: Library, byCard: boolean): string {
  const part = plan.parts.find((p) => p.ref === ref);
  if (part === undefined) return "part";
  const card = library.partCards.get(part.part)?.card.identity.name;
  const named = byCard ? (card?.split(",")[0] ?? part.name ?? "part") : (part.name ?? card ?? "part");
  return byCard && !/^[A-Z0-9]{2,}/.test(named) ? named.charAt(0).toLowerCase() + named.slice(1) : named;
}

/** `resistor` as `resistors`; a name ending in a capital (LED) takes a plain s. */
const plural = (name: string): string => (/(s|x|ch|sh)$/i.test(name) ? `${name}es` : `${name}s`);

function chipOf(kind: "added" | "changed", verb: string, refs: string[], plan: IGORPlan, library: Library): string {
  const counts = new Map<string, number>();
  for (const ref of refs) {
    const n = nameOf(plan, ref, library, kind === "added");
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const list = [...counts].map(([n, c]) => (c > 1 ? `${c} ${plural(n)}` : kind === "changed" ? n : /^[aeiou]/i.test(n) ? `an ${n}` : `a ${n}`)).join(", ");
  return `${kind === "added" ? "Added" : verb}: ${list}`;
}

/** The marks for a fixed plan: one per fix, tied to the parts it added or changed. */
function marksOf(passes: Pass[], original: IGORPlan, fixed: IGORPlan, text: { part(ref: string): string }, context: RuleContext): PictureMark[] {
  const library = context.library;
  const present = new Set(fixed.parts.map((p) => p.ref));
  const marks: PictureMark[] = [];
  for (const { before, problem, fix } of passes) {
    const added: string[] = [];
    const touched: string[] = [];
    let verb = "Changed";
    for (const op of fix.ops as PatchOp[]) {
      switch (op.op) {
        case "add-part":
          added.push(op.part.ref);
          break;
        case "add-connection":
          for (const e of [op.from, op.to]) {
            const r = refOf(e);
            if (r !== null) touched.push(r);
          }
          if (verb === "Changed") verb = "Wire added";
          break;
        case "move-end": {
          const c = before.connections[op.connection];
          if (c !== undefined) {
            for (const e of [c.from, c.to, op.to]) {
              const r = refOf(e);
              if (r !== null) touched.push(r);
            }
          }
          verb = "Moved";
          break;
        }
        case "remove-connection": {
          const c = before.connections[op.connection];
          if (c !== undefined) for (const e of [c.from, c.to]) { const r = refOf(e); if (r !== null) touched.push(r); }
          break;
        }
        case "set-variant":
        case "set-value":
        case "set-param":
          touched.push(op.ref);
          break;
      }
    }
    const kind = added.some((r) => present.has(r)) ? "added" : "changed";
    const refs = [...new Set(kind === "added" ? added : touched)].filter((r) => present.has(r));
    if (refs.length === 0) continue;
    marks.push({
      id: `${marks.length}:${fix.id}`,
      kind,
      refs,
      chip: chipOf(kind, verb, refs, fixed, library),
      what: doneSentence(fix, before, fixed, library, text),
      why: problemText(problem.code)?.why ?? null,
    });
  }
  // A part IGOR added that no replayed fix explains still gets a mark, so nothing IGOR put in goes unmarked.
  const marked = new Set(marks.flatMap((m) => m.refs));
  const unexplained = fixed.parts.filter((p) => !original.parts.some((o) => o.ref === p.ref) && !marked.has(p.ref)).map((p) => p.ref);
  if (unexplained.length > 0) {
    marks.push({
      id: `${marks.length}:extra`,
      kind: "added",
      refs: unexplained,
      chip: chipOf("added", "Added", unexplained, fixed, library),
      what: "IGOR added this to make the plan safe.",
      why: null,
    });
  }
  return marks;
}

/** The headline and the picture's marks for a plan the person pasted, from the verdict's own check and fixes. */
export function checkPicture(original: IGORPlan, verdict: PlanVerdict, context: RuleContext): CheckPicture {
  const finalProblems = (verdict.accepted?.result ?? verdict.check).problems;
  const stillOpen = [
    ...new Set([
      ...finalProblems.filter((p) => BUDGET_CODES.has(p.code) && p.severity !== "info").map((p) => `${sentence(titleOf(p))} ${problemText(p.code)?.why ?? ""}`.trim()),
      // A rule on a reading the board can never give a value: the plan runs, but that rule never switches anything on.
      ...(verdict.dead ?? []).map((d) => d.sentence),
    ]),
  ];
  const notes = [...new Set(finalProblems.filter((p) => p.severity === "info" && !p.code.startsWith("REFUSED_")).map((p) => sentence(titleOf(p))))].slice(0, 2);
  const base = { tone: verdict.tone, warnings: verdict.warnings, marks: [] as PictureMark[], open: [] as string[], openItems: [] as OpenItem[], openMore: 0, stillOpen, notes };

  if (verdict.tone === "refused") {
    const why = verdict.check.problems.find((p) => p.code.startsWith("REFUSED_"));
    const items = why === undefined ? [] : openItemsOf([why], original);
    return {
      ...base,
      headline: "IGOR will not guide this build.",
      open: items.map((i) => i.text),
      openItems: items,
      build: { state: "none" },
    };
  }

  if (verdict.open > 0) {
    const left = (verdict.accepted?.result ?? verdict.check).problems.filter((p) => p.severity === "blocker");
    // Each different explanation once, with its parts: two unknown parts are one sentence and a list.
    const items = openItemsOf(left, verdict.accepted?.plan ?? original);
    return {
      ...base,
      headline: verdict.fixed > 0 ? `IGOR fixed ${things(verdict.fixed)}, but cannot make this plan safe yet.` : "IGOR cannot make this plan safe yet.",
      open: items.slice(0, 2).map((i) => i.text),
      openItems: items.slice(0, 2),
      openMore: Math.max(0, items.length - 2),
      build: { state: "none" },
    };
  }

  // Safe as written, or fixed: the build is the plan IGOR would build.
  const fixedPlan = verdict.plan;
  const built = plannedBuild("plan", fixedPlan, context);
  // Every fix IGOR applied, whatever the finding's severity.
  const applied = replayFixes(original, context);
  let build: PictureBuild;
  let marks: PictureMark[] = [];
  if (!built.ok) {
    const footprint = built.codes.includes("FOOTPRINT_UNKNOWN");
    build = { state: "cannot", sentence: (footprint ? built.sentences[0] : built.sentences[0]) ?? "IGOR cannot set this plan out on a breadboard yet." };
  } else {
    const spec = benchSpec("plan", fixedPlan, built.build.planner, context);
    if (!spec.ok) {
      build = { state: "cannot", sentence: "IGOR cannot set this plan out on the on-screen bench yet." };
    } else {
      build = { state: "ready", guide: built.build.guide, plan: fixedPlan };
      const resolved = resolvePlan(fixedPlan, context.library).resolved;
      if (resolved !== null && applied.length > 0) {
        marks = marksOf(applied, original, fixedPlan, wordsFor(resolved, built.build.planner.placements, built.build.planner.wires), context);
      }
      // IGOR's rule repairs (a reading that needs a calibration the plan does not give) are listed with its other fixes.
      for (const r of verdict.repairs ?? []) {
        if (!fixedPlan.parts.some((p) => p.ref === r.ref)) continue;
        marks.push({ id: `${marks.length}:${r.id}`, kind: "changed", refs: [r.ref], chip: `Changed: the rule for ${partLabel(fixedPlan, r.ref).replace(/ \([^)]*\)$/, "")}`, what: r.sentence, why: null });
      }
    }
  }

  const openTail = stillOpen.length > 0 ? " One thing is still open." : "";
  if (applied.length === 0 && (verdict.repairs ?? []).length > 0) {
    const did = marks.map((m) => m.chip.replace(/^Changed: /, "changed "));
    const what = did.length > 0 ? ` ${did.join(" and ")} so it can work on your board` : " changed a rule so it can work on your board";
    return { ...base, tone: "fixed", headline: `This plan was safe. IGOR${what}.${openTail}`, build, marks };
  }
  if (applied.length === 0) {
    return { ...base, headline: stillOpen.length > 0 ? "IGOR found nothing it can fix, but one thing is still open." : "This plan is safe as written.", build, marks };
  }
  // A mistake is a blocker. Lead with the lowest harm rank; warning-level fixes are improvements to a plan that was not dangerous.
  const mistakes = worstFirst(applied.filter((a) => a.problem.severity === "blocker"));
  if (mistakes.length === 0) {
    const fallback = applied
      .map((a) => (a.fix.ops as PatchOp[]).flatMap((o) => (o.op === "add-part" ? [o.part.ref] : [])))
      .filter((refs) => refs.length > 0)
      .map((refs) => chipOf("added", "Added", refs, fixedPlan, context.library));
    const did = (marks.length > 0 ? marks.map((m) => m.chip) : fallback).map((c) => c.replace(/^Added: /, "added ").replace(/^Moved: /, "moved the wiring of ").replace(/^Wire added: /, "added a wire to ").replace(/^Changed: /, "changed "));
    const what = did.length > 0 ? `: ${did.join(" and ")}` : "";
    return { ...base, tone: "fixed", headline: `This plan was safe. IGOR made it more reliable${what}.${openTail}`, build, marks };
  }
  const titles = [...new Set(mistakes.map((m) => titleOf(m.problem)))];
  const k = titles.length;
  const mistake =
    k === 1
      ? `The AI's plan had a mistake: ${lead(stripStop(titles[0]))}. IGOR fixed it.`
      : `The AI's plan had ${k} mistakes. The worst: ${lead(stripStop(titles[0]))}. IGOR fixed all ${k}.`;
  return { ...base, tone: "fixed", headline: `${mistake}${openTail}`, build, marks };
}
