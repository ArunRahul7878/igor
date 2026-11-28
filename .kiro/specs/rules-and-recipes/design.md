# Design Document: rules-and-recipes

## Overview

`src/rules` is a pure TypeScript module. It takes a plan and a `RuleContext` (the library and the schema validator from `src/parts`) and returns a `CheckResult`: netlist, problems with fixes, supply assignment, worst-case report, runtime options and gate requirements. It has no I/O, no clock, no randomness and no AI. It imports only the public entry `src/parts/index.ts`.

Three ideas shape the design:

1. **Everything numeric comes from data.** Pin classes, voltage and current limits, rail ranges and rail budgets come from the board profile. Supply ranges, logic levels, currents and tolerances come from cards. The only electrical values in code are the default fix values of Requirement 17.14, held in one table and accepted only after the worst-case analyzer has checked them.
2. **Fail closed.** A null value is never a pass. A rule that throws becomes a blocker. Unverified cards are assumed worse than verified ones.
3. **Recipes only tighten.** The generic rules run first and produce a problem list. Recipes run afterwards and can add to that list but never remove from it.

### Research findings that shape the design

- `loadLibrary` already validates schemas, indexes by id and runs integrity checks (`card-recipes-exist`, `recipe-targets-exist`, `hosts-pin-map-valid`, `self-test-command-known`). This spec does not repeat them. `validateRecipes` covers only what spec 1 cannot: references inside actions and conditions.
- `resolvePin(card, variantId, name)` returns `found`, `ambiguous`, `not-found` or `unknown-variant`. Each result maps to one problem code (`ENDPOINT_UNKNOWN`, `ENDPOINT_AMBIGUOUS`, `VARIANT_UNKNOWN`).
- The ESP32 board profile has rails `3V3` (header pin `3V3`, 3.2 to 3.4 V, 200 mA), `5V` (header pin `VIN`, 4.3 to 5.25 V, 250 mA) and `GND` on three header pins. A rail is therefore identified by `provides`, not by header label.
- `design_limit_ma` is 12, `total_design_limit_ma` is 100 and `abs_max_v` is the board's own number. The rules read them.
- Plan endpoints are `<ref>.<pin id>` or `board.<label>`. Card pin ids are not unique across cards, so every endpoint key in the netlist is `ref.pinId` with the resolved id.
- The existing `data/recipes/hx711.json` uses `"value": "param.rate_sps"` in `set-runtime` and recipe tests with facts such as `part.supply_rail` and `pin.DT.board_pin`. The design defines that fact vocabulary below.

## Architecture

```mermaid
flowchart TD
    A[plan: unknown] --> B[validate plan schema]
    B -->|invalid| X[PLAN_INVALID, stop]
    B --> C[resolve: board, parts, variants, pins]
    C --> D[netlist: union-find, net classes, names]
    D --> E[refusals]
    E -->|refused| R[refusal blockers, stop]
    E --> F[generic rules: pins, supply, levels, loads, I2C, analog, digital, passives]
    F --> G[worst-case analyzer over corners]
    G --> H[recipes, ascending priority then id]
    H --> I[conservative layer for imported cards]
    I --> J[gate generation and coverage]
    J --> K[fix finalization: dedupe, safety check]
    K --> L[CheckResult]
```

Each generic rule is an object `{ id, run(model) -> RuleOutput }` registered in one list. The runner calls each rule inside `try/catch`. A throw becomes a `RULE_FAILED` blocker naming the rule (Requirement 1.6). The runner sorts problems and gates by a total order, so the output is deterministic whatever the plan's array order.

### Module layout

```
src/rules/
  index.ts              public API (Requirement 19.1)
  types.ts              Problem, Fix, PatchOp, Gate, CheckResult, RuleContext
  interval.ts           Interval type and helpers (add, mul, div, hull, contains)
  corners.ts            enumerate corners of toleranced quantities
  context.ts            builds the Model: resolved plan, board, cards, trust view
  resolve.ts            part, variant and pin resolution (Requirement 2)
  netlist.ts            union-find, classification, net names (Requirement 3)
  refuse.ts             refusals (Requirement 4)
  roles.ts              card role/direction to board role mapping
  rules/                pins.ts, supply.ts, levels.ts, loads.ts, i2c.ts, analog.ts,
                        digital.ts, passives.ts, margins.ts
  worst-case.ts         constraint evaluation over corners, report entries
  conservative.ts       view of a card as imported (assume 5 V, ignore overrides)
  recipes/              facts.ts, condition.ts, actions.ts, validate.ts, tests.ts
  gates/                generate.ts, evaluate.ts (naive netlist measurement), coverage.ts
  fixes/                patch.ts (apply), finalize.ts, converge.ts, revision.ts
  defaults.ts           the one table of default fix values
  problems.ts           problem codes, severities, message templates
```

