# 003c — planner reconciliation (design review before task group 1)

Written by planner-1 (a Claude Opus 5.5 agent, not Kiro), 2026-11-29, before any planner code. Kiro's spec (`.kiro/specs/planner/`, main at 14d1e48) is the source of truth; this note records where it is defective or silent, how planner-1 resolves it (the stricter reading in every case), and how the planner's output must later replace the hand-authored preview fixture. Planner-2 and planner-3 continue from this note.

## 1. Defects and gaps in the design, and their resolution

1. **DevKit placement (Requirement 4.1, "row e of half t of each Breadboard") is physically impossible.** On two touching 830-point boards, row e of board A and row e of board B are about 21 pitches (53 mm) apart; the DevKit's headers are 25.4 mm apart (`physical.row_spacing_mm`). Resolution (director's instruction): placement is a data fact. New optional, `ai-draft` field `physical.breadboard.mount` on the board profile (which board and row each header sits in) plus `physical.breadboard.grid.header_first_column`; no constant in code. If either is missing the planner returns `BOARD_GRID_UNKNOWN` and guesses nothing. Default values and their geometry are in section 4.
2. **Two rails are a mistake, not a simplification.** The design's `rail_rows: ["+","-"]` reads as two rails per board; a real 830-point board has two rails on each long side, four in all (BusBoard BB830: 630 terminal + 4 × 50 rail contacts). Resolution: `rail_rows` is read as the polarity order of the rail pair on each side, from the terminal field outward, so the model has four rails per board, named `L+`, `L-` (beside row a, half `t`) and `R+`, `R-` (beside row j, half `b`). Which columns carry a rail hole (ten groups of five) is a new optional grid field, `rail_hole_columns`. Rails on the side where a DevKit header sits are under the DevKit body and are not used for parts or feeders (the stricter choice); so each board has one usable `+` rail and one usable `-` rail.
3. **Hole-level collision (Requirement 4.3) lets two parts share a Strip, which breaks P1.** A part placed one column beside another lands its pin in a strip that already holds another part's pin, with no shared Hole. Resolution: a placement collides when any of its pins lands in a Strip that already holds a pin of a different part pin (or a header pin). Also, each usable `+` rail carries one supply per board; a part that needs a supply the board's `+` rail cannot carry moves to the other board, then `LAYOUT_DOES_NOT_FIT`.
4. **A card-level Footprint is applied to every variant (`variant.footprint ?? card.physical.footprint`).** A variant with other legs (the two-leg button) or another pin order (the VCC-first OLED) would be placed with the default variant's holes: the exact pin-order mistake that burns parts. Resolution: the card-level Footprint describes the default variant only; a non-default variant without its own `footprint` gets `FOOTPRINT_UNKNOWN`. A Footprint that does not name every pin of the variant is also `FOOTPRINT_UNKNOWN`.
5. **The schema drops facts the requirements demand.** Requirement 8.2 keeps "the original probe text", 11.5 marks a `source`, and the UI needs the node a probe touches; the design's Gate has none of these. Resolution: additive Gate fields `red_probe`, `black_probe` (original text), `red_node`, `black_node` (netlist node key, so a probe on a part pin can follow the leg) and `source` (`rules` or `planner-isolation`). Further additions for the UI are in section 3.

Sequencing note (not a defect): tasks 2.5 (P8) and 3.5 (P1) say "run `planBuild`", which exists only after task 6. Planner-1 writes them against the stage functions on checked plans (`assignPins`, then `placeAll` + `buildWires`); planner-3 adds the `planBuild` guide as a second source in the same files.

## 2. One breadboard model for the whole app

The model lives in `src/planner/layout/breadboard-model.ts` and is exported from `src/planner/index.ts` (additive to the design: `src/lab` and `src/render` need it). It reads every fact from the board profile through `gridOf(board)`.

