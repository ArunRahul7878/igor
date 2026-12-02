# Design Document

## Overview

`get_sheets` is the ninth IGOR MCP tool. It gives an agent the same checked, laid-out wiring sheets a person sees at `/sheets/<id>`: the verdict, what IGOR fixed, the part versions it chose, every step with its wires and checks, the plan text for a coding AI, the one-file sketch, and the sheets URL when one exists. The handler adds no electrical logic of its own — it is a thin read of the same `sheetPack` the page calls, reached through a provider so `src/connect` never imports `src/sheets` or `src/render`.

This follows the shape the `connect` spec already set: a pure handler in `src/connect/tools/`, wired through `ConnectContext`, registered in `src/connect/registry.ts`, published with a JSON Schema pair, built by a thin adapter at the transport edge. The only new idea is the provider indirection (Requirement 9), needed because the Page_Pipeline lives in `src/sheets` and `src/render`, which `src/connect` may not import.

## Architecture

```mermaid
flowchart LR
  subgraph connect [src/connect — pure, unchanged boundary]
    TOOL["tools/get-sheets.ts"]
    PROV["SheetsProvider (type only)"]
    REG[registry.ts]
  end
  subgraph edge [app/api/mcp — transport edge]
    ADAPTER["sheets-adapter.ts"]
    LOAD["load-library.ts (loadDeps)"]
  end
  subgraph page_pipeline [the page pipeline, reused]
    RDV["resolveDefaultVariants"]
    PV["planVerdict"]
    CP["checkPicture"]
    SSL["sheetStripLine"]
    SP["sheetPack"]
  end
  TOOL -->|ctx.sheets| PROV
  ADAPTER -->|implements| PROV
  ADAPTER --> RDV --> PV
  PV --> CP
  PV --> SSL
  PV --> SP
  LOAD --> ADAPTER
  REG --> TOOL
```

`src/connect/tools/get-sheets.ts` imports only `src/connect`, `src/parts`, `src/rules`, `src/planner` and `data/schemas` — the same boundary every other tool holds. It never imports `src/sheets` or `src/render`. The adapter lives at `app/api/mcp/sheets-adapter.ts`, outside `src/connect`, and is the one place allowed to import the sheets and render pipeline.

## Components and Interfaces

### `src/connect/sheets-provider.ts` (types only, no logic)

```ts
import type { IGORPlan } from "../parts";

/** One fixed part-version choice IGOR made, in plain words. */
export interface SheetsPartVersion {
  ref: string;
  partLabel: string;
  variantId: string;
  variantName: string;
  reason: string;
}

/** One `checkPicture` mark, copied unchanged. */
export interface SheetsFix {
  chip: string;
  what: string;
  why: string | null;
}

export interface SheetsStepView {
  number: number;
  title: string;
  before: string[];
  works: string[];
}

export interface SheetsWireView {
  number: number;
  step: number;
  from: string;
  to: string;
  colour: string;
  jumper: "F-M" | "F-F" | "M-M" | "solder";
  net: string;
}

export type SheetsSketchView =
  | { ok: true; fileName: string; text: string; needsNumbers: boolean }
  | { ok: false; reason: string };

export type SheetsUrlView = { url: string } | { url: null; reason: string };

/** The success case: the sheets outcome for a Checked_Plan. */
export interface SheetsOutcomeOk {
  kind: "ok";
  verdictHeadline: string;
  stripLine: string;
  fixes: SheetsFix[];
  partVersions: SheetsPartVersion[];
  steps: SheetsStepView[];
  wires: SheetsWireView[];
  aiText: string;
  sketch: SheetsSketchView;
  sheets: SheetsUrlView;
}

/** A blocker remains after IGOR's fixes: no sheets, sketch or URL. */
export interface SheetsOutcomeBlocked {
  kind: "blocked";
  problems: unknown[]; // Problem[] from src/rules, passed through unchanged
}

/** `sheetPack` failed for a reason other than a blocker. */
export interface SheetsOutcomeError {
  kind: "error";
  message: string;
}

export type SheetsOutcome = SheetsOutcomeOk | SheetsOutcomeBlocked | SheetsOutcomeError;

/**
 * Supplied through the optional `sheets` field of `ConnectContext`. One synchronous
 * method: plan in, outcome out. The refusal check happens in the handler (A3), using
 * the same `checkPlan`/`refusalsOf`/`refusalFrom` path `create_build` uses, so the
 * handler never needs the provider to know about refusals.
 */
export interface SheetsProvider {
  sheetsFor(plan: IGORPlan): SheetsOutcome;
}
```

