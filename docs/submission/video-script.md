# IGOR demo video: shot-by-shot script

> **Written 29 Nov 2026 and not updated since.** It describes the wire-by-wire guided build as the main flow. The main flow is now one sentence to wiring sheets (see the root `README.md`). Revise before filming.

Target length: `[CHECK: length limit in the hackathon rules]`. The timings below add up to about 2 min 50 s. If the limit is shorter, cut in this order: shot 9 (board link), shot 8b (hardware fix), then shorten shot 10.

Voice-over is Arun's, first person, plain. **[HW]** marks a shot that needs the real board, breadboards and meter on Arun's desk. Everything else is a screen recording of the live site: https://igor-arun-rahuls-projects.vercel.app (Chrome, desktop, window about 1280 × 900, browser zoom 100 %).

Honesty rules for the video: do not show a fault or a reading that IGOR did not produce; do not say the parts are verified; do not show the IGOR firmware running on the board unless it really did (see shot 9).

---

## Shot 1. The AI's answer (0:00 to 0:15)

**Screen:** an AI chat. The question: "Wire an HC-SR04 distance sensor to my ESP32 DevKit so an LED lights when something is close." The answer connects HC-SR04 VCC to VIN (5 V) and **Echo straight to GPIO 19**.

**Clicks:** scroll slowly to the line "Echo → GPIO19". Zoom or highlight that line in the edit.

**Voice:** "I asked an AI chat to wire a distance sensor to my ESP32. It sounds sure of itself. But this line puts a 5 volt signal into a pin that takes 3.3."

**Caption:** "HC-SR04 Echo: 5 V. ESP32 pin: 3.6 V maximum."[^1]

`[CHECK: record a real chat that gives this mistake. With the IGOR prompt the AI is told to add a divider, so it will usually not make it. Two honest options: (a) record a chat without the IGOR prompt that makes the mistake in prose, then in shot 2 paste the same plan in IGOR format, captioned "the same plan, in IGOR format"; the repo's version is data/plans/examples/ultrasonic-no-divider.igor.json; or (b) ask with the IGOR prompt and say on screen that you asked for Echo on D19.]`

## Shot 2. Paste it into IGOR (0:15 to 0:25)

**Screen:** IGOR home page.

**Clicks:**
1. Open https://igor-arun-rahuls-projects.vercel.app.
2. Scroll to **Bring your own plan**.
3. Click the box under **Paste what the AI gave you** and paste the whole answer.
4. Click **Check it**.

**Voice:** "I paste the whole answer into IGOR. It finds the plan in it."

## Shot 3. The one-line verdict (0:25 to 0:40)

**Screen:** the result card: "IGOR found 1 mistake that could damage your board or stop it working, and fixed it".

**Clicks:** click **Show details**. Hold on the Blocker card "A 5 V signal goes to a 3.3 V pin" and its fix "Add a 2k2 and 3k3 divider between U1 Echo and D19". Scroll to **What IGOR changed (revision A)**: "0 Blockers ... Buildable."

**Voice:** "One line: one mistake that could damage the board, and IGOR fixed it. A divider on Echo. It even tells me the fixed plan only just works on paper, with under a millivolt of margin, and to use 1 % resistors."[^2]

**Caption:** "No AI decides this. Rules and part data do."

## Shot 4. Into the guided build (0:40 to 0:50)

The guided build exists today for one plan, Blink + button. Say so.

**Screen:** the same result card, which says "The guided build for this plan is still being finished."

**Clicks:** go back to the home page and click **See a full guided build** (opens `/build/preview` at step 1). Click **No hardware: virtual bench**.

**Voice:** "Guided builds are ready for one project today, a blinking LED with a button. Here is what one looks like."

## Shot 5. One wire at a time (0:50 to 1:10)

**Screen:** the breadboard drawing. Two breadboards, the DevKit across them, USB unplugged.

