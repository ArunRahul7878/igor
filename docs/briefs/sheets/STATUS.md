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
- **Next:** Phase 2: Layout (`src/sheets/layout.ts`).
