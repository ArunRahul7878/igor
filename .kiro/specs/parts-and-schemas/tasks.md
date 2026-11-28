# Implementation Plan: parts-and-schemas

## Overview

Implementation language is TypeScript, as in the design. The plan builds the pure `src/parts` module in small steps: schema change and generated types, value codec, canonical serializer and arbitraries, schema validator and loader, integrity checks, finder and pin resolver, round-trip and trust properties, then repository wiring.

Rules that apply to every task:

- Only `npm`, `npx`, `node` and `git` commands may be used in the shell. No other shell command is allowed.
- Never set `trust.verified` to true, never write `trust.verified_by`, and never tick (`done: true`) a hand check on any card, board or recipe in `data/`. Test fixtures that need a verified-shaped document build it in memory only.
- `src/parts` stays pure: no file access, no Node-only APIs, no imports from other folders in `src/`. File reading lives in `scripts/` and in tests.
- Each numbered group ends with a commit task. Run that task only after `npm run validate:data`, `npm run typecheck`, `npm run lint` and `npm test` all pass. Commit message form: `type(module): what changed [spec parts-and-schemas task n]`, where `n` is the group number. Then `git push origin main`.
- Property tests use fast-check with at least 500 runs, a comment `// Feature: parts-and-schemas, Property N: <title>`, and the seed taken from an env var as described in `testing.md`.

## Tasks

- [x] 1. Schema extension, generated types and data migration
  - [x] 1.1 Add the `generate:types` npm script and generate types
    - Add `generate:types` to `package.json`. It runs `json-schema-to-typescript` over `data/schemas/*.schema.json`, resolving `common.schema.json`, and writes to `src/parts/generated/`.
    - Generate `part-card.ts`, `board-profile.ts`, `recipe.ts`, `igor-plan.ts` and `common.ts`.
    - _Requirements: 1.9, 1.10, 1.11_

  - [x] 1.2 Add `hazard` and `off_at_power_up` to the part card schema
    - Edit `data/schemas/part-card.schema.json` top-level `properties` only: `hazard` enum `mains`, `lithium-cell`, `charger`, and boolean `off_at_power_up`. Change nothing else.
    - Run `npm run generate:types` so the generated `PartCard` type has both fields.
    - _Requirements: 11.1, 11.2, 11.3, 11.11_

  - [x] 1.3 Write and run the migration script
    - Create `scripts/migrate-hazard-fields.ts`, run with `npx tsx`. It reads each file in `data/parts`, sets `off_at_power_up: true` when `interface.type` is `load` and `interface.drive` is `module-has-driver` or `needs-driver`, leaves `hazard` absent, and leaves `trust` unchanged.
    - Write the output as canonical JSON (two-space indent, `\n`, one trailing newline, schema key order). Until task 3 exists, use a small local ordering helper and replace it with `serializeDocument` in task 3.2.
    - Run it, then run it again and confirm the second run changes no file (`git diff` shows no new changes).
    - _Requirements: 11.6, 11.7, 11.8, 11.9, 11.12_

  - [x] 1.4 Write migration example tests
    - In `tests/fixtures` or `src/parts` test files: every file in `data/parts` passes the part card schema; `off_at_power_up` matches the rule; `hazard` is absent; `trust` is untouched; the migration run twice on a scratch copy (in memory) is byte-identical.
    - **Property 24: Part card schema change is additive** is covered in task 7.5.
    - _Requirements: 9.1, 11.6, 11.7, 11.8, 11.10, 11.12_

  - [x] 1.5 Commit and push group 1
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass: `git add` the changed files by name, commit `feat(parts): add hazard fields and generated types [spec parts-and-schemas task 1]`, `git push origin main`.
    - _Requirements: 13.8_

