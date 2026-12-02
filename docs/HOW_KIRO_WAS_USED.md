# How Kiro was used to build IGOR

This is the Kiro write-up for the Kiroween 2026 submission. It is ordered by Kiro feature. Each section says what was done, where the evidence is, and one concrete outcome. It then says plainly which work Kiro did and which work other tools did.

Every number here was counted on branch `ai-route` on 1 December 2026, except where a line says 2 December. The commands are at the end. Kiro's session of 2 December has its own section near the end. The day-by-day record is [`kiro-log.md`](kiro-log.md).

## Short version

- Kiro wrote all the specs in `.kiro/specs/`: 8 by 1 December, holding 142 requirements and 104 correctness properties, and a ninth, `mcp-sheets`, on 2 December (12 requirements, 5 properties), which it also built.
- Kiro built the first two specs itself: the part loader and the whole electrical rule engine. That is 26 % of the code in the repo today, and it is the part that decides whether a plan is safe.
- Kiro's property tests found 8 real counterexamples in its own rule engine. Seven were bugs in the code and one was a bug in a test. Each is kept as a regression test.
- Kiro credits ran low on 29 November. From then on Kiro wrote specs, and Claude agents and Antigravity (Gemini) built from them or from briefs written by Claude.
- Three things are not yet confirmed inside a running Kiro: the four hook files in their current format, Kiro calling IGOR's MCP tools, and the Power. They are marked TO CONFIRM below.

