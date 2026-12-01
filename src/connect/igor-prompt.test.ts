/** Task 5.2: the IGOR prompt generator, the stale test and the size test (Requirements 14.1 to 14.7). */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { promptFromDoc } from "../render/igor-prompt";
import { library, profile } from "../../tests/helpers/connect-fixtures";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { replacePromptBlock } from "../../scripts/gen-igor-prompt";
import type { PartSketch } from "../ownparts";
import { mapSketchToCard, mergeLibrary } from "../ownparts";
import { igorPrompt, wordCount } from "./igor-prompt";

const DOC = path.resolve(__dirname, "../../docs/igor-prompt.md");
const FC51_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/own-parts/fc-51.sketch.json");

describe("igorPrompt", () => {
  it("is deterministic", () => {
    expect(igorPrompt(library, profile)).toBe(igorPrompt(library, profile));
  });

  it("lists every library card between PARTS and END PARTS, and the board's pin lists", () => {
    const text = igorPrompt(library, profile);
    const between = text.slice(text.indexOf("PARTS  ("), text.indexOf("END PARTS"));
    for (const id of library.partCards.keys()) expect(between).toContain(`${id} —`);
    expect(text).toContain(`"board": "${profile.id}"`);
    expect(text).toContain("- Signal pins you may use: D4 D13");
    expect(text).toContain("- I2C: SDA on D21, SCL on D22.");
    expect(text).toContain("{{IGOR_URL}}");
    expect(text).toContain(
      `If the project needs more than that (random choice, scores, timing, a game), describe it in "summary" and write rules that prove each part works, for example: when button 1 is pressed, LED 1 on, otherwise off. The person's coding AI writes the full program later.`,
    );
  });

  it("does not depend on the order cards were loaded", () => {
    const reversed = { ...library, partCards: new Map([...library.partCards].reverse()) };
    expect(igorPrompt(reversed, profile)).toBe(igorPrompt(library, profile));
  });

  it("places optional project text only after MY PROJECT:, collapses line breaks, caps at 500 chars, and keeps placeholder when omitted", () => {
    const base = igorPrompt(library, profile);
    expect(base.startsWith("MY PROJECT: <describe what you want to build, in your own words>\n")).toBe(true);
    expect(igorPrompt(library, profile, "   \n  ")).toBe(base);

    const withProject = igorPrompt(library, profile, "A plant alarm\nthat beeps\r\nwhen soil is dry");
    const firstNl = withProject.indexOf("\n");
    expect(withProject.slice(0, firstNl)).toBe("MY PROJECT: A plant alarm that beeps when soil is dry");
    // Everything after the first line is byte-for-byte identical to the base prompt.
    expect(withProject.slice(firstNl)).toBe(base.slice(base.indexOf("\n")));
    // The project text appears only on the MY PROJECT line.
    expect(withProject.slice(firstNl)).not.toContain("A plant alarm that beeps when soil is dry");

    const longText = "x".repeat(650);
    const capped = igorPrompt(library, profile, longText);
    expect(capped.slice(0, capped.indexOf("\n"))).toBe(`MY PROJECT: ${"x".repeat(500)}`);
  });
});

describe("docs/igor-prompt.md", () => {
  it("exists", () => {
    expect(existsSync(DOC)).toBe(true);
  });

  it("is not stale: its prompt block equals the generated text for the current data/", () => {
    const committed = promptFromDoc(readFileSync(DOC, "utf8"));
    expect(committed).toBe(igorPrompt(library, profile));
  });

  it("is at most 1 300 words", () => {
    expect(wordCount(igorPrompt(library, profile))).toBeLessThanOrEqual(1300);
  });

  it("the rewrite helper puts a changed prompt into the doc and leaves the rest alone", () => {
    const doc = readFileSync(DOC, "utf8");
    const changed = replacePromptBlock(doc, "NEW PROMPT");
    expect(promptFromDoc(changed)).toBe("NEW PROMPT");
    expect(changed.startsWith(doc.slice(0, doc.indexOf("````text")))).toBe(true);
    expect(replacePromptBlock(doc, promptFromDoc(doc) as string)).toBe(doc);
  });

  it("the home page still reads the committed file", () => {
    const src = readFileSync(path.resolve(__dirname, "../../app/start/prompt-source.ts"), "utf8");
    expect(src).toContain('"docs", "igor-prompt.md"');
  });

  it("contains built-in parts only and no Own_Card id (Req 12.5)", () => {
    const body = promptFromDoc(readFileSync(DOC, "utf8")) ?? "";
    const start = body.indexOf("PARTS  (");
    const end = body.indexOf("END PARTS");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const lines = body
      .slice(start, end)
      .split("\n")
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain("(your own part)");
      const id = line.split(" — ")[0];
      const entry = library.partCards.get(id);
      expect(entry).toBeDefined();
      expect(entry?.card.trust.origin).not.toBe("user-import");
    }
    expect(body).not.toContain("ir-obstacle-sensor");
  });
});

