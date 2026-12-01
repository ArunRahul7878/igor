# AI route: fix round 2 (fewer steps, clearer screens)

Written by Claude (director) on Tue 1 Dec 2026, 15:00 IST, after Arun tested the `ai-route` preview with a real AI key and Gemini reviewed it. Save as `docs/briefs/ai-route/FIX-ROUND-2.md`.

Branch `ai-route`, worktree `igor-own-parts`. One commit per item, push after each. Same limits as before: nothing under `src/rules` or `src/planner` changes, no new package, no key or model name in the repo, never push to `main`. If an item cannot be done as written, do the closest safe thing, note it under "Deviations" at the end of this file, and carry on.

## What Arun hit

He typed "a water level checker: buzz when there is no water, LED on when it detects water". He had saved his own water level sensor. The AI used the built-in soil sensor instead. He then changed the buzzer type on the check page and got six blockers. The wait showed only a line of text. After the check he landed on the breadboard preview, not the sheets. On `/make` he could not tell his own part from the built-in ones. The sheets told him to "run the self-test" without saying what that is.

The goal of this round: **one sentence in, wiring sheets out, with nothing to decide on the way unless IGOR cannot decide safely.**

## 1. A good plan goes straight to the sheets

After "Make my plan" or "Check it", if the plan has no blockers once IGOR's automatic fixes and default part versions are applied, go directly to `/sheets/plan`. Do not stop on the check page.

On `/sheets/plan`, above the sheets, show one compact strip:
- what IGOR did, in one line, for example "IGOR checked this plan · fixed 1 thing: added 2 resistors · 1 note". A "Show details" control opens the full findings.
- for each part where IGOR picked a version by default: "Buzzer: bare 2-pin. Not what you have? Change". "Change" opens the version choice (item 4) and redraws the sheets.
- the existing buttons stay: Download PDF, Copy for AI, Build it on screen (secondary).

The strip is for the screen only. It is not printed and not in the PDF.

If blockers remain, stay on the check page and show only the blockers and what the person can do about each. The breadboard preview on the check page is no longer the default view after a successful check.

## 2. Show that IGOR is working

Replace the "Asking the AI" text for both jobs (plan and photos) with a visible progress block: a moving bar, the current stage, and the seconds elapsed.

Stages must be true, not decoration:
1. "Asking the AI for a plan" (or "Reading your photos"): from the request until the answer arrives. The bar moves on a slowing curve so it never reaches the end while waiting.
2. "Checking it against IGOR's rules": while the reader and rules run.
3. "Drawing your wiring sheets": while navigating.

Past 25 seconds add "Still working. Bigger projects take longer." Keep the fallback to the copy path on failure.

## 3. The AI uses the person's own parts, and the parts they picked

In the prompt the server builds for the plan job:
- list the person's own parts in their own block, before the built-in parts, under a line such as "THE PERSON'S OWN PARTS. They have these on their desk. When the project needs a part of this kind, use these, not a similar built-in part."
- accept an optional `parts` field in the request: at most 12 part ids. The server keeps only ids that exist in the merged library and adds "The person has these parts and wants to use them: ...". Unknown ids are dropped silently.

Test with a saved "Water level sensor" and the sentence above: the plan must use the saved part, not `soil-moisture-capacitive`.

## 4. Part versions: pick the right one, and switching never breaks the plan

Bug: the AI wrote a 2-pin buzzer (`POS`, `NEG`). Choosing "3-pin module, low-level trigger" left the old pin names in the plan: six blockers, "a wire goes to a pin that does not exist".

- When the person switches version, remap each wire end by the pin's role (power, ground, signal), not by its name. If the new version has a pin the old one lacked (for example a separate supply pin), add the wire the same way the planner would for that version; if that cannot be done without touching `src/planner`, run the existing automatic fixes after the switch and show what was added.
- When the pin names the AI used match exactly one version of the part, select that version instead of the first one.
- A version switch must never leave "pin does not exist" blockers. Add a property test: for every built-in part with more than one version and every example plan using it, switching to each version yields a plan with no missing-pin finding.

## 5. `/make`: own parts first, and words instead of widgets

- Put a "Your parts" group at the top of the shelf, with the person's saved parts and an "Add a part" tile. Built-in parts follow under "IGOR's parts".
- When the hosted AI is on, the "What should it do?" section leads with a text box: "Say what it should do", for example "buzz when there is no water, light the LED when there is". "Make my plan" sends the sentence with the picked parts as the `parts` field (item 3) and continues as in item 1. The rule widgets stay below, closed, under "Set the rules by hand".
- When the hosted AI is off, `/make` works as it does now.

## 6. Part names must fit their boxes

On the sheets and on the bench, a long name ("Water level sensor", "IR obstacle sensor") is cut or touches the box edge, and on the bench it runs over the chip drawing. Size the box to the text with padding, or wrap the name onto two lines. The "your part, not hand-checked" badge must sit inside the box with padding. Test with those two names and a 30-character name. Same result in the PDF.

## 7. Say what "test it" means

Facts: IGOR's self-test is the test program that `/connect` ("Connect a board") installs on the ESP32 from Chrome or Edge on a computer. It has been tested against a simulated board only, not yet on real hardware (the README says so). The sheets must not promise more than that, and must not invent what the board will do.

- In `src/sheets/model.ts`, replace "Plug in USB and run the self-test." with: "Test it: on a computer, open IGOR, choose Connect a board and run the test." Where a self-test statement follows, keep it after a colon as now.
- On the last page add a small box "How to test your build", three lines: (1) with a computer and Chrome or Edge: Connect a board installs IGOR's test program and reports each part; (2) or give the plan text on this page to your coding AI and ask for a test program; (3) unplug USB before you move any wire.
- Own parts: since fix round 1 a single-signal own part has a driver (`digital-in`, `adc` or `digital-out`). Where the bridge can read or drive such a part, the step must not say "IGOR's board cannot test this part by itself." Say what to look for instead, for example "Test it: the reading for Water level sensor should change when you dip it in water." Keep the "cannot test" line only for parts that still have no driver.
- For a sensor whose active level IGOR does not know for sure, add one plain line to that step: "If it works the wrong way round, tell your coding AI the sensor is active-low." No meter reading is asked for.

## 8. One front door

The home page's main action becomes the same box as on `/check`: "What do you want to build?" with "Make my plan" when the hosted AI is on, or "Copy the prompt for my AI" when it is off. Under it, three quiet links: "I already have an AI's answer" (the paste box on `/check`), "Pick from parts" (`/make`), "See an example" (the example chips). Reuse the component; do not write a second one. Remove words from the home page rather than adding them.

## Gate

`validate:data`, `typecheck`, `lint`, `test:fast`, `build`, all green with `AI_ENABLED` unset. Push. Then stop and wait: a pack of new built-in parts will arrive as a patch file in this worktree.
