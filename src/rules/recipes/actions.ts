/**
 * Recipe actions and ordering (Requirement 14.3 to 14.11, 14.17).
 *
 * Actions are written once against `FactView`, so a recipe test (`given` map)
 * runs exactly the code a real check runs. Pieces that need the resolved plan
 * (fixes, the netlist, equivalent components) use `RecipeEnv` and are skipped
 * when it is absent: a recipe test then still sees every problem, gate and
 * count, but no fix.
 *
 * Recipes only tighten: they add problems, gates, components and runtime
 * options. They never remove or edit a problem a generic rule raised.
 * Pure: no I/O, no clock, no randomness.
 */
import { parseValue } from "../../parts";
import type {
  BoardPin,
  IGORBoardProfile,
  IGORRecipe,
  Library,
  Pin,
  RecipeAction,
} from "../../parts";
import { buildMoveFix, chooseBoardPin } from "../fixes/chooser";
import { withPhaseProtection } from "../gates/generate";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, RuleOutput, Rule } from "../runner";
import { moveFarEnd } from "../rules/supply";
import { pinLegalityFor } from "../rules/pins";
import { boardNeeds, isAnalogNeed } from "../roles";
import type {
  Fix,
  GateCheck,
  GateRequirement,
  JsonValue,
  Net,
  Netlist,
  PatchOp,
  Problem,
  Severity,
} from "../types";
import { evaluateCondition, unknownFactProblem } from "./condition";
import { createModelFactView, paramNameOf } from "./facts";
import type { FactView } from "./facts";

export const RECIPES_RULE_ID = "recipes";

type AddComponentAction = Extract<RecipeAction, { do: "add-component" }>;
type AddGateAction = Extract<RecipeAction, { do: "add-gate" }>;

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function fold(text: string): string {
  return text.toLowerCase();
}

// ---------------------------------------------------------------------------
// Context and effects
// ---------------------------------------------------------------------------

/** What actions need from a resolved plan. Null in a recipe test. */
export interface RecipeEnv {
  resolved: ResolvedPlan;
  lookup: ReadonlyMap<string, Net>;
  part: ResolvedPart;
  /** Board pin labels that already carry a wire. */
  usedLabels: ReadonlySet<string>;
  /** The plan's netlist, for the generic pin legality test. */
  netlist: Netlist;
}

/** State shared by every recipe applied in one check. */
export interface SharedState {
  /** Refs in use, including refs given to components added so far. */
  usedRefs: Set<string>;
  /** Board pin labels already chosen by an earlier move in this check. */
  takenLabels: Set<string>;
}

export interface ActionContext {
  recipe: IGORRecipe;
  ref: string;
  facts: FactView;
  /** The answer the plan gives to an `ask-user` question, or undefined. */
  answered: (param: string) => unknown;
  board: IGORBoardProfile | null;
  library: Library | null;
  env: RecipeEnv | null;
  shared: SharedState;
}

export interface AddedComponent {
  ref: string;
  card: string;
  value: string;
  between: [string, string];
}

/** A requirement a recipe put on a part, kept so conflicts can be found. */
export type Claim =
  | { kind: "supply"; recipe: string; ref: string; rail: "3V3" | "5V"; problem: Problem | null }
  | {
      kind: "pin";
      recipe: string;
      ref: string;
      pin: string;
      classes: readonly string[] | null;
      notStrapping: boolean;
      needsPull: boolean;
      problem: Problem | null;
    };

export interface ActionEffects {
  problems: Problem[];
  gates: GateRequirement[];
  runtime: { [key: string]: JsonValue };
  addedComponents: AddedComponent[];
  claims: Claim[];
}

export function newSharedState(usedRefs: Iterable<string> = []): SharedState {
  return { usedRefs: new Set(usedRefs), takenLabels: new Set() };
}

// ---------------------------------------------------------------------------
// Applicability and order
// ---------------------------------------------------------------------------

/** Card id in `applies_to.parts`, and variant in `applies_to.variants` when that list is present. */
export function recipeApplies(
  recipe: IGORRecipe,
  cardId: string,
  variantId: string | null,
): boolean {
  if (!recipe.applies_to.parts.includes(cardId)) return false;
  const variants = recipe.applies_to.variants;
  if (variants === undefined) return true;
  // An unknown variant cannot be excluded: apply the recipe (stricter).
  return variantId === null || variants.includes(variantId);
}

