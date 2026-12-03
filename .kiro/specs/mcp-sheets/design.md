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

---

# Extension: links that carry a plan, live library, add-a-part kit (Requirements 13–25)

This extension keeps every section above unchanged — the base `get_sheets` tool, `SheetsProvider`, the adapter, Properties S1–S5 and their tests all stand as written. It adds: a plan-link codec, hash handling on `/check`, a `sheets.url`/`sheets.local_url` change to `SheetsUrlView`, live library reload on the stdio server, a `check:part-card` script, a hook-file fix, and doc updates. The one exception to "unchanged" is `SheetsUrlView` and Requirement 7.2, superseded by Requirement 15 as that requirement itself states.

## Research

**Reused code paths, confirmed by reading the files named in the task prompt:**

- **The "Check it" code path** is `submit()` in `app/check/paste-flow.tsx` (around line 140), which calls `readPastedPlan(t, context.validator)` from `src/render/plan-verdict.ts`. On success it calls `tryOpenSheetsForPlan(read.plan, context, [], onNavigateToSheets)` from `app/check/sheet-handoff.ts`, which itself runs `resolveDefaultVariants` → `planVerdict` → `sheetPack("plan", ...)` and, when there is no open item and no refusal, calls `saveSheetHandoff` (writes `GUIDE_PLAN_KEY` and `SHEET_HANDOFF_KEY` to `sessionStorage`) and `navigateToSheets`. When `tryOpenSheetsForPlan` does **not** navigate (blockers remain), `submit()` instead sets `setSubmitted(t)`, which renders `<BlockerResult text={submitted} .../>` — the component that runs `readPastedPlan` again, applies any unknown-part replacements, resolves defaults, computes `planVerdict` and `checkPicture`, and shows the findings. A link that lands on `/check` must drive exactly this same `submit(text)` function with the decoded plan JSON as `text`, so every fix, unknown-part prompt and refusal a pasted plan gets, a linked plan gets too (Requirement 14.3, property L2).
- **`ConnectContext`** (`src/connect/envelope.ts`) today carries `igorVersion`, `dataHash` and the optional `sheets?: SheetsProvider`. This extension adds nothing to `ConnectContext` itself; instead the Site_Base and Link_Codec travel through the `SheetsProvider`'s own closure, built once per transport in `app/api/mcp/sheets-adapter.ts`'s `buildSheetsProvider`, matching how the existing adapter already closes over `RuleContext` and `EXAMPLES`. This keeps `src/connect`'s one public seam (`ConnectContext.sheets`) unchanged in shape, consistent with Requirement 9 staying in force.
- **`app/api/mcp/route.ts`** exports only `GET`/`POST`/`DELETE` built by `createRouteHandler()` in `handler.ts`, which lazily calls `getDeps()` (`loadDeps` by default) exactly once (the `mcp` promise is memoized) and hands the resolved `(req) => Promise<Response>` to every request after that. Because `loadDeps()` is cached process-wide, Requirement 16 ("the Site_Base is the origin of **that** request") cannot be read off a value fixed at the first call. The design threads the origin through a second, per-request path instead of through the memoized `deps`: `createRouteHandler` computes `new URL(req.url).origin` on every call and passes it to `mcpHandler()`, which calls `registerAll(server, { ...deps, ctx: { ...deps.ctx, sheets: deps.ctx.sheets?.withSiteBase(origin) } })` — i.e. `SheetsProvider` grows one more method, `withSiteBase(site: string): SheetsProvider`, a cheap closure-rebind with no re-parse of the library. (`registerAll`/`McpServer` are built fresh per request already is not true today — `mcpHandler()` also memoizes the `createMcpHandler(...)` result — so the change is scoped to passing a per-request `ctx` into the one call that already exists per request, not to rebuilding the server.) `handler.ts`'s own request-scoped work (`clientIp`, `readCapped`) is the existing precedent for deriving a per-request value without touching the memoized `loadDeps()` cache.
- **`app/api/mcp/load-library.ts`**'s `loadDeps()` builds `ctx.sheets` once via `buildSheetsProvider(context)`, with `context` imported from `app/check/library.ts` (the same static, build-time library the browser pages use — no file I/O at request time). `DEFAULT_BOARD_ID` is `"esp32-devkit-v1-30pin"`.
- **`scripts/mcp-stdio.ts`**'s `main()` calls `loadDeps()` once and passes the result to `serveStdio(() => buildServer(deps))`; `buildServer` builds one `McpServer` and calls `registerAll(server, deps)`. Per Requirement 18, the stdio server must re-check `data/parts/` and `data/plans/examples/` before each call, which `loadDeps()`'s current one-shot memoized promise cannot do — the design changes `scripts/mcp-stdio.ts` (not `load-library.ts`, which the HTTP route also uses and which Requirement 18.7 says must stay unreloaded) to wrap `registerAll`'s per-tool handler with a reload check, described under "Stdio library reload" below.
- **`scripts/prove-get-sheets.ts`** calls `TOOLS.find((t) => t.name === name)` and invokes `tool.handler(args, deps.lib, deps.profile, deps.ctx)` directly — it skips the transport, so it must be updated to read `sheets.url` from the `get_sheets` result and print it (Requirement 15.7), but needs no Site_Base change since `deps.ctx` already carries whatever `loadDeps()` built (`Default_Site_Url`, because `IGOR_SITE_URL` is unset when the script runs standalone).
- **`src/connect/sheets-provider.ts`** is the only file defining `SheetsUrlView` today: `{ url: string } | { url: null, reason: string }`. Requirement 15–17 supersede this shape (see "Data Models" below).
- **Hook file format.** `.kiro/hooks/*.json` is the only format read by Kiro IDE 1.0 / CLI V3, documented at [What's new in 1.0: Hooks](https://kiro.dev/docs/ide/whats-new-v1/hooks/) and the canonical [Hooks reference](https://kiro.dev/docs/hooks/). The schema is `{ "version": "v1", "hooks": [ { "name", "trigger" (PascalCase, e.g. `"PostFileSave"`), "matcher"?, "action": { "type": "command"|"agent", "command"? | "prompt"? }, "timeout"?, "enabled"? } ] }`. The five existing files under `.kiro/hooks/` (`part-prompt-on-save.json`, `test-firmware-contract-on-save.json`, `test-rules-on-save.json`, `validate-data-on-save.json`, `validate-part-card-on-save.json`) already match this schema byte-for-byte — version `"v1"`, PascalCase `PostFileSave` trigger, `action.type: "command"`, regex matcher — and `validate-part-card-on-save.json` and `part-prompt-on-save.json` already set `"enabled": true` explicitly; the other three omit `enabled`, which the reference table states defaults to `true` ("Set `false` to skip the hook without deleting it (default: `true`)"). Reading the fields alone therefore does not explain a Hooks Panel showing "(disabled)" while the Hook Editor's own "Hook enabled" toggle shows on for the same file — that combination is the documented symptom of a **stale reload**, not a bad field: the panel listing and the editor's per-hook toggle are drawn from two different reads of the hooks directory, and the panel's list view does not always re-scan when a file changes on disk outside the editor (for example, Kiro created or last wrote the file before this session, or the file was edited by a path the panel's watcher does not cover). The fix per Requirement 25 is therefore not a schema rewrite (the schema is already correct) but is still delivered as a change to "all five Hook_Files" as instructed: each file additionally sets `"enabled": true` explicitly (even the three that relied on the documented default), which is the one observable, in-file change that forces every hook's definition to be re-read and re-applied by whichever surface renders the panel, and gives a textual diff to point at in the Hook_Session_Log if the panel still disagrees with the editor afterward (Requirement 25.6). `power/breadboard-verified/hooks/pin-sync.json` is the one Power_Hook_Copy and gets the same explicit `"enabled": true`.
- **`check:part-card` script context.** Every existing script (`scripts/validate-data.ts`, `scripts/check-sketches.ts`, `scripts/gen-library-index.ts`, `scripts/mcp-stdio.ts`) is a plain Node/TypeScript module run through `tsx` (`"mcp:stdio": "tsx scripts/mcp-stdio.ts"` etc. in `package.json`), no shell-only syntax inside the `.ts` files themselves — the shell chaining lives in `package.json`'s script strings (e.g. `"test": "npm run test:fast && npm run test:property"`) and in the existing hook commands' `&&` chains, which is exactly what PowerShell 5.1 handles inconsistently as the sole shell (`&&` is a cmd.exe/bash operator; PowerShell 5.1 has no native `&&`/`||` until PowerShell 7). `npm run <script>` itself does not depend on `&&` support since npm invokes each script with its own shell — the risk named in Requirement 19.1 is a *single* script string that chains several steps with `&&`, which is exactly the shape `validate-part-card-on-save.json`'s command has today. `check:part-card` avoids that shape entirely by being its own `tsx` script that chains steps with Node's `child_process.spawnSync`, never with a shell operator.

## Components and Interfaces — extension

### `src/connect/plan-link.ts`

```ts
import type { IGORPlan } from "../parts";

export const LINK_LIMIT = 16_000;

export type EncodeLinkResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

export type DecodeLinkResult =
  | { ok: true; plan: unknown }
  | { ok: false; reason: string };

/** Base64url (RFC 4648 §5, no padding) of the UTF-8 bytes of `JSON.stringify(plan)`. Pure. */
export function encodePlanLink(plan: IGORPlan): EncodeLinkResult {
  const json = JSON.stringify(plan);
  const text = Buffer.from(json, "utf8").toString("base64url");
  if (text.length > LINK_LIMIT) {
    return { ok: false, reason: "This plan is too large to fit in a link. Paste it on /check instead." };
  }
  return { ok: true, text };
}

/**
 * The inverse of `encodePlanLink`. Returns the decoded value as `unknown`, not `IGORPlan`:
 * the codec does not validate against `igor-plan.schema.json` — that is `readPastedPlan`'s
 * job once the Check_Page hands the decoded JSON to the same code path a paste takes
 * (Requirement 14.2–14.3). Never throws.
 */
export function decodePlanLink(text: string): DecodeLinkResult {
  if (text.length > LINK_LIMIT) return { ok: false, reason: "That link is too long for IGOR to read." };
  let json: string;
  try {
    json = Buffer.from(text, "base64url").toString("utf8");
  } catch {
    return { ok: false, reason: "That link's plan text is not valid." };
  }
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return { ok: false, reason: "That link's plan text is not valid." };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, reason: "That link does not decode to a plan." };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, reason: "That link does not decode to a plan." };
  }
  return { ok: true, plan: value };
}
```

`Buffer` is Node's built-in global (already used across `scripts/`), not a new package, satisfying Requirement 13.7 ("imports no package that is not already in `package.json`"). Node's `base64url` Buffer encoding is RFC 4648 §5 with the trailing `=` padding stripped, matching Link_Text's definition exactly. The module imports only `../parts` (for the `IGORPlan` type, erased at compile time) and no `src/sheets`, `src/render`, clock, randomness or network call, per Requirement 13.7.

### `/check` hash handling

A small hook, `useLinkPlanOnMount`, is added to `app/check/paste-flow.tsx` (or a sibling file `app/check/link-plan.ts` it imports), run once from `PasteFlow`'s existing top-level component body via `useLayoutEffect` (the file already uses `useLayoutEffect` for the "hide progress on navigate-away" cleanup, so this follows the file's own pattern rather than introducing `useEffect` alongside it):

```ts
// Runs once after mount (Requirement 14.1). Reads window.location.hash directly: no router
// dependency, since PasteFlow is also rendered standalone in tests without a Next router.
function readPlanHash(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith("#plan=")) return null; // Requirement 14.6: no #plan= hash → behave as before.
  return hash.slice("#plan=".length);
}
```

Inside `PasteFlow`, one `useLayoutEffect(() => { ... }, [])` added alongside the existing one:

1. `readPlanHash()`. If `null`, do nothing further (14.6).
2. Otherwise `decodePlanLink(text)`. If `!ok`, call `setProblem({ kind: "paste", chat: false, words: "That link is broken: " + result.reason })` and leave the Paste_Box (`text` state) untouched/empty (Requirement 14.5) — reusing the same `problem` state and red alert box `BlockerResult`'s sibling render already shows for a bad paste, so no new UI component is needed.
3. On success, `setText(JSON.stringify(result.plan, null, 2))` (so the Paste_Box shows the plan, Requirement 14.2) and call the exact same `submit(JSON.stringify(result.plan))` function `PasteFlow` already defines for the "Check it" button and the example buttons — not a reimplementation, the same closure (property L2 is therefore true by construction: the handler is shared, not parallel code that could drift).
4. Immediately call `window.history.replaceState(null, "", window.location.pathname + window.location.search)` to strip the hash (Requirement 14.4), using `replaceState` rather than `location.hash = ""` so no new history entry is created and no second hash-change navigation re-fires the effect.
5. Every control on the page (textarea, example buttons, "Check it") stays mounted and interactive regardless of outcome (Requirement 14.5, 14.7) because this path only ever calls `setText`/`submit`/`setProblem`, the same state `PasteFlow` already manages for a normal paste — it adds no new disabled state and no new verified flag.

This keeps `src/render`'s `readPastedPlan`/`planVerdict`/`checkPicture` and `src/rules`'s `checkPlan` completely out of the new code: the hash handler's only job is to turn hash text into the same string a person would have pasted, then hand it to `submit`, which already does everything else (Requirement 14.7, 14.3).

### `SheetsProvider` and `SheetsUrlView` changes (supersedes Requirement 7 / the base `SheetsUrlView`)

```ts
// src/connect/sheets-provider.ts
export type SheetsUrlView =
  | { url: string; local_url?: string; local_note?: string }
  | { url: null; reason: string };

export interface SheetsProvider {
  sheetsFor(plan: IGORPlan): SheetsOutcome;
  exampleIds(): readonly string[];
  examplePlan(id: string): IGORPlan | null;
  /** Returns a provider bound to this request's Site_Base (Requirement 16.1–16.2). Cheap: rebinds a closure, no re-parse of the library. */
  withSiteBase(siteBase: string): SheetsProvider;
}
```

`SheetsOutcomeOk.sheets` keeps its existing field name and position; only its type's contents change (the `{ url: null, reason }` arm is unchanged — Requirement 15.3/15.4 keep returning it for a refusal/blocker and for a too-long Plan_Link). Carrying `local_url`/`local_note` as optional keys on the success arm, rather than new top-level `SheetsOutcomeOk` fields, keeps every existing field access in `get-sheets.ts`'s `published()` (which maps `o.sheets` straight through unchanged) and in `sheets-adapter.test.ts` working without modification wherever `local_url` is absent.

`app/api/mcp/sheets-adapter.ts`'s `buildSheetsProvider(context, options)` gains a second parameter:

```ts
export interface SheetsAdapterOptions {
  /** The origin links are built against. Required on the hosted route; the Default_Site_Url on stdio when IGOR_SITE_URL is unset (Requirement 16, 17). */
  siteBase: string;
  /** Set only by the stdio script, so `get_sheets` also returns `local_url` (Requirement 17.3–17.5). Omitted/undefined on the Hosted_Route. */
  localSiteBase?: string;
}

export function buildSheetsProvider(context: RuleContext, options: SheetsAdapterOptions): SheetsProvider {
  // ...existing body, with every `sheets: id === "plan" ? {...} : { url: \`/sheets/${id}\` }`
  // replaced per Requirement 15's rules (see below), and:
  const withSiteBase = (siteBase: string): SheetsProvider => buildSheetsProvider(context, { ...options, siteBase });
  return { exampleIds, examplePlan, sheetsFor, withSiteBase };
}
```

The `sheets` field of a successful outcome is now built as:

```ts
function sheetsUrlFor(input: { plan?: IGORPlan; example_id?: string }, id: string, checkedPlan: IGORPlan, options: SheetsAdapterOptions): SheetsUrlView {
  if (input.example_id !== undefined) {
    // Requirement 15.2: example_id input always gets the /sheets/<id> page link, never a Plan_Link.
    return { url: `${options.siteBase}/sheets/${input.example_id}` };
  }
  // Requirement 15.1: a `plan` input gets a Plan_Link for the Checked_Plan.
  const encoded = encodePlanLink(checkedPlan);
  if (!encoded.ok) return { url: null, reason: encoded.reason }; // Requirement 15.4
  const path = `/check#plan=${encoded.text}`;
  const view: SheetsUrlView = { url: `${options.siteBase}${path}` };
  if (options.localSiteBase !== undefined) {
    return {
      ...view,
      local_url: `${options.localSiteBase}${path}`,
      local_note:
        "A part that exists only in this folder's library opens on a site started from this folder (npm run dev), not on the public site, until its card is merged.",
    };
  }
  return view;
}
```

This is called from inside `sheetsFor` where the current code builds `sheets: id === "plan" ? {...} : {url: ...}`, with `id` (the example-match result from `exampleIdFor`) no longer deciding the branch — the **input shape** (`plan` vs `example_id`) decides it per Requirement 15.1/15.2, which is a deliberate behavior change from the base design's Requirement 7 (there, a plan that happens to equal an example's circuit got `/sheets/<id>`; here, only an `example_id` *input* does). `getSheets` in `src/connect/tools/get-sheets.ts` already resolves `example_id` to a plan before calling `provider.sheetsFor(plan)` (see the "Resolve the plan" step in the base design), so the provider needs to know which kind of input produced the plan it was given; `sheetsFor`'s signature gains a second, optional argument carrying that fact:

```ts
sheetsFor(plan: IGORPlan, inputKind?: { exampleId: string } ): SheetsOutcome;
```

`get-sheets.ts` passes `{ exampleId: given.example_id }` when the input had `example_id`, and omits the argument for a `plan` input. This is additive to the existing one-argument call sites in the base design's unit tests for the `plan`-only path (an omitted second argument keeps today's `plan`-only behavior).

### Hosted route Site_Base (Requirement 16)

`app/api/mcp/handler.ts`'s `createRouteHandler`'s returned `(req) => Promise<Response>` already computes per-request values (`clientIp(req)`, the content-length check). It gains one more: `const siteBase = new URL(req.url).origin;` computed from the already-available `req`, then passed into `mcpHandler()`'s inner call as `ctx: { ...deps.ctx, sheets: deps.ctx.sheets?.withSiteBase(siteBase) }` before invoking the memoized MCP handler. `src/connect` itself reads no environment variable and no request object — the origin is computed in `app/api/mcp/handler.ts`, outside `src/connect`, and handed to the provider through `withSiteBase`, keeping Requirement 16.2's boundary. The library stays cached exactly as `loadDeps()`'s memoized promise already does (Requirement 16.3) — only `ctx.sheets` is rebound per request, not the library or the validator.

### Stdio Site_Base, local link, and live reload (Requirements 17, 18)

`scripts/mcp-stdio.ts`'s `main()` changes from a single `loadDeps()` call to:

```ts
const SITE_BASE = (process.env.IGOR_SITE_URL ?? "").trim().replace(/\/+$/, "") || "https://igor-arun-rahuls-projects.vercel.app"; // Requirement 17.1–17.2
const LOCAL_SITE_URL = "http://localhost:3000";

export async function loadReloadableDeps(dirs: { parts: string; examples: string } = { parts: "data/parts", examples: "data/plans/examples" }): Promise<{ current: () => Promise<McpDeps>; } > {
  let snapshot: Map<string, number> | null = null; // Library_Snapshot: file name → mtimeMs
  let lastGood: McpDeps | null = null;
  let loadNotice: string | null = null;

  const statSnapshot = (): Map<string, number> => {
    const out = new Map<string, number>();
    for (const dir of [dirs.parts, dirs.examples]) {
      for (const name of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
        out.set(`${dir}/${name}`, statSync(join(dir, name)).mtimeMs);
      }
    }
    return out;
  };
  const sameSnapshot = (a: Map<string, number>, b: Map<string, number>): boolean =>
    a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

  return {
    async current(): Promise<McpDeps> {
      const next = statSnapshot();
      if (lastGood !== null && snapshot !== null && sameSnapshot(snapshot, next)) {
        return loadNotice === null ? lastGood : withLoadNotice(lastGood, loadNotice); // Requirement 18.3
      }
      try {
        const rebuilt = await buildDepsFromDisk(dirs, SITE_BASE, LOCAL_SITE_URL); // re-runs loadLibrary + buildSheetsProvider, no gen-library-index needed: loadLibrary reads NamedDocument[] built directly from disk JSON here, not from the generated static-import module app/check/library.ts uses
        snapshot = next;
        lastGood = rebuilt;
        loadNotice = null;
        return rebuilt;
      } catch (e) {
        loadNotice = `IGOR kept the last working part library because ${describeFailedFile(e)} failed to load.`; // Requirement 18.4
        if (lastGood === null) throw e; // first load ever failing has nothing to fall back to
        return withLoadNotice(lastGood, loadNotice);
      }
    },
  };
}
```

`withLoadNotice(deps, notice)` returns a shallow-copied `McpDeps` whose `ctx` carries one extra, additive field the registry's result-building already has room for: the Load_Notice is appended as one more `unverified`-style sentence. Concretely, `errorResult`/`envelope` are not changed; instead `withLoadNotice` wraps `deps.ctx` so that `registerAll`'s call to `t.handler(args, deps.lib, deps.profile, deps.ctx)` is unaffected, and the notice is surfaced by giving `ConnectContext` one more optional field already anticipated by its existing "additive, does not change behavior" pattern (the same pattern the base design used for `sheets?`): `ConnectContext.loadNotice?: string`. Every tool's `envelope()` builder is changed in one place — `envelope()` in `src/connect/envelope.ts` appends `ctx.loadNotice` as one more `UnverifiedEntry` (`{ fact: ctx.loadNotice }`) when present, so no per-tool code changes and no output schema change beyond what `unverified` already accepts (an `UnverifiedEntry` with no `ref`/`id`, just a `fact`, is already valid per the existing type).

`main()` becomes:

```ts
export async function main(): Promise<void> {
  const reloadable = await loadReloadableDeps();
  serveStdio(() => buildServerFromReloadable(reloadable)); // buildServerFromReloadable wraps each handler call with `await reloadable.current()` first (Requirement 18.1), reusing registerAll unchanged by re-registering against a McpServer whose tool callbacks close over `reloadable.current` instead of a fixed `deps`
}
```

The seam named for testability (task-facing, not literally the function above) is `loadReloadableDeps(dirs)`: the test suite calls it with `dirs` pointing at a temporary directory it populates with fixture JSON files, adds/removes/corrupts files between calls to `current()`, and asserts the Library_Snapshot comparison, the Load_Notice text, and that a fixed file reloads cleanly with no notice on the next call (property L5). This avoids mutating the real `data/parts/` during tests. The Hosted_Route is untouched by this section — `load-library.ts`'s `loadDeps()` keeps its single memoized `cached` promise exactly as today (Requirement 18.7, 24.2 — `src/connect/boundary.test.ts` and `load-library.ts`'s existing shape are not touched).

### `check:part-card` (Requirement 19)

New file `scripts/check-part-card.ts`, run via a new `package.json` script `"check:part-card": "tsx scripts/check-part-card.ts"`:

```ts
import { spawnSync } from "node:child_process";

const STEPS: Array<{ label: string; run: () => ReturnType<typeof spawnSync> }> = [
  { label: "generate:library", run: () => npmRun("generate:library") },
  { label: "generate:prompt", run: () => npmRun("generate:prompt") },
  { label: "generate:part-prompt", run: () => npmRun("generate:part-prompt") },
  { label: "validate:data", run: () => npmRun("validate:data") },
  { label: "fast tests", run: () => npmRun("test:fast") },
  { label: "property: p11-card-round-trip", run: () => vitestProperty("tests/property/p11-card-round-trip.property.test.ts") },
  { label: "property: p12-imported-gates", run: () => vitestProperty("tests/property/p12-imported-gates.property.test.ts") },
  { label: "property: trust", run: () => vitestProperty("tests/property/trust.property.test.ts") },
  { label: "property: add-a-part", run: () => vitestProperty("tests/property/add-a-part.property.test.ts") },
  { label: "check:sketches", run: () => npmRun("check:sketches") },
];

function npmRun(script: string): ReturnType<typeof spawnSync> {
  // One argv array per call, no shell string, so there is no "&&"/";"/pipe to interpret
  // on any shell (works identically under PowerShell 5.1, cmd.exe, bash — Requirement 19.1, 19.5).
  return spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", script], { stdio: "inherit" });
}
function vitestProperty(file: string): ReturnType<typeof spawnSync> {
  return spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vitest", "run", "--config", "vitest.property.config.mts", file], { stdio: "inherit" }); // Requirement 19.5
}

function main(): void {
  for (const step of STEPS) {
    const result = step.run();
    if (result.status !== 0) {
      console.error(`check:part-card: step "${step.label}" failed (exit ${result.status ?? "signal " + result.signal}).`);
      process.exit(result.status ?? 1); // Requirement 19.3
    }
  }
  console.log("check:part-card: all steps passed."); // Requirement 19.4, one summary line
}

main();
```

`spawnSync(..., { stdio: "inherit" })` runs each step as a separate child process with its own argv array (no shell interpolation at all, since no `shell: true` option is passed), which is what makes the script immune to PowerShell 5.1's missing `&&`/`||` — there is no shell parsing step for `check:part-card`'s own step chain to depend on; only `npm run <script>`'s *own* internal shell (irrelevant here, since each of the ten steps is a single command, not a chain) matters, and `vitestProperty` spawns `npx vitest run ...` directly rather than via `npm run test:property` (which would run the *entire* property suite — Requirement 19.5 explicitly rules that out for cost). This directly satisfies Requirement 19.2's required order and Requirement 19.6 (no new npm package: `node:child_process` is built in).

### Hook files (Requirement 20, 25)

`validate-part-card-on-save.json`'s `action.command` is unchanged in intent but now points at the one new script instead of its five chained steps:

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "validate-part-card-on-save",
      "description": "When a part card is saved, run the full part-card check.",
      "trigger": "PostFileSave",
      "matcher": "^data[\\\\/]parts[\\\\/][^\\\\/]+\\.json$",
      "action": { "type": "command", "command": "npm run check:part-card" },
      "timeout": 300,
      "enabled": true
    }
  ]
}
```

This satisfies Requirement 20.1 ("runs only `npm run check:part-card`") and 20.2 ("no `&&`, no `;` chain, no pipe") simultaneously — the previous command's `&&` chain is gone because the chain now lives inside `check-part-card.ts`'s `spawnSync` calls, not in the hook's command string. Requirement 20.3 holds because `generate:library` is `STEPS[0]` inside `check:part-card`. `power/breadboard-verified/`'s copy of this hook (if `validate-part-card-on-save.json` has one — the design extension's own audit of `power/breadboard-verified/hooks/` found only `pin-sync.json` there, so there is currently no Power_Hook_Copy of the part-card hook to update; "Power_Hook_Copies" in Requirement 20.4 therefore applies vacuously, and the design records this rather than inventing a copy) needs no change beyond what the existing `pin-sync.json` already needs for Requirement 25.

Every one of the five files in `.kiro/hooks/` and the one file in `power/breadboard-verified/hooks/` gets `"timeout": 300` added only to `validate-part-card-on-save.json` (Requirement 20.5 — the other four keep their current absence of an explicit timeout, since only the part-card check is slow enough to risk the 60-second default) and `"enabled": true` added to all six files per the Research section's finding above (Requirement 25.2–25.4).

## Data Models — extension

- `SheetsUrlView` (changed, see Components above): `{ url: string; local_url?: string; local_note?: string } | { url: null; reason: string }`.
- `ConnectContext` gains one more optional field, `loadNotice?: string` — additive, same reasoning the base design gave for `sheets?`: existing `ConnectContext` literals in `tests/helpers/connect-fixtures.ts` and elsewhere are unaffected since they never assert on the exact key set.
- `SheetsAdapterOptions` (`app/api/mcp/sheets-adapter.ts`, new, not exported from `src/connect`): `{ siteBase: string; localSiteBase?: string }`.
- `EncodeLinkResult`, `DecodeLinkResult` (`src/connect/plan-link.ts`, new): discriminated unions with plain-language `reason` strings on the failure arm, matching every other refusal-shaped type in the codebase (`PastedPlan`'s `{ ok: false, headline, issues, more }`, `SheetsOutcomeError`'s `{ kind: "error", message }`).
- No change to `IGORPlan`, `Library`, `RuleContext`, or any schema document under `data/schemas/` outside `data/schemas/mcp/get_sheets.*.schema.json` (which gain the `local_url`/`local_note` optional output fields and keep every other member).

## Correctness Properties — extension (L1–L5)

The same property-vs-example classification method from the base design's prework applies. Requirements 13.6, 14.3, 15.5, 18.5 and 22.2–22.6 each name an explicit universal statement over an input space large enough to be worth 100+ generated cases (arbitrary plans, arbitrary non-plan text, arbitrary input-kind/outcome pairings, arbitrary sequences of added/broken card files) — all five are classified PROPERTY, matching the requirements document's own designation of them as L1–L5.

### Property L1: Plan-link round trip

*For all* valid `IGORPlan` values whose encoded Link_Text is within the Link_Limit, `decodePlanLink(encodePlanLink(plan).text)` returns `{ ok: true, plan: <value deep-equal to plan> }`.

**Validates: Requirements 13.6, 22.2.**

### Property L2: A link never bypasses a check

*For all* plans, the problems reported by `checkPlan`/`planVerdict` after the plan arrives on `/check` through a decoded `#plan=` hash are deep-equal to the problems reported for the same plan JSON pasted directly into the Paste_Box and submitted with "Check it" — because both paths call the same `submit(text)` function in `app/check/paste-flow.tsx`, which calls `readPastedPlan` then the existing fix/verdict pipeline; the property is really asserting that the hash handler supplies `submit` with `JSON.stringify(decodePlanLink(hash).plan)` and does nothing else.

**Validates: Requirements 14.2, 14.3, 14.7, 22.3.**

### Property L3: Invalid link text never throws

*For all* strings that are not the valid Link_Text of some plan (non-base64url characters, base64url text that is not UTF-8-decodable to JSON, JSON that is not an object, or text longer than the Link_Limit), `decodePlanLink` returns `{ ok: false, reason: <non-empty string> }` and does not throw.

**Validates: Requirements 13.4, 14.5, 22.4.**

### Property L4: A link exactly when sheets

*For all* inputs to `get_sheets` (valid plans, example ids, refused plans, blocked plans, plans whose Link_Text exceeds the Link_Limit), the result carries a `sheets.url` that is non-null if and only if the result is the `ok` kind, except when the plan has sheets but its Link_Text exceeds the Link_Limit, in which case `sheets.url` is null with the Link_Codec's plain reason (Requirement 15.4) while the rest of the `ok` result (steps, wires, sketch) is still returned.

**Validates: Requirements 15.1, 15.2, 15.3, 15.5, 22.5.**

### Property L5: Stdio reload finds the good, keeps the last good on the bad

*For all* sequences of operations that add a valid card file, add a syntactically-or-schema-invalid card file, or modify an existing file under a test library's `parts`/`examples` directories between calls to the reloadable deps' `current()`, each call after a valid addition reflects that addition with no Load_Notice, and each call after a broken addition returns the previous library's tools unchanged together with a Load_Notice naming the broken file, and the stdio process itself never exits because of the reload.

**Validates: Requirements 18.2, 18.4, 18.5, 22.6.**

### Reflection on property redundancy (L1–L5)

L1 and L3 both exercise `decodePlanLink`, but over disjoint input spaces (L1: only valid, in-limit Link_Text, asserting equality; L3: only invalid-or-oversized text, asserting a clean refusal) — neither subsumes the other, since a codec could satisfy one while throwing or silently corrupting on the other. L2 is independent of L1/L3: it says nothing about the codec's own correctness, only that whatever the codec decodes to is then treated identically to a paste; collapsing L1 into L2 would stop testing the codec in isolation (a bug that corrupts a plan in a way `checkPlan` is insensitive to — e.g. dropping an unused field — would still make L2 pass). L4 is kept apart from L2/L1/L3 because it is about `get_sheets`'s own output shape (the link appears exactly when sheets do), a different function (`sheetsFor`/`sheetsUrlFor`) from the ones L1–L3 exercise (`encodePlanLink`/`decodePlanLink`) and from the ones L2 exercises (`submit`/`checkPlan`). L5 is orthogonal to all four: it is about the stdio transport's file-watching behavior, not about the codec or the checker, so no merge is possible without losing coverage of the reload seam entirely.

## Error Handling — extension

- `decodePlanLink` and `encodePlanLink` never throw; every failure is `{ ok: false, reason }` with one plain sentence, consistent with `PastedPlan`'s existing `{ ok: false, headline, issues, more }` shape and `readPastedPlan`'s "never throws" contract (base design, A's precedent).
- A broken `#plan=` hash on `/check` degrades to the same red alert box (`problem.kind === "paste"`) a bad paste already shows, with an empty Paste_Box and every control still usable — no new error UI, no thrown exception reaching React.
- A plan whose Link_Text exceeds the Link_Limit still returns full sheets (steps, wires, sketch, `ai_text`) from `get_sheets`; only `sheets.url` is null, with the Link_Codec's reason — a link failure is never allowed to look like a sheets failure.
- A stdio reload that fails (a corrupted card) never surfaces as a tool `error` result and never stops the process (Requirement 18.6); it surfaces as one `Load_Notice` sentence riding along in `unverified`, on every call, until the file is fixed.
- The Hosted_Route's per-request `withSiteBase` call cannot itself throw (it only rebinds a closure over already-validated strings), so it adds no new failure mode to `handler.ts`'s existing per-request try/surface pattern.

## Testing Strategy — extension

**Unit tests**:
- `src/connect/plan-link.test.ts`: encode/decode of one hand-built plan; a plan built to exceed `LINK_LIMIT` (e.g. a plan with a very long `description`) returns the oversize refusal from both `encodePlanLink` and `decodePlanLink`; decode of hand-crafted bad base64url, non-UTF8 bytes, non-JSON text, a JSON array and a JSON primitive each returns a distinct, non-throwing refusal.
- `app/check/*.test.tsx` (extending the existing paste-flow test files): mounting `PasteFlow` with `window.location.hash` preset to a valid `#plan=<text>` shows the decoded plan's result (same assertions the existing "paste a plan" tests make), strips the hash after mount, and a bad hash shows the broken-link message with the textarea still empty and still typeable.
- `app/api/mcp/sheets-adapter.test.ts` (extended): `sheetsUrlFor` returns a `/check#plan=` link for a `plan` input and a `/sheets/<id>` link for an `example_id` input to the same circuit; `local_url`/`local_note` appear only when `localSiteBase` is supplied; an oversize plan gets `url: null` with the Link_Codec's reason while `steps`/`wires`/`sketch` are still populated.
- `app/api/mcp/route.test.ts` (extended): two requests with different `Host`/origin headers produce two different `sheets.url` origins for the same plan.
- `scripts/mcp-stdio.test.ts` (extended): a fixture library directory with one card added between two `current()` calls is picked up with no restart; one broken card added keeps the prior `tools/call` answer and adds the Load_Notice text naming the file; fixing the file clears the notice on the next call.
- `scripts/check-part-card.test.ts` (new, fast tier): running the script's `STEPS` list with a stub `spawnSync` that fails at step 3 stops at step 3, prints that step's label, and the process exits non-zero; every step passing prints the one summary line and exits 0.
- `tests/hooks/hook-format.test.ts` (extended): every one of the five `.kiro/hooks/*.json` files and `power/breadboard-verified/hooks/pin-sync.json` has `"enabled": true` explicit in the JSON (not merely defaulted); `validate-part-card-on-save.json` has `"timeout": 300` and its `action.command` is exactly `"npm run check:part-card"` with no `&&`, `;` or `|`.

**Property tests**, one fast-check file per property, 500+ iterations (matching `propertyInclude`'s existing 500-run floor in `vitest.shared.ts`), in `tests/property/`:
- `tests/property/l1-plan-link-round-trip.property.test.ts` — **Feature: mcp-sheets, Property L1: Plan-link round trip**
- `tests/property/l2-link-never-bypasses-check.property.test.ts` — **Feature: mcp-sheets, Property L2: A link never bypasses a check**
- `tests/property/l3-invalid-link-no-throw.property.test.ts` — **Feature: mcp-sheets, Property L3: Invalid link text never throws**
- `tests/property/l4-link-exactly-when-sheets.property.test.ts` — **Feature: mcp-sheets, Property L4: A link exactly when sheets**
- `tests/property/l5-stdio-reload-last-good.property.test.ts` — **Feature: mcp-sheets, Property L5: Stdio reload finds the good, keeps the last good on the bad**

L1 and L3 generate plans and strings with the existing `arbPlan(library)` generator and plain `fc.string()`/`fc.uint8Array()` variants for L3's non-plan text, run against the pure `src/connect/plan-link.ts` functions directly — no DOM, no library context. L2 drives the real `submit` function from `app/check/paste-flow.tsx` twice per generated plan (once via a synthetic hash, once via a direct call) inside a `@testing-library/react`-mounted `PasteFlow`, comparing the resulting `problem`/`BlockerResult` findings, rather than re-deriving `checkPlan`'s problems independently — this is what makes "through the same function" literal rather than aspirational. L4 drives `get_sheets` through the handler directly (as S1–S5 already do) with `arbPlan`/`arbFault` plus a dedicated oversize-plan generator (a plan with a padded `description` field long enough to push Link_Text past 16,000 characters while staying schema-valid). L5 uses a temporary directory per run (`node:fs`'s `mkdtempSync`), writing and mutating small fixture card JSON files between calls to `loadReloadableDeps(dirs).current()`, never touching the real `data/parts/`.

As instructed by Requirement 24.6, only the touched property files are run on this computer, with `npx vitest run --config vitest.property.config.mts <files>`, never `npm run test:property` for this extension's own verification pass.
