---
inclusion: always
---

# Workflow

IGOR is built by Kiro, directed by written briefs, and reviewed independently after every checkpoint. Read #[[file:docs/briefs/README.md]] once per session.

## Working from a brief

- Work arrives as a brief in `docs/briefs/NNN-<slug>.md`. Do what the brief says and nothing beyond it. If the brief conflicts with a steering file, stop and say so.
- Reviews arrive as `docs/briefs/NNN-review.md`. Fix every failed item in a review before starting new work.
- Locked decisions live in the steering files and the build plan. Do not reopen them. If one looks wrong, say why and wait.

## Specs

- One spec per module, named as in `structure.md`. Requirements first, in EARS form.
- After requirements, run requirements analysis and resolve its findings before design.
- The design states correctness properties. Each traces to requirements and to one of P1 to P14 in `testing.md` where it applies.
- Tasks include the tests for the behaviour they implement. A task is not done until its tests pass.
- When a property test finds a counterexample, open a bugfix spec for it. Do not patch around it and do not weaken the property.

## Commits

- Commit after each finished task group. Push to `origin main` after each commit.
- Message form: `type(module): what changed [spec <name> task <n>]`, for example `feat(parts): load and validate library [spec parts-and-schemas task 2]`.
- Never commit `.env*` files, API keys or `node_modules`. Never add `.kiro` to `.gitignore`.
- Before committing: `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`.

## The log

Append to `docs/kiro-log.md` at the end of each session: date, spec and tasks, which Kiro features were used, anything surprising, and every property-test counterexample with its shrunk input and the fix. Write only what happened.

## Things only a person does

- Marking a part card verified, ticking a hand check, or writing a hand-check result. When Arun reports a result, record it with his name and the date.
- Product decisions, anything on real hardware, and anything that spends money.
