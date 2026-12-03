# How IGOR used Kiro

> **Out of date, kept as the record of 29 Nov 2026.** The current write-up is [`docs/HOW_KIRO_WAS_USED.md`](../HOW_KIRO_WAS_USED.md). Since this file was written the MCP server, the Power, the planner, two more specs and the wiring sheets were built, so several statements below (for example "neither the MCP server nor the Power exists") are no longer true.

This is the "how we used Kiro" write-up for the Kiroween 2026 submission. It is organised by Kiro feature. Every claim points to a file in this repo; the day-by-day source is `docs/kiro-log.md`. Where Kiro did not do something, this file says so, in the last section.

Short version: Kiro wrote all six specs in `.kiro/specs/` and implemented the first two end to end (parts and schemas, then the rules engine), including their property tests, which found eight real counterexamples. When Kiro credits ran low, Claude agents implemented later task groups from Kiro's own `tasks.md` files and built the pages, firmware and board link from written briefs. Arun decided and does all hardware work; a Claude Fable director session wrote the briefs, and, while Arun was away, Claude sessions also operated Kiro's window (pasting briefs, answering Analyze Requirements with the stricter option, approving commands). No Kiro review of Claude-built code has happened yet.

## 1. Steering files

Eight files in `.kiro/steering/`. Three load always, four load by file pattern, plus a workflow file.

| File | Inclusion | What it constrains |
|---|---|---|
| `product.md` | always | What IGOR is, who it is for, the one rule ("Rules decide. The AI only reads and talks."), what IGOR refuses (mains, above 12 V DC, bare LiPo, motors over 1 A, RF, PCB), the judge path, scope locks, tone of every user-facing sentence |
| `tech.md` | always | Stack, pinned versions, pure core modules (no DOM, clock, randomness or network in `src/parts`, `rules`, `planner`, `lab`), units in field names, no `===` on floats (interval helpers instead), AI budget, "all code new for Kiroween", `.kiro` committed |
| `structure.md` | always | Repo layout, the nine planned specs, the one-way dependency order `parts → rules → planner → lab → render`, "no `if (part.id === ...)` in `src/`" |
| `electrical-safety.md` | `src/rules`, `planner`, `lab`, `data/recipes`, `data/boards`, property tests, those specs | Fail closed on missing data, hard limits from the board profile (3.6 V on a GPIO, 12 mA per pin, 100 mA total), ESP32 pin rules, worst case at every tolerance corner, gate order inside a stage, gate coverage, "say Unplug USB before any wire move" |
| `parts-library.md` | `data/**`, `src/parts`, `src/ai` | "Nothing is marked verified without `verified_by`", "only a person verifies", every number has a source or is `null` with a hand check, labels exactly as printed, recipes only tighten |
| `firmware-protocol.md` | `firmware/**`, `src/bridge/**`, `docs/contracts/**` | The serial contract is the source of truth; eight invariants (forbidden pins refused on the board, safe state, measurements are results not errors, the board measures and the host judges, pin sync, atomic config) |
| `testing.md` | test files, spec designs and task lists | The fourteen properties P1 to P14 and their owner specs, oracles simpler than the code, at least 500 runs, keep every shrunk counterexample, "do not weaken a property to make it pass" |
| `workflow.md` | always | Work arrives as a brief; requirements first, then Analyze Requirements, design with correctness properties, tasks with tests; commit per task group; append to the log; things only a person does |

The steering files were drafted with Claude before the first Kiro session (`docs/kiro-log.md`, first entry). In the bootstrap session Kiro read them first (log, "Brief 001 part A"), and they show up in its output: for example, Kiro's spec 2 design compares rail maximums with the board profile's `abs_max_v` instead of the literal 3.6 V (log, "Design decisions that differ from the draft"), and the rules engine has a boundary test that fails on electrical literals and part-id comparisons (`src/rules/boundary.test.ts`).

## 2. Spec-driven development

Every spec is a requirements-first feature spec: `requirements.md` (EARS form), `design.md` (with numbered correctness properties), `tasks.md` (numbered groups, tests inside each group).

