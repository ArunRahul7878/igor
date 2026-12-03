# Implementation Plan: wiring-sheets

## Overview

The wiring sheets are built and tested. This plan adds only what is missing: the property tests listed in `design.md` as "Missing", on the example plans plus generated plans. It rewrites no working code and changes no sentence the sheets print. The language is TypeScript. Test files are new files in `tests/property/`, plus new regression tests in `tests/fixtures/counterexamples/` if a property fails.

Rules for every group:

- Work on the branch that is checked out (`git branch --show-current`, expected `kiro-work`). Never push to `main`. Push with `git push origin HEAD:ai-route`, once after this spec and once after each group of property tests.
- Limits: no new npm package, no change to `src/rules`, `src/planner` or `firmware/`, and no change to an existing test. New test files and new helper files only.
- The working copy may hold uncommitted changes that are not part of this spec. `git add` the files of the group by name. Never use `git add -A` or `git add .`.
- The gate before each push, one command per call, in this order: `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npm run build`. `npm run test:fast` does not run `tests/property/`, so each group also runs its own property files with `npx vitest run --config vitest.property.config.mts <file>`.
- Commits are small. The message ends with `[spec wiring-sheets task N] [kiro]`, where N is the group number.
- If a property fails:
  - Shrink it. Take the shrunk counterexample and the seed that fast-check prints.
  - Report it in `docs/kiro-log.md` (see task 5): the property, the seed, the shrunk input, what was wrong, the fix or the reason for no fix.
  - Keep it as a named regression test in `tests/fixtures/counterexamples/`, named after what was wrong, for example `sheets-<what>.test.ts`.
  - Then fix the code in `src/sheets` or `src/render/sheets`. The fix changes only the line that breaks the property and no other printed sentence. Do not weaken the property or its generator. A generator precondition may change only if the counterexample is a legitimate circuit, and a comment must say why.
  - If the fix would need a change in `src/rules`, `src/planner`, `firmware/` or `data/`, do not make it. Record it in the log, and mark that property test as a known failure with `it.fails(...)`, with a comment that names the log entry. Never use `it.skip`, `it.todo` or a silent early return. The repo has no earlier convention for known failures, so `it.fails` is the convention this spec sets.
  - The regression test for a counterexample that is a known failure uses `it.fails` too.
- Property tests are required tasks.

## Tasks

