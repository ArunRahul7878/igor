# IGOR

## Judges' TL;DR

1. One sentence in, printable wiring sheets out, for an ESP32 DevKit V1.
2. Four parts stitched together: an AI that guesses a wiring plan, a rule engine that never guesses, paper sheets for the bench, and outputs for coding agents (plan text, Arduino sketch, 9-tool MCP server (one tool returns the checked wiring sheets, plan text and sketch), Kiro Power).
3. Try it: press "See IGOR fix an AI's wiring mistake" on the home page. No typing, no AI call.
4. Kiro wrote all 8 specs (142 requirements, 104 correctness properties) and built the rule engine. Its property tests caught 7 bugs in its own code.
5. Code split: Kiro 26 %, Claude agents 54 %, Antigravity 20 %. No IGOR sketch has run on real hardware yet. **TO CONFIRM: 2 December test result.**

## Inspiration

I am a mechanical engineer. For a thrust test stand I made a wiring pack by hand: an overview drawing, step pages with numbered coloured wires, checks before power, a tick-off list. It made the build easy. **TO CONFIRM (owner): was it a drone-motor stand, and did an AI write its instructions?**

AI chats now write wiring for anyone, and their mistakes read as confidently as their correct answers. IGOR is that pack as software, with rules between the AI and the board.

## What it does

You type one sentence. An AI writes a wiring plan. IGOR checks it against part data with fixed electrical rules (67 problem codes): 5 V into a 3.3 V pin, too much current for a pin, boot and input-only pins, missing resistors, supply range. It fixes what it can and says so.

Then it draws wiring sheets: an overview, a page per step with numbered coloured wires, multimeter checks before power, and what to see when it works. You get a PDF, a short plan text for a coding AI, and for supported plans an Arduino sketch. You can add an unknown part from photos of its pin labels.

The hosted AI is optional: without it you copy a prompt into any AI and paste the answer back. Coding agents use the same rules over MCP.

## How we built it

Spec first. Kiro wrote 8 specs and built the first two: the part loader and the rule engine, with their property tests. Eight steering files, drafted with Claude beforehand, set its rules, for example "fail closed".

On day two Kiro credits ran low. After that Kiro wrote specs and other tools built; a log records who built what. Claude agents built the planner, circuit solver, firmware bridge and MCP server from Kiro's task lists. Antigravity (Gemini) built the wiring sheets and hosted AI route from Claude's briefs, and Kiro's `own-parts` spec. `docs/HOW_KIRO_WAS_USED.md` has the full account.

## Challenges we ran into

- The first real ESP32 compile of the exported sketches failed on every one. They compile now.
- An outside review found rules with the wrong severity. An LED to ground on pin D2 was a blocker; it is not now.
- Wiring on screen wire by wire was too slow when I tested it. Printed sheets became the main output.

## Accomplishments that we're proud of

- Property tests that found real bugs. One fix had moved a buzzer that must stay off at power-up onto a pin that pulses at boot.
- 2,425 tests pass, 342 of them in the property tier.
- One plan file feeds the sheets, PDF, sketch and MCP tools, so the pin numbers agree.

## What we learned

- A property test is only as good as its oracle. One of Kiro's eight counterexamples was a bug in the test.
- A precise spec can be handed to a different tool. Antigravity built `own-parts` without changing the rule engine.
- **TO CONFIRM (owner): one lesson in your own words.**

## What's next for IGOR

- Run a sketch on a real board. **TO CONFIRM: 2 December result.**
- Hand-check the part data. All 22 part cards are unverified drafts.
- Two planned Kiro sessions, not done: a kit for adding a part, and an MCP tool that returns the sheets.
- Sketches for the ultrasonic sensor, displays, servo and load cell.
