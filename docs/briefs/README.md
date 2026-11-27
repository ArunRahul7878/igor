# Director briefs

How IGOR gets built: **Kiro builds. Claude directs and checks. Arun decides and does the hands-on work.**

This folder is the paper trail. It is public on purpose: anyone reading the repo can see what was asked of Kiro, what Kiro produced, and what was sent back.

## Who does what

| | Does | Does not |
|---|---|---|
| **Kiro** (IDE) | Specs: requirements → requirements analysis → design with correctness properties → tasks. All application, test and firmware code. Property-based tests. Hooks. MCP use. The Power. Bugfix specs when a property test finds a counterexample. | Mark a part card verified. Change a locked decision without a brief saying so. |
| **Claude** (outside Kiro) | Writes each brief. After each checkpoint: pulls the repo, runs install, data validation, tests, property suite and build on a clean Linux machine, reads the diff and the spec files, opens the deployed site, and writes a review. Researches and drafts part data (cards, recipes, board profiles) and documents. | Write application, test or firmware code. If something is broken, the fix goes back to Kiro as a brief or a bugfix spec. |
| **Arun** | Pastes briefs into Kiro, approves Kiro's requirements, design and tasks, wires real hardware, does the hand checks, films, and makes every product decision. | — |

What was drafted outside Kiro is listed honestly in `docs/kiro-log.md` and will be stated in the submission write-up.

## The loop

1. **Brief.** Claude writes `docs/briefs/NNN-<slug>.md`: goal, which Kiro feature to use (spec, vibe session, bugfix spec, hook), the prompt to paste, and the checks that define done.
2. **Build.** Arun opens a new Kiro session and pastes the prompt. For a spec, he reviews and approves each phase. Kiro runs the tasks.
3. **Commit and push.** Kiro commits after each finished task group and pushes to `main`. Vercel deploys on every push.
4. **Checkpoint.** Arun says "checkpoint" to Claude (or Claude checks at the agreed time).
5. **Review.** Claude writes `docs/briefs/NNN-review.md`: what passed, what failed with the exact command and output, anything that drifted from the plan, and the next brief. Failures come first in the next brief.
6. Repeat. One brief is one to three hours of Kiro work, never a whole day.

## Rules for briefs

- A brief names the spec it belongs to and the properties (P1 to P14) it must leave green.
- A brief never asks Kiro to skip its own workflow. Specs go requirements-first; requirements get analysed before design; design carries correctness properties; tasks include the property tests.
- Where Claude drafted a requirements file in advance (spec 2), the brief gives it to Kiro as input. Kiro analyses it, corrects it, and owns it from then on.
- Every review records at least one thing Kiro did well and one thing that was sent back, with the commit hashes, in `docs/kiro-log.md`.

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
