# Design Document

## Overview

This design describes the wiring sheets as they are today. It adds no code to `src/sheets`, `src/render/sheets` or `app/sheets`. Its new content is the list of correctness properties, a statement for each of what already tests it, and the six property tests that are missing.

The sheets turn one checked plan into a Sheet_Pack (a plain object), lay the pack out on a 1123 by 794 px sheet, and draw it three ways from the same pack and layout: React pages on screen, the same pages as print CSS, and standalone SVG pages that become a PDF. The MCP tool `get_sheets` reads the same pack through `app/api/mcp/sheets-adapter.ts`, and has its own spec (`mcp-sheets`).

## Architecture

```mermaid
flowchart LR
  plan[IGOR plan] --> defaults[resolveDefaultVariants]
  defaults --> verdict[planVerdict]
  verdict --> model[sheetPack in src/sheets/model.ts]
  model --> pack[Sheet_Pack]
  pack --> layout[layoutSheet in src/sheets/layout.ts]
  pack --> view[SheetPackView on screen and in print]
  layout --> view
  pack --> svg[sheetPageSvgElements]
  layout --> svg
  svg --> pdf[downloadSheetsPdf and pdf-writer]
  pack --> mcp[get_sheets adapter]
```

The Sheet_Model is the only module that decides content. It imports `src/parts`, `src/rules`, `src/planner`, `src/bridge` (run config and sketch) and `src/render` (`planVerdict`, `plannedBuild`, resistor bands). The layout reads only the pack. The renderer reads the pack and the layout. `app/sheets` adds the toolbar, the variant chooser, the board strip and the blocked message, and holds no electrical logic.

## Components and Interfaces

### `src/sheets/model.ts`

`sheetPack(id, plan, context)` returns `{ ok: true, pack }` or `{ ok: false, code, message }`. The codes are `REFUSED`, `OPEN_BLOCKERS`, `RESOLVE_FAILED`, `NET_TOO_WIDE` and the planner's own first code.

Order of work inside the function:

1. `planVerdict` gives the Checked_Plan. A refusal or an open problem stops here.
2. `resolvePlan`, `buildNetlist` and `netOf` give the nets. A signal net that is too wide stops here.
3. `plannedBuild` gives the planner guide. A guide that fails only with `FOOTPRINT_UNKNOWN` is replaced by `checkPlan` and `groupModules`.
4. Step list: module stages of the guide, or the module grouping.
5. Drafts of Wires: power Rails first, then Columns, then direct wires. Each draft carries a step, a bucket and two order keys. The drafts are sorted, numbered 1 to N, and given a jumper type from `jumperFor(endFitOf(from), endFitOf(to))`.
6. Per Step: `before` lines (USB line, part label lines, "Beep:" lines, "Silent:" lines, divider and capacitor lines, the Supply_Check last) and `works` lines (power-up line, part lines, load-program line on the last Step, unplug line otherwise).
7. Boxes and text: parts needed, rules, never-rules, colour legend, Coding_AI_Text, sketch and load-sketch lines.

### `src/sheets/layout.ts`

`layoutSheet(pack)` returns modules, symbols, board, Rail strips, Columns and Wires with orthogonal paths and badge positions. It keeps four hard rules (no shared segment, no wire through an obstacle, both ends on their pad, a clean badge on each wire). The pure helpers `segmentCrossesBox`, `segmentsShareSegment` and `distPointToPath` are exported so tests can check the rules independently.

### `src/render/sheets/`

`SheetPackView` and `sheetPageCount` draw the pages. `sheetPageSvgElements` draws the same pages as standalone SVG. `downloadSheetsPdf` rasterises those pages and `buildJpegPdf` writes a PDF 1.4 file with no library. `CopyAiButton`, `downloadSketchFile` and `sketchFallbackLine` serve the toolbar. `sheets.css` holds `@page { size: A4 landscape; margin: 0 }` and the print rules.

### `app/sheets/`

`SheetsPage` reads an example id or the plan in `sessionStorage`, gives default versions, runs `planVerdict` and the Sheet_Model, and shows either the pages or the blocked message. `BoardStrip` is the screen-only "Put it on my board" strip (spec `firmware-and-bridge`).

## Data Models

The Sheet_Pack types in `src/sheets/model.ts` are the contract: `SheetPack`, `SheetPart`, `SheetWire`, `SheetEndpoint`, `SheetStep`, `SheetCheckItem`, `SheetProbe`, `SheetRail`, `SheetColumn`. A wire end is one of `board`, `part`, `rail` or `column`. A Probe holds two netlist node ids and the expected result `beep` or `silent`. The layout types are in `src/sheets/layout.ts`. No data is stored: the pack is derived from the plan on every call (structure.md, "One source of truth").

## Correctness Properties

