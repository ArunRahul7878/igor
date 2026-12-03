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

**Glossary additions for Requirements 13 to 24 (link extension):**

- **Plan_Link**: a URL of the form `<site>/check#plan=<text>` where `<text>` is the Link_Codec encoding of one plan.
- **Link_Codec**: the pure functions `encodePlanLink(plan)` and `decodePlanLink(text)` in `src/connect/plan-link.ts`. `src/connect` is chosen because the dependency direction in `.kiro/steering/structure.md` lets `connect` import `parts`, `rules` and `planner`, and `app/` may import `connect`, while `render` is not needed.
- **Link_Text**: the base64url encoding (RFC 4648 section 5, no padding) of the UTF-8 bytes of the plan JSON.
- **Link_Limit**: 16,000 characters of Link_Text.
- **Check_Page**: the `/check` page, in `app/check/`.
- **Paste_Box**: the text area on the Check_Page labelled "Paste its answer here."
- **Check_Button**: the "Check it" button on the Check_Page.
- **Paste_Path**: the code the Check_Button runs on the text in the Paste_Box (parse, unknown-part handling, `checkPlan`, fixes, refusals).
- **Site_Base**: the origin that prefixes links built by the Get_Sheets_Tool.
- **Hosted_Route**: the HTTP MCP route in `app/api/mcp`.
- **Stdio_Server**: `scripts/mcp-stdio.ts`.
- **Default_Site_Url**: `https://igor-arun-rahuls-projects.vercel.app`.
- **Local_Site_Url**: `http://localhost:3000`.
- **Library_Snapshot**: the list of file names and modified times under `data/parts/` and `data/plans/examples/` recorded at the last library load.
- **Load_Notice**: the one plain sentence in a tool result that names a card file that failed to load.
- **Part_Card_Check**: the npm script `check:part-card`.
- **Part_Card_Hook**: `.kiro/hooks/validate-part-card-on-save.json` and the copy in `power/breadboard-verified/`.
- **Add_A_Part_Guide**: `.kiro/steering/add-a-part.md` and `power/breadboard-verified/skills/add-a-part/SKILL.md`.
- **Link_Property_Suite**: the fast-check tests L1 to L5 in `tests/property/`, named like `l1-*.property.test.ts`.

**Glossary additions for Requirement 25 (hook loading):**

- **Hook_Files**: the five hook files in `.kiro/hooks/`, including the Part_Card_Hook.
- **Hooks_Panel**: the Agent Hooks panel of this Kiro version, which lists each hook with its state.
- **Hook_Editor**: the Kiro hook editor, which shows a "Hook enabled" setting for a hook.
- **Power_Hook_Copies**: the copies of hook files in `power/breadboard-verified/`, if any exist.
- **Hook_Session_Log**: the session log under `docs/` named in Requirement 23.3.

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

## Extension: links that carry a plan, live library, add-a-part kit

Requirements 13 to 24 extend the spec. Requirements 1 to 12 keep their text and numbers. Where a new requirement supersedes an old one, it says so.

### Requirement 13: Plan link codec

**User Story:** As an agent, I want to turn any plan into a link text and back, so that a link can carry the plan to the `/check` page.

#### Acceptance Criteria

1. WHEN `encodePlanLink` receives a plan, THE Link_Codec SHALL return Link_Text produced from the UTF-8 bytes of the plan JSON, with no compression.
2. IF the Link_Text of a plan is longer than the Link_Limit, THEN THE Link_Codec SHALL return a refusal that carries a plain reason stating the plan is too large for a link, and no Link_Text.
3. WHEN `decodePlanLink` receives Link_Text that encodes a JSON object, THE Link_Codec SHALL return that object as the plan.
4. IF the text given to `decodePlanLink` is not valid Link_Text, or does not decode to UTF-8, or is not valid JSON, or is not a JSON object, or is longer than the Link_Limit, THEN THE Link_Codec SHALL return a refusal that carries a plain reason and no plan.
5. THE Link_Codec SHALL encode and decode nothing except the plan JSON: no part card, no setting and no other field.
6. FOR ALL valid plans within the Link_Limit, `decodePlanLink(encodePlanLink(plan))` SHALL give a plan equal to the original (round-trip property L1).
7. THE Link_Codec SHALL be a pure module that imports no package that is not already in `package.json`, no `src/sheets` and no `src/render`, and uses no clock, randomness, network or AI call.

### Requirement 14: The Check_Page opens a Plan_Link

**User Story:** As a user, I want a link from an agent to open my plan on `/check` and check it, so that I get the same checks as if I had pasted the plan.

#### Acceptance Criteria

