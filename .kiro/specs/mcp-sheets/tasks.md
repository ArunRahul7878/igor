# Implementation Plan: mcp-sheets

## Overview

Add the ninth MCP tool, `get_sheets`, in six task groups. Language is TypeScript, as in the design. The handler stays in `src/connect` and reaches the sheets pipeline only through a `SheetsProvider`. The adapter in `app/api/mcp/` is the only code that imports `src/sheets` and `src/render`.

Rules for every group:

- Work on branch `kiro-work`. Never push to `main`. Check with `git branch --show-current` before the first commit.
- Each group ends with a gate sub-task and a commit sub-task. The gate is `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. Do not commit until all five pass.
- Commit message form is `type(connect): what [spec mcp-sheets task n] [kiro]`. The message ends with `[kiro]`. Push with `git push origin HEAD:ai-route`.
- Property tests are required tasks. If a property fails, the code is wrong, not the test. Do not weaken the property or the generator. Save the shrunk counterexample to `tests/fixtures/counterexamples/` and note it for the log entry in group 6.
- Do not edit `src/connect/boundary.test.ts`, `src/rules`, `src/planner`, `src/sheets`, `src/render` or `src/bridge`.
- Add no npm package, no API key and no model name.

## Tasks

- [x] 1. Types, schemas, schema docs and provider interface
  - [x] 1.1 Add the provider types and extend `ConnectContext`
    - Create `src/connect/sheets-provider.ts` with the types from the design: `SheetsPartVersion`, `SheetsFix`, `SheetsStepView`, `SheetsWireView`, `SheetsSketchView`, `SheetsUrlView`, `SheetsOutcome` (ok, blocked, error) and `SheetsProvider` with `sheetsFor`, `exampleIds` and `examplePlan`.
    - Types only, no logic. Import only from `src/parts` and `src/rules`.
    - Add the optional field `sheets?: SheetsProvider` to `ConnectContext` in `src/connect/envelope.ts`.
    - Export the new types from the `src/connect` index if the other tool types are exported there.
    - _Requirements: 9.1, 9.2, 9.3_
  - [x] 1.2 Write the two MCP schemas
    - Create `data/schemas/mcp/get_sheets.input.schema.json` (JSON Schema 2020-12): `oneOf` exactly one of `plan` (`$ref` to `igor-plan.schema.json`) or `example_id` (string), `additionalProperties: false`.
    - Create `data/schemas/mcp/get_sheets.output.schema.json`: the envelope with `result` as `oneOf` schema_error, error, refusal, blocked (`buildable: false`, `problems`) and ok (`verdict`, `strip_line`, `fixes`, `part_versions`, `steps`, `wires` with `jumper` enum `F-M`, `F-F`, `M-M`, `solder`, `ai_text`, `sketch`, `sheets`). Use `snake_case` field names, like the other tools.
    - Follow the layout of an existing pair, for example the `create_build` schemas.
    - _Requirements: 1.1, 1.2, 8.5, 10.1_
  - [x] 1.3 List `get_sheets` in `src/connect/schema-docs.ts`
    - Add it to `ToolName`, `TOOL_NAMES`, `MCP_SCHEMAS` and `BY_TOOL`, reading the two new schema files.
    - If an existing test cross-checks these lists against the registry and fails before group 3, do not edit that test. Move only the `TOOL_NAMES` and `BY_TOOL` lines into task 3.3 and say so in the commit body.
    - _Requirements: 10.2_
  - [x] 1.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
    - _Requirements: 10.4_
  - [x] 1.5 Commit and push
    - `git add` the files from this group by name.
    - `git commit -m "feat(connect): add sheets provider types and get_sheets schemas [spec mcp-sheets task 1] [kiro]"`
    - `git push origin HEAD:ai-route`

- [x] 2. Sheets adapter wired into `load-library.ts`
  - [x] 2.1 Write `app/api/mcp/sheets-adapter.ts`
    - Export `buildSheetsProvider(context: RuleContext): SheetsProvider`.
    - `sheetsFor` runs the Page_Pipeline as `app/sheets/sheets-page.tsx` does: `resolveDefaultVariants`, `planVerdict`, its `.plan`, `checkPicture`, `sheetStripLine`, `exampleIdOf`, `sheetPack`. Read the page and the real signatures first and match them. The design's code is a sketch.
    - Map `sheetPack` output field for field into the provider types. Use the part-version reason rules from requirement 4.2 and 4.3.
    - Set `sheets` to `/sheets/<id>` for an example plan, else `url: null` with the reason that no link can carry a plan, pointing to `/check` and "Get the wiring sheets".
    - Return `blocked` with the remaining `blocker` problems when `sheetPack` fails and a blocker exists, else `error` with the pack's message.
    - `exampleIds` and `examplePlan` read `EXAMPLES` from `app/check/examples`.
    - No layout, rule or sketch code in this file.
    - _Requirements: 3.1, 3.2, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 7.1, 7.2, 9.4, 2.2, 2.3_
  - [x] 2.2 Wire the provider in `app/api/mcp/load-library.ts`
    - Build the provider once in `loadDeps()` and set it on `ctx.sheets`.
    - Confirm `app/api/mcp/route.ts` and `scripts/mcp-stdio.ts` both get it through `loadDeps()` with no other change.
    - _Requirements: 9.5_
  - [x] 2.3 Write adapter unit tests
    - Create `app/api/mcp/sheets-adapter.test.ts` against the real library.
    - Cover: an example plan gives `ok` with a `/sheets/<id>` URL; a changed plan gives `url: null` with the reason; part-version reasons for an auto-picked and a not-auto-picked part; `steps`, `wires` and `aiText` equal the `sheetPack` output field for field; the sketch fields for ok and not-ok sketches.
    - _Requirements: 4.2, 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 7.1, 7.2_
  - [x] 2.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [x] 2.5 Commit and push
    - `git commit -m "feat(connect): add sheets adapter and wire it into loadDeps [spec mcp-sheets task 2] [kiro]"`
    - `git push origin HEAD:ai-route`

- [x] 3. Handler, registry and tool-count tests
  - [x] 3.1 Write the handler `src/connect/tools/get-sheets.ts`
    - Export `getSheets(input, lib, profile, ctx)` with the steps from the design: validate input; resolve `example_id` through `ctx.sheets.exampleIds()` and `examplePlan()`; error naming every known id for an unknown id; error "sheets are not available on this server" when `ctx.sheets` is missing; refusal check with `checkPlan`, `refusalsOf`, `refusalFrom` as `create_build` does; then `sheetsFor`.
    - Map `blocked` to `{ kind: "blocked", buildable: false, problems }` and `error` to an Error_Result. Map `ok` to the published `snake_case` shape. Wrap in the envelope with `unverifiedForPlan`.
    - Never throw: wrap the provider call as `create-build.ts` does. Set no verified flag.
    - Import only `src/connect`, `src/parts`, `src/rules`, `src/planner`, `data/schemas`.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 8.2, 8.3, 8.4, 9.1, 9.2, 9.3, 9.6_
  - [x] 3.2 Write handler unit tests
    - Create `src/connect/tools/get-sheets.test.ts` with the cases from the design's testing strategy: both or neither input and an invalid plan give `schema_error`; unknown `example_id` names all ids; no provider gives the error; a mains-voltage plan gives a refusal with no sheets; success path field checks; non-blocker `sheetPack` failure gives an error with the pack's message; `unverified` equals `unverifiedForPlan` for a plan with an unverified part.
    - Use a small in-memory `SheetsProvider` for the error and blocked cases and the real adapter for the success path.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 3.1, 3.2, 7.1, 7.2, 8.4, 9.3_
  - [x] 3.3 Register the tool
    - Add the `get_sheets` entry to `src/connect/registry.ts` with the two schemas.
    - Apply the moved lines from 1.3 if any.
    - _Requirements: 10.1, 10.2_
  - [x] 3.4 Update tool-count tests
    - Run `grep -rn "toHaveLength(8)\|8 tools\|eight" src tests app scripts` and read each hit. Change every test that counts the tools from 8 to 9 and add `get_sheets` to every expected list of names.
    - Make sure the `tests/helpers/connect-fixtures.ts` fixtures and the `c1` to `c3` property tests still pass without weakening them.
    - _Requirements: 10.3_
  - [x] 3.5 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. `src/connect/boundary.test.ts` must pass unedited.
    - _Requirements: 9.6_
  - [x] 3.6 Commit and push
    - `git commit -m "feat(connect): add get_sheets tool and register it [spec mcp-sheets task 3] [kiro]"`
    - `git push origin HEAD:ai-route`

- [x] 4. Property tests S1 to S5
  - [x] 4.1 Write property test S1
    - Create `tests/property/s1-sheets-wires-in-plan.property.test.ts`.
    - **Property 1: Wires reference real plan elements (S1)**
    - Oracle: a plain walk over the Checked_Plan's parts, pins and board pins. Do not reuse the adapter to build the oracle.
    - **Validates: Requirements 5.4**
    - _Requirements: 5.4_
  - [x] 4.2 Write property test S2
    - Create `tests/property/s2-sheets-refused-or-blocked-no-sheets.property.test.ts`.
    - **Property 2: Refused or blocked plans carry no sheets (S2)**
    - Generate both halves: `arbFault` plans that leave a blocker, and plans that trip a refusal (mains voltage, bare LiPo). Assert no `steps`, `wires`, `sketch` or `sheets` key in the result.
    - **Validates: Requirements 2.1, 2.2, 6.4**
    - _Requirements: 2.1, 2.2, 6.4_
  - [x] 4.3 Write property test S3
    - Create `tests/property/s3-sheets-sketch-matches-page.property.test.ts`.
    - **Property 3: Sketch text matches the page's download (S3)**
    - Run the real adapter and compare with `pack.sketch.text` from the Page_Pipeline run in the test, byte for byte.
    - **Validates: Requirements 6.3**
    - _Requirements: 6.3_
  - [x] 4.4 Write property test S4
    - Create `tests/property/s4-sheets-determinism-example-equivalence.property.test.ts`.
    - **Property 4: Determinism and example equivalence (S4)**
    - Two calls with the same input are deep-equal. For every Example_Plan, `{ example_id }` is deep-equal to `{ plan }`.
    - **Validates: Requirements 1.4, 8.1**
    - _Requirements: 1.4, 8.1_
  - [x] 4.5 Write property test S5
    - Create `tests/property/s5-sheets-schema-valid-output.property.test.ts`.
    - **Property 5: Output always validates against the published schema (S5)**
    - Inputs: valid plans, valid example ids, garbage and near-valid mutations. Validate the JSON round trip with Ajv 2020 against the output schema. Extend `tests/property/arbitraries/mcp-inputs.ts` with a `get_sheets` case.
    - **Validates: Requirements 8.5**
    - _Requirements: 8.5_
  - [x] 4.6 Fix any counterexample in the code
    - Run the five files with at least 500 runs each. If one fails, fix the code, never the property or its generator. Save the shrunk input in `tests/fixtures/counterexamples/` as a named example test and note the property, the minimal input, the cause and the fix for the log in task 6.3.
    - If all pass first time, write that down for the log too.
    - _Requirements: 12.1, 12.2_
  - [x] 4.7 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [x] 4.8 Commit and push
    - `git commit -m "test(connect): add property tests S1 to S5 for get_sheets [spec mcp-sheets task 4] [kiro]"`
    - `git push origin HEAD:ai-route`

- [x] 5. Power skill, MCP docs and tool count 8 to 9
  - [x] 5.1 Update the Power
    - In `power/breadboard-verified/skills/igor-workflow/SKILL.md`, tell the agent to call `check_plan`, then `get_sheets`, and to use the sheets' wires, checks, plan text and sketch instead of writing its own.
    - List `get_sheets` wherever the Power lists its tools, including `plugin.json`, `mcp.json` or other power files if they list tools.
    - _Requirements: 11.1, 11.2_
  - [x] 5.2 Update docs that state the tool count
    - Run `grep -rniE "8 tools|8 MCP|same 8|eight (MCP )?tools" README.md docs power .kiro/steering app src tests` and read each hit.
    - Change 8 to 9 and add `get_sheets` with a one-line description in `README.md`, `docs/HOW_KIRO_WAS_USED.md`, `docs/DEVPOST_WRITEUP.md`, the MCP docs, and the `.kiro/steering/tech.md` tool list if it names the tools.
    - Do not edit history entries in `docs/kiro-log.md`. Re-run the grep and confirm no stale count remains outside the log.
    - _Requirements: 10.3_
  - [x] 5.3 Check docs and Power with a test
    - Add or extend a test that reads the Power skill file and fails if it lacks `get_sheets`, and that checks the tool count in `README.md` matches the registry length.
    - _Requirements: 10.3, 11.1, 11.2_
  - [x] 5.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [x] 5.5 Commit and push
    - `git commit -m "docs(connect): add get_sheets to the Power and set tool count to 9 [spec mcp-sheets task 5] [kiro]"`
    - `git push origin HEAD:ai-route`

- [x] 6. Live proof and log entry
  - [x] 6.1 Call the tool for a night light with an LDR and an LED
    - Build a small night-light plan (ESP32 board, LDR module, LED with resistor) as valid IGOR Plan JSON.
    - If the `igor` server from `.kiro/settings/mcp.json` is connected in this session, call `check_plan` then `get_sheets` through it.
    - If not connected, state that, then write a short script, for example `scripts/prove-get-sheets.ts` run with the repo's existing TypeScript runner, that calls `loadDeps()` and the `get_sheets` handler (after `check_plan`) and prints both results. Use only what is already in `package.json`.
    - Capture both calls and the results.
    - _Requirements: 12.3, 12.4_
  - [x] 6.2 Check the proof result
    - Confirm the `get_sheets` result is `ok`, has steps, wires, plan text and a sketch, and has `sheets.url` null with the reason (a custom plan is not an example). Fix the code, not the proof, if it is not.
    - _Requirements: 12.3, 12.4, 7.2_
  - [x] 6.3 Append the dated entry to `docs/kiro-log.md`
    - Append only. Include: the date; what was written (files and groups); which Kiro features were used; what the property tests caught (each counterexample with property, shrunk input, cause and fix, or a plain statement that none failed); how long the spec took, from the first to the last commit time (`git log` times); whether the MCP server was connected and the pasted calls and results.
    - Write only what happened. Do not mark any card verified.
    - _Requirements: 12.3, 12.4_
  - [x] 6.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [x] 6.5 Commit and push
    - `git commit -m "docs(connect): record get_sheets live proof and log entry [spec mcp-sheets task 6] [kiro]"`
    - `git push origin HEAD:ai-route`

- [x] 7. Plan link codec and properties L1, L3
  - Note: the cloud gate found and fixed one issue after push: 54add2f (the codec used Buffer, which the browser bundle lacks).
  - [x] 7.1 Write `src/connect/plan-link.ts`
    - Export `LINK_LIMIT` (16000), `EncodeLinkResult`, `DecodeLinkResult`, `encodePlanLink(plan)` and `decodePlanLink(text)` as in the design.
    - Link_Text is base64url (RFC 4648 section 5, no padding) of the UTF-8 bytes of `JSON.stringify(plan)`, no compression. Use Node's built-in `Buffer`. Reject text outside `[A-Za-z0-9_-]` before decoding.
    - Both functions never throw. Every failure is `{ ok: false, reason }` with one plain sentence. `decodePlanLink` returns the decoded value as `unknown` and does not validate the plan schema.
    - Import only the `IGORPlan` type from `src/parts`. No `src/sheets`, no `src/render`, no clock, randomness, network or new package.
    - Export it from the `src/connect` index if the other modules are exported there.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.7_
  - [x] 7.2 Write codec unit tests
    - Create `src/connect/plan-link.test.ts`: one hand-built plan round trip; a plan padded to exceed `LINK_LIMIT` gives the oversize refusal from `encodePlanLink`; `decodePlanLink` refusals for bad characters, non-UTF-8 bytes, non-JSON text, a JSON array, a JSON primitive and text longer than `LINK_LIMIT`; no case throws.
    - _Requirements: 13.1, 13.2, 13.3, 13.4_
  - [x] 7.3 Write property test L1
    - Create `tests/property/l1-plan-link-round-trip.property.test.ts`.
    - **Property L1: Plan-link round trip**
    - Use `arbPlan(library)`. Skip plans whose Link_Text exceeds the limit through the generator's own bound, not by weakening the assertion.
    - **Validates: Requirements 13.6, 22.2**
    - _Requirements: 13.6, 22.2_
  - [x] 7.4 Write property test L3
    - Create `tests/property/l3-invalid-link-no-throw.property.test.ts`.
    - **Property L3: Invalid link text never throws**
    - Generate arbitrary strings, base64url text of non-JSON bytes, base64url text of JSON arrays and primitives, and text over the limit. Assert `{ ok: false }` with a non-empty reason and no throw.
    - **Validates: Requirements 13.4, 14.5, 22.4**
    - _Requirements: 13.4, 14.5, 22.4_
  - [x] 7.5 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass. Run the two touched property files with `npx vitest run --config vitest.property.config.mts tests/property/l1-plan-link-round-trip.property.test.ts tests/property/l3-invalid-link-no-throw.property.test.ts`. `src/connect/boundary.test.ts` must pass unedited.
    - _Requirements: 24.6, 24.7_
  - [x] 7.6 Commit and push
    - `git add` the group's files by name.
    - `git commit -m "feat(connect): add plan link codec with properties L1 and L3 [spec mcp-sheets task 7] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [x] 8. get_sheets link output, site base and property L4
  - [x] 8.1 Change the provider types
    - In `src/connect/sheets-provider.ts`, change `SheetsUrlView` to `{ url: string; local_url?: string; local_note?: string } | { url: null; reason: string }`.
    - Add `withSiteBase(siteBase: string): SheetsProvider` to `SheetsProvider`. Give `sheetsFor` an optional second argument `{ exampleId: string }` that says the input was an `example_id`.
    - Types only, no logic.
    - _Requirements: 15.1, 15.2, 16.2, 17.3_
  - [x] 8.2 Update the adapter and `load-library.ts`
    - In `app/api/mcp/sheets-adapter.ts`, add `SheetsAdapterOptions { siteBase; localSiteBase? }` as the second parameter of `buildSheetsProvider`, and implement `withSiteBase` by rebuilding the provider closure with the new base. No library re-parse.
    - Replace the `sheets` field logic with `sheetsUrlFor`: `example_id` input gives `<siteBase>/sheets/<id>`; `plan` input gives `<siteBase>/check#plan=<Link_Text>` of the Checked_Plan through `encodePlanLink`; an encode refusal gives `{ url: null, reason }` with the sheets still returned. When `localSiteBase` is set, add `local_url` (same path on it) and the one-sentence `local_note` from Requirement 17.4. No `local_url` or note otherwise.
    - Refused and blocked plans still return no link (the existing outcomes carry none).
    - In `app/api/mcp/load-library.ts`, pass `siteBase: "https://igor-arun-rahuls-projects.vercel.app"` (Default_Site_Url) so `loadDeps()` still builds a working provider. Do not add reloading here.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 16.2, 17.3, 17.4, 17.5_
  - [x] 8.3 Update the handler and registry description
    - In `src/connect/tools/get-sheets.ts`, call `ctx.sheets.sheetsFor(plan, { exampleId })` when the input was an `example_id`, else with one argument. Map `local_url` and `local_note` through unchanged in the published `sheets` field.
    - In `src/connect/registry.ts`, rewrite the `get_sheets` description to say a link comes back with every set of sheets, `/check#plan=` for a plan and `/sheets/<id>` for an example.
    - _Requirements: 15.1, 15.2, 15.6, 15.7_
  - [x] 8.4 Set the site base per request on the hosted route
    - In `app/api/mcp/handler.ts`, compute `new URL(req.url).origin` on every request and give the MCP handler a context whose `sheets` is `deps.ctx.sheets?.withSiteBase(origin)`. Keep the memoized `loadDeps()` and the cached library unchanged. Hosted results carry no `local_url`.
    - _Requirements: 16.1, 16.2, 16.3, 17.5_
  - [x] 8.5 Set the site base and local link on stdio
    - In `scripts/mcp-stdio.ts`, read `IGOR_SITE_URL` (trimmed, trailing slashes removed, empty means unset), default to the Default_Site_Url, and rebind the provider with `siteBase` and `localSiteBase: "http://localhost:3000"` through `withSiteBase`/the adapter options. Do not add reloading yet (group 10).
    - _Requirements: 17.1, 17.2, 17.3, 17.4_
  - [x] 8.6 Update the schemas
    - In `data/schemas/mcp/get_sheets.output.schema.json`, give the `sheets` member `{ url: string, local_url?: string, local_note?: string }` or `{ url: null, reason: string }`. Update the descriptions in `get_sheets.input.schema.json` and the output schema to describe the link. Keep `additionalProperties: false` where it is today.
    - _Requirements: 15.7, 8.5_
  - [x] 8.7 Update the existing tests
    - Update `app/api/mcp/sheets-adapter.test.ts`, `src/connect/tools/get-sheets.test.ts`, the route test and any test that asserts `sheets.url` null for a custom plan or `/sheets/<id>` for a plan equal to an example. Add cases: a `plan` input gives a `/check#plan=` link, an `example_id` input gives a `/sheets/<id>` link, `local_url` and `local_note` appear only with `localSiteBase`, an oversize plan gives `url: null` with the codec reason and full steps, wires and sketch, two requests with different origins give two different link origins.
    - Update property S4. Requirement 15 supersedes 7, so the example-equivalence half compares everything except the `sheets` field and then checks `sheets` separately (`/sheets/<id>` against `/check#plan=`). The determinism half stays whole. Update S5 only so its generators still cover the new `sheets` shapes. Every other S property stays as written.
    - _Requirements: 15.1, 15.2, 15.4, 15.6, 16.1, 17.3, 17.5, 8.1, 8.5_
  - [x] 8.8 Write property test L4
    - Create `tests/property/l4-link-exactly-when-sheets.property.test.ts`.
    - **Property L4: A link exactly when sheets**
    - Drive the handler with the real adapter over valid plans, example ids, refused plans, blocked plans and a dedicated oversize-plan generator. Assert `sheets.url` is non-null exactly when the result is `ok`, except the oversize case, where `url` is null with the codec reason and the other `ok` fields are present.
    - **Validates: Requirements 15.1, 15.2, 15.3, 15.5, 22.5**
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 22.5_
  - [x] 8.9 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass. Run the touched property files (`s4`, `s5`, `l4`, and any other S file you edited) with `npx vitest run --config vitest.property.config.mts <files>`. `src/connect/boundary.test.ts` must pass unedited.
    - _Requirements: 24.6, 24.7_
  - [x] 8.10 Commit and push
    - `git commit -m "feat(connect): return plan and example links from get_sheets [spec mcp-sheets task 8] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [x] 9. /check opens a plan link, and property L2
  - Note: the cloud gate found and fixed two issues after push: 82a772f (two lint errors in the hash effect) and 37be419 (replaceState after router.push dropped the navigation).
  - [x] 9.1 Read the hash on mount
    - In `app/check/paste-flow.tsx` (or a small `app/check/link-plan.ts` it imports), add one `useLayoutEffect` that runs once after mount, reads `window.location.hash`, and does nothing if it does not start with `#plan=`.
    - On a decoded plan, call `setText(JSON.stringify(plan, null, 2))` and call the same `submit` the "Check it" button uses, with `JSON.stringify(plan)`. Then call `window.history.replaceState(null, "", pathname + search)` to remove the hash.
    - On a decode refusal, show one plain sentence that the link is broken through the existing paste problem state, leave the Paste_Box empty and keep every control usable.
    - Add no check, skip no check, write no verified flag, and import nothing from `src/rules` or `src/sheets` for this.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7_
  - [x] 9.2 Write /check unit tests
    - Extend the existing `app/check` paste-flow tests: a valid hash fills the Paste_Box and shows the same result as the same JSON pasted, the hash is removed afterwards, a bad hash shows the broken-link sentence with an empty, typeable Paste_Box, and no hash behaves as before.
    - _Requirements: 14.1, 14.2, 14.4, 14.5, 14.6_
  - [x] 9.3 Write property test L2
    - Create `tests/property/l2-link-never-bypasses-check.property.test.ts`.
    - **Property L2: A link never bypasses a check**
    - Mount `PasteFlow` twice per generated plan, once with a `#plan=` hash and once with the same JSON pasted and submitted. Assert the findings (problems, fixes, unknown-part prompts, refusals) are equal. Do not recompute the findings with an independent oracle.
    - **Validates: Requirements 14.2, 14.3, 14.7, 22.3**
    - _Requirements: 14.2, 14.3, 14.7, 22.3_
  - [x] 9.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass. Run `npx vitest run --config vitest.property.config.mts tests/property/l2-link-never-bypasses-check.property.test.ts`.
    - _Requirements: 24.6, 24.7_
  - [x] 9.5 Commit and push
    - `git commit -m "feat(connect): open plan links on /check with property L2 [spec mcp-sheets task 9] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [x] 10. Stdio library reload and property L5
  - Note: built by the director's Claude agent from this spec, not by Kiro: 28358be
  - [x] 10.1 Add the load notice to the envelope
    - Add the optional field `loadNotice?: string` to `ConnectContext` in `src/connect/envelope.ts`. In `envelope()`, append it as one more `UnverifiedEntry` (`fact` only) when present. No per-tool change and no output schema change beyond what `unverified` already allows. Check the entry shape against the `unverified` schema before relying on it.
    - _Requirements: 18.4, 18.5_
  - [x] 10.2 Write the reloadable loader
    - In `scripts/mcp-stdio.ts` (or a sibling module it imports), export `loadReloadableDeps(dirs)` with the design's behaviour: record a Library_Snapshot of file names and modified times under `data/parts/` and `data/plans/examples/`; on each `current()` call compare, reload and rebuild deps and the sheets provider only on a change, read no card when nothing changed, keep the last good library and set a Load_Notice naming the failed file when a card fails to parse or validate, clear the notice after the file is fixed, and never exit the process.
    - Make `main()` call `current()` before every tool call, reusing `registerAll` with callbacks that close over `current`. Keep the site base and local link from task 8.5.
    - Leave `app/api/mcp/load-library.ts` and the hosted route without reloading.
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7_
  - [x] 10.3 Write reload unit tests
    - Extend `scripts/mcp-stdio.test.ts` with temporary directories (`mkdtempSync`): a card added between two calls is found with no restart, an unchanged folder reads no card, a broken card keeps the previous answer and adds the Load_Notice with the file name, a fixed card clears the notice, and the process stays up. Never write to the real `data/parts/`.
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6_
  - [x] 10.4 Write property test L5
    - Create `tests/property/l5-stdio-reload-last-good.property.test.ts`.
    - **Property L5: Stdio reload finds the good, keeps the last good on the bad**
    - Generate sequences of add-valid, add-broken and modify operations on a temporary library folder between `current()` calls. Assert each valid card is found on its next call with no notice, a broken file keeps the last good library and gives a notice naming it, and no call throws.
    - **Validates: Requirements 18.2, 18.4, 18.5, 22.6**
    - _Requirements: 18.2, 18.4, 18.5, 22.6_
  - [x] 10.5 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass. Run `npx vitest run --config vitest.property.config.mts tests/property/l5-stdio-reload-last-good.property.test.ts`. `src/connect/boundary.test.ts` must pass unedited.
    - _Requirements: 24.6, 24.7_
  - [x] 10.6 Commit and push
    - `git commit -m "feat(connect): reload the library on stdio calls with property L5 [spec mcp-sheets task 10] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [x] 11. check:part-card script
  - Note: built by the director's Claude agent from this spec, not by Kiro: e3d9560, 50fe0cf
  - [x] 11.1 Write the script
    - Create `scripts/check-part-card.ts` and add `"check:part-card": "tsx scripts/check-part-card.ts"` to `package.json`.
    - Run these steps in order with `spawnSync` and an argv array, no `shell` option and no chaining operator: `generate:library`, `generate:prompt`, `generate:part-prompt`, `validate:data`, `test:fast`, the four property files the current hook runs through `npx vitest run --config vitest.property.config.mts <file>` (read `.kiro/hooks/validate-part-card-on-save.json` for the exact four before you change it in task 12), then `check:sketches`. Use `npm.cmd` and `npx.cmd` on win32.
    - Stop at the first failing step, print its name and exit non-zero. Print one summary line and exit 0 when all pass. Never call `npm run test:property`. Add no package.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_
  - [x] 11.2 Write script unit tests
    - Create `scripts/check-part-card.test.ts` (fast tier) with a stubbed `spawnSync`: the steps run in the required order, a failure at step 3 stops there, prints the step name and exits non-zero, and all steps passing prints one summary line and exits 0. Export the step list and runner from the script so they can be tested without running the real commands.
    - _Requirements: 19.2, 19.3, 19.4, 19.5_
  - [x] 11.3 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass.
    - _Requirements: 24.7_
  - [x] 11.4 Commit and push
    - `git commit -m "feat(connect): add check:part-card script [spec mcp-sheets task 11] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [x] 12. Hook files and add-a-part guide
  - Note: built by the director's Claude agent from this spec, not by Kiro: e3e7d3d
  - [x] 12.1 Fix the hook files
    - Find why the Hooks_Panel lists all five hooks in `.kiro/hooks/` as "(disabled)" while the Hook_Editor shows "Hook enabled" on. Compare the files with the format this Kiro version reads, using the Kiro hooks docs (kiro.dev/docs/hooks) where the files alone do not settle it. Write down the cause and the per-file change for the log in task 14.
    - Apply the fix to all five files in `.kiro/hooks/` and to every hook copy in `power/breadboard-verified/` (the design found `hooks/pin-sync.json` there). The design's expected fix is an explicit `"enabled": true` in each hook entry. If the docs show a different cause, fix that cause instead. Keep every trigger and command intent unchanged.
    - In `.kiro/hooks/validate-part-card-on-save.json`, set the command to `npm run check:part-card` (no `&&`, no `;`, no pipe) and `"timeout": 300`. Apply the same to a Power copy of this hook if one exists. If none exists, say so in the log.
    - Change only hook files for this requirement.
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 25.1, 25.2, 25.3, 25.4, 25.7_
  - [x] 12.2 Write the hook format test
    - Extend `tests/hooks/hook-format.test.ts` (or the existing hook test): every hook file in `.kiro/hooks/` and `power/breadboard-verified/hooks/` has the fix from 12.1; the part-card hook command is exactly `npm run check:part-card`, has `timeout` 300, and its command contains none of `&&`, `;`, `|`.
    - _Requirements: 20.1, 20.2, 20.5, 25.2_
  - [x] 12.3 Fix the add-a-part guide and skill
    - Edit `.kiro/steering/add-a-part.md` and `power/breadboard-verified/skills/add-a-part/SKILL.md` to say all of this: `pin_order` lists pin ids, not printed labels; a card with no typical current passes `validate:data` but gives a `DATA_MISSING` blocker in `check_plan` for every plan that uses it, so a sourced typical current is required (datasheet electrical characteristics table or vendor page); one worked active-low output card with the fields that carry `active_level` low; `SUPPLY_MARGINAL` on the 3.3 V rail is a warning, not a blocker, and means the part's minimum supply is close to 3.3 V; no MCP restart is needed on stdio after saving a card, and the generate step is inside `check:part-card`; run `npm run check:part-card` after editing a card, in place of the list of separate commands.
    - Check the worked example against `data/schemas/` and an existing active-low card in `data/parts/`. Do not invent field names.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6_
  - [x] 12.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass.
    - _Requirements: 24.7_
  - [x] 12.5 Commit and push
    - `git commit -m "fix(connect): enable hooks, shorten part-card hook, update add-a-part guide [spec mcp-sheets task 12] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [x] 13. Docs and proof script
  - [x] 13.1 Update `docs/connect.md`
    - Describe the link for `get_sheets`: `/check#plan=` for a plan, `/sheets/<id>` for an example, `local_url` and its note on stdio only, `IGOR_SITE_URL` and the default site, the 16,000 character limit and the null-link case, and the stdio reload with the Load_Notice. Remove or fix text that says a plan gets no link.
    - _Requirements: 15.7, 16.1, 17.1, 17.2, 17.3, 18.2, 18.4_
  - [x] 13.2 Update the `README.md` tool line
    - Change the `get_sheets` line to say it returns a link that opens the plan on `/check`. Keep the tool count at 9 and keep the test from task 5.3 passing.
    - _Requirements: 15.7_
  - [x] 13.3 Update `scripts/prove-get-sheets.ts`
    - Print `sheets.url` and, when present, `sheets.local_url` and `local_note` from the `get_sheets` result, for the night light plan. Run it through the repo's existing runner. Do not add a package.
    - _Requirements: 15.7, 23.1_
  - [x] 13.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass.
    - _Requirements: 24.7_
  - [x] 13.5 Commit and push
    - `git commit -m "docs(connect): describe get_sheets links and stdio reload [spec mcp-sheets task 13] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

- [ ] 14. Final live proof and session log
  - [x] 14.1 First proof: ESP32 DevKit V1, tilt switch SW-520D, active buzzer
    - The developer reconnects the `igor` MCP server once. An agent cannot do that, so if the server is not connected in this session, say so and run the same calls through `scripts/prove-get-sheets.ts` or a short script that calls the handlers, and label every result "handler script, not MCP".
    - Call `find_part` and `get_part` for the tilt switch and the buzzer, write a plan in which the buzzer beeps while tilted, then call `check_plan`, `apply_fixes` and `get_sheets`. Print the link. Copy each call and its result as seen. If a part is missing, a call fails or a result differs from what the design says, record that as it is. Do not change code or the proof to make it pass.
    - _Requirements: 23.1, 23.3, 23.4_
  - [x] 14.2 Second proof: a new card, no restart
    - Add a card for a part the library lacks (one signal pin, 3.3 V to 5 V supply, a sourced typical current, following the add-a-part guide). Save it so the Part_Card_Hook can run. Without restarting the server, call `find_part` and then `get_sheets` for a plan that uses it, and print both links.
    - If the hook did not run, or the server needed a restart, or the call went through a script instead of MCP, record exactly that. Mark no card verified.
    - Commit the new card only if the gate passes, and say so in the log.
    - _Requirements: 23.2, 23.3, 23.4, 18.2_
  - [x] 14.3 Record the Hooks_Panel state
    - The developer looks at the Hooks_Panel and the Hook_Editor and records, for each of the five hooks, whether it is listed enabled or disabled. An agent cannot see the panel. If it cannot be observed, write "not observed". If any hook is still listed disabled, record the file and the state and do not report requirement 25 as complete.
    - _Requirements: 25.5, 25.6_
  - [x] 14.4 Write the session log
    - Create a session log under `docs/` (for example `docs/session-sheets-link.md`). Write plainly, for each step in 14.1 to 14.3: what was seen working, what was not seen, what failed, and which calls went through MCP and which through a script. Include the hook cause and the per-file change from task 12.1 and the property failures and fixes (or a statement that none failed) from groups 7 to 10. Append a short pointer in `docs/kiro-log.md`, append only.
    - Write only what happened. Mark no card verified.
    - _Requirements: 23.3, 23.4, 25.5, 25.6_
  - [x] 14.5 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`. All must pass.
    - _Requirements: 24.7_
  - [-] 14.6 Commit and push
    - `git commit -m "docs(connect): record live proof of links and stdio reload [spec mcp-sheets task 14] [kiro]"`
    - `git push origin HEAD:ai-route`
    - _Requirements: 24.8_

