# Director briefs

How IGOR gets built: **Kiro writes every spec. Claude directs, builds and checks. Arun decides and does the hands-on work.** That is what has happened since 29 Nov; the first plan (27 Nov) was "Kiro writes all code" and it held only for specs 1 and 2 (see the correction entry at the end of `docs/kiro-log.md`).

This folder is the paper trail. It is public on purpose: anyone reading the repo can see what was asked of Kiro and how work was handed on.

## Who does what

| | Does | Does not |
|---|---|---|
| **Kiro** (IDE) | Writes every spec: requirements, requirements analysis, design with correctness properties, tasks. Implemented specs 1 and 2 in full, including their property-based tests (it also created the two bootstrap hooks; Arun added `.kiro/settings/mcp.json` by hand). Findings from its own property tests become fixes in the same spec. | Did not implement specs 3 to 5: Kiro credits ran low, so those were written by Kiro and stopped. Has not yet reviewed any Claude-built code. Never marks a part card verified. |
| **Claude Sonnet and Opus agents** (outside Kiro) | Implement later specs from Kiro's own `tasks.md` (planner groups 1 to 5, parts of the Virtual Lab), and build pages, firmware and the board link from director briefs. Each such entry in `docs/kiro-log.md` starts "Built by a Claude ... agent (not Kiro)". | Mark a card verified; set a hand check done. |
| **Claude Fable director session** | Writes the briefs, assigns the agents, reviews each result on a clean clone. Also, while Arun was away, Claude sessions operated Kiro's window: pasted briefs, answered Analyze Requirements questions with the stricter option, approved or denied Kiro's shell commands (log, operator note). | Write application code itself. |
| **Arun** | Decides, approves spending, approves Kiro's spec phases when present, and does every hardware and hand check. | Marks nothing verified without a meter reading. |

Commits made by Claude sessions carry a `Co-Authored-By: Claude Fable 5.2` trailer on nine early commits even though Claude Sonnet or Claude Opus agents wrote that code; the trailer names the director session. See "Correction: commit attribution" in the log. History was not rewritten.

What was drafted outside Kiro is listed in `docs/kiro-log.md` and in the submission write-up.

## The loop

1. **Brief.** Claude writes `docs/briefs/NNN-<slug>.md`: goal, which Kiro feature to use (spec, vibe session, bugfix spec, hook), the prompt to paste, and the checks that define done.
2. **Build.** For a Kiro spec, Kiro works in a session in which the brief is pasted (by Arun, or by a Claude session operating Kiro's window while he was away) and each spec phase is approved. Kiro runs the tasks for specs 1 and 2. For later specs and for pages and firmware, a Claude agent builds from Kiro's `tasks.md` or from the brief.
3. **Commit and push.** Kiro commits after each finished task group and pushes to `main`; Claude agents push their own work. Vercel deploys on every push.
4. **Checkpoint.** Arun says "checkpoint" to Claude (or Claude checks at the agreed time).
5. **Review.** Claude pulls a clean clone, runs the gate, reads the diff and the spec files, and records the result. There are no separate review files in this folder: reviews were given to Kiro as director notes pasted into its chat, and as follow-up briefs (for example `003c-planner-reconciliation.md`). Failures come first in the next brief.
6. Repeat. One brief is one to three hours of work, never a whole day.

## Rules for briefs

- A brief names the spec it belongs to and the properties (P1 to P14) it must leave green.
- A brief never asks Kiro to skip its own workflow. Specs go requirements-first; requirements get analysed before design; design carries correctness properties; tasks include the property tests.
- Where Claude drafted a requirements file in advance (spec 2), the brief gives it to Kiro as input. Kiro analyses it, corrects it, and owns it from then on.
- Results are recorded in `docs/kiro-log.md` with the commit hashes.

## Checkpoint commands (what Claude runs)

```
npm ci
npm run validate:data
npm run typecheck
npm run lint
npm test
npm run test:property
npm run build
```

Plus, once they exist: `npm run test:contract`, `npm run test:e2e`, and `pio run -d firmware`.
