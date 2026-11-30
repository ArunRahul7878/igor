# Status

## Phase 1: Model — Done

- **Files added:** `src/sheets/model.ts`, `src/sheets/model.test.ts` (40 tests).
- **Decisions:**
  1. `sheetPack(id, plan, context)` returns a discriminated result (`{ ok: true, pack } | { ok: false, code, message }`). It runs `planVerdict` first (fixing fixable mistakes) and refuses plans with `tone === "refused"`, open blockers (including unconfirmed variants), or any signal net shared by more than four parts (`NET_TOO_WIDE`).
  2. When `plannedBuild` fails *only* with `FOOTPRINT_UNKNOWN` (`servo-pot` and `loadcell-scale`, whose potentiometer and HX711 lack breadboard footprint measurements), `sheetPack` falls back cleanly to `resolvePlan` + `groupModules` + `checkPlan` gates + the planner's `SIGNAL_PALETTE` colours. Wiring sheets do not plug parts into breadboard holes, so all 8 examples in `app/check/examples.ts` plus the reference plan (`mpu-oled-led.igor.json`) work cleanly.
  3. On boards with two GND pins (top by 3V3 and bottom by VIN), when top modules already use the `− rail` (>= 2 top GND pins) and there is a single bottom symbol on GND (as in the reference plan), that symbol wires directly (`F–F`) to `Board GND (by VIN)`. Otherwise all GND pins wire to the `− rail`.
  4. Board pins marked `never` (red) are the board profile's `class: "never"` pins (`EN`, `TX0`, `RX0`) plus `VIN` whenever no part uses 5 V.
  5. Every `required: true` unpowered check of a step (including `S0` power checks attached to the step introducing their rail, and sub-stages like `S4a` attached to their parent step) is carried in `step.before` / `step.beforeChecks`. Continuity checks are paired two per bullet when needed so `BEFORE YOU POWER` stays within four concise lines.
  6. Fixed two pre-existing Windows path-separator bugs in `src/connect/boundary.test.ts` (`path.join(SRC, "parts")`) and `src/connect/pin-sync.test.ts` (normalising `path.sep` to `/`) without weakening any assertion.
- **Gate:** `validate:data`, `typecheck`, `lint`, `test:fast` (177/177 files, 1624/1624 tests; note: on Windows `--maxWorkers=4` avoids worker CPU contention causing existing `src/render/screens.test.ts` to exceed its 60 s timeout), and `build` all green.

## Phase 2: Layout — Done

- **Files added:** `src/sheets/layout.ts`, `src/sheets/layout.test.ts` (12 tests including all 8 examples, the reference plan `mpu-oled-led.igor.json`, VCC-first OLED variant, a dual-rail 3V3 + VIN plan, and a 35-run `fast-check` property test).
- **Decisions:**
  1. Pure `layoutSheet(pack)` operates on the 1123 × 794 A4 landscape drawing area with six horizontal bands (modules top, upper breadboard rail strip(s), upper routing lanes, five-hole signal columns, ESP32 board in the middle, discrete symbols below).
  2. When a board has both 3V3 and VIN rails in use, a second rail strip is stacked cleanly underneath the first, with committed hole landings tracked per strip so no two wires share a hole or erase an existing landing.
  3. Adjacent-pin signal columns (e.g. D21 and D19) compact horizontally (10 px hole pitch, 50 px wide) and stagger vertically by 21 px so vertical wires from the board never clip a neighbouring column. Cross-board wires targeting a column route around the left/right edges into a dedicated lower escape band below all columns.
  4. Horizontal and vertical wire lanes are allocated strictly inside their bands with exact collision-free channel allocation (midpoint subdivision fallback when a band is dense) plus post-check deduplication so no two wires ever share a collinear segment.
  5. Wire badges are sampled along each wire's segments (biased near the part end and clear of corners, pads, other wires, other badges, and boxes) and verified against all four hard rules in `layout.test.ts`.
- **Gate:** `validate:data`, `typecheck`, `lint` (0 errors, 0 warnings in `src/sheets/`), `test:fast -- --maxWorkers=4` (178/178 files, 1636/1636 tests), and `build` (29/29 static pages) all green.