| Spec | Requirements | Acceptance criteria (all EARS "SHALL") | Correctness properties in design | Task groups | Sub-tasks done | Implemented by |
|---|---|---|---|---|---|---|
| 1 `parts-and-schemas` | 13 | 128 | 24 | 9 | 54 of 54 | Kiro |
| 2 `rules-and-recipes` | 19 | 170 | 23 | 12 | 75 of 75 | Kiro |
| 3 `planner` | 17 | 116 | 8 | 7 | 31 of 42 | Claude agents, from Kiro's tasks (groups 1 to 5) |
| 4 `render-guide-print` | 13 | 110 | 9 | 8 | 0 of 36 | Not started |
| 5 `virtual-lab` | 20 | 126 | 13 | 8 | 14 of 45 | Claude agents, from Kiro's tasks (group 2, most of 3, part of 4) |
| 8 `connect` | 19 | 159 | 5 | 8 | 0 of 38 | Specified by Kiro, not yet built |
| **Total** | **101** | **809** | **82** | | | |

Counted from the spec files on 2026-11-29: requirements are `### Requirement` headings; criteria are numbered lines under them; properties are `### Property` headings in `design.md`; sub-tasks are `- [x]` and `- [ ]` lines in `tasks.md`.

**Property tests as acceptance criteria.** Requirements carry the property they serve in brackets. For example, spec 2 Requirement 13 is titled "Worst-case tolerance analysis [P4]", and criterion 13.3 says the analyzer "SHALL report, for each constraint, an interval that contains the value obtained at every Corner by direct calculation". That sentence became Property 11 and the brute-force oracle in `tests/property/p04-worst-case.property.test.ts`.

**Kiro's own run records.** For the two specs Kiro implemented, Kiro wrote `tasks.meta.json` next to `tasks.md`. It records an execution history per task (63 task entries for spec 1, 87 for spec 2) and the status of each property-based-test task (8 passed for spec 1, 22 passed for spec 2).

**Analyze Requirements, stricter option each time.** The rule given to Kiro (brief 002) was: for each question, choose the stricter, safer option and record it.

- Spec 1: six questions, answered by a Claude session operating Kiro's window overnight (operator note in the log, 29 Nov). The questions and answers were not recorded in the spec.
- Spec 2: five questions, answered by Arun on Claude's advice, all in the log. Example, 7.4: if an existing divider does not keep the pin under its absolute maximum, does the blocker still appear? Yes, with no fix and no second divider. One answer was overruled by Kiro itself: the tool recorded "replace" for 14.11 (should `RECIPE_CONFLICT` replace the two recipes' blockers?), and Kiro rejected it because replacing blockers breaks "recipes only tighten" (14.4). Both blockers stay.
- Spec 3: the questions and answers were not recorded; the section in `requirements.md` is still a placeholder (log, "spec planner written").
- Spec 4: four questions, in `.kiro/specs/render-guide-print/requirements.md`, "Analysis record". Example: every fix instruction starts "Unplug USB.", not only wire moves.
- Spec 5: ten questions, in the log and in `.kiro/specs/virtual-lab/requirements.md`, "Requirements analysis". Example, 3.3: with no data on the board's internal paths, any probe on the board reads "unknown" and cannot pass a gate.

**Kiro correcting a draft.** The spec 2 requirements were first drafted by Claude outside Kiro. Kiro read the draft against the finished `src/parts` code and changed it in fifteen places, all listed in the log under "Design decisions that differ from the draft". Three examples: rails are identified by the board profile's `provides`, not by header label (the 5 V rail is the `VIN` pin); old Requirement 6.7 could never fire, so Kiro replaced it with a check on `power.external_v`; and Kiro added Requirement 19 (public API, import boundary, no id comparisons, no electrical literals outside one table of default fix values).

