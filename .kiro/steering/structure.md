---
inclusion: always
---

# Structure

```
.kiro/
  steering/            product, tech, structure (always) + 4 scoped files
  specs/               one folder per spec (see below)
  hooks/               library, rules, protocol, judge-path, pin-sync
  settings/mcp.json    IGOR's own MCP server, Context7, Playwright
app/                   Next.js routes and pages only; no domain logic
  api/mcp/             MCP endpoint (mcp-handler)
  api/ai/              parse, plan, import, identify, explain
  build/[id]/          guide + step player
  lab/                 Virtual Lab
  pack/[id]/           print pages (wiring pack)
src/
  parts/               load + validate cards and board profiles; lookup by id, alias, marking
  rules/               generic interface rules, recipe engine, electrical rule check, worst-case analysis
  planner/             plan -> pins -> layout -> stages, steps, gates, fault signatures
  render/              SVG modules drawn from cards, step player, print pages
  lab/                 DC solver, virtual meter, fault injector, simulated devices
  bridge/              Web Serial, esptool-js, firmware protocol client
  ai/                  prompts, schema-checked calls, cache, quota
  connect/             IGOR prompt builder, MCP tool handlers, Power packaging
data/
  schemas/             common, part-card, board-profile, recipe, igor-plan
  boards/              one JSON per board profile
  parts/               one JSON per part card
  recipes/             one JSON per recipe
  plans/starters/      the six starter builds
  plans/examples/      example and test plans
  trees/               identification trees (spec 9)
  third-party/         imported catalogs, each with its licence
firmware/              PlatformIO project (C++)
power/breadboard-verified/   Kiro Power: plugin.json, skills/, mcp.json
public/firmware/       precompiled binary + manifest.json
docs/
  contracts/firmware-serial-protocol.md
  igor-prompt.md
  kiro-log.md
tests/
  property/            fast-check suites, one file per property (P1..P14)
  contract/            protocol contract tests (host side, against a fake board)
  e2e/                 Playwright, including judge-path.spec.ts
  fixtures/            plans, cards and faults used by tests
```

## Specs (one Kiro spec per module)

| # | Folder | Module(s) |
|---|---|---|
| 1 | `parts-and-schemas` | `data/schemas`, `src/parts` |
| 2 | `rules-and-recipes` | `src/rules`, `data/recipes` |
| 3 | `planner` | `src/planner` |
| 4 | `render-guide-print` | `src/render`, `app/build`, `app/pack` |
| 5 | `virtual-lab` | `src/lab`, `app/lab` |
| 6 | `firmware-and-bridge` | `firmware/`, `src/bridge` |
| 7 | `ai` | `src/ai`, `app/api/ai` |
| 8 | `connect` | `src/connect`, `app/api/mcp`, `power/` |
| 9 | `identification-trees` | `data/trees`, identify flow |

## Dependency direction

```
parts  <-  rules  <-  planner  <-  render
                         ^           ^
                        lab        app/
bridge, ai, connect  ->  may import parts, rules, planner; never the reverse
```

- `parts` imports nothing from `src/`.
- `rules` imports only `parts`.
- `planner` imports `parts` and `rules`.
- `lab` imports `parts`, `rules`, `planner`.
- `render` imports `parts`, `rules`, `planner`, `lab` (module order: parts → rules → planner → lab → render; director decision, 2026-11-29). The breadboard model (holes, strips, rails) lives in `planner` and `lab` and `render` use it.
- Nothing in `parts`, `rules`, `planner`, `lab` imports from `bridge`, `ai`, `connect` or `app`.
- `app/` wires things together and holds no electrical logic. If a page needs a number, it asks a module.

## One source of truth

- A **plan** (`igor-plan.schema.json`) carries intent only: parts, pin-to-pin connections, behaviour.
- The **build** is derived from the plan by `planner`: pin assignment, breadboard layout, stages, steps, gates, fault signatures. It is never edited by hand and never stored as truth; store the plan and its revision, regenerate the build.
- Screen guide, PDF pack, Virtual Lab and firmware config all read the same build object. If two of them could disagree, that is a bug in structure, not in data.

## Naming

- Files and ids: `kebab-case`. A card's file name is its `id` plus `.json`.
- TypeScript: `camelCase` functions, `PascalCase` types. Types generated from schemas live in `src/parts/generated/` and are not edited.
- Problem codes: `UPPER_SNAKE` (`STRAPPING_PIN`, `LEVEL_5V_ON_3V3`). Codes are stable API: the UI, MCP clients and tests key on them.
- Refs in plans: `U1`, `DS1`, `R2`, `SW1`, `LED1`, `BZ1`. Board pins: `board.D21`, with the label exactly as printed.
- Tests sit next to the code as `*.test.ts`, except property, contract and e2e suites, which live under `tests/`.

## Where new things go

- New part: a JSON card in `data/parts/`. No code.
- Part that is genuinely special: a recipe in `data/recipes/`, referenced from the card. Still no code.
- New board: a JSON profile in `data/boards/`. No code.
- New generic electrical rule: `src/rules/`, with a requirement in spec 2 and a property test.
- If you find yourself writing `if (part.id === ...)` anywhere in `src/`, stop: it belongs in a card or a recipe.
