# Own parts: fix round 1

Written by Claude (director) on Mon 30 Nov 2026, 23:55 IST, after reviewing `own-parts` at `7effb6f` and after Gemini and Arun tested the preview.

Branch `own-parts`, worktree `igor-own-parts`. Pull first. One commit per item, push after each. Same limits as the spec: no change under `src/rules` or `src/planner`, no new package, plain words on screen.

Review result at `7effb6f`: typecheck clean, lint 0 errors, 201 test files and 1,763 tests pass, no dependency added, rules and planner untouched. The add flow works on a phone (Arun added a 3-pin water sensor). One blocker and four small items follow.

## 1. Blocker: a saved part cannot be used on /make

**What happens.** A saved part shows on the `/make` shelf, dimmed, tagged "works with another part". Tapping it shows the part's own note in a red banner and adds nothing. "What should it do?" then says nothing can sense anything.

**Cause.** `mapSketchToCard` (`src/ownparts/sketch/card-mapper.ts`) always writes `runtime: { driver: "none", readings: [], actions: [] }`. `hasBehaviour` in `app/make/verdict.ts` is false for such a card, so `staticOffer` returns `alone` with the card summary as the reason.

**Fix, in the mapper.** Work out the runtime from the signal pins (every pin that is not power or ground):

| Signal pins | driver | readings / actions |
|---|---|---|
| exactly one, `digital_out` | `digital-in` | reading `active`, unit `bool`: "1 while <pin label> is at its active level (<low or high>), 0 otherwise." |
| exactly one, `analog_out` | `adc` | reading `level_mv`, unit `mV`: "Voltage on <pin label>, in millivolts." |
| exactly one, `digital_in` | `digital-out` | actions `on` and `off` |
| anything else (I2C, two or more signal pins) | `none` | none, as now |

Use the built-in cards with the same drivers as the model (`push-button`, `soil-moisture-capacitive`, `active-buzzer`) and check what `src/bridge/sketch.ts`, `src/bridge/sim-config.ts` and `src/compose/behaviour.ts` need from a card with each driver. If one of them needs a field the mapper does not write yet, write it in the mapper. Do not change the rules to let a part through: if the rules refuse the part in a plan, the tile must say why in one plain sentence.

**Parts saved before this fix must gain the behaviour without being added again.** Arun has a water sensor saved on his phone. Re-map from the stored sketch when the library is merged, or migrate on load.

**A part that still has no behaviour** (I2C, several signal pins) and whose `trust.origin` is `user-import`:
- tile tag: "needs a plan from your AI"
- on tap, a neutral notice, not the red one: "IGOR can wire and check <name>, but does not know what it measures. Ask your AI for a plan that uses it." with a link to `/check`.
- never show the card's note as the reason. Built-in parts keep their present message.

**Done when**
1. With the FC-51 fixture saved: on `/make`, tap IR obstacle sensor and LED. IGOR offers a sentence such as "When the IR obstacle sensor is active, LED on". "Build it" opens `/sheets/plan` with the sensor, the LED and the resistor drawn and "your part, not hand-checked" on the sensor. Download PDF and Copy for AI include the sensor. `/bench` runs the plan and has a control for the sensor.
2. With a 3-pin water sensor (`S` analog_out, `+`, `-`) saved: it can be added with a buzzer or LED, and the sentence uses a millivolt threshold.
3. The IGOR prompt built from the merged library lists the new reading or actions for an own part.
4. Tests: mapper cases for the four rows above; mapped cards still pass schema and integrity checks; a component test for the `/make` flow from saved FC-51 to a ready plan; migration of a part saved in the old shape.

**Spec.** Add "Requirement 15: own parts that sense or act" to `.kiro/specs/own-parts/requirements.md` and task group 12 to `tasks.md`, under the heading "Amendment 1 (1 Dec 2026): written by Claude as director after testing, not by Kiro". Add a line to `docs/kiro-log.md` in the same words.

## 2. /parts: say what is wrong with pasted text

Now every failure says "IGOR could not find a part description in that text". Use three sentences instead, each at most two short sentences, never repairing the JSON:

- **No JSON at all** (for example the AI declined): "IGOR found no part description in that text. If your AI said why it could not describe the part, read its answer: IGOR needs the printed pin labels and a supply voltage."
- **JSON found, but not a part sketch** (`igor_part` missing or wrong): say that, and tell the person to copy the part prompt again and ask the AI to answer in exactly that form.
- **A sketch that fails the format**: name the first field that is missing or wrong, in words ("pins is missing", "supply needs a lowest and a highest voltage").

## 3. Sheet header cut mid-word

For a long title the top-left header ends "WIRING SHE...". Source: `leftRaw` in `src/render/sheets/svg-page.tsx` and the same string in `sheet-pack.tsx`. When it does not fit: drop "· WIRING SHEETS" first; if the title alone is still too long, cut it at a word boundary and add "…". Same result on screen and in the PDF. Test with "Ultrasonic distance alert (no divider)".

## 4. Sheet preview on a narrow screen

On a phone the on-screen sheet page is cut off on the left and cannot be scrolled into view. The downloaded PDF is fine. Make the on-screen page scale to the width of the screen. Print and PDF output must not change. Check at 360 px wide.

## 5. Plans whose logic the rules cannot express

Arun asked an AI for "five LEDs with buttons, one lights at random, it goes off when you press its button". The wiring came out right, but the AI wrote rules like "when button 1 is pressed, LED 1 off", so no LED ever lights on the bench.

- In the IGOR prompt (generated by `igorPrompt`; regenerate `docs/igor-prompt.md` with the generator, do not edit the generated block by hand), replace the last sentence of the `"behavior"` format rule with: "If the project needs more than that (random choice, scores, timing, a game), describe it in "summary" and write rules that prove each part works, for example: when button 1 is pressed, LED 1 on, otherwise off. The person's coding AI writes the full program later."
- On the bench, under the "IT'S ALIVE" heading, add one line: "This shows the wiring working. The full program comes from your coding AI: use Copy for AI on the sheets."

## Gate

`validate:data`, `typecheck`, `lint`, `test:fast`, `build`, all green. Push. Then start `docs/briefs/ai-route/BRIEF.md` on a new branch `ai-route` cut from the finished `own-parts`.