- [ ] 1. Shared helper and the wire properties (W1 and W7)
  - [ ] 1.1 Write the shared helper `tests/property/helpers/sheets-packs.ts`
    - Export `arbCheckedPack`: draws a plan from `arbAnyPlan` (`tests/property/arbitraries/mcp-inputs.ts`), runs `pagePipeline` (`tests/property/helpers/sheets-oracle.ts`), and returns `{ plan, checked, pack }` where `checked` is `verdict.plan` and `pack` is the Sheet_Pack or `null`.
    - Export `makePackCounter()`: returns `{ seen(pack), expectSome() }`. `seen` counts packs that are not `null`. `expectSome` fails the test when the count is zero.
    - Import from `app/check/library` only through `pagePipeline`. Add no logic that belongs to the sheets.
    - Do not edit `sheets-oracle.ts`.
    - _Requirements: 13.5_
  - [ ] 1.2 Write property test for the wires rebuilding the plan (Property 1, W1)
    - **Property 1: The wires rebuild the checked plan's connections exactly**
    - File: `tests/property/w1-sheets-wires-rebuild-plan.property.test.ts`. Header comment: `// Feature: wiring-sheets, Property 1: The wires rebuild the checked plan's connections exactly (W1)` and `// **Validates: Requirements 2.1, 2.2, 2.7, 2.8**`.
    - Oracle: a plain union-find over the connection strings of `checked.connections`. A connection endpoint `board.X` is the node `board:X`, with every `board:GND` the same node. An endpoint `REF.PIN` is the node `part:REF.PIN`.
    - Wire graph: a node for each board and part endpoint of each wire, `rail:<id>` for each Rail, `col:<id>` for each Column, and an edge for each Wire.
    - Assert that the set of board and part nodes is equal in both graphs, and that for every pair of those nodes the two graphs agree on whether they are in one component.
    - Use `fcParams()` and `{ timeout: 1_200_000 }`. Call `expectSome()` at the end.
    - _Requirements: 2.1, 2.2, 2.7, 2.8_
  - [ ] 1.3 Write property test for wire numbers and steps (Property 7, W7)
    - **Property 7: Every wire has a whole step number from 1 to the number of steps, and numbers run 1 to N**
    - File: `tests/property/w7-sheets-wire-numbers-and-steps.property.test.ts`. Header comment names Property 7 (W7) and Requirements 3.1, 3.2, 3.3, 3.5.
    - Assert for every pack: `wires[i].number === i + 1`; `Number.isInteger(step)` and `1 <= step <= steps.length`; `step` never lower than the step of the wire before; `steps[i].number === i + 1`; `JSON.parse(JSON.stringify(wires))` deep-equals `wires`.
    - Add a fixed example in the same file: copy the plan object from `tests/fixtures/counterexamples/sheets-board-only-net-step.test.ts` (do not import from that file) and assert that the wire from `board.D22` to `board.D15` has step 1.
    - _Requirements: 3.1, 3.2, 3.3, 3.5_
  - [ ] 1.4 Run the two property files
    - `npx vitest run --config vitest.property.config.mts tests/property/w1-sheets-wires-rebuild-plan.property.test.ts`
    - `npx vitest run --config vitest.property.config.mts tests/property/w7-sheets-wire-numbers-and-steps.property.test.ts`
    - On a failure follow the rules at the top of this file before continuing.
  - [ ] 1.5 Run the gate
    - `npm run validate:data`, then `npm run typecheck`, then `npm run lint`, then `npm run test:fast`, then `npm run build`, one command per call. All five must pass. `test:fast` may time out on `src/render/screens.test.ts` under load, as the log records; run that file alone before calling it a failure.
  - [ ] 1.6 Commit and push
    - `git add` the new files of this group by name, plus any regression test and any fix in `src/sheets` or `src/render/sheets`.
    - `git commit -m "test(sheets): wires rebuild the plan, wire numbers and steps [spec wiring-sheets task 1] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 2. The checks and the words (W2, W3 and W4)
  - [ ] 2.1 Write property tests for the supply check and the probes (Properties 2 and 3, W2 and W3)
    - **Property 2: Every step has the supply short check last, before power-up**
    - **Property 3: Every Beep and Silent line agrees with the netlist**
    - File: `tests/property/w2-sheets-supply-check-before-power.property.test.ts`, two `it` blocks. Header comment names Properties 2 and 3 and Requirements 5.4 to 5.7 and 6.1.
    - Property 2: for every step, the last line of `before` matches the pattern `/^Silent: (\+ rail(?: \((?:3\.3|5) V\))?|board 3V3|board VIN) ↔ (− rail|board GND)\./`, copied exactly from `src/sheets/model.test.ts`, and `works[0]` matches `/^Plug in USB\./`.
    - Property 3: for every `beforeChecks` item, a Probe exists exactly when the text matches `/^(Beep|Silent):/`; the text starts with "Beep:" exactly when `probe.expect` is `beep`; the net of each Probe node is found with `resolvePlan`, `buildNetlist` and `netOf` on `pack.plan` (a node `rail:<net>` is the net `<net>`), is not null, and is equal for a `beep` Probe and different for a `silent` Probe.
    - _Requirements: 5.4, 5.5, 5.6, 5.7, 6.1_
  - [ ] 2.2 Write property test for no promised test (Property 4, W4)
    - **Property 4: No sheet line promises a test the app cannot run**
    - File: `tests/property/w4-sheets-no-promised-test.property.test.ts`. Header comment names Property 4 and Requirement 6.5.
    - Join `verdictLine`, `notes`, `partsNeeded`, `rules`, `neverRules`, each step's `title`, `subLine`, `before` and `works`, `loadSketch` and `aiText` with newlines. Assert the text does not match `/self[- ]test/i`, `/connect a board/i` or `/cannot simulate/i`.
    - _Requirements: 6.5_
  - [ ] 2.3 Run the two property files
    - `npx vitest run --config vitest.property.config.mts tests/property/w2-sheets-supply-check-before-power.property.test.ts`
    - `npx vitest run --config vitest.property.config.mts tests/property/w4-sheets-no-promised-test.property.test.ts`
    - On a failure follow the rules at the top of this file. A counterexample whose cause is text in a part card is a known failure: card text is in `data/`.
  - [ ] 2.4 Run the gate
    - `npm run validate:data`, then `npm run typecheck`, then `npm run lint`, then `npm run test:fast`, then `npm run build`, one command per call. All five must pass.
  - [ ] 2.5 Commit and push
    - `git add` the new files of this group by name, plus any regression test and any fix in `src/sheets` or `src/render/sheets`.
    - `git commit -m "test(sheets): supply check last, probes agree with netlist, no promised test [spec wiring-sheets task 2] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 3. Jumpers and the coding AI text (W5 and W6)
  - [ ] 3.1 Write property test for jumper types (Property 5, W5)
    - **Property 5: Jumper types follow the connector on each end**
    - File: `tests/property/w5-sheets-jumper-follows-connector.property.test.ts`. Header comment names Property 5 and Requirements 4.1 to 4.5.
    - Write the end table in the test, as in the design: board is header (F); Rail and Column are hole (M); a part end is header (F) when the chosen part version has its own `pins`, else `female-socket` socket (M), `legs` leg (F), `wire-leads` with mount `flying-leads` lead (M), `wire-leads` otherwise bare wire, any other connector header (F). Read the card and the chosen version from the real library; the chosen version is `entry.variant`, or the default version, or the first version, as the card says.
    - Assert each Wire's jumper equals the table's result (`solder` when either end is bare), and `jumperCounts` equals the counts of each type, with `mm` and `solder` absent when zero.
    - Do not import `jumperFor` or `endFitOf`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_
  - [ ] 3.2 Write property test for the coding AI text (Property 6, W6)
    - **Property 6: The coding AI text loses no behaviour rule**
    - File: `tests/property/w6-sheets-ai-text-keeps-behaviour.property.test.ts`. Header comment names Property 6 and Requirements 7.1 to 7.5.
    - For a pack whose `plan.behavior` is defined, with `lines = aiText.split("\n")`:
      - the text contains `Behaviour: ` plus the summary when the summary is not empty, compared after collapsing whitespace and applying `roundHumanNumbers` (exported from `src/sheets/model.ts`) to the expected side only;
      - the text contains `sample every <sample_ms> ms` when `sample_ms` is set;
      - for each display there is a line that starts with two spaces and `<target> lines: `;
      - the rule lines are the `rules.length` lines that follow the display lines; rule `i` has a line that contains `<target> <action>` for each command of `then` and `otherwise`, each non-zero parameter value as `String(value)` with no rounding, and the first reading named in its condition.
    - If this property fails because a decimal parameter is rounded by `roundHumanNumbers`, follow the rules at the top of this file. The expected fix is in `src/sheets/model.ts` and changes only that rounding; record it in the log as a printed-number change.
    - Add one fixed example in the file with a rule parameter that has five decimals, so the finding stays named if the generator stops producing it.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_
  - [ ] 3.3 Run the two property files
    - `npx vitest run --config vitest.property.config.mts tests/property/w5-sheets-jumper-follows-connector.property.test.ts`
    - `npx vitest run --config vitest.property.config.mts tests/property/w6-sheets-ai-text-keeps-behaviour.property.test.ts`
    - On a failure follow the rules at the top of this file.
  - [ ] 3.4 Run the gate
    - `npm run validate:data`, then `npm run typecheck`, then `npm run lint`, then `npm run test:fast`, then `npm run build`, one command per call. All five must pass.
  - [ ] 3.5 Commit and push
    - `git add` the new files of this group by name, plus any regression test and any fix in `src/sheets` or `src/render/sheets`.
    - `git commit -m "test(sheets): jumper types follow the connector, coding AI text keeps behaviour [spec wiring-sheets task 3] [kiro]"`
    - `git push origin HEAD:ai-route`

