// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ownparts from "../../src/ownparts";
import { baseContext, notifyMyPartsChanged } from "./library";
import { EXAMPLES } from "./examples";
import PasteFlow from "./paste-flow";

const ROOT = resolve(__dirname, "..", "..");
const fc51Raw = readFileSync(
  join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"),
  "utf8",
);

const planWithOneUnknown = {
  igor_plan: "1.0",
  title: "LED that lights when an IR sensor is blocked",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    {
      ref: "U1",
      part: "unknown",
      name: "IR obstacle sensor",
      unknown: {
        description: "Blue IR obstacle sensor board with 3 header pins.",
        markings: ["FC-51"],
        pins: ["VCC", "GND", "OUT"],
      },
    },
    { ref: "LED1", part: "led-5mm", variant: "red", name: "Status LED" },
    { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.OUT", to: "board.D27" },
    { from: "board.D26", to: "R1.1" },
    { from: "R1.2", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
  ],
};

const planWithTwoUnknowns = {
  ...planWithOneUnknown,
  title: "Two unknown sensors",
  parts: [
    ...planWithOneUnknown.parts,
    {
      ref: "U2",
      part: "unknown",
      name: "Second unknown sensor",
      unknown: { description: "Another unknown module" },
    },
  ],
  connections: [
    ...planWithOneUnknown.connections,
    { from: "U2.VCC", to: "board.3V3" },
    { from: "U2.GND", to: "board.GND" },
  ],
};

beforeEach(() => {
  localStorage.clear();
  notifyMyPartsChanged();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  notifyMyPartsChanged();
});

describe("check page unknown-part add flow (Task 7.4)", () => {
  it("shows Add this part ONLY for PART_NEEDS_IDENTIFY and not for other blockers", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={null} />);
    const noDivider = EXAMPLES.find((e) => e.id === "ultrasonic-no-divider")!.plan;
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(noDivider) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.queryByRole("button", { name: "Add this part" })).toBeNull();
  });

  it("offers Add this part for each of two Unknown_Entry items and replaces only the chosen one", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={null} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(planWithTwoUnknowns) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));

    const u1Card = screen.getByTestId("unknown-part-U1");
    const u2Card = screen.getByTestId("unknown-part-U2");
    expect(within(u1Card).getByRole("button", { name: "Add this part" })).toBeTruthy();
    expect(within(u2Card).getByRole("button", { name: "Add this part" })).toBeTruthy();

    await user.click(within(u1Card).getByRole("button", { name: "Add this part" }));
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: fc51Raw },
    });
    await user.click(screen.getByRole("button", { name: "Save part" }));

    // U1 is resolved and described as a change IGOR made; U2 still needs identification.
    expect(screen.queryByTestId("unknown-part-U1")).toBeNull();
    expect(screen.getByTestId("unknown-part-U2")).toBeTruthy();
    expect(screen.getByTestId("mark-reason").textContent).toMatch(/pointed U1 at your saved part/i);
  });

  it("reports unknown pin naming the Own_Card labels when a connection names a missing pin, leaving the connection unchanged", async () => {
    const user = userEvent.setup();
    const badPinPlan = {
      ...planWithOneUnknown,
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SIGNAL_XYZ", to: "board.D27" },
        { from: "board.D26", to: "R1.1" },
        { from: "R1.2", to: "LED1.A" },
        { from: "LED1.K", to: "board.GND" },
      ],
    };

    render(<PasteFlow prompt={null} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(badPinPlan) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));

    await user.click(screen.getByRole("button", { name: "Add this part" }));
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: fc51Raw },
    });
    await user.click(screen.getByRole("button", { name: "Save part" }));

    // Still blocked with the existing unknown-pin problem naming SIGNAL_XYZ and card's pins.
    expect(screen.queryByRole("link", { name: "Get the wiring sheets" })).toBeNull();
    await user.click(screen.getByText(/Full findings/));
    const findingsText = document.body.textContent ?? "";
    expect(findingsText).toContain("SIGNAL_XYZ");
    expect(findingsText).toMatch(/VCC.*GND.*OUT|OUT/);
  });

  it("brings back PART_NEEDS_IDENTIFY when the saved Own_Card is removed and the same text is checked again", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={null} />);
    const planText = JSON.stringify(planWithOneUnknown);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: planText },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));

    await user.click(screen.getByRole("button", { name: "Add this part" }));
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: fc51Raw },
    });
    await user.click(screen.getByRole("button", { name: "Save part" }));
    expect(screen.getByRole("link", { name: "Get the wiring sheets" })).toBeTruthy();

    // Remove the saved card and re-check the kept original pasted text.
    ownparts.removeOwnCard("ir-obstacle-sensor", baseContext.validator);
    notifyMyPartsChanged();

    await user.click(screen.getByRole("button", { name: "Paste another plan" }));
    const box = screen.getByLabelText("The AI's answer") as HTMLTextAreaElement;
    expect(box.value).toBe(planText);
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByTestId("unknown-part-U1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add this part" })).toBeTruthy();
  });

  it("keeps the plan and pasted text when an error is thrown inside the add flow (Req 14.6)", async () => {
    const user = userEvent.setup();
    vi.spyOn(ownparts, "readPastedSketch").mockImplementation(() => {
      throw new Error("Simulated boom");
    });

    render(<PasteFlow prompt={null} />);
    const planText = JSON.stringify(planWithOneUnknown);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: planText },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));

    await user.click(screen.getByRole("button", { name: "Add this part" }));
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: fc51Raw },
    });

    expect(screen.getByRole("alert").textContent).toMatch(/could not read/i);
    await user.click(screen.getByRole("button", { name: "Close" }));
    // Still on the checked plan result with the blocker intact.
    expect(screen.getByTestId("unknown-part-U1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Paste another plan" }));
    expect((screen.getByLabelText("The AI's answer") as HTMLTextAreaElement).value).toBe(planText);
  });

  it("copies the IGOR prompt with saved Own_Cards when My_Parts is non-empty, and the built-in prompt when empty (Req 12.1–12.4)", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const basePrompt = "MY PROJECT: <placeholder>\nSTATIC_BASE_PROMPT {{IGOR_URL}}";
    render(<PasteFlow prompt={basePrompt} />);
    fireEvent.change(screen.getByLabelText(/What do you want to build\?/i), {
      target: { value: "IR sensor turns on an LED" },
    });
    await user.click(screen.getByRole("button", { name: "Copy the prompt for my AI" }));
    expect(writeText).toHaveBeenLastCalledWith(
      `MY PROJECT: IR sensor turns on an LED\nSTATIC_BASE_PROMPT ${window.location.origin}`,
    );

    // Save FC-51 into My_Parts and notify the merged library hook.
    const fc51Sketch = JSON.parse(fc51Raw) as ownparts.PartSketch;
    const fc51Card = ownparts.mapSketchToCard({
      sketch: fc51Sketch,
      draftedOn: "2026-11-30",
      takenIds: new Set(baseContext.library.partCards.keys()),
    });
    ownparts.saveOwnCard(fc51Card, baseContext.validator);
    notifyMyPartsChanged();

    await user.click(screen.getByRole("button", { name: /Copied|Copy the prompt for my AI/ }));
    const copied = writeText.mock.calls.at(-1)?.[0] as string;
    expect(copied.startsWith("MY PROJECT: IR sensor turns on an LED\n")).toBe(true);
    const between = copied.slice(copied.indexOf("PARTS  ("), copied.indexOf("END PARTS"));
    expect(between).toContain(`${fc51Card.id} — ${fc51Card.identity.name} (your own part).`);
    expect(between).toContain("Pins: VCC GND OUT.");
  });
});