| What | Count | Where |
|---|---|---|
| Specs | 8 | `.kiro/specs/` |
| Requirements in the specs | 142 (141 by Kiro, 1 in a Claude amendment) | `requirements.md` in each spec |
| Correctness properties in the designs | 104 | `design.md` in each spec |
| Steering files | 8 | `.kiro/steering/` |
| Hooks | 4 in the repo, 1 inside the Power | `.kiro/hooks/`, `power/breadboard-verified/hooks/` |
| MCP servers configured for Kiro | 3 (Context7, Playwright, IGOR's own) | `.kiro/settings/mcp.json` |
| MCP tools IGOR serves | 8 | `src/connect/registry.ts` |
| Powers | 1 | `power/breadboard-verified/` |
| Property test files | 108 | `tests/property/*.property.test.ts` |
| Counterexamples kept as tests | 12 | `tests/fixtures/counterexamples/` |
| Tests | 2,083 fast and 342 property, all passing | `npm run test:fast`, `npm run test:property` |

## 1. Spec-driven development

**What was done.** Each spec follows Kiro's requirements-first flow: `requirements.md` in EARS form, Analyze Requirements, `design.md` with numbered correctness properties, then `tasks.md` with the tests inside each task group.

| Spec | Requirements | Properties | Sub-tasks ticked | Spec written by | Built by |
|---|---|---|---|---|---|
| `parts-and-schemas` | 13 | 24 | 54 of 54 | Kiro | Kiro |
| `rules-and-recipes` | 19 | 23 | 75 of 75 | Kiro, starting from a requirements draft by Claude | Kiro |
| `planner` | 17 | 8 | 42 of 42 | Kiro | Claude agents |
| `render-guide-print` | 13 | 9 | 0 of 36 | Kiro | Not started |
| `virtual-lab` | 20 | 13 | 32 of 45 | Kiro | Claude agents |
| `firmware-and-bridge` | 26 | 11 | 39 of 44 | Kiro | Claude agents |
| `connect` | 19 | 5 | 38 of 38 | Kiro | Claude agents |
| `own-parts` | 15 | 11 | 33 of 33 | Kiro. Requirement 15 and three amendments are by Claude and say so in the file. | Antigravity (Gemini) |

**Evidence.**

- `.kiro/specs/*/requirements.md`, `design.md`, `tasks.md`.
- Kiro's own run records for the two specs it built: `.kiro/specs/parts-and-schemas/tasks.meta.json` (63 execution entries, 8 property-test tasks passed) and `.kiro/specs/rules-and-recipes/tasks.meta.json` (87 entries, 22 passed).
- One commit per task group, with the spec and task in the message, as `.kiro/steering/workflow.md` asks. Example: `7020fe8 feat(rules): add pin legality rules and pin chooser [spec rules-and-recipes task 4]`.
- Analyze Requirements answers: in `kiro-log.md` for `rules-and-recipes` (5 questions), `virtual-lab` (10), `render-guide-print` (4) and `firmware-and-bridge` (9 items), and in `requirements.md` for `connect` (5). The rule was to take the stricter option each time. The answers for `parts-and-schemas` and `planner` were not recorded.

**Outcome 1: Kiro corrected the draft it was given.** Claude drafted the `rules-and-recipes` requirements before the first Kiro session. Kiro read the draft against the code it had just built in `src/parts` and changed it in 15 logged places (`kiro-log.md`, "Design decisions that differ from the draft"). One example: draft Requirement 6.7 could never fire, because a plan has no separate supply part. Kiro replaced it with a check of `power.external_v` that fails closed when the value is missing.

**Outcome 2: Kiro refused a recorded answer.** For Requirement 14.11 the Analyze Requirements tool recorded the answer "replace" (a recipe conflict replaces the two recipes' own blockers). Kiro rejected it, because removing blockers breaks the rule "recipes only tighten" in 14.4. Both blockers stay.

**Outcome 3: a Kiro spec was built by a different tool without touching the engine.** Kiro wrote `own-parts` with 11 properties (O1 to O11). Antigravity built all 11 task groups from it. `git diff 7d5fb2b 7effb6f -- src/rules src/planner` is empty: the new feature changed nothing in the rule engine or the planner, as the spec's final task requires.

## 2. Steering

**What was done.** Eight steering files. Four load always (`product.md`, `tech.md`, `structure.md`, `workflow.md`). Four load by file pattern (`electrical-safety.md`, `parts-library.md`, `firmware-protocol.md`, `testing.md`). They were drafted with Claude before the first Kiro session (`kiro-log.md`, first entry). Kiro's bootstrap entry in the log records that it read them first.

**Evidence.** `.kiro/steering/*.md`. The front matter of each file shows its `inclusion` mode and patterns.

**Outcome.** `structure.md` says: if you write `if (part.id === ...)` anywhere in `src/`, stop. `electrical-safety.md` says limits come from the board profile, not from numbers in code. Kiro turned both into Requirement 19 of `rules-and-recipes` and into a test, `src/rules/boundary.test.ts`, which scans the rule files for id comparisons and electrical number literals. In task group 6 that test flagged a literal `3` in Kiro's own `loads.ts`, and Kiro replaced it with a structural check (`kiro-log.md`, "task 6").

## 3. Hooks

**What was done.**

- 28 November: Kiro created two hooks in the bootstrap session, in the hook format of that time: validate the data on save, and run the tests on save. The tests hook was first an agent hook. It was changed to a command hook, because an agent call on every save spends credits and can fire in the middle of an edit (commit `d27d066`).
- Those two hooks fired during the bootstrap and the start of the first spec. Each save opened a new Kiro session that asked for approval, so they were moved aside on the owner's laptop early on 28 November. No hook was active while Kiro built the rule engine.
- 29 November: for the `connect` spec, Kiro read Kiro's hook documentation and wrote the current format into `design.md` (`.kiro/hooks/<id>.json`, `"version": "v1"`, trigger `PostFileSave`). A Claude agent then wrote three hooks in that format from Kiro's task list and removed the two old files (commit `86385de`).
- 30 November: a fourth hook came from task 10 of Kiro's `own-parts` spec, written in Antigravity (commit `d9446ae`).

| Hook | On save of | Runs |
|---|---|---|
| `validate-data-on-save.json` | `data/**/*.json` | `npm run validate:data` |
| `test-rules-on-save.json` | `src/rules/`, `data/recipes/` | `npm run test:property` |
| `test-firmware-contract-on-save.json` | `docs/contracts/`, `src/bridge/`, `firmware/` | contract tests and `npm run firmware:test` |
| `part-prompt-on-save.json` | `src/ownparts/prompt/` | regenerates `docs/part-prompt.md`, runs the own-parts tests |

**Evidence.** `.kiro/hooks/*.json`; format and matcher tests in `tests/hooks/hook-format.test.ts`, `tests/hooks/power-and-hooks.test.ts` and `src/ownparts/prompt/hook.test.ts`.

**Outcome.** The lesson from the first day is in the files: all four repo hooks are command hooks, so a save costs no credits.

**TO CONFIRM.** Whether any of the four hooks in the current format has fired in a running Kiro. The format was confirmed from Kiro's documentation and by tests, not by a recorded run.

## 4. MCP

**Kiro as an MCP client.** `.kiro/settings/mcp.json` configures Context7 and Playwright. The owner added the file by hand, because Kiro could not write under `.kiro/settings/` (`kiro-log.md`, "Brief 001 part A"). In the bootstrap session Context7 was not available. For the `connect` design, Kiro's own log entry says it used Context7 to check the pinned MCP packages and found that `mcp-handler@2.4.0` needs `@modelcontextprotocol/server`, not the `sdk` package that `tech.md` names. That is Kiro's report and was not checked independently; the agent that built the server confirmed the dependency with `npm view`. No use of Playwright is recorded.

**IGOR as an MCP server.** Kiro wrote the `connect` spec (19 requirements). Claude agents built it. The server gives any agent the same rule engine as the website, over HTTP (`app/api/mcp/`) and stdio (`scripts/mcp-stdio.ts`). The third entry in `.kiro/settings/mcp.json`, `igor`, points Kiro at the stdio server.

Tools (9): `check_plan`, `apply_fixes`, `find_part`, `get_part`, `get_board`, `validate_part_card`, `create_build`, `pin_sync_check`, `get_sheets`.

**Evidence.** `src/connect/registry.ts`; 19 schema files in `data/schemas/mcp/` (17 on 1 December; `get_sheets` added two on 2 December); four property test files `tests/property/c1-*.property.test.ts` to `c4-*.property.test.ts` (results match their schema, same answer over both transports, no tool can make a card verified, `check_plan` equals the rule engine).

**Outcome.** Checked on 1 December: `tools/list` returns the same 8 tools over HTTP and over stdio (the registry lists 9 since 2 December; this check was not repeated). `check_plan` on the demo plan (`data/plans/examples/ultrasonic-no-divider.igor.json`) returns the blocker `LEVEL_5V_ON_3V3` with the fix id `divider:U1.Echo->D19`, and lists the three part cards in the plan as unverified.

**TO CONFIRM.** Whether Kiro has called IGOR's tools in a session. `kiro-log.md` leaves this for the owner and records no result.

## 5. Powers

**What was done.** The `connect` spec includes a Kiro Power, `breadboard-verified`. For the design, Kiro read the Kiro documentation pages "Powers" and "Create powers" and recorded the layout. It also recorded a finding: no Kiro page says that Kiro loads hooks from inside an installed Power. So the design ships the hook as a file for the person to copy. A Claude agent built the Power from Kiro's task list.

**Evidence.** `power/breadboard-verified/`:

- `plugin.json`: name, version, description.
- `mcp.json`: IGOR's server, as an HTTP entry and a stdio entry.
- `skills/igor-workflow/SKILL.md`: 11 steps for an agent. Check the plan, apply the fixes, take every pin number from the plan, never mark anything verified, stop on a refusal.
- `hooks/pin-sync.json`: an agent hook that calls `pin_sync_check` when a firmware file or the plan is saved.
- `power.test.ts`: checks these files.

**Outcome.** The fixture project `tests/fixtures/power-project/` holds a plan and a sketch. With one pin constant changed from 18 to 4, `pin_sync_check` reports exactly one mismatch, a blocker, and names `U1.Trig` (`tests/fixtures/power-project/fixture.test.ts`).

**TO CONFIRM.** The Power has not been recorded as installed in Kiro. The layout follows the documentation and still needs checking inside Kiro (`docs/connect.md` says the same).

## 6. Property-based testing

**What was done.** `.kiro/steering/testing.md` sets the rules: properties first, an oracle that is simpler than the code, at least 500 runs, keep every shrunk counterexample, never weaken a property to make it pass. Kiro wrote the properties into each design and the tests into each task list.

**Evidence.**

- 108 property test files in `tests/property/`, using fast-check. All take their run count from `tests/property/helpers/fc-config.ts`, which sets a floor of 500. Four side assertions in three files use fewer runs.
- Who first added each file: Kiro 47, Claude agents 47, Antigravity 14.
- 12 counterexample tests in `tests/fixtures/counterexamples/`. Kiro added 8 while building the rule engine. Claude agents added 4 later.

**Outcomes: bugs Kiro's property tests caught in Kiro's own code.** All are in `kiro-log.md` with their fast-check seeds.

| Seed | What the property found | Fix |
|---|---|---|
| `-221525048` | A buzzer that must stay off at power-up was moved by a recipe fix onto D14, a pin that pulses at boot. | A recipe's target pin must also pass the general pin rules (`pinLegalityFor`). |
| `-575035224` | A sensor's signal pin wired to `GND` raised no problem at all. The pin check skipped header pins that carry a supply. | The role check now runs for every signal pin on a net that holds a supply pin. |
| `-1446735382` | Applying the same fixes twice moved a different wire, and added a divider a second time. | A fix that is already in the plan is recognised by its content and skipped. |
| `1542502992` | A worst-case range ended at -6.7 when a corner value was -6.699999999999999. Rounding had moved the bound inside the true range. | Bounds are clamped so rounding never moves them inward. |
| `1183171846` | The code was right and the test's oracle was wrong. | The oracle was fixed. No rule changed. |

The other three from Kiro's sessions: a powered check that claimed to protect against wiring faults, problem messages longer than the two sentences the requirement allows, and output that depended on the order of parts in the plan.

**Limits, stated in the log.** The fixes were not reverted to show each counterexample test failing, so "fails without the fix" rests on the recorded counterexample. One later property test, built by a Claude agent, found two cases where the simple meter model in Kiro's rule code disagrees with the circuit solver. They are pinned in `tests/fixtures/counterexamples/l1-naive-meter-disagreements.test.ts` and are not fixed.

## How the work was split between Kiro and other tools

**The order of events.**

1. Before 28 November. Claude drafted the steering files, the JSON Schemas, the board profile, the first part cards, the IGOR prompt, the firmware protocol contract and the first `rules-and-recipes` requirements. No code existed.
2. 28 and 29 November. Kiro bootstrapped the app and built `parts-and-schemas` and `rules-and-recipes` in full, with their property tests.
3. 29 November. Kiro credits ran low. Kiro wrote the specs `planner`, `virtual-lab`, `render-guide-print`, `firmware-and-bridge` and `connect` and ran no task in them. Claude agents built the planner, the circuit solver, the firmware and bridge, and the MCP server from Kiro's task lists. Claude agents also built the pages, the on-screen bench and the `/make` page from briefs, with no Kiro spec.
4. 30 November. Antigravity (Gemini) built the wiring sheets from a brief written by Claude. Kiro wrote the `own-parts` spec, and Antigravity built it.
5. 1 December. Antigravity built the hosted AI route and three rounds of fixes from briefs written by Claude. Claude agents wrote a sheet-text audit with nine fixes, eight part cards with three example plans, the sketch download, the fixes that make the sketch compile for an ESP32, and the home page demo.

**The proportions.**

| Measure | Kiro | Claude agents | Antigravity | Other |
|---|---|---|---|---|
| Commits (224) | 28 | 143 | 44 | 9 (briefs and hand edits pushed by the owner) |
| Lines of code now in the repo (122,089) | 26 % | 54 % | 20 % | |
| Lines in `.kiro/specs/` (12,025) | 95 % | 2 % | 1 % | 3 % (what is left of Claude's first requirements draft) |
| Property test files first added (108) | 47 | 47 | 14 | |

Lines of code by module: `src/parts` is 88 % Kiro. `src/rules` is 92 % Kiro. `src/planner`, `src/lab`, `src/bridge`, `src/compose` and `firmware/` are 100 % Claude agents. `src/connect` is 90 % Claude agents. `src/ownparts` and `src/ai` are 99 % and 100 % Antigravity. `src/sheets` is 73 % Antigravity and 27 % Claude agents. `app/` is 54 % Claude agents and 46 % Antigravity.

**How these were measured, and their limits.**

- Kiro and Antigravity both ran on the owner's laptop, so both commit under his name, `ArunRahul7878`. Commits by Claude agents carry the author name `Claude`. The split of the owner's commits is by date and commit subject, checked against `kiro-log.md`: Kiro's commits end on 29 November, plus the `own-parts` spec commit `7d5fb2b` on 30 November.
- Lines are counted with `git blame -w` over `src/`, `app/`, `firmware/`, `scripts/`, `tests/` and `power/`, leaving out generated files, images and stored guide fixtures. Blame credits a line to the last commit that changed it.
- `kiro-log.md` has no entry for the second and third fix rounds, the sketch work or the home page demo of 1 December. For those, this file relies on the commit messages and on the briefs in `docs/briefs/ai-route/`.

**Other things a reader should know.**

- On the night of 27 to 28 November a Claude session operated Kiro's window while the owner slept. It pasted the first brief, answered six Analyze Requirements questions and approved shell commands. It wrote no application code (`kiro-log.md`, operator note).
- Nine early commits carry a trailer that names the Claude director session, not the model that wrote the code. The log's entry "Correction: commit attribution" lists them.
- Kiro has not reviewed any code built by Claude agents or Antigravity.
- Claude agents changed Kiro-built rule code on 29 November. Among the changes: four fixes logged as "post-spec fix" or "counterexample", and two passes after an outside review so that each rule's severity matches what is electrically true (`docs/rules-review-2026-11-29.md`). 8 % of the lines in `src/rules` are now theirs. Kiro has not reviewed those changes either.
- The owner decided what to build, tested each preview, and does every hardware check.

## 2 December: Kiro builds the `mcp-sheets` spec

With the hackathon's Kiro credits, Kiro ran one spec-first session on 2 December and built all of it itself. Commits `92e9f71` to `7cc306e` on `ai-route`, each ending in `[kiro]`.

- **Spec.** `.kiro/specs/mcp-sheets/`: 12 requirements, 5 correctness properties (S1 to S5), 6 task groups, all ticked.
- **Tool.** `get_sheets` (`src/connect/tools/get-sheets.ts`, schemas `data/schemas/mcp/get_sheets.input.schema.json` and `get_sheets.output.schema.json`). It takes a plan or an example id and returns the checked wiring steps, the wires, the plan text and the sketch. A refused plan or a plan with a blocker gets no sheets. It reuses the sheets page's own code through `app/api/mcp/sheets-adapter.ts`; `src/rules` and `src/planner` were not changed.
- **Property tests.** `tests/property/s1-*.property.test.ts` to `s5-*.property.test.ts`. They compare the tool with the same code the sheets page runs, so they show the tool and the page agree; they do not show the sheets are right.
- **A bug they found.** An existing property (`c2`), with `get_sheets` added to its inputs, produced a wire whose step number was `Infinity`: a wire between two board pins that no part touches. The cause was in the sheet model (`src/sheets/model.ts`), code another tool had built. Kiro fixed it in one line and kept the counterexample as `tests/fixtures/counterexamples/sheets-board-only-net-step.test.ts`.
- **Power.** The skill `power/breadboard-verified/skills/igor-workflow/SKILL.md` now tells an agent to call `get_sheets` after the plan passes.
- **Proof.** `scripts/prove-get-sheets.ts` calls the same handlers the server registers, for the night-light example: 2 steps, 7 wires, a sketch, and the link `/sheets/night-light`. It ran as a script, not through a connected MCP server: the `igor` server was not connected in that Kiro session. The arguments and results are in `kiro-log.md`.
- **Reviewed outside Kiro.** A Claude agent ran the full gate on a clean clone after the session.

## What Kiro will do next

The sessions below are planned. Neither has happened. Nothing in this section is in the repo yet.

**Planned: an "add a part with Kiro" contributor kit. TO CONFIRM after the session.**

- A steering guide for writing a part card. TO CONFIRM: file path.
- A hook that runs when a part card is saved. TO CONFIRM: file path and what it runs.
- A skill in the Power for adding a part. TO CONFIRM: file path.
- TO CONFIRM: one part card added with the kit, and what the hook reported.

**Planned: putting a checked plan on the board from the browser, from Kiro's `firmware-and-bridge` spec. TO CONFIRM after the session.**

## Where the numbers come from

| Number | Command, run in the repo root |
|---|---|
| 8 specs | `ls -d .kiro/specs/*/ \| wc -l` |
| 142 requirements | `grep -cE '^### Requirement' .kiro/specs/*/requirements.md` and add |
| 104 properties | `grep -cE '^### Property [0-9A-Za-z]+' .kiro/specs/*/design.md` and add |
| Sub-tasks ticked | `grep -cE '^\s+- \[x\]\*? [0-9]+\.[0-9]+' .kiro/specs/<spec>/tasks.md`, and `\[ \]` for open ones |
| 8 steering files | `ls .kiro/steering/*.md \| wc -l` |
| 4 hooks, 1 in the Power | `ls .kiro/hooks/*.json \| wc -l`; `ls power/*/hooks/*.json \| wc -l` |
| 9 MCP tools | `tools/list` on `npm run mcp:stdio` and on `POST /api/mcp` |
| 108 property test files | `git ls-files \| grep -c '\.property\.test\.ts$'` |
| 12 counterexample tests | `ls tests/fixtures/counterexamples/*.test.ts \| wc -l` |
| 2,083 tests in 216 files | `npm run test:fast` |
| 342 tests in 111 files | `npm run test:property` (the 111 files are the 108 above and 3 other tests in `tests/property/`) |
| 224 commits and the split | `git log --format='%h %an %ad %s' --date=short`, classified as described above |
| Lines by builder | `git blame -w --line-porcelain HEAD -- <file>` over the folders named above |
