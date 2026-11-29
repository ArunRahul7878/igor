# Brief 003 — spec 3: planner

Written by Claude (director). Kiro builds. Arun approves and decides.

## Part A — housekeeping (one commit, before the spec)

1. Commit this brief.
2. Append this operator note to `docs/kiro-log.md`, word for word, under a heading with today's date:

   > Operator note (written by Claude). On the night of 27–28 Nov, while Arun slept, a Claude session operated Kiro's window on Arun's laptop: it pasted brief 001, answered six Analyze Requirements questions for spec 1, and approved or denied each shell command Kiro asked to run. It wrote no application code. On 28 Nov daytime Arun approved commands himself and answered five Analyze Requirements questions for spec 2, choosing the stricter option each time on Claude's advice. Briefs in `docs/briefs/` and the draft `requirements.md` for spec 2 were written by Claude; Kiro revised the requirements and wrote the design, tasks, code and tests.

3. Check brief 002's "Done when" for the three example plans and write the actual findings for each plan into `docs/kiro-log.md`.
4. Commit as `docs: add brief 003 and operator note` and push.

## Part B — spec 3: `planner`

Create a requirements-first feature spec named `planner`. Module `src/planner`, pure, importing only from `src/parts` and `src/rules`.

**Job.** Take a plan that passed the rule check with no Blockers, plus the library, and produce a **build guide**: a deterministic JSON document that a person can follow one wire at a time. No drawing here (spec 4), no circuit solver or virtual meter (spec 5), no firmware (spec 6), no AI.

**The guide contains:**

1. **Pin assignment.** The final board pin for every connection. Use the pin chooser from `src/rules`; do not write a second one. Re-assert P8 on the final assignment.
2. **Breadboard layout.** A breadboard model made of strips (five connected holes per strip, plus power rails). The 30-pin DevKit is too wide for one board, so the default is two breadboards side by side with the DevKit bridging them. Each part gets holes; each net gets strips.
3. **Wire list.** Each wire from hole to hole, with a colour from a fixed table by net role (VIN/5 V red, 3V3 orange, GND black, signals from a set palette) and a length class.
4. **Stages.** Power rails first, then one stage per module in dependency order. Each stage is: steps with USB unplugged (one part or one wire per step), then unpowered meter gates, then plug in, then the power-on and self-test gates, then stage done.
5. **Gates.** Turn the gate requirements from `src/rules` into concrete gates with probe points on the layout, the expected reading and its tolerance.
6. **Fault signatures.** For each gate, the list of single faults that would make it fail, most likely first. Derive it from the fault list below, not from written prose.

**Single faults to enumerate per stage:** a wire one hole or one strip off, two wires of the stage swapped, a missing wire, a part reversed or rotated 180°, a supply wire on the wrong rail (5 V and 3V3 swapped).

**Property tests this spec owns** (write them as EARS criteria so the design derives them):

- **P1** No breadboard strip ever holds two different nets.
- **P2** Replaying the steps on an empty breadboard reproduces exactly the netlist of the checked plan, including components added by accepted fixes.
- **P5** No power-on gate comes before the continuity gates of its stage.
- **P6** Every enumerated single fault that could damage a part is caught by at least one unpowered gate before that stage is first powered. If the planner cannot achieve this, it returns a Blocker and no guide.
- **P9** Each gate's expected reading is fixed by the circuit as built up to that step. In this spec a gate is one of: continuity on one net, isolation between two nets, or resistance across probes joined by exactly one passive path of known value. If a reading would need a general solver, the planner must pick other probes or not emit that gate.
- **P12 at gate level** A plan using an unverified card never gets fewer gates than the same plan with that card verified (build the verified copy in memory only).
- **Determinism** The same plan and library give a byte-identical guide through the canonical serializer.

**Data rules:**

- Add `data/schemas/build-guide.schema.json` and generated types. Schema changes to existing files are additive only.
- Every physical fact (pin pitch, row spacing, which pins sit in which holes, whether a part plugs in or hangs on leads) comes from a card or the board profile. Where a card lacks it, add an optional field with an `ai-draft` value **and** a new hand check that tells a person what to measure. Never tick a hand check, never set `verified`.

**Rules for every task.** The "Rules that apply to every task" section of brief 002 applies here, with `src/planner` in place of `src/rules`. Whole `npm test` under 300 s on this laptop (do not spend effort tuning below that). One commit per task group, `type(planner): … [spec planner task N]`, then push. Delete temp files with the file tools, not with `Remove-Item`.

**Analyze Requirements.** Choose the stricter option: the one that blocks more, adds a gate, or refuses to guess. Log each question and answer in `docs/kiro-log.md`.

**Done when:** a clean clone passes all gates; the three example plans each produce a guide saved as a fixture under `tests/fixtures/guides/`; and `npm run guide:print -- data/plans/examples/plant-alarm.igor.json` prints the stages, steps and gates as plain text.
