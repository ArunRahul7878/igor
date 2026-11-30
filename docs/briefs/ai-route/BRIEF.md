# Brief: the project box and the hosted AI route

Written by Claude (director) on Mon 30 Nov 2026, 23:55 IST. Build in Antigravity on a new branch `ai-route`, cut from `own-parts` after `docs/briefs/own-parts/FIX-ROUND-1.md` is finished and pushed. Push after each phase. Log it in `docs/kiro-log.md` as "brief by Claude, built in Antigravity".

## Why

To get a plan today a person copies a prompt, edits one line of it, pastes it into another AI and pastes the answer back. Two problems: a new person pastes the prompt without editing the "MY PROJECT" line, and a judge will not make the round trip at all. Phase 1 fixes the first with no AI. Phases 2 and 3 remove the round trip.

Two jobs only: a plan from one sentence, and a part description from photos. No chat, no streaming, no accounts, nothing stored on the server. Every AI answer goes through IGOR's existing reader and rules, exactly as a pasted answer does. The copy-prompt path stays for good and is the fallback.

## Phase 1: the project box (no AI). Push when done.

On `/check`, step 1 becomes a text box: "What do you want to build?", up to 500 characters, with an example as placeholder ("A plant alarm that beeps when the soil is dry").

- Button "Copy the prompt for my AI" copies the IGOR prompt with the person's text on the `MY PROJECT:` line. `igorPrompt` takes an optional project text; without one it keeps the placeholder, so `docs/igor-prompt.md` does not change.
- Empty box: copy nothing, show "Say what you want to build first." beside the box and put the cursor in it.
- The person's text is data. Collapse line breaks to spaces and put it only after `MY PROJECT:`.
- Step 2 (paste the answer) and the example chips stay as they are.

## Phase 2: plan from one sentence. Push when done.

**Route.** `app/api/ai/route.ts`, POST only, JSON body `{ "job": "plan", "project": string, "ownParts": [...] }`. `ownParts` is what the parts store holds, at most 8; the server runs the same checks the merged library runs and drops any that fail. The server builds the prompt itself with `igorPrompt`. It never accepts a prompt from the client, so the route cannot be used as a general AI proxy.

Answer: `{ "ok": true, "text": "<the model's answer>" }` or `{ "ok": false, "reason": "off" | "limit" | "busy" | "bad_input" }`.

**Adapter.** New pure module `src/ai/` with `fetch` passed in. Two providers, Gemini and Anthropic, called over their REST APIs with plain `fetch`. No SDK and no new package. Read each provider's current API documentation for the request shape and the image format; do not write model names from memory.

Environment variables (names only in `.env.example`, values never in the repo):

| Name | Meaning |
|---|---|
| `AI_ENABLED` | `1` turns the feature on. Anything else: route answers `off`, buttons are not shown. |
| `AI_PROVIDER` | `gemini` or `anthropic`: which one is tried first. |
| `GEMINI_API_KEY`, `AI_GEMINI_MODEL` | Gemini key and model id. |
| `ANTHROPIC_API_KEY`, `AI_ANTHROPIC_MODEL` | Anthropic key and model id. |
| `AI_LIMIT_PER_HOUR` | Requests per address per hour. Default 10. |
| `AI_DAILY_CAP` | Requests in total per day. Default 300. |

A provider with no key or no model id is treated as not there.

**Fallback.** First provider fails (not 2xx, no answer in 25 seconds, empty text) → the other one, if it is set up → `busy`. The page then shows one plain sentence and the copy-prompt button.

**Limits.** Count per address per hour and in total per day, in memory. Apply the limits only when `VERCEL_ENV` is `production`. Preview deployments and local runs have no limit: Arun tests there. In production also refuse a request whose `Origin` is not the site itself. In-memory counting is best effort; the hard stops are a Vercel Firewall rate rule on `/api/ai` and the provider's own budget, which Arun and Claude set outside the code.

**Other rules.**
- Project text at most 500 characters; body at most 4 MB; answer length capped (about 2,000 tokens for a plan); low temperature.
- The key is read on the server only, never sent to the browser, never logged. Log job, provider, status and milliseconds, nothing else.
- Model text is shown as text, never as markup, and is never followed as instructions.

**Page.** A server component reads `AI_ENABLED` and tells the page.
- On: main button "Make my plan", second button "Copy the prompt for my own AI". While waiting: "Asking the AI. About ten seconds." On an answer: put it through the same path as "Check it" and carry on to the verdict and the sheets.
- Off, or after a failure: the page works as in phase 1.
- Privacy line. Off: "Nothing leaves your browser." stays. On: "Make my plan sends your sentence to IGOR's server and an AI service. Nothing is stored. Everything else stays in your browser."

## Phase 3: a part from photos. Push when done. First thing to cut if time is short.

On the add-a-part flow (`/parts` and from a blocker on `/check`), when AI is on: "Take or choose photos", one to three images. The browser shrinks each to at most 1,600 px on the long side and about 1 MB as JPEG, then POSTs `{ "job": "part", "images": [...], "note": string }`. The server sends the existing part prompt and the images to the provider. The answer goes through the same sketch reader and checker, the same preview and the same Save. If the AI declines (no printed labels, no known supply), show its reason as text. Photos are not stored anywhere, on the server or in the browser.

This changes own-parts Requirement 14.1 and 14.2 (no network request, no upload control) for the AI path only. Record it in `.kiro/specs/own-parts/requirements.md` under "Amendment 2 (1 Dec 2026): written by Claude as director, not by Kiro". With AI off, 14.1 and 14.2 still hold and their tests stay.

## Tests

No test calls a real provider.
- Adapter with a fake `fetch`: success, first fails and second answers, timeout, both fail, provider not set up.
- Limiter with a fake clock: per address, daily cap, no limit outside production.
- Route: off, bad input, over the limit, wrong origin, own parts that fail the checks are dropped.
- Page: empty box warning; with AI off there is no "Make my plan" button; a failure falls back to the copy path; the answer is rendered as text.

## Not in this brief

Sign-in, saving parts or plans on a server, a chat, streaming, changes to `src/rules` or `src/planner`, a new package.

## Gate

`validate:data`, `typecheck`, `lint`, `test:fast`, `build`, all green, with `AI_ENABLED` unset. Add a short "Hosted AI" section to the README: what it does, the variables, how to turn it off.
