# Requirements Document

## Introduction

Spec **mcp-sheets** adds one tool, `get_sheets`, to IGOR's MCP server. An agent gives it a plan or an example id and gets back the checked wiring sheets as text and JSON: the verdict, the part versions IGOR chose, every step with its wires and checks, the plan text for a coding AI, the one-file Arduino sketch, and the URL of the printable sheets when one exists.

Rules decide. The tool adds no electrical logic. It reuses the sheet model (`sheetPack`) and the sketch export that the `/sheets/<id>` page already uses, and it hands back what they produce. It never sets verified and never changes trust.

Files in scope: `src/connect/tools/get-sheets.ts`, the `SheetsProvider` interface in `src/connect`, `app/api/mcp/sheets-adapter.ts`, `app/api/mcp/load-library.ts`, `src/connect/registry.ts`, `src/connect/schema-docs.ts`, two schemas in `data/schemas/mcp/`, the Power in `power/breadboard-verified/`, docs that state the tool count, and property tests in `tests/property/`. Not in scope: `src/rules`, `src/planner`, `src/sheets`, `src/render`, `src/bridge`, and `src/connect/boundary.test.ts` (none is edited).

**Assumptions** (decided without asking, as instructed):

- A1. "What IGOR fixed" is the list of `checkPicture` marks (`chip`, `what`, `why`) plus the line `sheetStripLine` gives, both computed on the plan after default versions are resolved.
- A2. The sheets use the default versions IGOR picks. The tool takes no version choices, so a version change means passing a plan that names the variant.
- A3. A refusal is detected the way `create_build` detects it (`checkPlan` then `refusalsOf` then `refusalFrom`) and a blocker is any `blocker` problem left in the plan after IGOR's fixes. The provider reports which of the two it found, so the handler imports nothing from `src/sheets` or `src/render`.
- A4. When `sheetPack` fails for a reason other than a blocker, the tool returns an Error_Result with the pack's message.
- A5. The output schema is a discriminated union on a `kind` field, like the other tools.

## Glossary

- **Get_Sheets_Tool**: the MCP tool `get_sheets` and its handler in `src/connect/tools/get-sheets.ts`.
- **Sheets_Provider**: an interface defined in `src/connect` with one synchronous method that takes a plan or an example id and returns the sheets outcome. It is supplied through the optional field `sheets` of `ConnectContext`.
- **Sheets_Adapter**: `app/api/mcp/sheets-adapter.ts`, the only code that builds a Sheets_Provider. It may import `src/sheets`, `src/render` and `app/check/examples`.
- **Sheets_Result**: the success result: verdict, fixes, part versions, steps, wires, plan text, sketch and sheets URL.
- **Page_Pipeline**: `resolveDefaultVariants(plan)`, then `planVerdict(...)`, then its `.plan`, then `sheetPack(id, plan, context)`, as in `app/sheets/sheets-page.tsx`.
- **Download_Sketch**: the text the "Download the sketch" button on `/sheets/<id>` saves, which is `pack.sketch` from the Page_Pipeline.
- **Checked_Plan**: the plan after IGOR's fixes, the input of `sheetPack`.
- **Refusal**, **Schema_Error_Result**, **Error_Result**, **Result_Envelope**, **Unverified_Entry**: as defined in the connect spec (`src/connect/envelope.ts`, `src/connect/results.ts`).
- **Example_Plan**: a plan in the list in `app/check/examples.ts`.
- **Property_Suite**: the fast-check tests S1 to S5 in `tests/property/`, named like `s1-*.property.test.ts`.

## Requirements

### Requirement 1: Input

**User Story:** As an agent, I want to give either a plan or an example id, so that I can get sheets for my own plan or for a known example.

#### Acceptance Criteria

1. THE Get_Sheets_Tool SHALL accept an input object with exactly one of `plan` (valid against `igor-plan.schema.json`) or `example_id` (a string).
2. IF the input has neither or both of `plan` and `example_id`, or has a `plan` that does not validate, THEN THE Get_Sheets_Tool SHALL return a Schema_Error_Result and no sheets.
3. IF `example_id` is not the id of an Example_Plan, THEN THE Get_Sheets_Tool SHALL return an Error_Result whose reason names every known example id.
4. WHEN `example_id` names an Example_Plan, THE Get_Sheets_Tool SHALL use that example's plan as the input plan.

