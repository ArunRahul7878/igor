// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PasteFlow from "../../app/check/paste-flow";
import { EXAMPLES } from "../../app/check/examples";
import { promptFromDoc } from "../../src/render/igor-prompt";

afterEach(cleanup);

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

  it("a plan with a mistake: one plain headline, what IGOR added with its reason, and Get the wiring sheets hands over the fixed plan", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste(`Here you go:\n\`\`\`json\n${JSON.stringify(planOf("ultrasonic-no-divider"), null, 2)}\n\`\`\``);
    await user.click(screen.getByRole("button", { name: "Check it" }));

    expect(screen.getByTestId("verdict-line").textContent).toMatch(/^The AI's plan had a mistake: a 5 V signal goes to a 3\.3 V pin\. IGOR fixed it\.$/);
    expect(screen.getByRole("img", { name: /fixed build/ })).toBeTruthy();
    const chips = within(screen.getByRole("list", { name: "What IGOR added or changed" })).getAllByRole("button");
    expect(chips.length).toBeGreaterThan(0);
    expect(screen.getByTestId("mark-reason").textContent).toMatch(/^IGOR added two resistors \(2\.2 kΩ and 3\.3 kΩ\) between the HC-SR04's Echo pin and the D19 pin\./);
    expect(screen.getAllByRole("button", { name: /Added/ }).length).toBeGreaterThan(1); // the chip and the outlines on the drawing

    const sheets = screen.getByRole("link", { name: "Get the wiring sheets" });
    expect(sheets.getAttribute("href")).toBe("/sheets/plan");
    expect(screen.getByRole("link", { name: "Build it on screen" }).getAttribute("href")).toBe("/bench/plan");
    sheets.addEventListener("click", (e) => e.preventDefault());
    await user.click(sheets);
    const handed = JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");
    expect(handed.parts.length).toBeGreaterThan((planOf("ultrasonic-no-divider") as { parts: unknown[] }).parts.length);

    // The old report is kept behind a link, not deleted.
    const full = screen.getByText(/Full findings/).closest("details")!;
    expect(full.open).toBe(false);
    await user.click(screen.getByText(/Full findings/));
    expect(within(full).getAllByText("Blocker").length).toBeGreaterThan(0);
    // The plain-language title and what could go wrong are on the cards.
    expect(within(full).getAllByText(/What could go wrong/).length).toBeGreaterThan(0);
    expect(within(full).getByText("A 5 V signal goes to a 3.3 V pin")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Step-by-step pages" }).getAttribute("href")).toBe("/build/ultrasonic-no-divider");
  });

  it("a safe plan says so and offers wiring sheets plus Build it on screen", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Ultrasonic distance" }));
    expect(screen.getByTestId("verdict-line").textContent).toBe("This plan is safe as written.");
    expect(screen.getByRole("link", { name: "Get the wiring sheets" }).getAttribute("href")).toBe("/sheets/plan");
    expect(screen.getByRole("link", { name: "Build it on screen" }).getAttribute("href")).toBe("/bench/plan");
  });

  it("copies a concise coding-AI plan summary from the /check result", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Ultrasonic distance" }));
    const copyAi = screen.getByRole("button", { name: "Copy for your coding AI" });
    await user.click(copyAi);
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain("IGOR checked plan");
    expect(copied).toContain("GPIO");
    expect(copied.split("\n").length).toBeLessThanOrEqual(12);
    expect(copyAi.textContent).toBe("Copied for your coding AI");
  });

  it("offers only examples the bench can set out, so no chip leads to a dead end", () => {
    render(<PasteFlow prompt={prompt} />);
    const chips = within(screen.getByRole("heading", { name: /Try an example answer/ }).parentElement!).getAllByRole("button").map((b) => b.textContent);
    expect(chips).toContain("Ultrasonic, no divider");
    expect(chips).not.toContain("Kitchen scale");
    expect(chips).not.toContain("Servo on a knob");
  });

  it("a pasted plan the bench cannot set out says which part and offers the next step", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste(JSON.stringify(planOf("loadcell-scale")));
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByText(/someone needs to measure the real part first/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Get the wiring sheets" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Build it on screen" })).toBeNull();
    expect(screen.getByRole("link", { name: "Build the rest from parts" }).getAttribute("href")).toBe("/make");
  });

  it("a headline never calls a plan fine while a part is over its supply's budget", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste(JSON.stringify(planOf("servo-pot")));
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByTestId("verdict-line").textContent).toMatch(/^This plan was safe\. IGOR made it more reliable: added a capacitor\. One thing is still open\.$/);
    expect(screen.getAllByTestId("still-open").length).toBeGreaterThan(0);
  });

  it("a part with versions asks which one, in one row, before anything else", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Desk weather station" }));
    expect(screen.queryByRole("link", { name: "Get the wiring sheets" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Build it on screen" })).toBeNull();
    const group = screen.getByRole("group", { name: /Which .* do you have/ });
    const options = within(group).getAllByRole("button");
    expect(options).toHaveLength(2);
    await user.click(options[0]);
    expect(screen.getByRole("link", { name: "Get the wiring sheets" }).getAttribute("href")).toBe("/sheets/plan");
    expect(screen.getByRole("link", { name: "Build it on screen" }).getAttribute("href")).toBe("/bench/plan");
  });

  it("says, without opening Full findings, that the part data has not been hand-checked, and names the parts behind a fold", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Ultrasonic distance" }));
    const note = screen.getByTestId("unchecked-note");
    expect(note.textContent).toMatch(/has not been hand-checked yet/);
    expect(note.closest("details")).toBeNull();
    await user.click(screen.getByText(/Full findings/));
    expect(screen.getByText("Which parts")).toBeTruthy();
  });

  it("the version question is one row and the check re-runs when the pick changes", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Desk weather station" }));
    const group = screen.getByRole("group", { name: /Which Display do you have/ });
    const options = within(group).getAllByRole("button");
    expect(within(group).getByText(/GND VCC SCL SDA/)).toBeTruthy();
    expect(within(group).getByText(/VCC GND SCL SDA/)).toBeTruthy();
    await user.click(options[1]);
    const again = () => within(screen.getByRole("group", { name: /Which Display do you have/ })).getAllByRole("button");
    expect(again()[1].getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("verdict-line").textContent).toBe("This plan is safe as written.");
    await user.click(again()[0]);
    expect(again()[0].getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("link", { name: "Get the wiring sheets" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Build it on screen" })).toBeTruthy();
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