/** Ascending `priority` (default 100), then `id`. */
export function sortRecipes(recipes: readonly IGORRecipe[]): IGORRecipe[] {
  return [...recipes].sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100) || compareText(a.id, b.id),
  );
}

/** The declared default of every recipe param. */
export function paramDefaults(recipe: IGORRecipe): { [name: string]: unknown } {
  const defaults: { [name: string]: unknown } = {};
  for (const [name, spec] of Object.entries(recipe.params ?? {})) defaults[name] = spec.default;
  return defaults;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeProblem(
  ctx: ActionContext,
  severity: Severity,
  code: string,
  message: string,
  parts: { endpoints?: string[]; fix?: Fix | null; ask?: Problem["ask"] } = {},
): Problem {
  const problem: Problem = {
    code,
    severity,
    refs: [ctx.ref],
    endpoints: [...(parts.endpoints ?? [])].sort(compareText),
    message,
    reason: ctx.recipe.explain.why,
    rule: `recipe:${ctx.recipe.id}`,
    fix: parts.fix ?? null,
  };
  if (parts.ask !== undefined) problem.ask = parts.ask;
  return problem;
}

function railPinLabel(board: IGORBoardProfile, provides: "3V3" | "5V" | "GND"): string | null {
  const rail = board.power.rails.find((r) => r.provides === provides);
  return rail === undefined ? null : rail.pin;
}

function findBoardPin(board: IGORBoardProfile | null, label: string): BoardPin | null {
  if (board === null) return null;
  return board.pins.find((p) => fold(p.label) === fold(label)) ?? null;
}

function textOf(result: ReturnType<FactView["get"]>): string | null {
  return result.known && typeof result.value === "string" ? result.value : null;
}

// ---------------------------------------------------------------------------
// require-supply
// ---------------------------------------------------------------------------

function applyRequireSupply(
  ctx: ActionContext,
  action: Extract<RecipeAction, { do: "require-supply" }>,
  out: ActionEffects,
): void {
  const actual = textOf(ctx.facts.get("part.supply_rail"));
  let problem: Problem | null = null;
  // An unknown rail is not a pass.
  if (actual !== action.rail) {
    let fix: Fix | null = null;
    const endpoints: string[] = [];
    const env = ctx.env;
    if (env !== null && env.part.card !== null) {
      const label = railPinLabel(env.resolved.board, action.rail);
      for (const pin of env.part.pins) {
        if (pin.role !== "power" || pin.direction === "out") continue;
        endpoints.push(`${ctx.ref}.${pin.id}`);
        if (fix !== null || label === null) continue;
        fix = moveFarEnd(
          env.resolved,
          `part:${ctx.ref}.${pin.id}`,
          (kind) => kind === "rail" || kind === "board",
          label,
          `move-power:${ctx.ref}.${pin.id}->${label}`,
          `Move the power wire of ${ctx.ref} to ${label}.`,
        );
      }
    }
    problem = makeProblem(ctx, "blocker", action.code, action.message, { endpoints, fix });
    out.problems.push(problem);
  }
  out.claims.push({
    kind: "supply",
    recipe: ctx.recipe.id,
    ref: ctx.ref,
    rail: action.rail,
    problem,
  });
}

// ---------------------------------------------------------------------------
// constrain-pin
// ---------------------------------------------------------------------------

interface PinConstraint {
  classes: readonly string[] | null;
  notStrapping: boolean;
  needsPull: boolean;
}

/** True when the board pin satisfies the constraint and is usable at all. */
function boardPinMeets(board: IGORBoardProfile, pin: BoardPin, c: PinConstraint): boolean {
  if (pin.class === "never") return false;
  if (pin.gpio !== null && board.mcu.flash_gpio.includes(pin.gpio)) return false;
  if (c.classes !== null && !c.classes.includes(pin.class)) return false;
  if (c.notStrapping && pin.strapping !== undefined && pin.strapping !== null) return false;
  if (c.needsPull && pin.internal_pull === false) return false;
  return true;
}

function offersRoles(pin: BoardPin, cardPin: Pin | null): boolean {
  if (cardPin === null) return true;
  return boardNeeds(cardPin).every((need) => need.anyOf.some((role) => pin.roles.includes(role)));
}

function applyConstrainPin(
  ctx: ActionContext,
  action: Extract<RecipeAction, { do: "constrain-pin" }>,
  out: ActionEffects,
): void {
  const constraint: PinConstraint = {
    classes: action.board_pin_class ?? null,
    notStrapping: action.not_strapping === true,
    needsPull: action.needs_internal_pull === true,
  };
  const label = textOf(ctx.facts.get(`pin.${action.pin}.board_pin`));
  let problem: Problem | null = null;
  // `none` means the pin is not wired to a board pin: nothing to constrain here.
  if (label !== "none") {
    const board = ctx.board;
    const current = label === null ? null : findBoardPin(board, label);
    const violates =
      label === null || board === null || current === null || !boardPinMeets(board, current, constraint);
    if (violates) {
      let fix: Fix | null = null;
      const env = ctx.env;
      if (env !== null && label !== null) {
        const cardPin = env.part.pins.find((p) => p.id === action.pin) ?? null;
        if (cardPin !== null) {
          // A recipe only tightens: the target must also pass every generic pin test
          // (input-only, boot pulses, pull-ups, strapping) for this part pin.
          const genericLegal = pinLegalityFor(env.resolved, env.netlist, `${ctx.ref}.${action.pin}`);
          const chosen = chooseBoardPin({
            board: env.resolved.board,
            analog: boardNeeds(cardPin).some(isAnalogNeed),
            isFree: (p) => !env.usedLabels.has(p.label) && !ctx.shared.takenLabels.has(p.label),
            isLegal: (p) =>
              p.kind === "gpio" &&
              boardPinMeets(env.resolved.board, p, constraint) &&
              offersRoles(p, cardPin) &&
              genericLegal(p),
          });
          if (chosen !== null) {
            fix = buildMoveFix(
              env.resolved,
              label,
              chosen.label,
              new Set([`part:${ctx.ref}.${action.pin}`]),
            );
            if (fix !== null) ctx.shared.takenLabels.add(chosen.label);
          }
        }
      }
      problem = makeProblem(ctx, "blocker", action.code, action.message, {
        endpoints: [`${ctx.ref}.${action.pin}`, ...(label === null ? [] : [`board.${label}`])],
        fix,
      });
      out.problems.push(problem);
    }
  }
  out.claims.push({
    kind: "pin",
    recipe: ctx.recipe.id,
    ref: ctx.ref,
    pin: action.pin,
    classes: constraint.classes,
    notStrapping: constraint.notStrapping,
    needsPull: constraint.needsPull,
    problem,
  });
}

// ---------------------------------------------------------------------------
// add-component
// ---------------------------------------------------------------------------

interface NamedComponent {
  ref: string;
  pinIds: string[];
  /** True for a component that exists in the plan already (equivalent). */
  existing: boolean;
}

function nextRef(prefix: string, used: Set<string>): string {
  let n = 1;
  while (used.has(`${prefix}${String(n)}`)) n += 1;
  const ref = `${prefix}${String(n)}`;
  used.add(ref);
  return ref;
}

/** Node key of a recipe endpoint in the netlist, or null when it has none yet. */
function endpointKey(
  ctx: ActionContext,
  endpoint: string,
  named: ReadonlyMap<string, NamedComponent>,
): string | null {
  const dot = endpoint.indexOf(".");
  const kind = endpoint.slice(0, dot);
  const rest = endpoint.slice(dot + 1);
  if (kind === "self") return `part:${ctx.ref}.${rest}`;
  if (kind === "rail") return `rail:${rest}`;
  if (kind === "board") {
    const board = ctx.board;
    const rail = board?.power.rails.find((r) => fold(r.pin) === fold(rest));
    if (rail !== undefined) return `rail:${rail.provides}`;
    const pin = findBoardPin(board, rest);
    return pin === null ? null : `board:${pin.label}`;
  }
  const split = rest.lastIndexOf(".");
  const target = named.get(rest.slice(0, split));
  if (target === undefined || !target.existing) return null;
  return `part:${target.ref}.${rest.slice(split + 1)}`;
}

/** Endpoint text as a plan writes it. Null when it cannot be written. */
function endpointText(
  ctx: ActionContext,
  endpoint: string,
  named: ReadonlyMap<string, NamedComponent>,
): string | null {
  const dot = endpoint.indexOf(".");
  const kind = endpoint.slice(0, dot);
  const rest = endpoint.slice(dot + 1);
  if (kind === "self") return `${ctx.ref}.${rest}`;
  if (kind === "board") return `board.${rest}`;
  if (kind === "rail") {
    const board = ctx.board;
    if (board === null) return null;
    const label = railPinLabel(board, rest as "3V3" | "5V" | "GND");
    return label === null ? null : `board.${label}`;
  }
  const split = rest.lastIndexOf(".");
  const target = named.get(rest.slice(0, split));
  return target === undefined ? null : `${target.ref}.${rest.slice(split + 1)}`;
}

function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Same card id, same parsed value, same two nets (either way round). */
function findEquivalent(
  ctx: ActionContext,
  action: AddComponentAction,
  keyA: string | null,
  keyB: string | null,
): ResolvedPart | null {
  const env = ctx.env;
  if (env === null || keyA === null || keyB === null) return null;
  const netA = env.lookup.get(keyA);
  const netB = env.lookup.get(keyB);
  if (netA === undefined || netB === undefined || netA === netB) return null;
  const want = parseValue(action.value);
  if (!want.ok) return null;
  for (const part of env.resolved.parts) {
    if (part.card === null || part.card.id !== action.part) continue;
    if (part.entry.value === undefined) continue;
    const have = parseValue(part.entry.value);
    if (!have.ok || have.value.unit !== want.value.unit) continue;
    if (!sameNumber(have.value.value, want.value.value)) continue;
    const [first, second] = part.pins;
    if (first === undefined || second === undefined) continue;
    const n1 = env.lookup.get(`part:${part.ref}.${first.id}`);
    const n2 = env.lookup.get(`part:${part.ref}.${second.id}`);
    if ((n1 === netA && n2 === netB) || (n1 === netB && n2 === netA)) return part;
  }
  return null;
}

function applyAddComponent(
  ctx: ActionContext,
  action: AddComponentAction,
  named: Map<string, NamedComponent>,
  out: ActionEffects,
): void {
  const [endA, endB] = action.between;
  const equivalent = findEquivalent(
    ctx,
    action,
    endpointKey(ctx, endA, named),
    endpointKey(ctx, endB, named),
  );
  if (equivalent !== null) {
    const entry: NamedComponent = {
      ref: equivalent.ref,
      pinIds: equivalent.pins.map((p) => p.id),
      existing: true,
    };
    named.set(action.ref_prefix, entry);
    named.set(equivalent.ref, entry);
    return;
  }

  const card = ctx.library?.partCards.get(action.part)?.card ?? null;
  const ref = nextRef(action.ref_prefix, ctx.shared.usedRefs);
  const pinIds = card === null ? [] : card.pins.map((p) => p.id);
  const entry: NamedComponent = { ref, pinIds, existing: false };
  named.set(action.ref_prefix, entry);
  named.set(ref, entry);

  let fix: Fix | null = null;
  const textA = endpointText(ctx, endA, named);
  const textB = endpointText(ctx, endB, named);
  const [pinA, pinB] = pinIds;
  if (ctx.env !== null && textA !== null && textB !== null && pinA !== undefined && pinB !== undefined) {
    const ops: PatchOp[] = [
      { op: "add-part", part: { ref, part: action.part, value: action.value } },
      { op: "add-connection", from: `${ref}.${pinA}`, to: textA },
      { op: "add-connection", from: `${ref}.${pinB}`, to: textB },
    ];
    fix = {
      id: `add-component:${ctx.recipe.id}:${ref}:${action.part}:${action.value}:${textA}~${textB}`,
      summary: `Add a ${action.value} ${card?.identity.short_name ?? "part"} between ${textA} and ${textB}.`,
      ops,
    };
  }
  out.problems.push(
    makeProblem(ctx, "blocker", action.code, action.message, {
      endpoints: [textA ?? endA, textB ?? endB],
      fix,
    }),
  );
  out.addedComponents.push({ ref, card: action.part, value: action.value, between: [endA, endB] });
}

// ---------------------------------------------------------------------------
// add-gate, set-runtime, ask-user, raise
// ---------------------------------------------------------------------------

function applyAddGate(ctx: ActionContext, action: AddGateAction, out: ActionEffects): void {
  const g = action.gate;
  const variant = textOf(ctx.facts.get("part.variant"));
  const expect = (variant === null ? undefined : g.expect_by_variant?.[variant]) ?? g.expect;
  const check: GateCheck = {
    title: g.title,
    mode: g.mode,
    red: g.red,
    black: g.black,
    why: g.why,
  };
  if (expect !== undefined) check.expect = expect;
  if (g.user_action !== undefined) check.user_action = g.user_action;
  if (g.protects_against !== undefined) check.protects_against = [...g.protects_against];
  if (g.if_fail !== undefined) check.if_fail = g.if_fail;
  out.gates.push({
    id: `recipe:${ctx.recipe.id}:${ctx.ref}:${g.id}`,
    ref: ctx.ref,
    source: `recipe:${ctx.recipe.id}`,
    phase: g.phase,
    check: withPhaseProtection(g.phase, check),
    // A gate never passes without a reading.
    requires_reading: true,
  });
}

function applySetRuntime(
  ctx: ActionContext,
  action: Extract<RecipeAction, { do: "set-runtime" }>,
  out: ActionEffects,
): void {
  let value: unknown = action.value;
  if (typeof value === "string" && paramNameOf(value) !== null) {
    const resolved = ctx.facts.get(value);
    // An unresolved param is not guessed: the key stays unset.
    if (!resolved.known) return;
    value = resolved.value;
  }
  out.runtime[action.key] = value as JsonValue;
}

function askCode(sets: string): string {
  return `ASK_${sets.toUpperCase().replace(/\W+/g, "_")}`;
}

function applyAskUser(
  ctx: ActionContext,
  action: Extract<RecipeAction, { do: "ask-user" }>,
  out: ActionEffects,
): void {
  const answer = ctx.answered(action.sets);
  if (answer !== undefined && answer !== null) return;
  out.problems.push(
    makeProblem(
      ctx,
      "blocker",
      askCode(action.sets),
      `${action.question} Choices: ${action.options.join(", ")}.`,
      {
        ask: { question: action.question, options: [...action.options], sets: action.sets },
      },
    ),
  );
}

/** Applies every action of `ctx.recipe`, in order, for one part instance. */
export function applyActions(ctx: ActionContext): ActionEffects {
  const out: ActionEffects = {
    problems: [],
    gates: [],
    runtime: {},
    addedComponents: [],
    claims: [],
  };
  const named = new Map<string, NamedComponent>();
  for (const action of ctx.recipe.actions) {
    switch (action.do) {
      case "require-supply":
        applyRequireSupply(ctx, action, out);
        break;
      case "constrain-pin":
        applyConstrainPin(ctx, action, out);
        break;
      case "add-component":
        applyAddComponent(ctx, action, named, out);
        break;
      case "add-gate":
        applyAddGate(ctx, action, out);
        break;
      case "set-runtime":
        applySetRuntime(ctx, action, out);
        break;
      case "ask-user":
        applyAskUser(ctx, action, out);
        break;
      case "raise":
        out.problems.push(makeProblem(ctx, action.severity, action.code, action.message));
        break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------

function conflictProblem(
  ref: string,
  first: string,
  second: string,
  what: string,
  endpoints: string[],
): Problem {
  return {
    code: "RECIPE_CONFLICT",
    severity: defaultSeverity("RECIPE_CONFLICT"),
    refs: [ref],
    endpoints: [...endpoints].sort(compareText),
    message: `Two rules for ${ref} ask for opposite things (${what}). IGOR cannot move this wire safely by itself, so fix it by hand.`,
    reason: `Recipes "${first}" and "${second}" conflict on ${ref}: ${what}.`,
    rule: `recipe:${first}+${second}`,
    fix: null,
  };
}

/**
 * Finds conflicts between claims on one part. The individual blockers stay;
 * only their fixes are dropped, so the conflicting wire has no fix.
 */
export function conflictsOf(claims: readonly Claim[], board: IGORBoardProfile | null): Problem[] {
  const found: Problem[] = [];
  const dropFix = (...claims_: Claim[]): void => {
    for (const c of claims_) if (c.problem !== null) c.problem.fix = null;
  };
  for (let i = 0; i < claims.length; i += 1) {
    for (let j = i + 1; j < claims.length; j += 1) {
      const a = claims[i];
      const b = claims[j];
      if (a.ref !== b.ref || a.recipe === b.recipe) continue;
      const [first, second] = a.recipe < b.recipe ? [a.recipe, b.recipe] : [b.recipe, a.recipe];
      if (a.kind === "supply" && b.kind === "supply" && a.rail !== b.rail) {
        found.push(
          conflictProblem(a.ref, first, second, `the supply must be ${a.rail} and also ${b.rail}`, [a.ref]),
        );
        dropFix(a, b);
      } else if (a.kind === "pin" && b.kind === "pin" && a.pin === b.pin) {
        const merged: PinConstraint[] = [a, b];
        const classes = [a.classes, b.classes].filter((c): c is readonly string[] => c !== null);
        const satisfiable =
          board === null
            ? classes.every((c) => classes[0].some((x) => c.includes(x)))
            : board.pins.some(
                (p) => p.kind === "gpio" && merged.every((c) => boardPinMeets(board, p, c)),
              );
        if (!satisfiable) {
          found.push(
            conflictProblem(a.ref, first, second, `no board pin suits ${a.pin} for both`, [
              `${a.ref}.${a.pin}`,
            ]),
          );
          dropFix(a, b);
        }
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

function buildEnv(model: Model, part: ResolvedPart): RecipeEnv | null {
  const resolved = model.resolution?.resolved ?? null;
  if (resolved === null || model.netlist === null) return null;
  const usedLabels = new Set<string>();
  for (const c of resolved.connections) {
    for (const end of [c.from, c.to]) {
      if (end !== null && end.label !== undefined) usedLabels.add(end.label);
    }
  }
  return { resolved, lookup: netOf(model.netlist), part, usedLabels, netlist: model.netlist };
}

/** Runs every applicable recipe over a model. Registered after all generic rules. */
export function runRecipes(model: Model): RuleOutput {
  const resolved = model.resolution?.resolved ?? null;
  if (resolved === null || model.netlist === null) return {};
  const library = model.context.library;
  const problems: Problem[] = [];
  const gates: GateRequirement[] = [];
  const runtime: { [ref: string]: { [key: string]: JsonValue } } = {};
  const claims: Claim[] = [];
  const shared = newSharedState(resolved.parts.map((p) => p.ref));
  const parts = [...resolved.parts].sort((a, b) => compareText(a.ref, b.ref));

  for (const recipe of sortRecipes([...library.recipes.values()].map((r) => r.recipe))) {
    const defaults = paramDefaults(recipe);
    for (const part of parts) {
      if (part.card === null) continue;
      const facts = createModelFactView(model, part.ref, defaults);
      const variant = textOf(facts.get("part.variant"));
      if (!recipeApplies(recipe, part.card.id, variant)) continue;
      const condition = evaluateCondition(recipe.when, facts);
      if (!condition.holds) continue;
      if (condition.unresolved.length > 0) {
        problems.push(unknownFactProblem(recipe.id, part.ref, condition.unresolved));
      }
      const params = part.entry.params;
      const effects = applyActions({
        recipe,
        ref: part.ref,
        facts,
        answered: (name) =>
          params !== undefined && Object.prototype.hasOwnProperty.call(params, name)
            ? (params as { [key: string]: unknown })[name]
            : undefined,
        board: resolved.board,
        library,
        env: buildEnv(model, part),
        shared,
      });
      problems.push(...effects.problems);
      gates.push(...effects.gates);
      claims.push(...effects.claims);
      if (Object.keys(effects.runtime).length > 0) {
        runtime[part.ref] = { ...runtime[part.ref], ...effects.runtime };
      }
    }
  }

  problems.push(...conflictsOf(claims, resolved.board));
  return { problems, gates, runtime };
}

/** The registered rule. It is listed after every generic rule. */
export const recipesRule: Rule = {
  id: RECIPES_RULE_ID,
  run: runRecipes,
};