### Requirement 2: Refusals and blockers

**User Story:** As an agent, I want a plan IGOR refuses or cannot build to give me no sheets, so that I never wire something unsafe from a sheet.

#### Acceptance Criteria

1. IF IGOR refuses the plan, THEN THE Get_Sheets_Tool SHALL return the Refusal result built by `refusalFrom`, and no sheets, no sketch and no URL.
2. IF a blocker remains in the Checked_Plan, THEN THE Get_Sheets_Tool SHALL return `buildable: false` with the blocker problems, and no sheets, no sketch and no URL.
3. IF `sheetPack` fails for a reason other than a blocker, THEN THE Get_Sheets_Tool SHALL return an Error_Result carrying the failure message, and no sheets.

### Requirement 3: Verdict and fixes

**User Story:** As an agent, I want to see what IGOR found and fixed, so that I can tell the user why the wiring differs from the plan they gave.

#### Acceptance Criteria

1. WHEN the Get_Sheets_Tool succeeds, THE Sheets_Result SHALL contain the verdict headline from `planVerdict` and the line from `sheetStripLine`.
2. WHEN the Get_Sheets_Tool succeeds, THE Sheets_Result SHALL list each `checkPicture` mark as `chip`, `what` and `why`, in the order `checkPicture` gives.

### Requirement 4: Part versions

**User Story:** As an agent, I want to know which version of each part IGOR chose and why, so that I can tell the user which part to buy or use.

#### Acceptance Criteria

1. WHEN the Get_Sheets_Tool succeeds, THE Sheets_Result SHALL list, for each entry of `resolveDefaultVariants(...).defaults`, the `ref`, part label, variant id, variant name and one plain reason.
2. WHERE the entry has `autoPicked`, THE Sheets_Result SHALL use its `reason` as the plain reason.
3. WHERE the entry has no `autoPicked`, THE Sheets_Result SHALL give the reason "the plan did not say which version, so IGOR used" followed by the variant name.

### Requirement 5: Steps and wires

**User Story:** As an agent, I want each step with its wires and checks, so that I can relay them to the user instead of inventing them.

#### Acceptance Criteria

1. WHEN the Get_Sheets_Tool succeeds, THE Sheets_Result SHALL list every `SheetPack.steps` entry with its number, title, "before you power" lines and "check it works" lines, copied unchanged.
2. WHEN the Get_Sheets_Tool succeeds, THE Sheets_Result SHALL list every `SheetPack.wires` entry with its number, step, from, to, colour, jumper type (`F–M`, `F–F`, `M–M` or `solder`) and net, copied unchanged.
3. THE Sheets_Result SHALL contain the plan text for a coding AI, equal to `SheetPack.aiText`.
4. FOR ALL successful results, every wire in the Sheets_Result SHALL connect parts, part pins and board pins that exist in the Checked_Plan (property S1).

### Requirement 6: Sketch

**User Story:** As an agent, I want the Arduino sketch IGOR would give the user, so that I do not write pin numbers myself.

#### Acceptance Criteria

1. WHERE `SheetPack.sketch` is ok, THE Sheets_Result SHALL contain its file name, its text and its `needs_numbers` flag.
2. WHERE `SheetPack.sketch` is not ok, THE Sheets_Result SHALL contain its plain reason and no sketch text.
3. THE sketch text in the Sheets_Result SHALL be byte-identical to the Download_Sketch for the same plan (property S3).
4. IF the plan is refused or blocked, THEN THE Get_Sheets_Tool SHALL return no sketch (property S2).

### Requirement 7: Sheets URL

**User Story:** As a user, I want a link to the printable sheets when one exists, so that I can print them.

#### Acceptance Criteria

1. WHERE the Checked_Plan is the Checked_Plan of an Example_Plan (as `exampleIdOf` decides), THE Sheets_Result SHALL give the URL `/sheets/<example id>`.
2. WHERE the plan is not an Example_Plan, THE Sheets_Result SHALL set the URL to null and give the reason that no link can carry a plan, pointing the user to `/check` and "Get the wiring sheets".

### Requirement 8: Determinism, trust and envelope

**User Story:** As a maintainer, I want the tool to be pure and honest, so that agents get no special trust.

#### Acceptance Criteria