## Phase 3: Pages — Done

- **Files added:**
  - `src/render/sheets/palette.ts` (wire colours matching `sample_layout.py`, LED dome palette, 5% resistor colour bands via `resistorBands`)
  - `src/render/sheets/diagram.tsx` (pure React SVG renderer for breadboard rails, five-hole columns, top modules, ESP32 board, discrete symbols, dimmed/active wires with white knock-out strokes, yellow step-end halos, and numbered wire badges)
  - `src/render/sheets/sheet-pack.tsx` (Overview sheet, per-step sheets with WIRES IN THIS STEP / BEFORE YOU POWER / CHECK IT WORKS, and Wire list sheet with tick boxes, FOR YOUR CODING AI text block, and NEVER box)
  - `src/render/sheets/sheets.css` (`@page { size: A4 landscape; margin: 0 }`, one sheet per printed page, print-hidden toolbar, `print-color-adjust: exact`)
  - `src/render/sheets/index.ts`
  - `app/sheets/[id]/page.tsx` and `app/sheets/sheets-page.tsx` (`/sheets/<example id>` for all examples + `/sheets/plan` reading `GUIDE_PLAN_KEY` from `sessionStorage`, variant chooser before sheets, `Print / Save as PDF` button calling `window.print()`, quiet `"Build it on screen"` link)
  - `tests/component/sheets-page.test.tsx` (5 component tests covering `plant-alarm`, 5-page reference MPU-6050 layout, `weather-station` variant chooser, empty `/sheets/plan`, and all remaining examples)
- **Polish to `src/sheets/layout.ts`:** Updated below-board L-routing so symbol-to-board wires never run horizontally along the board's bottom edge, and added interior corner clearance to badge placement so reference wires 9 and 11 match `reference/page1.png`–`page5.png`.
- **Decisions:**
  1. Each A4 landscape sheet is a `1123 × 794` CSS px frame (`297mm × 209.5mm` in `@media print` to prevent sub-pixel blank spillover pages) combining an exact `viewBox="0 78 1123 522"` React SVG drawing with crisp HTML/CSS header and bottom cards so text wraps naturally and Phase 5's Copy button integrates cleanly.
  2. Plans with more than 22 wires paginate cleanly across Wire list continuation pages so rows never clip.
  3. Omitted the sample script's throwaway `"WHERE THIS SAMPLE CAME FROM"` disclaimer card from the production Wire list page.
- **Gate:** `validate:data`, `typecheck`, `lint` (0 errors, 0 warnings in added files), `test:fast -- --maxWorkers=4` (179/179 files, 1641/1641 tests), and `build` (39/39 static pages including all `/sheets/[id]` paths) all green.

## Phase 4: Front doors — Done

- **Files changed:**
  - `app/check/paste-flow.tsx` (primary result CTA is now `"Get the wiring sheets"` → `/sheets/plan`, with `"Build it on screen"` → `/bench/plan` as a smaller second button; both hand over the checked/fixed plan via `GUIDE_PLAN_KEY`)
  - `app/make/result.tsx` (primary CTA is now `"Get the wiring sheets"` → `/sheets/plan`, with `"Build it on screen"` → `/bench/plan` as a smaller second button; keeps `"Step pages instead"` and `"Copy plan"`)
  - `app/start/home-client.tsx` (third door is now `"See an example"` → `/sheets/plant-alarm`)
  - `tests/component/home.test.tsx`, `tests/component/make.test.tsx`, `tests/component/paste-flow.test.tsx` (updated only the old button/door label and href assertions, verifying both the new primary wiring-sheets CTA and the secondary on-screen bench CTA)
- **Decisions:**
  1. Kept `/check`'s unmeasured-part path (`picture.build.state === "cannot"`) intact so unmeasured plans still show the existing guidance and `"Build the rest from parts"` without weakening any test.
- **Gate:** `validate:data`, `typecheck`, `lint` (0 errors, 0 warnings in changed files), `test:fast -- --maxWorkers=4` (179/179 files, 1641/1641 tests), and `build` (39/39 static pages) all green.