- [ ] 4. Checkpoint: all six property files together
  - [ ] 4.1 Run the six files in one command
    - Run `npx vitest run --config vitest.property.config.mts tests/property/w1-sheets-wires-rebuild-plan.property.test.ts tests/property/w2-sheets-supply-check-before-power.property.test.ts tests/property/w4-sheets-no-promised-test.property.test.ts tests/property/w5-sheets-jumper-follows-connector.property.test.ts tests/property/w6-sheets-ai-text-keeps-behaviour.property.test.ts tests/property/w7-sheets-wire-numbers-and-steps.property.test.ts` once. Every file passes, or its only failure is an `it.fails` known failure that has a log entry.
      - Note any open question in the log entry of task 5.
    - _Requirements: 2.7, 3.1, 4.5, 5.7, 6.5, 7.2_

- [ ] 5. Append the log entry
  - [ ] 5.1 Append a dated entry to `docs/kiro-log.md`
    - Before editing, run `git diff --stat docs/kiro-log.md`. If the file already has uncommitted edits that are not yours, append the entry and leave the file uncommitted, and say so in the final message. If the diff is empty, append, commit and push.
    - The entry has: the date; the spec `wiring-sheets` and tasks 1 to 4; the Kiro features used (a spec written from existing code, requirements first, property tests); anything surprising, including the two known deviations in `design.md` (part-id branches in the PARTS NEEDED names, `src/sheets` importing `src/render` and `src/bridge`); every property with its result; for each counterexample the property, the seed, the shrunk input, what was wrong, the fix or the reason for no fix, and the name of the regression test; every `it.fails` known failure with the reason.
    - Write only what happened. Do not mark a card verified or a hand check done.
  - [ ] 5.2 Commit and push the entry (only if 5.1 found no other edits in the file)
    - `git add docs/kiro-log.md`
    - `git commit -m "docs(log): wiring-sheets property tests [spec wiring-sheets task 5] [kiro]"`
    - `git push origin HEAD:ai-route`