*A property is a statement that holds for every input in a defined set. Each property below names the requirements it checks and the P-number from `testing.md` where one applies. The status line says what already tests it.*

The inputs for the missing property tests are the example plans (those that `examplePlanNames()` gives) and the plans from `arbPlan` over the real part cards, as in `tests/property/arbitraries/mcp-inputs.ts` (`arbAnyPlan`). Each plan goes through `pagePipeline` in `tests/property/helpers/sheets-oracle.ts`, which does what the sheets page does: default versions, `planVerdict`, `sheetPack`. A plan with no pack (refused or blocked) is skipped. Each property test counts the packs it checked and fails when the count is zero.

### Property 1: The wires rebuild the checked plan's connections exactly (W1)

*For any* Checked_Plan with a pack, let the plan graph have the endpoints named in the plan's connections as nodes and the connections as edges, with all board pins labelled `GND` as one node. Let the wire graph have the pack's board and part endpoints as nodes, with every Rail and Column as an extra node, and every Wire as an edge. Then the two graphs have the same endpoint nodes, and two endpoints are in the same component in one graph exactly when they are in the same component in the other.

**Validates: Requirements 2.1, 2.2, 2.7, 2.8.**
- Traces to: no P-number covers this directly. It is the sheet-side form of P14 (a derived artifact never differs from the plan).
- Status: **partly covered.** `src/sheets/model.test.ts`, "builds a complete pack carrying every plan connection without shorts", checks "nothing lost" and "no two nets joined" on the eleven examples of `/check`, `servo-pot-vin` and the reference plan. `tests/property/s1-sheets-wires-in-plan.property.test.ts` checks, on generated plans, that each wire end names a real part pin or board pin. **Missing:** the exact two-way check on generated plans. Test file to add: `tests/property/w1-sheets-wires-rebuild-plan.property.test.ts`.
- Oracle: a plain union-find over the connection strings of the Checked_Plan. It does not call `buildNetlist` or `netOf`.

### Property 2: Every step has the supply short check last, before power-up (W2)

*For any* pack, every Step's `before` list ends with a line that matches the Supply_Check pattern (a "Silent:" line from a positive supply to ground), and every Step's `works` list starts with "Plug in USB.".

**Validates: Requirements 5.7, 6.1.**
- Traces to: P5 (no power-on gate before the continuity gates) and the gate order in `electrical-safety.md` (unpowered gates, then plug in).
- Status: **partly covered.** `src/sheets/model.test.ts`, "prints a supply short check last before every power-up, and every Beep and Silent line agrees with the netlist", runs on the examples and one hand-made two-rail plan. **Missing:** generated plans. Test file to add: `tests/property/w2-sheets-supply-check-before-power.property.test.ts`.
- Oracle: the regular expression of the existing test, copied exactly, and `/^Plug in USB\./`.

### Property 3: Every Beep and Silent line agrees with the netlist (W3)

*For any* pack, every `beforeChecks` item whose text starts with "Beep:" or "Silent:" has a Probe, every other item has none, a "Beep:" Probe joins two nodes on one net, and a "Silent:" Probe joins two nodes on different nets.

