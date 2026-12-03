// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ownparts from "../../src/ownparts";
import { encodePlanLink } from "../../src/connect/plan-link";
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

  it("two unknown parts: the red box says the explanation once, then lists the parts it applies to", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={null} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(planWithTwoUnknowns) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));

    const summary = screen.getByTestId("verdict-line").parentElement as HTMLElement;
    const sentence = "IGOR does not know this part yet. A part IGOR has no data for cannot be checked, so a wrong wire could go unnoticed.";
    expect(summary.textContent?.split(sentence).length).toBe(2);
    expect(within(summary).getAllByTestId("open-item").length).toBe(1);
    expect(within(summary).getByTestId("open-item-parts").textContent).toBe(
      "Parts: IR obstacle sensor (U1), Second unknown sensor (U2).",
    );
    // Nothing in the summary is printed twice.
    const lines = Array.from(summary.querySelectorAll("p")).map((p) => p.textContent);
    expect(new Set(lines).size).toBe(lines.length);
    expect(summary.textContent).not.toMatch(/more in the full findings/);
  });

  it("one unknown part: the explanation alone, as before", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={null} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(planWithOneUnknown) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    const summary = screen.getByTestId("verdict-line").parentElement as HTMLElement;
    expect(within(summary).getAllByTestId("open-item").length).toBe(1);
    expect(within(summary).queryByTestId("open-item-parts")).toBeNull();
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

  it("remaps unknown U1 (VCC, GND, SIG) onto saved Water level sensor (+, -, S) and goes straight to /sheets/plan (FIX-ROUND-3 item 1)", async () => {
    const user = userEvent.setup();
    const waterCard = ownparts.mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "My water level sensor",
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
        notes: [],
      },
      draftedOn: "2026-12-01",
      takenIds: new Set(baseContext.library.partCards.keys()),
    });
    ownparts.saveOwnCard(waterCard, baseContext.validator);
    notifyMyPartsChanged();

    const waterPlan = {
      igor_plan: "1.0",
      title: "Water alarm",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        {
          ref: "U1",
          part: "unknown",
          name: "Water level sensor",
          unknown: {
            description: "Red water level sensor",
            pins: ["VCC", "GND", "SIG"],
          },
        },
        { ref: "LED1", part: "led-5mm", variant: "red", name: "Status LED" },
        { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
      ],
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SIG", to: "board.D34" },
        { from: "board.D26", to: "R1.1" },
        { from: "R1.2", to: "LED1.A" },
        { from: "LED1.K", to: "board.GND" },
      ],
      behavior: {
        summary: "Light the LED when water is low.",
        rules: [
          {
            when: { reading: "U1.water_level", op: "lt", value: 500 },
            then: [{ target: "LED1", action: "on" }],
            otherwise: [{ target: "LED1", action: "off" }],
          },
        ],
      },
    };

    const onNav = vi.fn();
    render(<PasteFlow prompt={null} onNavigateToSheets={onNav} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(waterPlan) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(onNav).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: /Use saved part: My water level sensor/i }),
    );
    expect(onNav).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");
    expect(saved.connections.slice(0, 3)).toEqual([
      { from: "U1.+", to: "board.3V3" },
      { from: "U1.-", to: "board.GND" },
      { from: "U1.S", to: "board.D34" },
    ]);
    expect(saved.behavior.rules[0].when.reading).toBe("U1.level_mv");
  });

  it("shows one plain question naming the pin and choices when a wire end still cannot be mapped, without leaving a missing-pin blocker (FIX-ROUND-3 item 1)", async () => {
    const user = userEvent.setup();
    const dualSketch = JSON.stringify({
      igor_part: "1.0",
      name: "Dual soil module",
      printed: ["VCC GND DO AO"],
      body_colour: "#1f4fa3",
      size_mm: { w: 20, h: 35 },
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "DO", role: "digital_out" },
        { label: "AO", role: "analog_out" },
      ],
      supply: { min_v: 3.3, max_v: 5 },
      output_level: "follows_supply",
      current_ma: 15,
      i2c_address: null,
      notes: [],
    });
    const badPinPlan = {
      ...planWithOneUnknown,
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SIG_A", to: "board.D27" },
        { from: "U1.SIG_B", to: "board.D34" },
        { from: "board.D26", to: "R1.1" },
        { from: "R1.2", to: "LED1.A" },
        { from: "LED1.K", to: "board.GND" },
      ],
    };

    const onNav = vi.fn();
    render(<PasteFlow prompt={null} onNavigateToSheets={onNav} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(badPinPlan) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));

    await user.click(screen.getByRole("button", { name: "Add this part" }));
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: dualSketch },
    });
    await user.click(screen.getByRole("button", { name: "Save part" }));

    // No missing-pin blocker shown; instead plain questions name the pins and offer choices.
    expect(onNav).not.toHaveBeenCalled();
    expect(screen.getByTestId("verdict-line").textContent).toMatch(/quick questions about your part's pins/i);
    const qA = screen.getByTestId("unmapped-pin-U1-SIG_A");
    const qB = screen.getByTestId("unmapped-pin-U1-SIG_B");
    expect(qA.textContent).toContain("SIG_A");
    expect(qB.textContent).toContain("SIG_B");
    expect(within(qA).getByRole("button", { name: /DO \(digital output\)/i })).toBeTruthy();
    expect(within(qA).getByRole("button", { name: /AO \(analog output\)/i })).toBeTruthy();

    // Answering the questions resolves both pins and goes straight to /sheets/plan.
    await user.click(within(qA).getByRole("button", { name: /DO \(digital output\)/i }));
    expect(onNav).not.toHaveBeenCalled();
    expect(screen.getByTestId("verdict-line").textContent).toMatch(/One quick question/i);
    await user.click(within(screen.getByTestId("unmapped-pin-U1-SIG_B")).getByRole("button", { name: /AO \(analog output\)/i }));
    expect(onNav).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");
    expect(saved.connections[2]).toEqual({ from: "U1.DO", to: "board.D27" });
    expect(saved.connections[3]).toEqual({ from: "U1.AO", to: "board.D34" });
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

describe("check page plan link (#plan=) (spec mcp-sheets task 9.2)", () => {
  const BROKEN =
    "IGOR could not read the plan in that link. It may have been cut short when it was copied. You can paste the plan below instead.";
  const linkPlan = EXAMPLES.find((e) => e.id === "ultrasonic-no-divider")!.plan;

  const setHash = (hash: string) => window.history.replaceState(null, "", `/check${hash}`);

  afterEach(() => {
    window.history.replaceState(null, "", "/");
    sessionStorage.clear();
  });

  it("a valid #plan= hash fills the Paste_Box, shows the same result as pasting the same JSON, and removes the hash", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={null} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), {
      target: { value: JSON.stringify(linkPlan) },
    });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByTestId("opening-sheets")).toBeTruthy();
    const pasted = sessionStorage.getItem("igor.guide-plan");
    expect(pasted).not.toBeNull();
    sessionStorage.clear();
    cleanup();

    const encoded = encodePlanLink(linkPlan as never);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    setHash(`#plan=${encoded.text}`);
    render(<PasteFlow prompt={null} />);

    expect(screen.getByTestId("opening-sheets")).toBeTruthy();
    expect(sessionStorage.getItem("igor.guide-plan")).toBe(pasted);
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/check");
    await user.click(screen.getByRole("button", { name: "Paste another plan" }));
    expect((screen.getByLabelText("The AI's answer") as HTMLTextAreaElement).value).toBe(
      JSON.stringify(linkPlan, null, 2),
    );
  });

  it("a bad hash shows the broken-link sentence, leaves the Paste_Box empty and typeable, and removes the hash", () => {
    setHash("#plan=%%%not-a-plan");
    render(<PasteFlow prompt={null} />);

    expect(screen.getByRole("alert").textContent).toContain(BROKEN);
    expect(window.location.hash).toBe("");
    const box = screen.getByLabelText("The AI's answer") as HTMLTextAreaElement;
    expect(box.value).toBe("");
    fireEvent.change(box, { target: { value: "hello" } });
    expect(box.value).toBe("hello");
  });

  it("no hash behaves as before: empty Paste_Box and no broken-link sentence", () => {
    render(<PasteFlow prompt={null} />);
    expect((screen.getByLabelText("The AI's answer") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByText(BROKEN)).toBeNull();
  });
});