Dependency direction: `src/rules` imports `src/parts` only. A test scans every import in `src/rules` and fails on any other source (Requirement 19.2). A second test scans for string-literal comparisons against card, recipe or board ids and for numeric literals in rule files outside `defaults.ts`, `interval.ts` and `corners.ts` (Requirements 19.3 and 19.4).

### Design decisions

| Decision | Reason |
|---|---|
| `checkPlan` takes `unknown` and validates with the supplied `SchemaValidator`. | Keeps `src/rules` free of schema files and file access. The caller already built the validator for `loadLibrary`. |
| Rails are keyed by `provides`. | The header label for the 5 V rail is `VIN`. Code that compared labels would be board-specific. |
| One union-find netlist, passives do not merge nets. | A resistor between two nets is a component with two pins, not a short. Matches Requirement 3.3. |
| Corner enumeration is brute force, capped at 12 toleranced quantities per constraint. | 4096 corners is cheap. A brute-force oracle in the test is the same idea written independently, so the test compares two separate implementations of the interval arithmetic (closed-form interval in code, enumeration in the test). |
| Gate fault claims are computed by evaluating the gate on a faulted copy of the netlist. | A fixed table could claim protection that the gate does not give. Computation makes Requirement 16.10 true by construction. |
| A gate whose faulted measurement cannot be decided by the naive evaluator claims nothing. | Fails closed. Spec 5 proves coverage end to end with the DC solver. |
| Unknown recipe facts are evaluated both ways. | Treating an unknown fact as true is wrong under `not`. Evaluating both ways and applying when either is true is stricter. |
| When two recipes conflict, individual blockers are kept and `RECIPE_CONFLICT` is added. | Removing blockers would break "recipes only tighten". The analysis answer to replace them was rejected. |
| The fix defaults table is the only table of electrical values in code. | Steering names these values. The analyzer vets each one against the board and card limits before a fix is offered. |

## Components and Interfaces

### Public API (`src/rules/index.ts`)

```ts
export interface RuleContext {
  library: Library;                 // from src/parts
  validator: SchemaValidator;       // from src/parts
}

export function checkPlan(plan: unknown, context: RuleContext): CheckResult;
export function applyFixes(plan: IGORPlan, result: CheckResult): IGORPlan;
export function acceptFixes(plan: IGORPlan, context: RuleContext): AcceptResult;
export function validateRecipes(library: Library): RecipeIssue[];
export function runRecipeTests(library: Library): RecipeTestFailure[];
```

- `applyFixes` applies every fix's patch operations once, dropping operations that are identical to one already applied (Requirement 17.13). It never mutates its input.
- `acceptFixes` runs `checkPlan`, applies fixes, and repeats up to three times. It returns the fixed plan with `revision` set (Requirements 17.7, 17.8, 17.10, 17.11).
- `validateRecipes` and `runRecipeTests` are called by `npm run validate:data` and by one data-driven test.

### Resolution (`resolve.ts`)

Input: plan, library. Output: `ResolvedPlan` with the board, each `ResolvedPart` (ref, card, variant id, effective pins list, trust view) and each connection with both endpoints resolved to a `NodeKey`.

- Board pin lookup: exact label match, case-insensitive, against `board.pins[].label`. A miss, or a pin whose `gpio` is in `mcu.flash_gpio`, gives `PIN_NOT_ON_BOARD`.
- Card pin lookup: `resolvePin(card, variant ?? null, name)`.
- Variant requirement: the card's variants differ when any variant has `pins`, or a `pin_order` that is not equal to the default order. If they differ and the part names none, `VARIANT_UNCONFIRMED`.
- `NodeKey` is a string: `board:<label>` for a board pin, `rail:<provides>` for a rail header pin, `rail:GND` for every ground pin, `part:<ref>.<pinId>` for a part pin. Two header pins that provide the same rail share one key.

### Netlist (`netlist.ts`)

```ts
interface Net {
  name: string;                    // smallest member key in code-unit order, or "GND", "3V3", "5V"
  klass: "ground" | "supply-3v3" | "supply-5v" | "signal";
  members: NodeKey[];              // sorted
}
interface Netlist { nets: Net[]; netOf: ReadonlyMap<NodeKey, string>; }
```

Union-find over connections. `from` and `to` are symmetric. A Net holding two different rail keys is classified `short` internally and raises `SUPPLY_SHORT` (Requirement 6.1).

### Role mapping (`roles.ts`)

Maps a card pin's `role` and `direction` to the board role the connected board pin must offer:

