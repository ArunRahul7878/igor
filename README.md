# IGOR

You type one sentence, for example "a water level alarm with a buzzer and an LED". An AI writes a wiring plan for an ESP32 DevKit V1, and IGOR checks that plan with fixed electrical rules, fixes what it can and says what it fixed. You get printable step-by-step wiring sheets, a PDF, a short plan text a coding AI can read, and for supported plans an Arduino sketch.

Built for Kiroween 2026, Frankenstein category. Solo entry.

- Live site: https://igor-arun-rahuls-projects.vercel.app (serves the `main` branch)
- Demo video (2:53): https://youtu.be/hPr9Q-Zk7yg
- How Kiro was used, and who built what: [`docs/HOW_KIRO_WAS_USED.md`](docs/HOW_KIRO_WAS_USED.md)
- Devpost text: [`docs/DEVPOST_WRITEUP.md`](docs/DEVPOST_WRITEUP.md)
- Day-by-day build record: [`docs/kiro-log.md`](docs/kiro-log.md)

![One step page of the wiring sheets: numbered coloured wires, the checks before power, and what to see when it works](docs/img/sheet-step.png)

*Page 3 of 4 for the demo plan. IGOR added the 2.2 kΩ and 3.3 kΩ resistors; the plan as written had the sensor's 5 V Echo pin wired straight to pin D19.*

## Try it in one minute

1. Open the home page.
2. Press **See IGOR fix an AI's wiring mistake**. Nothing to type, no AI call. It opens the wiring sheets for an example plan that wires the 5 V Echo pin of an HC-SR04 distance sensor straight to a 3.3 V board pin. The example was written for this demo (`data/plans/examples/ultrasonic-no-divider.igor.json`); it is not a saved chat answer.
3. Read the strip above the sheets: "IGOR checked this plan · fixed 1 thing: added 2 resistors · 2 notes". Scroll through the four pages: overview, two step pages, wire list.
4. Press **Download PDF**, or **Copy for AI** to copy the plan text for a coding AI.

To see a plan that also has a sketch, open `/sheets/water-level-alarm` and press **Download the sketch**. The demo plan in step 2 has no sketch, because the sketch export does not cover the ultrasonic sensor yet.

To start from your own sentence, use the box **What do you want to build?** on the home page:

- With the hosted AI on, press **Make my plan**. A plan with no open problem goes straight to the wiring sheets.
- With it off, press **Copy the prompt for my AI**, paste the prompt into any AI chat, and paste the answer back under **I already have an AI's answer** (`/check`).

## What you get