1. WHEN the Check_Page has mounted and the address holds `#plan=<text>`, THE Check_Page SHALL read the hash once.
2. WHEN the Check_Page decodes the hash into a plan, THE Check_Page SHALL put the plan JSON in the Paste_Box and run the Paste_Path on it.
3. THE Check_Page SHALL give a plan from a link the same checks, fixes, unknown-part handling and refusals the Paste_Path gives the same JSON pasted (property L2).
4. WHEN the Check_Page has read the hash, THE Check_Page SHALL remove the hash from the address.
5. IF the hash cannot be decoded, THEN THE Check_Page SHALL show one plain sentence saying the link is broken, SHALL leave the Paste_Box empty and SHALL keep every control of the page usable.
6. IF the address has no `#plan=` hash, THEN THE Check_Page SHALL behave as before this requirement.
7. THE Check_Page SHALL add no check, skip no check and write no verified flag for a plan that arrived by link.

### Requirement 15: get_sheets returns a link for every plan that has sheets

**User Story:** As an agent, I want a clickable link with every set of sheets, so that I can hand the user a link and not a paste instruction.

This requirement supersedes Requirement 7 and the `SheetsUrlView` shape `{ url: null, reason }` for a plan that has sheets. Requirement 7.2 no longer applies to a plan that has sheets. The `SheetsUrlView` type, the output schema `sheets` member and the adapter change accordingly.

#### Acceptance Criteria

1. WHEN the input is a `plan` and the outcome has sheets, THE Get_Sheets_Tool SHALL set `sheets.url` to `<Site_Base>/check#plan=<Link_Text>` for the Checked_Plan the sheets were made from.
2. WHEN the input is an `example_id` and the outcome has sheets, THE Get_Sheets_Tool SHALL set `sheets.url` to `<Site_Base>/sheets/<example id>`.
3. IF IGOR refuses the plan, or a blocker remains in the Checked_Plan, THEN THE Get_Sheets_Tool SHALL return no link, with the reason it already gives under Requirement 2.
4. IF the plan has sheets and the Link_Text is longer than the Link_Limit, THEN THE Get_Sheets_Tool SHALL return the sheets with `sheets.url` null and the plain reason from the Link_Codec.
5. FOR ALL inputs, THE Get_Sheets_Tool SHALL return a link exactly when it returns sheets, except for the case in 15.4 (property L4).
6. THE Get_Sheets_Tool SHALL keep Requirements 2, 3, 4, 5, 6 and 8 unchanged.
7. THE input and output schemas, the tool description in `src/connect/registry.ts`, `docs/connect.md`, the tool line in `README.md` and `scripts/prove-get-sheets.ts` SHALL describe the link as set out in Requirements 15 to 17.

### Requirement 16: Site_Base on the hosted route

**User Story:** As a user of the hosted server, I want links that point at the site I called, so that a link opens where the agent is running.

#### Acceptance Criteria

1. WHEN a tool call arrives on the Hosted_Route, THE Hosted_Route SHALL set the Site_Base to the origin of that request.
2. THE Sheets_Provider SHALL receive the Site_Base from the context built by the transport, so that `src/connect` reads no environment variable and no request object.
3. THE Hosted_Route SHALL keep its library cached as before this requirement.

### Requirement 17: Site_Base and local link on stdio

**User Story:** As a user of the stdio server, I want a public link and a local link, so that a part that exists only in my folder still opens.

#### Acceptance Criteria

1. WHERE the environment variable `IGOR_SITE_URL` is set and not empty on the Stdio_Server, THE Stdio_Server SHALL set the Site_Base to its value without a trailing slash.
2. WHERE `IGOR_SITE_URL` is not set or is empty, THE Stdio_Server SHALL set the Site_Base to the Default_Site_Url.
3. WHEN the Get_Sheets_Tool returns a link on the Stdio_Server, THE Get_Sheets_Tool SHALL also return `sheets.local_url`, the same path and Link_Text on the Local_Site_Url.
4. WHEN the Get_Sheets_Tool returns `sheets.local_url`, THE Get_Sheets_Tool SHALL also return one sentence saying that a part which exists only in this folder's library opens on a site started from this folder (`npm run dev`), not on the public site, until its card is merged.
5. WHERE the call arrives on the Hosted_Route, THE Get_Sheets_Tool SHALL return no `local_url` and no such sentence.

### Requirement 18: The stdio server sees new cards without a restart

**User Story:** As a user adding a part, I want the agent to find my new card on its next call, so that I do not restart the MCP server.

#### Acceptance Criteria

