/** Input arbitraries for the MCP tools: schema-shaped valid inputs, garbage and near-valid mutations. */
import fc from "fast-check";
import type { IGORPlan } from "../../../src/parts";
import { EXAMPLES } from "../../../app/check/examples";
import type { ToolName } from "../../../src/connect";
import { defaultProfile, examplePlan, examplePlanNames, library } from "../../helpers/connect-fixtures";
import { arduinoSketch, oracleSignals, pythonSource, runConfig } from "../../helpers/pin-sketch";
import { arbCard, arbPlan } from "./index";

const cards = [...library.partCards.values()].map((e) => e.card);
const board = defaultProfile();

export const arbExamplePlan: fc.Arbitrary<IGORPlan> = fc.constantFrom(...examplePlanNames()).map((n) => examplePlan(n));
export const arbAnyPlan: fc.Arbitrary<IGORPlan> = fc.oneof(arbExamplePlan, arbPlan({ cards, boards: [board] }));

const arbPartId = fc.oneof(
  fc.constantFrom(...cards.map((c) => c.id)),
  fc.constantFrom(...cards.flatMap((c) => c.identity.aliases)),
  fc.string({ maxLength: 30 }),
);

const jsonRoundTrip = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** Arbitrary JSON, after one JSON round trip (NaN and Infinity become null). */
export const arbGarbage: fc.Arbitrary<unknown> = fc.oneof(
  fc.anything().map(jsonRoundTrip),
  fc.constantFrom(null, [], {}, "", 0, true),
  fc.string({ minLength: 100_000, maxLength: 100_000 }),
  fc.double({ noNaN: false }).map(jsonRoundTrip),
  fc.integer({ min: 1, max: 60 }).map((depth) => {
    let v: unknown = "leaf";
    for (let i = 0; i < depth; i++) v = i % 2 === 0 ? { plan: v } : [v];
    return v;
  }),
);

export function arbValidInput(tool: ToolName): fc.Arbitrary<unknown> {
  switch (tool) {
    case "check_plan":
    case "create_build":
      return arbAnyPlan.map((plan) => ({ plan }));
    case "apply_fixes":
      return fc.tuple(arbAnyPlan, fc.option(fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }), { nil: undefined })).map(([plan, ids]) => (ids === undefined ? { plan } : { plan, fix_ids: ids }));
    case "get_sheets":
      return fc.oneof(arbAnyPlan.map((plan) => ({ plan })), fc.constantFrom(...EXAMPLES.map((e) => e.id)).map((example_id) => ({ example_id })));
    case "find_part":
      return arbPartId.map((query) => ({ query }));
    case "get_part":
      return arbPartId.map((id) => ({ id }));
    case "get_board":
      return fc.oneof(fc.constant({}), fc.constantFrom(board.id, "nope").map((id) => ({ id })));
    case "validate_part_card":
      return fc.oneof(arbCard().map((card) => ({ card })), fc.constantFrom(...cards).map((card) => ({ card })), arbGarbage.map((card) => ({ card })));
    case "pin_sync_check":
      return fc.tuple(arbAnyPlan, fc.constantFrom("arduino", "python", "run"), fc.integer({ min: 0, max: 40 })).map(([plan, form, bump]) => {
        const sig = oracleSignals(plan, board);
        const over = new Map(sig.slice(0, 1).map((s) => [s.pin, bump] as [string, number]));
        if (form === "arduino") return { plan, source: arduinoSketch(sig, over) };
        if (form === "python") return { plan, source: pythonSource(sig, over), kind: "python" };
        return { plan, run_config: runConfig(sig, over) };
      });
  }
}

/** A valid input with one field replaced by garbage or removed, so the schema-error path sees near-valid input. */
export function arbMutatedInput(tool: ToolName): fc.Arbitrary<unknown> {
  return fc.tuple(arbValidInput(tool), arbGarbage, fc.boolean(), fc.nat()).map(([input, garbage, remove, pick]) => {
    if (typeof input !== "object" || input === null) return garbage;
    const copy = jsonRoundTrip(input) as Record<string, unknown>;
    const keys = Object.keys(copy);
    if (keys.length === 0) return { [`k${pick}`]: garbage };
    const k = keys[pick % keys.length];
    if (remove) delete copy[k];
    else copy[k] = garbage;
    return copy;
  });
}
