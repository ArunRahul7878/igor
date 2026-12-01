// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PasteFlow from "../../app/check/paste-flow";
import { EXAMPLES } from "../../app/check/examples";
import SheetsPage from "../../app/sheets/sheets-page";
import { GUIDE_PLAN_KEY, SHEET_HANDOFF_KEY } from "../../src/render/build-link";
import { promptFromDoc } from "../../src/render/igor-prompt";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const prompt = promptFromDoc(readFileSync(join(__dirname, "..", "..", "docs", "igor-prompt.md"), "utf8"));
const planOf = (id: string) => EXAMPLES.find((e) => e.id === id)!.plan;
const paste = (text: string) => fireEvent.change(screen.getByLabelText("The AI's answer"), { target: { value: text } });

describe("paste door", () => {
  it("requires a project description before copying, shows the warning and focuses the box, then copies with MY PROJECT filled in", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    expect(screen.getByText("Nothing leaves your browser.")).toBeTruthy();

    const box = screen.getByLabelText(/What do you want to build\?/i) as HTMLTextAreaElement;
    expect(box.placeholder).toBe("A plant alarm that beeps when the soil is dry");
    expect(box.maxLength).toBe(500);

    // Empty box: copies nothing, shows warning, moves focus into the box.
    await user.click(screen.getByRole("button", { name: "Copy the prompt for my AI" }));
    expect(screen.getByTestId("project-error").textContent).toBe("Say what you want to build first.");
    expect(document.activeElement).toBe(box);

    // Filled box (with line breaks): copies prompt with collapsed single-line MY PROJECT: and filled URL.
    fireEvent.change(box, { target: { value: "A plant alarm\nthat beeps when dry" } });
    expect(screen.queryByTestId("project-error")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy the prompt for my AI" }));
    const copied = await navigator.clipboard.readText();
    expect(copied.startsWith("MY PROJECT: A plant alarm that beeps when dry\n")).toBe(true);
    expect(copied).not.toContain("{{IGOR_URL}}");
    expect(copied).toContain(`Paste this plan into IGOR at ${window.location.origin}`);
  });

  it("a plan with a fixable mistake goes straight to /sheets/plan and shows what IGOR fixed in the screen-only strip", async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    const { unmount } = render(<PasteFlow prompt={prompt} onNavigateToSheets={onNav} />);
    paste(`Here you go:\n\`\`\`json\n${JSON.stringify(planOf("ultrasonic-no-divider"), null, 2)}\n\`\`\``);
    await user.click(screen.getByRole("button", { name: "Check it" }));

    expect(onNav).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("img", { name: /fixed build/ })).toBeNull();
    const handed = JSON.parse(sessionStorage.getItem(GUIDE_PLAN_KEY) ?? "null");
    expect(handed.parts.length).toBeGreaterThan((planOf("ultrasonic-no-divider") as { parts: unknown[] }).parts.length);
    expect(sessionStorage.getItem(SHEET_HANDOFF_KEY)).not.toBeNull();

    unmount();
    render(<SheetsPage id="plan" />);
    const strip = screen.getByTestId("sheet-check-strip");
    expect(strip.className).toContain("sheet-no-print");
    expect(screen.getByTestId("sheet-strip-summary").textContent).toMatch(
      /IGOR checked this plan · fixed 1 thing: added 2 resistors/,
    );
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy for AI" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Build it on screen" }).getAttribute("href")).toBe("/bench/plan");

    // Full findings open on demand via "Show details".
    expect(screen.queryByTestId("sheet-details-panel")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show details" }));
    const details = screen.getByTestId("sheet-details-panel");
    expect(within(details).getAllByText("Blocker").length).toBeGreaterThan(0);
    expect(within(details).getAllByText(/What could go wrong/).length).toBeGreaterThan(0);
    expect(within(details).getByText("A 5 V signal goes to a 3.3 V pin")).toBeTruthy();
  });

  it("a safe plan goes straight to /sheets/plan with Copy for AI and Build it on screen", async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    const { unmount } = render(<PasteFlow prompt={prompt} onNavigateToSheets={onNav} />);
    await user.click(screen.getByRole("button", { name: "Ultrasonic distance" }));
    expect(onNav).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(GUIDE_PLAN_KEY)).not.toBeNull();

    unmount();
    render(<SheetsPage id="plan" />);
    expect(screen.getByTestId("sheet-strip-summary").textContent).toMatch(/IGOR checked this plan · safe as written/);
    const copyAi = screen.getByRole("button", { name: "Copy for AI" });
    await user.click(copyAi);
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain("IGOR checked plan");
    expect(copied).toContain("GPIO");
    expect(copied.split("\n").length).toBeLessThanOrEqual(12);
    expect(screen.getByRole("link", { name: "Build it on screen" }).getAttribute("href")).toBe("/bench/plan");
  });

  it("a plan with remaining blockers stays on /check and shows only the blockers (no breadboard preview)", async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    render(<PasteFlow prompt={prompt} onNavigateToSheets={onNav} />);
    const blockedPlan = {
      igor_plan: "1.0",
      title: "Mains lamp",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        {
          ref: "U1",
          part: "unknown",
          name: "Unknown sensor",
          unknown: { description: "Unidentified sensor module" },
        },
      ],
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
      ],
    };
    paste(JSON.stringify(blockedPlan));
    await user.click(screen.getByRole("button", { name: "Check it" }));

    expect(onNav).not.toHaveBeenCalled();
    expect(screen.getByTestId("check-blockers")).toBeTruthy();
    expect(screen.getByTestId("unknown-part-U1")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /fixed build/ })).toBeNull();
  });

  it("offers only examples the bench can set out, with the three newest examples first, so no chip leads to a dead end", () => {
    render(<PasteFlow prompt={prompt} />);
    const chips = within(screen.getByRole("heading", { name: /Try an example answer/ }).parentElement!).getAllByRole("button").map((b) => b.textContent);
    expect(chips.slice(0, 3)).toEqual(["Motion alarm", "Water level alarm", "Night light"]);
    expect(chips).toContain("Ultrasonic, no divider");
    expect(chips).not.toContain("Kitchen scale");
    expect(chips).not.toContain("Servo on a knob");
  });

  it("a part with versions uses its default version to go straight to /sheets/plan and lets the user Change it there", async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    const { unmount } = render(<PasteFlow prompt={prompt} onNavigateToSheets={onNav} />);
    await user.click(screen.getByRole("button", { name: "Desk weather station" }));
    expect(onNav).toHaveBeenCalledTimes(1);

    unmount();
    render(<SheetsPage id="plan" />);
    const variantRow = screen.getByTestId("default-variant-DS1");
    expect(variantRow.textContent).toMatch(/Display:.*Not what you have\?/);
    await user.click(within(variantRow).getByRole("button", { name: "Change" }));
    expect(within(variantRow).getByText(/GND VCC SCL SDA/)).toBeTruthy();
    expect(within(variantRow).getByText(/VCC GND SCL SDA/)).toBeTruthy();
    await user.click(within(variantRow).getByRole("radio", { name: /VCC first/i }));
    expect(screen.getByTestId("default-variant-DS1").textContent).toMatch(/VCC first/i);
  });

  it("text with no plan in it: one sentence, the text kept, still on the paste screen", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste("Sure! Here is how I would wire it: connect the LED to pin 5 with a resistor.");
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(within(screen.getByRole("alert")).getByText("This looks like a normal chat answer. Ask the AI again with the IGOR prompt so IGOR can read it.")).toBeTruthy();
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Copy the prompt for my AI" })).toBeTruthy();
    expect((screen.getByLabelText("The AI's answer") as HTMLTextAreaElement).value).toMatch(/Sure! Here is how/);
    expect(screen.queryByTestId("verdict-line")).toBeNull();
  });

  it("text that is not about wiring gets the plain could-not-find sentence", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste("hello there");
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByRole("alert").textContent).toMatch(/could not find a plan in that text/);
  });

  it("garbage: a friendly message, no crash", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste("lol not a plan {");
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByRole("alert").textContent).toMatch(/could not find a plan/);
  });
});
