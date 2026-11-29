# Brief: wiring sheets

Written by Claude (director session) on 30 Nov 2026 for an agent in Antigravity (Gemini). Arun approved the format from the sample in `reference/`. Work alone through the night: no questions, decide and write the decision down.

## Why

Arun tested IGOR and found the click-every-wire bench too slow to be useful. What made his real builds easy was a printed pack: one overview drawing, a few step pages with numbered coloured wires, three small boxes per step, and a tick-off list. IGOR's engine already computes all of that content. This brief adds the pack as IGOR's main output. The bench stays as a side path.

## What to build

A new route that turns any checked plan into printable A4 landscape sheets:

- `/sheets/<example id>` for each example in `app/check/examples.ts`
- `/sheets/plan` for the pasted plan (read it the way `app/bench/bench-page.tsx` does: `GUIDE_PLAN_KEY` in `sessionStorage`, variant questions answered first)

Pages, in order:

1. **Everything on one page.** All parts, the board, the breadboard pieces, every wire. Under the title one line: IGOR's verdict (`planVerdict(...).headline` in plain words) and the planner's first note if there is one. Boxes: HOW TO READ IT, WIRE COLOURS (+ YOU NEED), RULES.
2. **One page per step.** That step's wires in full colour with yellow rings on both ends; every other wire dimmed. Boxes: WIRES IN THIS STEP (number, from → to, colour swatch, jumper type), BEFORE YOU POWER, CHECK IT WORKS. One short line per item, four lines at most per box.
3. **Wire list.** Every wire in build order with a tick box, from, to, jumper, step. Beside it: FOR YOUR CODING AI (the plan as a short text block with a Copy button) and a NEVER box.

A "Print / Save as PDF" button (`window.print()`), hidden in print. Print CSS: `@page { size: A4 landscape; margin: 0 }`, one sheet per page.

**The target look is `reference/page1.png` to `page5.png`.** `reference/sample_layout.py` is the throwaway script that drew them for one plan (`reference/mpu-oled-led.igor.json`): read it for sizes, colours, fonts and geometry, then write the real thing in TypeScript and React. Do not ship Python.

## Where the content comes from (do not invent content)

Use the engine as it is:

- `planVerdict(plan, context)` in `src/render/plan-verdict.ts`: the plan after IGOR's fixes, the headline, warnings.
- `plannedBuild(id, plan, context)` in `src/render/planner-guide.ts`: `build.planner` has `stages` (one `power`, then one `module` stage per step, titled like `STEP 2/3 — LED + resistor`), `wires` (each with `net`, `colour`, `stage_id`), `gates` (meter checks with `required`, `kind`, `expect`, `if_fail`, `self_test`) and `notes`. `build.guide.stages[].items` has the same checks in plain words (`redText`, `blackText`, `title`) and the self-test questions.
- `context` from `app/check/library.ts`: part cards (pin names in printed order) and the board profile (pin names as printed, GPIO numbers).

Rules for turning that into a sheet:

- **Wires come from the plan's connections, not from the planner's breadboard holes.** Group the fixed plan's connections into nets.
  - A net with one board pin and one part pin, or two part pins: one direct wire.
  - A power net (3V3, VIN, GND) used by two or more part pins: one wire from the board pin to the breadboard rail (+ rail for 3V3 or VIN, − rail for GND), then one wire from each part pin to that rail. If the plan uses both 3V3 and VIN, draw two rail pairs and label them.
  - Any other net with one board pin and two or more part pins (I2C is the usual case): a named five-hole breadboard column ("column 10", "column 12", ...). The board wire goes to the middle hole, each part to its own hole. More than four parts on one net: stop with a plain sentence instead of drawing.
