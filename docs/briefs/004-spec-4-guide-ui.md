# Brief 004 — spec 4: the guided build, drawn (`render-guide-print`) — brownfield

Written by Claude (director) for Kiro. Kiro writes the spec and stops. Claude agents implement from `tasks.md`. Arun approves.

**The product is the picture.** Arun rejected a text-only page: "showing text doesn't help at all". Every screen leads with the breadboard drawing, filling the first viewport at 360 px; text is one sentence under it. Panels, lists and findings sit behind a fold.

## Read first

Steering (`product.md`, `structure.md`, `tech.md`, `electrical-safety.md`, `testing.md`); `.kiro/specs/planner/requirements.md`, `design.md`, `tasks.md`; `src/planner/index.ts` as it lands. The planner's `BuildGuide` (generated from `data/schemas/build-guide.schema.json`) and its breadboard model (`Hole`, `Strip`, `gridOf`, `stripOf`, `neighbourColumns`, `acrossGap`) are the source of truth. Three Claude agents are building it now and will move the breadboard model into `src/planner`. Take every type and field from there. If the drawing needs something the planner does not export, list it as a planner gap in `requirements.md`. Do not invent a shape.

## What exists (built by Claude agents; document it, fix its shape, don't rebuild it)

- `src/render/breadboard/geometry.ts` turns holes into drawing coordinates (pitch, board boxes, camera frame, nearest hole). It re-exports the hole and strip topology from `src/lab/breadboard.ts`, which uses string ids `A.c20` and `B.R-18`, letters a–j as "columns", numbers 1–63 as "rows", and four rails per board.
- `src/render/breadboard/scene.ts` (screens, scene at a step, probe holes, wire paths, focus box, strip uses), `devkit.ts` (header pins placed from the board profile), `resistor-bands.ts`, and `breadboard-view.tsx` (SVG: boards, DevKit, USB cable, resistor, LED, button, wires, callouts, probes, suspect marks). Any part that is not a resistor or an LED is drawn as a button today.
- `src/render/guide.ts` is a hand-made guide shape (steps with `action`, gates with `ProbeAt`, `alive`, `judgeDemo`). `src/render/guide-view.ts` gives gate expectations from `checkPlan` gates and card tolerance, plus fault text. `src/render/fixtures/blink-button-guide.ts` is the only guide.
- `src/render/check-view.ts`, `problem-text.ts`, `variant-choice.ts`, and `app/check/*` (paste, check, apply fixes, choose a variant).
- `app/build/preview/*` is the step player for the fixture: one step at a time, a camera that follows the step, gates, fault walk-through, "It's alive!", and `?demo=judge`.
- Tests: `geometry.test.ts`, `fixtures/blink-button-guide.test.ts`, `fixtures/blink-button-engine.test.ts`, `check-view.test.ts`, `problem-text.test.ts`, `variant-choice.test.ts`, `tests/component/check-client.test.tsx`, `tests/component/judge-path.test.tsx`.

## What to specify

1. **Reconcile with the planner.** The drawing reads the planner's `Hole` and `Strip` (column number, half `t`/`b`, row a–j; rails by name and index). It does not read `A.c20` strings. Geometry keeps only the coordinates and imports its topology from `src/planner`. The `src/render/guide.ts` shape is retired, and the screens are derived from `BuildGuide.stages[].steps`. The fixture and its tests stay as a regression check of the drawing, and the app stops reading them. Write a one-to-one mapping table (old field → planner field) into `design.md`.
2. **Any plan, from a front door.** The front door is `app/page.tsx`: a large paste box for an IGOR Plan JSON, a **Copy the IGOR prompt** button (its text comes from `docs/igor-prompt.md`, imported at build time), and starter tiles for the seven example plans: `blink-button`, `plant-alarm`, `ultrasonic-distance`, `weather-station`, `servo-pot`, `loadcell-scale`, `dual-mpu6050`. Each tile shows a thumbnail of its finished bench.
   - **On paste:** call `checkPlan`, accept the fixes the rules offer (`acceptFixes`), then call `planBuild`.
   - **One line about the fixes:** "IGOR fixed N things that would have damaged your board". N is the number of accepted fixes whose problem is a blocker. Each fix and every other `/check` finding sit behind a "What IGOR changed" fold.
   - **Then the drawing,** straight away.
   - **When a plan is still blocked** (for example `weather-station` before a variant is chosen): show one sentence and the variant chooser that already exists. Never show the finding list as the main screen.
   - **When `planBuild` returns `ok: false`:** show one sentence naming the code, with the problem behind the fold.
3. **Routes.** `app/build/[id]` is the guide and step player, where `[id]` is an example id or `local`. `app/pack/[id]` is the print pack. `/build/preview` becomes a redirect to `/build/blink-button`. `/build/preview?demo=judge` redirects to `/lab?build=blink-button&demo=judge` (spec 5 owns the judge path). `/check` stays as the detail view, and its **Build it** button opens `/build/local`.
4. **A drawing for every part type the examples use.** These are the 14 cards in `data/parts/`: resistor, led-5mm, push-button, active-buzzer, soil-moisture-capacitive, hc-sr04, bme280, ssd1306-oled-i2c, hx711, load-cell-4wire, mpu6050-gy521, potentiometer-10k, sg90, capacitor-electrolytic.
   - Body size comes from `physical.body_mm`, pins sit at the planner `Placement` holes, and each pin label is drawn exactly as `pins[].label`. Board labels come from the profile.
   - A drawing family (two-lead passive, polarised two-lead, button, breakout module with a header row, flying-lead device, servo) is chosen from card fields (`interface`, `physical.mount`, pin count). Never choose it from a part id (`structure.md`).
   - Missing data gives a labelled box. Lead-terminal placements are drawn as flying leads to their holes.
