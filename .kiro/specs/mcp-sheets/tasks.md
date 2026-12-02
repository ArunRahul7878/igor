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

- [ ] 1. Types, schemas, schema docs and provider interface
  - [ ] 1.1 Add the provider types and extend `ConnectContext`
    - Create `src/connect/sheets-provider.ts` with the types from the design: `SheetsPartVersion`, `SheetsFix`, `SheetsStepView`, `SheetsWireView`, `SheetsSketchView`, `SheetsUrlView`, `SheetsOutcome` (ok, blocked, error) and `SheetsProvider` with `sheetsFor`, `exampleIds` and `examplePlan`.
    - Types only, no logic. Import only from `src/parts` and `src/rules`.
    - Add the optional field `sheets?: SheetsProvider` to `ConnectContext` in `src/connect/envelope.ts`.
    - Export the new types from the `src/connect` index if the other tool types are exported there.
    - _Requirements: 9.1, 9.2, 9.3_
  - [ ] 1.2 Write the two MCP schemas
    - Create `data/schemas/mcp/get_sheets.input.schema.json` (JSON Schema 2020-12): `oneOf` exactly one of `plan` (`$ref` to `igor-plan.schema.json`) or `example_id` (string), `additionalProperties: false`.
    - Create `data/schemas/mcp/get_sheets.output.schema.json`: the envelope with `result` as `oneOf` schema_error, error, refusal, blocked (`buildable: false`, `problems`) and ok (`verdict`, `strip_line`, `fixes`, `part_versions`, `steps`, `wires` with `jumper` enum `F-M`, `F-F`, `M-M`, `solder`, `ai_text`, `sketch`, `sheets`). Use `snake_case` field names, like the other tools.
    - Follow the layout of an existing pair, for example the `create_build` schemas.
    - _Requirements: 1.1, 1.2, 8.5, 10.1_
  - [ ] 1.3 List `get_sheets` in `src/connect/schema-docs.ts`
    - Add it to `ToolName`, `TOOL_NAMES`, `MCP_SCHEMAS` and `BY_TOOL`, reading the two new schema files.
    - If an existing test cross-checks these lists against the registry and fails before group 3, do not edit that test. Move only the `TOOL_NAMES` and `BY_TOOL` lines into task 3.3 and say so in the commit body.
    - _Requirements: 10.2_
  - [ ] 1.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
    - _Requirements: 10.4_
  - [ ] 1.5 Commit and push
    - `git add` the files from this group by name.
    - `git commit -m "feat(connect): add sheets provider types and get_sheets schemas [spec mcp-sheets task 1] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 2. Sheets adapter wired into `load-library.ts`
  - [ ] 2.1 Write `app/api/mcp/sheets-adapter.ts`
    - Export `buildSheetsProvider(context: RuleContext): SheetsProvider`.
    - `sheetsFor` runs the Page_Pipeline as `app/sheets/sheets-page.tsx` does: `resolveDefaultVariants`, `planVerdict`, its `.plan`, `checkPicture`, `sheetStripLine`, `exampleIdOf`, `sheetPack`. Read the page and the real signatures first and match them. The design's code is a sketch.
    - Map `sheetPack` output field for field into the provider types. Use the part-version reason rules from requirement 4.2 and 4.3.
    - Set `sheets` to `/sheets/<id>` for an example plan, else `url: null` with the reason that no link can carry a plan, pointing to `/check` and "Get the wiring sheets".
    - Return `blocked` with the remaining `blocker` problems when `sheetPack` fails and a blocker exists, else `error` with the pack's message.
    - `exampleIds` and `examplePlan` read `EXAMPLES` from `app/check/examples`.
    - No layout, rule or sketch code in this file.
    - _Requirements: 3.1, 3.2, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 7.1, 7.2, 9.4, 2.2, 2.3_
  - [ ] 2.2 Wire the provider in `app/api/mcp/load-library.ts`
    - Build the provider once in `loadDeps()` and set it on `ctx.sheets`.
    - Confirm `app/api/mcp/route.ts` and `scripts/mcp-stdio.ts` both get it through `loadDeps()` with no other change.
    - _Requirements: 9.5_
  - [ ] 2.3 Write adapter unit tests
    - Create `app/api/mcp/sheets-adapter.test.ts` against the real library.
    - Cover: an example plan gives `ok` with a `/sheets/<id>` URL; a changed plan gives `url: null` with the reason; part-version reasons for an auto-picked and a not-auto-picked part; `steps`, `wires` and `aiText` equal the `sheetPack` output field for field; the sketch fields for ok and not-ok sketches.
    - _Requirements: 4.2, 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 7.1, 7.2_
  - [ ] 2.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [ ] 2.5 Commit and push
    - `git commit -m "feat(connect): add sheets adapter and wire it into loadDeps [spec mcp-sheets task 2] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 3. Handler, registry and tool-count tests
  - [ ] 3.1 Write the handler `src/connect/tools/get-sheets.ts`
    - Export `getSheets(input, lib, profile, ctx)` with the steps from the design: validate input; resolve `example_id` through `ctx.sheets.exampleIds()` and `examplePlan()`; error naming every known id for an unknown id; error "sheets are not available on this server" when `ctx.sheets` is missing; refusal check with `checkPlan`, `refusalsOf`, `refusalFrom` as `create_build` does; then `sheetsFor`.
    - Map `blocked` to `{ kind: "blocked", buildable: false, problems }` and `error` to an Error_Result. Map `ok` to the published `snake_case` shape. Wrap in the envelope with `unverifiedForPlan`.
    - Never throw: wrap the provider call as `create-build.ts` does. Set no verified flag.
    - Import only `src/connect`, `src/parts`, `src/rules`, `src/planner`, `data/schemas`.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 8.2, 8.3, 8.4, 9.1, 9.2, 9.3, 9.6_
  - [ ] 3.2 Write handler unit tests
    - Create `src/connect/tools/get-sheets.test.ts` with the cases from the design's testing strategy: both or neither input and an invalid plan give `schema_error`; unknown `example_id` names all ids; no provider gives the error; a mains-voltage plan gives a refusal with no sheets; success path field checks; non-blocker `sheetPack` failure gives an error with the pack's message; `unverified` equals `unverifiedForPlan` for a plan with an unverified part.
    - Use a small in-memory `SheetsProvider` for the error and blocked cases and the real adapter for the success path.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 3.1, 3.2, 7.1, 7.2, 8.4, 9.3_
  - [ ] 3.3 Register the tool
    - Add the `get_sheets` entry to `src/connect/registry.ts` with the two schemas.
    - Apply the moved lines from 1.3 if any.
    - _Requirements: 10.1, 10.2_
  - [ ] 3.4 Update tool-count tests
    - Run `grep -rn "toHaveLength(8)\|8 tools\|eight" src tests app scripts` and read each hit. Change every test that counts the tools from 8 to 9 and add `get_sheets` to every expected list of names.
    - Make sure the `tests/helpers/connect-fixtures.ts` fixtures and the `c1` to `c3` property tests still pass without weakening them.
    - _Requirements: 10.3_
  - [ ] 3.5 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. `src/connect/boundary.test.ts` must pass unedited.
    - _Requirements: 9.6_
  - [ ] 3.6 Commit and push
    - `git commit -m "feat(connect): add get_sheets tool and register it [spec mcp-sheets task 3] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 4. Property tests S1 to S5
  - [ ] 4.1 Write property test S1
    - Create `tests/property/s1-sheets-wires-in-plan.property.test.ts`.
    - **Property 1: Wires reference real plan elements (S1)**
    - Oracle: a plain walk over the Checked_Plan's parts, pins and board pins. Do not reuse the adapter to build the oracle.
    - **Validates: Requirements 5.4**
    - _Requirements: 5.4_
  - [ ] 4.2 Write property test S2
    - Create `tests/property/s2-sheets-refused-or-blocked-no-sheets.property.test.ts`.
    - **Property 2: Refused or blocked plans carry no sheets (S2)**
    - Generate both halves: `arbFault` plans that leave a blocker, and plans that trip a refusal (mains voltage, bare LiPo). Assert no `steps`, `wires`, `sketch` or `sheets` key in the result.
    - **Validates: Requirements 2.1, 2.2, 6.4**
    - _Requirements: 2.1, 2.2, 6.4_
  - [ ] 4.3 Write property test S3
    - Create `tests/property/s3-sheets-sketch-matches-page.property.test.ts`.
    - **Property 3: Sketch text matches the page's download (S3)**
    - Run the real adapter and compare with `pack.sketch.text` from the Page_Pipeline run in the test, byte for byte.
    - **Validates: Requirements 6.3**
    - _Requirements: 6.3_
  - [ ] 4.4 Write property test S4
    - Create `tests/property/s4-sheets-determinism-example-equivalence.property.test.ts`.
    - **Property 4: Determinism and example equivalence (S4)**
    - Two calls with the same input are deep-equal. For every Example_Plan, `{ example_id }` is deep-equal to `{ plan }`.
    - **Validates: Requirements 1.4, 8.1**
    - _Requirements: 1.4, 8.1_
  - [ ] 4.5 Write property test S5
    - Create `tests/property/s5-sheets-schema-valid-output.property.test.ts`.
    - **Property 5: Output always validates against the published schema (S5)**
    - Inputs: valid plans, valid example ids, garbage and near-valid mutations. Validate the JSON round trip with Ajv 2020 against the output schema. Extend `tests/property/arbitraries/mcp-inputs.ts` with a `get_sheets` case.
    - **Validates: Requirements 8.5**
    - _Requirements: 8.5_
  - [ ] 4.6 Fix any counterexample in the code
    - Run the five files with at least 500 runs each. If one fails, fix the code, never the property or its generator. Save the shrunk input in `tests/fixtures/counterexamples/` as a named example test and note the property, the minimal input, the cause and the fix for the log in task 6.3.
    - If all pass first time, write that down for the log too.
    - _Requirements: 12.1, 12.2_
  - [ ] 4.7 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [ ] 4.8 Commit and push
    - `git commit -m "test(connect): add property tests S1 to S5 for get_sheets [spec mcp-sheets task 4] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 5. Power skill, MCP docs and tool count 8 to 9
  - [ ] 5.1 Update the Power
    - In `power/breadboard-verified/skills/igor-workflow/SKILL.md`, tell the agent to call `check_plan`, then `get_sheets`, and to use the sheets' wires, checks, plan text and sketch instead of writing its own.
    - List `get_sheets` wherever the Power lists its tools, including `plugin.json`, `mcp.json` or other power files if they list tools.
    - _Requirements: 11.1, 11.2_
  - [ ] 5.2 Update docs that state the tool count
    - Run `grep -rniE "8 tools|8 MCP|same 8|eight (MCP )?tools" README.md docs power .kiro/steering app src tests` and read each hit.
    - Change 8 to 9 and add `get_sheets` with a one-line description in `README.md`, `docs/HOW_KIRO_WAS_USED.md`, `docs/DEVPOST_WRITEUP.md`, the MCP docs, and the `.kiro/steering/tech.md` tool list if it names the tools.
    - Do not edit history entries in `docs/kiro-log.md`. Re-run the grep and confirm no stale count remains outside the log.
    - _Requirements: 10.3_
  - [ ] 5.3 Check docs and Power with a test
    - Add or extend a test that reads the Power skill file and fails if it lacks `get_sheets`, and that checks the tool count in `README.md` matches the registry length.
    - _Requirements: 10.3, 11.1, 11.2_
  - [ ] 5.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [ ] 5.5 Commit and push
    - `git commit -m "docs(connect): add get_sheets to the Power and set tool count to 9 [spec mcp-sheets task 5] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 6. Live proof and log entry
  - [ ] 6.1 Call the tool for a night light with an LDR and an LED
    - Build a small night-light plan (ESP32 board, LDR module, LED with resistor) as valid IGOR Plan JSON.
    - If the `igor` server from `.kiro/settings/mcp.json` is connected in this session, call `check_plan` then `get_sheets` through it.
    - If not connected, state that, then write a short script, for example `scripts/prove-get-sheets.ts` run with the repo's existing TypeScript runner, that calls `loadDeps()` and the `get_sheets` handler (after `check_plan`) and prints both results. Use only what is already in `package.json`.
    - Capture both calls and the results.
    - _Requirements: 12.3, 12.4_
  - [ ] 6.2 Check the proof result
    - Confirm the `get_sheets` result is `ok`, has steps, wires, plan text and a sketch, and has `sheets.url` null with the reason (a custom plan is not an example). Fix the code, not the proof, if it is not.
    - _Requirements: 12.3, 12.4, 7.2_
  - [ ] 6.3 Append the dated entry to `docs/kiro-log.md`
    - Append only. Include: the date; what was written (files and groups); which Kiro features were used; what the property tests caught (each counterexample with property, shrunk input, cause and fix, or a plain statement that none failed); how long the spec took, from the first to the last commit time (`git log` times); whether the MCP server was connected and the pasted calls and results.
    - Write only what happened. Do not mark any card verified.
    - _Requirements: 12.3, 12.4_
  - [ ] 6.4 Run the gate
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. All must pass.
  - [ ] 6.5 Commit and push
    - `git commit -m "docs(connect): record get_sheets live proof and log entry [spec mcp-sheets task 6] [kiro]"`
    - `git push origin HEAD:ai-route`

## Notes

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
    { "id": 27, "tasks": ["6.5"] }
  ]
}
```
