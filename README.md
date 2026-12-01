# IGOR

IGOR checks a wiring plan that an AI chat wrote for an ESP32 project, fixes what would damage the board, and then walks you through the build one wire at a time. Before anything is powered, it has you test the circuit with a multimeter, so a wire one row off is caught while USB is still unplugged.

- **30-second demo (no login, no hardware):** https://igor-arun-rahuls-projects.vercel.app/build/preview?demo=judge
- Home, with "Bring your own plan": https://igor-arun-rahuls-projects.vercel.app
- Full guided build (Blink + button): https://igor-arun-rahuls-projects.vercel.app/build/preview
- Plan checker: https://igor-arun-rahuls-projects.vercel.app/check
- Board link (Web Serial, Chrome or Edge on a computer): https://igor-arun-rahuls-projects.vercel.app/connect

Built for Kiroween 2026, Frankenstein category. Rules decide; the AI only reads and talks. IGOR itself makes no AI call.

![The meter check catches a wire one row off before power](docs/img/meter-catch.png)

## The problem

People now plan electronics projects by asking an AI chat. The answers look confident and are often wrong in ways a beginner cannot see: a 5 V sensor output wired straight into a 3.3 V pin, an LED with no resistor, a button on a pin that has no pull-up. On a breadboard, one more mistake is easy: the wire goes in the right column but one row off. The first sign of any of these is usually a dead board.

## How it works

1. **Paste a plan.** Copy the IGOR prompt into any AI chat, describe your project, and paste the answer back. IGOR finds the plan in it.
2. **Rules check.** Every pin is checked against part data and the board profile: voltage levels, currents, boot pins, input-only pins, pull-ups, worst case across resistor and supply tolerances. You get one line ("IGOR found 1 mistake that could damage your board or stop it working, and fixed it") and the details behind a fold.
3. **Guided build, one wire at a time.** A drawing of two breadboards with the DevKit across them shows the next wire, from which hole to which hole, with USB unplugged.
4. **Meter gates before power.** After each stage IGOR tells you where to put the red and black probes and what the meter should read. A wrong reading walks you through the likely causes, marks the suspect wire on the drawing, and does not let you plug in until the checks pass.
5. **Board self-test or Virtual Lab.** With hardware, IGOR firmware on the ESP32 is meant to answer over Web Serial and test its own wiring (written and tested against a fake board, not yet run on a real one).  Without hardware, a virtual bench gives you a meter, lets you inject a realistic fault, and reads it the way a real meter would.

