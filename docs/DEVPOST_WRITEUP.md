# IGOR

## Judges' TL;DR

1. One sentence in, step-by-step visual wiring sheets out, for an ESP32 DevKit V1.
2. Four parts stitched together: an AI that guesses a wiring plan, a rule engine that never guesses, visual wiring sheets for the bench, and outputs for coding agents (plan text, Arduino sketch, 9-tool MCP server, Kiro Power).
3. Try it: press "See IGOR fix an AI's wiring mistake" on the home page. No typing, no AI call.
4. Kiro wrote all 11 specs (187 requirements, 133 correctness properties) and built the rule engine, the MCP sheets tool and its links, "Put it on my board" and an add-a-part kit. Its property tests caught 7 bugs in its own code, one in the sheet code another tool had built (2 December), and one where the sheets wired a part the checked plan lacked (3 December).
5. Code split on the final code (4 December): Kiro 27 %, Claude agents 54 %, Antigravity 19 %; on 1 December 26, 54, 20. On 2 December a sketch IGOR wrote ran on a real ESP32 DevKit V1 that I wired from IGOR's sheets; IGOR also put that plan on the board from the browser.

## Inspiration

I'm a mechanical engineer. This year I took a freelance job rebuilding a drone motor test rig and learned the electronics as I went. An AI generated a visual wiring PDF for me: an overview page, grouped steps, numbered colored wires, and safety checks before power. It worked on the first try.

AI chats now write wiring for anyone, and their mistakes read as confidently as their correct answers. IGOR turns that visual wiring PDF workflow into software, with electrical safety rules between the AI and the board.

## What it does

You type one sentence. An AI writes a wiring plan. IGOR checks it against part data with fixed electrical rules (67 problem codes): 5 V into a 3.3 V pin, too much current for a pin, boot and input-only pins, missing resistors, supply range. It fixes what it can and says so.

Then it draws wiring sheets: an overview, a page per step with numbered coloured wires, multimeter checks before power, and what to see when it works. You get a PDF, a short plan text for a coding AI, and for supported plans an Arduino sketch. "Put it on my board" (Chrome or Edge on a computer) stores the checked plan on the ESP32 and runs it. You can add an unknown part from photos of its pin labels.

The hosted AI is optional: without it you copy a prompt into any AI and paste the answer back. Coding agents use the same rules over MCP.

## How we built it

Spec first. Kiro wrote 11 specs. It built the first two, the part loader and the rule engine, with their property tests. On 2 and 3 December it built an MCP sheets tool, "Put it on my board" and an add-a-part kit. Nine steering files set its rules, for example "fail closed"; eight were drafted with Claude beforehand.

On day two Kiro credits ran low. Until 2 December Kiro only wrote specs and other tools built; a log records who built what. Claude agents built the planner, circuit solver, firmware bridge and MCP server from Kiro's task lists. Antigravity (Gemini) built the wiring sheets and hosted AI route from Claude's briefs, and Kiro's `own-parts` spec. On 3 December Claude agents built part of Kiro's link extension and fixed its browser bugs. No hook fired until Kiro's probe hook showed its matchers expected relative paths; Kiro fixed them. A Claude agent made plan links carry a new part's card. `docs/HOW_KIRO_WAS_USED.md` has the full account.

## Challenges we ran into

- The first real ESP32 compile of the exported sketches failed on every one. They compile now.
- An outside review found rules with the wrong severity. An LED to ground on pin D2 was a blocker; it is not now.
- Stepping through a build one click per wire was too slow when I tested it. The wiring sheets, followed straight on screen, became the main output.

## Accomplishments that we're proud of

- It works on a bench. On 2 December I wired the LED and button plan from the sheets, uploaded IGOR's sketch, and the LED followed the button. Then "Put it on my board" ran the same plan from the browser, first try. On 3 December it ran again from a second computer, and so did a water level sensor plan.
- Property tests that found real bugs. One fix had moved a buzzer that must stay off at power-up onto a pin that pulses at boot.
- 2,315 fast tests and all 410 property tests pass at commit 8c5feae.
- One plan file feeds the sheets, PDF, sketch and MCP tools, so the pin numbers agree.

## What we learned

- A property test is only as good as its oracle. One of Kiro's eight counterexamples was a bug in the test.
- A precise spec can be handed to a different tool. Antigravity built `own-parts` without changing the rule engine.
- Builders don't want walls of wiring text or tedious click-by-click simulators. What actually makes a physical build effortless is a clean, rule-checked visual wiring PDF they can follow straight on their screen.

## What's next for IGOR

- More hardware. Two plans have run on one real board. The firmware's own wiring tests have only run against a simulated board.
- Hand-check the part data. All 25 part cards are unverified drafts.
- Kiro: the Power seen running in Kiro; the wiring-sheets property tests; per-step tests.
- Sketches for the ultrasonic sensor, displays, servo and load cell.