1. FOR ALL inputs, calling the Get_Sheets_Tool twice with the same input SHALL give deep-equal results, and `example_id` SHALL give the same result as the plan of that example (property S4).
2. THE Get_Sheets_Tool SHALL use no clock, randomness, network or AI call.
3. THE Get_Sheets_Tool SHALL set no verified flag and SHALL leave every card's trust unchanged.
4. THE Get_Sheets_Tool SHALL return its result in the Result_Envelope, with the `unverified` list from `unverifiedForPlan` for the plan's parts.
5. FOR ALL inputs, the tool result SHALL validate against the published output schema (property S5).

### Requirement 9: Boundary and wiring

**User Story:** As a maintainer, I want the connect module boundary to hold, so that `src/connect` stays free of render and sheets code.

#### Acceptance Criteria

1. THE Get_Sheets_Tool SHALL import from `src/connect`, `src/parts`, `src/rules`, `src/planner` and `data/schemas` only, and SHALL NOT import `src/sheets` or `src/render`.
2. THE Get_Sheets_Tool SHALL obtain the sheets through the Sheets_Provider in the optional field `sheets` of `ConnectContext`.
3. IF `ConnectContext` has no `sheets` provider, THEN THE Get_Sheets_Tool SHALL return an Error_Result saying that sheets are not available on this server.
4. THE Sheets_Adapter SHALL build the Sheets_Provider from the Page_Pipeline and SHALL contain no layout, rule or sketch code of its own.
5. WHEN `loadDeps` builds the context, THE Connect_Module SHALL include the Sheets_Provider, so that the HTTP route and `scripts/mcp-stdio.ts` both offer a working Get_Sheets_Tool.
6. THE existing `src/connect/boundary.test.ts` SHALL pass without being edited.

### Requirement 10: Registration and schemas

**User Story:** As an agent client, I want `get_sheets` listed with published schemas, so that I can call it correctly.

#### Acceptance Criteria

1. THE registry SHALL register `get_sheets` in `src/connect/registry.ts`, with the input schema `data/schemas/mcp/get_sheets.input.schema.json` and the output schema `data/schemas/mcp/get_sheets.output.schema.json`.
2. THE schema registry SHALL list `get_sheets` in `ToolName`, `TOOL_NAMES`, `MCP_SCHEMAS` and `BY_TOOL`.
3. THE repository SHALL state the tool count as 9, not 8, in `README.md`, `docs/HOW_KIRO_WAS_USED.md`, `docs/DEVPOST_WRITEUP.md`, the MCP docs and every test that counts tools.
4. THE repository SHALL add no npm package, no API key and no model name.

### Requirement 11: Power instructions

**User Story:** As a user of the Power, I want the agent to take wiring from IGOR's sheets, so that the agent does not invent wires or checks.

#### Acceptance Criteria

1. THE skill `power/breadboard-verified/skills/igor-workflow/SKILL.md` SHALL tell the agent to call `check_plan`, then `get_sheets`, and to use the sheets' wires, checks, plan text and sketch instead of writing its own.
2. WHERE the Power lists its tools, THE Power SHALL list `get_sheets`.

### Requirement 12: Property tests and proof

**User Story:** As the owner, I want the tool proven by tests and by a real call, so that I can trust it without reading the code.

#### Acceptance Criteria

1. THE Property_Suite SHALL contain one fast-check file per property: S1 (wires in the checked plan), S2 (refused or blocked gives no sheets or sketch), S3 (sketch byte-identical to the Page_Pipeline), S4 (same input, same output; example id equals its plan), S5 (output validates against the published schema).
2. IF a property in the Property_Suite fails, THEN THE developer SHALL fix the code and SHALL NOT weaken the property or the test.
3. WHEN the igor MCP server from `.kiro/settings/mcp.json` is connected in the session, THE developer SHALL call `check_plan` then `get_sheets` for a night light with an LDR and an LED, and paste the calls and results in `docs/kiro-log.md`.
4. IF the igor MCP server is not connected, THEN THE developer SHALL say so in `docs/kiro-log.md` and call the tool handler through a short script, pasting that call and its result.

## Traceability

| Property | Requirements |
|---|---|
| S1 | 5.4 |
| S2 | 2.1, 2.2, 6.4 |
| S3 | 6.3 |
| S4 | 1.4, 8.1 |
| S5 | 8.5 |