| Card pin role | Direction | Board role required |
|---|---|---|
| `digital-out` | out | `digital-in` (or `digital-in-pullup`) |
| `digital-in` | in | `digital-out` |
| `analog-out` | out | `analog-in` |
| `pulse-out` | out | `pulse-in` |
| `pwm-in` | in | `pwm-out` |
| `clock-in` | in | `clock-out` |
| `i2c-sda` / `i2c-scl` | bidir | the same role |
| `uart-tx` (part sends) | out | `uart-rx` |
| `uart-rx` (part receives) | in | `uart-tx` |
| `onewire` | bidir | `onewire` |
| `power` | power | `supply-3v3` or `supply-5v` by rail |
| `ground` | power | `ground` |
| `config`, `terminal`, `anode`, `cathode`, `bridge-*`, `nc`, SPI roles | any | none: a board pin on this net is checked by the net rules, not by role |

A wire whose needed role is not in the board pin's `roles` raises the blocker `PIN_ROLE_UNSUPPORTED` (Requirement 5.1), unless a more specific code already covers it (`PIN_NOT_ANALOG`, `PIN_INPUT_ONLY`). Its fix moves the wire with the pin chooser.

### Rule model

```ts
interface Model {
  plan: ResolvedPlan; netlist: Netlist; board: IGORBoardProfile;
  view(ref: string): CardView;     // conservative or verified view of a card
}
interface RuleOutput { problems: Problem[]; constraints: ConstraintReport[]; gates: GateRequirement[]; supply: SupplyAssignment[]; }
```

Rules by requirement: `pins.ts` (5), `supply.ts` (6), `levels.ts` (7), `loads.ts` (8), `i2c.ts` (9), `analog.ts` (10), `digital.ts` (11), `passives.ts` (12). `margins.ts` holds the `MARGIN_TIGHT` logic (13.8).

### Conservative view (`conservative.ts`)

```ts
interface CardView {
  card: IGORPartCard; imported: boolean;
  outputHighMaxV(rail: Rail): Interval | null;   // imported: rail range, ignoring output_high_max_v
  tolerant5v(): boolean;                          // imported or null: false
}
```

Every rule reads a card only through `CardView` for logic levels. `imported` is true for trust levels `imported` and for `community-tested` only where Requirement 15.8 applies (extra part-alone confirmation gate, otherwise verified treatment).

### Worst-case analyzer (`interval.ts`, `corners.ts`, `worst-case.ts`)

```ts
interface Interval { min: number; max: number }
interface Quantity { name: string; range: Interval }
function corners(qs: Quantity[]): Array<Record<string, number>>;   // 2^n, n <= 12
interface ConstraintReport {
  id: string; kind: "safety" | "function"; ref?: string;
  worst: number; limit: number; margin: number; corner: Record<string, number>;
}
```

A constraint is a function of a corner. The analyzer evaluates it at every corner and reports the worst value, the limit, the margin and the corner. Interval helpers give a closed form for monotone expressions, and corner enumeration is used for the rest. Rounding goes toward safety: maximums round up, minimums round down, and a margin is rounded down.

Tight-margin rule (13.8): a function constraint that holds with margin below 100 mV or 10 % adds `MARGIN_TIGHT`, naming the change that widens it (for the divider, 1 % resistors).

Worked example kept as a fixed test, HC-SR04 echo, 2.2 kΩ over 3.3 kΩ, 5 % resistors, rail 4.3 to 5.25 V:
- tap min = 4.3 × 3.135 / (2.31 + 3.135) = 2.476 V (R1 high, R2 low gives 4.3 × 3.135/(2.31+3.135))
- tap max = 5.25 × 3.465 / (2.09 + 3.465) = 3.275 V
- limit 3.6 V: safe at every corner. Function limit is `vih_min_v` of the board (2.475 V in the profile): margin 1 mV, so `MARGIN_TIGHT` with the 1 % resistor suggestion.

### Recipe engine (`recipes/`)

**Fact vocabulary** (resolved through a `FactView`):

| Fact | Value |
|---|---|
| `part.ref`, `part.variant`, `part.value` | from the plan entry |
| `part.supply_rail` | `3V3`, `5V` or `none`, from the net of the part's power pin |
| `card.<dotted path>` | any path into the card JSON, for example `card.interface.type` |
| `card.trust_level` | `trust.level` |
| `plan.wifi`, `plan.power.source` | from the plan |
| `board.id` | board id |
| `param.<name>` | plan `params` value, else the recipe's default |
| `pin.<PINID>.board_pin` | label of the board pin on that pin's net, or `none` |
| `pin.<PINID>.board_class` | class of that board pin |
| `pin.<PINID>.strapping` | true when that board pin has a `strapping` entry |
| `pin.<PINID>.connected` | true when the pin appears in a connection |

