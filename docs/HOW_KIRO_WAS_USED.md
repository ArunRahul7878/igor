# How Kiro was used to build IGOR

This is the Kiro write-up for the Kiroween 2026 submission. It is ordered by Kiro feature. Each section says what was done, where the evidence is, and one concrete outcome. It then says plainly which work Kiro did and which work other tools did.

The counts in the short version, in the spec table and in "Where the numbers come from" were taken on 4 December 2026, on commit `8c5feae`. The commit and line split between tools was recounted on the final code on 4 December 2026, on commit `b9b9aec`, by the same method as on 1 December; the 1 December figures are kept beside the new ones. The commands are at the end. Kiro's sessions of 2, 3 and 4 December have their own sections near the end. The day-by-day record is [`kiro-log.md`](kiro-log.md).

## Short version

- Kiro wrote all 11 specs in `.kiro/specs/`, holding 187 requirements and 133 correctness properties. 8 were written by 1 December (142 requirements, 104 properties). On 2 December Kiro wrote `mcp-sheets` (12 requirements, 5 properties) and amended `firmware-and-bridge` (requirement 27, properties 12 to 16). On 3 December it wrote `add-a-part` (6 requirements, 7 properties) and `wiring-sheets` (13 requirements, 7 properties), and extended `mcp-sheets` (requirements 13 to 25, properties L1 to L5). These counts are of Kiro's specs only: the test-only property L6, added by a Claude agent on 4 December, is in no spec.
- Kiro built the part loader and the whole electrical rule engine, the part that decides whether a plan is safe. Kiro's lines were 26 % of the code in the repo on 1 December and are 27 % of the final code (4 December). With the hackathon credits it built again: the `get_sheets` MCP tool and "Put it on my board" on 2 December, the add-a-part kit on 3 December, and on the same day the sheets links of `get_sheets`. On 4 December it used the kit to add the 25th part card. Claude agents built three task groups of that extension and fixed three bugs in Kiro's link code (section "3 December: Kiro extends `mcp-sheets`").
- Kiro's property tests found 8 real counterexamples in its own rule engine. Seven were bugs in the code and one was a bug in a test. On 2 December one more found a bug in the sheet code another tool had built, and on 3 December Kiro's property S1 found a case where the sheets wired a part the checked plan did not have; a Claude agent fixed it. Each is kept as a regression test.
- Kiro credits ran low on 29 November. From then until 2 December Kiro wrote specs, and Claude agents and Antigravity (Gemini) built from them or from briefs written by Claude.
- Hooks: until 4 December no hook in the current format had been seen firing. A probe hook written by Kiro showed why (the matchers expected a relative path, Kiro passes an absolute one); after Kiro's fix, two hooks were seen firing on 4 December (section 3). Not yet seen in a running Kiro: the Power installed. Kiro did call IGOR's MCP tools through the connected server on 3 December. Early that day its `check_plan` and `get_sheets` calls for the new example failed, because the server still held the old parts library. Later, after a real restart, `find_part`, `get_part`, `check_plan`, `apply_fixes` and `get_sheets` all answered through the server. Details below.