## Notes

- Property tests W1, W2 (with W3), W4, W5, W6 and W7 are required, not optional. W2 and W3 share one file, so there are six test files and no `w3` file.
- Traceability: Property 1 to 2.1, 2.2, 2.7, 2.8; Property 2 to 5.7, 6.1; Property 3 to 5.4 to 5.6; Property 4 to 6.5; Property 5 to 4.1 to 4.5; Property 6 to 7.1 to 7.6; Property 7 to 3.1 to 3.3, 3.5.
- No task changes `src/rules`, `src/planner`, `firmware/` or an existing test. A fix inside `src/sheets` or `src/render/sheets` happens only after a property fails, and only for the line that fails.
- Only Arun ticks hand checks or marks cards verified. No task does either.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["1.5"] },
    { "id": 4, "tasks": ["1.6"] },
    { "id": 5, "tasks": ["2.1", "2.2"] },
    { "id": 6, "tasks": ["2.3"] },
    { "id": 7, "tasks": ["2.4"] },
    { "id": 8, "tasks": ["2.5"] },
    { "id": 9, "tasks": ["3.1", "3.2"] },
    { "id": 10, "tasks": ["3.3"] },
    { "id": 11, "tasks": ["3.4"] },
    { "id": 12, "tasks": ["3.5"] },
    { "id": 13, "tasks": ["4.1"] },
    { "id": 14, "tasks": ["5.1"] },
    { "id": 15, "tasks": ["5.2"] }
  ]
}
```