Operators: `eq ne lt le gt ge in exists missing`. `exists` and `missing` are the only operators that treat an absent fact as a defined result.

Two `FactView` implementations exist: one built from a model (real checks) and one from a recipe test's `given` map (`runRecipeTests`). Recipe actions are written once against `FactView`, so a recipe test runs exactly the code a real check runs.

**Evaluation order:** after all generic rules, recipes sorted by `priority` ascending then `id`. A recipe applies when the card id is in `applies_to.parts`, the variant is in `applies_to.variants` when present, and `when` is true.

**Action semantics:**

| Action | Effect |
|---|---|
| `require-supply` | If `part.supply_rail` differs from `rail`: blocker with the action's `code` and `message`, fix moves the power pin. |
| `constrain-pin` | If the pin's board pin violates `board_pin_class`, `not_strapping` or `needs_internal_pull`: blocker with the action's code, fix moves the wire using the pin chooser. |
| `add-component` | Blocker with fix inserting the part unless an equivalent component already joins the endpoints. Equivalent means same card id, same parsed value, same two nets. |
| `add-gate` | Appends the gate as a `GateRequirement` for that ref. |
| `set-runtime` | Records `key` and `value` in `runtime[ref]`. A string value `param.<name>` is replaced by that param. |
| `ask-user` | Blocker carrying question and options until the plan's `params` has the answer in `sets`. |
| `raise` | Problem with the given severity, code and message. |

**Conflicts:** if two recipes on one part require different rails, or constrain one pin so that no board pin satisfies both, `RECIPE_CONFLICT` is added with no fix, and the individual blockers stay.

**Unknown facts:** evaluate the condition with each unresolved fact set to true, then to false, and apply the recipe if either is true. `RECIPE_FACT_UNKNOWN` is a warning.

### Gate generation (`gates/`)

`generate.ts` produces `GateRequirement` objects (a `meterCheck` plus `ref`, `source`, `requires_reading`). Generators cover Requirements 16.3 to 16.9 and 15.3 to 15.5, and copy card meter checks and recipe gates.

`evaluate.ts` is a naive measurement model on a `Netlist`:
- continuity between two probe points: same net or not;
- resistance between two nets: 0 if same net, the parallel combination of resistors that directly join the two nets, and `indeterminate` otherwise;
- voltage is not evaluated (no unpowered gate needs it).

`coverage.ts` builds each damage fault from a connection by mutating a copy of the netlist, for fault classes:

| Fault class | Mutation |
|---|---|
| `wrong-rail` | move one end of a supply connection to the other rail |
| `reversed-supply` | exchange the supply and ground ends |
| `supply-short` | join a rail net to the ground net |
| `wrong-row` | move one end to the neighbouring pin on the same header or part |
| `missing-wire` | delete the connection |
| `missing-component` | delete the passive |
| `wrong-value` | multiply or divide the value by 10 |
| `reversed-polarity` | swap anode and cathode, or the polarised part's two pins |

A gate claims a fault class only when its evaluated faulted measurement is decided and does not overlap the expected interval. A damage fault with no claiming `part-alone` or `unpowered` gate gives `GATE_COVERAGE_GAP`.

Phase invariants: `powered` and `self-test` gates never carry a `protects_against` list that counts toward coverage. The sole exception in the generated set is Requirement 15.5, which is itself a pre-signal-wire measurement and is sorted before the signal wire's gate. Self-test gates keep phase `self-test` always (analysis answer, Requirement 16.12). Both the generic generator and recipe `add-gate` apply the invariant through one helper, `withPhaseProtection` in `gates/generate.ts`.

**Open point for the planner (spec 3):** `order_before` can point across phases. Requirement 15.5 puts a powered gate (`imported-out-v:*`) before the unpowered signal-continuity gate (`sig-cont:*`), while the phase order puts every unpowered gate first. A flat gate list cannot hold both. Spec 2 only emits the `order_before` link; spec 3 must decide how it is read (for example, per-wire staging of the signal wire) and keep P5 intact.

### Fixes (`fixes/`)

```ts
type PatchOp =
  | { op: "move-end"; connection: number; end: "from" | "to"; to: string }
  | { op: "add-part"; part: PlanPart }
  | { op: "add-connection"; from: string; to: string }
  | { op: "remove-connection"; connection: number }
  | { op: "set-variant"; ref: string; variant: string }
  | { op: "set-value"; ref: string; value: string }
  | { op: "set-param"; ref: string; key: string; value: unknown };
```

