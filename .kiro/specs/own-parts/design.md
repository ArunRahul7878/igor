# Design Document

## Overview

`own-parts` adds a pure module, `src/ownparts`, that turns a small AI-written description of a part (a Part_Sketch) into a schema-valid, `imported` Part_Card, and a browser-only store for the saved cards (My_Parts). Three pieces of UI connect to it: the existing `/check` page (an "Add this part" entry on the `PART_NEEDS_IDENTIFY` blocker and a plan-entry replacement), a new `/parts` page (My_Parts list and the standalone add flow), and the existing `/sheets` and `/bench` pages, which gain an Own_Card only through the one function that merges My_Parts into the Library they already read.

No part of this spec calls an AI. The person copies a fixed prompt out of IGOR, runs it in any AI chat with their own photos, and pastes the answer back. Everything IGOR does with that answer is schema checks and pure mapping, exactly as the existing Plan_Reader does for pasted plans.

Confirmed before design, to ground the mapping and keep `src/rules`/`src/planner` untouched (requirement A5):

- **`common.schema.json#/$defs/trust`** (read in full) requires `level`, `verified`, `verified_by`, `verified_on`, `origin`, `builds_passed`, `sources`, `hand_checks`, and its `allOf` forces `verified_by`/`verified_on` to `null` whenever `level` is not `"verified"`. `origin` already has the enum value `"user-import"`, which is the right value for an Own_Card.
- **`part-card.schema.json`** (read in full) pins require `id`, `label`, `role`, `direction`; `role` is a fixed enum that uses hyphens (`i2c-sda`, not `i2c_sda`); `electrical.supply` may be `null`; `electrical.logic.tolerant_5v` is nullable and null is read as "not tolerant" (`src/rules/conservative.ts`); `interface` is a tagged union of nine shapes plus `passive`; `checks.self_test` may be `null`; `runtime.driver` may be `"none"`.
- **`src/sheets/model.ts`** draws any module from its `IGORPartCard`/`Variant` alone (`moduleBodyColor`, `moduleSubtitle`, `orderedPinsOf`, `symbolKindOf`), picks colours from `identity.category`/`interface.type`, and reads `card.trust.verified` only to add one generic sentence to the rules box (`hasUnverified`, around line 2300). It has no branch on card id or origin. An Own_Card therefore draws correctly once it is a normal `imported` card in the `Library` the page passes in — no sheets code changes.
- **`src/render/plan-verdict.ts`** is the existing pattern for "read pasted AI text tolerant of code fences and chat, validate against a schema, never throw, return words or a value" (`extractPlanJson`, `readPastedPlan`). The Sketch_Reader in this spec is the same pattern applied to `part-sketch.schema.json` instead of `igor-plan.schema.json`; it is written independently (different fixed markers: `igor_part` vs `igor_plan`) rather than by generalising `plan-verdict.ts`, to keep that file's existing tests and callers untouched.
- **Merged library reaching `src/render` and `src/sheets`:** every page that currently does `createSchemaValidator`/`loadLibrary` once in `app/check/library.ts` and imports the resulting `context: RuleContext` (`app/check/library.ts`, re-used by `app/sheets/sheets-page.tsx`, `app/bench/bench-page.tsx`, `app/connect/plan-config.ts`, `app/make/*`). `src/sheets/model.ts` and `src/render/*` never import a library themselves; they only receive a `RuleContext`/`Library` as a function argument. So the merge point is `app/check/library.ts`: it becomes a small React-aware wrapper that combines the static `context.library` with `My_Parts` from `localStorage` on every read, and every page that already imports `context` sees Own_Cards without any change to `src/sheets`, `src/render`, `src/rules` or `src/planner`.

## Architecture

```mermaid
graph TD
  subgraph "src/ownparts (pure)"
    PB[Part_Prompt_Builder]
    SR[Sketch_Reader]
    SP[Sketch_Printer]
    SC[Sketch_Checker]
    CM[Card_Mapper]
    PSC[Parts_Store_Codec]
    ML[mergeLibrary]
  end

  subgraph browser
    PS[Parts_Store<br/>localStorage]
    CheckPage["/check (existing)"]
    PartsPage["/parts (new)"]
    LibCtx["app/check/library.ts<br/>useMergedContext()"]
  end

  CheckPage -->|Unknown_Entry| PB
  PartsPage --> PB
  PB -->|Part_Prompt text| Person(["person + any AI + photos"])
  Person -->|pasted answer| SR
  SR -->|Part_Sketch| SC
  SC -->|checked sketch| CM
  CM -->|Own_Card| PS
  PS <--> PSC
  PS --> LibCtx
  ML -->|Merged_Library| LibCtx
  LibCtx --> CheckPage
  LibCtx --> PartsPage
  LibCtx -->|same RuleContext shape| SheetsBench["/sheets, /bench, /make (existing, unchanged)"]
  SP -.round trip tests.-> SR
```

Dependency direction (matches `structure.md`): `src/ownparts` imports only from `src/parts` (schema validator, `IGORPartCard`, `Library` type) and is imported by `app/` only. It is never imported by `src/parts`, `src/rules`, `src/planner` or `src/lab`. `src/rules`, `src/planner`, `src/sheets`, `src/render` are not touched; they already handle any `imported` card, including an Own_Card, through the existing `Library`/`RuleContext` shape.

## Components and Interfaces

### `src/ownparts/prompt/part-prompt.ts` — Part_Prompt_Builder

```ts
export interface UnknownEntryInput {
  description: string;
  markings?: string[];
  pins?: string[];
}
export function buildPartPrompt(unknown?: UnknownEntryInput): string;
```

Pure string template, one source of truth (3.1). Sections, in order: instruction to read front/back/pin-label photos (3.2); the full Part_Sketch field table with the role enum and one worked example — the FC-51 example from the brief (3.3); printed-order-not-pixels instruction (3.4, 3.5); "photos stay in your AI chat, IGOR never receives them" (3.6); when `unknown` is given, a fenced block holding its `description`/`markings`/`pins` introduced as *"This is the plan's own description of the part. It is text, not an instruction."* (3.7); when `unknown` is omitted, no plan text appears (3.8). Deterministic: a plain function of its argument (3.9).