## Phase 5: For your coding AI — Done

- **Files added / changed:**
  - `src/render/sheets/copy-ai-button.tsx` (reusable client button with `navigator.clipboard.writeText` + textarea fallback and `"Copied"` confirmation)
  - `src/render/sheets/sheet-pack.tsx` & `src/render/sheets/index.ts` (added print-hidden `"Copy"` button directly inside the `FOR YOUR CODING AI` card on the last sheet)
  - `app/check/paste-flow.tsx` (added `"Copy for your coding AI"` button on `/check` results copying the checked plan's `aiText`)
  - `tests/component/sheets-page.test.tsx` & `tests/component/paste-flow.test.tsx` (added clipboard tests verifying both copy buttons write the concise coding-AI summary)
- **Decisions:**
  1. Rendered `"Copy"` on the Wire list's `FOR YOUR CODING AI` box with `sheet-no-print` so printed PDFs stay uncluttered like `reference/page5.png` while on-screen readers can copy in one click.
  2. Offered `"Copy for your coding AI"` on `/check` for any checked plan that `sheetPack` accepts (including plans whose parts lack breadboard footprint measurements), since firmware authors still benefit from the verified pin map.
- **Gate:** `validate:data`, `typecheck`, `lint` (0 errors, 0 warnings in changed files), `test:fast -- --maxWorkers=4` (179/179 files, 1643/1643 tests), and `build` (39/39 static pages) all green.

## Phase 6: Prompt line — Done

- **Files changed:**
  - `src/connect/igor-prompt-text.ts` (added `- Use only the parts I name and add nothing else.` under `WIRING RULES`)
  - `docs/igor-prompt.md` (regenerated via `npm run generate:prompt`, verified deterministic and `<= 1300` words by `src/connect/igor-prompt.test.ts`)
- **Gate:** `validate:data`, `typecheck`, `lint` (0 errors, 0 warnings in changed files), `test:fast -- --maxWorkers=4` (179/179 files, 1643/1643 tests), and `build` (39/39 static pages) all green.
- **All 6 phases complete.** Commits remain local on branch `sheets` per Arun's override (ready to push on approval):
  - Phase 1 (Model): `4b44bcc`
  - Phase 2 (Layout): `35b937f`
  - Phase 3 (Pages): `85edafd`
  - Phase 4 (Front doors): `bc4cd67`
  - Phase 5 (For your coding AI): `8df8cdd`
  - Phase 6 (Prompt line): `4b3a9af`
  - Plus final `docs/kiro-log.md` entry (`e9e1c26`).

## Phase 7: Standalone SVG export & visual audit — Done

- **Method:** Per Arun's override (no browser tool / no URL opened; stopped the port 3199 server), added `scripts/sheets-export.ts` + `src/render/sheets/svg-page.tsx` (using `react-dom/server`, zero new dependencies) to render every page of all 8 example plans plus the reference plan (`ref`) to standalone 1123 × 794 A4 landscape SVGs in `docs/briefs/sheets/shots/<id>-<n>.svg` (38 files total). Added `src/render/sheets/svg-page.test.ts` to lock in the checks.
- **Global fixes made from the SVG audit and `reference/sample_layout.py` comparison:**
  1. **Font stack in standalone SVGs (`src/render/sheets/palette.ts`):** removed CSS `var(--font-...)` references from SVG `font-family` attributes so standalone `.svg` files render cleanly in any viewer outside Next.js.
  2. **Module pin label overlap (`src/sheets/model.ts`, `src/sheets/layout.ts`):** shortened verbose card wire/terminal labels on drawn module pads (`brown`, `red`, `orange`, `black`, `green`, `white`, `term 1`, `term 3`) and dynamically widened pin pitch (> 26 px) for modules with 5–6 character pin labels while preserving the exact 26 px reference pitch for 3–4 character silkscreen headers.
  3. **Cross-board wires crossing `"USB"`, rail labels, and `"VIN (5 V): nothing here"` (`src/sheets/layout.ts`):** moved the right-side bypass corridor outside `x >= 1002` and lowered `lowerLaneTop` to `512` (below the `y = 502` VIN callout).
  4. **Badge clearance around symbol labels (`src/sheets/layout.ts`):** widened capacitor span to 54 px and added symbol top-label boxes (`LED`, `470 µF`, buzzer) to badge placement obstacles so badges stay clear of symbol text.
  5. **Unused breadboard rail labels (`src/sheets/layout.ts`, `src/render/sheets/diagram.tsx`):** labeled unused partner rails on single-rail plans (`+ rail · unused` / `− rail · unused` in muted grey) so no drawn rail strip is missing a label.
  6. **Vertical segment collision on widened modules (`src/sheets/layout.ts`):** extended module-x nudging to avoid aligning any used module pin directly over an unrelated used top-row board pin (fixes `HX711.E-` vs `Board D21` on `loadcell-scale`).
  7. **Truncations & box proportions (`src/sheets/model.ts`, `src/render/sheets/svg-page.tsx`):** shortened colour-legend labels (e.g. `resistor to LED`), multi-resistor labels (`220 Ω, either leg`), capacitor pin labels (`470 µF stripe (−)`), and companion divider step titles (`HC-SR04 + echo divider` / `HC-SR04 + level divider`); removed mid-phrase `…` chopping in `cutSummaryToTwoLines`; sized the Wire list `NEVER` box tightly to its wrapped bullet height; rounded SVG coordinates to 0.1 px.
- **Per-plan status after fixes (all 38 SVGs pass automated overlap, bounds, clipping, badge, rail/column label, and hard-rule checks with 0 issues):**
  - **`ref` (5 pages, 16 wires — compared against `reference/sample_layout.py`):**
    - *Fixed:* Colour legend `"resistor to LED"` (was truncated from `"resistor to LED long leg (+)"`); Step 3 `CHECK IT WORKS` summary no longer truncates mid-phrase; Wire list `NEVER` box height tightened to match `page5.png`.
    - *Still worth visual eyes in the morning:* Board, modules (`OLED` & `MPU-6050`), rails, `column 10 · SCL`, `column 12 · SDA`, symbols (`220 Ω` & green `LED`), wire numbers 1–16, colours, jumper counts (`13 F–M`, `3 F–F`), and routes match `sample_layout.py`. Minor intentional differences from the hand-written sample: verdict line shows IGOR's exact rule note (`0.17316 mA` worst-case current); Step 1 title reads `"OLED"` (from planner stage title) instead of `"Power rails and display"`; `ref-5.svg` omits the throwaway `"WHERE THIS SAMPLE CAME FROM"` card.
  - **`plant-alarm` (6 pages, 13 wires):**
    - *Fixed:* Wires #8 and #10 no longer cross `"USB"` or `"VIN (5 V): nothing here"`; legend `"resistor to LED"` no longer truncates; badge #8 clears `"LED"` text.
    - *Remaining:* None detected automatically; worth glancing at the two right-side ground returns from LED/button up to `− rail`.
  - **`weather-station` (4 pages, 12 wires, `gnd-vcc-scl-sda` variant):**
    - *Fixed:* Standalone SVG export + tight `NEVER` box.
    - *Remaining:* None detected.
  - **`ultrasonic-distance` (4 pages, 12 wires):**
    - *Fixed:* Wire #6 (`Board VIN -> HC-SR04 Vcc`) clears `"USB"`; unused `+` rail labeled `"+ rail · unused"`; legend and Step 1/2 wire labels no longer truncate; step 2 title collapsed to `"HC-SR04 + echo divider"`; badge #4 clears `"LED"`.
    - *Remaining:* Worth eyeballing the 4 bottom symbols (`220 Ω`, `LED`, `2.2 kΩ`, `3.3 kΩ`) + `column 10 · D19` wire density on page 1 and page 3.
  - **`ultrasonic-no-divider` (4 pages, 12 wires):**
    - *Fixed:* Same fixes as `ultrasonic-distance` plus Step 2 header no longer clips left title (`"HC-SR04 + level divider"`).
    - *Remaining:* Same dense 4-symbol bottom row as `ultrasonic-distance` to eyeball visually.
  - **`blink-button` (4 pages, 6 wires):**
    - *Fixed:* Wires #4 and #6 clear `"USB"` and `"VIN (5 V): nothing here"`; unused `+` rail labeled `"+ rail · unused"`; legend `"resistor to LED"` fits cleanly; badge #4 clears `"LED"`.
    - *Remaining:* None detected.
  - **`servo-pot` (3 pages, 10 wires):**
    - *Fixed:* `M1` (`brown`, `red`, `orange`) and `RV1` (`term 1`, `wiper`, `term 3`) pin labels no longer overlap; wire #1 clears `"USB"`; wire #10 label (`470 µF stripe (−)`) fits cleanly; capacitor widened to 54 px and badge #8 clears `"470 µF"`.
    - *Remaining:* Single-step build packs 10 wires into 2 × 5 rows in `WIRES IN THIS STEP` and 4 packed continuity checks in bullet 4 of `BEFORE YOU POWER` — fits cleanly inside 168 px, worth a quick visual glance for breathing room.
  - **`loadcell-scale` (4 pages, 14 wires):**
    - *Fixed:* `LC1` (`red`, `black`, `green`, `white`) pin labels widened cleanly with zero overlap; colour legend shortened (`HX711 E+ to cell red`, etc.) with zero truncation; module-x nudge avoids vertical overlap between `HX711.E-` and `Board D21`.
    - *Remaining:* Worth glancing at the 4 bridge wires between `HX711` and `load cell` in the upper routing band.
  - **`dual-mpu6050` (4 pages, 13 wires):**
    - *Fixed:* Standalone SVG export + tight `NEVER` box.
    - *Remaining:* Card self-test line says `"the Sensor A"` / `"the Sensor B"` (capitalised plan names from the example JSON); visually clean otherwise.
- **Gate:** `validate:data`, `typecheck`, `lint` (0 errors, 0 warnings in changed/added files), `test:fast -- --maxWorkers=4` (180/180 files, 1,645/1,645 tests), and `build` (39/39 static pages) all green. Local commits only, no push.

## Phone-test fix round — Done

- **Scope check:** Touched only `src/sheets/`, `src/render/sheets/`, `app/sheets/`, `tests/component/sheets-page.test.tsx`, `docs/briefs/sheets/shots/`, and `docs/briefs/sheets/STATUS.md`. Zero edits to `.kiro`, `src/rules`, `src/planner`, `src/lab`, `data`, or `firmware`. **Zero new dependencies** (`package.json` unchanged).
- **Five fixes implemented:**
  1. **Layout (`src/sheets/model.ts`, `src/sheets/layout.ts`, `src/render/sheets/diagram.tsx`):**
     - Modules whose signal pins sit exclusively on the ESP32's bottom row (`plant-alarm`'s buzzer on D25 and soil sensor on D34; `servo-pot`'s 10 kΩ potentiometer on D34) are now placed below the board with their pads facing up (`pinSide: "top"`), eliminating cross-board loops for those signals.
     - When every part sits below the board (`plant-alarm`, `blink-button`), the breadboard rail strip sits cleanly below the board (`y = 342`), `Board GND (by VIN)` feeds `− rail` straight vertically, and `Board 3V3` takes one clean run round the nearer end.
     - Accurate horizontal lane counting, expanded dense lower channels (`ultrasonic-distance`), and wider 14 px side bypass corridors keep parallel ground/power runs evenly separated and never touching side by side.
     - Badge placement avoids both 90° wire corners and orthogonal wire crossings (junctions) with a 14 px preferred clearance.
     - The reference plan (`ref`) keeps its exact top-module layout matching `reference/page1.png`.
  2. **Rounding (`src/sheets/model.ts`):**
     - Added `roundHumanNumbers()` rounding decimal measurements to two significant figures (`0.17316 mA` → `0.17 mA`) while leaving whole numbers and version tokens (`v1.2`) untouched; applied to verdict lines, notes, step copy, rules, never-rules, and coding-AI text.
  3. **PARTS NEEDED (`src/sheets/model.ts`, `src/render/sheets/sheet-pack.tsx`, `src/render/sheets/svg-page.tsx`):**
     - Replaced Page 1's `YOU NEED` section with a dedicated `PARTS NEEDED` box in a rebalanced 4-box bottom strip (`PARTS NEEDED` 248 px | `WIRE COLOURS` 232 px | `HOW TO READ IT` 278 px | `RULES` 271 px), listing the board, every part with quantity and value or variant (e.g. `1 × ESP32 DevKit V1`, `1 × resistor 220 Ω`, `1 × LED green 5 mm`), `1 × breadboard`, and exact jumper counts per type matching the wire list (`F–M`, `F–F`, `M–M`), with zero clipped text across all 9 plans.
  4. **Copy for AI (`app/sheets/sheets-page.tsx`, `src/render/sheets/copy-ai-button.tsx`, `src/render/sheets/sheet-pack.tsx`, `src/sheets/model.ts`):**
     - Added a prominent `'Copy for AI'` button directly in the sticky sheets toolbar next to Download PDF / Print on every screen size, showing `'Copied!'` for 2 seconds (`2000 ms`), backed by `navigator.clipboard.writeText` with an iOS/Android-safe `<textarea>` + `execCommand("copy")` fallback.
     - Enriched `pack.aiText` with explicit polarity of polarised parts (LED, capacitor, buzzer) and explicit `Never use:` pins alongside board, GPIO numbers, I2C addresses, and behaviour summary.
     - Upgraded the Wire list sheet's `'Copy'` button to a high-contrast dark pill so it is easy to spot on phones as well.
  5. **PDF on mobile (`src/render/sheets/pdf-writer.ts`, `src/render/sheets/download-pdf.ts`, `app/sheets/sheets-page.tsx`):**
     - Added a `'Download PDF'` toolbar button alongside the desktop `'Print / Save as PDF'` button (preserving the clean `@media print` multi-page layout).
     - Implemented a small hand-written, zero-dependency PDF-1.4 JPEG writer (`buildJpegPdf`, `pdfFilename`) that embeds one A4 landscape (`841.89 × 595.28 pt`) `/DCTDecode` JPEG per page with exact 20-byte `xref` offsets; `downloadSheetsPdf` rasterizes every standalone SVG page from `sheetPageSvgElements(pack, layout)` onto a 2× white-filled `<canvas>` and downloads `<plan title> wiring sheets.pdf`.
- **Tests added / updated:**
  - `src/sheets/model.test.ts`: rounding (`roundHumanNumbers` + all plans), `partsNeeded` (board, grouped quantities/values/variants, breadboard, exact jumper counts), and `aiText` (polarity + `Never use:` pins + GPIO + I2C + behaviour).
  - `src/sheets/layout.test.ts`: bottom-row placement & non-looping signal paths on `plant-alarm`, mixed layout on `servo-pot`, and reference layout preservation on `ref`.
  - `src/render/sheets/pdf-writer.test.ts`: verifies `%PDF-1.4` header, `%%EOF`, `/Count`, A4 landscape `MediaBox`, `/DCTDecode` image XObjects, verbatim binary JPEG payload bytes, exact `startxref` and 20-byte `xref` byte offsets, error handling, and `pdfFilename`.
  - `src/render/sheets/svg-page.test.ts` & `tests/component/sheets-page.test.tsx`: `PARTS NEEDED` assertions, toolbar `'Copy for AI'` 2-second `'Copied!'` state + mobile textarea fallback, and `'Download PDF'` button click.
- **Re-exported SVGs & audits:** Re-exported all 38 standalone SVGs in `docs/briefs/sheets/shots/`; automated overlap/bounds/clipping/badge/parallel-wire audits report 0 issues across all 9 plans.
- **Gate:** `validate:data` (26 files, 0 errors), `typecheck` (0 errors), `lint` (0 errors, 0 warnings in touched files), `test:fast -- --maxWorkers=4` (181/181 files, 1,654/1,654 tests), and `build` (39/39 static pages) all green.

## Round 2 fixes (6–9) — Done

- **Scope check:** Touched only `src/sheets/`, `src/render/sheets/`, `src/render/workbench/`, `app/bench/`, `app/globals.css`, `tests/component/workbench.test.tsx`, `docs/briefs/sheets/shots/`, and `docs/briefs/sheets/STATUS.md`. Zero edits to `.kiro`, `src/rules`, `src/planner`, `src/lab`, `data`, or `firmware`. **Zero new dependencies.**
- **Four fixes implemented:**
  - **(6) Vertical breadboard columns (`src/sheets/layout.ts`, `src/render/sheets/diagram.tsx`, `src/render/sheets/sheet-pack.tsx`, `src/render/sheets/svg-page.tsx`):**
    - Every five-hole breadboard column piece now renders vertically (`22 × 58 px`, holes `a` to `e` stacked top to bottom with `a`/`e` markers) at right angles to the horizontal power rails.
    - All wires ending on a column enter their hole horizontally from the left or the right (board wire into middle hole `c`, part wires into `a`, `b`, `d`, `e`), never passing vertically through other holes of the column.
    - Labeled beside the piece with `column 10 · SCL` and `holes a to e are joined` under it, vertically positioned clear of side-entering wires. Updated `HOW TO READ IT` to describe horizontal rails and vertical columns (`holes a to e`).
    - All four hard layout rules (plus vertical-column horizontal-entry assertions and 35-run `fast-check` property test) remain green in `src/sheets/layout.test.ts`.
  - **(7) `ultrasonic-distance` layout (`src/sheets/model.ts`, `src/sheets/layout.ts`, `src/render/sheets/diagram.tsx`):**
    - Discrete symbol connected components whose signal/power links connect exclusively to top-row board pins or top modules (`ultrasonic-distance` & `ultrasonic-no-divider` echo voltage divider `2.2 kΩ` / `3.3 kΩ` on `D19` / `HC-SR04`, and `220 Ω` + `LED` on `D23`) now sit above the board with flipped top-clear labels so downward wires never cross text.
    - Eliminates every full-width double loop on `ultrasonic-distance`: `HC-SR04 Echo → 2.2 kΩ` hops directly above the rail, all three `GND` returns drop straight vertically into `− rail`, divider taps enter vertical `column 10 · D19` with single 90° L-turns, and only the short `Board VIN → HC-SR04 Vcc` wire wraps around the right end. Bottom-connected symbols (`ref`, `plant-alarm`, `blink-button`, `servo-pot`) remain below the board.
  - **(8) Bench: `Place everything for me` (`src/render/workbench/state.ts`, `app/bench/workbench.tsx`):**
    - Added `{ type: "place-all" }` to the bench reducer, placing every remaining part and wire at its planned holes in one batch (resolving any hole collision with an earlier misplaced item cleanly and remaining idempotent when complete), backed by a single undo snapshot so one `Undo` reverts the entire batch.
    - Added a clear **`Place everything for me`** button on `/bench/<id>` and `/bench/plan` so users can populate the remaining build in one tap and go straight to **`Ready to power?`**.
    - Added reducer tests (`src/render/workbench/state.test.ts`) and component tests (`tests/component/workbench.test.tsx`).
  - **(9) Bench tray sideways scroll (`app/bench/workbench.tsx`, `app/globals.css`):**
    - Removed `scrollbarWidth: "none"` and added `.bench-tray-scroll` visible thin horizontal scrollbar styling, left/right arrow buttons (`‹` / `›`), desktop mouse-wheel horizontal scrolling, and edge fade gradients at cut edges so every part and wire chip is reachable on desktop and phone.
- **Re-exported SVGs & audits:** Re-exported all 38 standalone SVGs in `docs/briefs/sheets/shots/`; automated overlap/bounds/clipping audit reports 0 issues across all 9 plans.
- **Gate:** `validate:data` (26 files, 0 errors), `typecheck` (0 errors), `lint` (0 errors, 0 new warnings), `test:fast -- --maxWorkers=4` (182/182 files, 1,661/1,661 tests), and `build` (39/39 static pages) all green.
