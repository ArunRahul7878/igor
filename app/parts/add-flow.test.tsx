// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ownparts from "../../src/ownparts";
import type { PartSketch } from "../../src/ownparts";
import { notifyMyPartsChanged } from "../check/library";
import { AddPartFlow } from "./add-flow";

const ROOT = resolve(__dirname, "..", "..");
const fc51Raw = readFileSync(
  join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"),
  "utf8",
);
const fc51Sketch = JSON.parse(fc51Raw) as PartSketch;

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

describe("AddPartFlow and PartBlock", () => {
  it("shows pins in printed order, label check sentence, Not_Checked_Note, and Save for FC-51 wrapped in chat", async () => {
    const user = userEvent.setup();
    const saveSpy = vi.spyOn(ownparts, "saveOwnCard");
    const onSaved = vi.fn();

    render(<AddPartFlow draftedOn="2026-11-30" onSaved={onSaved} />);

    // No file upload control and no <img> element (Req 14.2).
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(document.querySelector("img")).toBeNull();

    const chatWrapped = `Sure, I looked at the photos:\n\`\`\`json\n${fc51Raw}\n\`\`\`\nHope this helps!`;
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: chatWrapped },
    });

    const preview = screen.getByTestId("sketch-preview");
    const pinItems = within(preview)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(pinItems[0]).toContain("VCC");
    expect(pinItems[1]).toContain("GND");
    expect(pinItems[2]).toContain("OUT");
    expect(within(preview).getByText("your part, not hand-checked")).toBeTruthy();
    expect(within(preview).getByText("Check every label against your real part.")).toBeTruthy();

    const saveBtn = screen.getByRole("button", { name: "Save part" });
    await user.click(saveBtn);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("shows the plain sentence, keeps pasted text, and hides Save on a duplicate-label sketch", () => {
    render(<AddPartFlow draftedOn="2026-11-30" />);
    const badText = JSON.stringify({
      ...fc51Sketch,
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "vcc", role: "digital_out" },
      ],
    });
    const box = screen.getByLabelText(/Paste the AI's part description/i) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: badText } });

    expect(screen.getByRole("alert").textContent).toMatch(/vcc/i);
    expect(box.value).toBe(badText);
    expect(screen.queryByRole("button", { name: "Save part" })).toBeNull();
  });

  it("renders HTML-like part names strictly as plain text with no <img> created", () => {
    render(<AddPartFlow draftedOn="2026-11-30" />);
    const xssSketch: PartSketch = {
      ...fc51Sketch,
      name: "<img src=x>",
    };
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: JSON.stringify(xssSketch) },
    });

    expect(screen.getByText("<img src=x>")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  it("explains what is wrong for prose-only declines, non-sketch JSON, and sketches missing required fields (FIX-ROUND-1 item 2)", () => {
    render(<AddPartFlow draftedOn="2026-11-30" />);
    const box = screen.getByLabelText(/Paste the AI's part description/i);

    // 1. No JSON at all (AI declined).
    fireEvent.change(box, {
      target: { value: "Sorry, the photo is blurry so I cannot read the supply voltage." },
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "IGOR found no part description in that text. If your AI said why it could not describe the part, read its answer: IGOR needs the printed pin labels and a supply voltage.",
    );

    // 2. JSON found, but missing or wrong igor_part.
    fireEvent.change(box, {
      target: { value: '{"name": "Water sensor", "pins": ["+", "-", "S"]}' },
    });
    expect(screen.getByRole("alert").textContent).toMatch(/JSON, but not an IGOR part sketch/i);
    expect(screen.getByRole("alert").textContent).toMatch(/Copy the part prompt again/i);

    // 3. Sketch missing a required field names it plainly ("pins is missing").
    const withoutPins = { ...fc51Sketch } as Record<string, unknown>;
    delete withoutPins.pins;
    fireEvent.change(box, { target: { value: JSON.stringify(withoutPins) } });
    expect(screen.getByRole("alert").textContent).toMatch(/pins is missing/i);

    // 4. Sketch missing supply names it plainly ("supply needs a lowest and a highest voltage").
    const withoutSupply = { ...fc51Sketch, supply: null };
    fireEvent.change(box, { target: { value: JSON.stringify(withoutSupply) } });
    expect(screen.getByRole("alert").textContent).toMatch(/supply needs a lowest and a highest voltage/i);
  });
});
