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
  - Plus final `docs/kiro-log.md` entry.
