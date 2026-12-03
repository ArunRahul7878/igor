// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EXAMPLES } from "../../app/check/examples";
import * as libraryMod from "../../app/check/library";
import SheetsPage from "../../app/sheets/sheets-page";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import * as downloadSketchMod from "../../src/render/sheets/download-sketch";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const FALLBACK = /^IGOR cannot write a sketch for this plan: .+[^.]\. Use Copy for AI and ask your coding AI\.$/;

describe("wiring sheets page: Download the sketch", () => {
  it("offers the sketch as one .ino for the examples IGOR can write code for, and never the fallback line beside it", () => {
    const dl = vi.spyOn(downloadSketchMod, "downloadSketchFile").mockImplementation(() => {});
    for (const [id, fileName] of [
      ["water-level-alarm", "water-level-alarm.ino"],
      ["blink-button", "led-on-while-the-button-is-held.ino"],
      ["motion-alarm", "motion-alarm.ino"],
      ["tilt-light", "tilt-light.ino"],
    ] as const) {
      render(<SheetsPage id={id} />);
      const toolbar = document.querySelector<HTMLElement>("header.sheet-toolbar")!;
      const button = within(toolbar).getByRole("button", { name: "Download the sketch" });
      // The same row as the other downloads.
      expect(within(toolbar).getByRole("button", { name: "Download PDF" }).parentElement, id).toBe(button.parentElement);
      expect(within(toolbar).getByRole("button", { name: "Copy for AI" }), id).toBeTruthy();
      expect(screen.queryByTestId("sheet-sketch-fallback"), id).toBeNull();

      fireEvent.click(button);
      expect(dl, id).toHaveBeenCalledTimes(1);
      const [name, text] = dl.mock.calls[0]!;
      expect(name, id).toBe(fileName);
      expect(text, id).toContain("// Board: ESP32 DevKit V1 (30-pin). In Arduino IDE choose: DOIT ESP32 DEVKIT V1.");
      expect(text, id).toContain("// Written by IGOR from your checked plan. IGOR has not compiled it.");
      expect(text, id).toContain("#define PIN_");
      expect(text, id).not.toContain("igor_pins.h");
      expect(text, id).toContain("void setup() {");
      expect(text, id).toContain("void loop() {");

      // The sheet's last step names the button; no sheet names a board self-test or the connect page.
      expect(document.body.textContent, id).toMatch(/Load your program: (press Put it on my board on IGOR's sheets page \(a computer with Chrome or Edge\)\. Or )?press Download the sketch on IGOR's sheets page and upload it with Arduino IDE\./);
      expect(document.body.textContent, id).toContain("HOW TO LOAD THE SKETCH");
      expect(document.body.textContent, id).not.toMatch(/self[- ]test|Connect a board/i);
      dl.mockClear();
      cleanup();
    }
  });

  it("says so when the sketch waits for the person's own measurements, and never for an example", () => {
    // Every example reads a voltage or a switch: its sketch works as downloaded.
    for (const id of ["water-level-alarm", "plant-alarm", "night-light", "blink-button", "motion-alarm"]) {
      render(<SheetsPage id={id} />);
      expect(screen.getByRole("button", { name: "Download the sketch" }), id).toBeTruthy();
      expect(screen.queryByTestId("sheet-sketch-note"), id).toBeNull();
      cleanup();
    }
    // A pasted plan that uses a percent reading IGOR cannot switch to a raw one (the light sensor's card does not say
    // which way its millivolts go): the reading is unknown until its two calibration points are typed in.
    // (The water sensor's percent rule used here before is now switched to millivolts by IGOR; see reading-repair tests.)
    const example = EXAMPLES.find((e) => e.id === "night-light")!.plan as { title: string; behavior: { rules: { when: object }[] } };
    const plan = structuredClone(example);
    plan.title = "Night light in percent";
    plan.behavior.rules[0]!.when = { reading: "U1.light_pct", op: "lt", value: 10, for_ms: 5000 };
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(plan));
    const dl = vi.spyOn(downloadSketchMod, "downloadSketchFile").mockImplementation(() => {});
    render(<SheetsPage id="plan" />);
    expect(screen.getByTestId("sheet-sketch-note").textContent).toBe(
      "The sketch has numbers you must measure and type in before it works. Open it and search for NAN.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Download the sketch" }));
    const text = dl.mock.calls[0]![1];
    // The top of the file says which numbers, and that the Serial line shows the raw millivolts to measure with.
    expect(text).toContain("// Before it works: this sketch has numbers you must measure and type in. Search for NAN.");
    expect(text).toMatch(/\/\/ To calibrate: U1\.light_pct is unknown, .* replace the four NAN at U1_light_pct_raw_lo .* Watch raw_mv on the Serial Monitor/);
    expect(text).toContain('Serial.print(" raw_mv="); Serial.print(igor_raw_U1_light_pct, 0);');
  });

  it("shows no button and one quiet line when IGOR cannot write the sketch", () => {
    for (const [id, reason] of [
      ["weather-station", "it shows text on a display, and IGOR cannot write display code yet"],
      ["ultrasonic-distance", "IGOR cannot yet write the code that uses the HC-SR04 ultrasonic distance sensor"],
      ["dual-mpu6050", "the plan does not say what the parts should do, so there is no program to write"],
    ] as const) {
      render(<SheetsPage id={id} />);
      expect(screen.queryByRole("button", { name: "Download the sketch" }), id).toBeNull();
      const line = screen.getByTestId("sheet-sketch-fallback");
      expect(line.textContent, id).toMatch(FALLBACK);
      expect(line.textContent, id).toBe(`IGOR cannot write a sketch for this plan: ${reason}. Use Copy for AI and ask your coding AI.`);
      // The line is in the screen-only strip, and the sheets keep today's line.
      expect(screen.getByTestId("sheet-check-strip").contains(line), id).toBe(true);
      expect(screen.getByRole("button", { name: "Copy for AI" }), id).toBeTruthy();
      expect(document.body.textContent, id).toMatch(/Load your program: (press Put it on my board on IGOR's sheets page \(a computer with Chrome or Edge\)\. Or )?give the plan text on the last page to your coding AI\./);
      expect(document.body.textContent, id).not.toContain("HOW TO LOAD THE SKETCH");
      expect(document.body.textContent, id).not.toMatch(/self[- ]test|Connect a board/i);
      cleanup();
    }
  });

  it("a plan with a card whose code is null: no button, the fallback line names the part", () => {
    const base = libraryMod.context;
    const cards = new Map(base.library.partCards);
    const entry = cards.get("push-button")!;
    cards.set("push-button", { ...entry, card: { ...structuredClone(entry.card), code: null } as typeof entry.card });
    const noCode = { ...base, library: { ...base.library, partCards: cards } };
    vi.spyOn(libraryMod, "useLibraryContext").mockReturnValue(noCode);

    render(<SheetsPage id="blink-button" />);
    expect(document.querySelector('[data-sheet="wire-list"]')).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download the sketch" })).toBeNull();
    expect(screen.getByTestId("sheet-sketch-fallback").textContent).toMatch(
      /^IGOR cannot write a sketch for this plan: IGOR has no Arduino code for the push button.* yet\. Use Copy for AI and ask your coding AI\.$/i,
    );
    expect(document.body.textContent).not.toContain("Download the sketch");
  });

  it("works for a pasted plan on /sheets/plan", () => {
    const dl = vi.spyOn(downloadSketchMod, "downloadSketchFile").mockImplementation(() => {});
    const plan = EXAMPLES.find((e) => e.id === "night-light")!.plan as { title: string };
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify({ ...plan, title: "My Night Light, v2" }));
    render(<SheetsPage id="plan" />);
    fireEvent.click(screen.getByRole("button", { name: "Download the sketch" }));
    expect(dl).toHaveBeenCalledTimes(1);
    expect(dl.mock.calls[0]![0]).toBe("my-night-light-v2.ino");
    expect(dl.mock.calls[0]![1]).toContain("// My Night Light, v2");
  });

  it("builds a text/plain Blob in the browser and saves it under the sketch's name", async () => {
    const blobs: Blob[] = [];
    const create = vi.fn((b: Blob) => {
      blobs.push(b);
      return "blob:igor-sketch";
    });
    Object.defineProperty(URL, "createObjectURL", { value: create, configurable: true, writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true, writable: true });
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in this test"));

    render(<SheetsPage id="blink-button" />);
    fireEvent.click(screen.getByRole("button", { name: "Download the sketch" }));

    expect(clicked).toEqual([{ href: "blob:igor-sketch", download: "led-on-while-the-button-is-held.ino" }]);
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.type).toBe("text/plain");
    const text = await blobs[0]!.text();
    expect(text).toContain("// Written by IGOR from your checked plan. IGOR has not compiled it.");
    expect(text).not.toContain("igor_pins.h");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