| Output | What it is |
|---|---|
| Wiring sheets | A4 landscape pages at `/sheets/<example>` or `/sheets/plan`. One overview page, one page per step, one wire list page with tick boxes. |
| Each step page | The step's wires numbered and coloured, the rest faded. Three boxes: **WIRES IN THIS STEP**, **BEFORE YOU POWER** (meter checks while USB is unplugged, see below) and **CHECK IT WORKS**. |
| PDF | **Download PDF** builds the same pages in the browser. **Print / Save as PDF** uses the browser's print dialog. |
| Plan text | **Copy for AI** gives the checked plan as short text (7 to 12 lines for the 13 example plans): parts, pins, pins never to use, behaviour. It is also printed on the last sheet under **FOR YOUR CODING AI**. |
| Sketch | **Download the sketch** saves one `.ino` file for the Arduino IDE. Only for plans the export supports (see [Known limits](#known-limits)). |
| Put it on my board | On a sheets page, in Chrome or Edge on a computer, with IGOR's firmware on the board: stores the checked plan on the board over USB, checks that the board's pins are the sheets' pins, and runs it with no Arduino IDE. A live panel shows the readings and outputs; **Stop** releases every pin. It works for plans IGOR can draw as a breadboard build and turn into board settings: 10 of the 12 page examples (all but `servo-pot` and `loadcell-scale`, whose pin spacing nobody has measured). |
| Your own part | On `/parts`, describe a part IGOR does not know from photos of its printed pin labels. With the hosted AI on, choose 1 to 3 photos. With it off, copy the part prompt into any AI chat with your photos and paste the answer back. |

The meter checks before power are a design choice, not a check of every wire. They are the essential set the planner picks (`src/planner/faults/essential.ts`): enough checks to catch every wiring mistake that could damage a part or the board, and none that could be dropped without leaving such a mistake uncaught. A missing or loose signal or ground wire that cannot damage anything gets no meter check; it shows up at the **CHECK IT WORKS** step.

A rule that says "blink" or "beep" without times runs with IGOR's defaults on the board and in the sketch (blink 500 ms on, 500 ms off; beep 200 ms on, 800 ms off), and the sheets say which times.

Other pages, built earlier and still working: `/make` (start from the parts you have), `/bench/<example>` (wire the build on screen with a simulated meter), `/build/<example>` (wire-by-wire guide) and `/connect` (board link over Web Serial, with a simulator).

## How it works: four parts stitched into one

These four parts do not normally belong together. One guesses, one never guesses, one is a picture for a person, one is data for a machine. IGOR joins them with one plan file (`data/schemas/igor-plan.schema.json`) that all four read.

| # | Part | What it does | Where |
|---|---|---|---|
| 1 | A probabilistic AI | Writes the wiring plan from your sentence, as JSON in the IGOR plan format. It gets no trust: its answer goes through the same checks as any pasted plan. The same route can describe a part from photos. | Prompt: `src/connect/igor-prompt.ts`, `docs/igor-prompt.md`. Hosted route: `src/ai/`, `app/api/ai/` |
| 2 | A deterministic rule engine | Checks every wire against part cards and the board profile, at the worst case of resistor and supply tolerances. It has 67 problem codes, for example `LEVEL_5V_ON_3V3` (5 V into a 3.3 V pin), `LOAD_NEEDS_DRIVER` (more current than a pin can give), `STRAPPING_PIN`, `PIN_INPUT_ONLY`, `SERIES_RESISTOR_MISSING` and `SUPPLY_OVERVOLTAGE`. Where a safe fix exists it applies it and names it. It makes no AI call, and a test fails if a rule file imports anything outside the part loader (`src/rules/boundary.test.ts`). | `src/rules/`, `src/parts/`, `data/` |
| 3 | Printable bench sheets | Turns the checked plan into pages a person follows with jumper wires and a multimeter. | `src/sheets/`, `src/render/sheets/`, `app/sheets/` |
| 4 | Machine-readable outputs | The plan text, the Arduino sketch, an MCP server with 9 tools and a Kiro Power, so a coding agent can check a plan and keep its pin numbers equal to the plan's. | `src/bridge/sketch.ts`, `src/connect/`, `app/api/mcp/`, `power/breadboard-verified/` |

Part 2 is held in place by property-based tests: 124 files named `*.property.test.ts` in `tests/property/` (fast-check, a floor of 500 runs set in `tests/property/helpers/fc-config.ts`). The counterexamples they found are kept as 14 regression test files in `tests/fixtures/counterexamples/`. Of the 124 files, one (L6, link-carried part cards) is a test-only property added by a Claude agent on 4 December; it is not in a Kiro spec.

## Who built what

Kiro wrote all 11 specs. It built the first two, and on 2 and 3 December, with the hackathon credits, the `get_sheets` MCP tool, "Put it on my board" and the add-a-part kit; on 4 December it used the kit to add the 25th part card. When Kiro credits ran low on 29 November, other tools built the rest. The table says which.

| Area | Spec | Built by |
|---|---|---|
| Part loader, value codec, serializer (`src/parts`) | Kiro spec `parts-and-schemas` | Kiro |
| Rule engine, fixes, recipes (`src/rules`) and its property tests | Kiro spec `rules-and-recipes`. Claude drafted the first requirements; Kiro corrected them and wrote the design and tasks. | Kiro. Claude agents later changed some rules after a review (8 % of the lines there now). |
| Planner (`src/planner`) | Kiro spec `planner` | Claude agents, from Kiro's task list |
| Circuit solver and simulated meter (`src/lab`) | Kiro spec `virtual-lab` | Claude agents, from Kiro's task list |
| Board test firmware, serial bridge, sketch export (`firmware/`, `src/bridge`) | Kiro spec `firmware-and-bridge` | Claude agents. The blink and beep defaults (3 December) by Claude agents. |
| "Put it on my board" (`app/sheets/board-strip.tsx`, `src/bridge/run-plan.ts`, `board-session.ts`, `live-panel.ts`, `thresholds.ts`) | Kiro's amendment to `firmware-and-bridge` (requirement 27) | Kiro |
| MCP server, Kiro Power (`src/connect`, `power/`) | Kiro spec `connect` | Claude agents |
| `get_sheets` MCP tool and its links (`src/connect/plan-link.ts`, `/check#plan=`) | Kiro spec `mcp-sheets`, extended by Kiro on 3 December | Kiro. From the 3 December extension, Claude agents built the stdio library reload, `check:part-card` and the new hook command from Kiro's task list, and fixed three bugs in Kiro's link code found by the cloud gate. |
| Add-a-part kit: steering guide, save hook, Power skill, 3 cards, the `tilt-light` example | Kiro spec `add-a-part` | Kiro: 2 cards on 3 December, the TCRT5000 line sensor on 4 December (reviewed and merged by Claude agents). `tilt-light` registered as a page example by a Claude agent. |
| Plan links that carry a part card (`src/connect/parts-link.ts`, `app/check/link-parts.ts`, `npm run publish:parts`) | No Kiro spec. Asked for by the owner on 4 December, on top of Kiro's plan link from `mcp-sheets`. | Claude agents |
| Your own part from photos (`src/ownparts`) | Kiro spec `own-parts`. Three amendments written by Claude are labelled as such in the spec. | Antigravity (Gemini) |
| Wiring sheets (`src/sheets`, `src/render/sheets`) | No Kiro spec. Brief written by Claude. | Antigravity (Gemini). Sheet-text fixes, the sketch download and the "Board not in the list?" help by Claude agents. |
| Hosted AI route (`src/ai`, `app/api/ai`) | No Kiro spec. Brief written by Claude. | Antigravity (Gemini) |
| Pages, drawings, on-screen bench (`app/`, `src/render`, `src/compose`) | No Kiro spec was run for these. Kiro wrote `render-guide-print`; none of its tasks was started. | Claude agents, then Antigravity |
| Steering files, schemas, first part cards | Drafted with Claude before the first Kiro session | Claude drafts. Claude agents added 3 more cards on 29 November and 8 on 1 December; Kiro added 2 with the kit on 3 December and 1 on 4 December. |
| Decisions, testing on the bench, every hardware check | | Arun |

Measured on the final code on 4 December 2026 (commit `b9b9aec`), with the 1 December count in brackets:

- Commits: 288. Kiro 59, Claude agents 176, Antigravity 44, briefs and hand edits pushed by Arun 9 (224: 28, 143, 44, 9).
- Lines of code now in `src/`, `app/`, `firmware/`, `scripts/`, `tests/` and `power/` (git blame, generated files left out): Kiro 27 %, Claude agents 54 %, Antigravity 19 % (Kiro 26 %, Claude agents 54 %, Antigravity 20 %).
- Lines added from 2 to 4 December in those folders: Kiro 3,945, Claude agents 5,013, Antigravity none.
- Lines in `.kiro/specs/`: Kiro 96 % (95 %).

The method and the full account are in [`docs/HOW_KIRO_WAS_USED.md`](docs/HOW_KIRO_WAS_USED.md).

## Run it locally

Node.js 20.9 or newer.

```
npm ci
npm run dev            # http://localhost:3000
```

No environment variable is needed. Without one the hosted AI is off and the copy-the-prompt path is used.

Checks:

```
npm run validate:data  # every file in data/ against its JSON Schema
npm run typecheck      # TypeScript, strict
npm run lint
npm run test:fast      # 2,315 tests in 236 files, about 3 minutes
npm run test:property  # 410 tests in 127 files, about 35 minutes
npm run build
```

`npm test` runs `test:fast` and then `test:property`. Both counts are from runs on 4 December 2026 at commit 8c5feae, where every test passed. Times are rough.

Also:

- `npm run check:sketches` writes the sketch of every example plan and checks its C++ syntax with `g++` against small stub headers. It is not an ESP32 compile. Add `-- --out <folder>` to write the sketch folders for `arduino-cli`.
- `npm run mcp:stdio` starts the MCP server on stdio.
- `npm run firmware:test` runs the board test firmware's core against a fake board. It needs `g++` and the ArduinoJson 7 headers.

## Hosted AI

IGOR works completely offline in the browser by default: nothing leaves your browser, and you copy a prompt into your own AI chat. Optionally, a deployment can enable a server-side route (`POST /api/ai`) for two jobs only:

1. **Plan from one sentence** on the home page and on `/check` ("Make my plan"): sends your project sentence (and up to 8 saved own parts, re-checked on the server) with the IGOR prompt built on the server, then runs the answer through IGOR's normal plan reader and electrical rules.
2. **Part description from photos** on `/parts` and from unknown-part blockers on `/check` ("Take or choose photos"): shrinks 1 to 3 photos in the browser to at most 1,600 px on the long side and about 1 MB as JPEG, sends them with IGOR's part prompt, and feeds the answer through the normal sketch reader, checker, preview, and Save flow.

There is no chat, no streaming, no sign-in, and nothing is stored on the server. The route never accepts a prompt from the client, and the copy-prompt path always stays available as the fallback.

Environment variables (see `.env.example`; keys and model ids are set in the deployment environment and never committed):

| Name | Meaning |
|---|---|
| `AI_ENABLED` | Set to `1` to turn hosted AI on. Anything else leaves it off. |
| `AI_PROVIDER` | `gemini` or `anthropic` (tried first; falls back to the other if configured). |
| `GEMINI_API_KEY`, `AI_GEMINI_MODEL` | Gemini REST API key and model id. |
| `AI_GEMINI_THINKING` | Optional Gemini thinking control (unset uses the API default). A level (`minimal`, `low`, `medium`, `high`) sends `thinkingConfig.thinkingLevel`; a non-negative integer (`0`, `512`, `1024`, …) sends `thinkingConfig.thinkingBudget`. Sent for both plan and part jobs only when set. |
| `ANTHROPIC_API_KEY`, `AI_ANTHROPIC_MODEL` | Anthropic REST API key and model id. |
| `AI_PLAN_MAX_TOKENS` | Output token cap for a plan (default `6000`). |
| `AI_PART_MAX_TOKENS` | Output token cap for a part description (default `3000`). |
| `AI_TIMEOUT_MS` | Per-provider timeout in milliseconds (default `75000`). |
| `AI_LIMIT_PER_HOUR` | Per-address hourly limit in production (default `10`). |
| `AI_DAILY_CAP` | Global daily limit in production (default `300`). Limits and `Origin` checks apply when `VERCEL_ENV=production`; preview and local runs are unlimited. |

**How to turn it off:** unset `AI_ENABLED` or set it to anything other than `1`. The `/api/ai` route answers `{ "ok": false, "reason": "off" }`, the hosted AI buttons and photo chooser are hidden, and IGOR runs strictly in the browser.

## Use IGOR from Kiro or another AI agent

The MCP server gives an agent the same rule engine the website uses. It needs no key and no login.

- HTTP: `POST /api/mcp` (Streamable HTTP, stateless).
- Stdio: `npm run mcp:stdio`. The `igor` entry in `.kiro/settings/mcp.json` runs this for Kiro.
- Tools (9): `check_plan`, `apply_fixes`, `find_part`, `get_part`, `get_board`, `validate_part_card`, `create_build`, `pin_sync_check`, `get_sheets` (the checked wiring sheets, plan text and sketch as text and JSON). Every plan that gets sheets also gets a link: `/check#plan=...` with the plan packed into the link, or `/sheets/<id>` for an example. Over stdio the result also has `local_url`, the same path on `http://localhost:3000`, for a part that exists only in your folder.
- A part the public site does not have yet: the plan link also carries its card (`&parts=`, ids in `sheets.carried_parts`). Built by a Claude agent on 4 December, at the owner's request and outside any Kiro spec, extending Kiro's plan link. On the site, the unknown part's box says "This link brings a card for it. The card was made outside IGOR and is not hand-checked. IGOR will treat it as your own part." and offers "Use the card from this link"; one click adds it to My parts through the same checks as "Add this part". Unused pins keep their printed place and can never be wired; other pin kinds an own part cannot have, and every hazard case, are refused. A carried card never becomes a library part and never replaces one. Limit: a carried card is cut down to what an own part can hold, so its sheets can differ from the local link's. Which cards the public site has is `data/published-parts.json`; a maintainer runs `npm run publish:parts` when a card is merged. Details: [`docs/connect.md`](docs/connect.md).
- New part cards on stdio: the server notices an added, changed or removed file under `data/parts/` before the next call and loads the library again, so a new card is found with no restart. The hosted server does not reload.
- Checking a new card: `npm run check:part-card` runs the data check, the card tests, the card property tests and the sketch check in one command. The add-a-part save hook runs the same command.
- Kiro Power: `power/breadboard-verified/` (plugin file, MCP entry, two skills, one hook to copy into `.kiro/hooks/`).

Details and client settings: [`docs/connect.md`](docs/connect.md).

## Notes from the first real build

From the owner's tests on 2 and 3 December 2026 (see "Known limits" for what was and was not tested).

- **Board not in the port list.** The board may not appear in the browser's port list until its USB-serial driver is installed. Windows usually needs it; Mac and Linux usually do not. To tell which chip on Windows, open Device Manager: an entry with a yellow mark named "CP2102 USB to UART Bridge Controller" means a CP210x chip; "USB2.0-Serial" or "USB Serial" means a CH340 chip. CP210x: install the [Silicon Labs CP210x driver](https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers). CH340: install the CH341SER driver from WCH (wch-ic.com). After installing, unplug the board, plug it in again and press the button again. The sheets page and `/connect` show the same help when the port list is closed with no port chosen, and under "Board not in the list?".

- **Blank Serial Monitor.** After an upload the Serial Monitor can stay blank. Press the EN button on the board once and the lines start.
- **Blue or white LED too dim.** The sheets ask for 220 Ω in series with an LED. On a 3.3 V pin that can leave a blue or white LED very dim; in the test a blue LED needed 47 Ω. Use 47 to 100 Ω for a blue or white LED only. Keep 220 Ω for red, yellow and green: 47 Ω on a red LED draws about 30 mA, more than a board pin should supply. IGOR does not yet pick the resistor by LED colour.
- **No push button.** Touch a jumper from the button's board pin to GND. It does the same job as pressing the button.

## Known limits

- **Hardware test: two plans, one board.** As reported by the owner. Two plans have run on a real board through "Put it on my board": LED and button on 2 and 3 December, and water level sensor with an LED on 3 December. On 2 December 2026 he wired the LED and button plan from the sheets on a real ESP32 DevKit V1, compiled the downloaded sketch in Arduino IDE and uploaded it. The Serial Monitor showed `SW1.pressed=1 LED1=on` and the LED lit; a jumper touched to GND stood in for the button. IGOR's firmware was installed from the browser (`/connect`) on that board and answered with its version (igor 0.2.0, protocol 1.1); its blink and read-button tests worked. The same plan then ran with "Put it on my board" on the first try. On 3 December it ran again with "Put it on my board" from a second computer, after the CP210x USB driver was installed. Also on 3 December, from that computer, the water level sensor plan ran with "Put it on my board": the sensor's signal on D32, a red LED with a 220 Ω resistor on D26, and one rule, LED on when the sensor's raw reading is above 400 mV; the owner reported "this worked". Not reported on real hardware: the sensor's dry and wet millivolt values, the live number editor, Stop and then a power cycle (the board starting the stored plan by itself), and a link drop.
- **Sketch compile.** The sketches of the five example plans that have one, and of one own-part plan, compile for the board `esp32:esp32:esp32doit-devkit-v1` with `arduino-cli` and ESP32 core 4.0.0. That check was run by hand on 1 December 2026; the `tilt-light` sketch was compiled the same way in a review on 3 December. It is not part of the test suite. The app does not compile anything, and the sketch file says so.
- **Sketch coverage.** The export writes code for parts that are switched or read through one digital or analog pin: in the examples, a button, LEDs, a buzzer module, a tilt switch, and the motion, light, soil and water level sensors. It writes no sketch for a plan that uses the ultrasonic sensor's distance, a display, a servo, the load cell, or a BME280 or MPU-6050 reading. Of the 13 example plans, 6 get a sketch. For the rest, the sheets point to the plan text for a coding AI.
- **Board test firmware.** The firmware in `firmware/` ran on a real ESP32 on 2 and 3 December 2026 for the LED and button plan and, on 3 December, the water level sensor plan (above). Its step-by-step wiring tests have not run on a real board and are not offered on the sheets page; they run against a simulated board: native tests with a fake hardware layer, and a simulator written in TypeScript.
- **Part data is unverified.** All 25 part cards and the board profile are drafts written by AI from datasheets and vendor pages (`trust.level: "imported"`, `verified: false`). The cards list 178 hand checks for a person with a meter; none is done. The board profile lists 19; one is done. The rules treat every card as unverified.
- **PIR motion sensor.** IGOR treats the HC-SR501 output as able to reach 5 V until someone measures it, so it adds a 2.2 kΩ and 3.3 kΩ divider. If the output is really 3.3 V, the divider leaves about 2.0 V at the board pin. The board is only sure to read a high above 2.475 V, so the motion alarm may miss the signal. This is an open hand check on the card.
- **Relay module.** A plan with the 5 V low-trigger relay module is buildable but carries the warning `LEVEL_TOO_LOW`: a 3.3 V pin may not switch that relay off. IGOR has no level-shifter part to offer as a fix. IGOR does not check what is wired to the relay's screw terminals and does not guide mains wiring.
- **One board.** ESP32 DevKit V1, 30 pins. Other boards need a board profile.
- **Kiro side, partly confirmed.** On 4 December, after a matcher fix, two of the five hooks were seen firing in a running Kiro when its agent saved a part card. The other three have not been seen firing, and the Power has not been recorded as installed in a running Kiro. See `docs/HOW_KIRO_WAS_USED.md`, section 3.
- **Specs not finished.** `render-guide-print`: no task started. `virtual-lab`: 13 sub-tasks open. `firmware-and-bridge`: 6 sub-tasks open, including the per-step tests. `wiring-sheets`: 1 of 19 sub-tasks done; its property tests are not written. `tests/e2e/` holds no test.
- **A fix can be lost when two fixes touch one wire.** If one fix removes a connection and another moves the same connection in the same pass, the move is lost but is still listed among the fixes. It was seen only on a nonsense plan and is not fixed (`docs/HOW_KIRO_WAS_USED.md`, "Still open").
- **`check_plan` and `get_sheets` disagree on a bare active buzzer.** `check_plan` says not buildable (`LOAD_NEEDS_DRIVER`, no fix); `get_sheets` builds the same plan by switching to the buzzer module. Recorded on 3 December, not changed.
- **A second plan link on `/check` needs a reload.** Opening another `#plan=` link while already on `/check` does not load it until the page is reloaded.
- **A supply above 12 V is stopped by the plan-format check, not by IGOR's refusal.** A pasted plan with `power.external_v` above 12 fails the plan schema (`must be <= 12`; `/check` shows it as "should be <= 12"), so the person sees a format error instead of IGOR's own sentence refusing anything above 12 V.
- **Three example plans have no breadboard guide.** `loadcell-scale`, `servo-pot` and `servo-pot-vin` use parts whose pin spacing nobody has measured. They still get wiring sheets, which use jumper wires and do not need hole positions.

## Repo map

| Path | What |
|---|---|
| `.kiro/specs/` | 11 Kiro specs: `parts-and-schemas`, `rules-and-recipes`, `planner`, `render-guide-print`, `virtual-lab`, `firmware-and-bridge`, `connect`, `own-parts`, `mcp-sheets`, `add-a-part`, `wiring-sheets` |
| `.kiro/steering/` | 9 steering files: product, tech, structure, electrical safety, parts library, firmware protocol, testing, workflow, add a part |
| `.kiro/hooks/`, `.kiro/settings/mcp.json` | 5 hooks; 3 MCP servers for Kiro (Context7, Playwright, IGOR's own) |
| `power/breadboard-verified/` | The Kiro Power |
| `app/` | Pages and the two API routes |
| `src/parts`, `src/rules` | Part data loading; the rule engine |
| `src/planner`, `src/lab` | Breadboard planner; circuit solver and simulated meter |
| `src/sheets`, `src/render` | Wiring sheets model and layout; drawings and view models |
| `src/ownparts`, `src/ai`, `src/compose` | Your own parts; hosted AI adapter; plans from the parts you have |
| `src/bridge`, `firmware/` | Serial protocol, simulator, sketch export; board test firmware (PlatformIO) |
| `src/connect` | MCP tools and the IGOR prompt generator |
| `data/` | Schemas, 1 board profile, 25 part cards, 2 recipes, 13 example plans (12 with a page) |
| `docs/` | Prompts, protocol contract, briefs, the build log, submission write-ups |
| `tests/` | Property, contract, component and hook tests; counterexample fixtures |

## Licence

MIT. See [LICENSE](LICENSE).

Third-party code: esptool-js (Apache-2.0), loaded on `/connect` only when you install the firmware; ArduinoJson (MIT) in the firmware. **TO CONFIRM:** the licence notice for the Arduino-ESP32 core and ESP-IDF bootloader images in `public/firmware/`. Part cards link to manufacturer datasheets; no datasheet content is copied into the repo.