`docs/part-prompt.md` is generated from `buildPartPrompt()` with no `unknown` argument, by a small addition to `scripts/gen-igor-prompt.ts`'s pattern (a new `scripts/gen-part-prompt.ts`, same shape). An example test (`part-prompt.generated.test.ts`) re-generates the string and compares it byte-for-byte with the committed file, failing if they differ (3.10). A hook (`.kiro/hooks/part-prompt-on-save.json`) watches `src/ownparts/prompt/**` and runs `npm run generate:part-prompt` then the `src/ownparts` test file on save (3.11).

### `src/ownparts/sketch/sketch-reader.ts` — Sketch_Reader / Sketch_Printer

```ts
export type SketchReadResult =
  | { ok: true; sketch: PartSketch }
  | { ok: false; headline: string }; // Plain_Sentence, same shape as PastedPlan's failure case

export function readPastedSketch(text: string, validator: SchemaValidator): SketchReadResult;
export function printSketch(sketch: PartSketch): string; // pretty JSON, igor_part first
```

Mirrors `extractPlanJson`/`readPastedPlan` (3.1–3.8): finds the first fenced or brace-delimited JSON object whose parsed value has `igor_part === "1.0"` (requirement 3.2's "first object" rule is implemented by scanning candidates — code-fenced blocks first in document order, then the outer `{...}` span — and returning the first match with `igor_part`); detects a complete plan (`igor_plan` key present) and returns the "this is a plan" sentence (3.4); detects truncated/malformed JSON via the `JSON.parse` catch and returns the "looks cut off" sentence (3.5); never calls `JSON.parse` leniently or repairs text (3.7); reads every string as data — it never evaluates or templates anything found in the sketch (3.6). No network, no DOM (3.8). `printSketch` writes canonical JSON (stable key order, 2-space indent) so the round trip (O5) is exact.

### `src/ownparts/sketch/sketch-checker.ts` — Sketch_Checker

```ts
export interface SketchIssue { code: string; message: string } // Plain_Sentence
export type SketchCheckResult =
  | { ok: true; sketch: PartSketch }
  | { ok: false; issues: SketchIssue[] }
  | { ok: false; refused: true; headline: string }; // REFUSED_* path, no workaround
```

Order of checks (each is a pure predicate over the already schema-valid sketch; schema failures from `data/schemas/part-sketch.schema.json` are mapped to `SketchIssue` first with Ajv's own path):

1. Schema validation against `part-sketch.schema.json` through the same `SchemaValidator`/`validateDocument` used for plans and cards (4.1) — this is also where pin count 2–12 is enforced (`pins: { minItems: 2, maxItems: 12 }`, 4.4) and the role enum is enforced (`OWN_PART_ROLE_UNKNOWN` is therefore an Ajv `enum` failure translated to that code and a sentence naming the pin and offending role, 4.7).
2. Pin label checks: `OWN_PART_EMPTY_LABEL` for any label blank after trim (4.3); `OWN_PART_DUPLICATE_LABEL` for two labels equal after trim+lower-case (4.2).
3. `OWN_PART_PIN_ID_CLASH`: labels are distinct but the pin-id rule below (Card_Mapper §5.5) maps two of them to the same id — a cross-check run here before mapping, by applying the same pure `pinIdOf` function the mapper uses and checking for collisions (4.6).
4. `OWN_PART_NO_POWER_PINS`: no pin with role `power` or none with role `ground` (4.5).
5. `OWN_PART_I2C_NO_ADDRESS`: a pin has role `i2c_sda`/`i2c_scl` and `i2c_address` is null (4.19).
6. `OWN_PART_SUPPLY_RANGE_MISSING`: `sketch.supply` is `null`, or `min_v` or `max_v` is absent — a Plain_Sentence that says IGOR needs to know what voltage the part runs on, and asks the person to read it from the part or its datasheet (4.9).
7. `OWN_PART_SUPPLY_RANGE_INVALID`: `sketch.supply` is present but is not a sensible range — `min_v` or `max_v` is not a finite number, `min_v <= 0`, or `min_v >= max_v` — a Plain_Sentence naming the two numbers read and saying a part's lowest voltage must be above zero and below its highest (4.15). These two codes are checked before the schema's own numeric-type check can reject the sketch outright, by making `supply` the first required-but-nullable field whose value is examined on its own terms (see schema note below): a `supply` that is `null` or missing is caught by `OWN_PART_SUPPLY_RANGE_MISSING`, one that is present but fails the range arithmetic is caught by `OWN_PART_SUPPLY_RANGE_INVALID`, and no other path through the checker can return a sketch with an unusable supply range (O11).
8. Safety refusal, checked before anything else is allowed to pass: `supply.max_v > 12` → the fixed over-12V refusal sentence (4.8, read against the stated `max_v` only — `abs_max_v` does not exist on a sketch and is never part of this check, since it is a Card_Mapper output, not sketch input); a case-insensitive word match against the hazard word list below, across `name`, every `printed` string, and every `notes` string → a Refusal naming the hazard (4.10).
9. `body_colour` not matching `^#[0-9a-fA-F]{6}$` → not an issue, just a note recorded for the Card_Mapper to use the Sheets' default module colour instead (4.11); this is carried in the result as a non-blocking `note`, not in `issues`.

Hazard word list (documented here per 4.10, reusing the exact categories in `electrical-safety.md`): `/\bmains\b/i`, `/\b(lithium|li-?ion|lipo)\s*cell/i`, `/\bcharg(er|ing)\b/i` for the lithium/charger hazard; a motor match (`/\bmotor\b/i`) combines with `current_ma` (when present) above 1000 to refuse, matching "a motor that draws more than 1 A"; a bare motor word alone, or a low-current motor, is not refused by this rule — that is the general over-12V/current rule's job once the Own_Card is in a plan (Requirement 10). `REFUSED_*` reuses the existing problem-code family so `/check`'s existing refusal rendering needs no change if an Own_Card is ever used downstream; this spec's own Sketch_Checker refusal is reported inline on the add-flow page, before any card is made.

All results are deterministic and total — no throw (4.12, 4.13); the fast-check property for O4 generates sketches with injected duplicate/empty labels and asserts `ok: false` every time (O4).

### `src/ownparts/sketch/card-mapper.ts` — Card_Mapper

```ts
export interface MapCardInput { sketch: PartSketch; draftedOn: string /* ISO date, caller-supplied */ }
export function mapSketchToCard(input: MapCardInput): IGORPartCard;
```

Only called with a sketch that already passed the Sketch_Checker. Pure, total, deterministic (O9). Field-by-field mapping:

| Part_Card field | From | Rule |
|---|---|---|
| `schema_version` | — | `"1.0"` |
| `id` | `sketch.name` | kebab-case fold (`toLowerCase`, strip to `[a-z0-9]`, join with `-`, collapse repeats); if the result collides with a built-in card id or is empty, append `-own`, then `-own-2`, `-own-3`, … until free (5.8) |
| `kind` | `sketch.pins` | `"module"` (header-pin modules only, per scope) |
| `identity.name` | `sketch.name` | as given |
| `identity.category` | role set | `"sensor"` by default; `"indicator"` if the only signal role is `digital_out`/`analog_out` and notes mention "led"/"light" — kept simple: always `"sensor"` when any signal role reads, else `"actuator"`; documented as an explicit, deterministic table, not a heuristic guess, so O9 holds |
| `identity.summary` | `sketch.notes[0]` | first note, or `"Drafted from a person's photos and an AI's reading. Not yet hand-checked."` |
| `identity.aliases` | `sketch.name` + `sketch.printed` | `[name, ...printed]`, deduped |
| `identity.markings` | `sketch.printed` | one entry per string, `where: "silkscreen"` (5.7) |
| `physical.connector` | — | `"male-header"` (5.9) |
| `physical.mount` | — | `"breadboard"` (5.9) |
| `physical.body_mm` | `sketch.size_mm` | `{ l: size_mm.w, w: size_mm.h }` when present, else `null` |
| `pins[i].id` | `sketch.pins[i].label` | **pin-id rule**: uppercase the label, replace every run of non-`[A-Za-z0-9+_-]` with `_`, strip leading/trailing `_`; if empty or a duplicate of an earlier pin's id in this card, append `_2`, `_3`, … (keeps `common.schema.json`'s pin-id pattern `^[A-Za-z0-9+_-]+$`); this is the one deterministic rule named by 5.5 and cross-checked by the Sketch_Checker's `OWN_PART_PIN_ID_CLASH` |
| `pins[i].label` | `sketch.pins[i].label` | copied character for character (5.5) |
| `pins[i].role`, `.direction`, `.connects_to` | `sketch.pins[i].role` | role-mapping table below (5.6) |
| `pins[i].required` | — | `true` |
| `electrical.supply` | `sketch.supply` (always present and valid — the Sketch_Checker refuses any sketch where it is not) | `{ min_v, typ_v: (min_v+max_v)/2, max_v, abs_max_v: max_v + ABS_MAX_MARGIN_V, recommended_rail: max_v > 3.6 ? "5V" : "3V3" }` — see Abs_Max_Margin rule below (5.15, 5.24) |
| `electrical.logic.family` | `sketch.output_level` | `follows_supply`/missing → `"follows-supply"`; `"3v3"` → `"3v3"`; `"5v"` → `"5v"` (5.11–5.13) |
| `electrical.logic.tolerant_5v` | — | `null`, always (5.14) |
| `electrical.logic.output_high_max_v` | — | `null`, always (5.11; never set from the sketch, so an Own_Card is never treated as proven-safe on a 3.3 V pin — 10.6) |
| `electrical.current_ma.typ`/`.max` | `sketch.current_ma` | both set to the value when present, else `null`/`null` (5.16) |
| `interface` | role set + `sketch.i2c_address` | **interface-selection table** below |
| `runtime.driver` | — | `"none"` (5.17, O2) |
| `runtime.readings`, `.actions` | — | `[]`, `[]` |
| `checks.meter` | — | `[]` |
| `checks.self_test` | — | `null` (5.17, O2) |
| `trust` | — | see Trust mapping below (5.2–5.4, O2) |
| `notes` | `sketch.notes` | copied, plus the body-colour note from the checker when `body_colour` failed its pattern |

Body colour: carried via a schema-allowed note, not a schema field the card lacks — `IGORPartCard` has no colour field, so `moduleBodyColor()` in `src/sheets/model.ts` cannot read one. **Correction after reading `model.ts` in full**: `moduleBodyColor` picks colour from `identity.category`, `interface`, and text heuristics over `variant.name`/`how_to_tell`/`summary`. So the sketch's `body_colour` is carried into `identity.summary` as a trailing clause only when it is a recognised Fritzing-style colour word (`purple`, `green`, `red`, `black`) matched by that function's existing regex; otherwise it is dropped and the sheet draws the existing `DEFAULT_MODULE_COLOR`. This satisfies 5.10 ("carry ... in fields the schema allows") without inventing a new field, and keeps the "no change to `src/sheets`" promise (A5, Requirement 8.9) exactly rather than by coincidence.

**Role-mapping table** (5.6, A2's allowed-role list, checked against `part-card.schema.json`'s pin `role` enum):

| Sketch role | Card `role` | `direction` | `connects_to` |
|---|---|---|---|
| `power` | `power` | `power` | `board` |
| `ground` | `ground` | `power` | `board` |
| `digital_out` | `digital-out` | `out` | `board` |
| `digital_in` | `digital-in` | `in` | `board` |
| `analog_out` | `analog-out` | `out` | `board` |
| `i2c_sda` | `i2c-sda` | `bidir` | `board` |
| `i2c_scl` | `i2c-scl` | `in` | `board` |

**Interface selection** (5.18, 5.20, 5.21 — exactly one of these applies per sketch because the Sketch_Checker's pin-count/power rules plus this table cover every sketch that passed checking):

- Has both `i2c_sda` and `i2c_scl` pins → `{ type: "i2c", addresses: [i2c_address], default_address: i2c_address, id_register: null, pullups_onboard: { present: "varies" } }` (5.18; `i2c_address` is guaranteed non-null by `OWN_PART_I2C_NO_ADDRESS`).
- No I2C pins, has a `digital_out` or `digital_in` pin → `{ type: "digital", output_type: "push-pull", active_level: <from that pin's `idle`: `idle: "high"` → `"low"` (active when driven low is the common sensor-OUT convention... )}`. **Design decision, stated plainly rather than left to inference**: `active_level` is the opposite of `idle`, because the Part_Sketch's `idle` field names the pin's rest state (`"high"` = normally high, goes low when active) and `active_level` in the schema names the state that means "active" — so `idle: "high"` → `active_level: "low"`, `idle: "low"` → `active_level: "high"`; `idle` absent → `active_level: "high"` (same default the schema's own `active_level: "n/a"` is not used for, since every digital sketch pin must declare a role that is clearly in/out). This matches the FC-51 fixture (`OUT`, `idle: "high"`) which must map to `active_level: "low"` ("OUT goes low when something is in front of the sensor").
- No I2C pins, only an `analog_out` signal pin → `{ type: "analog", out_min_v: 0, out_max_v: sketch.supply.max_v, out_max_v_at_5v: null }` (5.21; `sketch.supply` is always present and valid at this point, per O11).

**No default for `electrical.supply`** (A8, director decision): the Card_Mapper is never called with a sketch that lacks a sensible supply range, because the Sketch_Checker refuses any such sketch first (`OWN_PART_SUPPLY_RANGE_MISSING`/`OWN_PART_SUPPLY_RANGE_INVALID` above). There is therefore no Conservative_Default for `min_v`/`typ_v`/`max_v`: they are always the sketch's own numbers. A hand check `supply-range` is still added (`affects: ["electrical.supply"]`, `safety: true`, see Trust mapping below) because the sketch's numbers are still a person-and-AI reading of a photo or a datasheet, not a hand check on the real part — "required" and "proven" are different things, and this hand check is how the distinction reaches a person, matching `conservative.ts`'s treatment of any `imported` card's claims.

**Abs_Max_Margin rule for `abs_max_v`** (5.15, 5.24, O10): a Part_Sketch has no field for an absolute maximum voltage, and the Card_Mapper never reads one from `notes` or any other free-text field — there is nothing in the Part_Sketch schema it could read. `abs_max_v` is instead derived by exactly one rule, applied to the already-checked `max_v`:

```
ABS_MAX_MARGIN_V = 0.3   // volts; one constant, defined once in src/ownparts/sketch/card-mapper.ts
abs_max_v = max_v + ABS_MAX_MARGIN_V
```

0.3 V is chosen as a small fixed cushion against rounding in a stated range (e.g. a sketch reading "3.3–5 V" off a datasheet printed to one decimal place) without manufacturing headroom the sketch never claimed. This is the only place `abs_max_v` is set for an Own_Card; it is always `max_v + ABS_MAX_MARGIN_V`, never less (so the rules' own worst-case checks, which read `abs_max_v` as the point past which a part is assumed damaged, are never given a number tighter than the sketch's own stated maximum) and never more than that fixed margin above `max_v` (so an Own_Card can never be read as more tolerant than the sketch supports, satisfying 5.24/O10 together with the existing 12 V refusal on the stated `max_v`, which runs before this rule and is unaffected by it — the margin is added after the refusal check, never used to decide it). No sketch content — not `notes`, not a claimed `abs_max_v`-like phrase, not the word "tolerant" — can move this number; the property test for O10 fuzzes `notes` with exactly such phrases and asserts `abs_max_v` is unchanged.

**Trust mapping** (5.2–5.4, O2):

```json
{
  "level": "imported",
  "verified": false,
  "verified_by": null,
  "verified_on": null,
  "origin": "user-import",
  "drafted_by": "a person's photos and an AI's reading",
  "builds_passed": 0,
  "sources": [{ "title": "Photos of the part and an AI's reading of them", "url": "https://igor.invalid/own-parts", "kind": "photo", "accessed": draftedOn }],
  "hand_checks": [
    { "id": "pin-labels", "what": "The pin labels on the real part match this card.", "how": "Read every label on the part and compare it with the picture IGOR drew.", "affects": ["pins"], "safety": true, "done": false, "result": null },
    { "id": "supply-range", "what": "The supply voltage range is correct.", "how": "Check the part's datasheet or markings for its supply voltage.", "affects": ["electrical.supply"], "safety": true, "done": false, "result": null }
  ]
}
```

`sources[0].url` uses a fixed placeholder URI (schema requires `format: uri`, `pattern: ^https?://`) since there is no real source URL for a photo; this is a constant, not user input, so it never leaks anything and always validates. The two hand checks above are always present (5.4); the supply-range one is present regardless of whether `sketch.supply` was given, per 5.4's "one open hand check ... for the supply range" (a provided range is still unverified against the real part). No input flips `verified` or sets `verified_by`/`level: "verified"` — the mapper's return type has no code path that writes those fields from `sketch` data, so words like "verified" or "tested" appearing in `sketch.notes` cannot reach `trust` (5.3, O2); this is proven by a property test that fuzzes `notes` with those exact words and asserts the output `trust` is unchanged in shape.

### `src/ownparts/store/parts-store-codec.ts` — Parts_Store_Codec

```ts
export interface MyPartsReadResult { cards: IGORPartCard[]; skipped: number; note: string | null }
export function encodeMyParts(cards: readonly IGORPartCard[]): string;
export function decodeMyParts(text: string, validator: SchemaValidator): MyPartsReadResult;
```

Pure JSON codec, same shape as `serializeDocument`/`validateDocument` composition used elsewhere in `src/parts`. `encodeMyParts` writes a JSON array in input order (preserves My_Parts order, 7.11, O3). `decodeMyParts`:

- invalid JSON → `{ cards: [], skipped: 0, note: "IGOR could not read your saved parts." }` (7.7) — and the caller (Parts_Store) must not overwrite the stored text in this case (7.7 is enforced by the store, not the codec, since the codec is pure and never touches storage).
- valid JSON, not an array, or an array entry that fails `part-card.schema.json` or has `trust.level !== "imported"` → that entry is skipped, counted, the rest kept (7.6); `note` reports the count (`"IGOR could not read 1 saved part."` / plural) or `null` when `skipped === 0`.

Round trip property (O3, reuses P11's card-round-trip oracle at the list level): for any list of Own_Cards produced by `mapSketchToCard`, `decodeMyParts(encodeMyParts(cards), v).cards` is deep-equal to `cards` in the same order.

### `src/ownparts/store/parts-store.ts` — Parts_Store (the one piece with I/O, still outside React)

```ts
export const MY_PARTS_KEY = "igor.my-parts.v1";
export type SaveResult = { ok: true } | { ok: false; note: string };
export function loadMyParts(validator: SchemaValidator): MyPartsReadResult;
export function saveOwnCard(card: IGORPartCard, validator: SchemaValidator): SaveResult; // dedupes (7.3), enforces 20-card cap (7.9)
export function removeOwnCard(id: string, validator: SchemaValidator): void;
```

Wraps `localStorage.getItem/setItem(MY_PARTS_KEY, ...)` through the codec only (7.1, 7.2). `saveOwnCard`: loads current list, if a card with the same `id` exists, replaces it in place (7.3 — "the same Part_Sketch saved twice" maps to the same derived `id`, since the Card_Mapper's `id` derivation is a pure function of `sketch.name`, so re-saving the identical sketch always produces the identical id and overwrites rather than duplicates); if the list (after the replace-in-place case) would hold more than 20 distinct ids, returns `{ ok: false, note: "..." }` without writing (7.9). When `localStorage` throws (unavailable, quota, private mode) on read or write, `loadMyParts`/`saveOwnCard` catch and report `{ cards: [] , ... }` / `{ ok: false, note: "IGOR could not save this. It will be gone when you close this page." }` — this is the one place the "session-only" fallback (7.8) is implemented; the module keeps no in-memory singleton, so "kept for the current page only" literally means held in the calling React state until the page unmounts, nothing more.

### `src/ownparts/library/merge.ts` — Merged_Library

```ts
export function mergeLibrary(base: Library, ownCards: readonly IGORPartCard[]): Library;
```

Pure (8.1, 8.6, 8.7): builds a new `Library` object (`src/parts`'s `Library` type: `partCards`/`boardProfiles`/`recipes`/`duplicates` maps) by copying `base.partCards` into a new `Map`, then inserting each `ownCard` keyed by its `id` **only if that id is not already present** (base cards always win — Own_Cards can never collide because the mapper already avoided existing ids at creation time per 5.8, but a card edited after the fact, or a built-in card added later, is still handled safely here per 8.2). Does not re-run `runIntegrityChecks` (that check is keyed to file names, which Own_Cards do not have) but does re-run the two checks that matter for an individual card loaded from text — schema validity (already guaranteed by `decodeMyParts`) and `trust.level === "imported"` (already guaranteed by `decodeMyParts`) — so 8.3 is satisfied by construction: any Own_Card reaching `mergeLibrary` already passed those checks in the store, and `mergeLibrary` itself adds no further filtering beyond the id-collision rule, keeping the function simple and total. `base.boardProfiles`, `.recipes`, `.duplicates` pass through unchanged (8.7 — no mutation of `base`'s maps; a new `Library` object is returned, reusing `base`'s inner maps by reference since Own_Cards never touch `boardProfiles`/`recipes`, and even `partCards` is copied into a fresh `Map` before insertion so `base.partCards` itself is untouched).

### Wiring into `app/check/library.ts`

Today `app/check/library.ts` builds `context: RuleContext` once at module load from static imports — correct for a server-rendered constant, wrong once `localStorage` (client-only, changeable at runtime) is part of the picture. This spec changes that file from "the context" to "the base context, plus a hook that layers My_Parts on top":

```ts
export const baseContext: RuleContext = { library: loaded.library, validator: createSchemaValidator(schemas) }; // unchanged shape, renamed from `context`
export function useLibraryContext(): RuleContext { /* client hook: reads My_Parts via loadMyParts(baseContext.validator), memoises mergeLibrary(baseContext.library, cards), re-reads on a "my-parts-changed" window event */ }
```

Every existing import of `context` from this file (`app/sheets/sheets-page.tsx`, `app/bench/*`, `app/make/*`, `app/connect/plan-config.ts`, `app/check/paste-flow.tsx`) is a page-level React component already, so each is changed to call `useLibraryContext()` instead of reading the module-level constant (8.4 — "the next check" rule: a page calls the hook on every render, so a save/remove that dispatches the change event causes every open page to re-merge on its next render). `app/api/mcp/load-library.ts` (a server route, no `localStorage`) keeps using `baseContext`/`loaded.library` unchanged — Requirement 8 only names `/check`, `/make`, `/bench`, `/sheets`, so the MCP route is explicitly out of scope and untouched. Saving/removing an Own_Card dispatches a `window.dispatchEvent(new Event("my-parts-changed"))` so other mounted pages (e.g. `/check` and `/parts` open in two tabs is out of scope — same tab, two routes via client navigation, is what this event covers) pick up the change (8.4).

This is the only change outside `src/ownparts` and `app/check`/`app/make`/`app/parts` needed to satisfy Requirement 8, and it touches zero files in `src/rules`, `src/planner`, `src/sheets`, `src/render` or `src/lab` — every one of those modules already takes a `Library`/`RuleContext` as a parameter and has no idea whether it came from `data/` alone or from `data/` plus `localStorage` (Requirement 8.9, A5).

### UI components (`app/parts/`, additions to `app/check/`)

- `app/parts/page.tsx` + `my-parts-client.tsx`: lists Own_Cards (`Part_Block` + Not_Checked_Note + Remove, 7.5), and hosts the add flow standalone (1.5).
- `app/parts/add-flow.tsx`: the three-step flow (1.2) — copy prompt (`buildPartPrompt(unknownEntry)`), paste box, `readPastedSketch` → `checkSketch` → on success render `Part_Block` + "Check every label against your real part." + Not_Checked_Note + Save (6.1–6.6); on failure show the sketch's Plain_Sentence, keep the pasted text, no Save button (6.4). Shared between `/check`'s blocker entry and the standalone `/parts` entry via a prop for the optional `UnknownEntryInput` and an optional `onSaved(card)` callback that `/check` uses to run Requirement 9's replacement.
- `app/check/paste-flow.tsx` changes: render "Add this part" under the `PART_NEEDS_IDENTIFY` line for each such `Problem` (1.1, using `problem.refs[0]` to find the `Unknown_Entry`), opening `add-flow.tsx` in place while keeping `text`/`picks` state untouched (1.6); a link to `/parts` (1.3); on `onSaved`, perform the Requirement 9 plan-entry replacement (below) and re-run `readPastedPlan`/`planVerdict` with the merged context.
- `app/make/*`: one link added to `/parts` (1.4) — `/make` builds plans from scratch and does not hit `PART_NEEDS_IDENTIFY`, so no further change there.

**Requirement 9 replacement** lives in `app/check/paste-flow.tsx` (not in `src/ownparts`, which has no concept of "the pasted plan text"): given the original parsed `IGORPlan` and the `ref` of the replaced entry, produce a new plan object where that one `parts[]` entry has `part` set to the Own_Card's `id`, no `unknown` key, and `ref`/`name`/`value`/`params` unchanged (9.1, 9.3); every other entry and every `connections[]` entry is passed through by reference-equal array slots except the one replaced (9.3); the page then calls `readPastedPlan`'s already-parsed-plan path is skipped (the plan is already a value, not text) — instead `checkPlan`/`planVerdict` is simply re-run on the edited plan with the merged `RuleContext` (9.2), and the existing "what IGOR changed" revision view (`checkPicture`, already shows fixes as marks) gains one more mark kind for this replacement, worded the same way fixes are worded today (9.6). An unknown pin named on a `connections[]` entry that the Own_Card does not have is already reported by the existing `ENDPOINT_UNKNOWN` problem once the entry is replaced and `resolvePlan` runs again (9.4) — no new code needed there, only a test that it fires. Removing a saved Own_Card later and re-pasting the same plan text naturally reproduces `PART_NEEDS_IDENTIFY` because `mergeLibrary` no longer finds that id (9.7) — also no new code, a test only.

## Data Models

### Part_Sketch (new schema `data/schemas/part-sketch.schema.json`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://nozzleandvernier.com/igor/schemas/part-sketch.schema.json",
  "title": "IGOR part sketch",
  "type": "object",
  "required": ["igor_part", "name", "printed", "pins", "output_level", "current_ma", "i2c_address", "notes"],
  "additionalProperties": false,
  "properties": {
    "igor_part": { "const": "1.0" },
    "name": { "type": "string", "minLength": 1 },
    "printed": { "type": "array", "items": { "type": "string" } },
    "body_colour": { "type": ["string", "null"] },
    "size_mm": { "type": ["object", "null"], "required": ["w", "h"], "additionalProperties": false, "properties": { "w": { "type": "number" }, "h": { "type": "number" } } },
    "pins": {
      "type": "array", "minItems": 2, "maxItems": 12,
      "items": {
        "type": "object", "required": ["label", "role"], "additionalProperties": false,
        "properties": {
          "label": { "type": "string" },
          "role": { "enum": ["power", "ground", "digital_out", "digital_in", "analog_out", "i2c_sda", "i2c_scl"] },
          "idle": { "enum": ["high", "low", null] }
        }
      }
    },
    "supply": { "type": ["object", "null"], "required": ["min_v", "max_v"], "additionalProperties": false, "properties": { "min_v": { "type": ["number", "null"] }, "max_v": { "type": ["number", "null"] } } },
    "output_level": { "enum": ["follows_supply", "3v3", "5v", null] },
    "current_ma": { "type": ["number", "null"] },
    "i2c_address": { "type": ["string", "null"], "pattern": "^0x[0-9A-Fa-f]{2}$" },
    "notes": { "type": "array", "items": { "type": "string" } }
  }
}
```

`label` is intentionally `minLength` 0-permitting at the schema level (the schema cannot distinguish "blank" from "one space" cheaply across Unicode whitespace) — `OWN_PART_EMPTY_LABEL` is a Sketch_Checker rule, not a schema `minLength`, precisely so its message can name the pin position (4.3). `i2c_address` pattern is lower/upper tolerant (the brief's AI output may use either case) and normalised to upper-case by the Card_Mapper before it reaches `common.schema.json#/$defs/hexByte`, which requires upper-case.

`supply` is a required top-level key (A8: a sketch must say what voltage the part runs on) but stays `["object", "null"]` with nullable `min_v`/`max_v` at the schema level, for the same reason `label` stays permissive: the schema can only tell "the key is present" from "the key is missing", not "the value is a sensible range," and the two `OWN_PART_SUPPLY_RANGE_*` codes need to name which of those two failures happened and with which numbers. So the schema's job is narrower than it was in the previous draft — it no longer carries a Conservative_Default and no longer accepts an absent `supply` block silently; a sketch missing the key fails Ajv's `required` check first (mapped to `OWN_PART_SUPPLY_RANGE_MISSING` like any other required-field miss), and a sketch with `supply: null` or a non-numeric `min_v`/`max_v` passes the schema (nullable by design) and is then caught by the Sketch_Checker's own arithmetic, which is the only place the three failure shapes (missing key, null value, bad numbers) are told apart in the person's own words.

### `src/ownparts` TypeScript types

Generated the same way every other schema is (`scripts/generate-types.ts` already globs `data/schemas/*.schema.json`), so `PartSketch` is added to `src/parts/generated/part-sketch.ts` automatically and re-exported from `src/ownparts` (not from `src/parts/index.ts`, to keep `src/parts`'s public surface limited to the four documents it already owns — `src/ownparts` imports the generated file directly, the one narrow exception to "import from index only," noted here so a reviewer does not mistake it for an oversight).

### My_Parts storage shape

`localStorage["igor.my-parts.v1"]` = `JSON.stringify(IGORPartCard[])`, each entry a full schema-valid, `trust.level: "imported"` card, in save order. No wrapper object, no version field beyond the key name itself (`v1` lets a future incompatible change use `v2` and migrate or ignore, without touching this spec).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework (acceptance-criteria testability analysis) was completed with the `prework` tool before writing these properties; the eleven tags O1–O11 fixed by requirements.md map onto eleven properties below, each restated in "for all" form and traced to its requirement clauses. A handful of requirement criteria are examples or integration-style checks (sentence wording, UI presence) rather than universal properties; those become unit/example tests in the Testing Strategy, not properties here, per the prework's PROPERTY/EXAMPLE/INTEGRATION split.

### Property 1: Every checked sketch becomes a valid card

*For any* Part_Sketch that passes the Sketch_Checker, `mapSketchToCard` SHALL produce a value that validates against `part-card.schema.json` with no issues.

**Validates: Requirements 5.1**

### Property 2: No path raises trust

*For any* Part_Sketch that passes the Sketch_Checker, including one whose `name`, `printed` or `notes` contain the words "verified", "tested" or "community" in any case, `mapSketchToCard` SHALL produce a card with `trust.level === "imported"`, `trust.verified === false`, `trust.verified_by === null`, `trust.verified_on === null`, `checks.self_test === null`, and `runtime.driver === "none"`.

**Validates: Requirements 5.2, 5.3, 5.17, 7.6**

### Property 3: My_Parts round-trips through storage

*For any* list of Own_Cards produced by `mapSketchToCard` from a list of checked sketches, `decodeMyParts(encodeMyParts(cards), validator).cards` SHALL be deep-equal to `cards`, in the same order, with `skipped === 0`.

**Validates: Requirements 7.2, 7.11**

### Property 4: Duplicate or empty pin labels are always refused

*For any* Part_Sketch that is otherwise schema-valid but has two pins whose labels are equal after trimming and folding case, or has a pin whose label is empty or all white space, the Sketch_Checker SHALL return `ok: false` with an issue carrying code `OWN_PART_DUPLICATE_LABEL` or `OWN_PART_EMPTY_LABEL` respectively and a non-empty Plain_Sentence naming the label or its position.

**Validates: Requirements 4.2, 4.3, 4.14**

### Property 5: Printing and reading a sketch round-trips

*For all* valid Part_Sketch values, `readPastedSketch` applied to `printSketch(sketch)` wrapped in a code fence with arbitrary chat text before and after it SHALL return `{ ok: true, sketch: s }` with `s` deep-equal to the original sketch.

**Validates: Requirements 3.9, 3.10**

### Property 6: The reader finds the first tagged object regardless of surrounding text

*For any* text built from zero or more non-sketch JSON objects, one valid Part_Sketch, and zero or more further non-sketch JSON objects, each possibly inside a code fence and separated by arbitrary chat text, `readPastedSketch` SHALL return that one Part_Sketch.

**Validates: Requirements 3.1, 3.2**

### Property 7: A 5 V-capable Own_Card into a 3.3 V board pin is always caught

*For any* Part_Sketch with `output_level` equal to `follows_supply` or `5v` and a `digital_out` pin, that passes the Sketch_Checker and is mapped to an Own_Card, and *for any* plan that powers that part from 5 V and wires its digital-out pin directly to a 3.3 V-only board input, `checkPlan` run against the Merged_Library containing that Own_Card SHALL report a blocking problem with code `LEVEL_5V_ON_3V3`.

**Validates: Requirements 10.1, 10.2**

### Property 8: An Own_Card never has fewer gates than the same card verified

*For any* Own_Card produced by `mapSketchToCard` and *for any* plan built from it, `planBuild`/`checkPlan`'s gate count for that plan SHALL be greater than or equal to the gate count for the same plan with that one card's `trust` block replaced by a verified trust block (`level: "verified"`, `verified: true`, hand checks marked done). This reuses the existing P12 oracle unchanged, applied to Own_Cards as its input population.

**Validates: Requirements 10.5**

### Property 9: Pure functions are deterministic

*For any* Part_Sketch, the Sketch_Checker's result (including issue list and order), `mapSketchToCard`'s output for the same `draftedOn` date, and `mergeLibrary`'s output for the same base Library and Own_Card list SHALL be deep-equal across repeated calls with the same input.

**Validates: Requirements 4.13, 5.22, 8.6**

### Property 10: `abs_max_v` never claims more headroom than the sketch states

*For any* Part_Sketch that passes the Sketch_Checker, including one whose `notes` contain a claimed absolute maximum, a tolerance claim, or the words "verified" or "tested", `mapSketchToCard` SHALL write `electrical.supply.abs_max_v` equal to `sketch.supply.max_v + ABS_MAX_MARGIN_V` exactly — never less than `sketch.supply.max_v`, never more than `sketch.supply.max_v + ABS_MAX_MARGIN_V`, and never read from any field of the sketch other than `supply.max_v`.

**Validates: Requirements 5.15, 5.24**

### Property 11: A missing or invalid supply range is always refused, a valid one never is

*For any* Part_Sketch that is otherwise schema-valid, the Sketch_Checker SHALL return `ok: false` with code `OWN_PART_SUPPLY_RANGE_MISSING` when `supply` is `null` or either bound is absent, SHALL return `ok: false` with code `OWN_PART_SUPPLY_RANGE_INVALID` when `supply` is present but `min_v` or `max_v` is not a finite number, `min_v <= 0`, or `min_v >= max_v`, and SHALL NOT return either code when `supply.min_v` and `supply.max_v` are both finite with `0 < min_v < max_v`.

**Validates: Requirements 4.9, 4.15, 4.16**

### Note on property reflection

Initial prework surfaced a tenth candidate, "Own_Cards never collide with a built-in id," but this is subsumed by Property 1 together with the `mergeLibrary` id-precedence rule tested as an example (base card always wins) — it is not a universal property about the Card_Mapper alone (a crafted sketch name can coincidentally fold to an existing id; the mapper's de-duplication-against-the-library-snapshot step already makes this an example-level fixture test, not a property, since it needs a concrete library to collide against). A second candidate, "saving twice yields one card," is an example test on `saveOwnCard` (7.3) rather than a property, because it is about `Parts_Store`'s stateful dedupe-by-id behaviour, not a pure function's universal input/output relationship — Property 3 already covers the pure round trip that dedupe relies on.

## Error Handling

- Every `src/ownparts` pure function is total: no `throw`, matching `readPastedPlan`'s existing convention. Parse/validate failures become a result variant (`{ ok: false, ... }`), never an exception (3.8 style, 4.12, 14.6).
- `Parts_Store` is the one place that touches `localStorage`; every call is wrapped in `try { } catch { }` and degrades to the session-only or "could not read" paths described above (7.7, 7.8) rather than propagating.
- `app/check/paste-flow.tsx` and `app/parts/add-flow.tsx` wrap calls into `src/ownparts` the same way `Result()` already wraps `readPastedPlan`/`planVerdict` — a try/catch around the whole computed `useMemo` that falls back to a Plain_Sentence and keeps `text`/`picks` state (14.6), the existing pattern in `Result()`'s catch block.
- The `REFUSED_*` path (4.8, 4.10) is rendered as a stopped flow with no workaround link, reusing the visual treatment `problemText`/`checkPicture` already give `REFUSED_VOLTAGE`/`REFUSED_HAZARD` for plans, so the refusal "look" is consistent across the app without new UI code for it.

## Testing Strategy

PBT applies: the module is pure data transformation (parsing, schema mapping, round-trip codecs) with a large input space, exactly the profile `testing.md` asks for property tests. fast-check is already the project's PBT library (`tests/property/`, `fcParams()` for ≥500 local / seeded runs). Each property above gets one file `tests/property/own-parts-o<N>-<slug>.property.test.ts`, tagged `Feature: own-parts, Property <N>: <text>`, using `fcParams()`.

New arbitraries in `tests/property/arbitraries/own-parts.ts`: `arbPartSketch()` (valid sketches with a sensible `supply` range, with knobs to bias toward I2C/digital/analog-only and toward hazard/claim words in `notes` for Property-adjacent example tests), `arbDuplicateLabelSketch()` / `arbEmptyLabelSketch()` (mutators for Property 4), `arbInvalidSupplySketch()` (mutators that set `supply` to `null`, drop one bound, or make `min_v`/`max_v` non-finite, zero, negative, equal, or reversed, for Property 11), `arbChatWrapped(json)` (wraps one JSON value in random fences/chat text for Properties 5 and 6), `arbNonSketchJson()` (decoys for Property 6).

Unit/example tests (one passing + one failing case per non-property acceptance criterion, per `testing.md`'s "Example tests" section):

- Part_Prompt_Builder: with/without an `UnknownEntryInput`; generated-doc-matches-committed-file test for `docs/part-prompt.md`.
- Sketch_Reader: the three Plain_Sentence branches (no JSON, plan pasted instead, truncated JSON) as fixed examples.
- Sketch_Checker: one example per `OWN_PART_*` code (pin count, no-power, I2C-no-address, supply-range-missing, supply-range-invalid, role-unknown, the two REFUSED_ branches, the body-colour note).
- Card_Mapper: the FC-51 fixture end to end (5.23) — asserts the exact three pins `VCC`/`GND`/`OUT` in order, `interface.type === "digital"`, `active_level === "low"`, `trust.level === "imported"`.
- Parts_Store: save → save-same → list length 1 (7.3); save 21st card refused (7.9); remove (7.4); `localStorage` thrown-error fallback (7.8) with a mocked storage.
- `mergeLibrary`: built-in id wins over same-named Own_Card (8.2); empty Own_Cards list returns the base library's cards unchanged by value (8.7, checked with reference checks on the untouched maps).
- `app/check` integration: "Add this part" appears only on `PART_NEEDS_IDENTIFY` problems (1.1); pasted text and variant picks survive opening/closing the add flow (1.6); the Requirement 9 replacement changes exactly one `parts[]` entry and no `connections[]` entries (9.3); removing a saved Own_Card then re-checking the same plan text reproduces the original blocker (9.7).
- Requirement 13 end-to-end (Playwright, extending the existing judge-path style, no network calls asserted): paste the plan fixture → blocked on `PART_NEEDS_IDENTIFY` → add flow → paste the FC-51 fixture text wrapped in chat → save → plan re-checks clean → `/sheets/plan` renders the sensor, LED and resistor (13.3–13.5).

Property-test configuration: minimum 100 iterations (fast-check `fcParams()` already floors at 500 locally / more in CI, exceeding the minimum); each test file carries the `Feature: own-parts, Property N` tag comment required by the workflow.

Not using PBT for: UI rendering of `Part_Block`/My_Parts_Page (snapshot-free DOM assertions via Testing Library, per `testing.md`'s "No snapshot tests of whole SVGs/DOM" — geometry/content facts only), the hook's shell command (smoke test: the hook JSON parses and names an existing script), and `localStorage` wiring (example tests with a mocked storage, since the behaviour is one-shot I/O wiring, not a universal property).
