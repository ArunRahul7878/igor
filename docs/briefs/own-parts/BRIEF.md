# Brief: your own parts, from a photo

Written by Claude (director session) on 30 Nov 2026. Input for a Kiro spec named `own-parts`. Kiro owns the requirements, design and tasks; this brief says what Arun wants and where the edges are.

## Why

IGOR knows 14 parts. Arun asked an AI for "an LED that lights when something blocks an IR sensor" and IGOR stopped at "IGOR does not know this part yet". That is the commonest way a real project will fail in IGOR. His own working method is to photograph his parts and let an AI describe them. This feature turns that method into two minutes inside IGOR, with no AI calls from IGOR itself.

## What the person does

1. Meets the blocker "IGOR does not know this part yet" on `/check`, or opens "My parts" from `/check` or `/make`.
2. Taps "Add this part". IGOR shows three steps:
   1. Copy the part prompt (a fixed text IGOR supplies; if the plan already describes the unknown part, its description, markings and pin labels are included).
   2. In any AI: attach photos of the part (front, back, the pin labels) and paste the prompt.
   3. Paste the AI's answer back into IGOR.
3. IGOR reads the answer (JSON, tolerant of code fences and chatter, the same way a pasted plan is read), checks it, and shows the part as a labelled block: name, body colour, pin labels in printed order. Under it: "Check every label against your real part."
4. Save. The part is kept in this browser only ("My parts"), and can be removed there.
5. The plan is checked again with the part known. If the person came from the blocker, the plan's unknown part now points at the saved part. The wiring sheets draw it as a block like any other module.
6. "Copy the IGOR prompt" now lists the person's own parts too, so the next plan uses them directly.

## The part sketch the AI returns

Small on purpose. Pin position is the printed order along the header, never pixel coordinates.

```json
{
  "igor_part": "1.0",
  "name": "IR obstacle sensor",
  "printed": ["FC-51", "VCC GND OUT"],
  "body_colour": "#1f4fa3",
  "size_mm": { "w": 32, "h": 14 },
  "pins": [
    { "label": "VCC", "role": "power" },
    { "label": "GND", "role": "ground" },
    { "label": "OUT", "role": "digital_out", "idle": "high" }
  ],
  "supply": { "min_v": 3.3, "max_v": 5 },
  "output_level": "follows_supply",
  "current_ma": 20,
  "i2c_address": null,
  "notes": ["OUT goes low when something is in front of the sensor."]
}
```

IGOR turns a sketch into a part card that satisfies `data/schemas/part-card.schema.json` with trust level `imported`. The design must spell out the mapping and the conservative default for every required field the sketch does not carry.

## What IGOR may and may not claim

- An imported part is drawn and wired, and gets the checks IGOR already gives imported cards: its own voltage claims are not trusted, the person confirms the labels, supply-to-ground is metered.
- A 5 V output into a 3.3 V board pin must still be caught.
- No firmware self-test exists for an imported part. The sheet says so plainly and points to the plan text for a coding AI.
- On every sheet and in "My parts" an imported part carries "your part, not hand-checked".

## Edges for this version

- Modules with one row of header pins. No bare two-leg components, no boards.
- ESP32 DevKit V1 only.
- Stored in the browser (`localStorage`); nothing is uploaded; IGOR never sees the photos.
- No new dependencies.
- The rules engine already understands `imported` cards. Avoid changing `src/rules` and `src/planner`; if the design needs a change there, say why in the design before touching them.

## How we will know it works

- Fixture: the FC-51 IR obstacle sensor sketch above.
- Arun's prompt, pasted through an AI with IGOR's prompt, gives a plan with one unknown part. After adding the part, the plan checks, and `/sheets/plan` draws the sensor, the LED and the resistor.
- Properties worth testing with fast-check: every valid sketch becomes a schema-valid card; no sketch can produce a trust level above `imported`; saving and loading "My parts" gives the same cards back; a sketch with duplicate or empty pin labels is refused with a plain sentence.

## Kiro features to use

Requirements, design with correctness properties, tasks with property tests, and a hook where one earns its place (for example: when the part prompt text changes, regenerate its doc and run its tests). Record the session in `docs/kiro-log.md`.
