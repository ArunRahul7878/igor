// @vitest-environment jsdom
/**
 * FIX-ROUND-1 Item 1 component tests: saved own parts on /make, /sheets/plan, and /bench/plan.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BenchPage from "../../app/bench/bench-page";
import { baseContext, notifyMyPartsChanged } from "../../app/check/library";
import MakeClient from "../../app/make/make-client";
import SheetsPage from "../../app/sheets/sheets-page";
import type { IGORPartCard } from "../../src/parts";
import type { PartSketch } from "../../src/ownparts";
import { MY_PARTS_KEY, mapSketchToCard, saveOwnCard } from "../../src/ownparts";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import * as downloadPdfMod from "../../src/render/sheets/download-pdf";

const FC51_SKETCH = JSON.parse(
  readFileSync(resolve(__dirname, "../../tests/fixtures/own-parts/fc-51.sketch.json"), "utf8"),
) as PartSketch;

const WATER_SKETCH: PartSketch = {
  igor_part: "1.0",
  name: "Water sensor",
  printed: ["+ - S"],
  body_colour: "#9b2c2c",
  size_mm: { w: 62, h: 20 },
  pins: [
    { label: "+", role: "power" },
    { label: "-", role: "ground" },
    { label: "S", role: "analog_out" },
  ],
  supply: { min_v: 3.3, max_v: 5 },
  output_level: "follows_supply",
  current_ma: 20,
  i2c_address: null,
  notes: ["Outputs higher voltage when wet."],
};

const I2C_OWN_SKETCH: PartSketch = {
  igor_part: "1.0",
  name: "BH1750 light sensor",
  printed: ["BH1750", "VCC GND SCL SDA"],
  body_colour: "#5b3a8c",
  size_mm: { w: 18, h: 14 },
  pins: [
    { label: "VCC", role: "power" },
    { label: "GND", role: "ground" },
    { label: "SCL", role: "i2c_scl" },
    { label: "SDA", role: "i2c_sda" },
  ],
  supply: { min_v: 2.4, max_v: 3.6 },
  output_level: "3v3",
  current_ma: 1,
  i2c_address: "0x23",
  notes: ["SECRET CARD NOTE THAT MUST NOT APPEAR AS REFUSAL REASON."],
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
  vi.restoreAllMocks();
});

describe("FIX-ROUND-1 Item 1: saved own parts on /make, /sheets/plan, and /bench/plan", () => {
  it("builds FC-51 + LED on /make, renders on /sheets/plan (with Copy for AI + PDF), and runs live on /bench/plan with a sensor control", async () => {
    const user = userEvent.setup();
    const fc51Card = mapSketchToCard({
      sketch: FC51_SKETCH,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseContext.library.partCards.keys()),
    });
    saveOwnCard(fc51Card, baseContext.validator);
    notifyMyPartsChanged();

    // 1. /make: tap IR obstacle sensor and LED.
    const makeView = render(<MakeClient />);
    const addSensor = screen.getByRole("button", { name: "Add IR obstacle sensor" });
    expect(addSensor.getAttribute("aria-disabled")).toBeNull();
    await user.click(addSensor);
    await user.click(screen.getByRole("button", { name: "Add LED" }));

    // Sentence offered uses active reading and LED on/off.
    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toMatch(/IR obstacle sensor.*is active/i);
    expect(bodyText).toMatch(/LED on/i);

    // Build bar hands plan to /sheets/plan via sessionStorage.
    const sheetsLink = screen.getByRole("link", { name: "Get the wiring sheets" });
    expect(sheetsLink.getAttribute("href")).toBe("/sheets/plan");
    expect(sessionStorage.getItem(GUIDE_PLAN_KEY)).not.toBeNull();
    makeView.unmount();

    // 2. /sheets/plan: draws sensor, LED, resistor, "your part, not hand-checked", Copy for AI & Download PDF.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const dlSpy = vi.spyOn(downloadPdfMod, "downloadSheetsPdf").mockResolvedValue(undefined);

    const sheetsView = render(<SheetsPage id="plan" />);
    const overview = sheetsView.container.querySelector('[data-sheet="overview"]');
    expect(overview).toBeTruthy();
    expect(overview?.textContent).toContain("IR obstacle sensor");
    expect(overview?.textContent).toContain("your part, not hand-checked");
    expect(overview?.querySelector('[data-module="U1"]')).toBeTruthy();
    expect(overview?.querySelector('[data-symbol^="LED"]')).toBeTruthy();
    expect(overview?.querySelector('[data-symbol^="R"]')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy for AI" }));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("IR obstacle sensor");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    });
    expect(dlSpy).toHaveBeenCalledTimes(1);
    expect(dlSpy.mock.calls[0][0].parts.some((p: { ref: string }) => p.ref === "U1")).toBe(true);
    sheetsView.unmount();

    // 3. /bench/plan: place everything, power on, and control the IR obstacle sensor live.
    render(<BenchPage id="plan" />);
    await user.click(screen.getByRole("button", { name: "Place everything for me" }));
    await user.click(screen.getByRole("button", { name: "Ready to power?" }));
    await user.click(screen.getByRole("button", { name: "Plug in USB" }));

    const toggle = screen.getByTestId("toggle-U1.active");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("run-state").textContent).toMatch(/LED.*off/i);

    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("run-state").textContent).toMatch(/LED.*lit/i);
  });

  it("migrates a legacy saved 3-pin water sensor on load and builds a millivolt threshold rule on /make", async () => {
    const user = userEvent.setup();
    const waterCard = mapSketchToCard({
      sketch: WATER_SKETCH,
      draftedOn: "2026-11-30",
      takenIds: new Set(baseContext.library.partCards.keys()),
    });
    // Simulate a part saved on Arun's phone before FIX-ROUND-1 (driver: "none", no readings, recommended_rail: "5V").
    const legacyWater: IGORPartCard = {
      ...waterCard,
      electrical: {
        ...waterCard.electrical,
        supply: {
          ...waterCard.electrical.supply!,
          recommended_rail: "5V",
        },
      },
      runtime: { driver: "none", readings: [], actions: [] },
    };
    delete (legacyWater as { code?: unknown }).code;
    localStorage.setItem(MY_PARTS_KEY, JSON.stringify([legacyWater]));
    notifyMyPartsChanged();

    render(<MakeClient />);
    const addWater = screen.getByRole("button", { name: "Add Water sensor" });
    expect(addWater.getAttribute("aria-disabled")).toBeNull();

    await user.click(addWater);
    await user.click(screen.getByRole("button", { name: "Add LED" }));

    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Water sensor/i);
    expect(text).toMatch(/\bmV\b/);
    expect(screen.getByRole("link", { name: "Get the wiring sheets" })).toBeTruthy();
  });

  it("tags non-behaviour user-imported parts 'needs a plan from your AI' and shows a neutral notice with /check link (never the card's note)", async () => {
    const user = userEvent.setup();
    const i2cCard = mapSketchToCard({
      sketch: I2C_OWN_SKETCH,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseContext.library.partCards.keys()),
    });
    saveOwnCard(i2cCard, baseContext.validator);
    notifyMyPartsChanged();

    render(<MakeClient />);
    expect(screen.getByTestId(`tag-${i2cCard.id}`).textContent).toBe("needs a plan from your AI");

    await user.click(screen.getByRole("button", { name: "Add BH1750 light sensor" }));
    const notice = screen.getByTestId("notice");
    expect(notice.getAttribute("data-tone")).toBe("neutral");
    expect(notice.textContent).toContain(
      "IGOR can wire and check BH1750 light sensor, but does not know what it measures. Ask your AI for a plan that uses it.",
    );
    expect(notice.textContent).not.toContain("SECRET CARD NOTE");
    const checkLink = within(notice).getByRole("link");
    expect(checkLink.getAttribute("href")).toBe("/check");
  });
});