**Clicks:** click **Next** through stage 1 and stage 2. Pause on the step "Black wire: from row 18, column f (in line with the GND pin) to the − rail on the left edge." and on "Resistor: one leg into row 13, column f (the D26 row) ...". Let the highlighted wire and the zoom settle each time.

**Voice:** "One wire at a time, from which hole to which hole. USB stays unplugged."

## Shot 6. The meter gate catches a wire one row off (1:10 to 1:35)

Use the 30-second demo here; it starts at the end of stage 3 with one real mistake hidden in the build: the purple wire's lower end is one row off (in row 24, it belongs in row 23).

**Clicks (exactly as in the demo):**
1. Open https://igor-arun-rahuls-projects.vercel.app/build/preview?demo=judge (or click **Try the 30-second demo** on the home page).
2. Click **Next: meter check**. ("The button is open until pressed": passes.)
3. Click **Next: meter check**. The gate "The button closes when pressed": the virtual meter reads **OL**, IGOR expects a beep, and the banner says "Caught before power: IGOR expected a beep."

**Voice:** "Before power, IGOR tells me where to put the probes and what the meter should say. I hold the button. It should beep. It reads open. Something is wired differently, and USB is still unplugged."

## Shot 7. The fix (1:35 to 1:50)

**Clicks:**
4. Click **Not what I expected**. IGOR shows "Likely cause 1 of 9, marked on the drawing": "The purple wire's lower end may be one row off. It belongs in row 23, in line with the button's top legs." The drawing marks "should be g23".
5. Click **Fix it**. The wire moves to g23.
6. Click **Re-test**. The meter beeps; the gate passes.

**Voice:** "IGOR walks through the likely causes and marks the wire on the drawing. One row off. Move it, test again: beep."

## Shot 8. "It's alive!" (1:50 to 2:00)

**Clicks:**
7. Click **Next: power**, then **Run it**. The screen says **It's alive!** and the LED blinks.
8. Click and hold **Hold the button**: the LED stays lit.

**Voice:** "Only now does it let me plug in. It's alive."

That is the full 30-second demo: 7 taps from the last wire to "It's alive!".[^3]

## Shot 8b. The same on the real desk [HW] (2:00 to 2:25)

**Screen:** camera over Arun's desk: two breadboards, the ESP32 DevKit V1 across them, a multimeter, the laptop with IGOR open in **I have the parts** mode.

**Takes:**
1. [HW] Arun places the purple wire one row off (lower end in row 24), as in shot 6.
2. [HW] Meter on continuity, red probe on the D27 pin, black on GND, button held: the meter stays silent. Laptop shows the same gate.
3. [HW] Arun moves the wire to row 23 and probes again: beep.
4. [HW] Arun plugs in USB. The LED blinks; holding the button keeps it lit.

**Voice:** "Same build on my desk. Same mistake, same silence on the meter, same fix."

`[CHECK: before filming, check the layout on your real breadboards: the DevKit mount (left header in column j of the left board, right header in column a of the right board) and every hole in the guide are unverified (hand checks breadboard-mount and breadboard-grid in data/boards/esp32-devkit-v1-30pin.json).]`
`[CHECK: what makes the real LED blink. The "It's alive!" screen says "once the blink sketch is running". Decide whether that is a plain blink sketch uploaded by you, or IGOR firmware in run mode, and say which in the voice-over.]`

## Shot 9. Board link (optional) [HW] (2:25 to 2:35)

**Clicks:** open https://igor-arun-rahuls-projects.vercel.app/connect in Chrome or Edge, **Connect a board**, pick the port, then **Read the board's status**. Optionally **Install IGOR on my board**, then **Yes, replace the program on my board**.

**Voice:** "IGOR can also install its own firmware on the board from the browser and talk to it over USB."

`[CHECK: only include this shot if it works on your board. The log says neither the firmware nor the installer has run on a real board yet. If it fails, cut the shot; do not fake it.]`

## Shot 10. How Kiro built it (2:35 to 3:05, about 30 s)

