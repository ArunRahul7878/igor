---
inclusion: always
---

# Product: IGOR

IGOR turns a wiring plan into a verified, step-by-step physical build.

A user pastes the wiring plan an AI gave them, or describes what they want. IGOR checks every pin against verified part data, fixes what is wrong, and then guides the build:

- one wire at a time;
- a multimeter check after each stage, showing the reading the user should see;
- a board that tests its own wiring over USB;
- a printable wiring pack.

When every check passes, IGOR says: **"It's alive!"**

Taglines: *Other tools draw the circuit. IGOR makes sure the one on your desk works.* / *The seatbelt for AI wiring.*

Built for Kiroween 2026, category Frankenstein. Submitted under Nozzle & Vernier.

## Who it is for

1. People who plan projects with AI but do not know electronics.
2. Students and teachers in school and college labs.
3. Engineers from other fields who need electronics for one project.
4. Anyone who has burned a board following AI wiring.

Write every user-facing sentence for reader 1. Short sentences, plain words, no jargon without a one-line explanation. Say what to do and what they should see.

## The one rule of the product

**Rules decide. The AI only reads and talks.**

- AI may: parse a pasted plan into IGOR Plan JSON, write a plan from an idea, draft a part card from a datasheet or photo, explain a problem in plain language.
- AI may never: decide that a plan is safe, choose a pin, pick a resistor value, pass a gate, or mark a card verified.
- Every AI output passes a JSON Schema check and then the same rules as any pasted plan. A plan that came from IGOR's own AI gets no special trust.

## User flow

0. **Three ways in:** paste a plan (any AI, any format); copy the IGOR prompt into any AI and paste back its answer; or describe the idea.
1. **Parts check.** Each part is matched to a part card. An unknown part is identified (photo or meter test) or imported (datasheet or link) as an *unverified* card. Never a dead-end "not supported".
2. **Plan check.** IGOR lists each problem with its fix ("GPIO 12 is a boot pin, moved to GPIO 27"). Accepting the fixes makes revision A.
3. **Build in stages:** power first, then one module per stage. Each stage: wire with USB unplugged, unpowered meter check, plug in, board self-test, stage done.
4. **It's alive.** The board switches to run mode with the project's behaviour.
5. **Wiring pack.** Print or save as PDF: step pages, wire list, test sheet.

**Virtual Lab:** the same flow with no hardware, a draggable virtual meter and an Inject Fault button.

**Judge path (about 30 seconds, no login, no AI call):** Try "Plant alarm" → Inject Fault → a check fails → follow the fix → "It's alive!". This path must always work. Protect it above every other feature.

## What IGOR refuses, and says so

Mains voltage. Anything above 12 V DC. Bare LiPo cells. High-power motors. RF design. PCB design.

A refusal names the reason and stops. It never offers a workaround.

## Scope locks (do not reopen)

- Multi-board data model, ESP32 DevKit V1 (30-pin) first. Other boards are data, not code.
- 2D SVG only. No 3D.
- Two ways to verify: the real board over Web Serial, and the Virtual Lab.
- Recipe engine; one precompiled IGOR firmware configured over USB; builds done in stages.
- Parts are data, not code. A new sensor needs a card, not a code change.
- The printable PDF pack is a Must.

## Format to match

Arun's hand-made wiring packs (thrust stand, phase probe) set the bar. Each step page has: a title like "STEP 2/7 — HX711 + load cell", the whole bench with every label *as printed on the part*, this step's wires highlighted and numbered with the rest faded, and three panels: **Wires in this step**, **Before you power**, **Check it works**. Plus a wire list page with tick boxes and a test sheet with pass ranges.

IGOR adds: verified part data, electrical rules, worst-case tolerance checks, readings entered on the page, automatic troubleshooting branches, a board self-test, and one plan as the single source for screen, PDF and firmware pins.

## Tone

Calm, exact, a little theatrical only at the end ("It's alive!"). Never blame the user. A failed check is information: say what the reading means and the one thing to try next.
