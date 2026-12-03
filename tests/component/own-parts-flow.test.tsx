// @vitest-environment jsdom
/**
 * End-to-end UI flow test for spec `own-parts` (Task 9.2, Requirements 13.5, 14.1).
 *
 * Written in the same jsdom Testing Library style as `tests/component/judge-path.test.tsx`
 * because the repository has no Playwright dependency or `test:e2e` script (Requirement 14.3
 * forbids adding new dependencies). See `.kiro/specs/own-parts/tasks.md` under "Deviations".
 *
 * Flow verified with every network API stubbed to throw on any request (any external origin
 * or `/api/ai/*`):
 *   /check -> paste ir-led.plan.json -> PART_NEEDS_IDENTIFY blocker -> "Add this part"
 *   -> paste FC-51 wrapped in chat prose & code fence -> Part_Block & plain check sentence
 *   -> "Save part" -> plan checks clean -> handoff to /sheets/plan
 *   -> sensor (U1), LED (LED1), resistor (R1) drawn with "your part, not hand-checked".
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifyMyPartsChanged } from "../../app/check/library";
import PasteFlow from "../../app/check/paste-flow";
import SheetsPage from "../../app/sheets/sheets-page";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";

const PLAN_RAW = readFileSync(
  resolve(__dirname, "../../tests/fixtures/own-parts/ir-led.plan.json"),
  "utf8",
);
const FC51_RAW = readFileSync(
  resolve(__dirname, "../../tests/fixtures/own-parts/fc-51.sketch.json"),
  "utf8",
);

const FC51_WRAPPED_IN_CHAT = [
  "Sure! Looking at your photos, this is a 3-pin FC-51 infrared obstacle sensor module.",
  "Here is the JSON block for IGOR:",
  "",
  "```json",
  FC51_RAW.trim(),
  "```",
  "",
  "Double-check the VCC, GND and OUT markings printed next to the header pins before wiring.",
].join("\n");

let networkRequests: string[] = [];

beforeEach(() => {
  networkRequests = [];
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();

  // Fail on any fetch call (external origin, /api/ai/*, or anything else).
  vi.stubGlobal(
    "fetch",
    vi.fn((input: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      networkRequests.push(`fetch:${url}`);
      return Promise.reject(new Error(`Unexpected network request in own-parts flow: ${url}`));
    }),
  );

  // Fail on any XMLHttpRequest attempt.
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation((_method: string, url: string | URL) => {
    const u = String(url);
    networkRequests.push(`xhr:${u}`);
    throw new Error(`Unexpected XHR in own-parts flow: ${u}`);
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("own-parts end-to-end flow: FC-51 from photo sketch to wiring sheets (Task 9.2)", () => {
  it("completes /check -> Add this part -> Save -> /sheets/plan with sensor, LED, resistor and zero network requests", async () => {
    const user = userEvent.setup();

    // 1. Open /check and paste the ir-led plan fixture containing an Unknown_Entry.
    const onNav = vi.fn();
    const { unmount } = render(<PasteFlow prompt={null} onNavigateToSheets={onNav} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: PLAN_RAW },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(onNav).not.toHaveBeenCalled();

    // 2. See the PART_NEEDS_IDENTIFY blocker with "Add this part".
    const u1Card = screen.getByTestId("unknown-part-U1");
    expect(u1Card).toBeTruthy();
    const addBtn = within(u1Card).getByRole("button", { name: "Add this part" });
    await user.click(addBtn);

    // 3. Paste the FC-51 fixture wrapped in chat text and a fenced block.
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: FC51_WRAPPED_IN_CHAT },
    });

    // 4. See the Part_Block (with pins in printed order) and the hand-check sentence.
    const preview = screen.getByTestId("part-block-ir-obstacle-sensor");
    expect(preview.textContent).toContain("IR obstacle sensor");
    expect(preview.textContent).toContain("VCC");
    expect(preview.textContent).toContain("GND");
    expect(preview.textContent).toContain("OUT");
    expect(preview.textContent).toContain("your part, not hand-checked");
    expect(screen.getByText("Check every label against your real part.")).toBeTruthy();

    // 5. Save the part: with no blockers left, IGOR hands off straight to /sheets/plan.
    await user.click(screen.getByRole("button", { name: "Save part" }));
    expect(onNav).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(GUIDE_PLAN_KEY)).not.toBeNull();

    // 7. Open /sheets/plan and verify the sensor (U1), LED (LED1), and resistor (R1) are drawn.
    unmount();
    const { container } = render(<SheetsPage id="plan" />);

    const overview = container.querySelector('[data-sheet="overview"]');
    expect(overview).toBeTruthy();
    expect(overview?.querySelector('[data-module="U1"]')).toBeTruthy();
    expect(overview?.querySelector('[data-symbol="LED1"]')).toBeTruthy();
    expect(overview?.querySelector('[data-symbol="R1"]')).toBeTruthy();

    const overviewText = overview?.textContent ?? "";
    expect(overviewText).toContain("IR obstacle sensor");
    expect(overviewText).toContain("your part, not hand-checked");
    expect(overviewText).toContain("220 Ω");

    // Step page for U1 carries the honest own-part wording and coding-AI pointer. The FC-51 has a driver
    // (Amendment 1), so "IGOR's board cannot test this part by itself" was false. It is on the 3.3 V supply,
    // so Amendment 3 asks for no meter reading either, and no sheet says "self-test".
    const fullText = container.textContent ?? "";
    expect(fullText).not.toMatch(/cannot test this part by itself/i);
    expect(fullText).not.toMatch(/Meter on DC volts|Leave wire/);
    expect(fullText).toMatch(/Load your program: (press Put it on my board on IGOR's sheets page \(a computer with Chrome or Edge\)\. Or )?give the plan text on the last page to your coding AI\./);
    expect(fullText).toContain("your own part, not hand-checked, IGOR has no ready-made test for it");
    expect(fullText).not.toMatch(/self[- ]test/i);

    // 8. Zero network requests across the entire flow (no external origins, no /api/ai/*).
    expect(networkRequests).toEqual([]);
  });
});
