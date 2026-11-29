# Brief 005 — spec 5: the Virtual Lab and the judge path (`virtual-lab`) — brownfield

Written by Claude (director) for Kiro. Kiro writes the spec and stops. Claude agents implement from `tasks.md`. Arun approves.

**The judge path is the demo, and it must always work.** Open the site with no login, choose **Try Plant alarm**, then **Inject a fault**. A meter check fails, the person follows the fix, and the build ends at **"It's alive!"**. It needs no hardware, no AI call and no network, and it works on a phone. Every screen leads with the breadboard drawing, and text is one sentence.

## Read first

- Steering (`product.md`, `structure.md`, `tech.md`, `electrical-safety.md`, `testing.md`).
- `.kiro/specs/planner/*` and `src/planner/index.ts` as it lands. The planner's `BuildGuide` and breadboard model are the source of truth: the stages, the gates with `expect`, `fault_signature` and `omitted_gates` (`NEEDS_SOLVER`), and the per-stage `Fault` enumeration of requirement 10.1.
- `.kiro/specs/render-guide-print/` (brief 004) and `src/rules/gates/evaluate.ts`, the rules' naive meter.

## What exists (built by Claude agents; document it, fix its shape, don't rebuild it)

- `src/lab/breadboard.ts` holds the hole and strip topology. It is shared with the drawing and is due to move into `src/planner`.
- `src/lab/connectivity.ts` is a **stand-in** for the solver: union-find joins, one series chain of resistors (value from the plan, tolerance from the card), or OL. An LED reads open, and parallel paths read `unknown`.
- `src/lab/faults.ts` is the lab's own single-fault model: a wire end or leg moved by one hole, a missing wire, a reversed polarised part. Its "row" is the planner's "column".
- `src/render/virtual-bench.ts` reads gates on the drawn circuit, applies a fault truthfully to the drawing, matches a fault to its likely cause, and provides `judgeCoach`.
- `app/build/preview/*` has the "No hardware: virtual bench" toggle, a live meter, tap-a-hole probes, **Inject a fault**, and `?demo=judge` (Blink + button only, with the fault named in the fixture's `judgeDemo`).
- Tests: `src/lab/connectivity.test.ts`, `src/lab/faults.test.ts`, `src/render/virtual-bench.test.ts`, `tests/component/judge-path.test.tsx`.

## What to specify

1. **Routes.** `app/lab` takes `?build=<example id|local>&step=<n>&fault=<fault id>&demo=judge`. The fragment `#plan=` carries a pasted plan, as in spec 4.
   - `/build/preview?demo=judge` redirects to `/lab?build=blink-button&demo=judge`.
   - The home page's **Try Plant alarm** opens `/lab?build=plant-alarm&demo=judge`.
   - All state lives in the URL. An unknown fault id or step is ignored and never throws.
2. **Circuit at a step.** `circuitAt(guide, library, profile, stepIndex, fault)` builds nodes from the planner's strips, plus these elements:
   - ideal wires;
   - resistors (value from the plan, tolerance from the card);
   - switches, closed while the gate's `user_action` holds them;
   - diodes and LEDs, piecewise-linear, with forward voltage from the card;
   - board sources (rails, GPIO levels, internal pulls), all from the board profile;
   - **the board's own internal paths**: header pins that share `provides`, the 3V3 regulator, the VIN diode, and the GPIO protection diodes as the meter sees them, unpowered.

   The board profile has no field for the internal paths today. Specify an additive optional field (`origin: "ai-draft"`, with hand checks). While that field is `null`, a probe that depends on a missing path reads `unknown` and never passes. A `null` value on a card makes the model say so; it never invents a number.
3. **The real DC solver** replaces the stand-in. `solveDC(circuit)` uses modified nodal analysis with Gaussian elimination and no new dependency. Piecewise-linear parts iterate to a consistent state, with a fixed iteration limit. A singular matrix or a run that does not converge returns a reason, never throws, and never returns a reading.
   - `measure(circuit, red, black, mode)` covers `continuity`, `resistance`, `dc-voltage` and **`diode`** (the meter's test current gives the forward drop, or OL).
   - It handles parallel resistor paths and sources.
   - Every reading carries `simulated: true`.
   - `connectivity.ts` remains as the oracle for "same net" and is not deleted. Its tests keep passing.
4. **Faults from the planner, for any guide.** `injectableFaults(guide, stepIndex)` reads the planner's enumeration (requirement 10.1: wire removed, an end one column off, an end across the gap, swapped wire ends, a part rotated 180°, the 3V3/VIN feeders swapped). It is not `src/lab/faults.ts`.
   - The `BuildGuide` carries only fault ids and sentences. If `src/planner/index.ts` does not export `enumerateFaults` and the `Fault` shape, list that as a planner gap. Task 1 then adds the export, additive only.
   - `applyFault(circuit, fault)` changes a copy of the circuit only. The lab's own `faults.ts` keeps its tests and becomes the extra "leg moved" kinds, which the planner lacks.
   - The judge-demo fault is the first fault, in planner rank order, that an unpowered gate of the last module stage catches. No fixture names it.
5. **Simulated devices from card data.**
   - `simulateSelfTest(guide, ref, circuit)` returns a value inside the card's `checks.self_test.pass` only when the solver shows that part's supply and signal pins correctly wired. Otherwise it returns the matching `if_fail` case.
   - `simulateRun(guide, circuit)` gives the run state for "It's alive!":
     - the LED is lit when the solver puts current through it;
     - the buzzer sounds when its trigger level is met (the plant alarm's buzzer is active-low);
     - the soil sensor's AOUT comes from the card's range;
     - a button press changes the circuit and is solved again.

   The run state replaces the fixture's hand-typed `alive`. Every simulated value shows **Simulated** on screen.
6. **The judge path for two builds.** Blink + button (as today), and plant alarm, which has an LED, a resistor, a button, an active buzzer and a capacitive soil sensor. Both use the same screens: the drawing with the fault drawn on it, a failing meter reading, the suspect marked, "Unplug USB." then the fix, the gate passes, plug in, the simulated self-test, and "It's alive!".

## Module shape

`src/lab` is pure: no DOM, no clock, no `Math.random`, no `fetch`. It imports the public APIs of `src/parts`, `src/rules` and `src/planner`. It must not import `src/rules/gates/evaluate.ts` internals for its solver. The UI glue stays in `src/render/virtual-bench.ts`, and `app/lab` only wires module calls. The existing import from `src/render` into `src/lab` sits outside the diagram in `structure.md`. Record it in `design.md` for Arun to approve. Do not edit steering.

## Properties this spec owns

- **P7 Kirchhoff's current law:** on random resistor networks (`arbResistorNetwork()` in `tests/property/arbitraries/`) with one or more ideal sources, the currents into every node sum to zero within a stated tolerance. Oracle: branch currents from the solved voltages by Ohm's law, written apart from the solver. File: `tests/property/p07-kirchhoff.property.test.ts`.
- **P9, solver form:** for every planner guide and every gate with an `expect`, the solver's reading on the correct as-built circuit at that gate's step lies inside the expected interval, or equals the expected state. This extends the planner's naive-meter P9 and does not replace it. File: `tests/property/p09-gate-readings-solver.property.test.ts`.
- **P6, lab half:** for every damaging fault in the planner's enumeration, at least one unpowered gate of its stage, or of an earlier stage, reads outside its expectation in the lab, and that gate lists the fault in its `fault_signature`. File: `tests/property/p06-fault-coverage-lab.property.test.ts`.
- **L1 Agreement:** wherever `evaluateGate` gives a decided reading, the solver gives the same one.
- **L2 Fault and fix:** removing an injected fault returns every gate to its passing reading.
- **L3 Honest simulation:** every lab reading is flagged as simulated. A simulated self-test passes only when the circuit has no fault on that part. Nothing in the lab touches `trust` or a hand check.
- **L4 Judge path:** for `blink-button` and `plant-alarm`, the judge path reaches "It's alive!" with every gate passed.

Property tests use `fcParams()`. Floats are compared against intervals, never with `===`.

## Rules that apply to every task

These are the rules in `docs/briefs/002-spec-2-rules-and-recipes.md`, "Rules that apply to every task", with `src/lab` in place of `src/rules`. In addition, every electrical value comes from a card or the board profile, and simulated results never count as a hand check.

## Working method

1. Kiro writes `.kiro/specs/virtual-lab/requirements.md` in EARS form, with each property above as a tagged acceptance criterion. Each requirement that is already met says so.
2. Kiro runs **Analyze Requirements**, takes the stricter option each time, and records the questions and answers in `requirements.md` and in `docs/kiro-log.md`.
3. Kiro writes `design.md` (each property with its oracle; the mapping from the stand-in to the solver) and `tasks.md`: 8 task groups or fewer, with the judge-path end-to-end test as its own group. Each task names its files, exported signatures, tests and requirement ids. A task for something that already exists says "exists: verify and document", not "build".
4. Commit `chore(spec): add virtual-lab spec [spec virtual-lab]`, run `git pull --rebase origin main`, and push.
5. **STOP.** Kiro runs no task. Claude agents implement from `tasks.md`.

## Done when (for the implementers)

- The gate passes. P6, P7 and P9 run at least 500 cases each.
- `tests/e2e/judge-path.spec.ts` passes in Playwright at 390 px, with `/api/ai` blocked and no login, for both builds, in under 30 s of test time. `@playwright/test` is allowed for this; give the reason in the report.
- On `/lab?build=plant-alarm`, the LED resistor reads within the card's tolerance of 220 Ω with USB unplugged, and the diode mode on the LED shows its forward drop. Both are labelled Simulated.
- Every task is ticked, and `docs/kiro-log.md` has the spec entry and one entry per task group.
