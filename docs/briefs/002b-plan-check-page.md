# Brief 002b — first visible slice: the plan check page

Written by Claude (director). Kiro builds. Do this in a normal (Vibe) session, not a spec. Keep it small: it exists so Arun can see IGOR work on his phone. Start only after spec `rules-and-recipes` is finished and pushed.

## What to build

A page at `/check` on the existing Next.js app.

1. Three buttons, one per example plan in `data/plans/examples/` (plant alarm, weather station, ultrasonic distance), and a text box to paste an IGOR Plan JSON.
2. Choosing a plan runs the rule check from `src/rules` in the browser against the library in `data/` and shows:
   - a one-line verdict: how many Blockers, Warnings and Notes;
   - one card per finding: severity, plain-language title, the parts and pins involved, why it matters in one sentence, and the Fix if there is one (for example "add a 2.2 kΩ / 3.3 kΩ divider on ECHO");
   - a banner when any card in the plan is unverified, saying extra checks were added.
3. An **Apply fixes** button that applies every offered Fix, re-runs the check and shows the result as "Revision A", with a short "what changed" list.
4. Pasted JSON that fails the schema shows the schema issues, not a crash.
5. Link to `/check` from the home page.

## Rules

- No rule logic in the page. Call the public API of `src/rules` and `src/parts`. If a small adapter is needed, put it in `src/render/check-view.ts` as a pure function with a unit test.
- No AI calls, no server routes, no new dependencies. Data is imported at build time.
- All text comes from the check result (codes, parts, values). Do not hard-code findings for the example plans.
- Must read well on a phone: one column, large type, dark background, a single accent colour, severity shown by both colour and a word.
- Never set `verified`, never tick a hand check.
- Shell and test rules of brief 002 apply. One commit: `feat(app): add plan check page [brief 002b]`, then push. Vercel deploys from `main`.

## Done when

`npm run validate:data`, `typecheck`, `lint`, `test` and `build` pass, the commit is pushed, and the ultrasonic plan on `/check` shows the 5 V ECHO finding with its divider Fix and comes back clean after **Apply fixes**. Write what each of the three plans shows into `docs/kiro-log.md`.
