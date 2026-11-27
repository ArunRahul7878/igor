---
inclusion: fileMatch
fileMatchPattern: ["**/*.test.ts", "**/*.spec.ts", "tests/**", "vitest.config.*", "playwright.config.*", ".kiro/specs/**/design.md", ".kiro/specs/**/tasks.md"]
---

# Testing

IGOR's promise is "the circuit on your desk works". The tests are how that promise is kept. Property-based tests come first; example tests fill the gaps.

## Tools

- **Vitest** for unit and property tests. **fast-check** for generators and shrinking.
- **Playwright** for end-to-end, including the judge path.
- **PlatformIO `native`** environment for firmware logic against mocked pins.

## The fourteen properties

Each property has one file in `tests/property/`, named `p<NN>-<slug>.property.test.ts`, and traces to EARS requirements in its spec. Write requirements so Kiro can derive the property; then check the derived test still says the same thing.

| # | Property | Owner spec |
|---|---|---|
| P1 | No breadboard strip ever holds two different nets. | 3 planner |
| P2 | Replaying the steps reproduces the planned netlist exactly. | 3 planner |
| P3 | The electrical rule check never passes a short, 5 V on a 3.3 V-only pin, or a current over a limit. | 2 rules |
| P4 | Across all tolerance corners, no pin exceeds its absolute maximum. | 2 rules |
| P5 | No power-on gate comes before the continuity gates. | 3 planner (ordering data from 2) |
| P6 | Gate coverage: every single fault that could damage a part is caught by at least one gate before power-on. | 3 planner + 5 lab (fault classes from 2) |
| P7 | The solver satisfies Kirchhoff's current law at every node of random resistor networks. | 5 lab |
| P8 | The pin planner never gives strapping or input-only pins the wrong role, never uses ADC2 with Wi-Fi on, never uses flash pins. | 2 rules (legality) + 3 planner (assignment) |
| P9 | Each gate's expected reading is uniquely determined by the circuit as built at that step. | 3 planner + 5 lab |
| P10 | A plan comes back unchanged after save → load → save. | 1 parts |
| P11 | Every card passes the schema and comes back unchanged after save and reload. | 1 parts |
| P12 | An unverified card never gets fewer gates than the same part would as verified. | 2 rules + 3 planner |
| P13 | A pasted plan and the same plan in IGOR format produce the identical netlist. | 7 ai + 3 planner |
| P14 | Pins in the generated firmware config or sketch always match the plan. | 6 firmware + 8 connect |

## Writing property tests

- **Generate valid inputs, then break them on purpose.** Build generators in `tests/property/arbitraries/`:
  - `arbPlan(library)`: random valid plans from real cards — random parts, random legal pins, random passives;
  - `arbFault(plan)`: one mutation from the fault classes — wrong rail, swapped supply pins, wire one row off, missing resistor, resistor ×10 or ÷10, reversed polarised part, two outputs tied together, 5 V output moved straight onto a GPIO;
  - `arbCard()`: random schema-valid cards, including `null` unknowns and `imported` trust;
  - `arbResistorNetwork()`: for the solver.
- Safety properties are stated as "for all plans and all single faults": the check **fails closed**. P3 in test form: for every generated plan with an injected short, over-voltage or over-current fault, `checkPlan` returns at least one blocker. A property that only checks good plans pass is not a safety property.
- Use an **oracle that is simpler than the code**. For P4, a brute-force loop over every corner. For P3, a naive netlist walk. Never reuse the implementation under test as its own oracle.
- Determinism: fix seeds in CI (`seed` from an env var, printed on failure). At least 500 runs per property locally, 2 000 in CI for P3, P4, P6 and P8.
- When a property fails, **keep the shrunk counterexample**: add it to `tests/fixtures/counterexamples/` as a named example test, and write it up in `docs/kiro-log.md` (what the property was, the minimal input, what was wrong, the fix). At least one real one goes in the submission.
- Do not weaken a property to make it pass. If a counterexample is a legitimate circuit, fix the generator's precondition and say why in a comment.

## Example tests

- Each rule: one passing and one failing case per acceptance criterion.
- Each recipe: its own `tests` array is executed by a single data-driven test.
- Each card in `data/parts/`: loads, validates, and every `self_test.command` exists in the protocol.
- Each starter build in `data/plans/starters/`: checks with zero blockers, plans, and passes P1, P2, P5, P6 as fixed examples.
- Worked electrical examples with the arithmetic in a comment (the 2.2 k / 3.3 k divider corners; the LED resistor at 3.3 V).

## Contract tests

`tests/contract/` runs `src/bridge` against a scripted fake board, and the firmware dispatcher (native build) against scripted requests. The table CT-01 … CT-22 in the protocol contract is the checklist; each row is a test with the id in its name.

## End-to-end

`tests/e2e/judge-path.spec.ts` is the most important test in the repo: open the site with no login → Try "Plant alarm" → Inject Fault → a check fails → follow the fix → "It's alive!". It must pass on every deploy, with network calls to the AI routes blocked.

Also: paste-a-plan happy path with a cached parse; print view renders step pages, wire list and test sheet.

## Hooks that run tests

| Trigger | Runs |
|---|---|
| Any change in `data/` | `validate:data`, P10, P11, card and recipe example tests |
| Any change in `src/rules/` or `data/recipes/` | full property suite |
| Any change in `docs/contracts/`, `firmware/`, `src/bridge/` | contract tests |
| Before deploy | Playwright judge path |
| Save of firmware pin constants in a user repo (Power) | pin-sync against `hardware/igor-plan.json` |

## What not to test

- No snapshot tests of whole SVGs. Test geometry facts (wire ends land on the right holes; no wire crosses a module body).
- No tests that call the live AI. AI routes are tested with recorded responses and with schema-invalid responses.
- No tests that need a real board in CI. Real-board runs are manual and logged in `docs/kiro-log.md`.