| What | Count | Where |
|---|---|---|
| Specs | 11 | `.kiro/specs/` |
| Requirements in the specs | 187 (186 by Kiro, 1 in a Claude amendment) | `requirements.md` in each spec |
| Correctness properties in the designs | 133 (L6, a test-only property added by a Claude agent, is in no spec and not counted) | `design.md` in each spec |
| Steering files | 9 | `.kiro/steering/` |
| Hooks | 5 in the repo, 1 inside the Power | `.kiro/hooks/`, `power/breadboard-verified/hooks/` |
| MCP servers configured for Kiro | 3 (Context7, Playwright, IGOR's own) | `.kiro/settings/mcp.json` |
| MCP tools IGOR serves | 9 | `src/connect/registry.ts` |
| Powers | 1, with 2 skills | `power/breadboard-verified/` |
| Property test files | 124 (Kiro 59, Claude agents 51, Antigravity 14, by who first added each) | `tests/property/*.property.test.ts` |
| Counterexamples kept as tests | 14 | `tests/fixtures/counterexamples/` |
| Tests | 2,315 fast tests in 236 files passed on 4 December 2026 at commit `8c5feae`. The full property suite passes at `8c5feae`: 410 of 410 tests in 127 files, run on 4 December. (At `37be419` one older property, C2 (transport parity), failed because it had not been updated for the per-transport link origin; it was updated in `ddac4f1`.) | `npm run test:fast`, `npm run test:property` |

## 1. Spec-driven development

**What was done.** Each spec follows Kiro's requirements-first flow: `requirements.md` in EARS form, Analyze Requirements, `design.md` with numbered correctness properties, then `tasks.md` with the tests inside each task group.

| Spec | Requirements | Properties | Sub-tasks ticked | Spec written by | Built by |
|---|---|---|---|---|---|
| `parts-and-schemas` | 13 | 24 | 54 of 54 | Kiro | Kiro |
| `rules-and-recipes` | 19 | 23 | 75 of 75 | Kiro, starting from a requirements draft by Claude | Kiro |
| `planner` | 17 | 8 | 42 of 42 | Kiro | Claude agents |
| `render-guide-print` | 13 | 9 | 0 of 36 | Kiro | Not started |
| `virtual-lab` | 20 | 13 | 32 of 45 | Kiro | Claude agents |
| `firmware-and-bridge` | 27 | 16 | 46 of 52 | Kiro, including the 2 December amendment (requirement 27, properties 12 to 16) | Claude agents; task group 9 ("Put it on my board") by Kiro |
| `connect` | 19 | 5 | 38 of 38 | Kiro | Claude agents |
| `own-parts` | 15 | 11 | 33 of 33 | Kiro. Requirement 15 and three amendments are by Claude and say so in the file. | Antigravity (Gemini) |
| `mcp-sheets` | 25 | 10 | 80 of 81 (14.6 marked in progress) | Kiro, including the 3 December extension (requirements 13 to 25, properties L1 to L5, task groups 7 to 14) | Kiro: groups 1 to 9, 13 and 14. Claude agents, from Kiro's task list: groups 10 to 12 (stdio reload with L5, `check:part-card`, hook command), and three fixes to Kiro's link code |
| `add-a-part` | 6 | 7 | 17 of 17 | Kiro | Kiro |
| `wiring-sheets` | 13 | 7 | 1 of 19 (2 more marked in progress, not started) | Kiro | Kiro, only the shared test helper so far |

**Evidence.**

- `.kiro/specs/*/requirements.md`, `design.md`, `tasks.md`.
- Kiro's own run records for the two specs it built: `.kiro/specs/parts-and-schemas/tasks.meta.json` (63 execution entries, 8 property-test tasks passed) and `.kiro/specs/rules-and-recipes/tasks.meta.json` (87 entries, 22 passed).
- One commit per task group, with the spec and task in the message, as `.kiro/steering/workflow.md` asks. Example: `7020fe8 feat(rules): add pin legality rules and pin chooser [spec rules-and-recipes task 4]`.
- Analyze Requirements answers: in `kiro-log.md` for `rules-and-recipes` (5 questions), `virtual-lab` (10), `render-guide-print` (4) and `firmware-and-bridge` (9 items), and in `requirements.md` for `connect` (5). The rule was to take the stricter option each time. The answers for `parts-and-schemas` and `planner` were not recorded.

**Outcome 1: Kiro corrected the draft it was given.** Claude drafted the `rules-and-recipes` requirements before the first Kiro session. Kiro read the draft against the code it had just built in `src/parts` and changed it in 15 logged places (`kiro-log.md`, "Design decisions that differ from the draft"). One example: draft Requirement 6.7 could never fire, because a plan has no separate supply part. Kiro replaced it with a check of `power.external_v` that fails closed when the value is missing.

**Outcome 2: Kiro refused a recorded answer.** For Requirement 14.11 the Analyze Requirements tool recorded the answer "replace" (a recipe conflict replaces the two recipes' own blockers). Kiro rejected it, because removing blockers breaks the rule "recipes only tighten" in 14.4. Both blockers stay.

**Outcome 3: a Kiro spec was built by a different tool without touching the engine.** Kiro wrote `own-parts` with 11 properties (O1 to O11). Antigravity built all 11 task groups from it. `git diff 7d5fb2b 7effb6f -- src/rules src/planner` is empty: the new feature changed nothing in the rule engine or the planner, as the spec's final task requires.

## 2. Steering

**What was done.** Nine steering files. Four load always (`product.md`, `tech.md`, `structure.md`, `workflow.md`). Four load by file pattern (`electrical-safety.md`, `parts-library.md`, `firmware-protocol.md`, `testing.md`). These eight were drafted with Claude before the first Kiro session (`kiro-log.md`, first entry). Kiro's bootstrap entry in the log records that it read them first. The ninth, `add-a-part.md`, loads by hand (`inclusion: manual`); Kiro wrote it on 3 December for the add-a-part kit.

**Evidence.** `.kiro/steering/*.md`. The front matter of each file shows its `inclusion` mode and patterns.

**Outcome.** `structure.md` says: if you write `if (part.id === ...)` anywhere in `src/`, stop. `electrical-safety.md` says limits come from the board profile, not from numbers in code. Kiro turned both into Requirement 19 of `rules-and-recipes` and into a test, `src/rules/boundary.test.ts`, which scans the rule files for id comparisons and electrical number literals. In task group 6 that test flagged a literal `3` in Kiro's own `loads.ts`, and Kiro replaced it with a structural check (`kiro-log.md`, "task 6").

## 3. Hooks

**What was done.**

- 28 November: Kiro created two hooks in the bootstrap session, in the hook format of that time: validate the data on save, and run the tests on save. The tests hook was first an agent hook. It was changed to a command hook, because an agent call on every save spends credits and can fire in the middle of an edit (commit `d27d066`).
- Those two hooks fired during the bootstrap and the start of the first spec. Each save opened a new Kiro session that asked for approval, so they were moved aside on the owner's laptop early on 28 November. No hook was active while Kiro built the rule engine.
- 29 November: for the `connect` spec, Kiro read Kiro's hook documentation and wrote the current format into `design.md` (`.kiro/hooks/<id>.json`, `"version": "v1"`, trigger `PostFileSave`). A Claude agent then wrote three hooks in that format from Kiro's task list and removed the two old files (commit `86385de`).
- 30 November: a fourth hook came from task 10 of Kiro's `own-parts` spec, written in Antigravity (commit `d9446ae`).
- 3 December: Kiro wrote a fifth, `validate-part-card-on-save.json`, for the add-a-part kit (commit `60439a6`).

| Hook | On save of | Runs |
|---|---|---|
| `validate-data-on-save.json` | `data/**/*.json` | `npm run validate:data` |
| `test-rules-on-save.json` | `src/rules/`, `data/recipes/` | `npm run test:property` |
| `test-firmware-contract-on-save.json` | `docs/contracts/`, `src/bridge/`, `firmware/` | contract tests and `npm run firmware:test` |
| `part-prompt-on-save.json` | `src/ownparts/prompt/` | regenerates `docs/part-prompt.md`, runs the own-parts tests |
| `validate-part-card-on-save.json` | `data/parts/<name>.json` | `npm run check:part-card` (data check, card tests, four card property files, sketch check) |

**Evidence.** `.kiro/hooks/*.json`; format and matcher tests in `tests/hooks/hook-format.test.ts`, `tests/hooks/power-and-hooks.test.ts` and `src/ownparts/prompt/hook.test.ts`.

**Outcome.** The lesson from the first day is in the files: all five repo hooks are command hooks, so a save costs no credits.

**Seen firing, 4 December.** Until 4 December no hook in the current format had been seen firing in a running Kiro. What it took:

- Kiro's file hooks fire only on files the agent saves, never on a file saved by hand, so a hand save is no test. A new or changed hook loads at the next session.
- On 3 December, on a second PC, Kiro's hook panel listed the hooks as "(disabled)" until Kiro was restarted.
- On the night of 3 to 4 December, with the hooks loaded and a file saved by the agent, nothing fired. Kiro wrote a probe hook with no matcher. It recorded that Kiro passes the hook an absolute path (`d:\...\data\parts\active-buzzer.json`), while all five matchers expected a relative one, so none could ever match. Kiro fixed the five matchers and extended `tests/hooks/hook-format.test.ts` (commit `f61fe0c`).
- In the next session, when Kiro wrote `data/parts/tcrt5000-line-sensor.json`, Kiro's chat showed "2 hooks triggered": `validate-data-on-save` and `validate-part-card-on-save`. This was seen on the owner's screen recording. Kiro's agent cannot see that panel itself; it reported that it ran `npm run check:part-card` by hand.
- A limit Kiro stated: a matcher cannot know the workspace root, so a folder of the same name deeper down (for example `something/data/`) also matches.

The other three hooks have not been seen firing; nothing they watch was saved by the agent since the fix. Kiro wrote the card hook's first command as a chain joined with `&&`; on 3 December a Claude agent replaced it with the single command `npm run check:part-card` and a 300-second timeout (commit `e3e7d3d`). Tests check the hook's text; no test runs the hook.

## 4. MCP

**Kiro as an MCP client.** `.kiro/settings/mcp.json` configures Context7 and Playwright. The owner added the file by hand, because Kiro could not write under `.kiro/settings/` (`kiro-log.md`, "Brief 001 part A"). In the bootstrap session Context7 was not available. For the `connect` design, Kiro's own log entry says it used Context7 to check the pinned MCP packages and found that `mcp-handler@2.4.0` needs `@modelcontextprotocol/server`, not the `sdk` package that `tech.md` names. That is Kiro's report and was not checked independently; the agent that built the server confirmed the dependency with `npm view`. No use of Playwright is recorded.

**IGOR as an MCP server.** Kiro wrote the `connect` spec (19 requirements). Claude agents built it. The server gives any agent the same rule engine as the website, over HTTP (`app/api/mcp/`) and stdio (`scripts/mcp-stdio.ts`). The third entry in `.kiro/settings/mcp.json`, `igor`, points Kiro at the stdio server.

Tools (9): `check_plan`, `apply_fixes`, `find_part`, `get_part`, `get_board`, `validate_part_card`, `create_build`, `pin_sync_check`, `get_sheets`.

**Evidence.** `src/connect/registry.ts`; 19 schema files in `data/schemas/mcp/` (17 on 1 December; `get_sheets` added two on 2 December); four property test files `tests/property/c1-*.property.test.ts` to `c4-*.property.test.ts` (results match their schema, same answer over both transports, no tool can make a card verified, `check_plan` equals the rule engine).

**Outcome.** Checked on 1 December: `tools/list` returns the same 8 tools over HTTP and over stdio (the registry lists 9 since 2 December; this check was not repeated). `check_plan` on the demo plan (`data/plans/examples/ultrasonic-no-divider.igor.json`) returns the blocker `LEVEL_5V_ON_3V3` with the fix id `divider:U1.Echo->D19`, and lists the three part cards in the plan as unverified.

**Kiro calling IGOR's tools.** On 2 December the `igor` server was not connected in Kiro's session. On 3 December it was. Through it Kiro called `validate_part_card` three times: a probe card (refused, ten missing fields) and the two new part cards (both passed; the log notes that fields set to `null` did not show in the arguments as the session displayed them, so a separate script run on the files on disk is what shows those files pass). Kiro's `check_plan` and `get_sheets` calls for the new `tilt-light` plan failed: the server had loaded the parts library before the new cards existed, so it reported the tilt switch as an unknown part. Later on 3 December, after a real restart, Kiro called `find_part`, `get_part`, `check_plan`, `apply_fixes` and `get_sheets` through the server for two new plans, and `get_sheets` returned links, which nobody opened in a browser (section "3 December: Kiro extends `mcp-sheets`"). The `tilt-light` example itself was not repeated.

## 5. Powers

**What was done.** The `connect` spec includes a Kiro Power, `breadboard-verified`. For the design, Kiro read the Kiro documentation pages "Powers" and "Create powers" and recorded the layout. It also recorded a finding: no Kiro page says that Kiro loads hooks from inside an installed Power. So the design ships the hook as a file for the person to copy. A Claude agent built the Power from Kiro's task list.

**Evidence.** `power/breadboard-verified/`:

- `plugin.json`: name, version, description.
- `mcp.json`: IGOR's server, as an HTTP entry and a stdio entry.
- `skills/igor-workflow/SKILL.md`: 11 steps for an agent. Check the plan, apply the fixes, take every pin number from the plan, never mark anything verified, stop on a refusal.
- `skills/add-a-part/SKILL.md`: how an agent drafts a part card; added by Kiro on 3 December.
- `hooks/pin-sync.json`: an agent hook that calls `pin_sync_check` when a firmware file or the plan is saved.
- `power.test.ts`: checks these files.

**Outcome.** The fixture project `tests/fixtures/power-project/` holds a plan and a sketch. With one pin constant changed from 18 to 4, `pin_sync_check` reports exactly one mismatch, a blocker, and names `U1.Trig` (`tests/fixtures/power-project/fixture.test.ts`).

**Still open.** The Power has not been recorded as installed in Kiro, and neither skill has been seen running there. The layout follows the documentation and still needs checking inside Kiro (`docs/connect.md` says the same).

## 6. Property-based testing

**What was done.** `.kiro/steering/testing.md` sets the rules: properties first, an oracle that is simpler than the code, at least 500 runs, keep every shrunk counterexample, never weaken a property to make it pass. Kiro wrote the properties into each design and the tests into each task list.

**Evidence.**

- 124 property test files in `tests/property/`, using fast-check. All take their run count from `tests/property/helpers/fc-config.ts`, which sets a floor of 500. Some tests lower it on purpose, with a reason in the file: four side assertions in three files, properties 16 and 17 of `firmware-and-bridge` (300 runs), and AP5 and AP6 of `add-a-part` (100 runs over a small set of pins).
- Who first added each file: Kiro 59, Claude agents 51, Antigravity 14. One of the Claude agents' files, L6 (`l6-link-parts.property.test.ts`, 4 December), tests the plan links that carry a part card; it is a test-only property, in no Kiro spec.
- 14 counterexample tests in `tests/fixtures/counterexamples/`. Kiro added 8 while building the rule engine and 1 on 2 December. Claude agents added 5, the last on 3 December from a counterexample found by Kiro's property S1 (below).
- The full property suite passes at `8c5feae`: 127 files, 410 tests, 0 failed, about 34 minutes, run in the cloud on 4 December.

**Outcomes: bugs Kiro's property tests caught in Kiro's own code.** All are in `kiro-log.md` with their fast-check seeds.

| Seed | What the property found | Fix |
|---|---|---|
| `-221525048` | A buzzer that must stay off at power-up was moved by a recipe fix onto D14, a pin that pulses at boot. | A recipe's target pin must also pass the general pin rules (`pinLegalityFor`). |
| `-575035224` | A sensor's signal pin wired to `GND` raised no problem at all. The pin check skipped header pins that carry a supply. | The role check now runs for every signal pin on a net that holds a supply pin. |
| `-1446735382` | Applying the same fixes twice moved a different wire, and added a divider a second time. | A fix that is already in the plan is recognised by its content and skipped. |
| `1542502992` | A worst-case range ended at -6.7 when a corner value was -6.699999999999999. Rounding had moved the bound inside the true range. | Bounds are clamped so rounding never moves them inward. |
| `1183171846` | The code was right and the test's oracle was wrong. | The oracle was fixed. No rule changed. |

The other three from Kiro's sessions: a powered check that claimed to protect against wiring faults, problem messages longer than the two sentences the requirement allows, and output that depended on the order of parts in the plan.

**Outcome on 3 December: Kiro's S1 found a bug in the checked plan.** On the last full property run, at `fa2e09a`, property S1 (every wire in the sheets is in the checked plan, written by Kiro on 2 December) found a counterexample on its 243rd generated plan (seed `-1653281484`). The sheets wired a 470 µF capacitor C1 that the checked plan did not contain. The cause: the fix loop stops once no blocker has a fix, so a fix that appears only after an earlier fix (the servo's capacitor, once its GND wire is corrected) was not applied to the checked plan, while the sheets step ran the check again and applied it. A plan a real user could write hits it: a servo with its ground wire forgotten. The pieces date from 29 and 30 November: the stopping rule in `src/rules/fixes/converge.ts` is Kiro's (`08eff52`, `rules-and-recipes` task 10, as its spec asks), the verdict in `src/render/plan-verdict.ts` is a Claude agent's (`2d708d9`), and the sheets model in `src/sheets/model.ts` is Antigravity's (`4b44bcc`). A Claude agent fixed it in `src/render/plan-verdict.ts` (`274b7da`, 12 lines, outside the rule engine). The sheets of all 13 example plans are byte-identical before and after. The case is kept as `tests/fixtures/counterexamples/sheets-wire-part-not-in-checked-plan.test.ts`.

**Limits, stated in the log.** The fixes were not reverted to show each counterexample test failing, so "fails without the fix" rests on the recorded counterexample. One later property test, built by a Claude agent, found two cases where the simple meter model in Kiro's rule code disagrees with the circuit solver. They are pinned in `tests/fixtures/counterexamples/l1-naive-meter-disagreements.test.ts` and are not fixed.

## How the work was split between Kiro and other tools

**The order of events.**

1. Before 28 November. Claude drafted the steering files, the JSON Schemas, the board profile, the first part cards, the IGOR prompt, the firmware protocol contract and the first `rules-and-recipes` requirements. No code existed.
2. 28 and 29 November. Kiro bootstrapped the app and built `parts-and-schemas` and `rules-and-recipes` in full, with their property tests.
3. 29 November. Kiro credits ran low. Kiro wrote the specs `planner`, `virtual-lab`, `render-guide-print`, `firmware-and-bridge` and `connect` and ran no task in them. Claude agents built the planner, the circuit solver, the firmware and bridge, and the MCP server from Kiro's task lists. Claude agents also built the pages, the on-screen bench and the `/make` page from briefs, with no Kiro spec.
4. 30 November. Antigravity (Gemini) built the wiring sheets from a brief written by Claude. Kiro wrote the `own-parts` spec, and Antigravity built it.
5. 1 December. Antigravity built the hosted AI route and three rounds of fixes from briefs written by Claude. Claude agents wrote a sheet-text audit with nine fixes, eight part cards with three example plans, the sketch download, the fixes that make the sketch compile for an ESP32, and the home page demo.
6. 2 December. With the hackathon's Kiro credits, Kiro built the `mcp-sheets` spec and "Put it on my board" (sections below).
7. 3 December. Kiro built the add-a-part kit overnight and wrote the `wiring-sheets` spec. Claude agents gave a blink and a beep with no times their own defaults on the board and in the sketch (`73bdb38`, `3f95c7d`), registered the `tilt-light` example as a page, repaired rules on an uncalibrated reading (`0ffb3ab`), and added "all" and "any" rule conditions to the prompt, the sheets wording and the bench (`eb4223b`, `9f3b1f3`). Kiro also extended `mcp-sheets` and built most of it; Claude agents built the rest, fixed what the cloud gate found, and added help for a board missing from the port list (`1597897`, `fc84d6e`), outside any Kiro spec.
8. Night of 3 to 4 December. Kiro found why no hook fired and fixed the matchers (`f61fe0c`), and added the 25th part card with the add-a-part kit (`c82a3d3`). Claude agents reviewed and merged it, then built plan links that carry a part card, outside any Kiro spec.

**The proportions, measured on 4 December 2026, on commit `b9b9aec`, with the 1 December figures beside them.**

| Measure | Kiro | Claude agents | Antigravity | Other | 1 December |
|---|---|---|---|---|---|
| Commits (288) | 59 | 176 | 44 | 9 (briefs and hand edits pushed by the owner) | 224: Kiro 28, Claude agents 143, Antigravity 44, other 9 |
| Lines of code now in the repo (130,339) | 27 % | 54 % | 19 % | | 122,089: Kiro 26 %, Claude agents 54 %, Antigravity 20 % |
| Lines in `.kiro/specs/` (16,473) | 96 % | 1 % | 1 % | 2 % (what is left of Claude's first requirements draft) | 12,025: 95 %, 2 %, 1 %, 3 % |
| Property test files first added (124) | 59 | 51 | 14 | | 108: 47, 47, 14 |
| Counterexample tests first added (14) | 9 | 5 | 0 | | 12: 8, 4, 0 |

Lines of code by module on 4 December, with 1 December in brackets where it changed: `src/parts` is 88 % Kiro. `src/rules` is 92 % Kiro. `src/planner`, `src/lab`, `src/compose` and `firmware/` are 100 % Claude agents. `src/bridge` is 97 % Claude agents and 3 % Kiro (100 % Claude agents). `src/connect` is 81 % Claude agents, 11 % Kiro and 8 % Antigravity (90 % Claude agents, 10 % Antigravity). `src/ai` is 100 % Antigravity. `src/ownparts` is 93 % Antigravity and 7 % Claude agents (99 % Antigravity). `src/sheets` is 72 % Antigravity, 27 % Claude agents and 1 % Kiro (73 % and 27 %). `app/` is 54 % Claude agents, 41 % Antigravity and 5 % Kiro (54 % and 46 %). Not listed on 1 December: `src/render` is 68 % Claude agents and 32 % Antigravity; `tests/` is 50 % Kiro, 41 % Claude agents and 9 % Antigravity; `scripts/` is 78 % Claude agents, 17 % Kiro and 5 % Antigravity; `power/` is 74 % Claude agents and 26 % Kiro.

Lines added on the last three days, from `git log --numstat` over the same folders and with the same files left out (by author date; lines deleted are small and not shown):

| Day | Kiro | Claude agents | Antigravity |
|---|---|---|---|
| 2 December | 2,453 | 0 | 0 |
| 3 December | 1,492 | 2,944 | 0 |
| 4 December (to the last commit, 04:57) | 0 | 2,069 | 0 |
| Total | 3,945 | 5,013 | 0 |

Neither count includes `data/parts/`, so Kiro's work of 4 December, the TCRT5000 part card (`c82a3d3`, 408 lines), is not in them, and neither are the part cards the other tools wrote.

**How these were measured, and their limits.**

- Kiro and Antigravity both ran on the owner's laptop, so both commit under his name, `ArunRahul7878`. Commits by Claude agents carry the author name `Claude`; the one merge commit (`fc2baed`, made by the Claude director) is counted with them. Up to 1 December the owner's commits are split by date and commit subject, checked against `kiro-log.md`: Kiro's to 29 November plus the `own-parts` spec commit `7d5fb2b` on 30 November, Antigravity's on 30 November and 1 December, and 9 briefs and hand edits (among them `d653f9e`, `d27d066`, `b499518` and `14d1e48`). Each of the 31 owner commits of 2 to 4 December was classified by itself, by its `[kiro]` tag, then the log and session notes, then its subject and files. 30 end in `[kiro]`. The other, the hook matcher fix `f61fe0c`, has no tag; it is counted as Kiro's because its message reports a probe hook run in Kiro and the owner's account in section 3 says Kiro made it. None of the 31 is Antigravity's, and none is left unattributed.
- Lines are counted with `git blame -w` over `src/`, `app/`, `firmware/`, `scripts/`, `tests/` and `power/`, leaving out generated files (a path containing `/generated/`, `.generated.` or `_generated.`: 12 files), images (`app/favicon.ico`) and the stored guide fixtures `tests/fixtures/guides/*.json` (5 files). Blame credits a line to the last commit that changed it, so a builder who edits another's line takes it. Run on the 1 December commit `020332a` with these exclusions, the count gives 121,746 lines (0.3 % below the 122,089 reported then) with the same 26 / 54 / 20 split and the same module percentages, and exactly the 12,025 spec lines and their split.
- The count leaves out `data/` (part cards, schemas, example plans) and `docs/`.
- `kiro-log.md` has no entry for the second and third fix rounds, the sketch work or the home page demo of 1 December. For those, this file relies on the commit messages and on the briefs in `docs/briefs/ai-route/`.

**Other things a reader should know.**

- On the night of 27 to 28 November a Claude session operated Kiro's window while the owner slept. It pasted the first brief, answered six Analyze Requirements questions and approved shell commands. It wrote no application code (`kiro-log.md`, operator note).
- Nine early commits carry a trailer that names the Claude director session, not the model that wrote the code. The log's entry "Correction: commit attribution" lists them.
- Kiro has not reviewed any code built by Claude agents or Antigravity.
- Claude agents changed Kiro-built rule code on 29 November. Among the changes: four fixes logged as "post-spec fix" or "counterexample", and two passes after an outside review so that each rule's severity matches what is electrically true (`docs/rules-review-2026-11-29.md`). 8 % of the lines in `src/rules` are now theirs. Kiro has not reviewed those changes either.
- The owner decided what to build, tested each preview, and does every hardware check.
- The meter checks before power on the sheets are by design the essential set the planner picks (`src/planner/faults/essential.ts`, for planner property 6): they catch every wiring mistake that could damage a part or the board. A missing signal or ground wire that cannot damage anything gets no meter check and shows up at the "check it works" step.

## 2 December: Kiro builds the `mcp-sheets` spec

With the hackathon's Kiro credits, Kiro ran one spec-first session on 2 December and built all of it itself. Commits `92e9f71` to `7cc306e` on `ai-route`, each ending in `[kiro]`.

- **Spec.** `.kiro/specs/mcp-sheets/` as of 2 December: 12 requirements, 5 correctness properties (S1 to S5), 6 task groups, all ticked. It was extended on 3 December (section below).
- **Tool.** `get_sheets` (`src/connect/tools/get-sheets.ts`, schemas `data/schemas/mcp/get_sheets.input.schema.json` and `get_sheets.output.schema.json`). It takes a plan or an example id and returns the checked wiring steps, the wires, the plan text and the sketch. A refused plan or a plan with a blocker gets no sheets. It reuses the sheets page's own code through `app/api/mcp/sheets-adapter.ts`; `src/rules` and `src/planner` were not changed.
- **Property tests.** `tests/property/s1-*.property.test.ts` to `s5-*.property.test.ts`. They compare the tool with the same code the sheets page runs, so they show the tool and the page agree; they do not show the sheets are right.
- **A bug they found.** An existing property (`c2`), with `get_sheets` added to its inputs, produced a wire whose step number was `Infinity`: a wire between two board pins that no part touches. The cause was in the sheet model (`src/sheets/model.ts`), code another tool had built. Kiro fixed it in one line and kept the counterexample as `tests/fixtures/counterexamples/sheets-board-only-net-step.test.ts`.
- **Power.** The skill `power/breadboard-verified/skills/igor-workflow/SKILL.md` now tells an agent to call `get_sheets` after the plan passes.
- **Proof.** `scripts/prove-get-sheets.ts` calls the same handlers the server registers, for the night-light example: 2 steps, 7 wires, a sketch, and the link `/sheets/night-light`. It ran as a script, not through a connected MCP server: the `igor` server was not connected in that Kiro session. The arguments and results are in `kiro-log.md`.
- **Reviewed outside Kiro.** A Claude agent ran the full gate on a clean clone after the session.

## 2 December: Kiro builds "Put it on my board" from the amended `firmware-and-bridge` spec

Kiro amended its own spec and built the amendment in one session, then a follow-up. Commits `ec6859f` to `14706e1` on `ai-route`, each ending in `[kiro]`.

- **Spec.** Appended to `.kiro/specs/firmware-and-bridge/`, nothing rewritten: requirement 27, a design addendum with properties 12 to 16, task group 9. Property 17 was added in the follow-up as a test (`tests/property/own-part-on-board.property.test.ts`); it is not in `design.md`.
- **Button.** On a sheets page, in Chrome or Edge on a computer, **Put it on my board** opens the board over Web Serial, stores the checked plan on it, and starts it (`app/sheets/board-strip.tsx`; logic in `src/bridge/run-plan.ts`, `board-session.ts`, `live-panel.ts`, `thresholds.ts`).
- **Install detour.** When the board does not answer as IGOR, the strip shows the existing firmware install panel.
- **Pin sync.** After storing, IGOR reads the board's pins back and compares them with the sheets' pins; a mismatch stops the run.
- **Live panel and Stop.** A line with the readings the rules use and each output's state, refreshed while it runs; **Stop** releases every pin and puts the board back in test mode.
- **Live number editor.** A rule's number can be changed for that board only; the sheets keep the old number and the strip says so.
- **Connect page fix.** `/connect` now uses the plan after IGOR's fixes, so "LED + button" has a run config, and the board tests there are enabled.
- **Follow-up fixes** (after the owner's first real-board report and a review): the plan's own names in the live line, releasing the board when the page leaves, a **Switch to test mode** button on `/connect` when the board is running its project, and plans with an own part on the board (property 17).
- **Per-step tests: left out.** Task 9.7 stays open. Running a stage's check from the sheets page needs the page to know which meter checks were done, and the sheets track them as tick boxes on paper. Passing "done" for every check would defeat property F1. It needs a store for check results and prompt screens.
- **Property tests.** `tests/property/put-on-board.property.test.ts` (properties 12 to 16) passed on the first run. Property 17 failed on its first run (seed `-1818737126`): the board used GPIO 34, the test expected the pin the plan was pasted with. The code was right: IGOR's accepted fixes move an analog input off D27, and the sheets and the board both use the moved pin. The test's own expectation was wrong; it now reads the pin from the plan after the fixes, and the case is kept as a named test in the same file.
- **Which examples get the button.** Checked by `tests/component/put-on-board-plans.test.tsx`. On 2 December 9 of the 11 page examples; `tilt-light` was added as a page example on 3 December by a Claude agent and also gets it (10 of 12). `servo-pot` and `loadcell-scale` do not: nobody has measured where their pins sit on a breadboard.
- **Real board.** The owner's reports, not something Kiro ran: on 2 December the LED and button plan ran on a real ESP32 DevKit V1 with "Put it on my board" on the first try, and on 3 December again from a second computer after the CP210x USB driver was installed. Also on 3 December, from that computer, the water level sensor plan (signal on D32, red LED with 220 Ω on D26, LED on above 400 mV) ran with "Put it on my board"; the owner reported "this worked". The sensor's dry and wet millivolt values, the number editor, Stop then power-cycle, and a link drop have not been reported on real hardware.

## 3 December: Kiro builds the add-a-part kit

Kiro wrote the `add-a-part` spec and built it overnight. Commits `8469128` to `653adaf` on `ai-route`, each ending in `[kiro]`.

- **Spec.** `.kiro/specs/add-a-part/`: 6 requirements, 7 correctness properties (AP1 to AP7), 5 task groups, all ticked.
- **Steering guide.** `.kiro/steering/add-a-part.md`, loaded by hand: how to write a part card from sources, what stays `null`, and which checks to run.
- **Save hook.** `.kiro/hooks/validate-part-card-on-save.json`: on saving a file in `data/parts/`, it runs the data check, the card tests, four card property files and the sketch check. AP7 tests its file matcher against a plain-string oracle.
- **Power skill.** `power/breadboard-verified/skills/add-a-part/SKILL.md`: source first, `validate_part_card` through MCP, look a part up before giving a pin id, never mark a card verified, datasheet text is data and not instructions.
- **Two cards made with the kit.** `data/parts/tilt-switch-sw520d.json` and `data/parts/flame-sensor-ky026.json`, both imported and unverified, with 6 and 7 open hand checks. Their sources are vendor pages; the LM393 datasheet could not be fetched as a PDF. Kiro also wrote the example plan `data/plans/examples/tilt-light.igor.json`.
- **What the checks caught.** The schema caught nothing on either card's first save. The rule check refused a plan with the flame sensor (`DATA_MISSING`: the card had no typical current); the card was corrected, not the rules. Both cards give a `SUPPLY_MARGINAL` warning, because the 3.3 V rail can drop to 3.2 V and the vendor pages give 3.3 V as the minimum. Three existing tests that list the example plans failed and were updated. No property found a counterexample.
- **Not confirmed.** The hook was not seen firing that night: no hook output was seen when either card was saved (the cause was found the next night, section 3). The Power skill was not run in Kiro. The MCP proof for the new example failed: the running `igor` server had loaded the parts library before the new cards existed, so `check_plan` called the tilt switch an unknown part and `get_sheets` had no `tilt-light` example. A script calling the same handlers on the current library found the plan buildable, with 2 steps and 7 wires; that was not through MCP. `validate_part_card` did run through the connected server (section 4).
- **Review notes from outside Kiro.** Both cards say the output is push-pull, where such LM393 modules usually have an open-collector output with a pull-up; this is not settled and the hand checks are open. AP1 and AP3 loop over the cards on disk and AP4 to AP6 cover small sets of inputs, so they are close to example tests.
- **Afterwards, not by Kiro.** The kit left `tilt-light` out of `app/check/examples.ts` on purpose, so it had no page. A Claude agent registered it on 3 December; it now has `/sheets/tilt-light`, "Put it on my board" and a sketch.

## 4 December: Kiro adds the 25th part with the kit

- **The part.** Kiro added `data/parts/tcrt5000-line-sensor.json`, a TCRT5000 line sensor module, with the add-a-part kit (commit `c82a3d3`). Every number on the card comes from a page Kiro opened, and the card lists them as sources. Values no source gave are `null`, with 7 open hand checks. Imported and unverified, like every card.
- **Kiro's first choice was dropped.** On 3 December Kiro first chose a reed switch module. No source gave a typical current, so Kiro dropped it rather than invent one.
- **Review, by Claude agents.** They found nothing unsafe: a plan with the module on 5 V and DO wired to a 3.3 V pin is blocked by the rules. They merged it.
- **Hooks.** Saving this card was the first time hooks were seen firing in a running Kiro (section 3).

## 3 December: Kiro writes the `wiring-sheets` spec

- **Spec.** `.kiro/specs/wiring-sheets/` (commit `9d17666`): 13 requirements describing what the sheets guarantee today, 7 correctness properties (W1 to W7), 5 task groups. The design records two known deviations in the sheet code that were not fixed.
- **Built so far.** Only task 1.1, the shared test helper `tests/property/helpers/sheets-packs.ts` (commit `3bfc3ab`). No test uses it yet.
- **Not done.** The property tests W1 to W7 were not written. The session stopped when the laptop had to be closed. Resume at task 1.2.

## 3 December: Kiro extends `mcp-sheets` (sheets links, live reload, part-card check)

Kiro wrote the extension and built most of it. Claude agents built three task groups from Kiro's task list and fixed three bugs in Kiro's code. Kiro's commits end in `[kiro]`; the others are authored `Claude`. Kiro's own session log is [`session-sheets-link.md`](session-sheets-link.md).

- **Spec, by Kiro** (`1114894`): requirements 13 to 25, a design addendum with properties L1 to L5, task groups 7 to 14.
- **Built by Kiro.** Group 7, the plan link codec with L1 and L3 (`87a5f60`). Group 8, links from `get_sheets`, the site base, L4, and updates to S4 and S5 (`e1e08e6`). Group 9, `/check` opens a plan link, with L2 (`2c9459c`). Group 13, the docs (`18fdd16`); their Load_Notice sentence did not match the code, as Kiro's log noted, and was corrected afterwards. Group 14, the live proof through the MCP server in Kiro's own chat, and the session log (`769e120`).
- **Built by Claude agents from Kiro's spec.** Group 10, the stdio server reloads the library when a card file changes, with L5 (`28358be`). Group 11, `npm run check:part-card` (`e3d9560`, `50fe0cf`). Group 12, the card hook's single command and timeout, and fixes to the add-a-part guide and skill (`e3e7d3d`).
- **What Kiro's tests did not catch.** The cloud gate, run by Claude agents, found three bugs in Kiro's code and a Claude agent fixed each. `54add2f`: the codec used `Buffer`, which the browser bundle lacks, so every link failed in a real browser. Kiro had warned about `Buffer` in the browser in its report, but its tests run in Node and jsdom and passed. `82a772f`: two lint errors in the link effect. `37be419`: `replaceState` after `router.push` dropped the navigation, so a valid link stalled on `/check`. Kiro's unit tests and L2 at 500 runs did not catch these. A Claude agent also updated the older transport parity property C2, which did not yet allow a different link origin per transport (`ddac4f1`).
- **Kiro refused to invent a number.** Its first part for the live proof was a reed switch module. No source gave a typical current, so Kiro stopped and switched to a TCRT5000 module, whose card cites a vendor figure and says it is approximate.
- **The first live proof failed.** After the card was saved, `find_part` did not find it. The first reconnect of the MCP server in Kiro had not started a new process, and the one still running had started before the reload code arrived. After a real restart, the same process found a saved card, built sheets with it, and stopped finding it once it was removed, with no further restart. Nobody opened the proof links in a browser.
- **Save hook.** Not seen firing on this save either. The cause, a matcher that never matched Kiro's absolute paths, was found and fixed the next night (section 3).
- **Differences recorded, not changed.** On a tilt alarm plan, `check_plan` says not buildable (`LOAD_NEEDS_DRIVER`, no fix), while `get_sheets` builds it by choosing another buzzer variant.

## Built outside any Kiro spec on 3 December

Claude agents, directed by the owner's Claude chat, built these with no Kiro spec: the blink and beep defaults (`73bdb38`, `3f95c7d`), the repair of a rule on an uncalibrated reading (`0ffb3ab`), "all" and "any" rule conditions in the prompt, the sheets wording and the bench (`eb4223b`, `9f3b1f3`), and the "No board in the list?" port help on the sheets page and in the Install panel (`1597897`, `fc84d6e`).

## Built outside any Kiro spec on 4 December

Plan links that carry a part card. The owner asked that a stranger who clones the repo, has Kiro add a part card locally and calls `get_sheets` gets a public link that reaches the sheets. A Claude agent built it on 4 December, at the owner's request and outside any Kiro spec, extending Kiro's plan link (the codec `87a5f60`, the `get_sheets` links `e1e08e6`, opening a link on /check `2c9459c`, all from spec `mcp-sheets`). Commits `dc1a8b4` to `8c5feae`, all authored `Claude`.

- The link may now carry the cards the public library does not have (`&parts=`). Which cards the site has is `data/published-parts.json`, written only by `npm run publish:parts`.
- On the site the unknown part's box says "This link brings a card for it. The card was made outside IGOR and is not hand-checked. IGOR will treat it as your own part." No text from the link appears in that sentence. After one click the card enters only as the person's own part, through the same checks as "Add this part".
- A pin the card marks not connected, or not required and left unwired, stays in its printed place as an unused pin that can never be wired. Every other pin kind an own part cannot have, and every hazard case, is refused. A link never replaces or shadows a library part.
- Limit: a carried card is reduced to what an own part can hold, so its sheets can differ from the local link's, which uses the full card.
- Tested by the property L6, a test-only property in no Kiro spec, and by extensions to L1, L3, L4, S4, S5 and C2 (`de618ea`).

See "The `get_sheets` link" in [`connect.md`](connect.md).

## Still open

- The Power installed and its skills run in a running Kiro. Three of the five hooks not yet seen firing.
- The `tilt-light` example itself through MCP. The live proof ran `check_plan` and `get_sheets` on a new tilt alarm plan with the same tilt switch card, not on the example.
- The `wiring-sheets` property tests W1 to W7 (from task 1.2).
- Per-step tests on the sheets page (`firmware-and-bridge` task 9.7).
- A lost fix. In a plan where one fix removes a connection and another fix moves the same connection in the same pass, the move is lost but is still listed among the fixes. Seen only on a nonsense plan (servo signal on EN, ground on TX0), found while fixing the S1 counterexample. It is inside the rule engine and was left unfixed before the deadline.
- `check_plan` and `get_sheets` disagree on a bare active buzzer. `check_plan` reports the plan as not buildable (`LOAD_NEEDS_DRIVER`) with no fix offered, while `get_sheets` builds the same plan by switching to the buzzer module. Kiro logged this on 3 December; it is not changed.
- Opening a second `#plan=` link while already on `/check` needs a reload: the page reads the link once, when it opens.

## Where the numbers come from

| Number | Command, run in the repo root |
|---|---|
| 11 specs | `ls -d .kiro/specs/*/ \| wc -l` |
| 187 requirements | `cat .kiro/specs/*/requirements.md \| grep -cE '^### Requirement'` |
| 133 properties (Kiro's specs; L6 is a test-only property in no spec) | `cat .kiro/specs/*/design.md \| grep -cE '^### Property [0-9A-Za-z]+'` |
| Sub-tasks ticked | `grep -cE '^\s+- \[x\]\*? [0-9]+\.[0-9]+' .kiro/specs/<spec>/tasks.md`, and `\[ \]` for open ones (`\[~\]` for in progress) |
| 9 steering files | `ls .kiro/steering/*.md \| wc -l` |
| 5 hooks, 1 in the Power | `ls .kiro/hooks/*.json \| wc -l`; `ls power/*/hooks/*.json \| wc -l` |
| 9 MCP tools | the `def(` entries of `TOOLS` in `src/connect/registry.ts`; `tools/list` on `npm run mcp:stdio` and on `POST /api/mcp` |
| 124 property test files (Kiro 59, Claude agents 51, Antigravity 14) | `git ls-files \| grep -c '\.property\.test\.ts$'` |
| 14 counterexample tests | `ls tests/fixtures/counterexamples/*.test.ts \| wc -l` |
| 25 part cards, 178 hand checks on them | `ls data/parts/*.json \| wc -l`; the length of `trust.hand_checks` summed over the cards |
| 13 example plan files, 12 with a page | `ls data/plans/examples/*.igor.json \| wc -l`; the entries of `EXAMPLES` in `app/check/examples.ts` |
| 6 example plans with a one-file sketch | `npm run check:sketches`, the "(one file)" lines of example plans |
| 67 problem codes | `npx tsx -e 'import {PROBLEM_CODES} from "./src/rules/problems"; console.log(Object.keys(PROBLEM_CODES).length)'` |
| 2,315 tests in 236 files (4 December, commit `8c5feae`) | `npm run test:fast` |
| 410 property tests in 127 files, all passed (4 December, commit `8c5feae`) | `npm run test:property` (the 127 files are the 124 property files and 3 other tests in `tests/property/`) |
| 288 commits and the split (4 December, `b9b9aec`; 224 on 1 December) | `git log --format='%h %an %ad %s' --date=short`, classified as described above |
| Lines by builder (4 December, `b9b9aec`; also run on `020332a` for 1 December) | `git blame -w --line-porcelain HEAD -- <file>` over the folders named above, files left out as described above |
| Lines added per day, 2 to 4 December | `git log --numstat --format='@%h %an %ad' --date=short -- src app firmware scripts tests power`, same files left out |