**Screen and clicks:**
1. GitHub repo, open `.kiro/specs/rules-and-recipes/requirements.md`, scroll to "Requirement 13: Worst-case tolerance analysis [P4]". (3 s)
2. Open `.kiro/specs/rules-and-recipes/tasks.md`: the ticked task list. (3 s)
3. Open `docs/kiro-log.md` at "task 8.8": the counterexample with seed `-221525048`. Highlight: the buzzer that must stay off at power-up was moved to D14, a pin that pulses at boot. (8 s)
4. Title card with the numbers below. (10 s)
5. Close on the live site URL and the repo URL. (5 s)

**Voice:** "Kiro wrote every spec first: requirements, a design with correctness properties, a task list. Then it built the rules engine against property tests that run each rule hundreds of times. One found a real bug: a fix that moved a buzzer onto a pin that pulses at boot. Kiro fixed the code, not the test. When my Kiro credits ran low, Claude agents built the rest from Kiro's own task lists and from briefs, and the log says who built what. Kiro has not reviewed their code yet."

**Title card (exact numbers):**
- 6 specs written by Kiro: 101 requirements, 82 correctness properties.[^4]
- 8 real counterexamples found by Kiro's property tests in the rules engine.[^5]
- Blink + button: 46 wiring mistakes that change the circuit, 46 caught by a meter check before power, in the planner's model, not on a real board.[^6]
- Plant alarm: 95 of 95 caught before power, in the planner's model.[^6]
- 1 215 tests passing.[^7]

---

## What Arun must prepare

1. **AI chat recording** for shot 1 (see the `[CHECK]` in shot 1).
2. **Text to paste** in shot 2: the AI's answer, or the plan from `data/plans/examples/ultrasonic-no-divider.igor.json` in a code block.
3. **Screen recorder** at 1280 × 900 or larger, Chrome at 100 % zoom, no bookmarks bar, no other tabs. IGOR needs no login.
4. **Hardware for shot 8b:** ESP32 DevKit V1 (30-pin), two 830-point breadboards side by side, a red 5 mm LED, a 220 Ω resistor, a four-leg push button, jumper wires (black, purple), a multimeter with a continuity beep, a USB cable, a phone or camera on a stand above the desk, good light.
5. **Real-board checks before filming:** the breadboard mount and holes (shot 8b `[CHECK]`), and what makes the LED blink.
6. **Optional:** the board link (shot 9) tested once off camera.
7. **Repo tabs** open for shot 10: `requirements.md`, `tasks.md`, `docs/kiro-log.md` at task 8.8.
8. **Re-check the numbers** on the title card the day you film; the log and the test count change as work lands.

[^1]: HC-SR04 Echo level from `data/parts/hc-sr04.json` (unverified card); 3.6 V from `data/boards/esp32-devkit-v1-30pin.json` (`gpio_electrical.abs_max_v`). The live check says "can send up to 5.25 V to D19, which takes 3.6 V at most".
[^2]: Live result on the site, 2026-11-29: `MARGIN_TIGHT`, "0.757 mV of margin at the worst case" (also in `docs/kiro-log.md`, brief 002b entry).
[^3]: `docs/kiro-log.md`, "Virtual Bench and the 30-second judge path"; the tap sequence was re-run on the live site on 2026-11-29.
[^4]: `.kiro/specs/*/requirements.md` and `design.md`; table in `docs/submission/kiro-usage.md`, section 2.
[^5]: `docs/kiro-log.md`, spec 2 closing entry. One of the eight was a bug in the test oracle, not the code; do not say "8 bugs".
[^6]: `docs/kiro-log.md`, "spec planner, task groups 4 and 5". These come from the planner's fault enumeration on the example plans, built by a Claude agent from Kiro's planner spec, not by Kiro. The 30-second demo itself runs on a hand-written guide whose own bench model counts 33 faults that matter, all caught before power ("Virtual Bench" entry).
[^7]: `npm test` on 2026-11-29: 1 215 tests in 161 files.