- A connection is addressed by its index in the input plan. `applyFixes` resolves indexes against the original plan before applying anything, so op order does not matter.
- `finalize.ts` drops a fix when it would remove a part, change `behavior`, or when re-checking the fixed plan shows a blocker that was absent before (Requirements 17.5, 17.6). It runs the analyzer on inserted components and drops the fix on any safety violation (13.9, 17.14).
- **Pin chooser:** iterate `planner.assignment_order` (or `analog_pins` for analog) and take the first label that is unused and passes every pin legality test for the role (Requirement 5.12). None left gives `NO_PIN_AVAILABLE` with no fix. The chooser lives in `fixes/chooser.ts`; `rules/pins.ts` calls it for every pin problem (`PIN_RESERVED`, `PIN_ROLE_UNSUPPORTED`, `PIN_NOT_ANALOG`, `PIN_INPUT_ONLY`, `PULLUP_MISSING`, `STRAPPING_PIN`, `ADC2_WITH_WIFI`, `ADC1_PREFERRED`, `PIN_SHARED`, `BOOT_PULSE_PIN`). A candidate is tested by running the same role, pull-up, strapping and boot-pulse checks on it, so it cannot trade one problem for another. A used pin counts as free only when the moved pins and the pins already there share one bus role. `NO_PIN_AVAILABLE` is raised only for blockers, and not for `PULLUP_MISSING`, which has the add-a-resistor fix as well. One decision is made per board pin and moving set, so several problems on one pin share one fix. For `PIN_SHARED` the fix moves every signal except the first.
- **Revision:** no `revision` gives `{ rev: "A", based_on: null, changes: [...] }`. Otherwise the next letter and `based_on` is the previous letter.
- **Convergence:** up to three check and apply passes. If a blocker with a fix remains, `FIX_DID_NOT_CONVERGE`.

### Problem codes