**Spec amendments during implementation.** Kiro changed its own spec when the code showed the spec was wrong, in the same commit and logged: Requirement 4.3 (`pin-labels-unique`) now allows a repeated label when every pin with it is a ground pin, because the real DevKit has a `GND` on each header (log, "task 5.4"); Requirement 6.9 (`SUPPLY_ON_GROUND`, a part's supply pin wired to ground) was added after Kiro's example tests showed a reversed supply raised nothing (log, "task 5.3"); Requirement 19.1's `acceptFixes` signature was corrected to match the design (log, "task 1.2").

## 3. What Kiro's property tests caught

All from spec 2, all found by Kiro while running its own tasks, each kept as a regression test in `tests/fixtures/counterexamples/` and written up in `docs/kiro-log.md` (spec 2 closing entry). Seeds are fast-check seeds.

| Seed | Property | What was wrong | Fix |
|---|---|---|---|
| `1542502992` (path `62:9:10:16:1:4:0:0:0:1:1:1`) | Property 11, P4 interval soundness | LED current at `vs` = 1 V, `vf` 1.67 to 1.73 V, `r` = 100 Ω: the corner value was -6.699999999999999 but the reported range ended at -6.7. Rounding slack moved a bound inside the true extreme. | Bounds clamped so rounding never moves them inside the corner extreme (`src/rules/worst-case.ts`) |
| `-575035224` (path `2:0`) | Property 5, P8 pin legality | A soil sensor's analog output wired to `board.GND` raised no pin problem: header pins that carry a rail become `rail:` nodes, and the role check only looked at `board:` nodes. | Role check runs for every signal pin on a net with a rail member (`src/rules/rules/pins.ts`) |
| `-221525048` (path `15:1:0:0`) | Property 6, pin chooser | The buzzer recipe's fix moved a buzzer that must stay off at power-up onto D14, a pin that pulses at boot. The recipe chooser checked only its own constraint. | Recipe move targets must also pass the generic legality check (`pinLegalityFor`) |
| `-870935132` (imported run `-1761117494`) | Property 18, gate phases (P5 data) | A recipe added a powered gate that claimed to protect against wrong-row faults; only unpowered gates may make that claim. | `withPhaseProtection` shared by generated and recipe gates (`src/rules/gates/generate.ts`) |
| `1183171846` (path `142:17`) | Property 12, P4 fix safety | **The test oracle was wrong, the code was right**: with a rail shorted onto ground, the oracle lost the divider's bottom leg. | Oracle fixed; nothing in `src/rules` changed |
| `-1446735382` (path `3:2:3:3:3:3:3:3`) | Property 21, fix idempotence | Applying a result's fixes twice moved a different wire (connection indexes shift after a removal), and a renamed divider was added a second time. | Already-applied fixes recognised by content; stale index operations skipped (`src/rules/fixes/patch.ts`) |
| `-1967844337`, `-1015040124`, `1487651529` | Property 22, problem shape | Several problem messages had three sentences; the requirement allows two. | Messages rewritten in eight rule files |
| `1211489902` (path `72:22:2:3:3:3:3:3:4`) | Property 2, order and name independence | A coverage-gap message and fault id depended on which way round a wire was written; `dataFrom` depended on part order. | Endpoints sorted; `dataFrom` sorted (`src/rules/gates/coverage.ts`, `src/rules/runner.ts`) |

In spec 1, a canonical-form property failed on integer-like object keys (`"5"` next to `"3a-a"`). The serializer was right and the oracle (`JSON.parse` then `JSON.stringify`) was wrong; the seed was not recorded (log, "Spec parts-and-schemas: summary").

The log is also honest about the limit of these fixtures: the fixes were not reverted to show each fixture failing, so "fails without the fix" rests on the counterexample as recorded (log, "task 11.7").

Two further counterexamples were found after spec 2, in code built by Claude agents or on Kiro's code by a Claude agent; they are in section 8.

## 4. Agent hooks

Two hooks were created by Kiro in the bootstrap on 28 Nov (log, "Brief 001 part A"), both `runCommand` on `fileEdited`:

- `validate-data-on-save`: saving `data/**/*.json` runs `npm run validate:data`.
- `related-tests-on-save`: saving under `src/` or `tests/` runs `npm test`.

The tests-on-save hook was first an `askAgent` hook; after review it became a `runCommand` hook, because an agent call on every save spends credits and can fire mid-edit.

**They were active only briefly.** They fired during the bootstrap and the start of spec 1. Each save opened a new Kiro session asking for approval, so early on 28 Nov the director moved both to `.kiro/hooks-paused/` on Arun's laptop (not committed). **No hook was active during spec 2 or any later work.** Git still has the two files under `.kiro/hooks/`, in the old format. (The spec 2 closing entry in the log lists "hooks (validate on save, tests on save)" among the features used; that line is wrong for spec 2 and is corrected in the log's "Correction" entry.) The `connect` spec, specified by Kiro and not yet built, restores them in Kiro's current hook format; that has not been done. The richer hook set planned in `.kiro/steering/testing.md` (full property suite on rules changes, contract tests on protocol changes, judge path before deploy, pin sync in a user's repo) does not exist.