- [x] 2. Value codec
  - [x] 2.1 Implement `parseValue` and `formatValue`
    - Create `src/parts/value/value-codec.ts` with `ComponentValue`, `ParseResult`, `parseValue`, `formatValue`.
    - Support multipliers `R k K M m` for ohms, `p n u µ m` plus `F` for farads, `H` for henries, multiplier-as-decimal-point forms (`4k7`, `0R47`, `2u2`), optional `Ω`/`F` symbols and whitespace.
    - Return `{ ok: false, input, reason }` for invalid, negative, zero, non-finite or more-than-3-digit-mantissa text. Never throw.
    - Build numbers through one path (integer digits and fraction digits, scaled by an exact power of ten) so equal values are `===`.
    - Format with mantissa in [1, 1000): `R`/`k`/`M` with the letter as decimal point for ohms, `pF`/`nF`/`uF` for farads.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.12_

  - [x] 2.2 Write property test for round trip
    - File `tests/property/value-codec-round-trip.property.test.ts`.
    - **Property 13: Value parsing and formatting round-trip**
    - **Validates: Requirements 7.10, 7.11**

  - [x] 2.3 Write property test for rejection
    - File `tests/property/value-codec-rejects.property.test.ts`.
    - **Property 14: Value parsing never throws and rejects invalid or out-of-range text**
    - **Validates: Requirements 7.8, 7.9**

  - [x] 2.4 Write property test for notation equality
    - File `tests/property/value-codec-equality.property.test.ts`.
    - **Property 15: Equal values parse to `===`-equal numbers regardless of notation**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.12**

  - [x] 2.5 Commit and push group 2
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(parts): add value codec [spec parts-and-schemas task 2]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 3. Canonical serializer and shared arbitraries
  - [x] 3.1 Create the shared arbitraries
    - Create `tests/property/arbitraries/` with `arbCard`, `arbBoard`, `arbRecipe`, `arbPlan(library)`, `arbPinName(pin)`, `arbComponentValue`, `arbValueText`.
    - `arbCard` covers `null` unknowns, each trust level, each interface type, variants with `pin_order`, variants with `pins`, and optional fields present and absent. Generated documents never have `trust.verified: true` unless a test builds that case on purpose in memory.
    - Pin names include digits, `+`, `-`, `_` and non-ASCII letters.
    - _Requirements: 9.3, 9.5, 12.4, 13.7_

  - [x] 3.2 Implement the canonical serializer
    - Create `src/parts/canonical/key-order.ts` (per-type key order from the schemas, unknown keys after by code point) and `src/parts/canonical/serialize.ts` with `serializeDocument(doc, kind): SerializeResult`.
    - Keep array order, use shortest number form, two-space indent, `\n`, one trailing newline, no input mutation. Return `{ ok: false, path, reason }` for `undefined`, functions, `NaN`, `Infinity` and cycles.
    - Switch `scripts/migrate-hazard-fields.ts` to `serializeDocument` and confirm that a rerun leaves `data/parts` unchanged.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.9, 8.10, 11.9_

  - [x] 3.3 Write property test for canonical form
    - File `tests/property/canonical-form.property.test.ts`.
    - **Property 16: Canonical serialization is stable, ordered, and non-mutating**
    - **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.10**

  - [x] 3.4 Write property test for non-JSON input
    - File `tests/property/canonical-rejects.property.test.ts`.
    - **Property 20: Serialization rejects non-JSON data by path, never returns text for it**
    - **Validates: Requirements 8.9**

  - [x] 3.5 Commit and push group 3
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(parts): add canonical serializer and arbitraries [spec parts-and-schemas task 3]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 4. Schema validator and loader
  - [x] 4.1 Implement the schema validator
    - Create `src/parts/schema/issues.ts` (`SchemaIssue`, `IntegrityIssue`, sort by file, path, keyword) and `src/parts/schema/validator.ts` (`validateDocument`, one Ajv2020 instance with `ajv-formats`, all five schemas registered from in-memory JSON passed in by the caller).
    - One `SchemaIssue` per Ajv error, with file, JSON Pointer path and keyword.
    - The schemas are imported as JSON modules by the caller layer, not read from disk by `src/parts`.
    - _Requirements: 1.2, 1.3, 1.4, 1.14, 1.15_

  - [x] 4.2 Implement the loader and library
    - Create `src/parts/load/library.ts` and `src/parts/load/loader.ts` with `loadLibrary(input): LoadResult`.
    - Validate all documents without stopping at the first failure, index only schema-valid documents by `id` with their file name, sort issues, compute `valid`.
    - Create `src/parts/integrity/index.ts` with `runIntegrityChecks(library)` and an empty check registry, and call it from the loader so later tasks only register checks.
    - Use generated types only; add no duplicate hand-written types.
    - _Requirements: 1.1, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.12, 1.13_

  - [x] 4.3 Write property test for order independence
    - File `tests/property/loader-order.property.test.ts`.
    - **Property 1: Loader order-independence**
    - **Validates: Requirements 1.7**

  - [x] 4.4 Write property test for schema failure reporting
    - File `tests/property/loader-schema-issues.property.test.ts`.
    - **Property 2: Schema validation reports every failure, none are missed, none are invented**
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.15**

  - [x] 4.5 Write property test for issue ordering
    - File `tests/property/issue-order.property.test.ts`.
    - **Property 3: Schema issue ordering is deterministic**
    - **Validates: Requirements 1.6**

  - [x] 4.6 Write property test for the validity flag
    - File `tests/property/loader-valid-flag.property.test.ts`.
    - **Property 4: Loader validity flag matches issue counts**
    - **Validates: Requirements 1.8**

  - [x] 4.7 Commit and push group 4
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(parts): add schema validator and loader [spec parts-and-schemas task 4]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 5. Integrity checks and trust helpers
  - [x] 5.1 Implement card and recipe checks
    - Create `src/parts/integrity/firmware-commands.ts` (`FIRMWARE_COMMANDS`, from `docs/contracts/firmware-serial-protocol.md`) and `src/parts/integrity/card-checks.ts` with `card-id-matches-file-name`, `ids-unique`, `single-default-variant`, `variant-pin-order-permutation`, `variant-ids-unique`, `pin-ids-unique`, `probe-point-pins-exist`, `expect-by-variant-keys-exist`, `card-recipes-exist`, `recipe-targets-exist`, `hosts-pin-map-valid`, `self-test-command-known`, `identify-tree-reference`, `lookalike-parts-exist`.
    - Each issue names check, file, JSON path and offending value. A card without variants has one implicit default variant.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.9, 3.10, 3.11_

  - [x] 5.2 Implement board checks
    - Create `src/parts/integrity/board-checks.ts` with `headers-match-pin-table`, `gpio-unique`, `pin-labels-unique`, `flash-gpio-not-on-header`, `strapping-never-safe`, `input-only-roles`, `assignment-order-safe`, `analog-pins-adc1`, `board-references-exist`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10_

  - [x] 5.3 Implement trust checks and reset function
    - Create `src/parts/integrity/trust-checks.ts` with `verified-has-results`, `verified-has-date`, `unverified-hand-checks-open` (warning severity).
    - Create `src/parts/trust/reset.ts` with `resetToUnverified(doc, editedFields)`. It returns a new document, and it is the only trust-changing export. No function sets `verified` to true, writes `verified_by`, or sets `done` to true.
    - _Requirements: 10.4, 10.5, 10.6, 10.8, 10.10, 10.11_

  - [x] 5.4 Register all checks in `runIntegrityChecks`
    - Register every check from 5.1 to 5.3 in `src/parts/integrity/index.ts` as one list that provides the check names and the runner, so the loader reports all issues, sorted deterministically.
    - _Requirements: 1.8, 4.10, 10.4, 10.5, 10.6_

  - [x] 5.5 Write property test for named checks
    - File `tests/property/integrity-checks.property.test.ts`, using `arbMutation(doc, check)` for single-field violations.
    - **Property 5: Each named integrity check fires exactly on its violation and reports a well-formed issue**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.10, 3.11, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9**

  - [x] 5.6 Write property test for `identify-tree-reference`
    - File `tests/property/identify-tree.property.test.ts`.
    - **Property 6: `identify-tree-reference` never reports an issue**
    - **Validates: Requirements 3.9**

  - [x] 5.7 Write property test for hand-check warnings
    - File `tests/property/hand-checks-open.property.test.ts`.
    - **Property 22: `unverified-hand-checks-open` warns exactly when a done check lacks a result**
    - **Validates: Requirements 10.6, 10.11**

  - [x] 5.8 Write property test for reset
    - File `tests/property/trust-reset.property.test.ts`.
    - **Property 23: Resetting to unverified reopens exactly the affected hand checks**
    - **Validates: Requirements 10.10**

  - [x] 5.9 Write test comparing firmware commands with the protocol doc
    - Parse the command table in `docs/contracts/firmware-serial-protocol.md` in the test (the test may read files) and assert set equality with `FIRMWARE_COMMANDS`.
    - _Requirements: 3.7, 3.8_

  - [x] 5.10 Write one passing and one failing example per integrity check
    - Table-driven file `tests/fixtures/integrity-examples.test.ts`, covering all named checks including the trust checks.
    - _Requirements: 13.6_

  - [x] 5.11 Commit and push group 5
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(parts): add integrity checks and trust reset [spec parts-and-schemas task 5]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 6. Part finder and pin resolver
  - [x] 6.1 Implement the part finder
    - Create `src/parts/find/part-finder.ts` with `findById` and `findByText`. Normalise by trim, whitespace collapse and case-fold. Match id, name, alias and marking; one reason per card with priority id, name, alias, marking; results sorted by id; empty or whitespace query returns `[]`; never throws.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9_

  - [x] 6.2 Implement the pin resolver
    - Create `src/parts/pins/pin-resolver.ts` with `resolvePin(card, variantId, rawName): PinResolution`. Use the variant's `pins` when present, else the card's; null variant means the default variant; match case-insensitively by id, then label, then `label_variants`; return `found`, `ambiguous`, `not-found` or `unknown-variant`.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11_

  - [x] 6.3 Write property test for lookup
    - File `tests/property/finder-lookup.property.test.ts`.
    - **Property 7: Lookup by id, alias or marking finds the right card, every time, in every letter case**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.6, 5.9**

  - [x] 6.4 Write property test for multiple matches
    - File `tests/property/finder-multiple.property.test.ts`.
    - **Property 8: Multiple matches are complete, ordered, and deterministic**
    - **Validates: Requirements 5.4, 5.7**

  - [x] 6.5 Write property test for empty and no-match queries
    - File `tests/property/finder-empty.property.test.ts`.
    - **Property 9: Empty query and no-match both resolve to an empty list without error**
    - **Validates: Requirements 5.5, 5.8**

  - [x] 6.6 Write property test for pin resolution
    - File `tests/property/pin-resolution.property.test.ts`.
    - **Property 10: Pin resolution finds the right pin for every name, in every case**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.11, 12.1, 12.3, 12.4**

  - [x] 6.7 Write property test for disjoint pin names
    - File `tests/property/pin-disjoint.property.test.ts`.
    - **Property 11: Pin resolution never confuses two pins with disjoint names**
    - **Validates: Requirements 12.2**

  - [x] 6.8 Write property test for ambiguity and not-found
    - File `tests/property/pin-ambiguity.property.test.ts`.
    - **Property 12: Pin resolution reports ambiguity and not-found correctly**
    - **Validates: Requirements 6.8, 6.9, 6.10**

  - [x] 6.9 Commit and push group 6
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(parts): add part finder and pin resolver [spec parts-and-schemas task 6]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 7. Round-trip, trust and schema properties
  - [x] 7.1 Write property test P10 for plans
    - File `tests/property/p10-plan-round-trip.property.test.ts`, using `arbPlan`, at least 500 runs, reporting seed and shrunk input.
    - **Property 17: P10, plans survive save, load, save unchanged**
    - **Validates: Requirements 8.6, 8.7, 9.6, 9.7**

  - [x] 7.2 Write property test for cards, boards and recipes
    - File `tests/property/canonical-round-trip.property.test.ts`.
    - **Property 18: Canonical round trip holds for cards, boards and recipes**
    - **Validates: Requirements 8.6, 8.8**

  - [x] 7.3 Write property test P11 for cards
    - File `tests/property/p11-card-round-trip.property.test.ts`, using `arbCard`, at least 500 runs, reporting seed and shrunk input.
    - **Property 19: P11, every generated schema-valid card survives save, load, save unchanged**
    - **Validates: Requirements 9.3, 9.4, 9.5, 9.6, 9.7**

  - [x] 7.4 Write property test for trust rules
    - File `tests/property/trust.property.test.ts`. Verified-shaped documents are built in memory only and never written to `data/`.
    - **Property 21: Trust, a card is never accepted as verified without a name and finished checks**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7**

  - [x] 7.5 Write property test for the additive schema change
    - File `tests/property/schema-additive.property.test.ts`.
    - **Property 24: Part card schema change is additive**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5**

  - [x] 7.6 Commit and push group 7
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `test(parts): add round-trip and trust properties [spec parts-and-schemas task 7]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 8. Public exports, validate:data and structural tests
  - [x] 8.1 Export the public surface
    - Create `src/parts/index.ts` exporting the loader, finder, resolver, codec, serializer, `resetToUnverified`, `FIRMWARE_COMMANDS`, issue types and generated types. Ensure no `any` types remain in `src/parts`.
    - _Requirements: 13.1, 13.9_

  - [x] 8.2 Extend `scripts/validate-data.ts`
    - Read `data/boards`, `data/parts` and `data/recipes`, call `loadLibrary`, print every `SchemaIssue` and `IntegrityIssue` with file name, JSON path and check name, and exit non-zero when any exist (warnings do not fail). Put the core logic in an exported function so tests can call it on fixture directories.
    - _Requirements: 13.2, 13.3, 13.4_

  - [x] 8.3 Write validate:data fixture tests
    - Fixtures for a valid set and for each fault: a probe point `pin:<id>` naming no pin, two default variants, and `trust.verified` true without `verified_by`. Expect exit 0 for the valid set and non-zero with file, path and check name for each fault. Fixtures live in `tests/fixtures` and are never copied into `data/`.
    - _Requirements: 13.2, 13.3, 13.4_

  - [x] 8.4 Write real-data regression tests
    - Load all files under `data/boards`, `data/parts`, `data/recipes`; require zero schema and integrity issues; require that no file has `trust.verified` true unless `verified_by` is non-empty and every hand check is done.
    - _Requirements: 9.1, 9.2, 10.9_

  - [x] 8.5 Write structural and export tests
    - Scan `src/parts` source (non-generated) for forbidden imports (`react`, `node:*`, other `src/` folders), `fetch`, `Date.now`, `Math.random`, and for `verified = true`, `verified: true`, `verified_by =`, `done = true` outside the reset-to-false path. Assert the exports of `src/parts/index.ts`, and that the generated `PartCard` type accepts `hazard` and `off_at_power_up`.
    - _Requirements: 1.9, 1.10, 1.12, 1.13, 1.14, 10.8, 11.11, 13.1_

  - [x] 8.6 Commit and push group 8
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(parts): add public exports and validate-data wiring [spec parts-and-schemas task 8]` and `git push origin main`.
    - _Requirements: 13.8_