Stable and never renamed. New in this spec (beyond the draft's list): `PLAN_INVALID`, `BOARD_UNKNOWN`, `PART_NEEDS_IDENTIFY`, `VARIANT_UNCONFIRMED`, `VARIANT_UNKNOWN`, `ENDPOINT_UNKNOWN`, `ENDPOINT_AMBIGUOUS`, `PIN_UNCONNECTED`, `VALUE_MISSING`, `REF_DUPLICATE`, `SUPPLY_SHORT`, `EXTERNAL_V_MISSING`, `EXTERNAL_V_OUT_OF_RANGE`, `SUPPLY_ON_GROUND` (a power input pin in the ground Net, requirement 6.9), `DATA_ASSUMED`, `DATA_MISSING`, `RULE_FAILED`, `RECIPE_CONFLICT`, `RECIPE_FACT_UNKNOWN`, `GATE_COVERAGE_GAP`, `FIX_DID_NOT_CONVERGE`. Others are listed in the requirements.

## Data Models

```ts
type Severity = "blocker" | "warning" | "info";

interface Problem {
  code: string;
  severity: Severity;
  refs: string[];            // part refs concerned
  endpoints: string[];       // "U1.Echo", "board.D19"
  message: string;           // at most two sentences, printed labels, consequence, fix
  reason: string;
  rule: string;              // rule id or "recipe:<id>"
  fix: Fix | null;
  dataFrom?: string[];       // ids of imported cards the finding depends on (15.7)
  ask?: { question: string; options: string[]; sets: string };
}

interface Fix { id: string; summary: string; ops: PatchOp[]; }

interface GateRequirement {
  id: string; ref: string | null; source: string;
  phase: "part-alone" | "unpowered" | "powered" | "self-test";
  check: IGORCommonMeterCheck;          // title, mode, red, black, expect, why, protects_against, if_fail
  requires_reading: boolean;
  order_before?: string;                // gate id this one must precede (15.5)
  selfTest?: { command: string; params: object; pass: object; via_host: boolean };
}

interface CheckResult {
  buildable: boolean;                   // no blocker
  problems: Problem[];                  // sorted: severity, code, first endpoint, rule
  netlist: Netlist | null;
  supply: SupplyAssignment[];           // per part: rail, min/max volts
  constraints: ConstraintReport[];
  runtime: Record<string, Record<string, unknown>>;
  gates: GateRequirement[];             // sorted: phase order, ref, id
}
```

Imported types such as `IGORPlan`, `IGORPartCard`, `IGORBoardProfile` and `IGORRecipe` come from `src/parts`. The check result is plain JSON: no `undefined`, no functions, no `Map` (Requirement 19.5). Internal maps are converted to sorted arrays at the boundary.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The prework reflection removed these overlaps: the per-code checks of Requirements 5.2, 5.3, 5.4, 5.6, 5.7 and 5.9 are one legality property (P8); the null-handling criteria 7.5, 7.6, 8.11 and 18.1 to 18.4 reduce to one monotonicity property plus one imported-card property; Requirements 16.2 and 16.12 are one phase property; Requirements 17.4 to 17.6 are one fix-soundness property.

The `P` numbers are the fourteen properties of `testing.md`. Properties without a `P` number are specific to this spec and live in files named `rules-<slug>.property.test.ts`.

### Property 1: Determinism and plain-JSON results

*For any* plan and library, `checkPlan` called twice returns deeply equal results, including the order of problems and gates, and the result survives `JSON.parse(JSON.stringify(result))` unchanged and contains no `undefined`, function or cyclic value.

**Validates: Requirements 1.2, 19.5, 19.6**

### Property 2: Order and name independence

*For any* valid plan, permuting `parts`, permuting `connections` and exchanging `from` and `to` on any connections leaves the netlist and the set of problems unchanged, and renaming a card id consistently across the library and the plan changes only that id in the result.

**Validates: Requirements 1.3, 1.5, 3.5**

### Property 3: Netlist equals a naive walk

*For any* set of resolved connections, two endpoints are in the same net exactly when a depth-first walk over the connection graph joins them, all ground pins are one net, each rail is its own net, a passive's two pins stay in different nets unless a connection joins them, and every net has exactly one class.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 4: Refusals decide first and leave no fix

*For any* plan whose card or `power.external_v` is altered to exceed 12 V, to draw more than 1000 mA, or to carry a `hazard` value, `checkPlan` returns exactly the refusal blockers that apply, no fix, no other kind of problem, and `buildable` false.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

### Property 5: P8, pin legality

*For any* generated plan that places a signal on a `never` pin, a flash GPIO, an input-only pin that the part must be driven from, a strapping pin that something can pull at reset, an ADC2 pin with `wifi` true for an analog output, a pin without ADC for an analog output, or a pin whose `roles` lack the derived role, `checkPlan` returns at least one blocker, and for any plan with none of these the pin rules raise no pin blocker. The oracle reads the pin class, flags and roles straight from the board profile.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6, 5.7, 5.9**

### Property 6: Pin chooser

*For any* plan with a blocker whose fix moves a wire to another board pin, the chosen pin is the first label in `assignment_order` (or `analog_pins` for analog) that is unused and passes every legality test for the role, and when no such label exists the result holds `NO_PIN_AVAILABLE` and no fix for that wire.

**Validates: Requirements 5.12, 5.13**

### Property 7: P3a, supplies and outputs never short

*For any* valid plan and any injected single fault that joins two supply rails, joins a rail to ground, or ties two push-pull outputs into one net, `checkPlan` returns at least one blocker. The oracle is a naive net walk.

**Validates: Requirements 6.1, 7.7**

### Property 8: P3b, no voltage above a limit goes unflagged

*For any* valid plan and any injected single fault that raises the voltage a source can place on a pin (a part on the wrong rail, a 5 V output moved straight onto a board pin, a pull-up moved to 5 V, divider resistors changed ×10 or ÷10), if the highest voltage reachable at any corner exceeds that pin's absolute maximum or the card's supply maximum, `checkPlan` returns at least one blocker. The oracle enumerates every corner by hand and does not call the analyzer.

**Validates: Requirements 6.2, 7.1, 7.9, 9.8, 10.2**

### Property 9: P3c, no current above a limit goes unflagged

*For any* valid plan and any injected single fault that raises a current (a series resistor removed or divided by 10, a load that needs a driver put on a pin, parts added until a rail is over budget, a resistor carrying more than its power rating), if a summed or per-pin current exceeds `design_limit_ma`, `total_design_limit_ma`, a rail's `external_budget_ma` or a resistor's `power_rating_w`, `checkPlan` returns at least one blocker.

**Validates: Requirements 8.1, 8.2, 8.9, 8.10**

### Property 10: LED resistor sizing holds at every corner

*For any* rail range, LED forward-voltage range and per-pin limit, an inserted or accepted LED series resistor keeps the current within `design_limit_ma` at every corner of supply, forward voltage and resistor tolerance, and a series resistor that fails at any corner is reported as a blocker.

**Validates: Requirements 8.3**

### Property 11: P4, interval soundness against a brute-force oracle

*For any* resistor divider or series expression with random values, tolerances and supply ranges, the interval reported by the worst-case analyzer contains the value computed at every one of the 2^n corners, the reported worst value equals the maximum (or minimum) over those corners, and any plan in which a corner exceeds a pin's absolute maximum gets a blocker.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4**

### Property 12: P4, offered fixes never violate a safety limit

*For any* plan and any fix in its result, applying that fix and re-running the analyzer finds no safety constraint violated at any corner by an inserted component.

**Validates: Requirements 13.9, 17.14**

### Property 13: Recipe applicability and order

*For any* library of recipes, cards and variants and any plan, a recipe applies to a part exactly when the card is in `applies_to.parts`, the variant is in `applies_to.variants` when present, and `when` is true, recipes run in ascending priority then id whatever the insertion order, and unresolved facts apply the recipe when either truth value would.

**Validates: Requirements 14.2, 14.3, 14.12**

### Property 14: Recipes only tighten

*For any* plan and library, the set of problems returned with recipes enabled contains every problem returned with recipes removed, and with two conflicting recipes the individual blockers remain next to `RECIPE_CONFLICT`.

**Validates: Requirements 14.4, 14.11**

### Property 15: Recipe round trip

*For any* schema-valid recipe, parsing the output of `serializeDocument(recipe, "recipe")` gives a document deeply equal to the original.

**Validates: Requirements 14.14**

### Property 16: P12, unverified never gets fewer gates

*For any* plan and library, checking the plan with a given card as `imported` returns a set of gate requirements that contains every gate requirement returned when the same card is `verified`, built in memory by the test.

**Validates: Requirements 15.1, 15.3, 15.4, 15.5, 15.6**

### Property 17: Imported cards ignore claimed levels

*For any* imported card and any values of `output_high_max_v` and `tolerant_5v` (including null), the problems returned are identical, and each output is treated as reaching the maximum of its supplying rail and each input as not 5 V tolerant.

**Validates: Requirements 15.2, 7.5, 7.6**

### Property 18: Phase invariants

*For any* plan, every gate that counts as protection against a damage fault has phase `part-alone` or `unpowered`, no gate with phase `self-test` carries a protection claim that counts, and every `self-test` gate keeps that phase.

**Validates: Requirements 16.2, 16.12**

### Property 19: Gate claims are sound

*For any* plan, gate and fault class the gate claims, the gate's expected reading on the circuit and its evaluated reading on the faulted circuit are decided and do not overlap, and a claim is never made when the faulted reading is indeterminate. Any damage fault with no claiming `part-alone` or `unpowered` gate produces `GATE_COVERAGE_GAP`.

**Validates: Requirements 16.10, 16.11**

### Property 20: Fix soundness

*For any* plan, applying all fixes of its result yields a schema-valid plan, keeps every original part and the plan's `behavior`, and produces no blocker that the original plan did not have.

**Validates: Requirements 17.3, 17.4, 17.5, 17.6**

### Property 21: Fix idempotence and convergence

*For any* plan, applying the fixes of a result to a plan to which they were already applied leaves it unchanged, identical patch operations from different problems apply once, and after at most three check-and-apply passes no blocker with a fix remains (otherwise `FIX_DID_NOT_CONVERGE` is present).

**Validates: Requirements 17.7, 17.8, 17.9, 17.13**

### Property 22: Buildable exactly when no blocker, and well-formed problems

*For any* plan, `buildable` is true exactly when the result has no blocker, and every problem has a code, a severity, a rule id, refs or endpoints, and a message of at most two sentences.

**Validates: Requirements 17.1, 17.2, 17.12**

### Property 23: Missing data never removes a blocker

*For any* plan and library, replacing any non-null value of a card with null never removes a blocker from the result, and a rule that needs a null value without a defined substitute raises `DATA_MISSING` naming the card and the field.

**Validates: Requirements 18.1, 18.3, 18.4, 8.11**

**Build-plan properties owned by other specs (not implemented here):**

| Property | Owner | What this spec supplies |
|---|---|---|
| P1 No breadboard strip holds two nets | Spec 3 (planner) | The netlist of Property 3 |
| P2 Replaying steps reproduces the netlist | Spec 3 | The target netlist |
| P5 No power-on gate before continuity gates | Spec 3 | Each gate's phase (Property 18) and `order_before` |
| P6 Every damaging fault is caught before power-on | Specs 3 and 5 | Fault classes and the coverage rule (Property 19) |
| P7 Kirchhoff's current law in the solver | Spec 5 (virtual lab) | Nothing |
| P9 Each gate's reading is unique at its step | Specs 3 and 5 | Gates claim only decided, disjoint readings |
| P10 Plan round trip | Spec 1 (parts) | Fixed plans stay schema-valid (Property 20) |
| P11 Card round trip | Spec 1 | Property 15 extends the idea to recipes |
| P13 Pasted plan and IGOR-format plan give the same netlist | Specs 7 and 3 | Order and name independence (Property 2) |
| P14 Firmware pins match the plan | Specs 6 and 8 | Runtime options only, never pins |

## Error Handling

| Situation | Behaviour |
|---|---|
| Input not schema-valid | One `PLAN_INVALID` blocker with the first failing path, no other rule runs |
| Unknown board | `BOARD_UNKNOWN`, no other rule runs |
| Unknown part, unknown variant, unresolved pin | One blocker per case. Remaining rules run on the resolved part of the plan so the user sees every problem at once |
| A rule throws | `RULE_FAILED` blocker naming the rule. The run continues, `buildable` is false |
| A recipe throws | `RULE_FAILED` naming `recipe:<id>`, other recipes still run |
| A card value is null | Conservative substitute and `DATA_ASSUMED` info where the requirements define one, else `DATA_MISSING` blocker |
| Refusal | Refusal blockers only, no fix, nothing else |
| Fix cannot be offered safely | Blocker stays with `fix: null` and the reason in the message |
| Fixes do not converge in three passes | `FIX_DID_NOT_CONVERGE` blocker |
| Recipe `when` fact unresolved | Both truth values evaluated, `RECIPE_FACT_UNKNOWN` warning |

Errors are never thrown to the caller. `checkPlan` always returns a `CheckResult`.

## Testing Strategy

**Property-based testing applies.** The module is pure with clear input and output, the input space (plans, cards, tolerances) is large, and the build plan requires P3, P4, P8 and P12 as properties.

**Library and settings.** Vitest with fast-check 4.11.0. Every property uses the shared configuration in `tests/property/helpers/fc-config.ts` (500 run floor, seed from an env var and printed on failure, 2 000 runs in CI for P3, P4 and P8). No test timeout above 60 000 ms. If a property is slow, shrink the generated plans (at most 6 parts), never the run count.

**Tags.** Each property test carries the comment `// Feature: rules-and-recipes, Property N: <title>` and a single `fc.assert`. File names: `p03a-*.property.test.ts`, `p03b-*`, `p03c-*`, `p04-*`, `p08-*`, `p12-*` for numbered properties, and `rules-<slug>.property.test.ts` for the others.

**Generators** (under `tests/property/arbitraries/`):
- `arbPlan(library)`: valid plans from real cards and the real board, with random legal pins and passives. Reused from spec 1 where it exists, extended here.
- `arbFault(plan)`: one mutation per fault class (wrong rail, swapped supply pins, wire one row off, missing resistor, resistor ×10 or ÷10, reversed polarised part, two outputs tied, 5 V output on a board pin).
- `arbTolerance()`: resistor values, tolerances, rail ranges for Properties 10 and 11.
- `arbRecipeLibrary()`: small libraries with overlapping applicability, priorities and facts.

**Oracles are simpler than the code.** P3 uses a naive net walk. P4 uses a brute-force loop over every corner written separately from `corners.ts`. P8 reads class and flags from the board profile directly. Property 19 uses an independent netlist walk to evaluate the faulted measurement. No oracle calls the implementation under test.

**Unit and example tests** (kept few, each rule gets a pass and a fail per criterion):
- Resolution codes (Requirement 2), each rule's criteria for Requirements 5 to 12, `RULE_FAILED` with an injected throwing rule, performance (median of five runs under 200 ms for 24 parts and 120 connections).
- The HC-SR04 echo divider worked example with the arithmetic in a comment (tap 2.476 to 3.275 V, margin 1 mV, `MARGIN_TIGHT`, suggestion of 1 % resistors, margin about 84 mV).
- The LED resistor at 3.3 V example.
- One data-driven test that runs `validateRecipes` and `runRecipeTests` over `data/recipes/`.
- The three plans in `data/plans/examples/`: the ultrasonic plan reports its expected findings (echo divider with `MARGIN_TIGHT`), the weather station reports no false finding, the plant alarm is checked and its findings are asserted as listed in the test.
- Static scans: imports in `src/rules` come only from `src/parts/index.ts`; no id string-literal comparisons; no electrical numeric literal outside `defaults.ts`, `interval.ts`, `corners.ts` (Requirements 19.2 to 19.4).

**Counterexamples.** Any shrunk counterexample is added to `tests/fixtures/counterexamples/` as a named example test and written up in `docs/kiro-log.md` with its seed. A failing property is never weakened. If a counterexample is a legitimate circuit, the generator's precondition changes and a comment says why.

**What is not tested here.** The DC solver and fault injection (spec 5), step ordering and layout (spec 3), AI parsing (spec 7). Timing is an example test, not a property.

**Hooks.** A change in `src/rules/` or `data/recipes/` runs the full property suite, as `testing.md` requires.