| Check a pasted plan | Guided build ends at "It's alive!" |
|---|---|
| ![One-line verdict on a pasted plan](docs/img/verdict.png) | ![It's alive](docs/img/alive.png) |

## What is real today, and what is not yet

Real and running on the live site:

- **Rules check** (`src/rules`) on any pasted plan, with fixes and "Revision A". Nine example plans in `data/plans/examples/`, eight of them on `/check`.
- **One guided build: Blink + button.** It is the only plan with a step-by-step guide today. Its guide is a hand-written fixture (`src/render/fixtures/blink-button-guide.ts`) whose pins, resistor and gates come from the real rules check; the planner that will generate guides for any plan is partly built (see below). The meter readings it expects are calculated, not measured on a real build. Other plans get the check and a link to this demo.
- **Virtual bench** on that build: meter, probes you can move, "Inject a fault", likely-cause walk-through, and the 30-second judge path (7 taps from the last wire to "It's alive!").
- **Board link page** (`/connect`): Web Serial connection, a firmware simulator, and "Install IGOR on my board" (esptool-js, with SHA-256 and read-back checks).

Not yet, stated plainly:

- **No part card is verified.** All 14 part cards and the board profile are `trust.level: "imported"`, `verified: false`: drafted from datasheets by AI, with 95 hand checks on the part cards still open for Arun to do with a meter and a vernier.[^cards] The board profile has one hand check done (USB chip read as CP2102). The rules treat every card as unverified, which means more gates, not fewer.
- **Nothing has run on a real board.** The IGOR firmware (`firmware/`) builds for the ESP32 and passes its native tests against a fake board, and the flasher is tested against a fake loader, but neither has been run against real hardware.[^fw] The breadboard hole positions in the guide are also unchecked on a real pair of breadboards.
- **Planner:** task groups 1 to 5 of 7 are ticked in `.kiro/specs/planner/tasks.md` (pins, layout, stages, gate placement, fault coverage); groups 6 and 7 are not. `planBuild`, which turns any checked plan into a guide, is group 6 and does not exist, so there are no `/build/<plan>` pages: `/build/preview` (the hand-written Blink + button fixture) is the only build page.[^planner]
- **Virtual Lab spec:** circuit model, DC solver and meter are in (`src/lab`); fault injection from planner guides, simulated devices and the `/lab` route are not.[^lab]
- **Drawing and print spec** (`render-guide-print`): written by Kiro, no task started. There is no printable wiring pack yet.
- **Specified by Kiro, not yet built:** IGOR's own MCP server and the Kiro Power (spec `connect`, `.kiro/specs/connect/`; no task ticked). **Not started:** the AI routes and identification trees (specs 7 and 9 in `.kiro/steering/structure.md`).

[^cards]: Counted from `trust.hand_checks` in `data/parts/*.json` on 2026-11-29: 14 cards, 95 checks, none done.
[^fw]: `docs/kiro-log.md`, entries "IGOR firmware for the ESP32 DevKit V1" and "board link, phase 2".
[^planner]: `.kiro/specs/planner/tasks.md`, groups 6 and 7 unticked.
[^lab]: `.kiro/specs/virtual-lab/tasks.md`; group 2 done, groups 3 and 4 partly done, groups 1 and 5 to 8 open.

## The property tests

The fourteen properties come from `.kiro/steering/testing.md`. Each is a fast-check property with at least 500 runs and an oracle written separately from the code under test.

| # | Guarantees | Where | Status |
|---|---|---|---|
| P1 | No breadboard strip ever holds two different nets. | `tests/property/p01-strip-single-net.property.test.ts` | Implemented on the planner's layout and wires; rerun on `planBuild` output when it exists |
| P2 | Replaying the steps reproduces the planned netlist exactly. | planner task 6.6 | Not yet |
| P3 | The rules check never passes a short, 5 V on a 3.3 V-only pin, or a current over a limit. | `p03a-shorts`, `p03b-overvoltage`, `p03c-currents` | Implemented |
| P4 | Across all tolerance corners, no pin exceeds its absolute maximum, and no offered fix breaks a limit. | `p04-worst-case`, `p04-fix-safety` | Implemented |
| P5 | No power-on gate comes before the continuity gates. | `p05-gate-phases` (rules), `p05-gate-order-power-after-continuity` (planner) | Implemented |
| P6 | Every single fault that could damage a part is caught by a gate before power-on. | `p06-gate-coverage-guide` (planner) | Planner half implemented; Virtual Lab half not yet |
| P7 | The DC solver satisfies Kirchhoff's current law on random resistor networks. | `p07-kirchhoff` | Implemented |
| P8 | Strapping, input-only and flash pins never get the wrong role; no ADC2 with Wi-Fi on. | `p08-pin-legality` (rules), `p08-pin-assignment-legality` (planner) | Implemented |
| P9 | Each gate's expected reading is fixed by the circuit as built at that step. | `p09-reading-determined` (planner) | Planner half implemented; solver half not yet |
| P10 | A plan comes back unchanged after save, load, save. | `p10-plan-round-trip` | Implemented |
| P11 | Every card passes its schema and survives save and reload unchanged. | `p11-card-round-trip` | Implemented |
| P12 | An unverified card never gets fewer gates than the same part would as verified. | `p12-imported-gates` (rules) | Rules half implemented; guide half in planner task 6.6 |
| P13 | A pasted plan and the same plan in IGOR format give the identical netlist. | AI spec (not written) | Not yet |
| P14 | Pins in the firmware config always match the plan. | `bridge-pin-sync` (against the simulator), `tests/contract/firmware-pins-sync.test.ts` | Bridge half implemented; not run on a real board |

All files above are in `tests/property/` unless a path is given. Ten shrunk counterexamples found by these properties are kept as regression tests in `tests/fixtures/counterexamples/` and written up in `docs/kiro-log.md`.

## How this was built

- **Kiro wrote every spec** in `.kiro/specs/` (requirements in EARS form, Analyze Requirements, design with correctness properties, task lists), and **fully implemented specs 1 and 2** (`parts-and-schemas`, `rules-and-recipes`): the part loader, schemas, value codec, the whole rules engine, and their property tests. Kiro's property tests found eight real counterexamples in spec 2 (seven bugs in the code, one in a test oracle), each fixed without weakening the property.
- The first draft of the spec 2 requirements, the steering files, schemas and part data were drafted with Claude before the first Kiro session. Kiro analysed and corrected the spec 2 draft and owns it.
- **When Kiro credits ran low, Claude agents implemented later specs from Kiro's task lists** (planner groups 1 to 5, Virtual Lab groups 2 to 4 in part) and built the pages, the virtual bench, the board link and the firmware from written briefs. Every one of those is logged as "Built by a Claude ... agent (not Kiro)".
- **A Claude Fable director session** wrote the briefs in `docs/briefs/`, assigned the agents and reviewed each result on a clean clone. The agents that wrote code were Claude Sonnet and Claude Opus. Nine early commits carry a `Co-Authored-By: Claude Fable 5.2` trailer that names the director session, not the model that wrote the code; the log's "Correction: commit attribution" lists them. While Arun was away, Claude sessions also operated Kiro's window (pasting briefs, answering Analyze Requirements with the stricter option, approving commands).
- **Arun** decides, approves spending, and does every hardware and hand check.
- **Kiro has not yet reviewed any Claude-built code.** Two bugs that a Claude-built solver's property test found in Kiro's naive meter are pinned in `tests/fixtures/counterexamples/` and are planned for a Kiro bug-fix spec once more credits arrive.
- **Hooks and MCP.** Kiro created two hooks (validate data on save, run tests on save) in the bootstrap. They fired only during the bootstrap and the start of spec 1, then were moved aside (`.kiro/hooks-paused/` on Arun's laptop); none was active for spec 2 or later. The `connect` spec (specified by Kiro, not yet built) restores them in Kiro's current format. Context7 and Playwright are configured in `.kiro/settings/mcp.json` and showed as connected; use not confirmed (Kiro's own log entry for the `connect` design says it used Context7).

The full record, including what went wrong, is [`docs/kiro-log.md`](docs/kiro-log.md). The Kiro write-up is [`docs/submission/kiro-usage.md`](docs/submission/kiro-usage.md).

## Run it locally

Node.js 20.9 or newer.

```
npm ci
npm run dev            # http://localhost:3000
```

The gate every change must pass:

```
npm run validate:data  # every file in data/ against its JSON Schema
npm run typecheck      # TypeScript, strict
npm run lint
npm test               # Vitest: unit, property, contract and component tests
npm run build
```

Also: `npm run test:property` (property suite only), `npm run firmware:test` (firmware core against a fake board, needs g++), `npm run firmware:build` (ESP32 image, needs PlatformIO).

## Hosted AI

IGOR works completely offline in the browser by default: nothing leaves your browser, and you copy a prompt into your own AI chat. Optionally, a deployment can enable a server-side route (`POST /api/ai`) for two jobs only:

1. **Plan from one sentence** on `/check` ("Make my plan"): sends your project sentence (and up to 8 saved own parts, re-checked on the server) with the IGOR prompt built on the server, then runs the answer through IGOR's normal plan reader and electrical rules.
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

## Repo map

| Path | What |
|---|---|
| `.kiro/steering/` | Product, tech, structure, electrical safety, parts library, firmware protocol, testing, workflow |
| `.kiro/specs/` | Six Kiro specs: `parts-and-schemas`, `rules-and-recipes`, `planner`, `render-guide-print`, `virtual-lab`, `connect` |
| `.kiro/hooks/`, `.kiro/settings/mcp.json` | The two bootstrap hooks (old format, not active since early 28 Nov); Context7 and Playwright MCP servers (configured and connected; use not confirmed) |
| `app/` | Pages only: `/`, `/check`, `/build/preview`, `/connect` |
| `src/parts` | Load and validate cards and board profiles; find parts and pins |
| `src/rules` | Rules check, worst case, fixes, recipes, gate requirements |
| `src/planner` | Pins, breadboard layout, stages, gate placement, fault coverage |
| `src/lab` | Circuit model, DC solver, virtual meter, bench faults |
| `src/render` | Breadboard drawing, guide fixture, view models for the pages |
| `src/bridge` | Firmware protocol client, Web Serial, simulator, flasher |
| `firmware/` | IGOR firmware for the ESP32 DevKit V1 (PlatformIO) |
| `data/` | Schemas, board profile, part cards, recipes, example plans |
| `docs/` | IGOR prompt, firmware protocol contract, briefs, Kiro log, submission write-ups |
| `tests/` | Property, contract, component tests and counterexample fixtures |

## Licence

MIT. See [LICENSE](LICENSE).

Third-party code: esptool-js (Apache-2.0), loaded on `/connect` only when you install the firmware; ArduinoJson (MIT) in the firmware. [CHECK: licence notice for the Arduino-ESP32 core and ESP-IDF bootloader images in `public/firmware/`.] Part cards link to manufacturer datasheets; no datasheet content is copied into the repo.
