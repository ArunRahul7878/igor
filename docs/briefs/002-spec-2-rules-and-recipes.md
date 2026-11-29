# Brief 002 — wrap up spec 1, then spec 2 (rules and recipes)

Written by Claude (director). Kiro builds. Arun approves and decides.

## Part A — wrap up spec 1 (do this first, one commit)

1. Add `.gitattributes` with the single line `* text=auto eol=lf`, so canonical JSON stays byte-identical on Windows.
2. Commit the whole spec folder `.kiro/specs/parts-and-schemas/` (requirements, design, tasks, config). It is still untracked and the hackathon judges need it in the repo.
3. Do not commit `.vscode/`. Do not commit the move of the two hook files to `.kiro/hooks-paused/`; leave `.kiro/hooks/` in git as it is.
4. Commit as `chore(spec): commit parts-and-schemas spec and line-ending rule [spec parts-and-schemas]` and push.

## Part B — spec 2: `rules-and-recipes`

The folder `.kiro/specs/rules-and-recipes/` already holds a draft `requirements.md` (18 requirements in EARS form, tracing property tests P1–P14 from the build plan). Claude drafted it. Kiro owns it from here.

1. Open it as a requirements-first feature spec. Read the draft against `docs/contracts/`, the steering files and the finished `src/parts` API. Fix anything that no longer matches the code from spec 1 (type names, loader results, issue shapes).
2. Run **Analyze Requirements**. For each question choose the stricter, safer option and record the question and answer in `docs/kiro-log.md`. Stop and ask only when no option is safe.
3. Write `design.md` with one correctness property per property test this spec owns. Properties that belong to later specs (planner, lab, firmware) are listed as "owned by spec N" and not implemented here.
4. Write `tasks.md` in numbered groups like spec 1, then run all tasks.

### Rules that apply to every task

- `src/rules` is pure: no file access, no Node-only APIs. It may import from `src/parts` only.
- Rules decide. No AI call anywhere in `src/rules`.
- Never set `trust.verified`, never write `verified_by`, never tick a hand check. An unverified card must get at least the gates a verified card would get (P12).
- Every electrical limit comes from a part card or the board profile, never from a constant in code. Worst case means all tolerance corners (P4).
- Shell: only `npm`, `npx`, `node`, `git`, plus read-only PowerShell reads. Create, edit and delete files with the file tools.
- Tests: keep the 500-run floor in `tests/property/helpers/fc-config.ts`. No timeout above 60 000 ms. Whole `npm test` under 300 s on this laptop (do not spend effort tuning below that); report the time in each group's commit body. If a property is slow, shrink the generated documents, not the run count.
- Credits: profile with one test file, not the whole suite. Run the full gate (`validate:data`, `typecheck`, `lint`, `test`) once per task group, just before its commit.
- One commit per task group: `type(rules): what changed [spec rules-and-recipes task N]`, then push.
- Log in `docs/kiro-log.md`: each design decision that differs from the draft, and at least one real property-test counterexample with its seed.

### Done when

Clean clone passes `npm ci`, `validate:data`, `typecheck`, `lint`, `test`, `build`. The three example plans in `data/plans/examples/` run through the rule check and the report lists the expected findings (HC-SR04 echo divider on the ultrasonic plan; no false findings on the weather station).
