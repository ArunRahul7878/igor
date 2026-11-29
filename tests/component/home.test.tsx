// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import HomeClient from "../../app/start/home-client";
import { EXAMPLES } from "../../app/check/examples";
import { promptFromDoc } from "../../src/render/igor-prompt";

afterEach(cleanup);

const prompt = promptFromDoc(readFileSync(join(__dirname, "..", "..", "docs", "igor-prompt.md"), "utf8"));
const blink = EXAMPLES.find((e) => e.id === "blink-button")!.plan;

const paste = (text: string) => {
  fireEvent.change(screen.getByLabelText("The AI's answer"), { target: { value: text } });
};

describe("home page", () => {
  it("shows the promise, the demo button and the guided build above everything else", () => {
    render(<HomeClient prompt={prompt} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/IGOR checks them/);
    expect(screen.getAllByRole("link", { name: "Try the 30-second demo" })[0].getAttribute("href")).toBe("/build/preview?demo=judge");
    expect(screen.getAllByRole("link", { name: "See a full guided build" })[0].getAttribute("href")).toBe("/build/preview");
    expect(screen.getByRole("img", { name: /Breadboard drawing/ })).toBeTruthy();
  });

  it("paste a valid plan: one verdict line, details open, Build it goes to the guided build", async () => {
    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} />);
    paste(`Here you go:\n\`\`\`json\n${JSON.stringify(blink, null, 2)}\n\`\`\`\nPaste this plan into IGOR.`);
    await user.click(screen.getByRole("button", { name: "Check it" }));

    const line = screen.getByTestId("verdict-line");
    expect(line.textContent).toMatch(/^IGOR found 1 mistake that could damage your board/);
    const details = line.closest("div.space-y-3")!.querySelector("details")!;
    expect(details.open).toBe(false);
    await user.click(within(details).getByText("Show details"));
    expect(details.open).toBe(true);
    expect(within(details).getAllByText("Blocker").length).toBeGreaterThan(0);
    expect(within(details).getByText(/What IGOR changed/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Build it" }).getAttribute("href")).toBe("/build/preview");
  });

  it("a plan with no guided build yet says so in one line and offers the demo", async () => {
    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} />);
    paste(JSON.stringify(EXAMPLES.find((e) => e.id === "ultrasonic-no-divider")!.plan));
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByTestId("verdict-line").textContent).toMatch(/fixed it$/);
    expect(screen.getByText(/guided build for this plan is still being finished/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Build it" })).toBeNull();
  });

  it("paste garbage: a friendly message, no crash", async () => {
    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} />);
    paste("lol not a plan {");
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByRole("alert").textContent).toMatch(/could not find a plan/);

    paste(JSON.stringify({ title: "half a plan", parts: [{}] }));
    await user.click(screen.getByRole("button", { name: "Check it" }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/not written the way IGOR reads plans/);
    expect(within(alert).getAllByRole("listitem").length).toBeLessThanOrEqual(4);
    expect(screen.queryByTestId("verdict-line")).toBeNull();
  });

  it("Copy puts the prompt on the clipboard with the site address filled in", async () => {
    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} />);
    await user.click(screen.getByRole("button", { name: "Copy the IGOR prompt" }));
    const copied = await navigator.clipboard.readText();
    expect(copied.startsWith("MY PROJECT:")).toBe(true);
    expect(copied).not.toContain("{{IGOR_URL}}");
    expect(copied).toContain(`Paste this plan into IGOR at ${window.location.origin}`);
    expect(screen.getByRole("button", { name: /Copied/ })).toBeTruthy();
  });

  it("starter builds: Blink + button is ready, the others are check only", () => {
    render(<HomeClient prompt={prompt} />);
    const list = screen.getByRole("heading", { name: "Starter builds" }).parentElement!.querySelector("ul")!;
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(EXAMPLES.length);
    expect(within(items[0]).getByText("Guided build ready")).toBeTruthy();
    expect(within(list).getAllByText("Check only for now")).toHaveLength(EXAMPLES.length - 1);
  });
});
