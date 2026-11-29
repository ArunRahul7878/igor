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
  it("copies the IGOR prompt with the site address filled in, and says nothing leaves the browser", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    expect(screen.getByText("Nothing leaves your browser.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Copy the IGOR prompt" }));
    const copied = await navigator.clipboard.readText();
    expect(copied).not.toContain("{{IGOR_URL}}");
    expect(copied).toContain(`Paste this plan into IGOR at ${window.location.origin}`);
  });

  it("a plan with a mistake: one plain headline, what IGOR added with its reason, and Build it opens the bench with the fixed plan", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste(`Here you go:\n\`\`\`json\n${JSON.stringify(planOf("ultrasonic-no-divider"), null, 2)}\n\`\`\``);
    await user.click(screen.getByRole("button", { name: "Check it" }));

    expect(screen.getByTestId("verdict-line").textContent).toMatch(/^The AI's plan had a mistake: a 5 V signal goes to a 3\.3 V pin\. IGOR fixed 1 thing\.$/);
    expect(screen.getByRole("img", { name: /fixed build/ })).toBeTruthy();
    const chips = within(screen.getByRole("list", { name: "What IGOR added or changed" })).getAllByRole("button");
    expect(chips.length).toBeGreaterThan(0);
    expect(screen.getByTestId("mark-reason").textContent).toMatch(/divider/);
    expect(screen.getAllByRole("button", { name: /Added/ }).length).toBeGreaterThan(1); // the chip and the outlines on the drawing

    const build = screen.getByRole("link", { name: "Build it" });
    expect(build.getAttribute("href")).toBe("/bench/plan");
    build.addEventListener("click", (e) => e.preventDefault());
    await user.click(build);
    const handed = JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");
    expect(handed.parts.length).toBeGreaterThan((planOf("ultrasonic-no-divider") as { parts: unknown[] }).parts.length);

    // The old report is kept behind a link, not deleted.
    const full = screen.getByText(/Full findings/).closest("details")!;
    expect(full.open).toBe(false);
    await user.click(screen.getByText(/Full findings/));
    expect(within(full).getAllByText("Blocker").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Step-by-step pages" }).getAttribute("href")).toBe("/build/ultrasonic-no-divider");
  });

  it("a safe plan says so and still offers Build it", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Ultrasonic distance" }));
    expect(screen.getByTestId("verdict-line").textContent).toBe("This plan is safe as written.");
    expect(screen.getByRole("link", { name: "Build it" }).getAttribute("href")).toBe("/bench/plan");
  });

  it("a plan the bench cannot set out says why before any Build it", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Kitchen scale" }));
    expect(screen.getByText(/someone needs to measure the real part first/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Build it" })).toBeNull();
  });

  it("a part with versions asks which one, in one row, before anything else", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Desk weather station" }));
    expect(screen.queryByRole("link", { name: "Build it" })).toBeNull();
    const group = screen.getByRole("group", { name: /Which .* do you have/ });
    const options = within(group).getAllByRole("button");
    expect(options).toHaveLength(2);
    await user.click(options[0]);
    expect(screen.getByRole("link", { name: "Build it" }).getAttribute("href")).toBe("/bench/plan");
  });

  it("garbage: a friendly message, no crash", async () => {
    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} />);
    paste("lol not a plan {");
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByRole("alert").textContent).toMatch(/could not find a plan/);
  });
});