## Notes

- Tasks 1 to 6 are done and stay checked. Tasks 7 to 14 extend the spec for Requirements 13 to 25 and properties L1 to L5.
- Rules for tasks 7 to 14:
  - Shell commands are only `npm`, `npx`, `git` and `node`, one simple command per call, with no pipe and no `&&`.
  - Never run `npm run test:property`. Run only the touched property files with `npx vitest run --config vitest.property.config.mts <files>`.
  - Do not change `src/rules`, `src/planner`, `firmware/`, `src/sheets`, `src/bridge` or `src/connect/boundary.test.ts`. Add no npm package, no API key and no model name.
  - Stop and say so if a task needs a change outside the files it names, or if a gate fails twice.
  - Every group ends with the gate (`npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`, `npm run check:sketches`) and then a commit with `git push origin HEAD:ai-route`. Never push to `main`. Commit messages end with `[kiro]`.
  - Property tests L1 to L5 are required. If one fails, fix the code, not the property or its generator, and save the shrunk counterexample to `tests/fixtures/counterexamples/`.
- Task 14 can only be partly done by an agent. It cannot reconnect the MCP server or see the Hooks_Panel. The developer records exactly what was and was not seen.
- Traceability: L1 to 13.6, L2 to 14.3, L3 to 13.4, L4 to 15.5, L5 to 18.5.
- Property tests S1 to S5 are required, not optional.
- The handler never imports `src/sheets`, `src/render` or `app/check`. Example ids and plans come through the provider.
- Traceability: S1 to 5.4, S2 to 2.1, 2.2, 6.4, S3 to 6.3, S4 to 1.4, 8.1, S5 to 8.5.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["1.5"] },
    { "id": 5, "tasks": ["2.1"] },
    { "id": 6, "tasks": ["2.2", "2.3"] },
    { "id": 7, "tasks": ["2.4"] },
    { "id": 8, "tasks": ["2.5"] },
    { "id": 9, "tasks": ["3.1"] },
    { "id": 10, "tasks": ["3.2", "3.3"] },
    { "id": 11, "tasks": ["3.4"] },
    { "id": 12, "tasks": ["3.5"] },
    { "id": 13, "tasks": ["3.6"] },
    { "id": 14, "tasks": ["4.1", "4.2", "4.3", "4.4"] },
    { "id": 15, "tasks": ["4.5"] },
    { "id": 16, "tasks": ["4.6"] },
    { "id": 17, "tasks": ["4.7"] },
    { "id": 18, "tasks": ["4.8"] },
    { "id": 19, "tasks": ["5.1", "5.2"] },
    { "id": 20, "tasks": ["5.3"] },
    { "id": 21, "tasks": ["5.4"] },
    { "id": 22, "tasks": ["5.5"] },
    { "id": 23, "tasks": ["6.1"] },
    { "id": 24, "tasks": ["6.2"] },
    { "id": 25, "tasks": ["6.3"] },
    { "id": 26, "tasks": ["6.4"] },
    { "id": 27, "tasks": ["6.5"] },
    { "id": 28, "tasks": ["7.1"] },
    { "id": 29, "tasks": ["7.2", "7.3", "7.4"] },
    { "id": 30, "tasks": ["7.5"] },
    { "id": 31, "tasks": ["7.6"] },
    { "id": 32, "tasks": ["8.1"] },
    { "id": 33, "tasks": ["8.2"] },
    { "id": 34, "tasks": ["8.3", "8.4", "8.5", "8.6"] },
    { "id": 35, "tasks": ["8.7"] },
    { "id": 36, "tasks": ["8.8"] },
    { "id": 37, "tasks": ["8.9"] },
    { "id": 38, "tasks": ["8.10"] },
    { "id": 39, "tasks": ["9.1"] },
    { "id": 40, "tasks": ["9.2", "9.3"] },
    { "id": 41, "tasks": ["9.4"] },
    { "id": 42, "tasks": ["9.5"] },
    { "id": 43, "tasks": ["10.1"] },
    { "id": 44, "tasks": ["10.2"] },
    { "id": 45, "tasks": ["10.3", "10.4"] },
    { "id": 46, "tasks": ["10.5"] },
    { "id": 47, "tasks": ["10.6"] },
    { "id": 48, "tasks": ["11.1"] },
    { "id": 49, "tasks": ["11.2"] },
    { "id": 50, "tasks": ["11.3"] },
    { "id": 51, "tasks": ["11.4"] },
    { "id": 52, "tasks": ["12.1", "12.3"] },
    { "id": 53, "tasks": ["12.2"] },
    { "id": 54, "tasks": ["12.4"] },
    { "id": 55, "tasks": ["12.5"] },
    { "id": 56, "tasks": ["13.1", "13.2", "13.3"] },
    { "id": 57, "tasks": ["13.4"] },
    { "id": 58, "tasks": ["13.5"] },
    { "id": 59, "tasks": ["14.1"] },
    { "id": 60, "tasks": ["14.2"] },
    { "id": 61, "tasks": ["14.3"] },
    { "id": 62, "tasks": ["14.4"] },
    { "id": 63, "tasks": ["14.5"] },
    { "id": 64, "tasks": ["14.6"] }
  ]
}
```
