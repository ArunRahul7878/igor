import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../../app/check/examples";
import { context } from "../../../app/check/library";
import type { IGORPlan } from "../../parts";
import { checkPlan } from "../../rules";
import { layoutSheet } from "../../sheets/layout";
import { sheetPack } from "../../sheets/model";
import { variantQuestions, withVariant } from "../variant-choice";
import { SheetPackView } from "./sheet-pack";
import {
  LOAD_SKETCH_TITLE,
  OVERVIEW_BOX_FIT,
  STEP_BOX_FIT,
  estimateMonoWidth,
  fitBullets,
  formatSheetHeaderLeft,
  howToReadItems,
  loadSketchBoxFit,
  sheetPageSvgElements,
} from "./svg-page";

const REF_PLAN = JSON.parse(
  readFileSync(resolve(__dirname, "../../../docs/briefs/sheets/reference/mpu-oled-led.igor.json"), "utf8"),
) as IGORPlan;

function confirmFirstVariants(raw: IGORPlan): IGORPlan {
  let plan = raw;
  for (const q of variantQuestions(plan, checkPlan(plan, context), context.library)) {
    if (q.choices[0] !== undefined) plan = withVariant(plan, q.ref, q.choices[0].id);
  }
  return plan;
}

describe("standalone SVG sheet export", () => {
  it("exports 5 A4 landscape SVGs for the reference MPU-6050 plan matching reference/sample_layout.py", () => {
    const res = sheetPack("ref", REF_PLAN, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const layout = layoutSheet(res.pack);
    const svgs = sheetPageSvgElements(res.pack, layout).map((el) => renderToStaticMarkup(el));

    expect(svgs).toHaveLength(5);
    for (let i = 0; i < svgs.length; i++) {
      expect(svgs[i]).toContain('viewBox="0 0 1123 794"');
      expect(svgs[i]).toContain(`page ${i + 1}/5`);
      expect(svgs[i]).not.toContain("…");
    }
    expect(svgs[0]).toContain("column 10 · SCL");
    expect(svgs[0]).toContain("column 12 · SDA");
    expect(svgs[0]).toContain("holes a to e are joined");
    expect(svgs[0]).not.toContain("rows a to e, all joined");
    expect(svgs[0]).toContain("VIN (5 V): nothing here");
    expect(svgs[0]).toContain("PARTS NEEDED");
    expect(svgs[0]).toContain("1 × ESP32 DevKit V1");
    expect(svgs[0]).toContain("1 × resistor 220 Ω");
    expect(svgs[0]).toContain("1 × LED green 5 mm");
    expect(svgs[0]).toContain("1 × breadboard");
    expect(svgs[0]).toContain("Jumpers: 13 F–M, 3 F–F");
    expect(svgs[0]).toContain("resistor to LED");
    expect(svgs[4]).toContain("The same 16 wires as the drawings, in build order.");
    expect(svgs[4]).toMatch(/FOR YOUR CODING AI · THE SAME PLAN IN \d+ LINES/);
    expect(svgs[4]).toContain("Never use:");
  });

  it("exports every example plan cleanly with labeled rails/columns, non-overlapping module pins, and no jargon", () => {
    for (const ex of EXAMPLES) {
      const plan = confirmFirstVariants(ex.plan as IGORPlan);
      const res = sheetPack(ex.id, plan, context);
      expect(res.ok, `${ex.id}`).toBe(true);
      if (!res.ok) continue;
      const layout = layoutSheet(res.pack);

      for (const strip of layout.railStrips) {
        for (const rail of strip.rails) {
          expect(rail.label.trim().length, `${ex.id} rail ${rail.id}`).toBeGreaterThan(0);
        }
      }
      for (const col of layout.columns) {
        expect(col.displayTitle.trim().length, `${ex.id} col ${col.id}`).toBeGreaterThan(0);
      }
      for (const mod of layout.modules) {
        const fs = mod.pins.length > 8 ? 6.6 : 7.2;
        for (let i = 0; i + 1 < mod.pins.length; i++) {
          const a = mod.pins[i];
          const b = mod.pins[i + 1];
          const gap = b.x - estimateMonoWidth(b.label, fs) / 2 - (a.x + estimateMonoWidth(a.label, fs) / 2);
          expect(gap, `${ex.id} ${mod.ref} pins ${a.label}/${b.label}`).toBeGreaterThan(0);
        }
      }

      const svgs = sheetPageSvgElements(res.pack, layout).map((el) => renderToStaticMarkup(el));
      expect(svgs.length, `${ex.id} pages`).toBeGreaterThanOrEqual(3);
      for (const svg of svgs) {
        const textOnly = svg.replace(/<[^>]+>/g, " ");
        expect(textOnly, `${ex.id} jargon`).not.toMatch(/\b(fault|net|gate)s?\b/i);
        expect(textOnly, `${ex.id} cannot simulate`).not.toMatch(/cannot simulate/i);
        expect(textOnly, `${ex.id} self-test`).not.toMatch(/self[- ]test/i);
        expect(textOnly, `${ex.id} ellipsis truncation`).not.toContain("…");
      }
    }
  });

  it("explains Beep and Silent once on page 1, on paper and on screen (audit U2)", () => {
    const legend = "Beep: meter on continuity, touch the two points, it must beep. Silent: it must not beep.";
    const plain = (markup: string): string => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const ex of EXAMPLES) {
      const res = sheetPack(ex.id, confirmFirstVariants(ex.plan as IGORPlan), context);
      expect(res.ok, ex.id).toBe(true);
      if (!res.ok) continue;
      const layout = layoutSheet(res.pack);
      const page1 = renderToStaticMarkup(sheetPageSvgElements(res.pack, layout)[0]);
      expect(plain(page1), `${ex.id} paper`).toContain(legend);
      const screen = renderToStaticMarkup(SheetPackView({ pack: res.pack, layout }));
      expect(plain(screen), `${ex.id} screen`).toContain(legend);
      // The page-1 boxes keep every line as well.
      const items = howToReadItems(res.pack, layout.railStrips.length > 0 || layout.columns.length > 0);
      for (const [box, list] of [
        ["how", items],
        ["rules", res.pack.rules],
      ] as const) {
        const { textWidth, height } = OVERVIEW_BOX_FIT[box];
        const fit = fitBullets(list, textWidth - 8, height - 12, OVERVIEW_BOX_FIT.fontSize, OVERVIEW_BOX_FIT.lineHeight);
        expect(fit.fits, `${ex.id} ${box} box`).toBe(true);
      }
    }
  });

  it("prints both ends of every wire in full when a step needs three columns (audit E2)", () => {
    // Not an example: the ultrasonic and weather-station examples on one board, with a servo, so that
    // step 1 sets up both + rails and two columns and has more than ten wires.
    const sonar = EXAMPLES.find((e) => e.id === "ultrasonic-distance")!.plan as IGORPlan;
    const weather = confirmFirstVariants(EXAMPLES.find((e) => e.id === "weather-station")!.plan as IGORPlan);
    const rename = (end: string): string => end.replace(/^U1\./, "U9.");
    const merged = {
      ...sonar,
      title: "Both rails",
      parts: [
        ...sonar.parts,
        ...weather.parts.map((p) => (p.ref === "U1" ? { ...p, ref: "U9" } : p)),
        { ref: "M1", part: "sg90", name: "Servo" },
      ],
      connections: [
        ...sonar.connections,
        ...weather.connections.map((c) => ({ ...c, from: rename(c.from), to: rename(c.to) })),
        { from: "M1.VCC", to: "board.VIN" },
        { from: "M1.GND", to: "board.GND" },
        { from: "board.D25", to: "M1.SIG" },
      ],
    } as unknown as IGORPlan;
    delete (merged as { behavior?: unknown }).behavior;
    const res = sheetPack("both-rails", merged, context);
    expect(res.ok, res.ok ? "" : res.message).toBe(true);
    if (!res.ok) return;
    const wide = res.pack.steps.find((s) => res.pack.wires.filter((w) => w.step === s.number).length > 10);
    expect(wide, "a step with more than ten wires").toBeDefined();
    const layout = layoutSheet(res.pack);
    const page = renderToStaticMarkup(sheetPageSvgElements(res.pack, layout)[wide!.number]);
    expect(page).not.toContain("…");
    const texts = [...page.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    for (const w of res.pack.wires.filter((x) => x.step === wide!.number)) {
      expect(texts, `wire ${w.number} from`).toContain(`${w.from} →`);
      expect(texts, `wire ${w.number} to`).toContain(w.to);
    }
    // Both + rails are on the table from step 1, so the check between them is on the page too.
    expect(page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("Silent: + rail (3.3 V) ↔ + rail (5 V).");
    const screen = renderToStaticMarkup(SheetPackView({ pack: res.pack, layout }));
    for (const w of res.pack.wires.filter((x) => x.step === wide!.number)) {
      expect(screen, `screen wire ${w.number}`).toContain(`${w.from} →<br/>${w.to}`);
    }
  });

  it("fits every BEFORE YOU POWER and CHECK IT WORKS line into its box, on paper and on screen", () => {
    const cases = [
      ...EXAMPLES.map((ex) => ({ id: ex.id, plan: confirmFirstVariants(ex.plan as IGORPlan) })),
      { id: "ref", plan: REF_PLAN },
    ];
    for (const { id, plan } of cases) {
      const res = sheetPack(id, plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      const svgs = sheetPageSvgElements(res.pack, layoutSheet(res.pack)).map((el) => renderToStaticMarkup(el));
      for (const step of res.pack.steps) {
        for (const [box, items] of [
          ["before", step.before],
          ["works", step.works],
        ] as const) {
          const { textWidth, height } = STEP_BOX_FIT[box];
          const paper = fitBullets(items, textWidth, height);
          expect(paper.fits, `${id} step ${step.number} ${box} on paper`).toBe(true);
          // The on-screen box is measured with a margin (see StepSheet).
          expect(fitBullets(items, textWidth - 8, height - 10).fits, `${id} step ${step.number} ${box} on screen`).toBe(true);
          // Every wrapped line of every bullet is in the page: nothing is dropped at the bottom of a box.
          const pageText = svgs[step.number].replace(/<tspan[^>]*>|<\/tspan>/g, "");
          for (const line of paper.wrapped.flat()) {
            const escaped = line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
            expect(pageText.includes(escaped), `${id} step ${step.number} ${box}: "${line}"`).toBe(true);
          }
        }
      }
    }
  });

  it("prints HOW TO LOAD THE SKETCH under the wire list only when there is a sketch, the same lines on paper, in the PDF and on screen, inside the page", () => {
    const cases = [
      ...EXAMPLES.map((ex) => ({ id: ex.id, plan: confirmFirstVariants(ex.plan as IGORPlan) })),
      { id: "ref", plan: REF_PLAN },
    ];
    const plain = (markup: string) =>
      markup
        .replace(/<[^>]+>/g, " ")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ");
    let withBox = 0;
    for (const { id, plan } of cases) {
      const res = sheetPack(id, plan, context);
      expect(res.ok, id).toBe(true);
      if (!res.ok) continue;
      const { pack } = res;
      const layout = layoutSheet(pack);
      // The PDF is drawn from these same SVG pages (download-pdf.ts), so what is here is in the PDF.
      const svgs = sheetPageSvgElements(pack, layout).map((el) => renderToStaticMarkup(el));
      const screen = renderToStaticMarkup(SheetPackView({ pack, layout }));
      const all = `${svgs.join("\n")}\n${screen}`;
      expect(all, `${id} self-test`).not.toMatch(/self[- ]test/i);
      expect(all, `${id} Connect a board`).not.toMatch(/connect a board/i);
      if (!pack.sketch.ok) {
        expect(all, id).not.toContain(LOAD_SKETCH_TITLE);
        expect(all, id).not.toContain("Download the sketch");
        continue;
      }
      withBox++;
      // The box is on the first wire-list page, the page with the plan text for the coding AI.
      const listPage = 1 + pack.steps.length;
      const wiresOnPage = pack.wires.length <= 22 ? pack.wires.length : 20;
      const box = loadSketchBoxFit(pack.loadSketch, wiresOnPage);
      expect(box.fits, `${id} box fits`).toBe(true);
      expect(box.fit.fontSize, `${id} type size is not shrunk`).toBe(9.2);
      expect(box.y, `${id} box clears the wire table`).toBeGreaterThanOrEqual(box.tableBottom + 10);
      expect(box.y + box.h, `${id} box ends inside the page`).toBeLessThanOrEqual(794 - 24);
      svgs.forEach((svg, i) => expect(svg.includes(LOAD_SKETCH_TITLE), `${id} page ${i + 1}`).toBe(i === listPage));
      // Every wrapped line is printed: nothing is cut at the bottom of the box.
      const pageText = svgs[listPage].replace(/<tspan[^>]*>|<\/tspan>/g, "");
      for (const line of box.fit.wrapped.flat()) {
        const escaped = line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
        expect(pageText.includes(escaped), `${id}: "${line}"`).toBe(true);
      }
      // The same lines on screen, once, and the last step's line names the download on paper and on screen.
      expect(screen.split(LOAD_SKETCH_TITLE).length - 1, `${id} screen box`).toBe(1);
      const screenText = plain(screen);
      for (const line of pack.loadSketch) expect(screenText, `${id} screen: "${line}"`).toContain(line);
      const lastStep = plain(svgs[pack.steps.length].replace(/<tspan[^>]*>|<\/tspan>/g, ""));
      expect(lastStep, id).toContain("press Download the sketch on IGOR's sheets page");
      expect(screenText, id).toMatch(/Load your program: (press Put it on my board on IGOR's sheets page \(a computer with Chrome or Edge\)\. Or )?press Download the sketch on IGOR's sheets page and upload it with Arduino IDE\./);
    }
    expect(withBox).toBeGreaterThanOrEqual(5);

    // The fullest page: 22 wires in one list. The box still clears the table.
    const lines = [
      "Install Arduino IDE. In Library Manager install: Adafruit SSD1306, Adafruit GFX Library, Adafruit BusIO, Adafruit BME280 Library, Adafruit Unified Sensor.",
      'In Boards Manager install "esp32 by Espressif Systems".',
      'Choose the board "DOIT ESP32 DEVKIT V1" and the port.',
      'Open the .ino file and press Upload. If it says "Connecting...", hold the BOOT button.',
      "IGOR has not compiled this sketch. It has numbers you must measure: search it for NAN. If Arduino IDE shows an error, give the error and the plan text to your coding AI.",
    ];
    for (const n of [1, 18, 19, 20, 22]) {
      const box = loadSketchBoxFit(lines, n);
      expect(box.fits, `${n} wires`).toBe(true);
      expect(box.y, `${n} wires`).toBeGreaterThanOrEqual(box.tableBottom + 10);
    }
  });

  it("drops '· WIRING SHEETS' before truncating at a word boundary, identically on screen and in SVG/PDF (FIX-ROUND-1 item 3)", () => {
    const title = "Ultrasonic distance alert (no divider)";

    // On overview, dropping "· WIRING SHEETS" lets the full title fit without ellipsis.
    const overviewLeft = formatSheetHeaderLeft(title, "Everything on one page");
    expect(overviewLeft).toBe("IGOR · ULTRASONIC DISTANCE ALERT (NO DIVIDER)");
    expect(overviewLeft).not.toContain("WIRING SHE");

    // When a very long step title narrows the space further, it cuts cleanly at a word boundary.
    const tightLeft = formatSheetHeaderLeft(
      title,
      "Add the ultrasonic sensor and voltage divider resistors",
      2,
      4,
    );
    expect(tightLeft).not.toContain("WIRING SHE");
    expect(tightLeft.endsWith("…")).toBe(true);
    // Every word before "…" is a complete word from the title (no mid-word slice).
    const keptWords = tightLeft.replace(/^IGOR · /, "").replace(/…$/, "").split(" ");
    const sourceWords = title.toUpperCase().split(/\s+/);
    for (let i = 0; i < keptWords.length; i++) {
      expect(keptWords[i]).toBe(sourceWords[i]);
    }

    // Screen HTML (SheetPackView) and standalone SVG/PDF render the exact same header string.
    const ex = EXAMPLES.find((e) => e.id === "ultrasonic-no-divider")!;
    const res = sheetPack(ex.id, ex.plan as IGORPlan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const layout = layoutSheet(res.pack);
    const svgHtml = sheetPageSvgElements(res.pack, layout).map((el) => renderToStaticMarkup(el));
    const screenHtml = renderToStaticMarkup(SheetPackView({ pack: res.pack, layout }));
    expect(svgHtml[0]).toContain("IGOR · ULTRASONIC DISTANCE ALERT (NO DIVIDER)");
    expect(screenHtml).toContain("IGOR · ULTRASONIC DISTANCE ALERT (NO DIVIDER)");
    expect(svgHtml.join("\n")).not.toContain("WIRING SHE");
    expect(screenHtml).not.toContain("WIRING SHE");
  });
});