**Validates: Requirements 5.4, 5.5, 5.6.**
- Traces to: P9 (a gate's expected reading is determined by the circuit as built).
- Status: **partly covered.** The same existing test as Property 2 checks it on the examples and the two-rail plan. **Missing:** generated plans. It goes in the same file as Property 2 as a second test.
- Oracle: `resolvePlan`, `buildNetlist` and `netOf` from `src/rules`, a different module from the one under test, as the existing test does.

### Property 4: No sheet line promises a test the app cannot run (W4)

*For any* pack, none of the printed text (verdict line, notes, parts-needed lines, rules, never-rules, every Step's title, sub-line, `before` and `works` lines, load-sketch lines and the Coding_AI_Text) matches `/self[- ]test/i`, `/connect a board/i` or `/cannot simulate/i`.

**Validates: Requirements 6.5.**
- Traces to: the product rule in `product.md` that the pack says only what the app can do. No P-number applies.
- Status: **partly covered.** `src/sheets/model.test.ts`, "never asks for a self-test: CHECK IT WORKS says what the hardware shows, then what the loaded program does", and the "cannot simulate" check in "produces concise plain-word copy", run on the examples. `src/sheets/own-part.test.ts` checks an own part claims no passed self-test. **Missing:** generated plans, where the printed text includes card text (reading descriptions, `if_fail` hints) that the examples do not exercise. Test file to add: `tests/property/w4-sheets-no-promised-test.property.test.ts`.
- Note: if the property fails because a card's own text says "self-test", the fix is in the card or in the line that prints it. A card is in `data/`, outside this spec's limits, so such a failure is recorded as a known failure (see the task rules).

### Property 5: Jumper types follow the connector on each end (W5)

*For any* pack, each Wire's jumper equals the type given by this table: a board pin is a header (F); a Rail or Column hole is a hole (M); a part end is a header (F) when the chosen part version has its own pin list, otherwise a socket (M) for `female-socket`, a leg (F) for `legs`, a lead (M) for `wire-leads` with mount `flying-leads`, a bare wire for `wire-leads` with another mount, and a header (F) for `male-header`; a Wire with a bare wire at either end is `solder`; otherwise two F ends give F–F, two M ends give M–M and any other pair gives F–M. In addition, `jumperCounts` adds up to the number of Wires and each count equals the number of Wires with that type.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5.**
- Traces to: no P-number applies.
- Status: **partly covered.** `src/sheets/model.test.ts`, "gives each wire the jumper that fits the connector on both of its ends (audit W2)", pins exact jumper lists for four examples, and "numbers wires 1..N without gaps in build order with exact jumper types" checks the board and hole ends on all examples. **Missing:** the full table on generated plans, including part cards with each connector value. Test file to add: `tests/property/w5-sheets-jumper-follows-connector.property.test.ts`.
- Oracle: the table above, written in the test from the part card of each end. It does not import `jumperFor`.

### Property 6: The coding AI text loses no behaviour rule (W6)

*For any* pack whose Checked_Plan has a behaviour, the Coding_AI_Text contains the summary line, the `sample_ms` interval when there is one, one line for each display (`<target> lines: `), and one line for each rule, in order. Each rule line contains, for each command of `then` and `otherwise`, the text `<target> <action>` and each non-zero parameter value, and it contains the first reading named in the rule's condition.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5.**
- Traces to: P14 in spirit (the text must carry the plan's own values). No other P-number applies.
- Status: **partly covered.** `src/sheets/model.test.ts`, "produces concise plain-word copy and a coding-AI block that loses no behaviour line", runs on the examples and the reference plan. **Missing:** generated plans, which have many rules, composite conditions and random parameters. Test file to add: `tests/property/w6-sheets-ai-text-keeps-behaviour.property.test.ts`.
- Oracle: the checks of the existing test, written again in the new file. The summary is compared after whitespace is collapsed and after `roundHumanNumbers` is applied to the expected side, because Requirement 7.6 rounds all printed prose. Rule parameters and thresholds are compared exactly, with no rounding, because a rounded threshold changes behaviour.
- Foreseeable finding: `roundHumanNumbers` is applied to the whole Coding_AI_Text, so a rule parameter such as 0.12345 is printed as 0.12. If the generator makes such values, the property fails, and that is a real counterexample.

### Property 7: Every wire has a whole step number from 1 to the number of steps (W7)

*For any* pack, the Wires are numbered 1 to N in array order, every Wire's step is a whole number with 1 ≤ step ≤ the number of Steps, no Wire has a lower step than the Wire before it, every Step has a number equal to its position plus 1, and a JSON round trip of the Wires gives the same Wires (no `Infinity`, `NaN` or `undefined`).

**Validates: Requirements 3.1, 3.2, 3.3, 3.5.**
- Traces to: none of P1 to P14. It is the regression property for the 2 December `Infinity` step (`docs/kiro-log.md`, the mcp-sheets entry).
- Status: **partly covered.** `tests/property/s1-sheets-wires-in-plan.property.test.ts` already checks `Number.isInteger(w.step) && w.step >= 1` on generated plans. `tests/fixtures/counterexamples/sheets-board-only-net-step.test.ts` keeps the shrunk counterexample. `src/sheets/model.test.ts` checks 1..N, the upper bound and the order on the examples. **Missing:** the upper bound, the order, the numbering and the JSON round trip on generated plans. Test file to add: `tests/property/w7-sheets-wire-numbers-and-steps.property.test.ts`.

### Properties that are already covered and get no new task

These properties describe the rest of the requirements. Each already has a test, so this spec adds none.

| Property | Requirements | Existing test | P-number |
|---|---|---|---|
| A refused or blocked plan gets no sheets and no sketch | 1.1, 1.2, 1.7 | `tests/property/s2-sheets-refused-or-blocked-no-sheets.property.test.ts`; `app/api/mcp/sheets-adapter.test.ts` | none |
| The sketch equals the page's download and its pins match the plan | 12.8 | `tests/property/s3-sheets-sketch-matches-page.property.test.ts`; `tests/component/sheets-sketch.test.tsx` | P14 |
| Same input gives the same output; an example id equals its plan | 13.3, 13.5 | `tests/property/s4-sheets-determinism-example-equivalence.property.test.ts` | none |
| The tool's sheets output validates against its schema | 13.5 | `tests/property/s5-sheets-schema-valid-output.property.test.ts` | none |
| The four layout hard rules hold | 10.1 to 10.7 | `src/sheets/layout.test.ts` (examples, a dual-rail plan and a `fast-check` property over random part and pin combinations) | none |
| Every required unpowered gate of a Step appears in that Step | 5.2, 5.3 | `src/sheets/model.test.ts`, "includes every required unpowered check of each step in that step" (examples only) | P5 |
| The own-part sentences are printed | 9.1 to 9.4 | `src/sheets/own-part.test.ts` | P12 (an unverified card never gets fewer gates) is kept by the planner, not by the sheets |
| Pages, boxes, page count, toolbar, print and PDF writer | 11.1 to 11.8, 12.1 to 12.9 | `tests/component/sheets-page.test.tsx`, `src/render/sheets/svg-page.test.ts` and `src/render/sheets/pdf-writer.test.ts` | none |

The required-gates property is only tested on the examples. It is not in the list of tasks because the brief for this spec named six candidates, and this one is outside them. It is the first property to add if the sheets get a second round of property tests.

### Known deviations from the repository rules

These are facts about the code today. This spec records them and changes none of them.

- `tech.md` says no `if (part.id === ...)` in `src/`. `src/sheets/model.ts` has such branches in the function that names parts for the PARTS NEEDED list (the lines that compare `card?.id` with `mpu6050-gy521`, `hc-sr04`, `potentiometer-10k`, `load-cell-4wire`, `active-buzzer`, `soil-moisture-capacitive`, `bme280` and `hx711`, and the servo ids). A new part card therefore gets a generic name in that list until the code is changed. Moving those names into the cards is a code change and is out of scope here.
- `src/sheets/model.ts` imports `src/render` (`planVerdict`, `plannedBuild`, `resistorBands`) and `src/bridge`. `structure.md` lists `render` after `lab`, and `src/sheets` is not listed in the dependency order. The pure-module rule of `tech.md` (no React, no DOM, no network) holds. The module order is not stated for `src/sheets`.

## Error Handling

- A failed pack is a value, not an exception: `{ ok: false, code, message }`. The page shows the message. The MCP adapter turns the same failure into a `blocked`, `refusal` or `error` result.
- `NET_TOO_WIDE` names the count of parts and the board line, and says a five-hole column holds at most four parts with the board wire.
- A PDF failure shows the sentence in Requirement 12.6. A sketch failure on the page shows "Could not save the sketch on this device. Use Copy for AI and ask your coding AI."
- A property test that finds a counterexample is handled by the task rules in `tasks.md`: shrink, log, keep a named regression test, then fix `src/sheets` or `src/render/sheets`, or record a known failure.

## Testing Strategy

New property tests use `fast-check` with `fcParams()` from `tests/property/helpers/fc-config.ts` (500 runs at least, `IGOR_PBT_SEED` and `IGOR_PBT_RUNS` honoured). They use `{ timeout: 1_200_000 }` on the `describe`, as the `s1` to `s5` files do, because each run does a full plan check.

The shared helper `tests/property/helpers/sheets-packs.ts` (new) draws a plan from `arbAnyPlan`, runs `pagePipeline`, and returns the Checked_Plan and the pack, or `null`. It also exports `countedPacks`, a small counter that the test reads at the end to assert that at least one pack was checked, and that examples were among them.

`vitest.shared.ts` runs `tests/property/**` only under `npm run test:property`. `npm run test:fast` does not run them. Each property group in `tasks.md` therefore runs its own files with `npx vitest run --config vitest.property.config.mts <file>` as well as the five gate commands. Regression tests for counterexamples go in `tests/fixtures/counterexamples/`, which `test:fast` does run.

**Not tested again:** layout geometry (covered in `src/sheets/layout.test.ts`), page structure (component tests), PDF bytes (`pdf-writer.test.ts`). No snapshot test of a whole SVG is added (`testing.md`, "What not to test").

| Test file (new) | Property | Requirements | P-number |
|---|---|---|---|
| `tests/property/w1-sheets-wires-rebuild-plan.property.test.ts` | 1 | 2.1, 2.2, 2.7, 2.8 | P14 (in spirit) |
| `tests/property/w2-sheets-supply-check-before-power.property.test.ts` | 2 and 3 | 5.4 to 5.7, 6.1 | P5, P9 |
| `tests/property/w4-sheets-no-promised-test.property.test.ts` | 4 | 6.5 | none |
| `tests/property/w5-sheets-jumper-follows-connector.property.test.ts` | 5 | 4.1 to 4.5 | none |
| `tests/property/w6-sheets-ai-text-keeps-behaviour.property.test.ts` | 6 | 7.1 to 7.5 | P14 (in spirit) |
| `tests/property/w7-sheets-wire-numbers-and-steps.property.test.ts` | 7 | 3.1 to 3.3, 3.5 | none |

The file prefix `w` stands for wiring sheets. The numbers in the file names follow the property numbers, except that Property 3 shares the `w2` file, so there is no `w3` file.
