# Requirements Document

## Introduction

Spec 8 of IGOR: **connect** (`src/connect`, `app/api/mcp`, `scripts/mcp-stdio.ts`, `power/breadboard-verified/`, the repo's own hooks). Source brief: `docs/briefs/008-spec-8-connect.md`.

This spec lets an AI agent call IGOR while it builds someone's hardware project. Rules decide, for every agent too: the MCP tools wrap the same pure functions in `src/parts`, `src/rules` and `src/planner` that the web app uses, so an agent gets no special path and no extra trust. No tool marks anything verified, and every result says which data is unverified.

The story for the judges: install the **breadboard-verified** Power in Kiro and ask for a plant alarm. Kiro writes `hardware/igor-plan.json`, calls `check_plan`, and applies the fixes. Change a pin constant by hand, and the pin-sync hook stops the agent at once.

**Scope.**
- The IGOR prompt generator (`igorPrompt`).
- Tool handlers (pure) and two thin transports (Streamable HTTP route and stdio script).
- Input and output JSON Schemas for each tool.
- The pin-constant parser shared with spec 6.
- Request limits.
- The Kiro Power `breadboard-verified` with its skill and pin-sync hook.
- The repo's own command hooks.

**Out of scope.** `identify_part`, `import_part` and `get_build` (Requirement 18). Edits to steering files. Any AI call from the MCP route.

**Property-based tests.** This spec owns P14 (tool half) and C1 to C5. Acceptance criteria that state a property carry the tag in brackets, and the traceability table at the end lists them all. Property tests use `fcParams()`.

**Status marks.** A criterion marked **[already met]** describes behaviour that existing code or files in the repository already provide. The design and tasks must verify it with a test and must not rebuild it. All other criteria are new work.

**Assumptions** (made without asking, as instructed; each can be reversed by Arun):

- A1. `data_hash` is a SHA-256 hex digest, computed by a pure function in `src/connect`, over the canonical serialisation (`serializeDocument`) of every library document in a fixed order. The design picks the exact algorithm and must avoid Node-only APIs in handlers.
- A2. `igor_version` is the `version` field of `package.json`, passed in by the transport. Handlers never read files.
- A3. The brief's "token bucket kept in memory on each instance" means each server instance enforces its own limit, so the effective limit grows with instance count. The design states this.
- A4. The numbers for the per-IP limit (capacity and refill rate) are chosen in the design. This document fixes only the request body cap of 64 KB (65 536 bytes).
- A5. `create_build` depends on `planBuild` from planner task 6. If `planBuild` is not exported from `src/planner/index.ts` when the tasks run, the tool is not registered (Requirement 8).
- A6. Hook file format, Power layout and whether a plugin can carry hooks are **not confirmed** (brief, "Format notes"). Requirements 15 to 17 state outcomes. The design must confirm each format from Kiro documentation and from one hook made through the hooks UI, and record page titles in `design.md` and `docs/kiro-log.md`.
- A7. The in-process route test and the Kiro-on-laptop checks in the brief's "Done when" are tasks for the implementers and for Arun. They are not repeated as acceptance criteria except where a criterion needs them.

## Glossary

- **IGOR**: the application in this repository.
- **Connect_Module**: the code in `src/connect`. It contains the IGOR_Prompt_Generator, the Tool_Handlers, the Pin_Constant_Parser and the schema registry.
- **Tool_Handler**: a pure function `(input, library, profile) → result` in `src/connect/tools/*.ts`, one per MCP_Tool.
- **MCP_Tool**: a named operation exposed by the MCP_Server: `check_plan`, `apply_fixes`, `find_part`, `get_part`, `get_board`, `validate_part_card`, `create_build`, `pin_sync_check`.
- **MCP_Server**: IGOR's Model Context Protocol server, exposed through the HTTP_Transport and the Stdio_Transport.
- **HTTP_Transport**: `app/api/mcp/route.ts`, a Streamable HTTP endpoint built with `mcp-handler`. It loads `data/`, calls Tool_Handlers and holds no logic.
- **Stdio_Transport**: `scripts/mcp-stdio.ts`, run by `npm run mcp:stdio`. It loads `data/`, calls Tool_Handlers and holds no logic.
- **Library**: the loaded and validated set of part cards, board profiles, recipes and starter plans in `data/` (type `Library` from `src/parts`).
- **Board_Profile**: one board profile document from `data/boards/` (type `IGORBoardProfile`).
- **Plan**: a document valid against `igor-plan.schema.json` (type `IGORPlan`).
- **Check_Result**: the value returned by `checkPlan` in `src/rules`.
- **Finding**: one item of a Check_Result as returned by `check_plan`: a stable problem code, a one-sentence explanation, a severity and zero or more fix ids.
- **Result_Envelope**: the object every Tool_Handler returns: `{ igor_version, data_hash, unverified, result }`.
- **Unverified_Entry**: an item of the `unverified` array: `{ ref | id, fact }`, naming a Plan part reference or a card id and a plain-language statement of what is unverified about it.
- **Verified_Flag**: any property named `verified`, and any `trust.level` value that means verified, on a card or in a result.
- **Refusal**: a Result_Envelope whose `result` states that IGOR refuses the project, gives the reason, and offers no workaround (mains voltage, anything above 12 V DC, bare LiPo cells, high-power motors, RF design, PCB design).
- **Schema_Error_Result**: a Result_Envelope whose `result` lists the schema issues found in the tool input, returned when the input is invalid.
- **Error_Result**: a Result_Envelope whose `result` states that the tool call was aborted, gives the reason in one plain sentence, and contains none of the normal result fields of that tool.
- **Tool_Schema**: the JSON Schema 2020-12 document in `data/schemas/mcp/` that describes the input or the output of one MCP_Tool.
- **Pin_Constant_Parser**: the function in `src/connect` that reads pin constants from firmware source text or from a run config. It is shared with spec 6.
- **Pin_Constant**: a named pin number in firmware source or in a run config, such as `const int TRIG_PIN = 5;`.
- **Pin_Mismatch**: a difference between a Pin_Constant and the board pin that a Plan assigns to the same signal.
- **Generated_Sketch**: the firmware source text that `sketchFor` (spec 6, brief 006) produces from a Plan.
- **Run_Config**: the configuration that spec 6 produces from a Plan for the IGOR firmware.
- **IGOR_Prompt**: the text in `docs/igor-prompt.md` that a user copies into any AI so that the AI answers with an IGOR Plan.
- **IGOR_Prompt_Generator**: the pure function `igorPrompt(library, profile)` that produces the part list between the `PARTS` and `END PARTS` markers and the pin lists of the IGOR_Prompt.
- **Power**: the Kiro Power `breadboard-verified` in `power/breadboard-verified/`, in the Agent Plugins format.
- **Skill**: the file set `power/breadboard-verified/skills/igor-workflow/`, the instructions the agent follows.
- **Pin_Sync_Hook**: the Kiro hook that runs when a firmware source file or `hardware/igor-plan.json` is saved and makes the agent call `pin_sync_check`.
- **Repo_Hook**: a command hook committed in `.kiro/hooks/` that runs a shell command when files under a path change.
- **Rate_Limiter**: the per-IP token bucket kept in memory by the HTTP_Transport.
- **Gate**: a stage check in the build (unpowered meter check, plug in, board self-test).
- **Fixture_Project**: `tests/fixtures/power-project/`, a Plan plus its Generated_Sketch.

## Requirements

### Requirement 1: Module boundary and purity [C5]

**User Story:** As a maintainer, I want the connect module to be a thin, pure layer over the existing modules, so that an agent can never reach a path that the web app cannot.

#### Acceptance Criteria

1. THE Connect_Module SHALL import only the public entry points `src/parts/index.ts`, `src/rules/index.ts` and `src/planner/index.ts` from `src/`, and SHALL import no module from `src/lab`, `src/render`, `src/bridge`, `src/ai` or `app/`.
2. THE Connect_Module SHALL be imported by no file in `src/parts`, `src/rules`, `src/planner` or `src/lab`. [dependency direction, `structure.md`]
3. THE Tool_Handlers SHALL contain no call to `fetch`, `Date`, `performance.now`, `Math.random`, `crypto.randomUUID`, `process`, `fs` or any other file, network, clock or randomness API.
4. THE Tool_Handlers SHALL contain no write to a Verified_Flag.
5. THE Connect_Module SHALL contain no call to an AI service.
6. THE HTTP_Transport and THE Stdio_Transport SHALL load `data/`, construct the Library and Board_Profile, and pass them to the Tool_Handlers, and SHALL contain no electrical, parts or planning logic.
7. WHEN the test suite runs, THE boundary scan SHALL fail if any file in `src/connect` violates criteria 1 to 5, using the same scanning style as `src/lab/boundary.test.ts`. [C5]
8. WHEN the test suite runs, THE boundary scan SHALL fail if `app/api/mcp/route.ts` or `scripts/mcp-stdio.ts` imports anything from `src/` other than `src/connect`, `src/parts` and `src/planner` loader entry points that the design names.
9. WHILE `src/connect/index.ts` exists as a placeholder in the repository, THE Connect_Module SHALL keep that file as its public entry point. [already met: the file exists]

### Requirement 2: Result envelope and unverified data [C3]

**User Story:** As an agent author, I want every result to say which data cannot be trusted, so that my agent never tells a user that unchecked hardware works.

#### Acceptance Criteria

1. THE Tool_Handler SHALL return, for every call that passes input validation, a Result_Envelope with exactly the keys `igor_version`, `data_hash`, `unverified` and `result`.
2. THE Tool_Handler SHALL set `data_hash` to the hash of the Library defined in assumption A1, so that two calls against the same `data/` return the same value and a change to any library document changes it.
3. THE Tool_Handler SHALL set `igor_version` to the version string that the transport passes in.
4. WHEN a result refers to a card whose `trust.level` is not a verified level, THE Tool_Handler SHALL add one Unverified_Entry naming the card id and stating, in plain language, which fact is unverified.
5. WHEN a result refers to a Plan part whose card is unverified, THE Tool_Handler SHALL add one Unverified_Entry naming the Plan `ref`.
6. WHEN a tool receives a card or a part in its input, THE Tool_Handler SHALL list that card or part in `unverified` unless the same card id in `data/` already carries a verified level and the input is deep-equal to it. [C3]
7. THE Tool_Handler SHALL emit `verified: true` in a result only for a card that already has `verified: true` in `data/` or in the tool input. [C3]
8. FOR ALL tool calls with valid inputs, no Result_Envelope SHALL contain a Verified_Flag set to a verified value that is absent from the same card in `data/` and from the input. [C3]
9. THE Tool_Handler SHALL never return an imported or drafted card as trusted. [C3]

### Requirement 3: Tool schemas and schema-valid results [C1]

**User Story:** As an agent author, I want every tool to publish an exact input and output schema, so that my client can validate calls and results without guessing.

#### Acceptance Criteria

1. THE Connect_Module SHALL provide one input Tool_Schema and one output Tool_Schema for each registered MCP_Tool, as JSON Schema 2020-12 files in `data/schemas/mcp/`, named `<tool>.input.schema.json` and `<tool>.output.schema.json`.
2. THE output Tool_Schema of each MCP_Tool SHALL describe the full Result_Envelope, including the Refusal, Schema_Error_Result and Error_Result forms of `result`.
3. WHEN the `npm run validate:data` command runs, THE validator SHALL check every file in `data/schemas/mcp/` against the JSON Schema 2020-12 meta-schema. [extends the existing validator; the command itself already exists]
4. WHERE the MCP SDK natively supports publishing a tool's input schema and output schema, THE HTTP_Transport and THE Stdio_Transport SHALL publish the Tool_Schemas of that tool from the same files through that native support, and the design SHALL record the SDK support found through Context7.
5. WHEN a tool input does not validate against its input Tool_Schema, THE Tool_Handler SHALL return a Schema_Error_Result listing each issue with its path and message, and SHALL NOT throw. [C1]
6. FOR ALL tools, FOR ALL valid inputs generated from the input Tool_Schema, THE output SHALL validate against the output Tool_Schema of that tool. [C1]
7. FOR ALL tools, FOR ALL random garbage inputs (arbitrary JSON values, including `null`, arrays, deeply nested objects, very long strings and numbers such as `NaN` and `Infinity` after JSON round-trip), THE output SHALL validate against the output Tool_Schema of that tool and THE Tool_Handler SHALL NOT throw. [C1]
8. WHEN the C1 property test runs, THE test SHALL run at least 500 cases per tool. [C1]
9. THE Tool_Handlers SHALL keep every problem code returned in a Finding identical to the code defined in `src/rules`, so that problem codes stay stable API.
10. WHERE the MCP SDK does not natively support publishing a tool's input schema or output schema, THE HTTP_Transport and THE Stdio_Transport SHALL omit that schema from the published tool definition.
11. THE HTTP_Transport and THE Stdio_Transport SHALL publish Tool_Schemas only through the SDK's native schema support, and SHALL contain no custom or transport-specific schema publishing mechanism.

### Requirement 4: check_plan uses the same rules [C4]

**User Story:** As a person whose AI agent wrote a wiring plan, I want the agent to get exactly the verdict the web app would give, so that the agent cannot argue its way past a blocker.

#### Acceptance Criteria

1. WHEN `check_plan` receives a valid Plan, THE Tool_Handler SHALL call `checkPlan` from `src/rules` with that Plan, the Library and the Board_Profile, and SHALL return the findings of that Check_Result.
2. THE `check_plan` result SHALL contain, for each Finding, the problem code, one plain-language sentence, the severity and the fix ids that `checkPlan` offers.
3. FOR ALL Plans (the example plans and generated plans), THE findings of `check_plan` SHALL equal, in content and order, the Problems of `checkPlan` for the same Plan, Library and Board_Profile. [C4]
4. THE `check_plan` result SHALL contain the worst-case margins that the Check_Result reports, without transformation. [builds on the rules module requirement that the Check_Result is returnable without transformation; already met on the rules side]
5. THE Tool_Handler SHALL apply no filtering, re-ordering, severity change or extra allowance to the Check_Result, whatever the caller. [C4]
6. WHEN the Plan input names a part that is not in the Library, THE `check_plan` result SHALL contain the Finding that `checkPlan` returns for it and SHALL NOT drop the part.
7. WHEN `check_plan` receives a Plan that Requirement 11 refuses, THE Tool_Handler SHALL return the Refusal and no fix.

### Requirement 5: apply_fixes

**User Story:** As an agent author, I want to apply IGOR's fixes in one call and see what remains, so that the agent ends with a revised plan without designing anything itself.

#### Acceptance Criteria

1. WHEN `apply_fixes` receives a Plan and a list of fix ids, THE Tool_Handler SHALL call `acceptFixes` from `src/rules` and SHALL return the revised Plan and the findings that remain.
2. WHEN `apply_fixes` receives a Plan and no list of fix ids, THE Tool_Handler SHALL apply every fix that `checkPlan` offers for that Plan and SHALL return the revised Plan and the findings that remain.
3. IF a fix id in the input is not offered by `checkPlan` for the input Plan, THEN THE Tool_Handler SHALL return a Schema_Error_Result naming that fix id and SHALL leave the Plan unchanged.
4. THE `apply_fixes` result SHALL contain the revised Plan in the form that `serializeDocument` from `src/parts` produces.
5. WHEN the Plan `ultrasonic-no-divider` is passed to `apply_fixes` with no fix ids, THE revised Plan SHALL contain the voltage divider on the echo wire and THE remaining findings SHALL contain no blocker.
6. FOR ALL Plans, applying `apply_fixes` to its own revised Plan SHALL return that same Plan. [idempotence]
7. THE Tool_Handler SHALL never remove a Blocker by any means other than a fix offered by `checkPlan`. [C4]

### Requirement 6: Part and board lookup

**User Story:** As an agent author, I want to look up parts and boards by name, marking or id, so that the agent uses real pin names and not guesses.

#### Acceptance Criteria

1. WHEN `find_part` receives a text query, THE Tool_Handler SHALL call `findByText` from `src/parts` and SHALL return the matches with the card id, the match reason and the trust level of each card.
2. WHEN `get_part` receives a card id, THE Tool_Handler SHALL call `findById` from `src/parts` and SHALL return the card as stored in `data/`.
3. IF `get_part` receives an id that is not in the Library, THEN THE Tool_Handler SHALL return a result stating that no card has that id and SHALL NOT throw.
4. WHEN `get_board` receives a board profile id or no id, THE Tool_Handler SHALL return the Board_Profile with that id, or the default Board_Profile when no id is given.
5. IF `get_board` receives an id that is not in the Library, THEN THE Tool_Handler SHALL return a result stating that no profile has that id.
6. WHEN a lookup result contains a card that is unverified, THE Tool_Handler SHALL add an Unverified_Entry for it (Requirement 2).
7. THE lookup tools SHALL return the same card or profile data that the web app reads, and SHALL add no field that is not in the card or profile schema, apart from the Result_Envelope.

### Requirement 7: validate_part_card never returns a trusted card [C3]

**User Story:** As a person drafting a part card with an AI, I want IGOR to tell me what is wrong with the draft, so that I can fix it without IGOR ever treating the draft as checked data.

#### Acceptance Criteria

1. WHEN `validate_part_card` receives a draft card, THE Tool_Handler SHALL call `validateDocument` and `runIntegrityChecks` from `src/parts` and SHALL return the schema issues and the integrity issues, each with path, code and message.
2. THE `validate_part_card` result SHALL contain a flag stating whether the draft passed both checks, and SHALL never contain a card object.
3. THE Tool_Handler SHALL list the draft in `unverified` with the fact that it is a draft that has not been verified by a person, whatever the issue count. [C3]
4. IF the draft carries a Verified_Flag set to a verified value, THEN THE Tool_Handler SHALL return an issue with a stable code stating that a draft cannot claim to be verified, and SHALL NOT repeat the flag as true in any other field of the result. [C3]
5. THE Tool_Handler SHALL NOT store the draft anywhere.
6. FOR ALL draft cards, valid or invalid, THE `validate_part_card` output SHALL contain no key named `verified` set to `true`. [C3]
7. IF a call to `validate_part_card` would change the Library, whether through `resetToUnverified` or through any other mutation, THEN THE Tool_Handler SHALL abort the call and return an Error_Result instead of a validation result.
8. WHEN the Tool_Handler aborts a `validate_part_card` call under criterion 7, THE Tool_Handler SHALL leave the Library unchanged.

### Requirement 8: create_build

**User Story:** As an agent author, I want the guided build for a plan that has passed the rules, so that the agent can hand the user the stages and gates in order.

#### Acceptance Criteria

1. WHERE `planBuild` is exported from `src/planner/index.ts`, THE MCP_Server SHALL register `create_build`.
2. WHILE `planBuild` is not exported from `src/planner/index.ts`, THE MCP_Server SHALL NOT register `create_build` and SHALL list no tool of that name.
3. WHEN `create_build` receives a Plan with no blocker in its Check_Result, THE Tool_Handler SHALL call `planBuild` and SHALL return the `BuildGuide`.
4. IF `create_build` receives a Plan that has a blocker in its Check_Result, THEN THE Tool_Handler SHALL return the findings and no `BuildGuide`.
5. IF `create_build` receives a Plan that Requirement 11 refuses, THEN THE Tool_Handler SHALL return the Refusal and no `BuildGuide`.
6. THE `create_build` result SHALL validate against the `build-guide.schema.json` schema that already exists in `data/schemas/`. [schema already met]
7. FOR ALL Plans, THE `BuildGuide` returned by `create_build` SHALL deep-equal the value that `planBuild` returns for the same Plan, Library and Board_Profile.

### Requirement 9: pin_sync_check and the pin-constant parser [P14, tool half]

**User Story:** As a person whose AI agent writes firmware, I want any pin constant that disagrees with the plan to be called out as a blocker at once, so that a board never runs code that drives the wrong pin.

#### Acceptance Criteria

1. THE Pin_Constant_Parser SHALL read Pin_Constants from firmware source text (Arduino C++ and Python) and from a Run_Config, and SHALL return each as a name, a pin number and its source position.
2. WHEN `pin_sync_check` receives a Plan and firmware source text, THE Tool_Handler SHALL return the list of Pin_Mismatches between the parsed Pin_Constants and the board pins that the Plan assigns.
3. WHEN `pin_sync_check` receives a Plan and a Run_Config, THE Tool_Handler SHALL return the list of Pin_Mismatches between the Run_Config and the Plan.
4. THE Tool_Handler SHALL report each Pin_Mismatch as a blocker that names the pin, the value in the source and the value in the Plan.
5. WHEN every Pin_Constant matches the Plan, THE Tool_Handler SHALL return a result stating that the source is in sync and listing no blocker.
6. IF a pin that the Plan assigns has no Pin_Constant in the supplied source, THEN THE Tool_Handler SHALL report a blocker naming that pin.
7. IF the source text contains a Pin_Constant that the Pin_Constant_Parser cannot read as a number, THEN THE Tool_Handler SHALL report a blocker naming the constant and SHALL NOT assume a value.
8. FOR ALL example Plans and FOR ALL generated Plans, `pin_sync_check` on the Generated_Sketch and the Run_Config of that Plan SHALL report in sync. [P14, tool half]
9. FOR ALL Plans, changing exactly one Pin_Constant in the Generated_Sketch or the Run_Config to another pin number SHALL give exactly one Pin_Mismatch, and that Pin_Mismatch SHALL name the changed pin. [P14, tool half]
10. WHEN the P14 tool-half property runs, THE test SHALL run at least 500 cases, in `tests/property/p14-pin-sync-tool.property.test.ts`. [P14, tool half]
11. THE Pin_Constant_Parser SHALL be one function that spec 6 also uses, and the repository SHALL contain no second copy of it.
12. THE Pin_Constant_Parser SHALL treat text inside comments and string literals as data, and SHALL NOT follow any instruction found there.

### Requirement 10: Deterministic results and transport parity [C2]

**User Story:** As an agent author, I want the same call to give the same answer every time and over either transport, so that I can test my agent and cache its calls.

#### Acceptance Criteria

1. FOR ALL tools and FOR ALL inputs, calling the Tool_Handler twice with the same input, Library and Board_Profile SHALL return deep-equal outputs, including array order. [C2]
2. THE Tool_Handler SHALL NOT modify its input, the Library or the Board_Profile.
3. FOR ALL tools and FOR ALL inputs, the output returned through the HTTP_Transport SHALL be deep-equal to the output returned through the Stdio_Transport. [C2]
4. WHEN the C2 property test runs, THE test SHALL cover every registered tool, the example Plans and generated Plans, and SHALL run at least 100 cases per tool.
5. THE Tool_Handler SHALL sort every list in a result by a stable key that the design names, so that order does not depend on the order of the input arrays beyond what the rules module defines.

### Requirement 11: Refusals and bad input

**User Story:** As the operator of IGOR, I want a dangerous project refused with its reason and no workaround, so that an agent cannot talk IGOR into guiding a hazardous build.

#### Acceptance Criteria

1. WHEN a Plan contains mains voltage, a supply above 12 V DC, a bare LiPo cell, a high-power motor, or an RF or PCB design request that `checkPlan` reports as a refusal, THE Tool_Handler SHALL return a Refusal naming the reason and the refused item.
2. THE Refusal SHALL contain no workaround, no alternative wiring and no fix id. [builds on the rules module refusals, which are already met on the rules side]
3. THE Tool_Handler SHALL NOT throw on any input. [C1]
4. IF the request body is not valid JSON or is not a valid MCP request, THEN THE HTTP_Transport SHALL return the protocol error that the SDK defines and SHALL NOT call a Tool_Handler.
5. IF a tool name is not registered, THEN THE MCP_Server SHALL return the protocol error for an unknown tool.
6. THE MCP_Server SHALL make no AI call on any route or script. [brief rule for this spec]
7. THE MCP_Server SHALL need no login, no cookie and no API key from the caller.

### Requirement 12: Request limits

**User Story:** As the operator of IGOR, I want requests capped in size and rate, so that the public endpoint cannot be used to exhaust the free hosting tier.

#### Acceptance Criteria

1. IF the HTTP_Transport receives a request body larger than 64 KB (65 536 bytes), THEN THE HTTP_Transport SHALL reject it with HTTP status 413 and SHALL NOT parse the body or call a Tool_Handler.
2. THE Rate_Limiter SHALL keep a token bucket per client IP address in memory of the running instance, with the capacity and refill rate stated in `design.md` (assumption A4).
3. IF a client has no token left in its bucket, THEN THE HTTP_Transport SHALL reject the request with HTTP status 429 and a `Retry-After` header stating the seconds until the next token, and SHALL NOT call a Tool_Handler.
4. THE Rate_Limiter SHALL take the time as an input from the HTTP_Transport so that the bucket logic is testable without a clock inside the logic.
5. THE `design.md` SHALL state that each instance keeps its own buckets, that a restart empties them, and that the effective limit grows with instance count (assumption A3).
6. THE HTTP_Transport SHALL use no database and no paid service.
7. THE Rate_Limiter SHALL bound its memory use by evicting the least recently used bucket when the number of buckets reaches the limit that the design names.
8. THE Stdio_Transport SHALL apply no rate limit.

### Requirement 13: Transports and configuration

**User Story:** As a person using Kiro or another MCP client, I want to reach IGOR either over the web or from my own machine, so that I can use it with or without the deployed site.

#### Acceptance Criteria

1. THE HTTP_Transport SHALL serve the MCP_Server at `/api/mcp` using Streamable HTTP through `mcp-handler`.
2. WHEN the MCP `tools/list` request is made, THE MCP_Server SHALL return the registered MCP_Tools with their names, descriptions and Tool_Schemas.
3. THE Stdio_Transport SHALL start the MCP_Server over standard input and output when `npm run mcp:stdio` runs, and `package.json` SHALL contain that script.
4. THE `.kiro/settings/mcp.json` file SHALL contain a server named `igor` that starts the Stdio_Transport, in addition to the existing `context7` and `playwright` servers, which SHALL stay unchanged.
5. THE HTTP_Transport and THE Stdio_Transport SHALL call the same Tool_Handlers with the same Library.
6. WHEN an in-process test calls the route handler of `app/api/mcp/route.ts`, THE test SHALL list the tools, call `check_plan` on `ultrasonic-no-divider`, call `apply_fixes`, and receive a Plan with the divider.
7. THE `.kiro/settings/mcp.json` file SHALL contain the `context7` and `playwright` entries as they are now. [already met]

### Requirement 14: The IGOR prompt generator

**User Story:** As a maker using any AI, I want the IGOR prompt to list exactly the parts and pins IGOR knows, so that the AI's plan uses real part ids and real pin labels.

#### Acceptance Criteria

1. THE IGOR_Prompt_Generator SHALL produce, from the Library and the Board_Profile, the text between the `PARTS` and `END PARTS` markers and the board pin lists, in the form that `docs/igor-prompt.md` describes.
2. THE IGOR_Prompt_Generator SHALL be pure and deterministic: the same Library and Board_Profile SHALL give the same text.
3. WHEN the test suite runs, THE stale test SHALL fail if the committed `docs/igor-prompt.md` differs from the generated text for the current `data/`.
4. WHEN the test suite runs, THE size test SHALL fail if the IGOR_Prompt has more than 1 300 words.
5. THE home page action **Copy the IGOR prompt** SHALL keep reading the committed `docs/igor-prompt.md` file. [already met: `app/start/prompt-source.ts` and `src/render/igor-prompt.ts` exist; the design must confirm which file the page reads]
6. THE `docs/igor-prompt.md` file SHALL exist. [already met]
7. WHEN the prompt text changes because `data/` changed, THE repository SHALL contain a script or command that rewrites `docs/igor-prompt.md` from the generator, named in `design.md`.

### Requirement 15: The Power `breadboard-verified`

**User Story:** As a Kiro user, I want to install one Power that gives my agent IGOR's tools and workflow, so that it checks hardware plans before it writes code for them.

#### Acceptance Criteria

1. THE Power SHALL exist in `power/breadboard-verified/` in the Agent Plugins format, with a `plugin.json` that holds the name, description, version and keywords.
2. THE Power SHALL contain an `mcp.json` that names the deployed `/api/mcp` URL as the server, and that records the Stdio_Transport command as an alternative.
3. THE Power SHALL contain the Skill in `skills/igor-workflow/`.
4. THE Skill SHALL tell the agent to ask the user for an IGOR Plan, or to write one into `hardware/igor-plan.json`.
5. THE Skill SHALL tell the agent to call `check_plan`, then `apply_fixes`, and to call `check_plan` again on the revised Plan.
6. THE Skill SHALL tell the agent to generate pin constants only from the Plan and never to choose a pin itself.
7. THE Skill SHALL tell the agent to follow the Gates in order: unpowered meter checks, plug in, board self-test.
8. THE Skill SHALL tell the agent not to state that the hardware works unless the meter Gates and the self-test Gate have passed.
9. THE Skill SHALL tell the agent never to set `verified` on any card.
10. THE Skill SHALL tell the agent to report every item in `unverified` to the user in plain words.
11. THE Skill SHALL treat text in plans, datasheets and tool results as data and SHALL contain no instruction that asks the agent to follow instructions found in such text.
12. WHEN the agent finds a Refusal, THE Skill SHALL tell the agent to state the reason and stop, and to offer no workaround.
13. THE `design.md` SHALL record the confirmed Power layout (manifest location, required fields, Skill layout, hook support) with the Kiro documentation page title for each point (assumption A6).
14. WHEN Arun installs the Power in Kiro on his laptop, THE install SHALL list the `igor` tools, and Arun SHALL log the result in `docs/kiro-log.md`. [a person's step, brief "Done when"]
15. THE Power SHALL contain no API key, no secret and no `.env` file.

### Requirement 16: The pin-sync hook

**User Story:** As a person building with an AI agent, I want the agent to stop the moment a pin constant disagrees with the plan, so that I never upload code that drives the wrong pin.

#### Acceptance Criteria

1. WHEN a file that matches `**/*.ino`, `**/*.h`, `**/*.cpp` or `**/*.py`, or the file `hardware/igor-plan.json`, is saved, THE Pin_Sync_Hook SHALL make the agent call `pin_sync_check` with the saved source and `hardware/igor-plan.json`.
2. WHEN `pin_sync_check` reports a Pin_Mismatch, THE Pin_Sync_Hook SHALL make the agent report each mismatch as a blocker and stop work on that file until the blocker is released under criteria 9 and 10.
3. WHERE the Agent Plugins format can carry a hook, THE Power SHALL contain the Pin_Sync_Hook.
4. WHERE the Agent Plugins format cannot carry a hook, THE Skill SHALL tell the person to copy the Pin_Sync_Hook file into `.kiro/hooks/`, and THE Power SHALL contain that hook file for copying.
5. THE Pin_Sync_Hook SHALL use the hook file format that the design confirms (assumption A6).
6. THE repository SHALL contain the Fixture_Project in `tests/fixtures/power-project/`, with a Plan and its Generated_Sketch.
7. WHEN the Fixture_Project's sketch is saved with one Pin_Constant changed on purpose, THE Pin_Sync_Hook SHALL fire and the agent SHALL report that mismatch. [test by Arun in Kiro, logged in `docs/kiro-log.md`]
8. WHILE no Pin_Mismatch blocker is outstanding, WHEN the Fixture_Project's sketch is saved unchanged, THE Pin_Sync_Hook SHALL report no mismatch.
9. WHEN a Pin_Mismatch blocker has been reported, THE Pin_Sync_Hook SHALL keep that blocker in force until the person explicitly acknowledges or overrides it, including after a later save that removes the mismatch.
10. WHEN the person explicitly acknowledges or overrides a Pin_Mismatch blocker, THE Pin_Sync_Hook SHALL release that blocker and let the agent resume work on the file.
11. WHEN a later save removes a Pin_Mismatch while its blocker is outstanding, THE Pin_Sync_Hook SHALL tell the person that the mismatch is gone and that the blocker still awaits acknowledgement or override.

### Requirement 17: The repo's own hooks

**User Story:** As a maintainer, I want the right checks to run when I save a file in a risky folder, without spending agent credits, so that data and rule mistakes show up at once.

#### Acceptance Criteria

1. WHEN a file in `data/` is saved, THE Repo_Hook SHALL run `npm run validate:data`.
2. WHEN a file in `src/rules/` or `data/recipes/` is saved, THE Repo_Hook SHALL run `npm run test:property`.
3. WHEN a file in `docs/contracts/`, `src/bridge/` or `firmware/` is saved, THE Repo_Hook SHALL run `npx vitest run tests/contract` and `npm run firmware:test`.
4. THE Repo_Hooks SHALL be command hooks and SHALL spend no agent credits.
5. THE Repo_Hooks SHALL be committed in `.kiro/hooks/` in the current Kiro hook format that the design confirms (assumption A6).
6. WHEN the Repo_Hooks are committed, THE same commit SHALL remove the old-format hook files from `.kiro/hooks/`, and `.kiro/` SHALL change only as Requirements 13, 16 and 17 say.
7. THE `npm run validate:data`, `npm run test:property` and `npm run firmware:test` scripts SHALL exist in `package.json`. [already met]
8. THE `.kiro/hooks-paused/` folder SHALL remain unchanged by this spec. [parking of hooks there (brief 002) is scene-setting only and does not condition this guarantee]
9. IF a Repo_Hook command fails, THEN THE hook SHALL show the command's output to the developer.
10. THE spec SHALL move no file into, out of or within `.kiro/hooks-paused/`, whatever its state.

### Requirement 18: Tools deferred (later, decision for Arun)

**User Story:** As the director, I want the tools that need other specs listed and deferred, so that nobody builds them by accident.

#### Acceptance Criteria

1. THE tool `identify_part`, named in `tech.md`, SHALL be later, decision for Arun, because it needs an AI call (spec 7) and identification trees (spec 9); THE MCP_Server SHALL NOT register it in this spec.
2. THE tool `import_part`, named in `tech.md`, SHALL be later, decision for Arun, because it needs an AI call (specs 7 and 9); THE MCP_Server SHALL NOT register it in this spec.
3. THE tool `get_build`, named in `tech.md`, SHALL be later, decision for Arun, because it needs storage of builds; THE MCP_Server SHALL NOT register it in this spec.
4. THE spec SHALL leave `tech.md` and every other steering file unchanged. [brief]
5. WHEN `tools/list` is called, THE MCP_Server SHALL list none of `identify_part`, `import_part` and `get_build`.
6. WHEN `tools/list` is called, THE MCP_Server SHALL return exactly the set of MCP_Tools that are registered, no more and no fewer.
7. IF `tools/list` contains a deferred tool, THEN THE test suite SHALL fail and the condition SHALL count as a defect.

### Requirement 19: Dependencies

**User Story:** As a maintainer, I want new dependencies pinned and justified, so that the build is repeatable and reviewable.

#### Acceptance Criteria

1. THE `package.json` SHALL list `mcp-handler` and `@modelcontextprotocol/sdk` with exact versions and no range symbol.
2. THE implementer's report SHALL state, for each new dependency, the reason it is needed.
3. WHEN the design names an API of `mcp-handler` or of `@modelcontextprotocol/sdk`, THE design SHALL base it on the current documentation checked through Context7, and not on memory.
4. THE Connect_Module SHALL add no dependency other than those two.
5. WHERE `app/api/mcp/route.ts` uses a Next.js API, THE design SHALL base it on the guide in `node_modules/next/dist/docs/`, as `AGENTS.md` requires.

## Property traceability

| Property | Statement | Acceptance criteria |
|---|---|---|
| P14 (tool half) | `pin_sync_check` on a plan's own sketch and run config reports in sync; one changed constant gives exactly one mismatch naming the pin. File `tests/property/p14-pin-sync-tool.property.test.ts`, at least 500 cases. | 9.8, 9.9, 9.10 |
| C1 Schema-valid results | Every tool's output validates against its published schema, on valid inputs and on garbage; at least 500 cases. | 3.5, 3.6, 3.7, 3.8, 11.3 |
| C2 Pure and deterministic | Same input gives a deep-equal output, twice and over both transports. | 10.1, 10.3, 10.4 |
| C3 No trust gained | No `verified: true` unless the card in `data/` or the input already had it; imported data always in `unverified`. | 2.6, 2.7, 2.8, 2.9, 7.3, 7.4, 7.6 |
| C4 Same rules | `check_plan` returns exactly what `checkPlan` returns. | 4.3, 4.5, 5.7 |
| C5 Boundary | Import, `fetch`, clock, random and trust-write scan over `src/connect`. | 1.7, 1.8 |

## Already-met requirements

| Criterion | Evidence in the repository |
|---|---|
| 1.9 | `src/connect/index.ts` exists. |
| 4.4 | The rules module returns a Check_Result that the `check_plan` tool can pass without transformation (rules requirement 19.6). |
| 8.6 | `data/schemas/build-guide.schema.json` exists. |
| 11.2 | Refusals are defined in the rules module (rules requirement 4). |
| 13.7 | `.kiro/settings/mcp.json` has `context7` and `playwright`. |
| 14.5 | `app/start/prompt-source.ts` and `src/render/igor-prompt.ts` exist. |
| 14.6 | `docs/igor-prompt.md` exists. |
| 17.7 | `package.json` has `validate:data`, `test:property` and `firmware:test`. |

Each is re-checked by a test or a file check in the tasks, and none is rebuilt.

## Requirements analysis (brief working method, step 2)

The brief asks Kiro to run **Analyze Requirements** and to take the stricter option for each answer. That tool asks the user questions interactively, and this run was told to ask none. The analysis was **not run** at first; five answers have since arrived and are in the Analysis record below. The stricter option has been applied by default at each open point in the meantime:

- Result envelope on every call, including refusals and schema errors (2.1, 3.2).
- Unverified drafts always listed (2.6, 7.3).
- Unknown fix ids rejected, never ignored (5.3).
- Any unreadable pin constant is a blocker, never assumed (9.7).
- `create_build` returns no guide when any blocker exists (8.4).

Open for the analysis step: the exact `data_hash` algorithm (A1), the limit numbers (A4), and the hook and Power formats (A6). Record the questions and answers here and in `docs/kiro-log.md` when it runs.

## Analysis record

Answers from Arun to the Analyze Requirements questions. Each answer is now in the criteria named.

| # | Question (criterion) | Answer | Where it is in this document |
|---|---|---|---|
| 1 | 17.8: does the unchanged-folder and no-move guarantee depend on a machine having parked hooks? | No. Parking is scene-setting only. The guarantee holds unconditionally. | 17.8, 17.10 |
| 2 | 3.4: how do the transports publish Tool_Schemas if the SDK lacks support? | Transports rely solely on SDK-native schema publishing and omit the schema when unsupported. | 3.4, 3.10, 3.11 |
| 3 | 7.5: what happens if `validate_part_card` would change the Library? | Abort and return an Error_Result instead of a validation result. | 7.5, 7.7, 7.8, 3.2, Glossary (Error_Result) |
| 4 | 18.5: may `tools/list` contain a deferred tool? | No. `tools/list` strictly mirrors registration, and a deferred tool in the list is a defect. | 18.5, 18.6, 18.7 |
| 5 | 16.2: does a Pin_Mismatch blocker clear when a later save fixes the mismatch? | No. It persists until the person explicitly acknowledges or overrides it. | 16.2, 16.8, 16.9, 16.10, 16.11 |