describe("igorPrompt with Own_Cards (spec own-parts, Task 8.2, Req 12)", () => {
  const { validator } = loadRealLibrary();
  const fc51Sketch = JSON.parse(readFileSync(FC51_FIXTURE, "utf8")) as PartSketch;
  const fc51Card = mapSketchToCard({
    sketch: fc51Sketch,
    draftedOn: "2026-11-30",
    takenIds: new Set(library.partCards.keys()),
  });

  it("gives text equal to the committed docs/igor-prompt.md body when My_Parts is empty (12.4)", () => {
    const mergedEmpty = mergeLibrary(library, [], validator);
    const committed = promptFromDoc(readFileSync(DOC, "utf8"));
    expect(igorPrompt(mergedEmpty, profile)).toBe(committed);
  });

  it("adds exactly one marked line between PARTS and END PARTS for one Own_Card and changes nothing else (12.2, 12.3)", () => {
    const baseText = igorPrompt(library, profile);
    const merged = mergeLibrary(library, [fc51Card], validator);
    const mergedText = igorPrompt(merged, profile);

    const splitParts = (text: string) => {
      const headerEnd = text.indexOf("\n", text.indexOf("PARTS  (")) + 1;
      const footerStart = text.indexOf("END PARTS");
      return {
        before: text.slice(0, headerEnd),
        lines: text
          .slice(headerEnd, footerStart)
          .split("\n")
          .filter((l) => l.length > 0),
        after: text.slice(footerStart),
      };
    };

    const baseParts = splitParts(baseText);
    const mergedParts = splitParts(mergedText);

    expect(mergedParts.before).toBe(baseParts.before);
    expect(mergedParts.after).toBe(baseParts.after);
    expect(mergedParts.lines.length).toBe(baseParts.lines.length + 1);

    const baseSet = new Set(baseParts.lines);
    const added = mergedParts.lines.filter((l) => !baseSet.has(l));
    expect(added).toHaveLength(1);
    expect(added[0]).toContain(`${fc51Card.id} — ${fc51Card.identity.name} (your own part).`);
    expect(added[0]).toContain("Pins: VCC GND OUT.");
    expect(added[0]).toContain("Readings: active.");
    // Every built-in line stays verbatim.
    for (const line of baseParts.lines) {
      expect(mergedParts.lines).toContain(line);
    }
  });

  it("lists Readings or Actions in the merged IGOR prompt for analog and digital-in Own_Cards (Amendment 1)", () => {
    const waterCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "Water sensor",
        printed: ["+ - S"],
        body_colour: null,
        size_mm: null,
        pins: [
          { label: "+", role: "power" },
          { label: "-", role: "ground" },
          { label: "S", role: "analog_out" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "follows_supply",
        current_ma: 20,
        i2c_address: null,
        notes: [],
      },
      draftedOn: "2026-11-30",
      takenIds: new Set(library.partCards.keys()),
    });
    const laserCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "Laser module",
        printed: ["VCC GND IN"],
        body_colour: null,
        size_mm: null,
        pins: [
          { label: "VCC", role: "power" },
          { label: "GND", role: "ground" },
          { label: "IN", role: "digital_in", idle: "low" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "3v3",
        current_ma: 15,
        i2c_address: null,
        notes: [],
      },
      draftedOn: "2026-11-30",
      takenIds: new Set([...library.partCards.keys(), waterCard.id]),
    });

    const merged = mergeLibrary(library, [waterCard, laserCard], validator);
    const text = igorPrompt(merged, profile);
    const between = text.slice(text.indexOf("PARTS  ("), text.indexOf("END PARTS"));
    expect(between).toContain(`${waterCard.id} — Water sensor (your own part). Pins: + - S. Power: 3V3. Readings: level_mv.`);
    expect(between).toContain(`${laserCard.id} — Laser module (your own part). Pins: VCC GND IN. Power: 3V3. Actions: on off.`);
  });

  it("returns the same text for the same Merged_Library (12.6)", () => {
    const mergedA = mergeLibrary(library, [fc51Card], validator);
    const mergedB = mergeLibrary(library, [fc51Card], validator);
    expect(igorPrompt(mergedA, profile)).toBe(igorPrompt(mergedB, profile));
  });

  it("places own parts in their own priority block before built-in parts and lists picked parts (FIX-ROUND-2 item 3)", () => {
    const waterCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "Water level sensor",
        printed: ["+ - S"],
        body_colour: "#c0392b",
        size_mm: { w: 20, h: 60 },
        pins: [
          { label: "+", role: "power" },
          { label: "-", role: "ground" },
          { label: "S", role: "analog_out" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "follows_supply",
        current_ma: 20,
        i2c_address: null,
        notes: ["S rises when water covers the traces."],
      },
      draftedOn: "2026-12-01",
      takenIds: new Set(library.partCards.keys()),
    });
    const merged = mergeLibrary(library, [waterCard], validator);
    const text = igorPrompt(
      merged,
      profile,
      "a water level checker: buzz when there is no water, LED on when it detects water",
      {
        ownPartsFirst: true,
        pickedParts: [waterCard.id, "active-buzzer", "led-5mm", "nonexistent-part"],
      },
    );

    const ownIdx = text.indexOf("THE PERSON'S OWN PARTS.");
    const builtInIdx = text.indexOf("PARTS  (");
    const waterIdx = text.indexOf(waterCard.id, ownIdx);
    const soilIdx = text.indexOf("soil-moisture-capacitive");
    expect(ownIdx).toBeGreaterThan(-1);
    expect(ownIdx).toBeLessThan(builtInIdx);
    expect(waterIdx).toBeGreaterThan(ownIdx);
    expect(waterIdx).toBeLessThan(builtInIdx);
    expect(builtInIdx).toBeLessThan(soilIdx);

    // Picked parts line includes valid ids (own + built-in) and drops unknown ids silently.
    expect(text).toContain(
      `The person has these parts and wants to use them: ${waterCard.id} (Water level sensor), active-buzzer (Active buzzer), led-5mm (LED, 5 mm (or 3 mm) through-hole).`,
    );
    expect(text).not.toContain("nonexistent-part");
  });
});