1. WHEN a tool call arrives on the Stdio_Server, THE Stdio_Server SHALL compare the file names and modified times under `data/parts/` and `data/plans/examples/` with the Library_Snapshot before the tool runs.
2. IF the comparison shows any added, removed or changed file, THEN THE Stdio_Server SHALL load the library again, record a new Library_Snapshot and run the tool on the new library.
3. IF the comparison shows no change, THEN THE Stdio_Server SHALL run the tool on the library it already holds, without reading any card.
4. IF a card file fails to parse or validate during a reload, THEN THE Stdio_Server SHALL keep the last good library, SHALL keep answering with it and SHALL add a Load_Notice naming the failed file to that call's result.
5. WHEN the failed file is fixed, THE Stdio_Server SHALL load the new library on the next call and add no Load_Notice (property L5).
6. THE Stdio_Server SHALL stay running after a failed reload.
7. THE Hosted_Route SHALL not reload the library between calls.

### Requirement 19: check:part-card script

**User Story:** As a person adding a part on Windows, I want one command that checks the whole card, so that the check does not depend on shell chaining.

#### Acceptance Criteria

1. THE repository SHALL provide the npm script `check:part-card`, run by a Node script through the TypeScript runner already in `package.json`, and using no shell chaining operator.
2. WHEN `check:part-card` runs, THE Part_Card_Check SHALL run, in this order, `generate:library`, `generate:prompt`, `generate:part-prompt`, `validate:data`, the fast tests, the four property files the Part_Card_Hook runs today, then `check:sketches`.
3. IF a step fails, THEN THE Part_Card_Check SHALL stop at that step, print the step name and exit with a non-zero code.
4. WHEN every step passes, THE Part_Card_Check SHALL print one plain summary line and exit with code 0.
5. THE Part_Card_Check SHALL run each property file with `npx vitest run --config vitest.property.config.mts <file>` and SHALL NOT run `npm run test:property`.
6. THE repository SHALL add no npm package.

### Requirement 20: Part card hook

**User Story:** As a person saving a card, I want the save hook to run on Windows PowerShell 5.1, so that a new card is checked after I save it.

#### Acceptance Criteria

1. THE Part_Card_Hook SHALL run only `npm run check:part-card`.
2. THE Part_Card_Hook SHALL contain no `&&`, no `;` chain and no pipe.
3. WHEN a card is saved in `data/parts/`, THE Part_Card_Hook SHALL give the library regeneration step a chance to run, because that step is inside the Part_Card_Check.
4. THE copy of the Part_Card_Hook in `power/breadboard-verified/` SHALL have the same command.
5. THE hook entry in `.kiro/hooks/validate-part-card-on-save.json` and the hook entry in its copy in `power/breadboard-verified/` SHALL each set a timeout of 300 seconds, because the Part_Card_Check takes longer than the 60 second default timeout.

### Requirement 21: Add-a-part guide

**User Story:** As a person adding a part, I want the guide to say what a new card needs, so that the first card I write passes.

#### Acceptance Criteria

