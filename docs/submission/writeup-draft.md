# IGOR: Devpost write-up (draft)

> **Out of date, kept as the record of 29 Nov 2026.** The current Devpost text is [`docs/DEVPOST_WRITEUP.md`](../DEVPOST_WRITEUP.md). This draft describes the product before the wiring sheets, the hosted AI route and the sketch download, and its numbers are from 29 Nov.

Draft in Arun's voice. Every `[CHECK: …]` is a fact only Arun can confirm. Numbers carry a footnote to the file they come from. Kiroween rules, prizes, dates and limits are not stated here as facts; check them on the hackathon page before submitting.

**Tagline:** Other tools draw the circuit. IGOR makes sure the one on your desk works.

**Category:** Frankenstein `[CHECK: category name and wording on the submission form]`

**Links:** live site https://igor-arun-rahuls-projects.vercel.app · 30-second demo https://igor-arun-rahuls-projects.vercel.app/build/preview?demo=judge · repo https://github.com/ArunRahul7878/igor · video `[CHECK: video URL]`

## Inspiration

I am a mechanical engineer. I run a workshop and build test rigs: a thrust stand with a load cell and an HX711, a phase probe. `[CHECK: how you want to describe the workshop and the rigs]` For each rig I made my own wiring pack by hand: one page per step, every label as printed on the part, the wires for that step highlighted, and a "before you power" check with the meter.

Then I watched friends and juniors plan projects with an AI chat. The plans read well and were often wrong in ways they could not see: a 5 V sensor output straight into a 3.3 V ESP32 pin, an LED with no resistor. `[CHECK: one real example you saw, if you want to name it]` The AI was not the hard part. The hard part was that nothing stood between the AI's answer and a dead board.

IGOR is my wiring pack, made into software, with rules in place of my judgement.

## What it does

You ask any AI chat for your project using the IGOR prompt and paste its answer into IGOR. IGOR finds the plan, checks every pin against part data and the board profile, and tells you in one line whether it is safe, fixing what it can ("IGOR found 1 mistake that could damage your board or stop it working, and fixed it").

Then it guides the build on a drawing of two breadboards with the ESP32 across them, one wire at a time, with USB unplugged. After each stage it tells you where to put the red and black probes and what the meter should read. If the reading is wrong, it walks you through the likely causes and marks the suspect wire. Only when every check passes does it let you plug in. Then: "It's alive!"

No hardware? The virtual bench has a meter, lets you inject a realistic mistake, and catches it the same way.

The rule I built around: **rules decide, the AI only reads and talks.** IGOR itself makes no AI call. The AI writes the plan; IGOR's rules decide whether it is safe.

What works today, honestly: the rules check on any pasted plan, the full guided build and virtual bench for one project (Blink + button), and the board link page. The part data is still unverified draft data until I finish the hand checks, and the firmware has not yet run on my board. `[CHECK: update this paragraph on the day you submit]`

## How we built it

With Kiro, spec first. I am not a professional developer, so I wanted every decision written down before any code.

- **Steering files** set the rules Kiro must never break: fail closed when data is missing, worst case at every tolerance corner, "unplug USB" before any wire move, no AI decides safety, nothing marked verified without a person's name.
- **Specs.** Kiro wrote six specs: 101 requirements in EARS form with 809 acceptance criteria and 82 correctness properties.[^specs] In Analyze Requirements I took the stricter, safer answer every time.
- **Kiro built the core:** the parts library and the whole rules engine (specs 1 and 2), with property tests that run each property at least 500 times against an oracle simpler than the code. Those tests found eight real counterexamples, and Kiro fixed every one without weakening the property.[^cex]
- **When my Kiro credits ran low,** Claude agents implemented the later specs from Kiro's own task lists and built the pages, the firmware and the board link from written briefs. A Claude Fable director session wrote the briefs and checked each result on a clean copy of the repo; the code was written by Claude Sonnet and Opus agents, and while I was away Claude sessions also operated Kiro's window. I decided, approved spending and did the hardware work. Kiro has not yet reviewed any Claude-built code; that is planned. Every piece of work says who built it in `docs/kiro-log.md`. `[CHECK: that you are happy with this description of the split]`
- Stack: Next.js, TypeScript strict, Vitest and fast-check, JSON Schema for every part card, PlatformIO firmware for the ESP32, Web Serial and esptool-js for the board link.

## Challenges we ran into

- **One row off is invisible.** A wire in the right column but the wrong row looks correct in a photo. The answer was not a better drawing but a meter check before power, chosen so that every mistake that matters changes the reading. For Blink + button the planner enumerates 56 single mistakes; 46 change the circuit, and all 46 are caught by a meter check before that stage is powered, in the planner's model of the circuit (not on a real board).[^faults]
- **Tolerance.** The standard 2.2 k / 3.3 k divider on a 5 V signal is safe at every corner, but with 5 % resistors and USB power at its low end the logic-high margin is about 1 mV on paper.[^divider] IGOR reports that margin instead of hiding it.
- **The board itself is not in any datasheet.** Whether two pins of the DevKit read open to a meter depends on protection diodes inside the board. Where we do not know, the Virtual Lab says "unknown" and that gate cannot pass, rather than guess.
- **Credits.** Kiro ran out before the project did. We kept Kiro's specs as the source of truth and logged honestly who built what after that.

## Accomplishments that we're proud of

- Property tests that found real bugs: a buzzer that must stay off at power-up being moved onto a pin that pulses at boot; a signal wired to GND that passed the pin check; a fix that, applied twice, moved the wrong wire.[^cex]
- 1 215 tests, all passing; data, types, lint, tests and build must all pass before anything is pushed.[^tests]
- The 30-second demo: from the last wire to "It's alive!" in seven taps, with a real mistake caught on the way.[^judge]
- A log that says what did not work and what Kiro did not do.

## What we learned

- Writing the requirement first, in EARS form, made me say exactly what "safe" means. The property tests then held the code to it.
- A property test is only as good as its oracle. One of Kiro's counterexamples was a bug in the test, not the code, and the log says so.
- Fail closed is a design choice you make a hundred times, not once.
- `[CHECK: one thing you learned as a mechanical engineer working with Kiro]`

## What's next for IGOR

- Finish the hand checks on my own parts and mark the cards verified, by hand, with my name.
- Run the firmware on my ESP32 and film the board testing its own wiring.
- `planBuild`, so every checked plan gets its own guided build, not only Blink + button.
- The printable wiring pack, the full Virtual Lab, and IGOR as an MCP server and a Kiro Power so any AI agent can check its own wiring plans.

[^specs]: Counted from `.kiro/specs/*/requirements.md` and `design.md`; table in `docs/submission/kiro-usage.md`, section 2.
[^cex]: `docs/kiro-log.md`, "Spec 2 closing entry"; fixtures in `tests/fixtures/counterexamples/`.
[^faults]: `docs/kiro-log.md`, "spec planner, task groups 4 and 5". The same entry gives the plant alarm: 118 faults, 95 change the circuit, all 95 caught before power.
[^divider]: `.kiro/steering/electrical-safety.md`, "Worst-case analysis"; `docs/kiro-log.md`, task 11.1 (`MARGIN_TIGHT` on the ultrasonic plan).
[^tests]: `npm test` on 2026-11-29: 1 215 tests in 161 files.
[^judge]: `docs/kiro-log.md`, "Virtual Bench and the 30-second judge path".