## 5. MCP

`.kiro/settings/mcp.json` configures two MCP servers for Kiro: **Context7** (current library docs) and **Playwright** (browser). Kiro could not write this file itself (a permission rule blocks `.kiro/settings/`), so Arun added it by hand (log, "Brief 001 part A"). In the bootstrap session Context7 was not available, so the Next.js setup was checked against the official installation page instead (same entry). Status: configured and connected (both showed as connected in Kiro from 28 Nov); use not confirmed. The one exception is Kiro's own log entry for the `connect` design ("spec connect, design written"), which says it used Context7; that is Kiro's self-report, not independently checked.

IGOR's own MCP server (`/api/mcp`, tools such as `check_plan` and `create_build`) and the Kiro Power (`power/breadboard-verified/`) are the subject of spec 8, `connect`. **The `connect` spec is specified by Kiro (`.kiro/specs/connect/`: requirements, design, tasks; brief 008), not yet built; neither the MCP server nor the Power exists**: no task is ticked, there is no `app/api/mcp/`, no `power/`, and `src/connect/index.ts` is empty. (The `/connect` page on the site is the board link over Web Serial, not the MCP server.)

## 6. Vibe sessions and spec sessions

- **Vibe:** the bootstrap (brief 001 part A) was a Kiro chat in Vibe mode: Next.js, tooling, the data validator, empty modules and the two hooks (commits `e915792`, `d27d066`).
- **Spec, fully run by Kiro:** spec 1 (commits `68a9056` to `5b9194a`, one per task group) and spec 2 (`313d617` to `ee7e738`).
- **Spec, written by Kiro and stopped:** specs 3, 4 and 5 (commits `2a7a75f`, `7a172ef`, `08d32b1`). Briefs 004 and 005 asked Kiro to write the spec and stop, so that Claude agents could implement from `tasks.md` with less Kiro credit.
- **Spec, written by Kiro, not built:** spec 8 `connect` (brief 008; `.kiro/specs/connect/`, no task ticked).
- Brief 002b planned a small Vibe session for the `/check` page; it was built by a Claude agent instead (log, "brief 002b").

Kiro's commits are made from Arun's laptop, so they carry his Git identity (`ArunRahul7878`). Commits by Claude agents carry the author name `Claude`. Nine early commits (`5a96c88`, `67de335`, `3a8da5a`, `b2cd0a9`, `e3e63c8`, `eb50e5e`, `e7dbdf7`, `809bd99`, `ac5f85a`) carry the trailer `Co-Authored-By: Claude Fable 5.2`, which names the director session, not the model that wrote the code: the builders were Claude Sonnet or Claude Opus agents (see "Correction: commit attribution" in `docs/kiro-log.md`).

## 7. The director workflow

