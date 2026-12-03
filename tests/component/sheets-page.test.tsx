// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXAMPLES } from "../../app/check/examples";
import PasteFlow from "../../app/check/paste-flow";
import SheetsPage from "../../app/sheets/sheets-page";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import * as downloadPdfMod from "../../src/render/sheets/download-pdf";

const REF_PLAN_TEXT = readFileSync(
  resolve(__dirname, "../../docs/briefs/sheets/reference/mpu-oled-led.igor.json"),
  "utf8",
);

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("wiring sheets page (/sheets/[id])", () => {
  it("renders plant-alarm as overview + step sheets + wire list, prints on click, and uses plain words", () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const { container } = render(<SheetsPage id="plant-alarm" />);

    expect(container.querySelector('[data-sheet="overview"]')).toBeTruthy();
    expect(container.querySelector('[data-sheet="wire-list"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-sheet^="step-"]').length).toBeGreaterThanOrEqual(2);

    expect(screen.getByText("Everything on one page")).toBeTruthy();
    expect(screen.getByText("PARTS NEEDED")).toBeTruthy();
    expect(screen.getByText("HOW TO READ IT")).toBeTruthy();
    expect(screen.getByText("WIRE COLOURS")).toBeTruthy();
    expect(screen.getByText("RULES")).toBeTruthy();
    expect(screen.getByText("NEVER")).toBeTruthy();
    expect(screen.getByText(/FOR YOUR CODING AI/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy for AI" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();

    const printBtn = screen.getByRole("button", { name: "Print / Save as PDF" });
    fireEvent.click(printBtn);
    expect(printSpy).toHaveBeenCalledTimes(1);

    // No technical jargon or "cannot simulate" anywhere on screen.
    expect(document.body.textContent).not.toMatch(/\b(fault|net|gate)s?\b/i);
    expect(document.body.textContent).not.toMatch(/cannot simulate/i);
  });

  it("reads /sheets/plan from sessionStorage and matches the 5-page reference MPU-6050 layout", () => {
    sessionStorage.setItem(GUIDE_PLAN_KEY, REF_PLAN_TEXT);
    const { container } = render(<SheetsPage id="plan" />);

    const pages = container.querySelectorAll("article.sheet-page");
    expect(pages.length).toBe(5);
    expect(screen.getByText(/page 1\/5/)).toBeTruthy();
    expect(screen.getByText(/page 5\/5/)).toBeTruthy();

    // Overview details match reference/page1.png + PARTS NEEDED
    const partsBox = container.querySelector('[data-box="parts-needed"]') as HTMLElement;
    expect(partsBox).toBeTruthy();
    expect(partsBox.textContent).toContain("1 × ESP32 DevKit V1");
    expect(partsBox.textContent).toContain("1 × resistor 220 Ω");
    expect(partsBox.textContent).toContain("1 × LED green 5 mm");
    expect(partsBox.textContent).toContain("1 × breadboard");
    expect(partsBox.textContent).toContain("Jumpers: 13 F–M, 3 F–F");
    expect(container.textContent).toContain("column 10 · SCL");
    expect(container.textContent).toContain("column 12 · SDA");
    expect(container.textContent).toContain("VIN (5 V): nothing here");

    // Step 1..3 sheets exist and include yellow end halos on active wires
    for (let s = 1; s <= 3; s++) {
      const sheet = container.querySelector(`[data-sheet="step-${s}"]`);
      expect(sheet, `step-${s} sheet`).toBeTruthy();
      expect(sheet!.querySelectorAll('circle[fill="#ffd43b"]').length).toBeGreaterThanOrEqual(2);
    }

    // All 16 numbered wire badges appear on overview
    const overview = container.querySelector('[data-sheet="overview"]')!;
    for (let n = 1; n <= 16; n++) {
      expect(overview.querySelector(`[data-badge="${n}"]`), `overview badge ${n}`).toBeTruthy();
    }

    // Wire list page carries all 16 wires and the AI summary
    const wireList = container.querySelector('[data-sheet="wire-list"]')!;
    expect(wireList.textContent).toContain("The same 16 wires as the drawings, in build order.");
    expect(wireList.textContent).toContain("0x68");
  });

  it("copies the coding-AI text block from the last sheet to the clipboard", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(GUIDE_PLAN_KEY, REF_PLAN_TEXT);
    const { container } = render(<SheetsPage id="plan" />);

    const aiBox = container.querySelector('[data-box="for-your-coding-ai"]') as HTMLElement;
    expect(aiBox).toBeTruthy();
    const copyBtn = within(aiBox).getByRole("button", { name: "Copy" });
    await user.click(copyBtn);

    const copied = await navigator.clipboard.readText();
    expect(copied).toContain("IGOR checked plan");
    expect(copied).toContain("GPIO21");
    expect(copied).toContain("GPIO22");
    expect(copied).toContain("0x68");
    // The block is no longer cut to 12 lines: a cut dropped the behaviour rules, which are its last lines.
    expect(copied).toContain("LED1 on when U1.accel_z_g > 1.5, else LED1 off.");
    expect(copied).toContain("sample every 200 ms");
    expect(copyBtn.textContent).toBe("Copied");
  });

  it("shows a prominent 'Copy for AI' button in the toolbar with a 2-second 'Copied!' state and textarea fallback", async () => {
    vi.useFakeTimers();
    try {
      sessionStorage.setItem(GUIDE_PLAN_KEY, REF_PLAN_TEXT);
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });

      const { container } = render(<SheetsPage id="plan" />);
      const toolbar = container.querySelector("header.sheet-toolbar") as HTMLElement;
      expect(toolbar).toBeTruthy();
      const btn = within(toolbar).getByRole("button", { name: "Copy for AI" });
      expect(btn.className).not.toMatch(/\bhidden\b/);

      await act(async () => {
        fireEvent.click(btn);
      });

      expect(writeText).toHaveBeenCalledTimes(1);
      const copied = writeText.mock.calls[0][0] as string;
      expect(copied).toContain("ESP32 DevKit V1");
      expect(copied).toContain("GPIO21");
      expect(copied).toContain("GPIO22");
      expect(copied).toContain("GPIO26");
      expect(copied).toContain("anode +");
      expect(copied).toContain("0x68");
      expect(copied).toContain("Never use:");
      expect(copied).toContain("Behaviour:");
      expect(btn.textContent).toBe("Copied!");

      await act(async () => {
        vi.advanceTimersByTime(1999);
      });
      expect(btn.textContent).toBe("Copied!");

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(btn.textContent).toBe("Copy for AI");

      // Fallback to textarea + execCommand when navigator.clipboard is unavailable (mobile browsers)
      Object.defineProperty(navigator, "clipboard", {
        value: undefined,
        configurable: true,
      });
      const execSpy = vi.fn().mockReturnValue(true);
      Object.defineProperty(document, "execCommand", {
        value: execSpy,
        configurable: true,
      });

      await act(async () => {
        fireEvent.click(btn);
      });
      expect(execSpy).toHaveBeenCalledWith("copy");
      expect(btn.textContent).toBe("Copied!");
    } finally {
      vi.useRealTimers();
    }
  });

  it("triggers Download PDF from the toolbar alongside desktop Print", async () => {
    const dlSpy = vi.spyOn(downloadPdfMod, "downloadSheetsPdf").mockResolvedValue(undefined);
    render(<SheetsPage id="plant-alarm" />);
    const dlBtn = screen.getByRole("button", { name: "Download PDF" });
    await act(async () => {
      fireEvent.click(dlBtn);
    });
    expect(dlSpy).toHaveBeenCalledTimes(1);
  });

  it("renders weather-station immediately with its default version and lets the user Change it from the strip", () => {
    const { container } = render(<SheetsPage id="weather-station" />);
    expect(container.querySelector('[data-sheet="overview"]')).toBeTruthy();
    expect(container.querySelector('[data-sheet="wire-list"]')).toBeTruthy();

    const strip = screen.getByTestId("sheet-check-strip");
    expect(strip.className).toContain("sheet-no-print");
    const row = screen.getByTestId("default-variant-DS1");
    expect(row.textContent).toMatch(/Not what you have\?/);

    fireEvent.click(within(row).getByRole("button", { name: "Change" }));
    const choice = within(row).getByRole("radio", { name: /VCC first/i });
    fireEvent.click(choice);

    expect(screen.getByTestId("default-variant-DS1").textContent).toMatch(/VCC first/i);
    expect(container.querySelector('[data-sheet="overview"]')).toBeTruthy();
    expect(container.querySelector('[data-sheet="wire-list"]')).toBeTruthy();
  });

  it("shows a plain empty-state message on /sheets/plan when no plan is in sessionStorage", () => {
    render(<SheetsPage id="plan" />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Check a plan" }).getAttribute("href")).toBe("/check");
    expect(screen.getByRole("link", { name: "See an example" }).getAttribute("href")).toBe(
      "/sheets/plant-alarm",
    );
  });

  it("scales on-screen sheets cleanly to fit a 360 px phone viewport without changing print/PDF output (FIX-ROUND-1 item 4)", () => {
    const prevWidth = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", { value: 360, configurable: true });
      const { container } = render(<SheetsPage id="plant-alarm" />);
      const stage = container.querySelector("main.sheets-stage") as HTMLElement;
      expect(stage).toBeTruthy();

      const scale = Number(stage.getAttribute("data-sheet-scale"));
      expect(scale).toBeGreaterThan(0.25);
      expect(scale).toBeLessThan(0.35);
      // Scaled width fits comfortably inside 360 px with breathing margin (no left cut-off).
      expect(1123 * scale).toBeLessThanOrEqual(360);
      expect(stage.style.getPropertyValue("--sheet-scale")).toBe(String(scale));
      expect(container.querySelectorAll(".sheet-page-slot").length).toBe(
        container.querySelectorAll("article.sheet-page").length,
      );

      // Print CSS keeps exact A4 landscape dimensions and resets transform: none !important.
      const css = readFileSync(
        resolve(__dirname, "../../src/render/sheets/sheets.css"),
        "utf8",
      );
      expect(css).toMatch(/@media print[\s\S]*transform:\s*none\s*!important/);
      expect(css).toMatch(/@media print[\s\S]*width:\s*297mm\s*!important/);
    } finally {
      Object.defineProperty(window, "innerWidth", { value: prevWidth, configurable: true });
    }
  });

  it("renders every non-variant-ambiguous example cleanly (including servo-pot and loadcell-scale)", () => {
    for (const ex of EXAMPLES) {
      if (ex.id === "weather-station") continue;
      const { container } = render(<SheetsPage id={ex.id} />);
      expect(container.querySelector('[data-sheet="overview"]'), `${ex.id} overview`).toBeTruthy();
      expect(container.querySelector('[data-sheet="wire-list"]'), `${ex.id} wire list`).toBeTruthy();
      cleanup();
    }
  });

  it("auto-picks the buildable 3-pin buzzer module for a bare-buzzer plan, names it in PARTS NEEDED and the strip, and offers a one-click return button if changed back (FIX-ROUND-3 item 2)", async () => {
    const user = userEvent.setup();
    const bareBuzzerPlan = {
      igor_plan: "1.0",
      title: "Simple buzzer alert",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        { ref: "BZ1", part: "active-buzzer", variant: "bare-5v", name: "Buzzer" },
      ],
      connections: [
        { from: "BZ1.POS", to: "board.D25" },
        { from: "BZ1.NEG", to: "board.GND" },
      ],
    };

    const onNav = vi.fn();
    const { unmount } = render(<PasteFlow prompt={null} onNavigateToSheets={onNav} />);
    const box = screen.getByLabelText("The AI's answer") as HTMLTextAreaElement;
    box.focus();
    // Use fireEvent via userEvent paste/change by pasting JSON into the box.
    await user.click(box);
    await user.paste(JSON.stringify(bareBuzzerPlan));
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(onNav).toHaveBeenCalledTimes(1);
    unmount();

    // Sheets page renders straight away with the 3-pin module version and explanatory strip line.
    const { container } = render(<SheetsPage id="plan" />);
    expect(container.querySelector('[data-sheet="overview"]')).toBeTruthy();
    const stripRow = screen.getByTestId("default-variant-BZ1");
    expect(stripRow.textContent).toMatch(
      /Buzzer:\s*IGOR chose the 3-pin module, because .*needs more current than a board pin can give\.\s*Not what you have\?/i,
    );
    // Page 1 PARTS NEEDED names the chosen 3-pin module version.
    expect(container.textContent).toContain("active buzzer (3-pin module)");

    // Changing back to the bare version shows the blocker with a one-click button back to the 3-pin module.
    await user.click(within(stripRow).getByRole("button", { name: "Change" }));
    await user.click(within(stripRow).getByRole("radio", { name: /Bare 5 V active buzzer/i }));

    const blockedAlert = screen.getByTestId("sheet-blocked-alert");
    expect(blockedAlert.textContent).toMatch(/30 mA/);
    const switchBackBtn = within(blockedAlert).getByRole("button", {
      name: "Use the 3-pin buzzer module",
    });
    await user.click(switchBackBtn);

    // One click restores the buildable sheets cleanly.
    expect(container.querySelector('[data-sheet="overview"]')).toBeTruthy();
    expect(screen.getByTestId("default-variant-BZ1").textContent).toMatch(/IGOR chose the 3-pin module/i);
  });
});
