# Brief 001 — Bootstrap the repo, then spec 1 (parts and schemas)

**Date:** Sat 28 Nov 2026 · **Owner spec:** `parts-and-schemas` · **Properties to leave green:** P10, P11
**Done when:** every command in the checkpoint list of `docs/briefs/README.md` up to `npm run build` passes on a clean clone, and the site is live on Vercel.

## Before pasting anything (Arun, no credits needed)

1. In Kiro, click **Manage** in the blue Restricted Mode bar and trust the `igor` folder.
2. Source Control panel → **Initialize Repository** → commit everything with the message
   `chore: kickoff pack (steering, schemas, part data, spec 2 draft, protocol contract; drafted with Claude)`
3. **Publish to GitHub** → public repository, name `igor`.
4. Tell Claude the repo is up. Claude links it to Vercel.
5. When Kiro asks to run commands, allow `npm`, `npx`, `git` and `node` for this workspace.

## Part A — bootstrap (Kiro chat, Vibe mode)

Paste this:

```text
Read #README-kickoff.md and every file in .kiro/steering/ first.

Bootstrap this repository exactly as .kiro/steering/tech.md and structure.md describe. Do not write any domain logic yet.

1. Next.js (App Router) + TypeScript strict + Tailwind, in the repo root. Use the Context7 MCP server to check the current setup steps instead of relying on memory. Keep the existing .kiro, data and docs folders untouched.
2. Tooling: Vitest + fast-check, ESLint, Ajv (2020-12 build) + ajv-formats, json-schema-to-typescript.
3. npm scripts: dev, build, typecheck, lint, test, test:property, validate:data.
   - validate:data validates every JSON file under data/boards, data/parts, data/recipes and data/plans against its schema in data/schemas (resolve the common.schema.json references), prints one line per file, and exits non-zero on any error.
4. Create the empty module folders from structure.md under src/ with an index.ts each, and tests/property, tests/contract, tests/e2e, tests/fixtures.
5. A plain home page that shows the IGOR name, the tagline from product.md, and the count of part cards and board profiles found in data/ at build time. No styling effort yet.
6. .kiro/settings/mcp.json with the Context7 and Playwright MCP servers.
7. Two agent hooks in .kiro/hooks:
   - when a file under data/ is saved, run npm run validate:data;
   - when a file under src/ or tests/ is saved, run the related Vitest tests.
8. README.md: what IGOR is (from product.md), how to run it, the MIT licence, and a "Built with Kiro" section that we will fill in as we go.
9. Append a dated entry to docs/kiro-log.md saying what you set up.

Finish by running npm run validate:data, npm run typecheck, npm run lint, npm test and npm run build. Fix anything that fails. Then commit with a clear message and push to origin main.
```

## Part B — spec 1 (Kiro, Spec mode, requirements first)

Start a new spec named `parts-and-schemas` and paste this as the feature description:

```text
Spec 1 of IGOR: the parts library (src/parts and data/schemas). Read .kiro/steering/parts-library.md and structure.md first. The JSON Schemas in data/schemas and the data files in data/ already exist and are the source of truth.

Build a pure TypeScript module (no React, DOM, Node-only APIs, network, clock or randomness) that:

1. Loads a Library from JSON: part cards, board profiles, recipes. Validates each against its schema with Ajv and reports every failure with the file and JSON path. Types come from the schemas via json-schema-to-typescript into src/parts/generated; no hand-written duplicate types.
2. Enforces library integrity beyond the schemas, each as its own named check:
   - a card's id equals its file name; ids are unique;
   - exactly one variant has default: true; every variant pin_order is a permutation of the card's pin ids;
   - every probe point "pin:<id>" in a meter check names a real pin of the card or one of its variants; every expect_by_variant key is a real variant;
   - every recipe a card references exists, and every recipe's applies_to parts and variants exist;
   - every hosts.pin_map value is a real pin;
   - every self_test.command is in the list of firmware commands in docs/contracts/firmware-serial-protocol.md (keep that list in one exported constant);
   - board profile: headers match the pin table in order; no GPIO appears twice; no flash GPIO is on a header; strapping GPIOs are never class "safe"; input-only pins have no output or pull-up roles; assignment_order contains only class "safe" pins; analog_pins are all ADC unit 1.
3. Looks parts up by id, by alias (case-insensitive) and by marking text, returning all matches so the caller can ask the user when there is more than one.
4. Resolves a pin name written in a plan to a pin id through id, label and label_variants, case-insensitive, for a given card and variant (variant "pins" replaces the default pin list).
5. Parses component values ("220R", "2.2k", "4k7", "470uF", "100nF") to numbers with units, and formats them back.
6. Serialises a plan, card, board profile or recipe to canonical JSON (stable key order) so that save → load → save is byte-identical.
7. Adds two fields to the part card schema, with a migration of the existing cards: an optional "hazard" marker (mains, lithium-cell, charger) and an optional "off_at_power_up" boolean for loads that must stay off during reset.

Correctness properties that must appear in the design and be implemented with fast-check:
- P10: for every valid plan, save → load → save returns an identical document.
- P11: every card in data/parts passes the schema, and for every schema-valid card (generated, not only the real ones) save → load → save returns an identical document.
- Value parsing: format(parse(v)) is canonical and parse(format(x)) equals x for every representable value.
- Pin resolution: resolving any label or label_variant in any letter case returns the pin it belongs to, and never a different pin.
- Trust: no generated card with verified: true passes validation unless level is "verified", verified_by is non-empty and every hand check is done.

Rules: never set verified: true on any card, never tick a hand check. Use requirements-first. After generating requirements, run Analyze Requirements and fix what it finds before moving to design. Each task that implements behaviour must include its tests. Commit after each finished task group and push.
```

Then: review and approve requirements → run **Analyze Requirements** → design (check it lists the correctness properties above) → tasks → run all tasks.

## Notes for Arun

- Use the **Auto** model for Part A and for running tasks; switch to a stronger model only for the design phase of Part B if Auto's design looks thin.
- If Kiro's requirements leave out anything from the list above, tell it which item is missing rather than editing the file yourself. The point is that Kiro owns the spec.
- If Kiro wants to change a schema beyond item 7, stop and ask Claude first.

## What Claude checks at the checkpoint

- Clean clone: `npm ci`, `validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build`.
- `.kiro/specs/parts-and-schemas/` has requirements, design and tasks; the design lists the properties; tasks are ticked.
- Property tests really generate inputs (not just the eleven real cards) and at least 500 runs each.
- Breaking a card on purpose (wrong pin in a probe point, two default variants, verified without a name) makes `validate:data` fail with a readable message.
- No domain logic leaked into `app/`; `src/parts` imports nothing from the rest of `src/`.
- The Vercel deployment is green and the home page shows 11 cards and 1 board.