- **Briefs.** Each piece of work starts as a written brief in `docs/briefs/` (001 to 005, plus 002b and 003c). A brief names the spec, the properties it must leave green, the Kiro feature to use, the exact prompt to paste, and the checks that define done. `docs/briefs/README.md` explains the loop.
- **Clean-clone checks.** After each checkpoint the director pulls the repo into a fresh clone, runs `npm ci`, data validation, typecheck, lint, tests and build, reads the diff and opens the deployed site. Claude agents follow the same rule: each works in its own clone and must pass that gate before pushing (agent rules kept in the director's workspace, not in this repo).
- **Design review before code.** For the planner, the first Claude agent wrote `docs/briefs/003c-planner-reconciliation.md` before any code: five defects in Kiro's design (for example, Requirement 4.1 places the DevKit in a way that is physically impossible on two real breadboards) and the stricter resolution of each.
- **Kiro reviews afterwards: planned, not done.** Post-spec fixes by Claude agents to Kiro's rules code are logged as "to be reviewed by Kiro" (log, 29 Nov). No such review has happened. Two bugs found by a Claude-built solver's property test in Kiro's naive meter (pinned in `tests/fixtures/counterexamples/`) are being held for a Kiro bug-fix spec when more credits arrive.
- **Reviews of Kiro's work** were given to Kiro as director notes pasted into its chat and as follow-up briefs. There are no review files in `docs/briefs/`.

## 8. What Kiro did not do

Everything below was built by Claude agents (Anthropic models), not by Kiro. Each is logged in `docs/kiro-log.md` with "Built by a Claude ... agent (not Kiro)" or "drafted outside Kiro".

**Drafted with Claude before the first Kiro session:** the steering files, the JSON Schemas, the board profile, the first eleven part cards and two recipes, three example plans, the IGOR prompt (`docs/igor-prompt.md`), the first draft of the spec 2 requirements, the firmware serial protocol contract, and the briefs. See `docs/submission/kickoff-pack-2026-11-28.md`.

**Built from briefs, outside any Kiro spec:**

- `/check` page, plain-language problem text, variant chooser (`app/check/`, `src/render/check-view.ts`, `problem-text.ts`, `variant-choice.ts`).
- Three more part cards (`potentiometer-10k`, `capacitor-electrolytic`, `mpu6050-gy521`) and six more example plans (`ultrasonic-no-divider`, `blink-button`, `servo-pot`, `servo-pot-vin`, `loadcell-scale`, `dual-mpu6050`).
- Three post-spec changes to Kiro's rules code: the I2C address-clash fix became a wire (new optional card field `interface.address_pin`), a potentiometer divider into an ADC pin now raises `ANALOG_OVER_RANGE`, and the bulk-capacitor check compares nominal values.
- The breadboard drawing and the guided-build preview (`src/render/breadboard/`, `app/build/preview/`), including the hand-written Blink + button guide fixture.
- The virtual bench and the 30-second judge path (`src/lab/connectivity.ts`, `faults.ts`, `src/render/virtual-bench.ts`).
- The home page (`app/page.tsx`, `app/start/`).
- The firmware bridge: protocol codec, client, Web Serial transport, firmware simulator, the `/connect` page and in-browser flashing with esptool-js (`src/bridge/`, `app/connect/`).
- The IGOR firmware (`firmware/`) and the "Clarifications to v1" section of the protocol contract.
- The generated browser part library (`scripts/gen-library-index.ts`).

**Built from Kiro's task lists, outside Kiro:**

- Planner task groups 1 to 5 (`src/planner/`, the build-guide schema, properties P1, P5, P6, P8 and P9 on the planner side).
- Virtual Lab group 2, most of group 3 and part of group 4 (`src/lab/circuit.ts`, `linsolve.ts`, `solve.ts`, `meter.ts`; P7 and the L1 agreement property). Some task-list items were changed by director decision and logged: the board profile got a draft `internal_paths` instead of `null`, and resistance pass bands always come from the card tolerance.

**Counterexamples found in Claude agents' work:**

- Seed `975757180`, Property 2 (order independence), on Kiro's `src/rules/rules/loads.ts`: with two servos and no capacitor, the refs of the offered capacitors depended on part order. It appeared only once a capacitor card existed. Fixed by a Claude agent (log, "bulk-capacitor fix refs depended on part order").
- L1 agreement property, seeds 4 and 5: the rules' simple meter model disagrees with the solver (a reversed diode with a resistor path beside it; a resistor below the beep threshold). Pinned in `tests/fixtures/counterexamples/l1-naive-meter-disagreements.test.ts`; not fixed in `src/rules`; a Kiro bugfix spec for them is planned, not started (log, "spec virtual-lab, task group 4").

**Tests by origin.** On 2026-11-29 the suite has 1 215 tests in 161 files, all passing. Grouped by the commit that added each test file: 685 tests in files added by Kiro's commits (specs 1 and 2) and 530 in files added by Claude agents' commits. Later edits are counted with the commit that created the file, so a few tests that Claude agents added to Kiro's files count as Kiro's. (Method: `vitest run --reporter=json`, then `git log --diff-filter=A` per file.)

**Not done by anyone yet:** a real board run, any hand check beyond the USB chip, `planBuild`, the drawing and print spec, the AI routes, the MCP server and the Kiro Power.

Model names: for the nine commits listed in section 6 the trailer is not the builder's model; the log's correction entry is the record. The log entry for the breadboard preview (`ac5f85a`) says Sonnet, the director's record says Opus; the correction entry states Opus.
