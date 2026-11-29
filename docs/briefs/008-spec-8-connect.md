# Brief 008 — spec 8: IGOR for AI tools, and the Kiro story (`connect`)

Written by Claude (director) for Kiro. Kiro writes the spec and stops. Claude agents implement from `tasks.md`. Arun approves.

**Rules decide, for every agent too.** Kiro built IGOR from specs, and with this spec Kiro can call IGOR while it builds someone's hardware project. The story for the judges: install the **breadboard-verified** Power in Kiro and ask for a plant alarm; Kiro writes `hardware/igor-plan.json`, calls `check_plan` and applies the fixes; change a pin constant by hand and the pin-sync hook stops the agent at once.

No tool marks anything verified, and every result says which data is unverified. Any page this spec adds leads with the breadboard drawing, and its text is one sentence.

## Read first

- Steering: `product.md` ("Rules decide"), `structure.md` (`src/connect`, `app/api/mcp`, `power/breadboard-verified/`), `tech.md` (the MCP row), and `testing.md` (P14 and "Hooks that run tests").
- `docs/igor-prompt.md` and `src/render/igor-prompt.ts`.
- The public APIs: `src/parts/index.ts` (`findByText`, `findById`, `validateDocument`, `runIntegrityChecks`, `serializeDocument`), `src/rules/index.ts` (`checkPlan`, `acceptFixes`) and `src/planner/index.ts` (`planBuild` lands with planner task 6).
- Brief 006, item 5: the pin-constant parser in `src/connect` that both specs share.
- `.kiro/settings/mcp.json` (Context7, Playwright) and `.kiro/hooks/*.kiro.hook`. On Arun's laptop the hooks are parked in `.kiro/hooks-paused/` (brief 002).

## What to build

1. **The IGOR prompt.** `igorPrompt(library, profile)` is pure and generates the block between `PARTS` and `END PARTS`, plus the pin lists, from `data/`, as `docs/igor-prompt.md` describes. A stale test fails when the committed file differs from the generator, or when the prompt grows past 1 300 words. The home page's **Copy the IGOR prompt** keeps reading the file.
2. **IGOR's MCP server.** It is stateless, needs no login, and calls only `src/parts`, `src/rules` and `src/planner`. Handlers live in `src/connect/tools/*.ts` as pure functions, `(input, library, profile) → result`. Two thin transports call them: `app/api/mcp/route.ts` (Streamable HTTP, `mcp-handler`) and `scripts/mcp-stdio.ts` (`npm run mcp:stdio`, added to `.kiro/settings/mcp.json` as `igor`). Tool names follow `tech.md` where it names one:
   - **`check_plan`** (findings with code, sentence and fix id) and **`apply_fixes`** (the revised plan and the findings that remain);
   - **`find_part`**, **`get_part`**, **`get_board`**; **`validate_part_card`** (schema and integrity issues for a draft card; it never returns a trusted card);
   - **`create_build`** (the `BuildGuide`; registered only once `planBuild` exists) and **`pin_sync_check`** (pin constants in firmware source, or a run config, against an IGOR plan; each mismatch is a blocker, P14).

   `tech.md` also lists `identify_part`, `import_part` and `get_build`. The first two need AI calls (specs 7 and 9), and `get_build` needs storage. List all three as "later, decision for Arun" in `requirements.md`, and do not edit steering.
3. **Results.** Every result has the same envelope: `{ igor_version, data_hash, unverified: [{ ref | id, fact }], result }`, where `data_hash` is the hash of the library. Each tool has an input and an output JSON Schema in `data/schemas/mcp/`. They are published as the tool's input and output schema where the SDK supports it; check with Context7. A refusal (mains, over 12 V and the rest) is a result with the reason, never a workaround. A bad input gives a schema error result and never throws.
4. **Limits.** Request body at most 64 KB, and a per-IP token bucket kept in memory on each instance (state its limits in `design.md`). No database or paid service without Arun.
5. **The Kiro Power `breadboard-verified`.** It lives in `power/breadboard-verified/`, in the Agent Plugins format:
   - **`plugin.json`** (name, description, version, keywords) and **`mcp.json`** (the deployed `/api/mcp` URL, with the stdio command as an alternative).
   - **`skills/igor-workflow/`:** ask for an IGOR Plan or write one into `hardware/igor-plan.json`; run `check_plan`, then `apply_fixes`; generate pin constants only from the plan; follow the gates in order (unpowered meter checks, plug in, self-test); never say the hardware works without the meter and self-test gates; never set `verified`.
   - **A pin-sync hook:** when a file with firmware pin constants (`**/*.ino`, `**/*.h`, `**/*.cpp`, `**/*.py`) or `hardware/igor-plan.json` is saved, the agent calls `pin_sync_check` and reports any mismatch as a blocker. If a plugin cannot carry a hook, the skill tells the person to copy it into `.kiro/hooks/`. Test it on `tests/fixtures/power-project/` (a plan plus its `sketchFor` output) with one constant changed on purpose.