`ConnectContext` (`src/connect/envelope.ts`) gains one optional field:

```ts
export interface ConnectContext {
  igorVersion: string;
  dataHash: string;
  sheets?: SheetsProvider;
}
```

Adding an optional field is additive and does not change any existing tool's behavior or the `c1`/`c2`/`c3` property tests, which construct `ConnectContext` by object literal in test fixtures (`tests/helpers/connect-fixtures.ts`) and never assert on its exact key set.

### `src/connect/tools/get-sheets.ts`

```ts
export interface GetSheetsInput {
  plan?: IGORPlan;
  example_id?: string;
}
export type GetSheetsOutput =
  | { kind: "ok"; verdict: string; strip_line: string; fixes: SheetsFix[];
      part_versions: SheetsPartVersion[]; steps: SheetsStepView[]; wires: SheetsWireView[];
      ai_text: string; sketch: SheetsSketchView; sheets: SheetsUrlView }
  | { kind: "blocked"; buildable: false; problems: Problem[] };

export function getSheets(
  input: unknown, lib: Library, _profile: IGORBoardProfile, ctx: ConnectContext,
): ResultEnvelope<GetSheetsOutput | RefusalResult | SchemaErrorResult | ErrorResult>;
```

Handler steps (mirrors `create_build`'s shape, Requirement 9.2–9.3):

1. `validateInput("get_sheets", input)` → on failure, `schemaErrorResult`.
2. Resolve the plan (A2/Requirement 1): if `example_id` is set, look it up in `EXAMPLES` passed in through the provider's own closure — **not** imported by the handler. Per Requirement 9.1, the handler never imports `app/check/examples`; instead the known example ids and their plans travel through the `SheetsProvider`, which the adapter builds from `EXAMPLES`. Concretely, `SheetsProvider` carries a second, synchronous method:
   ```ts
   export interface SheetsProvider {
     sheetsFor(plan: IGORPlan): SheetsOutcome;
     exampleIds(): readonly string[];
     examplePlan(id: string): IGORPlan | null;
   }
   ```
   This keeps every example-id fact (A3/Requirement 1.3's "names every known example id") sourced from the adapter, so the handler stays free of `app/check` imports. Unknown `example_id` → `errorResult` naming every id from `exampleIds()`.
3. If `ctx.sheets` is undefined → `errorResult(ctx, "sheets are not available on this server")` (Requirement 9.3).
4. Refusal check (A3): `const rc = ruleContext(lib); const result = checkPlan(plan, rc); const refusals = refusalsOf(result); if (refusals.length > 0) return refusalFrom(ctx, refusals, unverifiedForPlan(lib, plan));` — identical to `create_build`.
5. Otherwise call `ctx.sheets.sheetsFor(plan)`. On `kind: "blocked"` → `envelope(ctx, unverified, { kind: "blocked", buildable: false, problems })`, no sheets/sketch/url (Requirement 2.2, 6.4). On `kind: "error"` → `errorResult(ctx, outcome.message)` (Requirement 2.3). On `kind: "ok"` → map field names to the published output shape and wrap in `envelope(ctx, unverifiedForPlan(lib, plan), {...})` (Requirement 8.4).

### `app/api/mcp/sheets-adapter.ts`

The only file allowed to import `src/sheets` and `src/render`. Implements `SheetsProvider` by running the Page_Pipeline exactly as `app/sheets/sheets-page.tsx` does, without any UI state:

```ts
import { resolveDefaultVariants } from "../../../src/render/variant-choice";
import { planVerdict } from "../../../src/render/plan-verdict";
import { checkPicture } from "../../../src/render/check-picture";
import { sheetStripLine } from "../../../src/render/sheet-strip";
import { sheetPack } from "../../../src/sheets/model";
import { exampleIdOf } from "../../../src/render/build-link";
import { EXAMPLES } from "../../check/examples";
import type { RuleContext } from "../../../src/rules";
import type { SheetsProvider, SheetsOutcome } from "../../../src/connect/sheets-provider";

export function buildSheetsProvider(context: RuleContext): SheetsProvider {
  return {
    exampleIds: () => EXAMPLES.map((e) => e.id),
    examplePlan: (id) => EXAMPLES.find((e) => e.id === id)?.plan as IGORPlan ?? null,
    sheetsFor(plan): SheetsOutcome {
      const resolved = resolveDefaultVariants(plan, context);
      const verdict = planVerdict(resolved.plan, context);
      if (verdict.tone === "refused") {
        // handled earlier by the handler's own refusal check; defensive only
        return { kind: "error", message: "plan is refused" };
      }
      const finalPlan = verdict.plan;
      const picture = checkPicture(resolved.plan, verdict, context);
      const id = exampleIdOf(finalPlan, EXAMPLES, context) ?? "plan";
      const packResult = sheetPack(id, finalPlan, context);
      if (!packResult.ok) {
        const blockers = (verdict.accepted?.result ?? verdict.check).problems.filter((p) => p.severity === "blocker");
        if (blockers.length > 0) return { kind: "blocked", problems: blockers };
        return { kind: "error", message: packResult.message };
      }
      const { pack } = packResult;
      const stripLine = sheetStripLine(verdict, picture, 0, resolved.defaults.filter((d) => d.autoPicked !== undefined).length);
      return {
        kind: "ok",
        verdictHeadline: picture.headline,
        stripLine,
        fixes: picture.fixes.map(({ chip, what, why }) => ({ chip, what, why })),
        partVersions: resolved.defaults.map((d) => ({
          ref: d.ref, partLabel: d.partLabel, variantId: d.variantId, variantName: d.variantName,
          reason: d.autoPicked?.reason ?? `the plan did not say which version, so IGOR used ${d.variantName}`,
        })),
        steps: pack.steps.map((s) => ({ number: s.number, title: s.title, before: s.before, works: s.works })),
        wires: pack.wires.map((w) => ({ number: w.number, step: w.step, from: w.from, to: w.to, colour: w.colour, jumper: w.jumper, net: w.net })),
        aiText: pack.aiText,
        sketch: pack.sketch.ok
          ? { ok: true, fileName: pack.sketch.fileName, text: pack.sketch.text, needsNumbers: pack.sketch.needsNumbers }
          : { ok: false, reason: pack.sketch.reason },
        sheets: id === "plan" ? { url: null, reason: "no link can carry a plan; use /check and \u201cGet the wiring sheets\u201d" } : { url: `/sheets/${id}` },
      };
    },
  };
}
```

`exampleIdOf` is read from `src/render/build-link.ts` (already exported, used by `sheets-page.tsx`), so the URL rule (Requirement 7) matches the page exactly: the Checked_Plan is compared against each example's own fixed plan, and the id wins only when `circuitKey` matches after both are run through `planVerdict`.

`app/api/mcp/load-library.ts` gains a `sheets` field on `McpDeps`, built once per process:

```ts
export interface McpDeps {
  lib: Library;
  profile: IGORBoardProfile;
  ctx: ConnectContext; // ctx.sheets is set here
}
```

`loadDeps()` builds `ruleContext(lib)` (or reuses `context` from `app/check/library`) and calls `buildSheetsProvider(...)`, storing the result on `ctx.sheets`. Both `app/api/mcp/route.ts` and `scripts/mcp-stdio.ts` already call `loadDeps()` and pass `ctx` straight to the registry, so both transports pick up the provider with no further change (Requirement 9.5).

### Registration

`src/connect/registry.ts`: one new entry, `{ name: "get_sheets", handler: getSheets, input: GET_SHEETS_INPUT_SCHEMA, output: GET_SHEETS_OUTPUT_SCHEMA }`, following the existing `TOOLS` array shape. `src/connect/schema-docs.ts`: `get_sheets` added to `ToolName`, `TOOL_NAMES`, `MCP_SCHEMAS`, `BY_TOOL`, reading the two files in `data/schemas/mcp/`.

### Schemas

`data/schemas/mcp/get_sheets.input.schema.json` — JSON Schema 2020-12, `oneOf` enforcing exactly one of `plan` (`$ref` to `igor-plan.schema.json`) or `example_id` (string), `additionalProperties: false`.

`data/schemas/mcp/get_sheets.output.schema.json` — the envelope wrapper (same four top-level keys every tool publishes) around a `result` that is `oneOf`:
- `{ kind: "schema_error", issues: [...] }`
- `{ kind: "error", reason: string }`
- `{ kind: "refusal", reason, item, code }`
- `{ kind: "blocked", buildable: false, problems: [...] }`
- `{ kind: "ok", verdict, strip_line, fixes: [{chip, what, why}], part_versions: [{ref, part_label, variant_id, variant_name, reason}], steps: [{number, title, before, works}], wires: [{number, step, from, to, colour, jumper (enum F-M|F-F|M-M|solder), net}], ai_text, sketch: oneOf({ok:true,...}|{ok:false,reason}), sheets: oneOf({url:string}|{url:null,reason}) }`

Field names in the published schema use `snake_case` to match every other tool's output (e.g. `check_plan`'s `buildable`, `apply_fixes`'s `plan`); the adapter and provider use `camelCase` internally and the handler renames at the boundary, same as `create-build.ts` already does for `CreateBuildOutput`.

## Data Models

No new persisted data. The tool composes existing read models:
- `IGORPlan` (`src/parts`) — input and Checked_Plan.
- `PlanVerdict`, `CheckPicture`, `DefaultVariantResolution` (`src/render`) — read by the adapter only.
- `SheetPack`, `SheetStep`, `SheetWire`, `SketchDownload` (`src/sheets/model.ts`, `src/bridge/sketch-single.ts`) — read by the adapter only, copied field-for-field into the `SheetsProvider` result types above, which are the only sheets/render-shaped types `src/connect` is allowed to know about.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The prework above classified most acceptance criteria as structural (module boundary, registration, documentation) or as direct passthrough equalities better suited to a handful of unit tests than to a 100-iteration property. Five criteria carry genuine universal behavior across the whole plan space and are named S1–S5 in the requirements' own traceability table; those five are formalized below, each with a single property-based test. Everything else in the prework becomes unit/example tests alongside the existing ones for `create_build` and `check_plan`.

### Property 1: Wires reference real plan elements (S1)

*For any* plan for which `get_sheets` returns an `ok` result, every wire in that result's `wires` list connects a part, a part pin or a board pin that exists in the Checked_Plan (the plan after IGOR's fixes) — no wire names a ref, pin id or board pin absent from that plan.

**Validates: Requirements 5.4.** Traces to **P14** (pins in a generated artifact must always match the plan): the sheets' wire list is a derived artifact exactly like a firmware pin config, and must carry no pin that the plan does not have.

### Property 2: Refused or blocked plans carry no sheets (S2)

*For any* plan that IGOR refuses, or that still has a blocker problem after IGOR's fixes, `get_sheets` returns a `refusal` or `blocked` result respectively, and that result contains no `wires`, no `steps`, no `sketch` and no `sheets` URL.

**Validates: Requirements 2.1, 2.2, 6.4.**

### Property 3: Sketch text matches the page's download (S3)

*For any* plan for which `get_sheets` returns an `ok` result with `sketch.ok === true`, the `sketch.text` is byte-identical to `pack.sketch.text` from the same Page_Pipeline run on the same plan — the same text the "Download the sketch" button on `/sheets/<id>` would save.

**Validates: Requirements 6.3.** Also supports **P14**: since the sketch's correctness is pin fidelity to the plan, proving the tool's sketch is byte-identical to the page's sketch means any P14 guarantee already proven for the page's sketch carries over to the tool's.

### Property 4: Determinism and example equivalence (S4)

*For any* valid input, calling `get_sheets` twice with that exact input gives deep-equal results; and *for any* Example_Plan, calling `get_sheets` with `{ example_id: <that id> }` gives a result deep-equal to calling it with `{ plan: <that example's own plan JSON> }`.

**Validates: Requirements 1.4, 8.1.**

### Property 5: Output always validates against the published schema (S5)

*For all* inputs — valid plans, valid example ids, garbage objects, and near-valid mutations of either — the result `get_sheets` returns, after a JSON round trip, validates against `data/schemas/mcp/get_sheets.output.schema.json`.

**Validates: Requirements 8.5.**

### Reflection on property redundancy

S1 and S3 both constrain the `ok` branch's generated artifacts (wires, sketch) against the same underlying plan; they are not redundant because they check different artifacts (wire endpoints vs. sketch text) produced by different code paths (`sheetPack`'s layout vs. `src/bridge/sketch-single`'s export) — collapsing them would stop testing one of the two. S2 is kept distinct from S4 even though both are partly about "same input varies the same way": S2 is a safety property (fails closed on refusal/blocker) and must never be weakened to pass, where S4 is a purity property; conflating them risks a future change weakening S2 to satisfy only S4's determinism half. S5 subsumes the shape checks implicit in S1–S4's result objects, so no separate "fields present" property is written.

## Error Handling

- Schema-invalid input (neither/both of `plan`/`example_id`, or an invalid plan) → `schemaErrorResult`, before any plan logic runs.
- Unknown `example_id` → `errorResult` naming every id from the provider's `exampleIds()`.
- No `sheets` provider on `ConnectContext` → `errorResult("sheets are not available on this server")`; this is how a stdio script or test harness that never calls `loadDeps`'s sheets wiring degrades safely instead of throwing.
- Refusal → `refusalFrom`, identical machinery to `check_plan`/`create_build`; no sheets.
- Blocker after fixes → `{ kind: "blocked", buildable: false, problems }`; no sheets.
- Any other `sheetPack` failure (A4) → `errorResult` with `packResult.message`.
- The handler itself never throws: `registry.ts`'s existing contract ("Never throws: any failure inside becomes an error result") is kept by wrapping the provider call exactly as `create-build.ts` does.

## Testing Strategy

**Unit tests** (alongside the handler, `src/connect/tools/get-sheets.test.ts`):
- both-present / neither-present / invalid-plan input → `schema_error`.
- unknown `example_id` → `error` naming all known ids.
- `ConnectContext` with `sheets` undefined → `error`, "sheets are not available on this server".
- a plan IGOR refuses (e.g. mains voltage) → `refusal`, no sheets.
- a known example plan, success path: `fixes` equals `checkPicture(...).fixes` field-for-field; `part_versions` reasons branch correctly for both an auto-picked and a not-auto-picked part; `steps`/`wires` equal `pack.steps`/`pack.wires` field-for-field; `ai_text === pack.aiText`; `sheets.url === "/sheets/<id>"` for that example, and `sheets.url === null` with the fixed reason for `/sheets/plan`-shaped input (a plan not matching any example).
- `sheetPack` failing for a non-blocker reason (A4) → `error` with the pack's message, using a fixture built for this purpose (mirrors how other non-blocker failure fixtures are built elsewhere in the repo).
- `unverified` on the envelope equals `unverifiedForPlan(lib, plan)` on a plan with an unverified part.

**Boundary tests**: `src/connect/boundary.test.ts` is not edited (Requirement 9.6); its directory scans already cover any new file placed under `src/connect/` (`tools/get-sheets.ts`, `sheets-provider.ts`) because `sourceFiles(CONNECT_DIR)` walks the directory at test run time. `app/api/mcp/sheets-adapter.ts` is outside `src/connect`, so it is exempt from the pure-file forbidden-words scan, matching `load-library.ts`'s existing exemption; its purity requirement (9.4, "no layout, rule or sketch code of its own") is instead proven by a small unit test asserting its line count and import list contain no arithmetic beyond field copying — enforced by code review against the design above, consistent with how `create-build.ts` keeps itself thin without its own boundary scan.

**Property tests**, one fast-check file per property, 100+ iterations, in `tests/property/`, named to match the existing `c1-*.property.test.ts` style:
- `tests/property/s1-sheets-wires-in-plan.property.test.ts` — **Feature: mcp-sheets, Property 1: Wires reference real plan elements**
- `tests/property/s2-sheets-refused-or-blocked-no-sheets.property.test.ts` — **Feature: mcp-sheets, Property 2: Refused or blocked plans carry no sheets**
- `tests/property/s3-sheets-sketch-matches-page.property.test.ts` — **Feature: mcp-sheets, Property 3: Sketch text matches the page's download**
- `tests/property/s4-sheets-determinism-example-equivalence.property.test.ts` — **Feature: mcp-sheets, Property 4: Determinism and example equivalence**
- `tests/property/s5-sheets-schema-valid-output.property.test.ts` — **Feature: mcp-sheets, Property 5: Output always validates against the published schema**

Generators reuse `tests/property/arbitraries/` (`arbPlan(library)`, `arbFault(plan)`) already built for the other property suites, plus the fixed `EXAMPLES` list for S4's example-equivalence half and `arbGarbage`/`arbMutatedInput` (`tests/property/arbitraries/mcp-inputs.ts`) for S5, extended with a `get_sheets` case the same way `c1` already parametrizes over every tool in `TOOLS`. S2 generates both an `arbFault` plan expected to leave a blocker and a plan built to trip a refusal (mains voltage, LiPo), so both halves of the property are exercised, not just one. A test harness builds a small, deterministic, in-memory `SheetsProvider` for pure handler-level property tests (S1, S2, S4, S5), and a second harness runs the real `buildSheetsProvider` adapter against the real `RuleContext` for S3, where the comparison must be against the actual Page_Pipeline rather than a stand-in.