- **Parts are not plugged into the breadboard.** Jumpers go from pins to rails and columns. Jumper type per wire: `F–M` when one end is a rail or column, `F–F` otherwise.
- **Steps** are the planner's module stages, in order, with the stage title after the dash. A board-to-rail or board-to-column wire belongs to the first step that has a part on that net.
- **Wire numbers** run 1..N in build order: step by step; inside a step, board wires first, then part pins in card order.
- **Wire colours**: the planner's colour for that net (`orange` 3V3, `black` GND, and so on). White is drawn white with a dark outline.
- **BEFORE YOU POWER**: "USB unplugged while you move wires." first, then that step's checks with `required: true` first. One line each: continuity that should beep → "Beep: A ↔ B."; a check that should stay silent → "Silent: A ↔ B."; a label check → "Read the labels on your <part>: <pins in order>."
- **CHECK IT WORKS**: that step's self-test question as a statement, then the first `if_fail` cause as "<reading> = <likely>". The last step also gets the plan's `behavior.summary` cut to two short lines.
- **FOR YOUR CODING AI**: board, power, each part with its pins as GPIO numbers and I2C address if any, unused pins, then the behaviour rules. Aim for under 12 lines.

## Layout (see the sample script; these are the rules it follows)

- Page 1123 × 794 CSS px. Drawing area on top, three boxes along the bottom.
- Modules in a row at the top, pins along their bottom edge at 26 px, in step order left to right. Block: rounded rectangle in the card's body colour if it has one, else a neutral dark blue; name, short subtitle, pin labels above the pads; unused pins greyed.
- The board lies flat below: antenna end left, USB right, the board's right-hand pin column along its top edge and its left-hand column along its bottom edge, labels exactly as printed. Pins a plan must never use are marked red.
- Breadboard rails between modules and board, full width. A column sits just above the board, its middle hole directly over its board pin.
- Parts without a header (resistor, LED, capacitor, button) are drawn as symbols below the board and chained with direct wires.
- Routing: straight vertical when both ends share an x. Otherwise vertical, one horizontal lane, vertical; each wire gets its own lane. A wire to a bottom-row board pin from above goes round the nearer end of the board.
- Hard rules: no two wires share a segment; no wire passes through a part, the board, or a column it does not end on; both ends land exactly on their pad or hole; a number badge sits on each wire near its part end and never on another wire. Crossings are allowed.

## Phases. Commit and push after each one. Each phase must leave the gate green.

1. **Model.** `src/sheets/model.ts`, pure, no React: `sheetPack(id, plan, context)` → title, verdict line, parts, board pins, rails, columns, wires (number, step, colour, from, to, jumper), steps (title, sub-line, before, works), `aiText`. Tests on every example plan plus the reference plan: every plan connection is carried by the wires; numbers are 1..N without gaps; every required unpowered check of a step appears in that step.
2. **Layout.** `src/sheets/layout.ts`, pure: positions and wire paths. Tests (use fast-check where it helps, the repo already has it): the four hard rules above hold for every example plan and for the reference plan.
3. **Pages.** `src/render/sheets/` (SVG in React) and `app/sheets/[id]/page.tsx`, print CSS, the Print button. The reference plan must look like the reference PNGs.
4. **Front doors.** On `/check` the main button after a result becomes "Get the wiring sheets" (to `/sheets/plan`); "Build it on screen" stays as a smaller second button. The same on `/make`. On the home page the third door becomes "See an example" → `/sheets/plant-alarm`. Update the tests that name the old labels.
5. **For your coding AI.** The text block and Copy button on the last sheet, and a "Copy for your coding AI" button on the `/check` result.
6. **Only if everything above is green:** in `src/connect/igor-prompt-text.ts` (and the generated prompt) add one line telling the AI to use only the parts the person names and to add nothing else. Regenerate with `npm run generate:prompt`.

## Rules for this work

- Branch `sheets`. **Never push to `main`, never force-push.** Pull before each phase.
- Gate before every commit: `npm run validate:data && npm run typecheck && npm run lint && npm run test:fast && npm run build`. Never commit with the gate red; never delete or weaken an existing test to make it pass.
- Read `AGENTS.md` first: this Next.js version differs from older ones.
- Do not change `.kiro/`, `src/rules`, `src/planner`, `src/lab`, `data/`, `firmware/`.
- No new dependencies.
- Wording on screen: short, plain, no jargon, no "cannot simulate".
- Before each phase, pull and read `docs/briefs/sheets/NOTES.md`. The director adds corrections there; the newest note wins over this brief.
- After each phase, update `docs/briefs/sheets/STATUS.md`: what is done, what you decided, what is failing. If you are blocked, write why there, push, and go on to the next thing you can do.
- When all phases are done, add one entry to `docs/kiro-log.md` saying this was built in Antigravity (Gemini) from this brief, with the commit ids. Then stop.