6. **The repo's own hooks, in the current format.** They are command hooks, so they spend no agent credits: `data/` runs `npm run validate:data`; `src/rules/` or `data/recipes/` runs `npm run test:property`; `docs/contracts/`, `src/bridge/` or `firmware/` runs `npx vitest run tests/contract` and `npm run firmware:test`. Remove the old-format files from `.kiro/hooks/` in the same commit. Edit `.kiro/` only as this item says.

## Format notes (from web search on 2026-11-29; the page bodies could not be read, only the titles)

- **Powers.** The Kiro docs have "Powers", "Create powers" and "Install powers" pages under `kiro.dev/docs/powers/`. The older layout is a `POWER.md` with an `mcp.json` (seen in `kirodotdev/powers`, `power-builder/POWER.md`). Two public pull requests, "Modernize Kiro power to the Agent Plugins format" (codescene-oss/codehealth-mcp #389) and "feat(power): adopt Agent Plugins format for the Kiro powers directory" (depper-IA/kommo-kiro-power #11), plus "feat: Add Agent Plugins root manifest and mcp.json" (firebase/agent-skills #239), confirm that the current format has a root manifest and an `mcp.json`.
- **Not confirmed:** where the manifest sits and which fields it needs; how a skill is laid out (`skills/<name>/SKILL.md` is assumed); and whether a plugin can carry hooks.
- **Hooks.** Kiro has "Hooks — What's new in 1.0 (IDE 1.x)" and "Hook types" pages, plus CLI v3 "Hooks" and "Hooks migration" pages, so the hook format changed. The repo's files are the old shape: `version: "1"`, `when.type: "fileEdited"` with `patterns`, and `then.type: "runCommand"`. The new file name, extension and fields are **not confirmed**.
- **Kiro:** check each unconfirmed point in your own documentation before you write `design.md`. Make one hook through the hooks UI and copy the shape it saves. Write what you found, with the page title, into `design.md` and `docs/kiro-log.md`.

## Module shape

`src/connect` imports only the public APIs of `src/parts`, `src/rules` and `src/planner`, and nothing in those three imports it. Handlers have no clock, randomness, fetch or file access; the transports load `data/` and pass it in. `app/api/mcp` and the stdio script hold no logic. New dependencies are `mcp-handler` and `@modelcontextprotocol/sdk` (the MCP server, as `tech.md` already names it), pinned exactly, with the reason given in the report.

## Properties this spec owns

- **P14, tool half:** for every example plan and for generated plans, `pin_sync_check` on the plan's own generated sketch (brief 006) and run config reports in sync. Changing any single pin constant gives exactly one mismatch, and that mismatch names the pin. File: `tests/property/p14-pin-sync-tool.property.test.ts`.
- **C1 Schema-valid results:** for every tool, on valid inputs and on random garbage, the output validates against its published schema.
- **C2 Pure and deterministic:** the same input gives a deep-equal output, twice and over both transports.
- **C3 No trust gained:** no output contains `verified: true` unless the same card in `data/` or the input already had it. Imported data always appears in `unverified`.
- **C4 Same rules:** `check_plan` returns exactly what `checkPlan` returns for the same plan, so an agent gets no special path.
- **C5 Boundary:** a scan in the style of `src/lab/boundary.test.ts` covers the imports, and confirms there are no `fetch`, clock or random calls and no trust writes in `src/connect`.

Property tests use `fcParams()`.

## Rules that apply to every task

These are the rules in `docs/briefs/002-spec-2-rules-and-recipes.md`, "Rules that apply to every task", with `src/connect` in place of `src/rules`. In addition, the MCP route makes no AI call, and problem codes stay stable API (`structure.md`).

## Working method

1. Kiro writes `.kiro/specs/connect/requirements.md` in EARS form, with each property above as a tagged acceptance criterion. Each requirement that is already met says so.
2. Kiro runs **Analyze Requirements**, takes the stricter option each time, and records the questions and answers in `requirements.md` and in `docs/kiro-log.md`.
3. Kiro writes `design.md` (each property with its oracle, the tool table with its schemas, and the confirmed Power and hook formats) and `tasks.md`: 8 task groups or fewer. Each task names its files, exported signatures, tests and requirement ids.
4. Commit `chore(spec): add connect spec [spec connect]`, run `git pull --rebase --autostash origin main`, and push.
5. **STOP.** Kiro runs no task. Claude agents implement from `tasks.md`.

## Done when (for the implementers)

- The gate passes, and P14 (tool half) and C1 run at least 500 cases.
- An in-process test calls `app/api/mcp/route.ts`: it lists the tools, checks `ultrasonic-no-divider`, applies the fixes, and gets a plan with the divider.
- Kiro on Arun's laptop lists the `igor` server tools from `.kiro/settings/mcp.json`, and the Power installs from `power/breadboard-verified/`. Arun logs both in `docs/kiro-log.md`.
- Saving the fixture project with a pin constant changed on purpose fires the pin-sync hook and reports the mismatch. Each repo hook fires on its own trigger.
- Every task is ticked, and `docs/kiro-log.md` has the spec entry and one entry per task group.