- **Hole format.** The schema's `Hole` object wins: main `{ breadboard, column, half, row }`, rail `{ breadboard, rail, index }`. `column` is the printed number (1 to 63), `row` the printed letter (a to j), `index` the number of the column a rail hole sits beside. For maps and the UI there is one string form, `holeId`: `A.c20` (board A, row c, column 20, as printed on the board) and `A.L-18` (rail `L-`, beside column 18). These strings are unchanged from the preview, so fixture holes and lab fault ids keep working; only their meaning is renamed.
- **Strip keys** follow the design: `A:20:t`, `A:20:b`, `A:L-` (the preview's `A.20a-e`, `A.20f-j`, `A.L-`).
- **What moves.** `src/lab/breadboard.ts` loses its own constants and parser. Replaced by planner functions: `ROWS` → `grid.columns`; `RAIL_ROWS` → `grid.railHoleColumns`; `LEFT_COLUMNS`/`RIGHT_COLUMNS`/`COLUMNS` → `ROWS_T`/`ROWS_B`/`ROWS` (letters); `RAILS` → `grid.rails`; `parseHole` → `parseHoleId(id, grid)`; `terminalId`/`railId` → `holeId`; `allHoles` → `allHoles(grid)`; `isHole` → `isHoleOf(grid, hole)`; `stripOf(id)` → `stripOf(hole)` (and `stripOfId(id, grid)`); `neighbourHoles` → `adjacentHoles(hole, grid)`. `src/lab/breadboard.ts` stays as a thin re-export so lab callers keep one import path; `Bench` gains a `grid` field.
- **Done in task group 3.** `src/lab/breadboard.ts` now re-exports the planner model and adds string-id helpers (`isHoleId`, `allHoleIds`, `stripOfHole`, `neighbourHoles(grid, id)`); `Bench` carries `grid`. `src/render/breadboard/geometry.ts` keeps only drawing positions: `rowY` became `columnY`, `columnX` became `rowX`, `ROW_NUMBER_X` became `COLUMN_NUMBER_X`; `boardBox`, `sceneBox`, `cameraFrame`, `nearestHole` take the grid; `boundsOf` takes the box to use when there are no points; `drawingMatchesGrid(grid)` checks the drawing's rail order against the board data (the preview refuses to draw otherwise). `focusBox` takes the grid. Tests that used the moved functions now get the grid from the real board profile; no assertion was removed.
- **What the UI renames.** The lab `Hole` (`{ board, kind, row: number, column: letter }`) becomes the planner `Hole` (`{ breadboard, column: number, half, row: letter }`): the UI's "row" (number) is the design's `column`, the UI's "column" (letter) is the design's `row`, `board` is `breadboard`, the `kind` tag goes (a rail hole is the one with `rail`). Strip ids change format as above. `geometry.ts` keeps only drawing positions (x/y per letter and rail, in pitches) and takes the grid for everything topological. On-screen words ("row 13, column f") are left as they are in this change so the live look does not move; planner-3 renames them to the design's terms ("column 13, row f") when the planner's words replace the fixture's.

## 3. Schema `BuildGuide` against the preview `BuildGuide` (`src/render/guide.ts`)

Planner-3 writes the adapter from this table. "Add" means added to `build-guide.schema.json` now (the planner can compute it); "render" means a render-side derivation.

| Preview field | Schema | Decision |
|---|---|---|
| `id`, `title` | `plan_title` | match (`id` is the route's, render) |
| `plan` | not in guide | render: the page passes the plan alongside the guide |
| `provenance` | n/a | render: `"planner"` |
| `trustNote` | `unverified_facts` | render: words from `unverified_facts` |
| `stages[].id/name` | `stages[].id/title` | match (rename) |
| `stages[].items` | `steps` + `gates` | match: a `gate` step points at a gate by id |
| step `id` | missing | **add** `id` to every step (`<stage>.<n>`), so the judge path can start at a step |
| step `text`, `hint` | `text` | match; **add** optional `hint` |
| step `callouts` | derivable | render: from the step's placement or wire holes |
| action `boards`, `devkit` | placement with `ref: null` | render: the board placement's `holes` give every header pin's hole (better than `firstHole` + `usbEnd`) |
| action `part` (`legs`, `net`) | `placements[]` (`holes[].pin_id`, `hole`) | match; **add** `net` (name, or null) to each placement hole |
| action `wire` (`colour`, `signalIndex`, `net`, `via`) | `wires[]` (`colour`, `length_class`) | colour: named colour instead of `signal` + index (render maps names); **add** `net`; `via` is render (routing) |
| action `plug-usb`, `alive` | `plug-in`, last `stage-done` | match |
| gate `phase` (unpowered only) | four phases | planner gives more |
| gate `mode` | `kind` | match (more kinds) |
| gate `red`/`black` probes on hole, pin or leg | `red`/`black` Hole | **add** `red_node`/`black_node`: `part:<ref>.<pin>` means probe the leg; `board:<label>` the header pin |
| gate `redText`/`blackText` | missing | render (words from hole and node); original rule text kept in **added** `red_probe`/`black_probe` |
| gate `expectFrom` | `expect` | planner gives the interval itself; `layout` gates (ground-rail continuity) have no rules source: see open items |
| gate `toleranceFrom` | `ref` | render: card of `ref` |
| gate `hold` | `user_action`, `ref` | render: hold `ref` when the card's meter check has a `user_action` (as `heldJoins` does) |
| gate `why` | `why` | match |
| fault `id` | `fault_signature[].id` | match |
| fault `reading` | missing | **add** `faulted_reading` (an expectation shape: what the naive meter reads with the fault) |
| fault `text`/`fromCard` | `sentence`, `fix` | match (planner words); card `if_fail` stays on the gate |
| fault `suspect` | missing | **add** `kind` (fault class) and `suspect` (`{ wire }` or `{ ref }`) |
| fault `shouldBe` | missing | **add** `should_be` (Hole or null) and `moved_to` (Hole or null) |
| `alive` behaviour | missing | render: from the plan's `behavior` |
| `judgeDemo` | missing | render: the page picks a step id and a fault id from the guide |
| n/a | `board`, `breadboards`, `wires[].length_class`, `stage_id`, `connection_index`, `omitted_gates`, `notes`, `self_test`, `requires_reading`, `protects_against`, `if_fail` | planner provides more; the UI can show them later |

## 4. Physical layout assumptions: preview against design

| Preview assumption | Design | Resolution, and the field that carries it |
|---|---|---|
| Two boards, touching | `breadboards_needed: 2` | existing field |
| Left header in A's j, right header in B's a | row e of half t (impossible, defect 1) | `physical.breadboard.mount.headers[]` (`header`, `breadboard`, `row`), `ai-draft` |
| Header pins at rows 5 to 19 | `header_first_column` 1 | `grid.header_first_column`: 1, as the tasks say. The antenna then overhangs the board end, which is harmless; the fixture's 5 to 19 was a drawing choice |
| Antenna toward row 1 | headers in reading order | `headers[].reading_order` (antenna end first) already in the profile |
| Rails unbroken | rail is one Strip | stays; `breadboard-grid` hand check asks for a break in the rail line. A split rail is a later fault class |
| 63 rows, rail holes in ten groups of five | `columns_per_breadboard` 63 | `grid.columns_per_breadboard`, new `grid.rail_hole_columns` |
| Rail order `L-`, `L+`, a…j, `R+`, `R-` | `rail_rows` | `grid.rail_rows: ["+", "-"]`, from the terminal field outward |

**Default mount, by geometry.** Facts: header spacing 25.4 mm (board profile); hole pitch 2.54 mm, centre gap e to f 7.62 mm (three pitches), so a to j spans 27.94 mm; board width 54.6 mm (BusBoard BB830 datasheet, 165.1 × 54.6 mm), so with the terminal field centred row a sits 13.33 mm from one long edge and row j 13.33 mm from the other. Candidates: one board, any two rows: a to j is 27.94 mm and b to j is 25.4 mm but leaves at most one free hole per strip (the profile's own note); two boards, row e and row e: about 53 mm; two touching boards, A's j and B's a: 2 × 13.33 = 26.66 mm, the closest, 1.26 mm wider than the headers. So the default is left header in row j of board A, right header in row a of board B, header pins from column 1 in reading order. The 1.26 mm mismatch is the reason this is the **first thing Arun must check**: hand check `breadboard-mount` on the board profile (press the DevKit across two touching boards and read which row each header lands in; if it does not seat, say what was done instead).

## Open items

- The board profile has no data on the board's internal paths (diodes, regulator, pull-ups), needed later by the solver (spec 5). Out of scope here.
- The preview's "ground reaches the whole rail" gate is a layout fact with no rules source. The planner adds gates only from the rules and Requirement 11.3, so the UI loses it unless planner-2 or the director adds a feeder-continuity gate.
- Module bodies that cover holes (the HC-SR04's right-angle header, the DevKit over the joint-side rails) are only partly modelled: the joint-side rails are not used; other covered holes are not.
- `hx711` (two headers on opposite edges, 34 mm apart) and `potentiometer-10k` (pitch unknown) get no Footprint, so `loadcell-scale` and both `servo-pot` plans stop at `FOOTPRINT_UNKNOWN` until someone measures them.

## 5. Task groups 4 and 5 (planner-2): defects, gaps and their resolution

Written by planner-2 (a Claude Opus 5.5 agent, not Kiro), 2026-11-29. Same rule as above: where the spec is defective or silent, the stricter reading.

### Task group 4

1. **Modules for passives that touch no non-passive.** The Glossary lets a passive whose pins reach only rails and board pins join "that part", which is every part. Resolution: passives sharing a signal net form one cluster (a divider); a cluster joins the lowest-ref non-passive it shares a signal net with, else the lowest-ref non-passive it shares a rail with (the Glossary's tie rule), else it is a Module of its own. A servo's bulk capacitor and a pot on 3V3/GND/analog pin therefore join the servo's Module.
2. **Stage of a wire held back by `order_before`.** A wire named by an unpowered `order_before` moves to the end of its stage's wires, so the gate that must come right before it (7.3) reads the stage with everything else in. Wire ids are renumbered after `order_before` so they follow step order (5.1), and `stage_id` names the Sub_Stage of a Held_Back_Wire.
3. **Part-alone gates with `order_before`** (a hosted part's checks before its first wire to the host) stay before the part's place-part step (8.3), which already comes before every wire of the part; 7.3's "directly before the wire" would move them after the part is in.
4. **Signatures of the stage functions.** The internal stage type is `StageDraft` (`id`, `kind`, `parent`, `leadRef`, `refs`, `wires`), not the schema's `Stage`, because steps are assembled only once gates are placed. `applyOrderBefore(drafts, gateRequirements, resolved, wires)` returns the drafts plus `beforeWire`, `poweredIn` and `heldIn`; `buildSteps(stage, wires, gateSlots, positions?, texts?)` takes where unpowered gates sit among the wires. Step ids are `<stage>.<n>` (section 3).