1. THE Add_A_Part_Guide SHALL state that `pin_order` lists pin ids, not printed labels.
2. THE Add_A_Part_Guide SHALL state that a card with no typical current passes `validate:data` but makes `check_plan` return a blocker `DATA_MISSING` for every plan that uses it, that a sourced typical current is therefore required, and where to find one (the datasheet's electrical characteristics table or the vendor page).
3. THE Add_A_Part_Guide SHALL give one worked example of an active-low output card, with the fields that carry `active_level` low.
4. THE Add_A_Part_Guide SHALL explain that the `SUPPLY_MARGINAL` warning on the 3.3 V rail means the part's minimum supply is close to 3.3 V, and that it is a warning and not a blocker.
5. THE Add_A_Part_Guide SHALL state that no MCP restart is needed after saving a card on the Stdio_Server, and that the generate step is inside `check:part-card`.
6. THE Add_A_Part_Guide SHALL name `npm run check:part-card` as the check to run after editing a card, in place of the list of separate commands.

### Requirement 22: Property tests L1 to L5

**User Story:** As the owner, I want the link extension proven by property tests, so that I can trust it without reading the code.

#### Acceptance Criteria

1. THE Link_Property_Suite SHALL contain one fast-check file per property: L1 (round trip), L2 (a link never bypasses a check), L3 (invalid text gives a refusal, never a throw), L4 (link exactly when sheets) and L5 (a new card is found on the next stdio call, a broken card keeps the last good library).
2. FOR ALL valid plans, `decodePlanLink(encodePlanLink(plan))` SHALL equal the plan (property L1).
3. FOR ALL plans, the problems found after arriving by link SHALL equal the problems found when the same JSON is pasted (property L2).
4. FOR ALL text that is not a valid encoded plan, `decodePlanLink` SHALL return a refusal with a reason and SHALL NOT throw (property L3).
5. FOR ALL inputs, THE Get_Sheets_Tool SHALL return a link exactly when it returns sheets (property L4).
6. FOR ALL sequences of added valid and broken card files in a library folder, THE Stdio_Server SHALL find each valid card on its next call and SHALL answer with the last good library after a broken file (property L5).
7. IF a property in the Link_Property_Suite fails, THEN THE developer SHALL fix the code and SHALL NOT weaken the property or the test.

### Requirement 23: Live proof

**User Story:** As the owner, I want the extension shown working through the real MCP tools, so that I know which steps worked and which did not.

#### Acceptance Criteria

1. WHEN the work is complete, THE developer SHALL reconnect the `igor` MCP server once, then, for the ESP32 DevKit V1 with tilt switch SW-520D and the active buzzer, call `find_part` and `get_part`, write a plan in which the buzzer beeps while tilted, and call `check_plan`, `apply_fixes` and `get_sheets`, and print the link.
2. WHEN the first proof is done, THE developer SHALL add a card for a part the library lacks (one signal pin, 3.3 V to 5 V supply), save it, let the Part_Card_Hook run, and without restarting call `find_part` and then `get_sheets` for a plan that uses it, and print both links.
3. THE developer SHALL write what happened, including failures, to a session log under `docs/`, saying plainly which steps were seen working and which were not.
4. THE developer SHALL NOT mark any card verified.

### Requirement 24: Constraints and out of scope

**User Story:** As a maintainer, I want the limits of this extension written down, so that it changes only what it should.

#### Acceptance Criteria

1. THE extension SHALL NOT change `src/rules`, `src/planner` or `firmware/`.
2. THE extension SHALL NOT change `src/connect/boundary.test.ts`, `src/sheets` or `src/bridge`.
3. THE extension SHALL add no npm package, no API key and no model name.
4. WHEN the developer needs a change outside the files named in Requirements 13 to 23, THE developer SHALL stop and say so.
5. THE developer SHALL run only `npm`, `npx`, `git` and `node` commands, one simple command per call, with no pipe and no `&&`.
6. THE developer SHALL NOT run `npm run test:property` on this computer, and SHALL run only touched property files with `npx vitest run --config vitest.property.config.mts <files>`.
7. BEFORE each push, THE developer SHALL pass `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build` and `npm run check:sketches`.
8. THE developer SHALL commit after each task and push with `git push origin HEAD:ai-route`, and SHALL NOT push to `main`.

### Requirement 25: Hook files load enabled

**User Story:** As a developer, I want every hook in `.kiro/hooks` to load enabled in this Kiro version, so that the save and prompt hooks run when I expect them to.

#### Acceptance Criteria

1. THE developer SHALL determine why the Hooks_Panel lists all Hook_Files as "(disabled)" while the Hook_Editor shows "Hook enabled" on, by comparing the existing Hook_Files with the hook file format this Kiro version expects, using the Kiro documentation or the web where the files alone do not settle it.
2. WHEN the cause is found, THE developer SHALL change all five Hook_Files so that the Hooks_Panel lists each of them as enabled.
3. THE developer SHALL keep the trigger and the command intent of each Hook_File unchanged, except for the changes to the Part_Card_Hook set out in Requirement 20.
4. WHERE Power_Hook_Copies exist, THE developer SHALL apply the same fix to each Power_Hook_Copy.
5. WHEN the fix is complete, THE developer SHALL state in the Hook_Session_Log what was wrong in the Hook_Files and what changed in each file.
6. IF the Hooks_Panel still lists a Hook_File as disabled after the fix, THEN THE developer SHALL record that file and the observed state in the Hook_Session_Log and SHALL NOT report the fix as complete.
7. THE developer SHALL make the change in Hook_Files and Power_Hook_Copies only, and SHALL NOT change any other file for this requirement.

## Traceability

| Property | Requirements |
|---|---|
| S1 | 5.4 |
| S2 | 2.1, 2.2, 6.4 |
| S3 | 6.3 |
| S4 | 1.4, 8.1 |
| S5 | 8.5 |
| L1 | 13.6, 22.2 |
| L2 | 14.2, 14.3, 14.7, 22.3 |
| L3 | 13.4, 14.5, 22.4 |
| L4 | 15.1, 15.2, 15.3, 15.5, 22.5 |
| L5 | 18.2, 18.4, 18.5, 22.6 |

Requirements 20.5 (hook timeout) and 25 (hook loading) have no fast-check property. They are checked by reading the hook files and by observing the Hooks_Panel, and the result is recorded in the Hook_Session_Log.