5. **Step screens.** Each screen shows the drawing first, with this step's part or wire highlighted (number and dash pattern as well as colour) and the rest faded, then one sentence, then Next and Back.
   - Gate screens draw red and black probe markers on the gate's holes, a meter icon set to the mode, and the expected reading.
   - Fail shows the gate's `fault_signature`, most likely first. The suspect is marked on the drawing. Each fix starts "Unplug USB."
   - The player never jumps past an unpassed gate. A screen for each unverified card shows its label-confirm step, and `unverified_facts` sit behind a fold.
6. **State in the URL.** The plan for `local` travels in the fragment (`#plan=` base64url of the canonical JSON from `serializeDocument`). The step index, gate results and bench mode travel in the query (`?step=7&g=…`). A pure `encodeState` / `decodeState` pair handles them. An unknown, corrupt or foreign value starts at step 1 and never throws. There is no localStorage and no server.
7. **Printable wiring pack.** `app/pack/[id]` uses print CSS only (`@media print`, `@page`), with no PDF library. It holds:
   - one page per stage, with the drawing at that stage and its steps numbered on it;
   - the wire list, with tick boxes and colour and length class;
   - the test sheet: each gate, its probes, its pass range and an empty column for the reading.
   A **Print wiring pack** link appears on every build.

## Module shape

The view-model files in `src/render` are pure, with no React and no DOM: `benchView(guide, library, profile, stepIndex)`, `stepView`, `gateView`, `packView`, `playerReducer(state, event)`, `encodeState` / `decodeState`. Components only render these view models. Pages wire module calls together and hold no electrical logic. `src/render` imports the public APIs of `src/parts`, `src/rules` and `src/planner`. Its existing import of `src/lab` (in `virtual-bench.ts`) is outside the dependency diagram in `structure.md`. Record it in `design.md` as a decision for Arun. Do not edit steering.

## Properties this spec owns (extend the pure tests that exist; no whole-SVG snapshots)

- **R1 Reachability:** from a fresh state, passing every gate visits every step exactly once, in order.
- **R2 Drawn strips:** computed from the drawn hole occupancy alone, no strip holds two nets. Oracle: the netlist from `checkPlan`.
- **R3 Highlight exists:** every step's highlighted part or wire exists in `guide.wires` or `guide.placements`, and in the drawing.
- **R4 Labels as printed:** every drawn pin label equals its card's `pins[].label` or the profile label.
- **R5 Gate order on screen:** no powered or self-test screen is reachable before every unpowered gate of its stage has passed.
- **R6 URL round trip:** `decodeState(encodeState(s))` equals `s`, and any garbage gives the fresh state.
- **R7 Every example draws:** each of the seven plans (after accepting fixes and, for `weather-station`, choosing its default variant) gives a guide whose every placement uses a drawing family. None of them falls back to the box when its card has `body_mm`.
- **R8 Pack completeness:** `packView` has one page per stage, one wire-list row per wire, and one test-sheet row per gate.
- This spec shares P12 with the planner: an imported card always shows its banner and its label-confirm screen.

Property tests generate guides with the planner's own arbitraries and use `fcParams()`.

## Rules that apply to every task

These are the rules in `docs/briefs/002-spec-2-rules-and-recipes.md`, "Rules that apply to every task", with `src/render` in place of `src/rules`. In addition:
- no electrical logic in components or pages;
- no new npm dependency;
- no `fetch` in `src/render`, `app/build` or `app/pack`;
- the first viewport of every screen is the drawing.

## Working method

1. Kiro writes `.kiro/specs/render-guide-print/requirements.md` in EARS form, with each property above as a tagged acceptance criterion. Each requirement that is already met says so.
2. Kiro runs **Analyze Requirements**, takes the stricter option each time, and records the questions and answers in `requirements.md` and in `docs/kiro-log.md`.
3. Kiro writes `design.md` (the mapping table, one correctness property per property above with its oracle) and `tasks.md`: 8 task groups or fewer. Each task names its files, exported signatures, tests and requirement ids. A task for something that already exists says "exists: verify and document", not "build".
4. Commit `chore(spec): add render-guide-print spec [spec render-guide-print]`, run `git pull --rebase origin main`, and push.
5. **STOP.** Kiro runs no task. Claude agents implement from `tasks.md`.

## Done when (for the implementers)

- The gate passes from a clean clone.
- At 360 px, pasting `ultrasonic-no-divider` shows one fix line, then the drawing, with the 2.2 kΩ / 3.3 kΩ divider in its own step.
- `/build/plant-alarm` runs from step 1 to the end by entering passes.
- Print preview of `/pack/plant-alarm` shows the stage pages, the wire list and the test sheet.
- Every task is ticked, and `docs/kiro-log.md` has the spec entry and one entry per task group.