- [x] 9. Final checkpoint - Ensure all tests pass
  - Run `npm test`, `npm run validate:data`, `npm run typecheck` and `npm run lint`. Ensure all tests pass, ask the user if questions arise.

## Notes

- All tasks are required, including every property test. Property tests are the point of this spec (testing.md).
- Each property test references one design property and the requirement clauses it checks.
- A counterexample found by a property test gets a regression test under `tests/fixtures/counterexamples/` and an entry in `docs/kiro-log.md`.
- No task sets `trust.verified` to true or ticks a hand check on any file in `data/`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["1.5"] },
    { "id": 5, "tasks": ["2.1"] },
    { "id": 6, "tasks": ["2.2", "2.3", "2.4"] },
    { "id": 7, "tasks": ["2.5"] },
    { "id": 8, "tasks": ["3.1", "3.2"] },
    { "id": 9, "tasks": ["3.3", "3.4"] },
    { "id": 10, "tasks": ["3.5"] },
    { "id": 11, "tasks": ["4.1"] },
    { "id": 12, "tasks": ["4.2"] },
    { "id": 13, "tasks": ["4.3", "4.4", "4.5", "4.6"] },
    { "id": 14, "tasks": ["4.7"] },
    { "id": 15, "tasks": ["5.1", "5.2", "5.3"] },
    { "id": 16, "tasks": ["5.4"] },
    { "id": 17, "tasks": ["5.5", "5.6", "5.7", "5.8", "5.9", "5.10"] },
    { "id": 18, "tasks": ["5.11"] },
    { "id": 19, "tasks": ["6.1", "6.2"] },
    { "id": 20, "tasks": ["6.3", "6.4", "6.5", "6.6", "6.7", "6.8"] },
    { "id": 21, "tasks": ["6.9"] },
    { "id": 22, "tasks": ["7.1", "7.2", "7.3", "7.4", "7.5"] },
    { "id": 23, "tasks": ["7.6"] },
    { "id": 24, "tasks": ["8.1"] },
    { "id": 25, "tasks": ["8.2"] },
    { "id": 26, "tasks": ["8.3", "8.4", "8.5"] },
    { "id": 27, "tasks": ["8.6"] },
    { "id": 28, "tasks": ["9"] }
  ]
}
```
